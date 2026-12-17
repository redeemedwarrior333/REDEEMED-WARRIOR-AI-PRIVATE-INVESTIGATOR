import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Gift,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Tag,
  Trash2,
  XCircle,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import { FEATURE_CATALOG, formatMoney } from '../constants/plans.ts';
import {
  adminApprovePendingInvoice,
  adminDeclinePendingInvoice,
  adminDeletePromoCode,
  adminGrantComplimentaryMembership,
  adminLoadAllInvoices,
  adminLoadAllPromoCodes,
  adminLoadAllUsers,
  adminRefundInvoice,
  adminSavePromoCode,
  ownerAssignCustomRole,
  removePlan,
  saveBillingSettings,
  savePlan,
} from '../services/firestoreService.ts';
import { parsePayPalPaymentLink } from '../utils/paypalMe.ts';
import { formatInvoiceDate } from '../utils/receipt.ts';
import type {
  BillingCycle,
  BillingSettings,
  FeatureKey,
  InvoiceRecord,
  PlanDefinition,
  PlanPaymentLinkSet,
  PromoCode,
  UserProfile,
  UserRole,
} from '../types.ts';

interface OwnerDashboardViewProps {
  profile: UserProfile;
  plans: PlanDefinition[];
  billingSettings: BillingSettings;
  paypalMeUrlEnv?: string;
  paypalConfigured?: boolean;
  paypalServerMode?: string;
  onRefreshPlans: () => Promise<void>;
  onRefreshBillingSettings: () => Promise<void>;
}

type OwnerTab = 'analytics' | 'plans' | 'members' | 'promos' | 'invoices' | 'payments';

export function OwnerDashboardView({
  profile,
  plans,
  billingSettings,
  paypalMeUrlEnv,
  paypalConfigured = false,
  paypalServerMode = 'sandbox',
  onRefreshPlans,
  onRefreshBillingSettings,
}: OwnerDashboardViewProps) {
  const [tab, setTab] = useState<OwnerTab>('analytics');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [allInvoices, setAllInvoices] = useState<InvoiceRecord[]>([]);
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [avatarFailed, setAvatarFailed] = useState(false);

  // PayPal payment link settings state
  const [ppUrl, setPpUrl] = useState(billingSettings.paypalMeUrl || paypalMeUrlEnv || '');
  const [ppPlanLinks, setPpPlanLinks] = useState<Record<string, PlanPaymentLinkSet>>(
    billingSettings.planPaymentLinks || {},
  );
  const [ppMode, setPpMode] = useState<BillingSettings['paypalMode']>(billingSettings.paypalMode);
  const [ppApprovalMode, setPpApprovalMode] = useState<BillingSettings['paypalMeApprovalMode']>(
    billingSettings.paypalMeApprovalMode,
  );
  const [ppInstructions, setPpInstructions] = useState(billingSettings.paymentInstructions);
  const [savingPayments, setSavingPayments] = useState(false);
  const [processingInvoiceId, setProcessingInvoiceId] = useState<string | null>(null);

  // Member filter & modals
  const [memberFilter, setMemberFilter] = useState<'all' | 'paid' | 'canceled' | 'free'>('all');
  const [roleTarget, setRoleTarget] = useState<UserProfile | null>(null);
  const [roleValue, setRoleValue] = useState<UserRole>('analyst');
  const [customTitle, setCustomTitle] = useState('');

  const [compTarget, setCompTarget] = useState<UserProfile | null>(null);
  const [compPlanId, setCompPlanId] = useState('pro');
  const [compCycle, setCompCycle] = useState<BillingCycle>('monthly');

  // Plan editor
  const [editingPlan, setEditingPlan] = useState<PlanDefinition | null>(null);
  const [creatingPlan, setCreatingPlan] = useState(false);
  const [newPlanId, setNewPlanId] = useState('');
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanSubtitle, setNewPlanSubtitle] = useState('');
  const [newPlanMonthlyDollars, setNewPlanMonthlyDollars] = useState('99.99');
  const [newPlanCredits, setNewPlanCredits] = useState('4000');
  const [newPlanReports, setNewPlanReports] = useState('150');

  // Promo creator
  const [promoCode, setPromoCode] = useState('');
  const [promoDiscount, setPromoDiscount] = useState('20');
  const [promoMaxUses, setPromoMaxUses] = useState('100');
  const [promoDesc, setPromoDesc] = useState('');

  const loadOwnerData = async () => {
    setLoading(true);
    try {
      const [u, inv, p] = await Promise.all([
        adminLoadAllUsers(),
        adminLoadAllInvoices(),
        adminLoadAllPromoCodes(),
      ]);
      setUsers(u);
      setAllInvoices(inv);
      setPromos(p);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOwnerData();
  }, []);

  useEffect(() => {
    setPpUrl(billingSettings.paypalMeUrl || paypalMeUrlEnv || '');
    setPpPlanLinks(billingSettings.planPaymentLinks || {});
    setPpMode(billingSettings.paypalMode);
    setPpApprovalMode(billingSettings.paypalMeApprovalMode);
    setPpInstructions(billingSettings.paymentInstructions);
  }, [billingSettings, paypalMeUrlEnv]);

  const pendingInvoices = useMemo(
    () => allInvoices.filter((i) => i.status === 'pending'),
    [allInvoices],
  );

  const parsedFallbackPreview = useMemo(() => parsePayPalPaymentLink(ppUrl), [ppUrl]);

  const analytics = useMemo(() => {
    let mrrCents = 0;
    let activePaidCount = 0;
    let canceledCount = 0;
    let expiredCount = 0;

    const tierCounts: Record<string, number> = {};
    for (const p of plans) tierCounts[p.id] = 0;

    for (const u of users) {
      tierCounts[u.tierId] = (tierCounts[u.tierId] || 0) + 1;
      if (u.subscriptionStatus === 'canceled_at_period_end') canceledCount += 1;
      if (u.subscriptionStatus === 'expired') expiredCount += 1;

      if (
        u.role !== 'owner' &&
        !u.complimentary &&
        u.tierId !== 'free' &&
        (u.subscriptionStatus === 'active' || u.subscriptionStatus === 'canceled_at_period_end')
      ) {
        activePaidCount += 1;
        const plan = plans.find((p) => p.id === u.tierId);
        if (plan) {
          mrrCents +=
            u.billingCycle === 'annual'
              ? Math.round(plan.annualPriceCents / 12)
              : plan.monthlyPriceCents;
        }
      }
    }

    const totalSubPool = activePaidCount + expiredCount;
    const churnRate =
      totalSubPool > 0
        ? (((canceledCount + expiredCount) / totalSubPool) * 100).toFixed(1)
        : '0.0';

    const failedInvoices = allInvoices.filter((i) => i.status === 'failed').length;
    const collectedRevenueCents = allInvoices
      .filter((i) => i.status === 'paid')
      .reduce((sum, i) => sum + i.amountCents, 0);

    return {
      mrrCents,
      arrCents: mrrCents * 12,
      activePaidCount,
      canceledCount,
      expiredCount,
      churnRate,
      failedInvoices,
      collectedRevenueCents,
      tierCounts,
    };
  }, [users, plans, allInvoices]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (memberFilter === 'paid') return u.tierId !== 'free' && u.subscriptionStatus === 'active';
      if (memberFilter === 'canceled')
        return u.subscriptionStatus === 'canceled_at_period_end' || u.subscriptionStatus === 'expired';
      if (memberFilter === 'free') return u.tierId === 'free';
      return true;
    });
  }, [users, memberFilter]);

  const handleSaveEditedPlan = async () => {
    if (!editingPlan) return;
    await savePlan(editingPlan);
    setEditingPlan(null);
    setStatusMsg(`Updated ${editingPlan.name} configuration.`);
    await onRefreshPlans();
  };

  const handleCreateCustomPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = newPlanId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanId || !newPlanName.trim()) return;
    const monthlyCents = Math.max(0, Math.round(Number(newPlanMonthlyDollars || 0) * 100));
    const annualCents = Math.round(monthlyCents * 12 * 0.8);
    const plan: PlanDefinition = {
      id: cleanId,
      name: newPlanName.trim(),
      subtitle: newPlanSubtitle.trim() || 'Custom intelligence tier',
      monthlyPriceCents: monthlyCents,
      annualPriceCents: annualCents,
      monthlyCredits: Math.max(0, Number(newPlanCredits || 500)),
      monthlyReports: Math.max(0, Number(newPlanReports || 20)),
      maxWorkspaces: -1,
      sortOrder: plans.length + 1,
      isActive: true,
      features: [
        'identity_search_expanded',
        'social_media_research',
        'deep_research_agent',
        'multi_source_research',
      ],
      limitsNotice: `${Number(newPlanCredits || 500).toLocaleString()} monthly AI credits · ${newPlanReports} downloadable reports/mo · Authorized public sources`,
    };
    await savePlan(plan);
    setCreatingPlan(false);
    setNewPlanId('');
    setNewPlanName('');
    setNewPlanSubtitle('');
    setStatusMsg(`Added membership tier: ${plan.name}.`);
    await onRefreshPlans();
  };

  const handleRemovePlan = async (planId: string) => {
    await removePlan(planId);
    setStatusMsg(`Removed membership tier ${planId}.`);
    await onRefreshPlans();
  };

  const handleTogglePlanFeature = (fk: FeatureKey) => {
    if (!editingPlan) return;
    const exists = editingPlan.features.includes(fk);
    setEditingPlan({
      ...editingPlan,
      features: exists
        ? editingPlan.features.filter((f) => f !== fk)
        : [...editingPlan.features, fk],
    });
  };

  const handleGrantComplimentary = async () => {
    if (!compTarget) return;
    const plan = plans.find((p) => p.id === compPlanId) || plans[1];
    await adminGrantComplimentaryMembership({
      targetUser: compTarget,
      plan,
      billingCycle: compCycle,
      grantedByEmail: profile.email,
    });
    setStatusMsg(`Granted complimentary ${plan.name} access to ${compTarget.email}.`);
    setCompTarget(null);
    await loadOwnerData();
  };

  const handleAssignRole = async () => {
    if (!roleTarget) return;
    await ownerAssignCustomRole({
      targetUser: roleTarget,
      role: roleValue,
      customRoleTitle: customTitle.trim(),
      ownerUid: profile.uid,
    });
    setStatusMsg(`Updated role for ${roleTarget.email} to ${customTitle.trim() || roleValue}.`);
    setRoleTarget(null);
    await loadOwnerData();
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoCode.trim()) return;
    const nextYear = new Date();
    nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
    await adminSavePromoCode({
      code: promoCode.trim().toUpperCase(),
      discountPercent: Number(promoDiscount || 20),
      description: promoDesc.trim() || 'Promotional membership discount',
      maxRedemptions: Number(promoMaxUses || 100),
      redemptionCount: 0,
      isActive: true,
      expiresAt: nextYear.toISOString(),
    });
    setPromoCode('');
    setPromoDesc('');
    setStatusMsg('Promotional code issued.');
    await loadOwnerData();
  };

  const handleRefund = async (invoice: InvoiceRecord) => {
    setErrorMsg('');
    const idToken = await auth.currentUser?.getIdToken();
    if (idToken && invoice.provider === 'paypal') {
      await fetch('/api/payments/refund', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          provider: invoice.provider,
          providerTransactionId: invoice.providerTransactionId,
          amountCents: invoice.amountCents,
        }),
      }).catch(() => undefined);
    }
    await adminRefundInvoice(invoice, `Refunded by ${profile.email}`);
    setStatusMsg(`Refunded invoice ${invoice.receiptNumber}.`);
    await loadOwnerData();
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');

    const cleanedFallback = ppUrl.trim();
    const parsedFallback = cleanedFallback ? parsePayPalPaymentLink(cleanedFallback) : null;
    if (cleanedFallback && !parsedFallback) {
      setErrorMsg(
        'Invalid default PayPal Payment Link. Use an https://www.paypal.com/..., https://py.pl/..., or https://paypal.me/... link.',
      );
      return;
    }

    const normalizedPlanLinks: Record<string, PlanPaymentLinkSet> = {};
    for (const [planId, pair] of Object.entries(ppPlanLinks)) {
      const mRaw = pair?.monthly?.trim() || '';
      const aRaw = pair?.annual?.trim() || '';
      const mParsed = mRaw ? parsePayPalPaymentLink(mRaw) : null;
      const aParsed = aRaw ? parsePayPalPaymentLink(aRaw) : null;
      if (mRaw && !mParsed) {
        setErrorMsg(`Invalid Monthly PayPal Payment Link for "${planId}". Must be a PayPal URL.`);
        return;
      }
      if (aRaw && !aParsed) {
        setErrorMsg(`Invalid Annual PayPal Payment Link for "${planId}". Must be a PayPal URL.`);
        return;
      }
      if (mParsed || aParsed) {
        normalizedPlanLinks[planId] = {
          ...(mParsed ? { monthly: mParsed.url } : {}),
          ...(aParsed ? { annual: aParsed.url } : {}),
        };
      }
    }

    setSavingPayments(true);
    try {
      await saveBillingSettings({
        id: 'billing',
        paypalMeUrl: parsedFallback ? parsedFallback.url : '',
        planPaymentLinks: normalizedPlanLinks,
        paypalMode: ppMode,
        paypalMeApprovalMode: ppApprovalMode,
        paymentInstructions: ppInstructions,
      });
      await onRefreshBillingSettings();
      setStatusMsg('PayPal Payment Link settings saved and live for all members.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save PayPal link settings.');
    } finally {
      setSavingPayments(false);
    }
  };

  const handleApprovePending = async (invoice: InvoiceRecord) => {
    setErrorMsg('');
    setStatusMsg('');
    const matchedPlan = plans.find((p) => p.id === invoice.planId) || plans[1];
    if (!matchedPlan) return;
    setProcessingInvoiceId(invoice.id);
    try {
      await adminApprovePendingInvoice({ invoice, plan: matchedPlan });
      setStatusMsg(
        `Verified PayPal.Me payment ${invoice.receiptNumber} and activated ${matchedPlan.name} for ${invoice.userEmail}.`,
      );
      await loadOwnerData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not verify pending payment.');
    } finally {
      setProcessingInvoiceId(null);
    }
  };

  const handleDeclinePending = async (invoice: InvoiceRecord) => {
    setErrorMsg('');
    setStatusMsg('');
    setProcessingInvoiceId(invoice.id);
    try {
      await adminDeclinePendingInvoice(
        invoice,
        `Transfer reference ${invoice.providerTransactionId} could not be matched in PayPal.Me activity. Please reply or submit a valid Transaction ID.`,
      );
      setStatusMsg(`Marked ${invoice.receiptNumber} as unverified / failed.`);
      await loadOwnerData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not decline pending payment.');
    } finally {
      setProcessingInvoiceId(null);
    }
  };

  const maxTierCount = Math.max(1, ...Object.values(analytics.tierCounts));

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">
      {/* Owner Command Header */}
      <div className="bg-[#121722] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full overflow-hidden border border-slate-700 bg-[#0B0E14] shrink-0">
            {!avatarFailed ? (
              <img
                src="/src/assets/images/avatar_owner_commander_1797402407694.jpg"
                alt="Platform Owner Portrait"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[#D4A853]">
                <Shield className="w-5 h-5" />
              </div>
            )}
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#F8FAFC]">Owner & Admin Command Console</h1>
            <p className="text-xs text-slate-400">
              {profile.email} · {profile.customRoleTitle || 'Platform Owner'} · Free Unlimited Platform Access
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadOwnerData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-slate-700 text-slate-200 rounded-lg hover:bg-slate-800 cursor-pointer self-start md:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Metrics
        </button>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 p-3.5 rounded-lg bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 p-3.5 rounded-lg bg-red-950/30 border border-red-800/60 text-xs text-red-200">
          <XCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#121722] border border-slate-800 rounded-lg w-fit">
        {(
          [
            { id: 'analytics', label: 'Revenue & Analytics' },
            { id: 'plans', label: 'Plans & Features' },
            { id: 'members', label: 'Members & Roles' },
            { id: 'promos', label: 'Promo Codes' },
            {
              id: 'invoices',
              label:
                pendingInvoices.length > 0
                  ? `Invoices & Refunds (${pendingInvoices.length} Pending)`
                  : 'Invoices & Refunds',
            },
            { id: 'payments', label: 'PayPal Payment Links' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === t.id ? 'bg-[#D4A853] text-[#0B0E14]' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: ANALYTICS */}
      {tab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#121722] border border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-400">Monthly Recurring Revenue</p>
              <p className="text-2xl font-bold text-[#D4A853] font-mono tabular-nums mt-1">
                {formatMoney(analytics.mrrCents)}
              </p>
              <p className="text-[11px] text-slate-500 tabular-nums mt-1">
                ARR Run-Rate: {formatMoney(analytics.arrCents)}
              </p>
            </div>
            <div className="bg-[#121722] border border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-400">Active Paid Members</p>
              <p className="text-2xl font-bold text-[#F8FAFC] font-mono tabular-nums mt-1">
                {analytics.activePaidCount}
              </p>
              <p className="text-[11px] text-slate-500 tabular-nums mt-1">
                Total Registered Users: {users.length}
              </p>
            </div>
            <div className="bg-[#121722] border border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-400">Churn & Cancellation Rate</p>
              <p className="text-2xl font-bold text-[#F8FAFC] font-mono tabular-nums mt-1">
                {analytics.churnRate}%
              </p>
              <p className="text-[11px] text-slate-500 tabular-nums mt-1">
                {analytics.canceledCount} pending cancel · {analytics.expiredCount} expired
              </p>
            </div>
            <div className="bg-[#121722] border border-slate-800 rounded-xl p-5">
              <p className="text-xs text-slate-400">Collected Volume</p>
              <p className="text-2xl font-bold text-[#F8FAFC] font-mono tabular-nums mt-1">
                {formatMoney(analytics.collectedRevenueCents)}
              </p>
              <p className="text-[11px] text-slate-500 tabular-nums mt-1">
                {analytics.failedInvoices} failed charge attempts logged
              </p>
            </div>
          </div>

          <div className="bg-[#121722] border border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Membership Distribution by Tier</h2>
            <div className="space-y-3">
              {plans.map((p) => {
                const count = analytics.tierCounts[p.id] || 0;
                const widthPct = Math.round((count / maxTierCount) * 100);
                return (
                  <div key={p.id} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-200 font-medium">
                        {p.id === 'free' ? 'Standard Account (No Paid Plan)' : p.name}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">{count} accounts</span>
                    </div>
                    <div className="w-full h-2.5 bg-[#0B0E14] rounded-full overflow-hidden border border-slate-800">
                      <div
                        className="h-full bg-[#D4A853]"
                        style={{ width: `${Math.max(4, widthPct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PLANS & FEATURES */}
      {tab === 'plans' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#F8FAFC]">Pricing, Credits & Feature Access</h2>
            <button
              type="button"
              onClick={() => setCreatingPlan((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Membership Tier
            </button>
          </div>

          {creatingPlan && (
            <form onSubmit={handleCreateCustomPlan} className="bg-[#121722] border border-[#D4A853]/50 rounded-xl p-5 grid sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={newPlanId}
                onChange={(e) => setNewPlanId(e.target.value)}
                placeholder="Tier ID (e.g. agency)"
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                required
              />
              <input
                type="text"
                value={newPlanName}
                onChange={(e) => setNewPlanName(e.target.value)}
                placeholder="Display Name (e.g. Agency Pro)"
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                required
              />
              <input
                type="text"
                value={newPlanSubtitle}
                onChange={(e) => setNewPlanSubtitle(e.target.value)}
                placeholder="Short subtitle"
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              />
              <input
                type="number"
                step="0.01"
                value={newPlanMonthlyDollars}
                onChange={(e) => setNewPlanMonthlyDollars(e.target.value)}
                placeholder="Monthly Price ($)"
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              />
              <input
                type="number"
                value={newPlanCredits}
                onChange={(e) => setNewPlanCredits(e.target.value)}
                placeholder="Monthly Credits"
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  value={newPlanReports}
                  onChange={(e) => setNewPlanReports(e.target.value)}
                  placeholder="Monthly Reports"
                  className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg whitespace-nowrap cursor-pointer"
                >
                  Create
                </button>
              </div>
            </form>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            {plans
              .filter((p) => p.id !== 'free')
              .map((p) => (
              <div key={p.id} className="bg-[#121722] border border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-[#D4A853] uppercase">{p.id}</p>
                    <h3 className="text-base font-bold text-[#F8FAFC]">{p.name}</h3>
                    <p className="text-xs text-slate-400">{p.subtitle}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingPlan({ ...p })}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-200 rounded-lg hover:bg-slate-700 cursor-pointer"
                    >
                      Edit
                    </button>
                    {!['free', 'pro', 'elite', 'vip'].includes(p.id) && (
                      <button
                        type="button"
                        onClick={() => handleRemovePlan(p.id)}
                        aria-label={`Remove ${p.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-slate-800">
                  <div>
                    <span className="text-slate-400">Monthly</span>
                    <p className="font-mono font-semibold text-slate-100 tabular-nums">
                      {formatMoney(p.monthlyPriceCents)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Annual</span>
                    <p className="font-mono font-semibold text-slate-100 tabular-nums">
                      {formatMoney(p.annualPriceCents)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Credits / Reports</span>
                    <p className="font-mono font-semibold text-slate-100 tabular-nums">
                      {p.monthlyCredits} / {p.monthlyReports}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {editingPlan && (
            <div className="bg-[#121722] border border-[#D4A853]/60 rounded-xl p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#F8FAFC]">Editing Tier: {editingPlan.name}</h3>
                <button
                  type="button"
                  onClick={() => setEditingPlan(null)}
                  className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid sm:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">Monthly Price (cents)</span>
                  <input
                    type="number"
                    value={editingPlan.monthlyPriceCents}
                    onChange={(e) =>
                      setEditingPlan({ ...editingPlan, monthlyPriceCents: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Annual Price (cents)</span>
                  <input
                    type="number"
                    value={editingPlan.annualPriceCents}
                    onChange={(e) =>
                      setEditingPlan({ ...editingPlan, annualPriceCents: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Monthly AI Credits</span>
                  <input
                    type="number"
                    value={editingPlan.monthlyCredits}
                    onChange={(e) =>
                      setEditingPlan({ ...editingPlan, monthlyCredits: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Monthly Report Limit</span>
                  <input
                    type="number"
                    value={editingPlan.monthlyReports}
                    onChange={(e) =>
                      setEditingPlan({ ...editingPlan, monthlyReports: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 font-mono"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300">Feature Access Toggles</p>
                <div className="grid sm:grid-cols-3 gap-2">
                  {FEATURE_CATALOG.map((f) => {
                    const checked = editingPlan.features.includes(f.key);
                    return (
                      <label
                        key={f.key}
                        className="flex items-center gap-2 p-2 rounded bg-[#0B0E14] border border-slate-800 text-xs text-slate-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleTogglePlanFeature(f.key)}
                          className="accent-[#D4A853]"
                        />
                        <span>{f.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveEditedPlan}
                className="px-5 py-2.5 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] cursor-pointer"
              >
                Save Plan Changes
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MEMBERS, COMPLIMENTARY ACCESS & ROLES */}
      {tab === 'members' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">Member Directory & Access Control</h2>
            <div className="flex gap-1 p-1 bg-[#121722] border border-slate-800 rounded-lg">
              {(['all', 'paid', 'canceled', 'free'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setMemberFilter(f)}
                  className={`px-3 py-1 text-xs font-medium rounded capitalize cursor-pointer ${
                    memberFilter === f ? 'bg-[#D4A853] text-[#0B0E14]' : 'text-slate-400'
                  }`}
                >
                  {f === 'free' ? 'standard' : f}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#121722] border border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="p-3.5 font-medium">User</th>
                  <th className="p-3.5 font-medium">Role / Title</th>
                  <th className="p-3.5 font-medium">Tier</th>
                  <th className="p-3.5 font-medium">Status</th>
                  <th className="p-3.5 font-medium">Credits</th>
                  <th className="p-3.5 font-medium text-right">Owner Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredUsers.map((u) => (
                  <tr key={u.uid} className="hover:bg-[#0B0E14]/50">
                    <td className="p-3.5">
                      <p className="font-semibold text-slate-100">{u.displayName}</p>
                      <p className="text-slate-400">{u.email}</p>
                    </td>
                    <td className="p-3.5 text-slate-300">
                      {u.customRoleTitle || u.role}
                    </td>
                    <td className="p-3.5 uppercase font-mono text-[#D4A853]">
                      {u.tierId === 'free' ? 'standard' : u.tierId} {u.complimentary ? '(Comp)' : ''}
                    </td>
                    <td className="p-3.5 text-slate-300">{u.subscriptionStatus}</td>
                    <td className="p-3.5 font-mono tabular-nums text-slate-300">
                      {u.creditsUsed} / {u.creditsAllowance}
                    </td>
                    <td className="p-3.5 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setCompTarget(u);
                          setCompPlanId('elite');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-800 text-slate-200 rounded hover:bg-slate-700 cursor-pointer"
                      >
                        <Gift className="w-3 h-3 text-[#D4A853]" />
                        Grant Comp
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRoleTarget(u);
                          setRoleValue(u.role);
                          setCustomTitle(u.customRoleTitle || '');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-slate-700 text-slate-200 rounded hover:border-[#D4A853] cursor-pointer"
                      >
                        <Shield className="w-3 h-3" />
                        Set Role
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {compTarget && (
            <div className="bg-[#121722] border border-[#D4A853]/60 rounded-xl p-5 flex flex-wrap items-end gap-3">
              <div>
                <p className="text-xs font-semibold text-[#F8FAFC]">Grant Complimentary Membership</p>
                <p className="text-xs text-slate-400">{compTarget.email}</p>
              </div>
              <select
                value={compPlanId}
                onChange={(e) => setCompPlanId(e.target.value)}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              >
                {plans
                  .filter((p) => p.id !== 'free')
                  .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                value={compCycle}
                onChange={(e) => setCompCycle(e.target.value as BillingCycle)}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              >
                <option value="monthly">1 Month Complimentary</option>
                <option value="annual">1 Year Complimentary</option>
              </select>
              <button
                type="button"
                onClick={handleGrantComplimentary}
                className="px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg cursor-pointer"
              >
                Confirm Grant
              </button>
              <button
                type="button"
                onClick={() => setCompTarget(null)}
                className="px-3 py-2 text-xs text-slate-400 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {roleTarget && (
            <div className="bg-[#121722] border border-[#D4A853]/60 rounded-xl p-5 flex flex-wrap items-end gap-3">
              <div>
                <p className="text-xs font-semibold text-[#F8FAFC]">Assign Custom User Role</p>
                <p className="text-xs text-slate-400">{roleTarget.email}</p>
              </div>
              <select
                value={roleValue}
                onChange={(e) => setRoleValue(e.target.value as UserRole)}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              >
                <option value="member">member</option>
                <option value="analyst">analyst</option>
                <option value="admin">admin</option>
                <option value="owner">owner</option>
              </select>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Custom Role Title (e.g. Lead OSINT Investigator)"
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 min-w-[240px]"
              />
              <button
                type="button"
                onClick={handleAssignRole}
                className="px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg cursor-pointer"
              >
                Save Role
              </button>
              <button
                type="button"
                onClick={() => setRoleTarget(null)}
                className="px-3 py-2 text-xs text-slate-400 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PROMO CODES */}
      {tab === 'promos' && (
        <div className="space-y-6">
          <form onSubmit={handleCreatePromo} className="bg-[#121722] border border-slate-800 rounded-xl p-5 grid sm:grid-cols-4 gap-3">
            <input
              type="text"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              placeholder="Code (e.g. WARRIOR20)"
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              required
            />
            <input
              type="number"
              min="1"
              max="100"
              value={promoDiscount}
              onChange={(e) => setPromoDiscount(e.target.value)}
              placeholder="Discount %"
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              required
            />
            <input
              type="number"
              min="1"
              value={promoMaxUses}
              onChange={(e) => setPromoMaxUses(e.target.value)}
              placeholder="Max Redemptions"
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] cursor-pointer"
            >
              <Tag className="w-3.5 h-3.5" />
              Issue Promo Code
            </button>
            <input
              type="text"
              value={promoDesc}
              onChange={(e) => setPromoDesc(e.target.value)}
              placeholder="Description (e.g. 20% launch discount)"
              className="sm:col-span-4 px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
            />
          </form>

          <div className="bg-[#121722] border border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="p-3.5 font-medium">Code</th>
                  <th className="p-3.5 font-medium">Discount</th>
                  <th className="p-3.5 font-medium">Redemptions</th>
                  <th className="p-3.5 font-medium">Status</th>
                  <th className="p-3.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {promos.map((pr) => (
                  <tr key={pr.code}>
                    <td className="p-3.5 font-mono font-semibold text-[#D4A853]">{pr.code}</td>
                    <td className="p-3.5 tabular-nums text-slate-200">{pr.discountPercent}% off</td>
                    <td className="p-3.5 font-mono tabular-nums text-slate-300">
                      {pr.redemptionCount} / {pr.maxRedemptions}
                    </td>
                    <td className="p-3.5 text-slate-300">{pr.isActive ? 'Active' : 'Disabled'}</td>
                    <td className="p-3.5 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await adminDeletePromoCode(pr.code);
                          await loadOwnerData();
                        }}
                        className="text-slate-400 hover:text-red-400 cursor-pointer"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: INVOICES & REFUNDS */}
      {tab === 'invoices' && (
        <div className="space-y-6">
          {pendingInvoices.length > 0 && (
            <div className="bg-[#121722] border border-[#D4A853]/50 rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Pending PayPal Verifications ({pendingInvoices.length})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Match the PayPal Transaction ID against your PayPal activity, then verify to activate membership immediately.
                </p>
              </div>
              <div className="space-y-3">
                {pendingInvoices.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-lg bg-[#0B0E14] border border-slate-800"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[#D4A853]">
                          {inv.receiptNumber}
                        </span>
                        <span className="text-slate-200 font-medium">{inv.userEmail}</span>
                        <span className="text-slate-400">
                          · {inv.planName} ({inv.billingCycle})
                        </span>
                      </div>
                      <p className="text-slate-300 font-mono">
                        Transaction Ref: {inv.providerTransactionId} · Amount:{' '}
                        <span className="text-emerald-400 font-semibold">
                          {formatMoney(inv.amountCents)}
                        </span>
                      </p>
                      {inv.refundReason && (
                        <p className="text-slate-400">Payer note: {inv.refundReason}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={processingInvoiceId === inv.id}
                        onClick={() => handleApprovePending(inv)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] disabled:opacity-60 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verify & Activate
                      </button>
                      <button
                        type="button"
                        disabled={processingInvoiceId === inv.id}
                        onClick={() => handleDeclinePending(inv)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-red-800/70 text-red-300 rounded-lg hover:bg-red-950/40 disabled:opacity-60 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-[#121722] border border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="p-3.5 font-medium">Receipt</th>
                  <th className="p-3.5 font-medium">Member</th>
                  <th className="p-3.5 font-medium">Plan</th>
                  <th className="p-3.5 font-medium">Gateway</th>
                  <th className="p-3.5 font-medium">Status</th>
                  <th className="p-3.5 font-medium text-right">Amount</th>
                  <th className="p-3.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {allInvoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#0B0E14]/50">
                    <td className="p-3.5 font-mono text-slate-200">
                      <div>{inv.receiptNumber}</div>
                      <div className="text-[11px] text-slate-500">{formatInvoiceDate(inv.issuedAt)}</div>
                    </td>
                    <td className="p-3.5 text-slate-300">{inv.userEmail}</td>
                    <td className="p-3.5 text-slate-200">
                      {inv.planName} ({inv.billingCycle})
                    </td>
                    <td className="p-3.5 uppercase text-slate-400">{inv.provider}</td>
                    <td className="p-3.5">
                      <span
                        className={`font-medium capitalize ${
                          inv.status === 'paid'
                            ? 'text-emerald-400'
                            : inv.status === 'pending'
                              ? 'text-[#D4A853]'
                              : inv.status === 'refunded'
                                ? 'text-amber-400'
                                : 'text-red-400'
                        }`}
                      >
                        {inv.status}
                      </span>
                      {inv.refundReason && (
                        <p className="text-[11px] text-slate-500 max-w-xs truncate">{inv.refundReason}</p>
                      )}
                    </td>
                    <td className="p-3.5 text-right font-mono tabular-nums text-slate-100">
                      {formatMoney(inv.amountCents)}
                    </td>
                    <td className="p-3.5 text-right">
                      {inv.status === 'paid' && inv.amountCents > 0 && (
                        <button
                          type="button"
                          onClick={() => handleRefund(inv)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-amber-700/70 text-amber-300 rounded hover:bg-amber-950/40 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Issue Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: PAYPAL PAYMENT LINKS SETUP */}
      {tab === 'payments' && (
        <form
          onSubmit={handleSavePaymentSettings}
          className="bg-[#121722] border border-slate-800 rounded-xl p-6 space-y-6 max-w-4xl"
        >
          <div>
            <h2 className="text-base font-bold text-[#F8FAFC] flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#D4A853]" />
              PayPal Checkout & Payment Links
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              {paypalConfigured
                ? `PayPal REST API keys are configured on the server (${paypalServerMode} mode). Checkout automatically uses your PayPal API keys, with your PayPal Payment Links available as a fallback option.`
                : 'Paste your PayPal Payment Links (paypal.com/ncp/payment/..., py.pl/..., subscription links, or paypal.me/...). Per-plan links take priority during checkout.'}
            </p>
          </div>

          {paypalConfigured && (
            <div className="flex items-center gap-2.5 p-3.5 rounded-lg bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                PayPal API Keys Active ({paypalServerMode} environment configured, with automatic OAuth environment detection). Members are routed through automated PayPal order creation and instant activation.
              </span>
            </div>
          )}

          {/* Per-Plan PayPal Payment Links */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#D4A853]">
              Per-Tier PayPal Payment Links
            </h3>
            <div className="space-y-3">
              {plans
                .filter((p) => p.monthlyPriceCents > 0)
                .map((p) => {
                  const currentPair = ppPlanLinks[p.id] || {};
                  const mParsed = currentPair.monthly?.trim()
                    ? parsePayPalPaymentLink(currentPair.monthly)
                    : null;
                  const aParsed = currentPair.annual?.trim()
                    ? parsePayPalPaymentLink(currentPair.annual)
                    : null;
                  return (
                    <div
                      key={p.id}
                      className="p-4 rounded-lg bg-[#0B0E14] border border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-[#F8FAFC]">{p.name}</span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {formatMoney(p.monthlyPriceCents)}/mo · {formatMoney(p.annualPriceCents)}/yr
                        </span>
                      </div>

                      <div className="grid md:grid-cols-2 gap-3 text-xs">
                        <label className="block space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-300">Monthly Payment Link</span>
                            {mParsed && (
                              <a
                                href={mParsed.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[#D4A853] hover:underline"
                              >
                                Test <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          <input
                            type="text"
                            value={currentPair.monthly || ''}
                            onChange={(e) =>
                              setPpPlanLinks((prev) => ({
                                ...prev,
                                [p.id]: { ...prev[p.id], monthly: e.target.value },
                              }))
                            }
                            placeholder="https://www.paypal.com/ncp/payment/..."
                            className="w-full px-3 py-2 bg-[#121722] border border-slate-800 rounded-lg text-slate-100 font-mono text-[11px]"
                          />
                          {currentPair.monthly?.trim() && !mParsed && (
                            <p className="text-[11px] text-red-400">Must be a valid PayPal URL.</p>
                          )}
                        </label>

                        <label className="block space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-300">Annual Payment Link</span>
                            {aParsed && (
                              <a
                                href={aParsed.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-[#D4A853] hover:underline"
                              >
                                Test <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          <input
                            type="text"
                            value={currentPair.annual || ''}
                            onChange={(e) =>
                              setPpPlanLinks((prev) => ({
                                ...prev,
                                [p.id]: { ...prev[p.id], annual: e.target.value },
                              }))
                            }
                            placeholder="https://www.paypal.com/ncp/payment/..."
                            className="w-full px-3 py-2 bg-[#121722] border border-slate-800 rounded-lg text-slate-100 font-mono text-[11px]"
                          />
                          {currentPair.annual?.trim() && !aParsed && (
                            <p className="text-[11px] text-red-400">Must be a valid PayPal URL.</p>
                          )}
                        </label>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="space-y-4 text-xs pt-2 border-t border-slate-800">
            <label className="block space-y-1.5">
              <span className="font-medium text-slate-200">
                Default / Fallback PayPal Payment Link (Optional)
              </span>
              <input
                type="text"
                value={ppUrl}
                onChange={(e) => setPpUrl(e.target.value)}
                placeholder="https://www.paypal.com/ncp/payment/... or https://paypal.me/YourHandle"
                className="w-full px-3.5 py-2.5 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 font-mono"
              />
              {parsedFallbackPreview ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-emerald-400">
                  <span>
                    Valid {parsedFallbackPreview.kind === 'paypal_me' ? 'PayPal.Me handle' : 'PayPal Payment Link'}:{' '}
                    <span className="font-mono break-all">{parsedFallbackPreview.url}</span>
                  </span>
                  <a
                    href={parsedFallbackPreview.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#D4A853] hover:underline shrink-0"
                  >
                    Test Link <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              ) : ppUrl.trim() ? (
                <p className="text-[11px] text-red-400">
                  Invalid PayPal URL. Paste a link from paypal.com, py.pl, or paypal.me.
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Used if any tier above does not have its own Monthly or Annual PayPal Payment Link.
                </p>
              )}
            </label>

            <div className="grid sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="font-medium text-slate-200">Checkout Mode</span>
                <select
                  value={ppMode}
                  onChange={(e) => setPpMode(e.target.value as BillingSettings['paypalMode'])}
                  className="w-full px-3 py-2.5 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="paypal_me">PayPal Payment Link (Recommended)</option>
                  <option value="sandbox">PayPal Sandbox Simulation</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="font-medium text-slate-200">Activation Workflow</span>
                <select
                  value={ppApprovalMode}
                  onChange={(e) =>
                    setPpApprovalMode(e.target.value as BillingSettings['paypalMeApprovalMode'])
                  }
                  className="w-full px-3 py-2.5 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="manual_verify">Owner Verification Queue (Recommended)</option>
                  <option value="instant_provisional">Instant Provisional Activation</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="font-medium text-slate-200">Member Payment Instructions</span>
              <textarea
                rows={3}
                value={ppInstructions}
                onChange={(e) => setPpInstructions(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={savingPayments}
            className="px-5 py-2.5 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] disabled:opacity-60 cursor-pointer"
          >
            {savingPayments ? 'Saving PayPal Payment Links...' : 'Save PayPal Payment Links'}
          </button>
        </form>
      )}
    </div>
  );
}
