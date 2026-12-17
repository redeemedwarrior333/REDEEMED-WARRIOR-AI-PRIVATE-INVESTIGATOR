export type BillingCycle = 'monthly' | 'annual';
export type UserRole = 'owner' | 'admin' | 'analyst' | 'member';
export type SubscriptionStatus = 'active' | 'canceled_at_period_end' | 'expired' | 'past_due';
export type PaymentProvider = 'none' | 'paypal' | 'complimentary' | 'owner_free';

export type FeatureKey =
  | 'identity_search_limited'
  | 'public_profile_basic'
  | 'catfish_detection_limited'
  | 'ai_assistant_basic'
  | 'report_preview'
  | 'identity_search_expanded'
  | 'social_media_research'
  | 'dating_profile_public'
  | 'catfish_detection_advanced'
  | 'court_record_public'
  | 'ai_identity_comparison'
  | 'investigation_timelines'
  | 'deep_research_agent'
  | 'multi_source_research'
  | 'expanded_public_records'
  | 'profile_authenticity_advanced'
  | 'relationship_inconsistency'
  | 'evidence_organization_advanced'
  | 'unlimited_workspaces'
  | 'priority_ai_processing'
  | 'advanced_research_reports'
  | 'multi_workspace_cross_sync'
  | 'source_cross_referencing'
  | 'enhanced_evidence_timeline'
  | 'priority_support'
  | 'early_access_features';

export interface PlanDefinition {
  id: string;
  name: string;
  subtitle: string;
  monthlyPriceCents: number;
  annualPriceCents: number;
  monthlyCredits: number;
  monthlyReports: number;
  maxWorkspaces: number; // -1 means unlimited saved workspaces (fair-use storage limits apply)
  sortOrder: number;
  isActive: boolean;
  features: FeatureKey[];
  limitsNotice: string;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  customRoleTitle: string;
  tierId: string;
  billingCycle: BillingCycle;
  subscriptionStatus: SubscriptionStatus;
  paymentProvider: PaymentProvider;
  autoRenew: boolean;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  creditsAllowance: number;
  creditsUsed: number;
  reportsLimit: number;
  reportsUsed: number;
  complimentary: boolean;
  lastInvoiceId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PromoCode {
  code: string;
  discountPercent: number;
  description: string;
  maxRedemptions: number;
  redemptionCount: number;
  isActive: boolean;
  expiresAt: string;
  createdAt?: unknown;
}

export interface InvoiceRecord {
  id: string;
  userId: string;
  userEmail: string;
  planId: string;
  planName: string;
  billingCycle: BillingCycle;
  provider: PaymentProvider;
  providerTransactionId: string;
  amountCents: number;
  discountCents: number;
  promoCode: string;
  currency: 'USD';
  status: 'paid' | 'pending' | 'failed' | 'refunded';
  receiptNumber: string;
  refundReason: string;
  issuedAt?: unknown;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt?: unknown;
}

export interface TimelineEvent {
  id: string;
  date: string;
  title: string;
  detail: string;
  source: string;
}

export interface WorkspaceRecord {
  id: string;
  ownerId: string;
  title: string;
  subjectName: string;
  subjectAlias: string;
  category: 'identity' | 'catfish' | 'background' | 'relationship' | 'court';
  status: 'active' | 'archived' | 'closed';
  notes: string;
  timelineEvents: TimelineEvent[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CitationItem {
  title: string;
  url: string;
}

export interface InvestigationRecord {
  id: string;
  ownerId: string;
  workspaceId: string;
  module: string;
  query: string;
  mode: 'assistant' | 'deep_research';
  interactionId: string;
  status: 'running' | 'completed' | 'failed';
  findingsMarkdown: string;
  citations: CitationItem[];
  stepsLog: string[];
  creditsCharged: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminRecord {
  uid: string;
  email: string;
  grantedBy: string;
  createdAt?: unknown;
}

export interface PlanPaymentLinkSet {
  monthly?: string;
  annual?: string;
}

export interface BillingSettings {
  id: 'billing';
  paypalMeUrl: string;
  planPaymentLinks?: Record<string, PlanPaymentLinkSet>;
  paypalMode: 'paypal_me' | 'sandbox';
  paypalMeApprovalMode: 'manual_verify' | 'instant_provisional';
  paymentInstructions: string;
  updatedAt?: unknown;
}

export type LookupChannel = 'name' | 'username' | 'email' | 'phone' | 'photo' | 'address';

export interface PendingLookup {
  channel: LookupChannel;
  moduleId: string;
  query: string;
  photo?: {
    name: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
  } | null;
}
