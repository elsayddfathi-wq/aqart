# Security Specification — عقاراتي (Multi-Owner Isolation)

## 1. Data Invariants
1. **Strict Workspace Isolation**: Every document in `owners`, `owners/{ownerId}/fcmTokens`, `buildings`, `units`, `tenants`, `invoices`, and `archivedTenants` MUST carry `ownerId == request.auth.uid`. No owner may `get`, `list`, `create`, `update`, or `delete` any document belonging to another `ownerId`.
2. **Referential Integrity**:
   - A `Unit` cannot be created unless its referenced `buildingId` exists after the batch/write and belongs to `request.auth.uid`.
   - A `Tenant` cannot be created unless its referenced `buildingId` and `unitId` exist after the batch/write and belong to `request.auth.uid`.
   - An `Invoice` cannot be created unless its referenced `tenantId`, `unitId`, and `buildingId` exist after the batch/write and belong to `request.auth.uid`.
3. **Immutable Ownership & Timestamps**:
   - `ownerId` and `createdAt` cannot be modified after creation.
   - `createdAt` and `updatedAt` must match `request.time`.
4. **Archive Preservation**:
   - `tenants` and `archivedTenants` cannot be deleted (audit/history preservation).
   - `archivedTenants` records are immutable once written (`allow update, delete: if false`).
   - Once a `tenant` reaches `status == 'archived'`, core fields cannot be mutated.
5. **No Late Fees / Financial Bounds**:
   - All numeric amounts (`monthlyRent`, `amount`, `paidAmount`, `securityDepositAmount`) must be `>= 0` and `<= 100000000`.
   - `rentDueDay` must be an integer between `1` and `28`.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Cross-Owner Get**: Owner B attempts `get(/buildings/ownerA_bldg_1)`.
2. **Unscoped List Query**: Owner B attempts `getDocs(collection(db, 'tenants'))` without `where('ownerId', '==', ownerB.uid)`.
3. **Cross-Owner Create Spoof**: Owner B attempts `setDoc(doc(db, 'buildings/x'), { ownerId: ownerA.uid, ... })`.
4. **Cross-Owner Reference Hijack**: Owner B creates a `Unit` with `ownerId: ownerB.uid` referencing `buildingId: ownerA_bldg_1`.
5. **Shadow Field Injection**: Owner A creates a `Building` with an unexpected ghost key `isAdmin: true`.
6. **OwnerId Reassignment on Update**: Owner A updates `tenants/t1` attempting to change `ownerId` to Owner B.
7. **Timestamp Spoofing**: Owner A creates an `Invoice` with `createdAt: new Date('2020-01-01')` instead of `serverTimestamp()`.
8. **ID Poisoning**: Owner A attempts `setDoc(doc(db, 'units', 'bad$id/../../path'), ...)` or 200-char ID.
9. **Array Exhaustion (Denial of Wallet)**: Owner A updates `invoices/inv1` with `payments` array of 31+ items.
10. **String Exhaustion**: Owner A updates `tenants/t1` with a 10,000-character `privateNote` (exceeding 1500 limit).
11. **Archive Deletion**: Owner A attempts `deleteDoc(doc(db, 'archivedTenants/arch1'))` or `deleteDoc(doc(db, 'tenants/t1'))`.
12. **Mutating Archived Tenant**: Owner A attempts to update `monthlyRent` on a tenant whose `status == 'archived'`.
