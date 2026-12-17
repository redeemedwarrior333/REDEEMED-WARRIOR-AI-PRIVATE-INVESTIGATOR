import { useCallback, useEffect, useMemo, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from './firebase.ts';
import { DEFAULT_PLANS, OWNER_EMAIL } from './constants/plans.ts';
import {
  activatePaidSubscription,
  DEFAULT_BILLING_SETTINGS,
  ensureUserProfile,
  loadBillingSettings,
  loadPlans,
  loadUserInvestigations,
  loadUserInvoices,
  loadUserNotifications,
  loadUserWorkspaces,
  seedDefaultPlansIfMissing,
} from './services/firestoreService.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { TopBar, type ActiveSection } from './components/TopBar.tsx';
import { LandingView } from './components/LandingView.tsx';
import { WorkbenchView } from './components/WorkbenchView.tsx';
import { BillingPortalView } from './components/BillingPortalView.tsx';
import { OwnerDashboardView } from './components/OwnerDashboardView.tsx';
import { CheckoutModal } from './components/CheckoutModal.tsx';
import type {
  AppNotification,
  BillingCycle,
  BillingSettings,
  InvestigationRecord,
  InvoiceRecord,
  PendingLookup,
  PlanDefinition,
  UserProfile,
  WorkspaceRecord,
} from './types.ts';

// Inside the Capacitor Android WebView (the APK), Google blocks OAuth popups
// (accounts.google.com refuses embedded WebView popups), so use the redirect
// flow there. On the deployed web app, keep the nicer popup flow.
const isNativeWebView = () =>
  typeof window !== 'undefined' &&
  Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

async function googleSignIn(): Promise<void> {
  if (isNativeWebView()) {
    await signInWithRedirect(auth, googleProvider);
  } else {
    await signInWithPopup(auth, googleProvider);
  }
}

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  const [plans, setPlans] = useState<PlanDefinition[]>(DEFAULT_PLANS);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [investigations, setInvestigations] = useState<InvestigationRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const [activeSection, setActiveSection] = useState<ActiveSection>('overview');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [pendingLookup, setPendingLookup] = useState<PendingLookup | null>(null);
  const [checkoutTarget, setCheckoutTarget] = useState<{
    plan: PlanDefinition;
    cycle: BillingCycle;
  } | null>(null);

  const [billingSettings, setBillingSettings] = useState<BillingSettings>(DEFAULT_BILLING_SETTINGS);
  const [gatewayConfig, setGatewayConfig] = useState<{
    paypalConfigured: boolean;
    paypalMode: string;
    paypalMeUrlEnv?: string;
  }>({
    paypalConfigured: false,
    paypalMode: 'sandbox',
    paypalMeUrlEnv: '',
  });

  const refreshPlans = useCallback(async () => {
    const loaded = await loadPlans();
    setPlans(loaded);
    return loaded;
  }, []);

  const refreshBillingSettings = useCallback(async () => {
    const loaded = await loadBillingSettings();
    setBillingSettings(loaded);
    return loaded;
  }, []);

  const refreshUserData = useCallback(
    async (currentUser?: User | null, currentPlans?: PlanDefinition[]) => {
      const targetUser = currentUser ?? firebaseUser;
      if (!targetUser) return;
      const planList = currentPlans ?? plans;

      const userEmail = (targetUser.email || '').toLowerCase();
      if (userEmail === OWNER_EMAIL.toLowerCase()) {
        await seedDefaultPlansIfMissing().catch(() => undefined);
      }

      const [prof, ws, invs, bills, notifs] = await Promise.all([
        ensureUserProfile(targetUser, planList),
        loadUserWorkspaces(targetUser.uid),
        loadUserInvestigations(targetUser.uid),
        loadUserInvoices(targetUser.uid),
        loadUserNotifications(targetUser.uid),
      ]);
      setProfile(prof);
      setWorkspaces(ws);
      setInvestigations(invs);
      setInvoices(bills);
      setNotifications(notifs);
    },
    [firebaseUser, plans],
  );

  useEffect(() => {
    refreshPlans().catch(() => undefined);
    refreshBillingSettings().catch(() => undefined);
    fetch('/api/payments/config')
      .then((r) => r.json())
      .then((cfg) => setGatewayConfig(cfg))
      .catch(() => undefined);
  }, [refreshPlans, refreshBillingSettings]);

  useEffect(() => {
    // Resolve a pending redirect sign-in (Capacitor APK flow) if present.
    // onAuthStateChanged below then fires with the signed-in user.
    getRedirectResult(auth).catch(() => undefined);
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        try {
          const latestPlans = await refreshPlans();
          await refreshUserData(user, latestPlans);
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : 'Unable to load account profile.');
        }
      } else {
        setProfile(null);
        setWorkspaces([]);
        setInvestigations([]);
        setInvoices([]);
        setNotifications([]);
      }
    });
    return unsub;
  }, [refreshPlans, refreshUserData]);

  // Capture returning live PayPal order if present in URL
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;
    const params = new URLSearchParams(window.location.search);
    const paypalReturn = params.get('paypal_return');
    const orderId = params.get('token');
    const planId = params.get('plan_id');
    const returnCycle: BillingCycle = params.get('cycle') === 'annual' ? 'annual' : 'monthly';
    const returnPromo = params.get('promo') || '';
    const returnDiscount = Math.max(0, Number(params.get('discount') || 0) || 0);
    if (paypalReturn !== '1' || !orderId || !planId) return;

    const matchedPlan = plans.find((p) => p.id === planId);
    if (!matchedPlan) return;

    (async () => {
      try {
        const idToken = await firebaseUser.getIdToken();
        const resp = await fetch('/api/payments/paypal/capture-order', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ orderId }),
        });
        if (resp.ok) {
          const captured = await resp.json();
          const fallbackCents =
            returnCycle === 'annual'
              ? matchedPlan.annualPriceCents
              : matchedPlan.monthlyPriceCents;
          const amountCents =
            typeof captured.capturedAmountCents === 'number'
              ? captured.capturedAmountCents
              : Math.max(0, fallbackCents - returnDiscount);
          await activatePaidSubscription({
            profile,
            plan: matchedPlan,
            billingCycle: returnCycle,
            provider: 'paypal',
            providerTransactionId: captured.providerTransactionId,
            receiptNumber: captured.receiptNumber,
            amountCents,
            discountCents: returnDiscount,
            promoCode: returnPromo,
          });
          await refreshUserData(firebaseUser, plans);
          setActiveSection('billing');
        }
      } finally {
        window.history.replaceState({}, '', window.location.pathname);
      }
    })();
  }, [authReady, firebaseUser, profile, plans, refreshUserData]);

  const handleSignIn = async () => {
    setAuthError('');
    setAuthLoading(true);
    try {
      await googleSignIn();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was canceled or blocked.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    setAuthLoading(true);
    try {
      await signOut(auth);
      setActiveSection('overview');
    } finally {
      setAuthLoading(false);
    }
  };

  const activePlan = useMemo(() => {
    if (!profile) return plans.find((p) => p.id === 'pro') || DEFAULT_PLANS[1];
    if (profile.role === 'owner') {
      return plans.find((p) => p.id === 'vip') || DEFAULT_PLANS[3];
    }
    if (profile.subscriptionStatus === 'expired' || profile.tierId === 'free') {
      return DEFAULT_PLANS[0];
    }
    return plans.find((p) => p.id === profile.tierId) || DEFAULT_PLANS[0];
  }, [profile, plans]);

  const isAdminOrOwner = Boolean(
    profile && (profile.role === 'owner' || profile.role === 'admin' || profile.email.toLowerCase() === OWNER_EMAIL.toLowerCase()),
  );

  const handleSelectPlan = (plan: PlanDefinition, cycle: BillingCycle) => {
    if (!profile) {
      handleSignIn();
      return;
    }
    setCheckoutTarget({ plan, cycle });
  };

  const handleStartLookup = async (lookup: PendingLookup) => {
    setPendingLookup(lookup);
    if (firebaseUser) {
      setActiveSection('workbench');
      return;
    }
    setAuthError('');
    setAuthLoading(true);
    try {
      await googleSignIn();
      setActiveSection('workbench');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was canceled or blocked.');
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0E14] text-[#F1F5F9]">
      <TopBar
        activeSection={activeSection}
        onNavigate={setActiveSection}
        isSignedIn={Boolean(firebaseUser)}
        isAdminOrOwner={isAdminOrOwner}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        authLoading={authLoading}
      />

      {/* Mobile Navigation Bar */}
      <div className="no-print md:hidden border-b border-slate-800 bg-[#121722] px-4 py-2 flex items-center gap-3 overflow-x-auto text-xs">
        {(['overview', 'workbench', 'memberships', 'billing'] as const).map((sec) => (
          <button
            key={sec}
            type="button"
            onClick={() => setActiveSection(sec)}
            className={`capitalize whitespace-nowrap shrink-0 py-1 px-2 rounded ${
              activeSection === sec ? 'text-[#D4A853] font-semibold' : 'text-slate-400'
            }`}
          >
            {sec}
          </button>
        ))}
        {isAdminOrOwner && (
          <button
            type="button"
            onClick={() => setActiveSection('owner')}
            className={`whitespace-nowrap shrink-0 py-1 px-2 rounded ${
              activeSection === 'owner' ? 'text-[#D4A853] font-semibold' : 'text-slate-400'
            }`}
          >
            Owner Console
          </button>
        )}
      </div>

      {authError && (
        <div className="max-w-7xl mx-auto w-full px-6 pt-4">
          <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
            {authError}
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeSection === 'overview' && (
          <LandingView
            plans={plans}
            profile={profile}
            billingCycle={billingCycle}
            onChangeBillingCycle={setBillingCycle}
            onSelectPlan={handleSelectPlan}
            onStartLookup={handleStartLookup}
            onOpenWorkbench={() => setActiveSection('workbench')}
            onSignIn={handleSignIn}
          />
        )}

        {activeSection === 'memberships' && (
          <LandingView
            plans={plans}
            profile={profile}
            billingCycle={billingCycle}
            onChangeBillingCycle={setBillingCycle}
            onSelectPlan={handleSelectPlan}
            onStartLookup={handleStartLookup}
            onOpenWorkbench={() => setActiveSection('workbench')}
            onSignIn={handleSignIn}
            showPricingOnly
          />
        )}

        {activeSection === 'workbench' && (
          <WorkbenchView
            profile={profile}
            activePlan={activePlan}
            workspaces={workspaces}
            investigations={investigations}
            pendingLookup={pendingLookup}
            onClearPendingLookup={() => setPendingLookup(null)}
            onRefreshData={async () => refreshUserData()}
            onSignIn={handleSignIn}
            onUpgradeRequest={() => setActiveSection('memberships')}
          />
        )}

        {activeSection === 'billing' && (
          <BillingPortalView
            profile={profile}
            activePlan={activePlan}
            plans={plans}
            invoices={invoices}
            notifications={notifications}
            onSignIn={handleSignIn}
            onSelectPlan={handleSelectPlan}
            onRefreshData={async () => refreshUserData()}
          />
        )}

        {activeSection === 'owner' && isAdminOrOwner && profile && (
          <OwnerDashboardView
            profile={profile}
            plans={plans}
            billingSettings={billingSettings}
            paypalMeUrlEnv={gatewayConfig.paypalMeUrlEnv}
            paypalConfigured={gatewayConfig.paypalConfigured}
            paypalServerMode={gatewayConfig.paypalMode}
            onRefreshPlans={async () => {
              const latest = await refreshPlans();
              await refreshUserData(firebaseUser, latest);
            }}
            onRefreshBillingSettings={async () => {
              await refreshBillingSettings();
            }}
          />
        )}
      </main>

      {checkoutTarget && profile && (
        <CheckoutModal
          plan={checkoutTarget.plan}
          initialCycle={checkoutTarget.cycle}
          profile={profile}
          billingSettings={billingSettings}
          gatewayConfig={gatewayConfig}
          onClose={() => setCheckoutTarget(null)}
          onSuccess={async () => {
            await refreshUserData();
          }}
        />
      )}

      <footer className="no-print border-t border-slate-800/80 py-8 px-6 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <p className="font-medium text-slate-400">Redeemed Warrior AI Private Investigator</p>
          <p>
            All investigations rely exclusively on authorized, legally accessible public sources. Third-party source limits apply.
          </p>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
