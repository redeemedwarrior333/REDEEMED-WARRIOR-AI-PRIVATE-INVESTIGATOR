import type { BillingCycle, BillingSettings } from '../types.ts';

const ALLOWED_PAYPAL_HOSTS = new Set([
  'paypal.com',
  'www.paypal.com',
  'paypal.me',
  'www.paypal.me',
  'py.pl',
  'www.py.pl',
  'sandbox.paypal.com',
  'www.sandbox.paypal.com',
]);

export interface ParsedPayPalLink {
  url: string;
  kind: 'paypal_me' | 'payment_link';
}

export function parsePayPalPaymentLink(rawInput: string): ParsedPayPalLink | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 500) return null;

  // Allow bare @handle or paypal.me/handle shorthand
  if (!/^https?:\/\//i.test(trimmed)) {
    if (
      /^paypal\.com\//i.test(trimmed) ||
      /^www\.paypal\.com\//i.test(trimmed) ||
      /^py\.pl\//i.test(trimmed) ||
      /^paypal\.me\//i.test(trimmed)
    ) {
      return parsePayPalPaymentLink(`https://${trimmed}`);
    }
    const handle = trimmed.replace(/^@/, '').split('/')[0];
    if (handle && /^[a-zA-Z0-9._\-]{2,80}$/.test(handle)) {
      return { url: `https://paypal.me/${handle}`, kind: 'paypal_me' };
    }
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_PAYPAL_HOSTS.has(host)) {
      return null;
    }

    parsed.protocol = 'https:';
    const segments = parsed.pathname.split('/').filter(Boolean);

    // Detect PayPal.Me handle links vs full PayPal Payment Links (/ncp/payment/..., /cgi-bin/webscr, /webapps/..., py.pl/...)
    if (host === 'paypal.me' || host === 'www.paypal.me') {
      const handle = segments[0];
      if (!handle || !/^[a-zA-Z0-9._\-]{2,80}$/.test(handle)) return null;
      return { url: `https://paypal.me/${handle}`, kind: 'paypal_me' };
    }

    if (
      (host === 'paypal.com' || host === 'www.paypal.com') &&
      segments[0]?.toLowerCase() === 'paypalme' &&
      segments[1]
    ) {
      const handle = segments[1];
      if (!/^[a-zA-Z0-9._\-]{2,80}$/.test(handle)) return null;
      return { url: `https://paypal.me/${handle}`, kind: 'paypal_me' };
    }

    // Standard PayPal Payment Link (must have a non-root path or query string)
    if (segments.length === 0 && !parsed.search) {
      return null;
    }

    return { url: parsed.toString(), kind: 'payment_link' };
  } catch {
    return null;
  }
}

export function normalizePayPalMeBaseUrl(rawInput: string): string | null {
  return parsePayPalPaymentLink(rawInput)?.url ?? null;
}

export function buildPayPalMeCheckoutUrl(rawInput: string, amountCents?: number): string | null {
  const parsed = parsePayPalPaymentLink(rawInput);
  if (!parsed) return null;
  if (parsed.kind === 'paypal_me' && typeof amountCents === 'number' && amountCents > 0) {
    return `${parsed.url}/${(amountCents / 100).toFixed(2)}USD`;
  }
  return parsed.url;
}

export function resolvePayPalCheckoutTarget(params: {
  planId: string;
  cycle: BillingCycle;
  billingSettings: BillingSettings;
  envUrl?: string;
  amountCents?: number;
}): { url: string; isPlanSpecific: boolean; kind: 'paypal_me' | 'payment_link' } | null {
  const planUrlRaw = params.billingSettings.planPaymentLinks?.[params.planId]?.[params.cycle] || '';
  const planParsed = parsePayPalPaymentLink(planUrlRaw);
  if (planParsed) {
    const url =
      planParsed.kind === 'paypal_me' &&
      typeof params.amountCents === 'number' &&
      params.amountCents > 0
        ? `${planParsed.url}/${(params.amountCents / 100).toFixed(2)}USD`
        : planParsed.url;
    return { url, isPlanSpecific: true, kind: planParsed.kind };
  }

  const fallbackRaw = params.billingSettings.paypalMeUrl || params.envUrl || '';
  const fallbackParsed = parsePayPalPaymentLink(fallbackRaw);
  if (fallbackParsed) {
    const url =
      fallbackParsed.kind === 'paypal_me' &&
      typeof params.amountCents === 'number' &&
      params.amountCents > 0
        ? `${fallbackParsed.url}/${(params.amountCents / 100).toFixed(2)}USD`
        : fallbackParsed.url;
    return { url, isPlanSpecific: false, kind: fallbackParsed.kind };
  }

  return null;
}
