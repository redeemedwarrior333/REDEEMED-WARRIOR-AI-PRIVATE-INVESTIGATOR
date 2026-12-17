import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { DEFAULT_PLANS, INVESTIGATION_MODULES, OWNER_EMAIL } from './src/constants/plans.ts';

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));

if (!getApps().length) {
  initializeApp({ projectId: firebaseConfig.projectId });
}

interface AuthedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
    isOwner: boolean;
  };
}

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  try {
    const decoded = await getAuth().verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified email address required for access.' });
      return;
    }
    const email = (decoded.email || '').toLowerCase();
    req.authUser = {
      uid: decoded.uid,
      email,
      emailVerified: Boolean(decoded.email_verified),
      isOwner: email === OWNER_EMAIL.toLowerCase(),
    };
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? `Invalid session token: ${err.message}` : 'Invalid session token',
    });
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured. Add a Gemini API key in AI Studio Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function extractInteractionOutput(interaction: any): {
  markdown: string;
  citations: { title: string; url: string }[];
  stepsLog: string[];
} {
  let markdown = '';
  const citations: { title: string; url: string }[] = [];
  const seenUrls = new Set<string>();
  const stepsLog: string[] = [];

  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (const step of steps) {
    if (step.type === 'thought') {
      const thoughtText = Array.isArray(step.summary)
        ? step.summary
            .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
            .map((c: any) => c.text)
            .join(' ')
            .trim()
        : '';
      if (thoughtText) {
        stepsLog.push(`Reasoning: ${thoughtText.slice(0, 220)}`);
      }
    } else if (step.type === 'google_search_call') {
      const q = step.arguments?.query || step.arguments?.queries?.[0] || 'Public web search';
      stepsLog.push(`Search Query: ${String(q).slice(0, 180)}`);
    } else if (step.type === 'google_search_result') {
      const results = Array.isArray(step.result) ? step.result : Array.isArray(step.results) ? step.results : [];
      for (const r of results) {
        if (r?.url && typeof r.url === 'string' && !seenUrls.has(r.url)) {
          seenUrls.add(r.url);
          citations.push({
            title: String(r.title || r.url).slice(0, 140),
            url: r.url,
          });
        }
      }
    } else if (step.type === 'url_context_call') {
      const u = step.arguments?.url || 'Source page inspection';
      stepsLog.push(`Inspecting Source: ${String(u).slice(0, 180)}`);
    } else if (step.type === 'model_output') {
      const contentArr = Array.isArray(step.content) ? step.content : [];
      for (const c of contentArr) {
        if (c?.type === 'text' && typeof c.text === 'string') {
          markdown += c.text;
        }
      }
    }
  }

  if (!markdown && typeof interaction?.output_text === 'string') {
    markdown = interaction.output_text;
  }

  return {
    markdown: markdown.trim(),
    citations: citations.slice(0, 40),
    stepsLog: stepsLog.slice(0, 50),
  };
}

function generateReceiptNumber(): string {
  const year = new Date().getUTCFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RW-${year}-${suffix}`;
}

async function requestPayPalToken(baseUrl: string, credentials: string): Promise<string | null> {
  const resp = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (resp.status === 401) {
    return null;
  }
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`PayPal OAuth failed (${resp.status}): ${errText}`);
  }
  const data = (await resp.json()) as { access_token: string };
  return data.access_token;
}

async function getPayPalAccessToken(): Promise<{ token: string; baseUrl: string }> {
  const clientId = process.env.PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
  const mode = process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox';
  const primaryUrl = mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const alternateUrl = mode === 'live' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';

  if (!clientId || !clientSecret) {
    throw new Error('PAYPAL_NOT_CONFIGURED');
  }

  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const primaryToken = await requestPayPalToken(primaryUrl, credentials);
  if (primaryToken) {
    return { token: primaryToken, baseUrl: primaryUrl };
  }

  const alternateToken = await requestPayPalToken(alternateUrl, credentials);
  if (alternateToken) {
    return { token: alternateToken, baseUrl: alternateUrl };
  }

  throw new Error('PayPal OAuth failed (401): Invalid PayPal Client ID or Secret.');
}

async function startServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'redeemed-warrior-api' });
  });

  app.get('/api/payments/config', (_req: Request, res: Response) => {
    res.json({
      paypalConfigured: Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
      paypalMode: process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox',
      paypalMeUrlEnv: process.env.PAYPAL_ME_URL || '',
    });
  });

  // PayPal Order Creation & Capture
  app.post('/api/payments/paypal/create-order', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { planId, planName, billingCycle, amountCents, discountCents, promoCode, simulateFailure } = req.body ?? {};
    if (typeof planId !== 'string' || typeof amountCents !== 'number' || amountCents < 0) {
      res.status(400).json({ error: 'Invalid PayPal order payload.' });
      return;
    }
    if (simulateFailure && typeof simulateFailure === 'string') {
      const ppMessages: Record<string, string> = {
        INSTRUMENT_DECLINED: 'PayPal funding instrument was declined (INSTRUMENT_DECLINED). Select another funding source.',
        PAYER_ACCOUNT_RESTRICTED: 'PayPal payer account cannot complete this transaction (PAYER_ACCOUNT_RESTRICTED).',
        INSUFFICIENT_FUNDS: 'PayPal funding source reported insufficient balance (INSUFFICIENT_FUNDS).',
      };
      res.status(402).json({
        error: ppMessages[simulateFailure] || 'PayPal order authorization failed.',
        declineCode: simulateFailure,
        receiptNumber: generateReceiptNumber(),
        providerTransactionId: `PP-ERR-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      });
      return;
    }

    if (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) {
      try {
        const { token, baseUrl } = await getPayPalAccessToken();
        const appUrl = process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
          ? process.env.APP_URL
          : `${req.protocol}://${req.get('host')}`;
        const valueStr = (amountCents / 100).toFixed(2);
        const safeCycle = billingCycle === 'annual' ? 'annual' : 'monthly';
        const returnParams = new URLSearchParams({
          paypal_return: '1',
          plan_id: planId,
          cycle: safeCycle,
          promo: typeof promoCode === 'string' ? promoCode : '',
          discount: String(typeof discountCents === 'number' ? Math.max(0, Math.round(discountCents)) : 0),
        });
        const orderResp = await fetch(`${baseUrl}/v2/checkout/orders`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            intent: 'CAPTURE',
            purchase_units: [
              {
                reference_id: `${planId}_${safeCycle}`,
                description: `Redeemed Warrior AI PI — ${String(planName || planId)} (${safeCycle})`,
                amount: { currency_code: 'USD', value: valueStr },
              },
            ],
            application_context: {
              brand_name: 'Redeemed Warrior AI Private Investigator',
              user_action: 'PAY_NOW',
              return_url: `${appUrl}/?${returnParams.toString()}`,
              cancel_url: `${appUrl}/?checkout=canceled`,
            },
          }),
        });
        const orderData = (await orderResp.json()) as any;
        if (!orderResp.ok) {
          res.status(orderResp.status).json({ error: orderData?.message || 'PayPal order creation failed.' });
          return;
        }
        const approveLink = Array.isArray(orderData.links)
          ? orderData.links.find((l: any) => l.rel === 'approve')?.href
          : undefined;
        res.json({
          mode: 'live_paypal',
          orderId: orderData.id,
          approveUrl: approveLink,
        });
        return;
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'PayPal gateway unreachable.' });
        return;
      }
    }

    const sandboxOrderId = `PP-ORD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    res.json({
      mode: 'sandbox_paypal',
      orderId: sandboxOrderId,
      amountCents,
      currency: 'USD',
    });
  });

  app.post('/api/payments/paypal/capture-order', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { orderId, simulateFailure } = req.body ?? {};
    if (typeof orderId !== 'string' || !orderId) {
      res.status(400).json({ error: 'Missing PayPal orderId.' });
      return;
    }
    if (simulateFailure) {
      res.status(402).json({
        error: 'PayPal capture declined by funding provider (CAPTURE_DECLINED).',
        declineCode: 'CAPTURE_DECLINED',
        receiptNumber: generateReceiptNumber(),
        providerTransactionId: `PP-FAIL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      });
      return;
    }

    if (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET && !orderId.startsWith('PP-ORD-')) {
      try {
        const { token, baseUrl } = await getPayPalAccessToken();
        const capResp = await fetch(`${baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        const capData = (await capResp.json()) as any;
        if (!capResp.ok || capData.status !== 'COMPLETED') {
          res.status(402).json({
            error: capData?.message || 'PayPal capture did not complete.',
            declineCode: capData?.name || 'PAYPAL_CAPTURE_ERROR',
          });
          return;
        }
        const captureObj = capData?.purchase_units?.[0]?.payments?.captures?.[0];
        const captureId = captureObj?.id || orderId;
        const capturedVal = Number(captureObj?.amount?.value);
        res.json({
          status: 'COMPLETED',
          providerTransactionId: String(captureId),
          capturedAmountCents: Number.isFinite(capturedVal) ? Math.round(capturedVal * 100) : undefined,
          receiptNumber: generateReceiptNumber(),
          capturedAt: new Date().toISOString(),
        });
        return;
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'PayPal capture error.' });
        return;
      }
    }

    res.json({
      status: 'COMPLETED',
      providerTransactionId: `PP-CAP-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      receiptNumber: generateReceiptNumber(),
      capturedAt: new Date().toISOString(),
    });
  });

  app.post('/api/payments/refund', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.authUser?.isOwner) {
      res.status(403).json({ error: 'Live payment gateway refunds require verified Owner authorization.' });
      return;
    }
    const { provider, providerTransactionId, amountCents } = req.body ?? {};
    if (
      provider === 'paypal' &&
      process.env.PAYPAL_CLIENT_ID &&
      process.env.PAYPAL_CLIENT_SECRET &&
      typeof providerTransactionId === 'string' &&
      !providerTransactionId.startsWith('PP-CAP-') &&
      !providerTransactionId.startsWith('PP-ORD-')
    ) {
      try {
        const { token, baseUrl } = await getPayPalAccessToken();
        const bodyPayload =
          typeof amountCents === 'number' && amountCents > 0
            ? { amount: { value: (amountCents / 100).toFixed(2), currency_code: 'USD' } }
            : {};
        const r = await fetch(
          `${baseUrl}/v2/payments/captures/${encodeURIComponent(providerTransactionId)}/refund`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(bodyPayload),
          },
        );
        const rJson = (await r.json()) as any;
        if (!r.ok) {
          res.status(r.status).json({ error: rJson?.message || 'PayPal refund failed.' });
          return;
        }
        res.json({ refunded: true, refundId: rJson.id, refundedAt: new Date().toISOString() });
        return;
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'PayPal refund error.' });
        return;
      }
    }

    res.json({
      refunded: true,
      refundId: `REF-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      refundedAt: new Date().toISOString(),
    });
  });

  // Basic / Standard AI Research Assistant (gemini-4-hydrogen via Interactions API, optional photo forensics)
  app.post('/api/research/assistant', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { moduleId, query, subjectName, tierId, creditsRemaining, imageData } = req.body ?? {};
    if (typeof query !== 'string' || !query.trim() || query.length > 2000) {
      res.status(400).json({ error: 'Query must be between 1 and 2,000 characters.' });
      return;
    }

    const allowedImageMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    let validatedImage: { mimeType: string; data: string } | null = null;
    if (imageData && typeof imageData === 'object') {
      const mimeType = typeof imageData.mimeType === 'string' ? imageData.mimeType.trim().toLowerCase() : '';
      const rawBase64 = typeof imageData.data === 'string' ? imageData.data.trim() : '';
      if (!allowedImageMimes.has(mimeType) || !rawBase64 || rawBase64.length > 5_500_000) {
        res.status(400).json({ error: 'Attached photo must be a JPG, PNG, or WEBP image under 4 MB.' });
        return;
      }
      validatedImage = { mimeType, data: rawBase64 };
    }

    const mod = INVESTIGATION_MODULES.find((m) => m.id === moduleId) || INVESTIGATION_MODULES[0];
    const isOwner = Boolean(req.authUser?.isOwner);
    const activeTier = DEFAULT_PLANS.find((p) => p.id === tierId) || DEFAULT_PLANS[0];

    if (!isOwner) {
      if (!activeTier.features.includes(mod.requiredFeature)) {
        res.status(403).json({
          error: `${mod.label} requires an active ${mod.requiredFeature} entitlement. Upgrade your membership to unlock this module.`,
        });
        return;
      }
      if (typeof creditsRemaining === 'number' && creditsRemaining < mod.creditCostAssistant) {
        res.status(403).json({
          error: `Insufficient monthly research credits (${creditsRemaining} remaining, ${mod.creditCostAssistant} required).`,
        });
        return;
      }
    }

    try {
      const ai = getGeminiClient();
      const systemInstruction = `You are Redeemed Warrior AI Private Investigator, an authorized open-source intelligence (OSINT), catfish detection, and public-records research analyst.
STRICT COMPLIANCE RULES:
- Rely exclusively on legally accessible public web sources, official registries, public dockets, and open publications.
- Never fabricate facts, court docket numbers, social profiles, or sources. If public data is unavailable or unverified, explicitly state "Unverified / Not found in accessible public sources."
- Clearly distinguish corroborated public facts from analytical hypotheses or red-flag indicators.
${validatedImage ? '- When an image or profile screenshot is attached, inspect visual clues carefully (background landmarks, text/signage, lighting consistency, potential AI-generation artifacts, uniform/badge plausibility, or stock/recycled photo tells) and recommend exact reverse-image & public verification steps without claiming private facial-recognition matches.' : ''}
- Structure the briefing with:
  ## 1. Executive Assessment
  ## 2. Corroborated Public Findings${validatedImage ? ' & Visual Forensic Notes' : ''}
  ## 3. Catfish Inconsistency & Risk Indicators
  ## 4. Recommended Next Verification Steps`;

      const prompt = `Investigation Module: ${mod.label}
Subject / Entity: ${typeof subjectName === 'string' && subjectName.trim() ? subjectName.trim() : 'Specified in query'}
Investigator Query: ${query.trim()}`;

      const inputPayload: any = validatedImage
        ? [
            {
              type: 'image',
              mime_type: validatedImage.mimeType,
              data: validatedImage.data,
            },
            {
              type: 'text',
              text: prompt,
            },
          ]
        : prompt;

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: inputPayload,
        system_instruction: systemInstruction,
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const extracted = extractInteractionOutput(interaction);
      res.json({
        interactionId: interaction.id || '',
        findingsMarkdown: extracted.markdown || 'No public findings were returned for this query.',
        citations: extracted.citations,
        stepsLog: extracted.stepsLog,
        creditsCharged: isOwner ? 0 : mod.creditCostAssistant,
      });
    } catch (err: any) {
      const msg = err?.message || 'AI research request failed.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Autonomous Deep Research Agent (deep-research-preview-04-2026 via Interactions API + SSE)
  app.post('/api/research/deep', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { moduleId, query, subjectName, tierId, creditsRemaining } = req.body ?? {};
    if (typeof query !== 'string' || !query.trim() || query.length > 2000) {
      res.status(400).json({ error: 'Query must be between 1 and 2,000 characters.' });
      return;
    }

    const mod = INVESTIGATION_MODULES.find((m) => m.id === moduleId) || INVESTIGATION_MODULES[0];
    const isOwner = Boolean(req.authUser?.isOwner);
    const activeTier = DEFAULT_PLANS.find((p) => p.id === tierId) || DEFAULT_PLANS[0];

    if (!isOwner) {
      if (!activeTier.features.includes('deep_research_agent') || !activeTier.features.includes(mod.requiredFeature)) {
        res.status(403).json({
          error: 'Autonomous Deep Research requires a Pro, Elite, or VIP membership with module access.',
        });
        return;
      }
      if (typeof creditsRemaining === 'number' && creditsRemaining < mod.creditCostDeep) {
        res.status(403).json({
          error: `Insufficient monthly research credits (${creditsRemaining} remaining, ${mod.creditCostDeep} required for Deep Research).`,
        });
        return;
      }
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const ai = getGeminiClient();
      const prompt = `Conduct an autonomous, strictly authorized public-source investigation for Redeemed Warrior AI Private Investigator.
Module: ${mod.label}
Subject / Entity: ${typeof subjectName === 'string' && subjectName.trim() ? subjectName.trim() : 'Specified in query'}
Research Brief: ${query.trim()}

Compliance & Formatting Requirements:
- Use only legally accessible public web sources, public registries, corporate filings, public court dockets, and open news archives.
- Cite every factual claim with its direct public source URL.
- Explicitly flag unverified claims or gaps where private/restricted databases would be outside scope.
- Organize the final dossier into:
  1. Executive Summary
  2. Verified Public Footprint & Timeline
  3. Cross-Source Inconsistencies & Risk Indicators
  4. Cited Source Ledger`;

      const stream = await ai.interactions.create({
        agent: 'deep-research-preview-04-2026',
        input: prompt,
        background: true,
        stream: true,
        agent_config: {
          type: 'deep-research',
          thinking_summaries: 'auto',
        },
      } as any);

      let interactionId = '';
      let lastEventId: string | undefined;
      let isComplete = false;
      let streamedText = '';

      const processStream = async (s: AsyncIterable<any>) => {
        for await (const event of s) {
          if (event?.event_id) lastEventId = event.event_id;
          if (event?.type === 'interaction.created' && event?.interaction?.id) {
            interactionId = event.interaction.id;
            sendEvent('created', { interactionId });
          } else if (event?.type === 'step.delta' && event?.delta) {
            if (event.delta.type === 'thought' && event.delta.text) {
              sendEvent('thought', { text: event.delta.text });
            } else if (event.delta.type === 'text' && event.delta.text) {
              streamedText += event.delta.text;
              sendEvent('text', { text: event.delta.text });
            } else if (event.delta.type === 'google_search_call' || event.delta.type === 'url_context_call') {
              sendEvent('tool', { type: event.delta.type, detail: event.delta });
            }
          } else if (event?.type === 'interaction.completed') {
            isComplete = true;
          } else if (event?.type === 'error') {
            isComplete = true;
            sendEvent('research_error', {
              error: event?.error?.message || 'Deep Research agent encountered an error.',
            });
          }
        }
      };

      await processStream(stream as any);

      let attempts = 0;
      while (!isComplete && interactionId && attempts < 24) {
        attempts += 1;
        const status = await ai.interactions.get(interactionId);
        if (status.status === 'completed' || status.status === 'failed') {
          isComplete = true;
          break;
        }
        if (lastEventId) {
          const resumeStream = await ai.interactions.get(interactionId, {
            stream: true,
            last_event_id: lastEventId,
          } as any);
          await processStream(resumeStream as any);
        } else {
          await new Promise((r) => setTimeout(r, 4000));
        }
      }

      if (interactionId) {
        const finalInteraction = await ai.interactions.get(interactionId);
        if (finalInteraction.status === 'failed') {
          sendEvent('research_error', {
            error: String((finalInteraction as any).error || 'Deep Research failed.'),
            interactionId,
          });
        } else {
          const extracted = extractInteractionOutput(finalInteraction);
          sendEvent('completed', {
            interactionId,
            findingsMarkdown: extracted.markdown || streamedText,
            citations: extracted.citations,
            stepsLog: extracted.stepsLog,
            creditsCharged: isOwner ? 0 : mod.creditCostDeep,
          });
        }
      } else {
        sendEvent('completed', {
          interactionId: '',
          findingsMarkdown: streamedText,
          citations: [],
          stepsLog: [],
          creditsCharged: isOwner ? 0 : mod.creditCostDeep,
        });
      }
      res.end();
    } catch (err: any) {
      const rawMessage = err?.message || String(err);
      const friendly =
        rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY')
          ? 'Deep Research requires a paid Gemini API key configured in AI Studio Settings > Secrets. Please enable billing on your Gemini key and retry.'
          : rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')
            ? 'Gemini Deep Research quota exhausted on the current API key. Check your billing-enabled API key in Settings > Secrets.'
            : rawMessage;
      sendEvent('research_error', { error: friendly });
      res.end();
    }
  });

  app.get('/api/research/status/:interactionId', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const ai = getGeminiClient();
      const interaction = await ai.interactions.get(String(req.params.interactionId));
      const extracted = extractInteractionOutput(interaction);
      res.json({
        id: interaction.id,
        status: interaction.status,
        findingsMarkdown: extracted.markdown,
        citations: extracted.citations,
        stepsLog: extracted.stepsLog,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Unable to fetch Deep Research status.' });
    }
  });

  const httpServer = http.createServer(app);

  if (!isProd) {
    let viteMiddleware: RequestHandler | null = null;
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    })
      .then((vite) => {
        viteMiddleware = vite.middlewares;
        return vite;
      })
      .catch((err) => {
        console.error('Vite dev server initialization error:', err);
        throw err;
      });

    app.use(async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (!viteMiddleware) {
          await vitePromise;
        }
        if (viteMiddleware) {
          viteMiddleware(req, res, next);
          return;
        }
        next();
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(3000, '0.0.0.0', () => {
    console.log('Redeemed Warrior AI Private Investigator running on http://0.0.0.0:3000');
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
