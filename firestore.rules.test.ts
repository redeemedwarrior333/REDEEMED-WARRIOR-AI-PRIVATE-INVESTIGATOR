// Security Rules Specification Matrix for Redeemed Warrior AI Private Investigator
// Verifies Dirty Dozen payloads against firestore.rules constraints.

export interface DirtyDozenCase {
  id: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  description: string;
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 'DD-01',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Non-owner attempts self-promotion to owner/vip on signup',
    payload: { uid: 'attacker', email: 'attacker@example.com', role: 'owner', tierId: 'vip' },
  },
  {
    id: 'DD-02',
    collection: 'workspaces',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Ghost field shadow write on workspace creation',
    payload: { ownerId: 'attacker', title: 'Case A', isVerified: true },
  },
  {
    id: 'DD-03',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Unverified email spoof matching owner address',
    payload: { uid: 'spoof', email: 'godsredeemedwarrior@gmail.com', email_verified: false },
  },
  {
    id: 'DD-04',
    collection: 'users',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    description: 'Cross-user PII profile read by non-admin',
    payload: { targetUserId: 'victim_uid', callerUid: 'attacker_uid' },
  },
  {
    id: 'DD-05',
    collection: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    description: 'Blanket user directory scrape by member',
    payload: { callerRole: 'member' },
  },
  {
    id: 'DD-06',
    collection: 'users',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Free-to-VIP tier bypass without atomic paid invoice',
    payload: { tierId: 'vip', creditsAllowance: 2000 },
  },
  {
    id: 'DD-07',
    collection: 'investigations',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Orphan investigation referencing another user workspace',
    payload: { ownerId: 'attacker', workspaceId: 'victim_workspace' },
  },
  {
    id: 'DD-08',
    collection: 'workspaces',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Document ID poisoning exceeding 128 chars or invalid characters',
    payload: { docId: 'a'.repeat(500) },
  },
  {
    id: 'DD-09',
    collection: 'workspaces',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    description: 'Client timestamp forgery not matching request.time',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 'DD-10',
    collection: 'investigations',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Terminal state tampering after investigation completed',
    payload: { status: 'completed', findingsMarkdown: 'tampered' },
  },
  {
    id: 'DD-11',
    collection: 'invoices',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
    description: 'Attempt to delete immutable financial invoice record',
    payload: { invoiceId: 'inv_123' },
  },
  {
    id: 'DD-12',
    collection: 'plans',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    description: 'Non-admin attempts to zero out VIP plan price',
    payload: { planId: 'vip', monthlyPriceCents: 0 },
  },
];
