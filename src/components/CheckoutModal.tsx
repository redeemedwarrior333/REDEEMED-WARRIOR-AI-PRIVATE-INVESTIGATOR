import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Tag,
  X,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import { formatMoney } from '../constants/plans.ts';
import {
  activatePaidSubscription,
  downgradeToFreePlan,
  recordFailedPayment,
  submitPayPalMePayment,
  validatePromoCode,
} from '../services/firestoreService.ts';
import { resolvePayPalCheckoutTarget } from '../utils/paypalMe.ts';
import { downloadReceiptHtml } from '../utils/receipt.ts';
import type {
  BillingCycle,
  BillingSettings,
  InvoiceRecord,
  PlanDefinition,
  PromoCode,
  UserProfile,
} from '../types.ts';

interface CheckoutModalProps {
  plan: PlanDefinition;
  initialCycle: BillingCycle;
  profile: UserProfile;
  billingSettings: BillingSettings;
  gatewayConfig: {
    paypalConfigured: boolean;
    paypalMode: string;
    paypalMeUrlEnv?: string;
  };
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export function CheckoutModal({
  plan,
  initialCycle,
  profile,
  billingSettings,
  gatewayConfig,
  onClose,
  onSuccess,
}: CheckoutModalProps) {
  const [cycle, setCycle] = useState<BillingCycle>(initialCycle);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<PromoCode | null>(null);
  const [promoError, setPromoError] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);

  const [txRef, setTxRef] = useState('');
  const [payerNote, setPayerNote] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [simulateFailure, setSimulateFailure] = useState('');
  const [processing, setProcessing] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [paypalSandboxOrderId, setPaypalSandboxOrderId] = useState('');
  const [liveApproveUrl, setLiveApproveUrl] = useState('');
  const [forcePaymentLink, setForcePaymentLink] = useState(false);
  const [submittedInvoice, setSubmittedInvoice] = useState<InvoiceRecord | null>(null);

  const baseCents = cycle === 'annual' ? plan.annualPriceCents : plan.monthlyPriceCents;
  const discountCents = appliedPromo ? Math.round((baseCents * appliedPromo.discountPercent) / 100) : 0;
  const finalCents = Math.max(0, baseCents - discountCents);

  const resolvedPayPalLink = resolvePayPalCheckoutTarget({
    planId: plan.id,
    cycle,
    billingSettings,
    envUrl: gatewayConfig.paypalMeUrlEnv,
    amountCents: finalCents,
  });
  const payPalMeCheckoutUrl = resolvedPayPalLink?.url || null;
  const usePayPalMe =
    Boolean(payPalMeCheckoutUrl) &&
    (!gatewayConfig.paypalConfigured || forcePaymentLink) &&
    billingSettings.paypalMode === 'paypal_me';

  const handleApplyPromo = async () => {
    setPromoError('');
    if (!promoInput.trim()) return;
    setPromoLoading(true);
    try {
      const promo = await validatePromoCode(promoInput);
      if (!promo) {
        setAppliedPromo(null);
        setPromoError('Invalid, expired, or fully redeemed promotional code.');
      } else {
        setAppliedPromo(promo);
      }
    } catch (err) {
      setPromoError(err instanceof Error ? err.message : 'Unable to validate promo code.');
    } finally {
      setPromoLoading(false);
    }
  };

  const handleFreeOrZeroSwitch = async () => {
    setPaymentError('');
    setProcessing(true);
    try {
      if (plan.id === 'free') {
        await downgradeToFreePlan(profile, plan);
        await onSuccess();
        onClose();
        return;
      }
      const { invoice } = await activatePaidSubscription({
        profile,
        plan,
        billingCycle: cycle,
        provider: 'paypal',
        providerTransactionId: `PP-PROMO-${Date.now().toString(36).toUpperCase()}`,
        receiptNumber: `RW-${new Date().getUTCFullYear()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        amountCents: 0,
        discountCents,
        promoCode: appliedPromo?.code || '',
      });
      setSubmittedInvoice(invoice);
      await onSuccess();
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to update membership.');
    } finally {
      setProcessing(false);
    }
  };

  const handlePayPalMeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError('');
    if (!txRef.trim() || txRef.trim().length < 4) {
      setPaymentError('Enter the PayPal Transaction ID or confirmation reference from your PayPal receipt.');
      return;
    }
    setProcessing(true);
    try {
      const instant = billingSettings.paypalMeApprovalMode === 'instant_provisional';
      const { invoice } = await submitPayPalMePayment({
        profile,
        plan,
        billingCycle: cycle,
        transactionRef: txRef,
        payerNote,
        amountCents: finalCents,
        discountCents,
        promoCode: appliedPromo?.code || '',
        instantActivation: instant,
      });
      setSubmittedInvoice(invoice);
      await onSuccess();
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to submit PayPal.Me reference.');
    } finally {
      setProcessing(false);
    }
  };

  const handlePayPalStart = async () => {
    if (plan.monthlyPriceCents === 0 || finalCents === 0) {
      await handleFreeOrZeroSwitch();
      return;
    }

    setPaymentError('');
    setProcessing(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Authentication token expired. Please sign in again.');

      const resp = await fetch('/api/payments/paypal/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          planId: plan.id,
          planName: plan.name,
          billingCycle: cycle,
          amountCents: finalCents,
          discountCents,
          promoCode: appliedPromo?.code || '',
          simulateFailure: simulateFailure || undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        const errMsg = data?.error || 'PayPal order creation failed.';
        await recordFailedPayment({
          profile,
          plan,
          billingCycle: cycle,
          provider: 'paypal',
          providerTransactionId: data?.providerTransactionId || `PP-ERR-${Date.now()}`,
          receiptNumber: data?.receiptNumber || `RW-FAIL-${Date.now().toString().slice(-6)}`,
          amountCents: finalCents,
          errorMessage: errMsg,
        });
        await onSuccess();
        setPaymentError(errMsg);
        return;
      }

      if (data.mode === 'live_paypal' && data.approveUrl) {
        setLiveApproveUrl(data.approveUrl);
        setPaypalSandboxOrderId(data.orderId);
        return;
      }
      setLiveApproveUrl('');
      setPaypalSandboxOrderId(data.orderId);
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to start PayPal order.');
    } finally {
      setProcessing(false);
    }
  };

  const handlePayPalCapture = async () => {
    if (!paypalSandboxOrderId) return;
    setPaymentError('');
    setProcessing(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Authentication token expired.');

      const resp = await fetch('/api/payments/paypal/capture-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orderId: paypalSandboxOrderId,
          simulateFailure: Boolean(simulateFailure),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        const errMsg = data?.error || 'PayPal capture declined.';
        await recordFailedPayment({
          profile,
          plan,
          billingCycle: cycle,
          provider: 'paypal',
          providerTransactionId: data?.providerTransactionId || paypalSandboxOrderId,
          receiptNumber: data?.receiptNumber || `RW-FAIL-${Date.now().toString().slice(-6)}`,
          amountCents: finalCents,
          errorMessage: errMsg,
        });
        await onSuccess();
        setPaypalSandboxOrderId('');
        setPaymentError(errMsg);
        return;
      }

      const { invoice } = await activatePaidSubscription({
        profile,
        plan,
        billingCycle: cycle,
        provider: 'paypal',
        providerTransactionId: data.providerTransactionId,
        receiptNumber: data.receiptNumber,
        amountCents: finalCents,
        discountCents,
        promoCode: appliedPromo?.code || '',
      });
      setPaypalSandboxOrderId('');
      setSubmittedInvoice(invoice);
      await onSuccess();
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'PayPal capture error.');
    } finally {
      setProcessing(false);
    }
  };

  const handleCopyPayPalLink = async () => {
    if (!payPalMeCheckoutUrl) return;
    await navigator.clipboard.writeText(payPalMeCheckoutUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#121722] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-[#F8FAFC]">
              {submittedInvoice
                ? submittedInvoice.status === 'pending'
                  ? 'Payment Submitted for Verification'
                  : 'Membership Activated'
                : `Subscribe to ${plan.name}`}
            </h2>
            <p className="text-xs text-slate-400">
              {submittedInvoice
                ? `Receipt ${submittedInvoice.receiptNumber} · ${submittedInvoice.status === 'pending' ? 'Pending Owner Review' : 'Active'}`
                : `${plan.subtitle} · ${profile.email}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout modal"
            className="p-2 text-slate-400 hover:text-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {submittedInvoice ? (
            <div className="space-y-5">
              {submittedInvoice.status === 'pending' ? (
                <div className="flex items-start gap-3 p-4 rounded-lg bg-[#D4A853]/10 border border-[#D4A853]/40">
                  <Clock className="w-5 h-5 text-[#D4A853] shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <p className="font-semibold text-[#F8FAFC]">
                      PayPal transaction reference logged for verification
                    </p>
                    <p className="text-xs text-slate-300 mt-1">
                      Once the platform owner confirms your {formatMoney(submittedInvoice.amountCents)} PayPal payment, {plan.name} unlocks automatically and your receipt status updates to Paid.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3 p-4 rounded-lg bg-emerald-950/30 border border-emerald-800/50">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <p className="font-semibold text-emerald-200">
                      PayPal payment verified & {plan.name} unlocked
                    </p>
                    <p className="text-xs text-emerald-300/80 mt-1">
                      {plan.monthlyCredits.toLocaleString()} monthly AI research credits and {plan.monthlyReports} downloadable reports are now active on your account.
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-[#0B0E14] border border-slate-800 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Receipt Number</span>
                  <span className="font-mono text-slate-100 tabular-nums">{submittedInvoice.receiptNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Payment Gateway</span>
                  <span className="text-slate-100 uppercase">{submittedInvoice.provider}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Reference ID</span>
                  <span className="font-mono text-slate-100">{submittedInvoice.providerTransactionId}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-800 font-semibold text-sm">
                  <span className="text-slate-200">Amount</span>
                  <span className="font-mono text-[#D4A853] tabular-nums">{formatMoney(submittedInvoice.amountCents)}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => downloadReceiptHtml(submittedInvoice)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Download Receipt
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-xs font-semibold border border-slate-700 text-slate-200 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Continue to Platform
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Billing Cycle Selection */}
              {plan.monthlyPriceCents > 0 && (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setCycle('monthly')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      cycle === 'monthly'
                        ? 'border-[#D4A853] bg-[#D4A853]/10'
                        : 'border-slate-800 bg-[#0B0E14] hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs text-slate-400">Monthly</p>
                    <p className="text-base font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                      {formatMoney(plan.monthlyPriceCents)} / mo
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCycle('annual')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      cycle === 'annual'
                        ? 'border-[#D4A853] bg-[#D4A853]/10'
                        : 'border-slate-800 bg-[#0B0E14] hover:border-slate-700'
                    }`}
                  >
                    <p className="text-xs text-[#D4A853]">Annual (Save 20%)</p>
                    <p className="text-base font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                      {formatMoney(plan.annualPriceCents)} / yr
                    </p>
                  </button>
                </div>
              )}

              {/* Promo Code Input */}
              {plan.monthlyPriceCents > 0 && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-300">Promotional Code</label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Tag className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                        placeholder="Enter code (e.g. WARRIOR20)"
                        className="w-full pl-9 pr-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-[#D4A853]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyPromo}
                      disabled={promoLoading}
                      className="px-4 py-2 text-xs font-semibold bg-slate-800 text-slate-200 rounded-lg hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {promoLoading ? 'Checking...' : 'Apply'}
                    </button>
                  </div>
                  {promoError && <p className="text-xs text-red-400">{promoError}</p>}
                  {appliedPromo && (
                    <p className="text-xs text-emerald-400">
                      Applied {appliedPromo.code}: {appliedPromo.discountPercent}% discount (-{formatMoney(discountCents)})
                    </p>
                  )}
                </div>
              )}

              {/* Summary Breakdown */}
              <div className="bg-[#0B0E14] border border-slate-800 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>{plan.name} ({cycle})</span>
                  <span className="font-mono tabular-nums">{formatMoney(baseCents)}</span>
                </div>
                {discountCents > 0 && (
                  <div className="flex justify-between text-emerald-400">
                    <span>Promo ({appliedPromo?.code})</span>
                    <span className="font-mono tabular-nums">-{formatMoney(discountCents)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-800 text-sm font-bold text-[#F8FAFC]">
                  <span>Due Today</span>
                  <span className="font-mono tabular-nums text-[#D4A853]">{formatMoney(finalCents)}</span>
                </div>
              </div>

              {/* PayPal Payment Link Flow */}
              {plan.monthlyPriceCents > 0 && finalCents > 0 && usePayPalMe && payPalMeCheckoutUrl ? (
                <form onSubmit={handlePayPalMeSubmit} className="space-y-4">
                  <div className="p-4 rounded-lg bg-[#0B0E14] border border-[#D4A853]/50 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#F8FAFC]">
                        Step 1. Pay via PayPal Checkout Link
                      </span>
                      <span className="font-mono text-[#D4A853] tabular-nums">{formatMoney(finalCents)} USD</span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {billingSettings.paymentInstructions}
                    </p>
                    {resolvedPayPalLink?.kind === 'payment_link' && discountCents > 0 && (
                      <p className="text-[11px] text-amber-300">
                        Note: Fixed PayPal Payment Links charge the amount configured on the PayPal link unless a discounted PayPal link or PayPal.Me handle is used.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={payPalMeCheckoutUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors"
                      >
                        Open PayPal Payment Link ({formatMoney(finalCents)})
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={handleCopyPayPalLink}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-700 text-slate-200 rounded-lg hover:bg-slate-800 cursor-pointer"
                      >
                        {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedUrl ? 'Copied Link' : 'Copy Payment Link'}
                      </button>
                    </div>
                    <p className="text-[11px] font-mono text-slate-400 break-all">{payPalMeCheckoutUrl}</p>
                  </div>

                  <div className="space-y-3">
                    <label className="block space-y-1 text-xs">
                      <span className="font-medium text-slate-300">Step 2. PayPal Transaction ID / Confirmation Reference</span>
                      <input
                        type="text"
                        value={txRef}
                        onChange={(e) => setTxRef(e.target.value)}
                        placeholder="e.g. 9XY12345AB678901C"
                        className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 font-mono placeholder:text-slate-600 focus:outline-none focus:border-[#D4A853]"
                        required
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">PayPal Payer Name or Email (optional)</span>
                      <input
                        type="text"
                        value={payerNote}
                        onChange={(e) => setPayerNote(e.target.value)}
                        placeholder="Helps the owner match your payment faster"
                        className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-[#D4A853]"
                      />
                    </label>
                  </div>

                  {paymentError && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <p>{paymentError}</p>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={processing}
                    className="w-full py-3 px-4 text-sm font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {processing
                      ? 'Submitting PayPal Reference...'
                      : billingSettings.paypalMeApprovalMode === 'instant_provisional'
                        ? 'Submit & Activate Membership'
                        : 'Submit PayPal Payment for Activation'}
                  </button>
                  {gatewayConfig.paypalConfigured && (
                    <button
                      type="button"
                      onClick={() => setForcePaymentLink(false)}
                      className="w-full text-center text-xs text-slate-400 hover:text-[#D4A853] cursor-pointer"
                    >
                      Use Direct PayPal API Checkout Instead
                    </button>
                  )}
                </form>
              ) : (
                <>
                  {/* Standard PayPal REST API or Sandbox Mode */}
                  {plan.monthlyPriceCents > 0 && finalCents > 0 && (
                    <div className="flex items-center justify-between p-3 rounded-lg border border-[#D4A853]/60 bg-[#D4A853]/10 text-xs">
                      <div className="flex items-center gap-2.5 font-semibold text-[#F8FAFC]">
                        <Lock className="w-4 h-4 text-[#D4A853]" />
                        <span>PayPal API Checkout</span>
                      </div>
                      <span className="text-emerald-300 font-medium">
                        {gatewayConfig.paypalConfigured ? `API Keys Active (${gatewayConfig.paypalMode})` : 'Sandbox Mode'}
                      </span>
                    </div>
                  )}

                  {plan.monthlyPriceCents > 0 && finalCents > 0 && !gatewayConfig.paypalConfigured && (
                    <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 flex items-center justify-between gap-2">
                      <label htmlFor="sim-failure" className="text-xs text-slate-400">
                        PayPal Sandbox Outcome
                      </label>
                      <select
                        id="sim-failure"
                        value={simulateFailure}
                        onChange={(e) => setSimulateFailure(e.target.value)}
                        className="text-xs bg-[#121722] border border-slate-700 rounded px-2 py-1 text-slate-200"
                      >
                        <option value="">Approved Payment (Normal)</option>
                        <option value="INSTRUMENT_DECLINED">Simulate Declined Instrument</option>
                        <option value="INSUFFICIENT_FUNDS">Simulate Insufficient Funds</option>
                        <option value="PAYER_ACCOUNT_RESTRICTED">Simulate Account Restricted</option>
                      </select>
                    </div>
                  )}

                  {paypalSandboxOrderId && (
                    <div className="p-4 rounded-lg bg-[#0B0E14] border border-[#D4A853]/50 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#F8FAFC]">
                          {liveApproveUrl ? 'PayPal Checkout Order Ready' : 'PayPal Sandbox Authorization'}
                        </span>
                        <span className="font-mono text-slate-400">{paypalSandboxOrderId}</span>
                      </div>
                      <p className="text-xs text-slate-300">
                        {liveApproveUrl
                          ? `First approve your ${formatMoney(finalCents)} USD (${cycle}) payment on PayPal, then click Complete & Activate below.`
                          : `Confirm PayPal authorization for ${formatMoney(finalCents)} USD (${cycle} recurring membership).`}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {liveApproveUrl && (
                          <a
                            href={liveApproveUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-semibold border border-[#D4A853] text-[#D4A853] rounded-lg hover:bg-[#D4A853]/10 transition-colors"
                          >
                            1. Open PayPal Approval
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={handlePayPalCapture}
                          disabled={processing}
                          className="flex-1 py-2 px-4 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {processing
                            ? 'Capturing PayPal Payment...'
                            : liveApproveUrl
                              ? '2. Complete & Activate Membership'
                              : 'Approve & Capture PayPal Payment'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaypalSandboxOrderId('');
                            setLiveApproveUrl('');
                          }}
                          className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {paymentError && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Transaction Failed</p>
                        <p className="mt-0.5 text-red-300/90">{paymentError}</p>
                      </div>
                    </div>
                  )}

                  {!paypalSandboxOrderId && (
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        disabled={processing}
                        onClick={handlePayPalStart}
                        className="w-full py-3 px-4 text-sm font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {processing
                          ? 'Creating PayPal Order...'
                          : finalCents === 0
                            ? 'Confirm Membership Update'
                            : `Pay ${formatMoney(finalCents)} with PayPal`}
                      </button>
                      {gatewayConfig.paypalConfigured && payPalMeCheckoutUrl && billingSettings.paypalMode === 'paypal_me' && (
                        <button
                          type="button"
                          onClick={() => setForcePaymentLink(true)}
                          className="w-full text-center text-xs text-slate-400 hover:text-[#D4A853] cursor-pointer"
                        >
                          Or pay using PayPal Payment Link
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
