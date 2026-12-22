# Security Summary

**Reviewed Files**: 10 (plus backup archive and security rules validation)
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Forged payment status on public links | `firestore.rules` | 873–890 | Unauthenticated updates on `/paymentLinks/{token}` could set `status: 'paid'`, `screenshotStatus: 'auto_matched'`, `extractedConfidence >= 0.85`, and alter balances. | High | Fixed | Unauthenticated updates are restricted to `status == 'pending_review'`, `screenshotStatus in ['pending_review', 'rejected_duplicate']`, `extractedAmount == 0`, `extractedConfidence == 0`, non-empty validated image URL, and immutable `amount`/`paidAmount`/`remainingAmount`. |
| Automatic client-side trust of `auto_matched` | `src/services/firestoreService.ts` | 1554 | Client sync automatically marked invoices as `paid` and stopped reminders whenever a public payment link reported `auto_matched` + `paid`. | High | Fixed | Removed client-side auto-payment trust; submitted receipts only transition invoices to `pending_review` until the owner explicitly approves them. |
| Transaction-ID blocking without ownership proof | `firestore.rules` | 893–905 | Unauthenticated callers could create `usedTransactions` records for any existing `invoiceId`, blocking real transaction IDs permanently. | Medium | Fixed | Restricted `usedTransactions` creation to signed-in owners whose `ownerId == request.auth.uid` matches the target invoice owner. |
| Duplicate transaction approval across invoices | `src/services/firestoreService.ts` | 1264 | Approving a receipt silently skipped an existing `usedTransactions` document even when it belonged to a different invoice. | Medium | Fixed | Explicitly throws an error when the transaction ID is already recorded against a different invoice. |
| Tenant portal maintenance list overwrite | `firestore.rules` | 1060–1085 | Unauthenticated updates on `/tenantPortals/{token}` could replace the entire `maintenanceSummary` array or forge completed statuses/costs. | Medium | Fixed | Enforced append-only guard at index `0` (`status == 'new'`, `cost == 0`, `ownerNote == ''`, valid title/image ref) and preserved the previous head item ID. |
| Unsafe link and image schemes | `firestore.rules`, `src/utils/validation.ts`, `src/components/PublicPaymentPage.tsx`, `src/components/SettingsView.tsx` | Multiple | `instapayLink` lacked `https://` protocol validation and dynamic image URLs lacked scheme checks. | Medium | Fixed | Added `isValidSafeUrl`/`isValidImageRef` in Firestore rules and `sanitizeSafeHttpsUrl`/`isSafeImageSrc` on save and render. |
| Named Firestore database target missing | `firebase.json` | 45 | `firestore` config omitted `"database"`, risking manual rule deployment to `(default)` instead of the active named DB. | Medium | Fixed | Added `"database": "ai-studio-a8b566f2-3ea6-4818-9255-204dd762dfdf"`. |
| Corrupted daily backups and JPEG slicing | `src/utils/validation.ts`, `src/services/firestoreService.ts`, `src/components/SettingsView.tsx` | Multiple | Backups used `.slice(0, 740000)` producing invalid JSON; image compression used `.slice(0, 99000)` corrupting JPEG bytes. | High | Fixed | Replaced slicing with `buildSafeBackupJson` (strips inline base64 photos cleanly when oversized, validates `JSON.parse`, throws clear error if still over limit) and iterative canvas resizing in `compressImageToBase64`. |
| Monthly report maintenance & forecast errors | `src/components/ReportsView.tsx` | 70, 168 | Maintenance costs summed all-time entries into every month; 6-month forecast included paid/duplicate recurring obligations across all buildings. | Medium | Fixed | Scoped maintenance costs by Cairo month and scoped/deduplicated unpaid monthly obligations by selected building. |
| Maintenance creation date overwritten | `src/services/firestoreService.ts` | 2221, 2417 | Syncing/updating tenant portal maintenance reset `createdDate` of all items to today. | Low | Fixed | Added `extractCairoDateFromTimestamp` to preserve original creation dates. |
| React hook ordering & silent error catches / PII logging | `src/App.tsx`, `src/firebase.ts` | 101–133, 400–425, 99 | Public route early returns preceded hooks; background task errors were swallowed silently; console logs printed user email/provider info. | Medium | Fixed | Separated `AppContent` route dispatch from `AuthenticatedOwnerApp`; replaced silent catches with non-PII `console.warn`; stripped email/providerData from console error logging. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Multi-Owner Data Isolation | `firestore.rules` | Every owner-scoped collection enforces `ownerId == request.auth.uid` for read/write/list queries and validates `existsAfter`/`getAfter` ownership links. |
| Anti-Replay Transaction Ledger | `firestore.rules`, `src/services/firestoreService.ts` | `usedTransactions` is write-once (`update/delete: false`), restricted on create to the authenticated invoice owner, and checked across invoices on approval. |
| Public Links & Portals | `firestore.rules`, `src/components/PublicPaymentPage.tsx` | Exact-token `get` only (no unauthenticated `list`), HTTPS-only payment links, safe image rendering, and mandatory owner review before marking paid. |
| Backup Integrity | `src/utils/validation.ts`, `src/services/firestoreService.ts` | Verified JSON output on every backup write and download, plus verified pre-fix archive `.backups/aqarati-pre-fix-20261222.tar.gz` with SHA-256 check and clean extraction test. |

## PoC Verification

### Forged Unauthenticated Payment Approval on `/paymentLinks/{token}`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unauthorized payment status escalation |
| Impact | High |
| Affected File | `firestore.rules:873-890`, `src/services/firestoreService.ts:1554` |
| Test Scenario | Unauthenticated caller sends `updateDoc` with `status: 'paid'`, `screenshotStatus: 'auto_matched'`, `extractedConfidence: 0.99`, `paidAmount: 5000`. |

#### How It Was Fixed
Removed the `auto_matched` paid update path for unauthenticated callers in `firestore.rules` and removed automatic `paid` reconciliation in `syncSubmittedPaymentLinksToInvoices`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Forged payload targets `/paymentLinks/{token}` | Request enters `allow update` |
| 2 | Guard checks `status == 'pending_review'`, `extractedAmount == 0`, `extractedConfidence == 0`, and unchanged `paidAmount`/`remainingAmount` | **Rejected (`PERMISSION_DENIED`)** |
| 3 | Even if legacy document already held `auto_matched`, `syncSubmittedPaymentLinksToInvoices` only writes `pending_review` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither direct Firestore writes nor legacy payment link docs can mark an invoice as paid without explicit owner approval.

### Oversized Backup Truncation & Unsafe URL / Image Validation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Data corruption on backup & unsafe URL/image rendering |
| Impact | High |
| Affected File | `src/utils/validation.ts`, `src/components/PublicPaymentPage.tsx` |
| Test Scenario | Tested `javascript:alert(1)`, `http://...`, `data:text/html,...`, small backup, photo-heavy backup > limit, and non-photo backup > limit via Node test runner. |

#### How It Was Fixed
Added `sanitizeSafeHttpsUrl`, `isSafeImageSrc`, and `buildSafeBackupJson` with explicit JSON parse validation and iterative canvas resizing instead of string slicing.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `sanitizeSafeHttpsUrl('javascript:alert(1)')` | Returns `''` |
| 2 | `buildSafeBackupJson` with large base64 screenshot | Strips inline image fields, preserves `amount: 5000`, returns valid JSON (`strippedPhotos: true`) |
| 3 | `buildSafeBackupJson` with non-photo data > limit | Throws explicit Arabic error instead of writing truncated JSON |

#### Conclusion
**Fix Verified** - All unit checks passed (`ALL_UNIT_TESTS_PASSED`, `REPORTS_LOGIC_TESTS_PASSED`, `ESLINT_OK`, `tsc --noEmit` exit `0`), and hardened rules were deployed to Firestore.
