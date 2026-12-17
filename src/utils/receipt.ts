import type { InvoiceRecord } from '../types.ts';
import { formatMoney } from '../constants/plans.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatInvoiceDate(value: unknown): string {
  if (!value) return new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function downloadReceiptHtml(invoice: InvoiceRecord): void {
  const issuedStr = formatInvoiceDate(invoice.issuedAt);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Receipt ${escapeHtml(invoice.receiptNumber)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; max-width: 680px; margin: 40px auto; padding: 32px; border: 1px solid #cbd5e1; }
    h1 { font-size: 20px; margin: 0 0 4px 0; }
    .muted { color: #64748b; font-size: 13px; }
    .row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
    .total { font-weight: 700; font-size: 16px; border-bottom: none; padding-top: 16px; }
    .mono { font-family: ui-monospace, monospace; }
  </style>
</head>
<body>
  <h1>Redeemed Warrior AI Private Investigator</h1>
  <p class="muted">Official Subscription Payment Receipt</p>
  <div style="margin: 24px 0;">
    <div class="row"><span>Receipt Number</span><span class="mono">${escapeHtml(invoice.receiptNumber)}</span></div>
    <div class="row"><span>Issued Date</span><span>${escapeHtml(issuedStr)}</span></div>
    <div class="row"><span>Account Email</span><span>${escapeHtml(invoice.userEmail)}</span></div>
    <div class="row"><span>Membership Plan</span><span>${escapeHtml(invoice.planName)} (${escapeHtml(invoice.billingCycle)})</span></div>
    <div class="row"><span>Payment Provider</span><span>${escapeHtml(invoice.provider.toUpperCase())}</span></div>
    <div class="row"><span>Transaction Reference</span><span class="mono">${escapeHtml(invoice.providerTransactionId)}</span></div>
    <div class="row"><span>Status</span><span>${escapeHtml(invoice.status.toUpperCase())}</span></div>
    ${invoice.discountCents > 0 ? `<div class="row"><span>Promo Discount (${escapeHtml(invoice.promoCode || 'PROMO')})</span><span>-${escapeHtml(formatMoney(invoice.discountCents))}</span></div>` : ''}
    <div class="row total"><span>Total Amount (${escapeHtml(invoice.currency)})</span><span class="mono">${escapeHtml(formatMoney(invoice.amountCents))}</span></div>
  </div>
  <p class="muted">Authorized open-source public intelligence platform. Keep this receipt for your accounting records.</p>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `receipt-${invoice.receiptNumber}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadInvestigationReport(title: string, query: string, markdown: string, citations: { title: string; url: string }[]): void {
  const safeTitle = title.replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'investigation-report';
  const citationBlock = citations.length
    ? `\n\n## Verified Public Citations\n${citations.map((c, idx) => `${idx + 1}. ${c.title} — ${c.url}`).join('\n')}`
    : '';
  const content = `# Redeemed Warrior AI Private Investigator — Dossier Report\n\n**Case / Subject:** ${title}\n**Query:** ${query}\n**Generated:** ${new Date().toISOString()}\n**Compliance:** Authorized public sources only\n\n---\n\n${markdown}${citationBlock}\n`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeTitle.toLowerCase().replace(/\s+/g, '-')}.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
