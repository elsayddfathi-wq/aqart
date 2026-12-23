export const FIRESTORE_RULES_SOURCE = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // Global safety net: default-deny all unspecified paths
    match /{document=**} {
      allow read, write: if false;
    }

    // Strict Multi-Owner Isolation across every owner collection (ownerId == request.auth.uid)
    // Validated HTTPS-only instapayLink & safe image URLs/data URLs on upload.
    match /owners/{ownerId} { ... ownerId == request.auth.uid; allow delete: if false; }
    match /owners/{ownerId}/fcmTokens/{tokenId} { ... ownerId == request.auth.uid; }
    match /buildings/{buildingId} { ... ownerId == request.auth.uid; }
    match /units/{unitId} { ... ownerId == request.auth.uid; }
    match /tenants/{tenantId} { ... ownerId == request.auth.uid; allow delete: if false; }
    match /tenantFiles/{fileId} { // مرفقات المستأجر (بطاقة / عقد)
      allow get, list, delete: if isSignedIn() && existing().ownerId == request.auth.uid;
      allow create: if isSignedIn() && incoming().ownerId == request.auth.uid && isValidTenantFile(incoming());
      allow update: if false;
    }
    match /invoices/{invoiceId} { ... ownerId == request.auth.uid; paidAmount <= amount; }
    match /meterReadings/{readingId} { ... ownerId == request.auth.uid; }
    match /ownerObligations/{obligationId} { ... ownerId == request.auth.uid; }
    match /periodicTasks/{taskId} { ... ownerId == request.auth.uid; }
    match /maintenanceRequests/{reqId} {
      allow get, list, update, delete: if isSignedIn() && existing().ownerId == request.auth.uid;
      // Tenants may submit 'new' requests only via valid portalToken (cost == 0, ownerNote == '')
    }
    match /auditLogs/{logId} {
      allow get, list, create: if isSignedIn() && ownerId == request.auth.uid;
      allow update, delete: if false; // Append-only immutable log
    }
    match /dailyBackups/{backupId} {
      allow get, list, create, update: if isSignedIn() && ownerId == request.auth.uid;
      allow delete: if false;
    }

    // Tokenized Public Payment Links (/pay/{token}) & Tenant Portals (/portal/{token})
    match /paymentLinks/{paymentToken} {
      allow get: if isValidPaymentToken(paymentToken); // No unauthenticated list
      allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid;
      // Unauthenticated updates can ONLY submit a receipt for 'pending_review'
      // (cannot mark paid/auto_matched or alter paidAmount, remainingAmount, extractedAmount, or extractedConfidence).
    }
    match /tenantPortals/{portalToken} {
      allow get: if isValidPortalToken(portalToken); // No unauthenticated list, zero private notes
      allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid;
      // Unauthenticated updates can ONLY prepend a 'new' maintenance item (cost == 0, ownerNote == '')
    }

    // Write-once Anti-Replay Transaction ID Ledger (authenticated owner writes only)
    match /usedTransactions/{txKey} {
      allow get: if isValidId(txKey);
      allow list: if isSignedIn() && resource.data.ownerId == request.auth.uid;
      allow create: if isSignedIn() && incoming().ownerId == request.auth.uid;
      allow update, delete: if false;
    }

    match /messageLogs/{logId} { ... ownerId == request.auth.uid; }
    match /smsEvents/{eventId} { ... ownerId == request.auth.uid; }
    match /archivedTenants/{archiveId} { allow update, delete: if false; }
    match /marketingListings/{listingId} { ... ownerId == request.auth.uid; }
    match /marketingLeads/{leadId} { ... ownerId == request.auth.uid; }
    match /aiEmployees/{empDocId} { ... ownerId == request.auth.uid; allow delete: if false; }
    match /aiExecutionLogs/{logId} {
      allow get, list, create: if isSignedIn() && ownerId == request.auth.uid;
      allow update: if isSignedIn() && existing().ownerId == request.auth.uid && existing().status == 'pending_approval';
      allow delete: if false;
    }
  }
}`;
