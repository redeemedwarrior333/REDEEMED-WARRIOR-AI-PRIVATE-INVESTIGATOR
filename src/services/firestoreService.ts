import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import { DEFAULT_PLANS, OWNER_EMAIL } from '../constants/plans.ts';
import type {
  AppNotification,
  BillingCycle,
  BillingSettings,
  CitationItem,
  InvestigationRecord,
  InvoiceRecord,
  PaymentProvider,
  PlanDefinition,
  PlanPaymentLinkSet,
  PromoCode,
  TimelineEvent,
  UserProfile,
  UserRole,
  WorkspaceRecord,
} from '../types.ts';

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function addPeriodIso(startIso: string, cycle: BillingCycle): string {
  const d = new Date(startIso);
  if (cycle === 'annual') {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return d.toISOString();
}

export async function loadPlans(): Promise<PlanDefinition[]> {
  const path = 'plans';
  try {
    const snap = await getDocs(query(collection(db, path), orderBy('sortOrder', 'asc'), limit(20)));
    if (snap.empty) {
      return DEFAULT_PLANS;
    }
    return snap.docs.map((d) => ({ ...(d.data() as PlanDefinition), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function seedDefaultPlansIfMissing(): Promise<void> {
  const path = 'plans';
  try {
    const snap = await getDocs(query(collection(db, path), limit(1)));
    if (!snap.empty) return;
    const batch = writeBatch(db);
    for (const plan of DEFAULT_PLANS) {
      batch.set(doc(db, path, plan.id), {
        ...plan,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function savePlan(plan: PlanDefinition): Promise<void> {
  const path = `plans/${plan.id}`;
  try {
    await setDoc(doc(db, 'plans', plan.id), {
      id: plan.id.slice(0, 64),
      name: plan.name.slice(0, 80),
      subtitle: plan.subtitle.slice(0, 120),
      monthlyPriceCents: Math.max(0, Math.round(plan.monthlyPriceCents)),
      annualPriceCents: Math.max(0, Math.round(plan.annualPriceCents)),
      monthlyCredits: Math.max(0, Math.round(plan.monthlyCredits)),
      monthlyReports: Math.max(0, Math.round(plan.monthlyReports)),
      maxWorkspaces: Math.max(-1, Math.round(plan.maxWorkspaces)),
      sortOrder: Math.max(0, Math.round(plan.sortOrder)),
      isActive: Boolean(plan.isActive),
      features: plan.features.slice(0, 30),
      limitsNotice: plan.limitsNotice.slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removePlan(planId: string): Promise<void> {
  const path = `plans/${planId}`;
  try {
    await deleteDoc(doc(db, 'plans', planId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function ensureUserProfile(firebaseUser: User, plans: PlanDefinition[]): Promise<UserProfile> {
  const path = `users/${firebaseUser.uid}`;
  const isOwner = (firebaseUser.email || '').toLowerCase() === OWNER_EMAIL.toLowerCase();
  const nowIso = new Date().toISOString();

  try {
    const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
    if (!snap.exists()) {
      const vipPlan = plans.find((p) => p.id === 'vip') || DEFAULT_PLANS[3];
      const standardAccount = DEFAULT_PLANS[0];
      const profilePayload: Record<string, unknown> = {
        uid: firebaseUser.uid,
        email: (firebaseUser.email || 'user@example.com').slice(0, 160),
        displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Investigator').slice(0, 120),
        role: isOwner ? 'owner' : 'member',
        customRoleTitle: isOwner ? 'Platform Owner' : '',
        tierId: isOwner ? 'vip' : 'free',
        billingCycle: 'monthly',
        subscriptionStatus: 'active',
        paymentProvider: isOwner ? 'owner_free' : 'none',
        autoRenew: !isOwner,
        currentPeriodStart: nowIso,
        currentPeriodEnd: addPeriodIso(nowIso, isOwner ? 'annual' : 'monthly'),
        creditsAllowance: isOwner ? vipPlan.monthlyCredits : standardAccount.monthlyCredits,
        creditsUsed: 0,
        reportsLimit: isOwner ? vipPlan.monthlyReports : standardAccount.monthlyReports,
        reportsUsed: 0,
        complimentary: isOwner,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', firebaseUser.uid), profilePayload);
      const created = await getDoc(doc(db, 'users', firebaseUser.uid));
      return created.data() as UserProfile;
    }

    let profile = snap.data() as UserProfile;

    // Lifecycle check: automatically handle expiration or renewal when period ends
    if (profile.role !== 'owner' && profile.tierId !== 'free' && profile.currentPeriodEnd) {
      const endTs = Date.parse(profile.currentPeriodEnd);
      if (!Number.isNaN(endTs) && Date.now() > endTs) {
        if (profile.subscriptionStatus === 'canceled_at_period_end' || !profile.autoRenew) {
          const standardAccount = DEFAULT_PLANS[0];
          const batch = writeBatch(db);
          batch.update(doc(db, 'users', profile.uid), {
            tierId: 'free',
            billingCycle: 'monthly',
            subscriptionStatus: 'expired',
            paymentProvider: 'none',
            autoRenew: false,
            currentPeriodStart: nowIso,
            currentPeriodEnd: addPeriodIso(nowIso, 'monthly'),
            creditsAllowance: standardAccount.monthlyCredits,
            creditsUsed: 0,
            reportsLimit: 0,
            reportsUsed: 0,
            updatedAt: serverTimestamp(),
          });
          const notifId = newId('notif');
          batch.set(doc(db, 'notifications', notifId), {
            userId: profile.uid,
            type: 'subscription_expired',
            title: 'Membership Period Ended',
            message: 'Your paid billing period ended. Select Pro, Elite, or VIP in Billing to restore access.',
            read: false,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
          const refreshed = await getDoc(doc(db, 'users', profile.uid));
          profile = refreshed.data() as UserProfile;
        }
      }
    }

    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function validatePromoCode(codeInput: string): Promise<PromoCode | null> {
  const clean = codeInput.trim().toUpperCase();
  if (!clean || !/^[A-Z0-9_\-]+$/.test(clean)) return null;
  const path = `promoCodes/${clean}`;
  try {
    const snap = await getDoc(doc(db, 'promoCodes', clean));
    if (!snap.exists()) return null;
    const promo = snap.data() as PromoCode;
    if (!promo.isActive) return null;
    if (promo.redemptionCount >= promo.maxRedemptions) return null;
    if (promo.expiresAt && Date.parse(promo.expiresAt) < Date.now()) return null;
    return promo;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function activatePaidSubscription(params: {
  profile: UserProfile;
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  provider: PaymentProvider;
  providerTransactionId: string;
  receiptNumber: string;
  amountCents: number;
  discountCents: number;
  promoCode: string;
}): Promise<{ invoice: InvoiceRecord }> {
  const invoiceId = newId('inv');
  const notifId = newId('notif');
  const startIso = new Date().toISOString();
  const endIso = addPeriodIso(startIso, params.billingCycle);

  const invoicePayload: InvoiceRecord = {
    id: invoiceId,
    userId: params.profile.uid,
    userEmail: params.profile.email.slice(0, 160),
    planId: params.plan.id,
    planName: params.plan.name.slice(0, 80),
    billingCycle: params.billingCycle,
    provider: params.provider,
    providerTransactionId: params.providerTransactionId.slice(0, 160),
    amountCents: Math.max(0, Math.round(params.amountCents)),
    discountCents: Math.max(0, Math.round(params.discountCents)),
    promoCode: params.promoCode.slice(0, 32),
    currency: 'USD',
    status: 'paid',
    receiptNumber: params.receiptNumber.slice(0, 40),
    refundReason: '',
    issuedAt: serverTimestamp(),
  };

  const path = `users/${params.profile.uid}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invoiceId), invoicePayload);
    batch.update(doc(db, 'users', params.profile.uid), {
      tierId: params.plan.id,
      billingCycle: params.billingCycle,
      subscriptionStatus: 'active',
      paymentProvider: params.provider,
      autoRenew: true,
      currentPeriodStart: startIso,
      currentPeriodEnd: endIso,
      creditsAllowance: params.plan.monthlyCredits,
      creditsUsed: 0,
      reportsLimit: params.plan.monthlyReports,
      reportsUsed: 0,
      lastInvoiceId: invoiceId,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: params.profile.uid,
      type: 'payment_success',
      title: `Membership Activated: ${params.plan.name}`,
      message: `Payment ${params.receiptNumber} succeeded via ${params.provider.toUpperCase()}. Auto-renewal is active through ${endIso.slice(0, 10)}.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    if (params.promoCode) {
      batch.update(doc(db, 'promoCodes', params.promoCode), {
        redemptionCount: increment(1),
      });
    }
    await batch.commit();
    return { invoice: { ...invoicePayload, issuedAt: startIso } };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordFailedPayment(params: {
  profile: UserProfile;
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  provider: PaymentProvider;
  providerTransactionId: string;
  receiptNumber: string;
  amountCents: number;
  errorMessage: string;
}): Promise<void> {
  const invoiceId = newId('inv');
  const notifId = newId('notif');
  const path = `invoices/${invoiceId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invoiceId), {
      id: invoiceId,
      userId: params.profile.uid,
      userEmail: params.profile.email.slice(0, 160),
      planId: params.plan.id,
      planName: params.plan.name.slice(0, 80),
      billingCycle: params.billingCycle,
      provider: params.provider,
      providerTransactionId: params.providerTransactionId.slice(0, 160),
      amountCents: Math.max(0, Math.round(params.amountCents)),
      discountCents: 0,
      promoCode: '',
      currency: 'USD',
      status: 'failed',
      receiptNumber: params.receiptNumber.slice(0, 40),
      refundReason: params.errorMessage.slice(0, 240),
      issuedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: params.profile.uid,
      type: 'payment_failed',
      title: 'Payment Authorization Failed',
      message: params.errorMessage.slice(0, 480),
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function downgradeToFreePlan(profile: UserProfile, freePlan: PlanDefinition): Promise<void> {
  const nowIso = new Date().toISOString();
  const notifId = newId('notif');
  const path = `users/${profile.uid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', profile.uid), {
      tierId: 'free',
      billingCycle: 'monthly',
      subscriptionStatus: 'active',
      paymentProvider: 'none',
      autoRenew: false,
      currentPeriodStart: nowIso,
      currentPeriodEnd: addPeriodIso(nowIso, 'monthly'),
      creditsAllowance: Math.min(50, freePlan.monthlyCredits),
      creditsUsed: 0,
      reportsLimit: 0,
      reportsUsed: 0,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: profile.uid,
      type: 'subscription_upgraded',
      title: 'Membership Canceled',
      message: 'Your account reverted to Standard Account (no active paid plan).',
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateSubscriptionRenewal(profile: UserProfile, autoRenew: boolean, cancelAtEnd: boolean): Promise<void> {
  const path = `users/${profile.uid}`;
  const notifId = newId('notif');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', profile.uid), {
      autoRenew,
      subscriptionStatus: cancelAtEnd ? 'canceled_at_period_end' : 'active',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: profile.uid,
      type: cancelAtEnd ? 'subscription_canceled' : 'renewal_upcoming',
      title: cancelAtEnd ? 'Subscription Set to Cancel at Period End' : 'Auto-Renewal Re-Enabled',
      message: cancelAtEnd
        ? `Your premium access remains active until ${profile.currentPeriodEnd.slice(0, 10)}, then reverts to Free.`
        : `Automatic renewal is active for your ${profile.billingCycle} billing cycle.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function incrementUsage(uid: string, creditsDelta: number, reportsDelta: number): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (creditsDelta > 0) payload.creditsUsed = increment(creditsDelta);
    if (reportsDelta > 0) payload.reportsUsed = increment(reportsDelta);
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadUserInvoices(uid: string): Promise<InvoiceRecord[]> {
  const path = 'invoices';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('userId', '==', uid), limit(50)),
    );
    return snap.docs.map((d) => ({ ...(d.data() as InvoiceRecord), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadUserNotifications(uid: string): Promise<AppNotification[]> {
  const path = 'notifications';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('userId', '==', uid), limit(40)),
    );
    return snap.docs.map((d) => ({ ...(d.data() as AppNotification), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadUserWorkspaces(uid: string): Promise<WorkspaceRecord[]> {
  const path = 'workspaces';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ownerId', '==', uid), limit(60)),
    );
    return snap.docs.map((d) => ({ ...(d.data() as WorkspaceRecord), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createWorkspace(uid: string, input: {
  title: string;
  subjectName: string;
  subjectAlias: string;
  category: WorkspaceRecord['category'];
  notes: string;
}): Promise<WorkspaceRecord> {
  const id = newId('ws');
  const path = `workspaces/${id}`;
  const docData = {
    ownerId: uid,
    title: input.title.trim().slice(0, 140),
    subjectName: input.subjectName.trim().slice(0, 140),
    subjectAlias: input.subjectAlias.trim().slice(0, 140),
    category: input.category,
    status: 'active' as const,
    notes: input.notes.trim().slice(0, 5000),
    timelineEvents: [] as TimelineEvent[],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'workspaces', id), docData);
    return { ...docData, id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWorkspace(workspaceId: string, patch: {
  title: string;
  subjectName: string;
  subjectAlias: string;
  category: WorkspaceRecord['category'];
  status: WorkspaceRecord['status'];
  notes: string;
  timelineEvents: TimelineEvent[];
}): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId), {
      title: patch.title.slice(0, 140),
      subjectName: patch.subjectName.slice(0, 140),
      subjectAlias: patch.subjectAlias.slice(0, 140),
      category: patch.category,
      status: patch.status,
      notes: patch.notes.slice(0, 5000),
      timelineEvents: patch.timelineEvents.slice(0, 50),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWorkspace(workspaceId: string): Promise<void> {
  const path = `workspaces/${workspaceId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadUserInvestigations(uid: string): Promise<InvestigationRecord[]> {
  const path = 'investigations';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ownerId', '==', uid), limit(80)),
    );
    return snap.docs.map((d) => ({ ...(d.data() as InvestigationRecord), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createInvestigationRun(input: {
  ownerId: string;
  workspaceId: string;
  module: string;
  query: string;
  mode: 'assistant' | 'deep_research';
  creditsCharged: number;
}): Promise<string> {
  const id = newId('invrun');
  const path = `investigations/${id}`;
  try {
    await setDoc(doc(db, 'investigations', id), {
      ownerId: input.ownerId,
      workspaceId: input.workspaceId,
      module: input.module.slice(0, 64),
      query: input.query.slice(0, 2000),
      mode: input.mode,
      interactionId: '',
      status: 'running',
      findingsMarkdown: '',
      citations: [],
      stepsLog: [],
      creditsCharged: Math.max(0, input.creditsCharged),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function finalizeInvestigationRun(
  id: string,
  result: {
    interactionId: string;
    status: 'completed' | 'failed';
    findingsMarkdown: string;
    citations: CitationItem[];
    stepsLog: string[];
  },
): Promise<void> {
  const path = `investigations/${id}`;
  try {
    await updateDoc(doc(db, 'investigations', id), {
      interactionId: result.interactionId.slice(0, 160),
      status: result.status,
      findingsMarkdown: result.findingsMarkdown.slice(0, 60000),
      citations: result.citations.slice(0, 40),
      stepsLog: result.stepsLog.slice(0, 50),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// Owner & Admin Operations
export async function adminLoadAllUsers(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminLoadAllInvoices(): Promise<InvoiceRecord[]> {
  const path = 'invoices';
  try {
    const snap = await getDocs(query(collection(db, path), limit(300)));
    return snap.docs.map((d) => ({ ...(d.data() as InvoiceRecord), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminLoadAllPromoCodes(): Promise<PromoCode[]> {
  const path = 'promoCodes';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => d.data() as PromoCode);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function adminSavePromoCode(promo: PromoCode): Promise<void> {
  const cleanCode = promo.code.trim().toUpperCase();
  const path = `promoCodes/${cleanCode}`;
  try {
    await setDoc(doc(db, 'promoCodes', cleanCode), {
      code: cleanCode.slice(0, 32),
      discountPercent: Math.min(100, Math.max(1, Math.round(promo.discountPercent))),
      description: promo.description.slice(0, 160),
      maxRedemptions: Math.max(1, Math.round(promo.maxRedemptions)),
      redemptionCount: Math.max(0, Math.round(promo.redemptionCount)),
      isActive: Boolean(promo.isActive),
      expiresAt: promo.expiresAt.slice(0, 40),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminDeletePromoCode(code: string): Promise<void> {
  const path = `promoCodes/${code}`;
  try {
    await deleteDoc(doc(db, 'promoCodes', code));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adminGrantComplimentaryMembership(params: {
  targetUser: UserProfile;
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  grantedByEmail: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const endIso = addPeriodIso(nowIso, params.billingCycle);
  const invoiceId = newId('inv');
  const notifId = newId('notif');
  const path = `users/${params.targetUser.uid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', params.targetUser.uid), {
      tierId: params.plan.id,
      billingCycle: params.billingCycle,
      subscriptionStatus: 'active',
      paymentProvider: 'complimentary',
      autoRenew: false,
      currentPeriodStart: nowIso,
      currentPeriodEnd: endIso,
      creditsAllowance: params.plan.monthlyCredits,
      creditsUsed: 0,
      reportsLimit: params.plan.monthlyReports,
      reportsUsed: 0,
      complimentary: true,
      lastInvoiceId: invoiceId,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'invoices', invoiceId), {
      id: invoiceId,
      userId: params.targetUser.uid,
      userEmail: params.targetUser.email.slice(0, 160),
      planId: params.plan.id,
      planName: `${params.plan.name} (Complimentary)`.slice(0, 80),
      billingCycle: params.billingCycle,
      provider: 'complimentary',
      providerTransactionId: `COMP-${Date.now().toString(36).toUpperCase()}`,
      amountCents: 0,
      discountCents: 0,
      promoCode: 'OWNER_GRANT',
      currency: 'USD',
      status: 'paid',
      receiptNumber: `RW-COMP-${Date.now().toString().slice(-6)}`,
      refundReason: `Granted by ${params.grantedByEmail}`.slice(0, 240),
      issuedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: params.targetUser.uid,
      type: 'subscription_upgraded',
      title: `Complimentary ${params.plan.name} Granted`,
      message: `The platform owner granted you complimentary ${params.plan.name} access through ${endIso.slice(0, 10)}.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function ownerAssignCustomRole(params: {
  targetUser: UserProfile;
  role: UserRole;
  customRoleTitle: string;
  ownerUid: string;
}): Promise<void> {
  const path = `users/${params.targetUser.uid}`;
  const notifId = newId('notif');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', params.targetUser.uid), {
      role: params.role,
      customRoleTitle: params.customRoleTitle.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
    if (params.role === 'admin' || params.role === 'owner') {
      batch.set(doc(db, 'admins', params.targetUser.uid), {
        uid: params.targetUser.uid,
        email: params.targetUser.email.slice(0, 160),
        grantedBy: params.ownerUid,
        createdAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'notifications', notifId), {
      userId: params.targetUser.uid,
      type: 'role_updated',
      title: 'Platform Role Updated',
      message: `Your role was updated to ${params.customRoleTitle || params.role}.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    if (params.role !== 'admin' && params.role !== 'owner') {
      try {
        await deleteDoc(doc(db, 'admins', params.targetUser.uid));
      } catch {
        // Ignore if admin doc did not exist
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adminRefundInvoice(invoice: InvoiceRecord, reason: string): Promise<void> {
  const path = `invoices/${invoice.id}`;
  const notifId = newId('notif');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.id), {
      status: 'refunded',
      refundReason: reason.slice(0, 240),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: invoice.userId,
      type: 'refund_issued',
      title: `Refund Issued for ${invoice.receiptNumber}`,
      message: `A refund of $${(invoice.amountCents / 100).toFixed(2)} has been processed. Reason: ${reason}`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  id: 'billing',
  paypalMeUrl: '',
  planPaymentLinks: {
    pro: {
      monthly: 'https://www.paypal.com/ncp/payment/RSAGYK4RE3YD8',
    },
    elite: {
      monthly: 'https://www.paypal.com/ncp/payment/SPDXFXWY854XC',
    },
    vip: {
      monthly: 'https://www.paypal.com/ncp/payment/EEDJZFMJFV7M4',
    },
  },
  paypalMode: 'paypal_me',
  paypalMeApprovalMode: 'manual_verify',
  paymentInstructions:
    'Complete your checkout using the PayPal payment link below, then enter your PayPal Transaction ID or Confirmation Reference to activate your membership.',
};

export async function loadBillingSettings(): Promise<BillingSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'billing'));
    if (!snap.exists()) {
      return DEFAULT_BILLING_SETTINGS;
    }
    const data = snap.data() as BillingSettings;
    const savedLinks = data.planPaymentLinks || {};
    const mergedLinks: Record<string, PlanPaymentLinkSet> = { ...savedLinks };
    for (const [planId, defaults] of Object.entries(DEFAULT_BILLING_SETTINGS.planPaymentLinks || {})) {
      mergedLinks[planId] = {
        ...defaults,
        ...savedLinks[planId],
      };
    }
    return {
      ...DEFAULT_BILLING_SETTINGS,
      ...data,
      planPaymentLinks: mergedLinks,
    };
  } catch {
    return DEFAULT_BILLING_SETTINGS;
  }
}

export async function saveBillingSettings(settings: BillingSettings): Promise<void> {
  const path = 'settings/billing';
  const sanitizedPlanLinks: Record<string, { monthly?: string; annual?: string }> = {};
  if (settings.planPaymentLinks) {
    for (const [planId, pair] of Object.entries(settings.planPaymentLinks)) {
      const m = pair?.monthly?.trim().slice(0, 500) || '';
      const a = pair?.annual?.trim().slice(0, 500) || '';
      if (m || a) {
        sanitizedPlanLinks[planId] = {
          ...(m ? { monthly: m } : {}),
          ...(a ? { annual: a } : {}),
        };
      }
    }
  }
  try {
    await setDoc(doc(db, 'settings', 'billing'), {
      id: 'billing',
      paypalMeUrl: settings.paypalMeUrl.trim().slice(0, 500),
      planPaymentLinks: sanitizedPlanLinks,
      paypalMode: settings.paypalMode,
      paypalMeApprovalMode: settings.paypalMeApprovalMode,
      paymentInstructions: settings.paymentInstructions.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function submitPayPalMePayment(params: {
  profile: UserProfile;
  plan: PlanDefinition;
  billingCycle: BillingCycle;
  transactionRef: string;
  payerNote: string;
  amountCents: number;
  discountCents: number;
  promoCode: string;
  instantActivation: boolean;
}): Promise<{ invoice: InvoiceRecord }> {
  const receiptNumber = `RW-${new Date().getUTCFullYear()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const cleanTx = params.transactionRef.trim().slice(0, 120);

  if (params.instantActivation) {
    return activatePaidSubscription({
      profile: params.profile,
      plan: params.plan,
      billingCycle: params.billingCycle,
      provider: 'paypal',
      providerTransactionId: `PP-LINK-${cleanTx}`,
      receiptNumber,
      amountCents: params.amountCents,
      discountCents: params.discountCents,
      promoCode: params.promoCode,
    });
  }

  const invoiceId = newId('inv');
  const notifId = newId('notif');
  const path = `invoices/${invoiceId}`;
  const invoicePayload: InvoiceRecord = {
    id: invoiceId,
    userId: params.profile.uid,
    userEmail: params.profile.email.slice(0, 160),
    planId: params.plan.id,
    planName: params.plan.name.slice(0, 80),
    billingCycle: params.billingCycle,
    provider: 'paypal',
    providerTransactionId: `PP-LINK-${cleanTx}`.slice(0, 160),
    amountCents: Math.max(0, Math.round(params.amountCents)),
    discountCents: Math.max(0, Math.round(params.discountCents)),
    promoCode: params.promoCode.slice(0, 32),
    currency: 'USD',
    status: 'pending',
    receiptNumber,
    refundReason: params.payerNote.trim().slice(0, 240),
    issuedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invoiceId), invoicePayload);
    batch.set(doc(db, 'notifications', notifId), {
      userId: params.profile.uid,
      type: 'payment_pending',
      title: `PayPal Payment Submitted (${receiptNumber})`,
      message: `Reference ${cleanTx} for ${params.plan.name} is queued for owner confirmation. Access activates immediately upon verification.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    if (params.promoCode) {
      batch.update(doc(db, 'promoCodes', params.promoCode), {
        redemptionCount: increment(1),
      });
    }
    await batch.commit();
    return { invoice: { ...invoicePayload, issuedAt: new Date().toISOString() } };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminApprovePendingInvoice(params: {
  invoice: InvoiceRecord;
  plan: PlanDefinition;
}): Promise<void> {
  const startIso = new Date().toISOString();
  const endIso = addPeriodIso(startIso, params.invoice.billingCycle);
  const notifId = newId('notif');
  const path = `invoices/${params.invoice.id}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', params.invoice.id), {
      status: 'paid',
      refundReason: 'PayPal.Me transfer verified by owner',
    });
    batch.update(doc(db, 'users', params.invoice.userId), {
      tierId: params.plan.id,
      billingCycle: params.invoice.billingCycle,
      subscriptionStatus: 'active',
      paymentProvider: 'paypal',
      autoRenew: true,
      currentPeriodStart: startIso,
      currentPeriodEnd: endIso,
      creditsAllowance: params.plan.monthlyCredits,
      creditsUsed: 0,
      reportsLimit: params.plan.monthlyReports,
      reportsUsed: 0,
      lastInvoiceId: params.invoice.id,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: params.invoice.userId,
      type: 'payment_success',
      title: `Membership Activated: ${params.plan.name}`,
      message: `Your PayPal.Me payment (${params.invoice.receiptNumber}) was verified. Full ${params.plan.name} access is now active.`,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminDeclinePendingInvoice(invoice: InvoiceRecord, reason: string): Promise<void> {
  const path = `invoices/${invoice.id}`;
  const notifId = newId('notif');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.id), {
      status: 'failed',
      refundReason: reason.slice(0, 240),
    });
    batch.set(doc(db, 'notifications', notifId), {
      userId: invoice.userId,
      type: 'payment_failed',
      title: `PayPal.Me Payment Not Verified (${invoice.receiptNumber})`,
      message: reason.slice(0, 480),
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
