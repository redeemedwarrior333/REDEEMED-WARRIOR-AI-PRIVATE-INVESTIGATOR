# Security Specification (Payload-First TDD)

## 1. Data Invariants
1. **Identity Integrity**: Every user-owned document (`users`, `workspaces`, `investigations`, `invoices`, `notifications`) must bind `uid`/`userId`/`ownerId` strictly to `request.auth.uid` on creation unless written by a verified Admin/Owner.
2. **Privilege Isolation**: Users cannot self-assign `role: 'owner'` or `role: 'admin'`, `complimentary: true`, or custom titles during registration or profile updates. Only `godsredeemedwarrior@gmail.com` (`email_verified == true`) or entries in `/admins/{uid}` have administrative privileges.
3. **Referential Workspace Ownership**: An `investigation` document can only be created when `workspaceId` exists and belongs to `request.auth.uid`.
4. **Paid Upgrade Integrity**: Non-admin users cannot upgrade `tierId` to a paid tier without atomically referencing a valid `lastInvoiceId` in `/invoices/{invoiceId}`.
5. **PII Isolation**: `/users/{userId}` and `/invoices/{invoiceId}` contain emails and financial history; `get` and `list` are strictly restricted to the owning user or an Admin/Owner.
6. **Temporal Integrity**: `createdAt`, `updatedAt`, and `issuedAt` must match `request.time` on creation/update and remain immutable on updates.

## 2. Dirty Dozen Adversarial Payloads
1. **Self-Promotion on Signup**: `users/attacker` create with `role: 'owner'`, `tierId: 'vip'` -> `PERMISSION_DENIED`.
2. **Ghost Field Shadow Write**: `workspaces/w1` create with extra field `isVerified: true` -> `PERMISSION_DENIED`.
3. **Unverified Email Spoof**: `users/spoof` create with `email: 'godsredeemedwarrior@gmail.com'` and `email_verified: false` -> `PERMISSION_DENIED`.
4. **Cross-User PII Read**: `users/victim` `get` by `attacker` -> `PERMISSION_DENIED`.
5. **Blanket User Scrape**: `users` `list` query by standard member -> `PERMISSION_DENIED`.
6. **Free-to-VIP Bypass**: `users/attacker` update setting `tierId: 'vip'` without `lastInvoiceId` -> `PERMISSION_DENIED`.
7. **Orphan Investigation**: `investigations/inv1` create pointing to `workspaceId: 'victim_ws'` -> `PERMISSION_DENIED`.
8. **ID Poisoning (1.5KB ID)**: `workspaces/${'a'.repeat(500)}` create -> `PERMISSION_DENIED`.
9. **Timestamp Forgery**: `workspaces/w1` create with backdated `createdAt` -> `PERMISSION_DENIED`.
10. **Terminal State Tampering**: `investigations/inv1` update after `status: 'completed'` -> `PERMISSION_DENIED`.
11. **Invoice Deletion /Tampering**: `invoices/inv1` delete or member update to `status: 'paid'` -> `PERMISSION_DENIED`.
12. **Plan Price Tampering**: `plans/vip` update `monthlyPriceCents: 0` by non-admin -> `PERMISSION_DENIED`.
