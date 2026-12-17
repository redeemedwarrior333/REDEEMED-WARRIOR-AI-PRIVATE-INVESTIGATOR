import { useState } from 'react';
import { Bell, Check, Download, RefreshCw } from 'lucide-react';
import { formatMoney } from '../constants/plans.ts';
import {
  markNotificationRead,
  updateSubscriptionRenewal,
} from '../services/firestoreService.ts';
import { downloadReceiptHtml, formatInvoiceDate } from '../utils/receipt.ts';
import type {
  AppNotification,
  BillingCycle,
  InvoiceRecord,
  PlanDefinition,
  UserProfile,
} from '../types.ts';

interface BillingPortalViewProps {
  profile: UserProfile | null;
  activePlan: PlanDefinition;
  plans: PlanDefinition[];
  invoices: InvoiceRecord[];
  notifications: AppNotification[];
  onSignIn: () => void;
  onSelectPlan: (plan: PlanDefinition, cycle: BillingCycle) => void;
  onRefreshData: () => Promise<void>;
}

export function BillingPortalView({
  profile,
  activePlan,
  plans,
  invoices,
  notifications,
  onSignIn,
  onSelectPlan,
  onRefreshData,
}: BillingPortalViewProps) {
  const [updatingRenewal, setUpdatingRenewal] = useState(false);
  const [actionMessage, setActionMessage] = useState('');

  if (!profile) {
    return (
      <section className="max-w-4xl mx-auto px-6 py-20 text-center space-y-5">
        <h1 className="text-3xl font-bold text-[#F8FAFC]">Account & Billing Portal</h1>
        <p className="text-sm text-slate-400 max-w-lg mx-auto">
          Sign in to manage your subscription, upgrade or downgrade plans, download receipts, and review billing notifications.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-6 py-3 text-sm font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors cursor-pointer"
        >
          Sign In with Google
        </button>
      </section>
    );
  }

  const isOwner = profile.role === 'owner';
  const sortedPlans = [...plans]
    .filter((p) => p.isActive && p.id !== 'free')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const creditPct =
    profile.creditsAllowance > 0
      ? Math.min(100, Math.round((profile.creditsUsed / profile.creditsAllowance) * 100))
      : 0;

  const handleToggleCancel = async (cancelAtEnd: boolean) => {
    setUpdatingRenewal(true);
    setActionMessage('');
    try {
      await updateSubscriptionRenewal(profile, !cancelAtEnd, cancelAtEnd);
      await onRefreshData();
      setActionMessage(
        cancelAtEnd
          ? `Subscription canceled at period end (${profile.currentPeriodEnd.slice(0, 10)}). Membership access stays active until that date.`
          : 'Automatic renewal has been re-enabled for your membership.',
      );
    } finally {
      setUpdatingRenewal(false);
    }
  };

  const handleMarkRead = async (notifId: string) => {
    await markNotificationRead(notifId);
    await onRefreshData();
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#F8FAFC]">Account & Billing Management</h1>
          <p className="text-xs text-slate-400 mt-1">
            {profile.displayName} · {profile.email} · Role: {profile.customRoleTitle || profile.role}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onRefreshData()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-700 text-slate-200 rounded-lg hover:bg-slate-800 cursor-pointer self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Sync Billing State
        </button>
      </div>

      {actionMessage && (
        <div className="p-4 rounded-lg bg-[#121722] border border-[#D4A853]/60 text-xs text-slate-200">
          {actionMessage}
        </div>
      )}

      {/* Active Subscription & Quota Grid */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#121722] border border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
            <div>
              <p className="text-xs text-slate-400">Active Membership Tier</p>
              <h2 className="text-xl font-bold text-[#F8FAFC] mt-0.5">
                {activePlan.name}
                {isOwner ? ' (Owner Free Full Access)' : ''}
              </h2>
            </div>
            <div className="text-left sm:text-right text-xs">
              <p className="text-slate-400">Subscription Status</p>
              <p className="font-semibold text-[#D4A853] mt-0.5 uppercase">
                {profile.subscriptionStatus.replace(/_/g, ' ')}
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4 text-xs">
            <div>
              <p className="text-slate-400">Billing Cadence</p>
              <p className="font-semibold text-slate-100 mt-0.5 capitalize">{profile.billingCycle}</p>
            </div>
            <div>
              <p className="text-slate-400">Payment Gateway</p>
              <p className="font-semibold text-slate-100 mt-0.5 uppercase">{profile.paymentProvider}</p>
            </div>
            <div>
              <p className="text-slate-400">Current Period Ends</p>
              <p className="font-mono text-slate-100 tabular-nums mt-0.5">
                {profile.currentPeriodEnd ? profile.currentPeriodEnd.slice(0, 10) : 'N/A'}
              </p>
            </div>
          </div>

          {/* Credit Usage Bar */}
          <div className="space-y-2 pt-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Monthly AI Research Credits</span>
              <span className="font-mono text-slate-100 tabular-nums">
                {isOwner
                  ? 'Unlimited (Owner)'
                  : `${profile.creditsUsed.toLocaleString()} / ${profile.creditsAllowance.toLocaleString()} used`}
              </span>
            </div>
            <div className="w-full h-2 bg-[#0B0E14] rounded-full overflow-hidden border border-slate-800">
              <div
                className="h-full bg-[#D4A853] transition-all"
                style={{ width: `${isOwner ? 100 : creditPct}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400">{activePlan.limitsNotice}</p>
          </div>

          {/* Renewal / Cancellation Controls */}
          {!isOwner && profile.tierId !== 'free' && !profile.complimentary && (
            <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                {profile.subscriptionStatus === 'canceled_at_period_end'
                  ? `Scheduled to end on ${profile.currentPeriodEnd.slice(0, 10)}.`
                  : 'Auto-renewal is enabled for uninterrupted access.'}
              </p>
              {profile.subscriptionStatus === 'canceled_at_period_end' ? (
                <button
                  type="button"
                  disabled={updatingRenewal}
                  onClick={() => handleToggleCancel(false)}
                  className="px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] cursor-pointer disabled:opacity-50"
                >
                  Resume Auto-Renewal
                </button>
              ) : (
                <button
                  type="button"
                  disabled={updatingRenewal}
                  onClick={() => handleToggleCancel(true)}
                  className="px-4 py-2 text-xs font-semibold border border-red-800/70 text-red-300 rounded-lg hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
                >
                  Cancel Subscription at Period End
                </button>
              )}
            </div>
          )}
        </div>

        {/* Upgrade / Downgrade Plan Selector */}
        <div className="lg:col-span-5 bg-[#121722] border border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold text-[#F8FAFC]">Change Membership Plan</h2>
          <p className="text-xs text-slate-400">
            Upgrade for immediate expanded credits or switch plans at any time.
          </p>
          <div className="space-y-2.5">
            {sortedPlans.map((plan) => {
              const isCurrent = profile.tierId === plan.id && profile.subscriptionStatus !== 'expired';
              return (
                <div
                  key={plan.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#0B0E14] border border-slate-800"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F8FAFC]">{plan.name}</p>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {formatMoney(plan.monthlyPriceCents)}/mo · {plan.monthlyCredits.toLocaleString()} credits
                    </p>
                  </div>
                  {isOwner ? (
                    <span className="text-[11px] text-[#D4A853]">Owner Access</span>
                  ) : isCurrent ? (
                    <span className="text-[11px] font-semibold text-slate-400">Current</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectPlan(plan, profile.billingCycle)}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-100 rounded-lg hover:bg-[#D4A853] hover:text-[#0B0E14] transition-colors cursor-pointer"
                    >
                      {plan.monthlyPriceCents > activePlan.monthlyPriceCents ? 'Upgrade' : 'Switch'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Billing History & Receipts */}
      <div className="bg-[#121722] border border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[#F8FAFC]">Billing History & Official Receipts</h2>
          <span className="text-xs text-slate-400 tabular-nums">{invoices.length} records</span>
        </div>

        {invoices.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No invoices recorded yet. Paid upgrades and renewals generate downloadable receipts automatically.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Receipt</th>
                  <th className="py-2.5 pr-4 font-medium">Date</th>
                  <th className="py-2.5 pr-4 font-medium">Plan</th>
                  <th className="py-2.5 pr-4 font-medium">Provider</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Amount</th>
                  <th className="py-2.5 pl-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#0B0E14]/50">
                    <td className="py-3 pr-4 font-mono text-slate-200 tabular-nums">{inv.receiptNumber}</td>
                    <td className="py-3 pr-4 text-slate-400 tabular-nums">{formatInvoiceDate(inv.issuedAt)}</td>
                    <td className="py-3 pr-4 text-slate-200">
                      {inv.planName} ({inv.billingCycle})
                    </td>
                    <td className="py-3 pr-4 uppercase text-slate-300">{inv.provider}</td>
                    <td className="py-3 pr-4">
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
                        {inv.status === 'pending' ? 'Pending Verification' : inv.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-slate-100 tabular-nums">
                      {formatMoney(inv.amountCents)}
                    </td>
                    <td className="py-3 pl-4 text-right">
                      <button
                        type="button"
                        onClick={() => downloadReceiptHtml(inv)}
                        className="inline-flex items-center gap-1 text-[#D4A853] hover:underline cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Receipt
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Renewal & Payment Notifications */}
      <div className="bg-[#121722] border border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#D4A853]" />
          <h2 className="text-base font-bold text-[#F8FAFC]">Billing & Membership Notifications</h2>
        </div>

        {notifications.length === 0 ? (
          <p className="text-xs text-slate-500">No billing notifications yet.</p>
        ) : (
          <div className="space-y-2.5">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border ${
                  n.read ? 'bg-[#0B0E14]/50 border-slate-800/60' : 'bg-[#0B0E14] border-[#D4A853]/40'
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-[#F8FAFC]">{n.title}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{n.message}</p>
                </div>
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => handleMarkRead(n.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 border border-slate-700 rounded hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    Mark Read
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
