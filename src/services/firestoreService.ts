import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  formatArabicFirestoreError,
  handleFirestoreError,
  isPermissionDeniedError,
  isTransientFirestoreConnectivityError,
  OperationType,
  reportFirestoreNetworkError,
} from '../firebase';
import {
  AIEmployeeConfig,
  AIEmployeeId,
  AIEmployeePermissions,
  AIExecutionLog,
  AIExecutionStatus,
  ArchivedTenant,
  Building,
  Invoice,
  InvoicePayment,
  InvoiceStatus,
  MaintenanceRequest,
  MaintenanceStatus,
  MarketingLead,
  MarketingListing,
  MessageChannel,
  MessageType,
  MeterKind,
  OwnerObligation,
  OwnerSettings,
  PaymentLink,
  PaymentMethod,
  PeriodicTask,
  PortalInvoiceItem,
  PortalMaintenanceItem,
  Tenant,
  Unit,
} from '../types';
import {
  addMonthsCairo,
  formatCairoMonthYear,
  getCairoDateParts,
  getCairoOffsetMonthKey,
  getDueDateForMonth,
} from '../utils/cairoTime';
import { resolveOwnerLocaleConfig } from '../utils/localeConfig';
import { showCairoNotification } from '../utils/pwa';
import {
  buildPublicPaymentUrl,
  buildSafeBackupJson,
  buildTxKey,
  buildWhatsAppDirectUrl,
  clampInt,
  clampMoney,
  clampText,
  generatePaymentRefCode,
  generatePaymentToken,
  generatePortalToken,
  generateWebhookSecret,
  makeSafeId,
  sanitizeSafeHttpsUrl,
  validateBackupPayloadJson,
} from '../utils/validation';
import { sanitizeOwnerName } from '../utils/ownerIdentity';

export interface PendingServerSmsEvent {
  id: string;
  rawText: string;
  sender: string;
  amount: number;
  referenceCode: string;
  transactionId: string;
  method: string;
  receivedAt: string;
}

export interface TenantMessageDispatchResult {
  tenantId: string;
  tenantName: string;
  phone: string;
  waUrl: string;
  status: 'opened' | 'ready' | 'failed';
  reason?: string;
}

export interface BuildingBroadcastResult {
  sentCount: number;
  failedCount: number;
  results: TenantMessageDispatchResult[];
}

function extractCairoDateFromTimestamp(value: unknown, fallbackIsoDate: string): string {
  if (!value) return fallbackIsoDate;
  if (typeof value === 'object') {
    const ts = value as { toDate?: () => Date; seconds?: number };
    if (typeof ts.toDate === 'function') {
      return getCairoDateParts(ts.toDate()).isoDate;
    }
    if (typeof ts.seconds === 'number') {
      return getCairoDateParts(new Date(ts.seconds * 1000)).isoDate;
    }
  }
  if (typeof value === 'string' && value.length >= 10) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return getCairoDateParts(parsed).isoDate;
    }
  }
  return fallbackIsoDate;
}

// ---------------------------------------------------------------------------
// Immutable Audit Logger (who / what / when)
// ---------------------------------------------------------------------------
export async function writeAuditLog(params: {
  ownerId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  try {
    const uid = auth.currentUser?.uid;
    if (!uid || uid !== params.ownerId) return;
    const id = makeSafeId('aud');
    await setDoc(doc(db, 'auditLogs', id), {
      ownerId: params.ownerId,
      actorUid: uid,
      actorEmail: clampText(auth.currentUser?.email || '', 160),
      action: clampText(params.action, 80),
      entityType: clampText(params.entityType, 60),
      entityId: clampText(params.entityId, 128),
      summary: clampText(params.summary, 500),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal: audit log should never break primary owner workflows
  }
}

export const DEFAULT_ARABIC_REMINDER_TEMPLATE =
  'أهلاً أ/ {name}، تذكير ودي بإيجار شهر {month} للوحدة ({unit}) بمبلغ {amount} ج.م. كود المرجع: {refCode}. يمكنك السداد ورفع الإيصال من هنا: {paymentLink}';

export function buildPaymentLinkDocPayload(params: {
  paymentToken: string;
  ownerId: string;
  invoiceId: string;
  tenantId: string;
  tenantName: string;
  unitLabel: string;
  monthKey: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: InvoiceStatus;
  paymentRefCode: string;
  settings?: OwnerSettings | null;
}): Omit<PaymentLink, 'createdAt' | 'updatedAt'> {
  const remaining = Math.max(0, clampMoney(params.amount) - clampMoney(params.paidAmount));
  return {
    paymentToken: params.paymentToken,
    ownerId: params.ownerId,
    invoiceId: params.invoiceId,
    tenantId: params.tenantId,
    tenantName: clampText(params.tenantName, 120),
    unitLabel: clampText(params.unitLabel, 160),
    monthKey: params.monthKey,
    dueDate: params.dueDate,
    amount: clampMoney(params.amount),
    paidAmount: clampMoney(params.paidAmount),
    remainingAmount: clampMoney(remaining),
    status: params.status,
    paymentRefCode: clampText(params.paymentRefCode || 'AQR-RENT', 40),
    ownerName: clampText(sanitizeOwnerName(params.settings?.name, 'المالك'), 120),
    instapayLink: sanitizeSafeHttpsUrl(params.settings?.instapayLink),
    instapayIpa: clampText(params.settings?.instapayIpa || '', 120),
    wallets: {
      vodafoneCash: clampText(params.settings?.wallets?.vodafoneCash || '', 30),
      etisalatCash: clampText(params.settings?.wallets?.etisalatCash || '', 30),
      orangeCash: clampText(params.settings?.wallets?.orangeCash || '', 30),
      wePay: clampText(params.settings?.wallets?.wePay || '', 30),
    },
    screenshotUrl: '',
    screenshotStatus: 'none',
    screenshotReviewNote: '',
    extractedAmount: 0,
    extractedDate: '',
    extractedRef: '',
    extractedTxId: '',
    extractedMethod: '',
    extractedConfidence: 0,
    submittedAt: '',
  };
}

/**
 * When the owner changes where money should arrive (InstaPay IPA / link / wallets),
 * every open payment link keeps the old details: tenants would pay to a stale
 * account. This refreshes the receiving details on all unpaid links at once.
 */
export async function refreshOpenPaymentLinks(
  ownerId: string,
  settings: OwnerSettings
): Promise<number> {
  const path = 'paymentLinks';
  try {
    const snap = await getDocs(query(collection(db, 'paymentLinks'), where('ownerId', '==', ownerId)));
    const open = snap.docs.filter((d) => {
      const data = d.data() as PaymentLink;
      return data.status !== 'paid';
    });
    if (open.length === 0) return 0;

    const receiving = {
      ownerName: clampText(sanitizeOwnerName(settings.name, 'المالك'), 120),
      instapayLink: sanitizeSafeHttpsUrl(settings.instapayLink),
      instapayIpa: clampText(settings.instapayIpa || '', 120),
      wallets: {
        vodafoneCash: clampText(settings.wallets?.vodafoneCash || '', 30),
        etisalatCash: clampText(settings.wallets?.etisalatCash || '', 30),
        orangeCash: clampText(settings.wallets?.orangeCash || '', 30),
        wePay: clampText(settings.wallets?.wePay || '', 30),
      },
      updatedAt: serverTimestamp(),
    };

    let updated = 0;
    for (let i = 0; i < open.length; i += 400) {
      const batch = writeBatch(db);
      for (const docSnap of open.slice(i, i + 400)) {
        batch.update(doc(db, 'paymentLinks', docSnap.id), receiving);
        updated += 1;
      }
      await batch.commit();
    }
    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Owner Settings
// ---------------------------------------------------------------------------
export function buildDefaultOwnerSettings(
  ownerId: string,
  email: string,
  name = ''
): OwnerSettings {
  const localeCfg = resolveOwnerLocaleConfig(null);
  return {
    ownerId,
    name: clampText(sanitizeOwnerName(name, 'المالك'), 120),
    phone: '',
    email: clampText(email, 160),
    countryCode: localeCfg.countryCode,
    currencyCode: localeCfg.currencyCode,
    locale: localeCfg.locale,
    timezone: localeCfg.timezone,
    instapayLink: '',
    instapayIpa: '',
    smsWebhookSecret: generateWebhookSecret(),
    wallets: {
      vodafoneCash: '',
      etisalatCash: '',
      orangeCash: '',
      wePay: '',
    },
    reminderSettings: {
      enabled: true,
      daysBeforeDue: 3,
      reminderDaysOfMonth: [1, 2, 3, 4, 5],
      reminderHoursCairo: [10, 20],
      channels: {
        whatsapp: false,
        sms: false,
      },
      notifyOnOverdue: true,
      notifyOnPendingReview: true,
      pushEnabled: true,
      dailyRunHourCairo: 10,
      messageTemplate: DEFAULT_ARABIC_REMINDER_TEMPLATE,
    },
  };
}

export async function ensureOwnerSettings(
  ownerId: string,
  email: string,
  displayName?: string | null
): Promise<void> {
  const path = `owners/${ownerId}`;
  let currentOp: OperationType = OperationType.GET;
  try {
    const refDoc = doc(db, 'owners', ownerId);
    const snap = await getDocFromServer(refDoc);
    if (!snap.exists()) {
      currentOp = OperationType.CREATE;
      const defaults = buildDefaultOwnerSettings(ownerId, email, displayName || '');
      await setDoc(refDoc, {
        ...defaults,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data() as Partial<OwnerSettings>;
      const rs = existing.reminderSettings as Partial<OwnerSettings['reminderSettings']> | undefined;
      if (
        !existing.smsWebhookSecret ||
        !existing.countryCode ||
        !existing.currencyCode ||
        !rs?.channels ||
        !Array.isArray(rs?.reminderDaysOfMonth) ||
        !Array.isArray(rs?.reminderHoursCairo) ||
        typeof rs?.messageTemplate !== 'string'
      ) {
        const merged = buildDefaultOwnerSettings(
          ownerId,
          email,
          sanitizeOwnerName(existing.name || displayName, '')
        );
        const localeCfg = resolveOwnerLocaleConfig(existing);
        currentOp = OperationType.UPDATE;
        await updateDoc(refDoc, {
          name: clampText(sanitizeOwnerName(existing.name, merged.name), 120),
          phone: clampText(existing.phone || '', 30),
          email: clampText(existing.email || email, 160),
          countryCode: localeCfg.countryCode,
          currencyCode: localeCfg.currencyCode,
          locale: localeCfg.locale,
          timezone: localeCfg.timezone,
          instapayLink: sanitizeSafeHttpsUrl(existing.instapayLink),
          instapayIpa: clampText(existing.instapayIpa || '', 120),
          smsWebhookSecret: clampText(existing.smsWebhookSecret || merged.smsWebhookSecret, 120),
          wallets: {
            vodafoneCash: clampText(existing.wallets?.vodafoneCash || '', 30),
            etisalatCash: clampText(existing.wallets?.etisalatCash || '', 30),
            orangeCash: clampText(existing.wallets?.orangeCash || '', 30),
            wePay: clampText(existing.wallets?.wePay || '', 30),
          },
          reminderSettings: {
            enabled: rs?.enabled ?? true,
            daysBeforeDue: clampInt(rs?.daysBeforeDue ?? 3, 0, 30),
            reminderDaysOfMonth:
              Array.isArray(rs?.reminderDaysOfMonth) && rs.reminderDaysOfMonth.length > 0
                ? rs.reminderDaysOfMonth
                : [1, 2, 3, 4, 5],
            reminderHoursCairo:
              Array.isArray(rs?.reminderHoursCairo) && rs.reminderHoursCairo.length > 0
                ? rs.reminderHoursCairo
                : [10, 20],
            channels: {
              whatsapp: false,
              sms: false,
            },
            notifyOnOverdue: rs?.notifyOnOverdue ?? true,
            notifyOnPendingReview: rs?.notifyOnPendingReview ?? true,
            pushEnabled: rs?.pushEnabled ?? true,
            dailyRunHourCairo: clampInt(rs?.dailyRunHourCairo ?? 10, 0, 23),
            messageTemplate: clampText(rs?.messageTemplate || DEFAULT_ARABIC_REMINDER_TEMPLATE, 1000),
          },
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    if (isTransientFirestoreConnectivityError(error)) {
      reportFirestoreNetworkError(error);
      throw error;
    }
    handleFirestoreError(error, currentOp, path);
  }
}

export async function saveOwnerSettings(settings: OwnerSettings): Promise<void> {
  const path = `owners/${settings.ownerId}`;
  const days = (settings.reminderSettings.reminderDaysOfMonth || [1, 2, 3, 4, 5])
    .map((d) => clampInt(d, 1, 28))
    .slice(0, 31);
  const hours = (settings.reminderSettings.reminderHoursCairo || [10, 20])
    .map((h) => clampInt(h, 0, 23))
    .slice(0, 12);

  const localeCfg = resolveOwnerLocaleConfig(settings);

  try {
    await updateDoc(doc(db, 'owners', settings.ownerId), {
      name: clampText(settings.name || 'مالك عقار', 120),
      phone: clampText(settings.phone, 30),
      email: clampText(settings.email, 160),
      countryCode: localeCfg.countryCode,
      currencyCode: localeCfg.currencyCode,
      locale: localeCfg.locale,
      timezone: localeCfg.timezone,
      instapayLink: sanitizeSafeHttpsUrl(settings.instapayLink),
      instapayIpa: clampText(settings.instapayIpa, 120),
      smsWebhookSecret: clampText(settings.smsWebhookSecret || generateWebhookSecret(), 120),
      wallets: {
        vodafoneCash: clampText(settings.wallets.vodafoneCash, 30),
        etisalatCash: clampText(settings.wallets.etisalatCash, 30),
        orangeCash: clampText(settings.wallets.orangeCash, 30),
        wePay: clampText(settings.wallets.wePay, 30),
      },
      reminderSettings: {
        enabled: Boolean(settings.reminderSettings.enabled),
        daysBeforeDue: clampInt(settings.reminderSettings.daysBeforeDue, 0, 30),
        reminderDaysOfMonth: days.length > 0 ? days : [1, 2, 3, 4, 5],
        reminderHoursCairo: hours.length > 0 ? hours : [10, 20],
        channels: {
          whatsapp: false,
          sms: false,
        },
        notifyOnOverdue: Boolean(settings.reminderSettings.notifyOnOverdue),
        notifyOnPendingReview: Boolean(settings.reminderSettings.notifyOnPendingReview),
        pushEnabled: Boolean(settings.reminderSettings.pushEnabled),
        dailyRunHourCairo: clampInt(settings.reminderSettings.dailyRunHourCairo, 0, 23),
        messageTemplate: clampText(
          settings.reminderSettings.messageTemplate || DEFAULT_ARABIC_REMINDER_TEMPLATE,
          1000
        ),
      },
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: settings.ownerId,
      action: 'update_settings',
      entityType: 'owners',
      entityId: settings.ownerId,
      summary: `تحديث إعدادات المالك وقنوات التحصيل (${settings.name})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Messaging Logs & Helpers
// ---------------------------------------------------------------------------
export async function logMessageDispatch(params: {
  ownerId: string;
  tenantId: string;
  tenantName: string;
  buildingId: string;
  phone: string;
  channel: MessageChannel;
  messageType: MessageType;
  body: string;
  status: 'sent' | 'delivered' | 'failed';
  providerMessageId: string;
  errorMessage: string;
}): Promise<void> {
  const id = makeSafeId('msg');
  try {
    await setDoc(doc(db, 'messageLogs', id), {
      ownerId: params.ownerId,
      tenantId: clampText(params.tenantId, 128),
      tenantName: clampText(params.tenantName, 120),
      buildingId: clampText(params.buildingId, 128),
      phone: clampText(params.phone, 30),
      channel: params.channel,
      messageType: params.messageType,
      body: clampText(params.body, 2000),
      status: params.status,
      providerMessageId: clampText(params.providerMessageId, 200),
      errorMessage: clampText(params.errorMessage, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `messageLogs/${id}`);
  }
}

export function renderOwnerMessageTemplate(params: {
  settings?: OwnerSettings | null;
  tenantName: string;
  unitLabel: string;
  monthKey: string;
  amount: number;
  paymentToken: string;
  refCode: string;
}): string {
  const tpl = params.settings?.reminderSettings?.messageTemplate || DEFAULT_ARABIC_REMINDER_TEMPLATE;
  const link = buildPublicPaymentUrl(params.paymentToken);
  return tpl
    .replace(/\{name\}/g, params.tenantName)
    .replace(/\{unit\}/g, params.unitLabel)
    .replace(/\{month\}/g, formatCairoMonthYear(params.monthKey))
    .replace(/\{amount\}/g, String(Math.round(params.amount)))
    .replace(/\{paymentLink\}/g, link)
    .replace(/\{refCode\}/g, params.refCode);
}

export async function sendAndLogTenantMessage(params: {
  ownerId: string;
  tenant: Pick<Tenant, 'id' | 'fullName' | 'buildingId' | 'phone'>;
  channels: MessageChannel[];
  messageType: MessageType;
  body: string;
  templateParams?: string[];
  openDirect?: boolean;
}): Promise<TenantMessageDispatchResult> {
  const cleanPhone = String(params.tenant.phone || '').replace(/[^\d+]/g, '');
  const waUrl = cleanPhone ? buildWhatsAppDirectUrl(cleanPhone, params.body) : '';
  if (!waUrl) {
    const reason = 'رقم هاتف المستأجر غير مسجّل أو غير صالح';
    await logMessageDispatch({
      ownerId: params.ownerId,
      tenantId: params.tenant.id,
      tenantName: params.tenant.fullName,
      buildingId: params.tenant.buildingId,
      phone: params.tenant.phone || '',
      channel: 'whatsapp',
      messageType: params.messageType,
      body: params.body,
      status: 'failed',
      providerMessageId: '',
      errorMessage: reason,
    });
    return {
      tenantId: params.tenant.id,
      tenantName: params.tenant.fullName,
      phone: params.tenant.phone || '',
      waUrl: '',
      status: 'failed',
      reason,
    };
  }

  let opened = false;
  if (params.openDirect !== false && typeof window !== 'undefined') {
    try {
      const link = document.createElement('a');
      link.href = waUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      opened = true;
    } catch {
      opened = false;
    }
  }

  await logMessageDispatch({
    ownerId: params.ownerId,
    tenantId: params.tenant.id,
    tenantName: params.tenant.fullName,
    buildingId: params.tenant.buildingId,
    phone: params.tenant.phone,
    channel: 'whatsapp',
    messageType: params.messageType,
    body: params.body,
    status: 'sent',
    providerMessageId: waUrl.slice(0, 180),
    errorMessage: '',
  });

  return {
    tenantId: params.tenant.id,
    tenantName: params.tenant.fullName,
    phone: params.tenant.phone,
    waUrl,
    status: opened ? 'opened' : 'ready',
  };
}

export async function sendManualPaymentLinkMessage(params: {
  ownerId: string;
  tenant: Tenant;
  invoice: Invoice;
  settings?: OwnerSettings | null;
  channels?: MessageChannel[];
}): Promise<TenantMessageDispatchResult> {
  const remaining = Math.max(0, params.invoice.amount - params.invoice.paidAmount);
  const body = renderOwnerMessageTemplate({
    settings: params.settings,
    tenantName: params.tenant.fullName,
    unitLabel: params.tenant.unitLabel,
    monthKey: params.invoice.monthKey,
    amount: remaining > 0 ? remaining : params.invoice.amount,
    paymentToken: params.invoice.paymentToken,
    refCode: params.tenant.paymentRefCode,
  });

  return sendAndLogTenantMessage({
    ownerId: params.ownerId,
    tenant: params.tenant,
    channels: ['whatsapp'],
    messageType: 'payment_link',
    body,
    templateParams: [
      params.tenant.fullName,
      params.tenant.unitLabel,
      formatCairoMonthYear(params.invoice.monthKey),
      String(remaining > 0 ? remaining : params.invoice.amount),
      buildPublicPaymentUrl(params.invoice.paymentToken),
    ],
  });
}

export async function sendTenantReceiptAndNotifyOwner(params: {
  ownerId: string;
  tenantName: string;
  tenantPhone?: string;
  tenantId: string;
  buildingId: string;
  unitLabel: string;
  monthKey: string;
  paidAmount: number;
  channels?: MessageChannel[];
}): Promise<void> {
  await showCairoNotification(
    'تم تحصيل الإيجار — عقاراتي',
    `تم تأكيد سداد ${params.tenantName} (${params.unitLabel}) بمبلغ ${Math.round(params.paidAmount)} ج.م.`
  );
}

export async function sendBuildingBroadcast(params: {
  ownerId: string;
  building: Building;
  tenantsInBuilding: Tenant[];
  channels: MessageChannel[];
  messageText: string;
}): Promise<BuildingBroadcastResult> {
  const activeTenants = params.tenantsInBuilding.filter((t) => t.status === 'active');
  const results: TenantMessageDispatchResult[] = [];
  for (const tenant of activeTenants) {
    const res = await sendAndLogTenantMessage({
      ownerId: params.ownerId,
      tenant,
      channels: ['whatsapp'],
      messageType: 'broadcast',
      body: params.messageText.replace(/\{name\}/g, tenant.fullName).replace(/\{unit\}/g, tenant.unitLabel),
      openDirect: false,
    });
    results.push(res);
  }
  const sentCount = results.filter((r) => r.status !== 'failed').length;
  const failedCount = results.length - sentCount;
  return { sentCount, failedCount, results };
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------
export async function saveBuilding(
  ownerId: string,
  input: Omit<Building, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('bldg');
  const path = `buildings/${id}`;
  const payload = {
    ownerId,
    name: clampText(input.name, 120),
    address: clampText(input.address, 250),
    notes: clampText(input.notes, 1000),
    imageUrl: clampText(input.imageUrl, 500),
    electricityBillAmount: clampMoney(input.electricityBillAmount),
    electricityBillMonth: clampText(input.electricityBillMonth, 20),
    waterBillAmount: clampMoney(input.waterBillAmount),
    waterBillMonth: clampText(input.waterBillMonth, 20),
    staff: (input.staff || []).slice(0, 20).map((s) => ({
      id: clampText(s.id || makeSafeId('stf'), 60),
      name: clampText(s.name, 100),
      role: clampText(s.role, 80),
      phone: clampText(s.phone, 30),
      monthlySalary: clampMoney(s.monthlySalary),
    })),
    expenses: (input.expenses || []).slice(0, 50).map((e) => ({
      id: clampText(e.id || makeSafeId('exp'), 60),
      title: clampText(e.title, 120),
      category: clampText(e.category, 60),
      amount: clampMoney(e.amount),
      date: clampText(e.date, 20),
      notes: clampText(e.notes, 300),
    })),
  };

  try {
    if (existingId) {
      await updateDoc(doc(db, 'buildings', id), {
        name: payload.name,
        address: payload.address,
        notes: payload.notes,
        imageUrl: payload.imageUrl,
        electricityBillAmount: payload.electricityBillAmount,
        electricityBillMonth: payload.electricityBillMonth,
        waterBillAmount: payload.waterBillAmount,
        waterBillMonth: payload.waterBillMonth,
        staff: payload.staff,
        expenses: payload.expenses,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'buildings', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      ownerId,
      action: existingId ? 'update_building' : 'create_building',
      entityType: 'buildings',
      entityId: id,
      summary: `${existingId ? 'تعديل' : 'إضافة'} عمارة: ${payload.name}`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteBuilding(buildingId: string): Promise<void> {
  const path = `buildings/${buildingId}`;
  try {
    await deleteDoc(doc(db, 'buildings', buildingId));
    if (auth.currentUser?.uid) {
      await writeAuditLog({
        ownerId: auth.currentUser.uid,
        action: 'delete_building',
        entityType: 'buildings',
        entityId: buildingId,
        summary: `حذف عمارة (${buildingId})`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------
export async function saveUnit(
  ownerId: string,
  input: Omit<Unit, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('unit');
  const path = `units/${id}`;
  const payload = {
    ownerId,
    buildingId: clampText(input.buildingId, 128),
    buildingName: clampText(input.buildingName, 120),
    unitNumber: clampText(input.unitNumber, 40),
    floor: clampText(input.floor, 20),
    status: input.status === 'occupied' ? 'occupied' : 'vacant',
    vacantSince: clampText(input.vacantSince, 30),
    electricityMeterNumber: clampText(input.electricityMeterNumber, 60),
    electricityMeterType: input.electricityMeterType === 'prepaid' ? 'prepaid' : 'postpaid',
    waterMeterNumber: clampText(input.waterMeterNumber, 60),
    waterMeterType: input.waterMeterType === 'prepaid' ? 'prepaid' : 'postpaid',
  };

  try {
    if (existingId) {
      await updateDoc(doc(db, 'units', id), {
        buildingId: payload.buildingId,
        buildingName: payload.buildingName,
        unitNumber: payload.unitNumber,
        floor: payload.floor,
        status: payload.status,
        vacantSince: payload.vacantSince,
        electricityMeterNumber: payload.electricityMeterNumber,
        electricityMeterType: payload.electricityMeterType,
        waterMeterNumber: payload.waterMeterNumber,
        waterMeterType: payload.waterMeterType,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'units', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      ownerId,
      action: existingId ? 'update_unit' : 'create_unit',
      entityType: 'units',
      entityId: id,
      summary: `${existingId ? 'تعديل' : 'إضافة'} وحدة: ${payload.buildingName} · ${payload.unitNumber}`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteUnit(unitId: string): Promise<void> {
  const path = `units/${unitId}`;
  try {
    await deleteDoc(doc(db, 'units', unitId));
    if (auth.currentUser?.uid) {
      await writeAuditLog({
        ownerId: auth.currentUser.uid,
        action: 'delete_unit',
        entityType: 'units',
        entityId: unitId,
        summary: `حذف وحدة (${unitId})`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Tenants (Add + Welcome Message, Edit, Archive — Never Delete)
// ---------------------------------------------------------------------------
export async function saveTenant(
  ownerId: string,
  input: Omit<
    Tenant,
    'id' | 'ownerId' | 'status' | 'archivedAt' | 'archiveReason' | 'createdAt' | 'updatedAt'
  >,
  existingId?: string,
  settings?: OwnerSettings | null
): Promise<string> {
  const id = existingId || makeSafeId('ten');
  const path = `tenants/${id}`;
  const refCode = clampText(
    input.paymentRefCode || generatePaymentRefCode(input.unitLabel || 'U'),
    40
  );

  const payload = {
    ownerId,
    buildingId: clampText(input.buildingId, 128),
    unitId: clampText(input.unitId, 128),
    unitLabel: clampText(input.unitLabel, 160),
    fullName: clampText(input.fullName, 120),
    phone: clampText(input.phone, 30),
    nationalId: clampText(input.nationalId, 20),
    idPhotoUrl: clampText(input.idPhotoUrl, 2000),
    contractFileUrl: clampText(input.contractFileUrl, 2000),
    contractFileName: clampText(input.contractFileName, 200),
    contractStart: clampText(input.contractStart, 30),
    contractEnd: clampText(input.contractEnd, 30),
    monthlyRent: clampMoney(input.monthlyRent),
    rentDueDay: clampInt(input.rentDueDay, 1, 28),
    graceDays: clampInt(input.graceDays ?? 0, 0, 30),
    securityDepositAmount: clampMoney(input.securityDepositAmount),
    securityDepositReturned: Boolean(input.securityDepositReturned),
    annualIncreasePercent: clampMoney(Math.min(100, input.annualIncreasePercent)),
    annualIncreaseDate: clampText(input.annualIncreaseDate, 30),
    prepaidUntilMonth: clampText(input.prepaidUntilMonth || '', 7),
    paymentRefCode: refCode,
    privateNote: clampText(input.privateNote, 1500),
    rating: (['committed', 'late', 'problematic'].includes(input.rating)
      ? input.rating
      : 'committed') as Tenant['rating'],
  };

  let createdPaymentToken = '';
  const { monthKey } = getCairoDateParts();

  try {
    const batch = writeBatch(db);
    if (existingId) {
      batch.update(doc(db, 'tenants', id), {
        buildingId: payload.buildingId,
        unitId: payload.unitId,
        unitLabel: payload.unitLabel,
        fullName: payload.fullName,
        phone: payload.phone,
        nationalId: payload.nationalId,
        idPhotoUrl: payload.idPhotoUrl,
        contractFileUrl: payload.contractFileUrl,
        contractFileName: payload.contractFileName,
        contractStart: payload.contractStart,
        contractEnd: payload.contractEnd,
        monthlyRent: payload.monthlyRent,
        rentDueDay: payload.rentDueDay,
        graceDays: payload.graceDays,
        securityDepositAmount: payload.securityDepositAmount,
        securityDepositReturned: payload.securityDepositReturned,
        annualIncreasePercent: payload.annualIncreasePercent,
        annualIncreaseDate: payload.annualIncreaseDate,
        prepaidUntilMonth: payload.prepaidUntilMonth,
        privateNote: payload.privateNote,
        rating: payload.rating,
        updatedAt: serverTimestamp(),
      });
    } else {
      const portalToken = generatePortalToken(id);
      batch.set(doc(db, 'tenants', id), {
        ...payload,
        portalToken,
        status: 'active',
        archivedAt: '',
        archiveReason: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'units', payload.unitId), {
        status: 'occupied',
        vacantSince: '',
        updatedAt: serverTimestamp(),
      });

      const invId = `${id}_${monthKey}`;
      createdPaymentToken = generatePaymentToken(invId);
      const dueDate = getDueDateForMonth(monthKey, payload.rentDueDay);
      const isPrepaidMonth = Boolean(
        payload.prepaidUntilMonth && payload.prepaidUntilMonth >= monthKey
      );

      batch.set(doc(db, 'invoices', invId), {
        ownerId,
        tenantId: id,
        tenantName: payload.fullName,
        unitId: payload.unitId,
        unitLabel: payload.unitLabel,
        buildingId: payload.buildingId,
        monthKey,
        dueDate,
        graceDays: payload.graceDays,
        amount: payload.monthlyRent,
        paidAmount: isPrepaidMonth ? payload.monthlyRent : 0,
        status: isPrepaidMonth ? 'paid' : 'unpaid',
        paymentToken: createdPaymentToken,
        isPrepaid: isPrepaidMonth,
        remindersStopped: isPrepaidMonth,
        extractedTxId: '',
        screenshotUrl: '',
        payments: isPrepaidMonth
          ? [
              {
                id: makeSafeId('adv'),
                amount: payload.monthlyRent,
                date: getCairoDateParts().isoDate,
                method: 'cash',
                reference: 'ADVANCE',
                note: 'مسدد مقدماً عند التعاقد',
              },
            ]
          : [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(
        doc(db, 'paymentLinks', createdPaymentToken),
        {
          ...buildPaymentLinkDocPayload({
            paymentToken: createdPaymentToken,
            ownerId,
            invoiceId: invId,
            tenantId: id,
            tenantName: payload.fullName,
            unitLabel: payload.unitLabel,
            monthKey,
            dueDate,
            amount: payload.monthlyRent,
            paidAmount: isPrepaidMonth ? payload.monthlyRent : 0,
            status: isPrepaidMonth ? 'paid' : 'unpaid',
            paymentRefCode: refCode,
            settings,
          }),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      batch.set(doc(db, 'tenantPortals', portalToken), {
        portalToken,
        ownerId,
        tenantId: id,
        buildingId: payload.buildingId,
        unitId: payload.unitId,
        tenantName: payload.fullName,
        unitLabel: payload.unitLabel,
        ownerName: clampText(settings?.name || 'المالك', 120),
        paymentRefCode: refCode,
        monthlyRent: payload.monthlyRent,
        currentBalance: isPrepaidMonth ? 0 : payload.monthlyRent,
        latestPayToken: createdPaymentToken,
        invoicesSummary: [
          {
            monthKey,
            dueDate,
            amount: payload.monthlyRent,
            paidAmount: isPrepaidMonth ? payload.monthlyRent : 0,
            status: isPrepaidMonth ? 'paid' : 'unpaid',
            paymentToken: createdPaymentToken,
            lastPaymentDate: isPrepaidMonth ? getCairoDateParts().isoDate : '',
          },
        ],
        maintenanceSummary: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    await writeAuditLog({
      ownerId,
      action: existingId ? 'update_tenant' : 'create_tenant',
      entityType: 'tenants',
      entityId: id,
      summary: `${existingId ? 'تعديل بيانات' : 'تسكين'} مستأجر: ${payload.fullName} (${payload.unitLabel})`,
    });

    // Automatic Welcome Message when a new tenant is added
    if (!existingId && payload.phone) {
      const linkUrl = buildPublicPaymentUrl(createdPaymentToken);
      const welcomeText = `أهلاً بك أ/ ${payload.fullName} في ${payload.unitLabel}. تم تفعيل حساب الإيجار الخاص بك في «عقاراتي». كود المرجع الدائم لك في التحويلات: ${refCode}. يمكنك دائماً السداد ورفع الإيصال من الرابط: ${linkUrl}`;
      const channels: MessageChannel[] = [
        ...(settings?.reminderSettings?.channels?.whatsapp !== false ? (['whatsapp'] as const) : []),
        ...(settings?.reminderSettings?.channels?.sms !== false ? (['sms'] as const) : []),
      ];
      await sendAndLogTenantMessage({
        ownerId,
        tenant: {
          id,
          fullName: payload.fullName,
          buildingId: payload.buildingId,
          phone: payload.phone,
        },
        channels: ['whatsapp'],
        messageType: 'welcome',
        body: welcomeText,
        templateParams: [payload.fullName, payload.unitLabel, refCode, linkUrl],
        openDirect: false,
      });
    }

    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function archiveTenantAndVacateUnit(params: {
  ownerId: string;
  tenant: Tenant;
  buildingName: string;
  tenantInvoices: Invoice[];
  leftDate: string;
  archiveReason: string;
  securityDepositReturned: boolean;
  privateNote: string;
  rating: Tenant['rating'];
}): Promise<void> {
  const {
    ownerId,
    tenant,
    buildingName,
    tenantInvoices,
    leftDate,
    archiveReason,
    securityDepositReturned,
    privateNote,
    rating,
  } = params;
  const archiveId = makeSafeId('arch');
  const path = `archivedTenants/${archiveId}`;

  try {
    const batch = writeBatch(db);

    const totalExpected = tenantInvoices.reduce((sum, inv) => sum + inv.amount, 0);
    const totalPaid = tenantInvoices.reduce((sum, inv) => sum + inv.paidAmount, 0);
    const summary = tenantInvoices.slice(0, 60).map((inv) => ({
      monthKey: inv.monthKey,
      amount: clampMoney(inv.amount),
      paidAmount: clampMoney(inv.paidAmount),
      status: inv.status,
    }));

    batch.set(doc(db, 'archivedTenants', archiveId), {
      ownerId,
      originalTenantId: tenant.id,
      fullName: clampText(tenant.fullName, 120),
      phone: clampText(tenant.phone, 30),
      nationalId: clampText(tenant.nationalId, 20),
      unitLabel: clampText(tenant.unitLabel, 160),
      buildingName: clampText(buildingName, 120),
      contractStart: clampText(tenant.contractStart, 30),
      contractEnd: clampText(tenant.contractEnd, 30),
      leftDate: clampText(leftDate || getCairoDateParts().isoDate, 30),
      archiveReason: clampText(archiveReason || 'انتهاء العقد / إخلاء الوحدة', 300),
      monthlyRent: clampMoney(tenant.monthlyRent),
      securityDepositAmount: clampMoney(tenant.securityDepositAmount),
      securityDepositReturned: Boolean(securityDepositReturned),
      rating,
      privateNote: clampText(privateNote, 1500),
      totalExpected: clampMoney(totalExpected),
      totalPaid: clampMoney(totalPaid),
      invoicesCount: tenantInvoices.length,
      invoicesSummary: summary,
      createdAt: serverTimestamp(),
    });

    batch.update(doc(db, 'tenants', tenant.id), {
      status: 'archived',
      archivedAt: clampText(leftDate || getCairoDateParts().isoDate, 40),
      archiveReason: clampText(archiveReason || 'انتهاء العقد / إخلاء الوحدة', 300),
      securityDepositReturned: Boolean(securityDepositReturned),
      privateNote: clampText(privateNote, 1500),
      rating,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'units', tenant.unitId), {
      status: 'vacant',
      vacantSince: clampText(leftDate || getCairoDateParts().isoDate, 30),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    await writeAuditLog({
      ownerId,
      action: 'archive_tenant',
      entityType: 'tenants',
      entityId: tenant.id,
      summary: `أرشفة المستأجر ${tenant.fullName} وإخلاء (${tenant.unitLabel})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Invoices & Payments (Partial, Advance, Manual "تم الدفع", Review, Anti-Replay)
// ---------------------------------------------------------------------------
export async function recordInvoicePayment(params: {
  invoice: Invoice;
  paymentAmount: number;
  method: PaymentMethod;
  reference: string;
  note: string;
  date: string;
  markPendingReview?: boolean;
  tenantPhone?: string;
  settings?: OwnerSettings | null;
}): Promise<void> {
  const {
    invoice,
    paymentAmount,
    method,
    reference,
    note,
    date,
    markPendingReview,
    tenantPhone,
    settings,
  } = params;
  const path = `invoices/${invoice.id}`;

  const cleanAmount = clampMoney(paymentAmount);
  const newPayment: InvoicePayment = {
    id: makeSafeId('pay'),
    amount: cleanAmount,
    date: clampText(date || getCairoDateParts().isoDate, 20),
    method,
    reference: clampText(reference, 60),
    note: clampText(note, 200),
  };

  const nextPayments = [...(invoice.payments || []), newPayment].slice(0, 30);
  const nextPaidAmount = markPendingReview
    ? invoice.paidAmount
    : clampMoney(invoice.paidAmount + cleanAmount);

  let nextStatus: InvoiceStatus;
  if (markPendingReview) {
    nextStatus = 'pending_review';
  } else if (nextPaidAmount >= invoice.amount) {
    nextStatus = 'paid';
  } else if (nextPaidAmount > 0) {
    nextStatus = 'partial';
  } else {
    nextStatus = 'unpaid';
  }

  const remindersStopped = nextStatus === 'paid' || invoice.isPrepaid;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.id), {
      paidAmount: nextPaidAmount,
      status: nextStatus,
      remindersStopped,
      payments: nextPayments,
      updatedAt: serverTimestamp(),
    });

    if (invoice.paymentToken) {
      batch.update(doc(db, 'paymentLinks', invoice.paymentToken), {
        paidAmount: nextPaidAmount,
        remainingAmount: Math.max(0, clampMoney(invoice.amount) - nextPaidAmount),
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      ownerId: invoice.ownerId,
      action: 'record_payment',
      entityType: 'invoices',
      entityId: invoice.id,
      summary: `تحصيل ${cleanAmount} ج.م من ${invoice.tenantName} (${invoice.monthKey})`,
    });

    if (nextStatus === 'paid') {
      await sendTenantReceiptAndNotifyOwner({
        ownerId: invoice.ownerId,
        tenantId: invoice.tenantId,
        tenantName: invoice.tenantName,
        tenantPhone,
        buildingId: invoice.buildingId,
        unitLabel: invoice.unitLabel,
        monthKey: invoice.monthKey,
        paidAmount: cleanAmount,
        channels: settings?.reminderSettings?.channels
          ? [
              ...(settings.reminderSettings.channels.whatsapp ? (['whatsapp'] as const) : []),
              ...(settings.reminderSettings.channels.sms ? (['sms'] as const) : []),
            ]
          : ['whatsapp', 'sms'],
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markInvoicePaidManually(params: {
  invoice: Invoice;
  method?: PaymentMethod;
  reference?: string;
  note?: string;
  tenantPhone?: string;
  settings?: OwnerSettings | null;
}): Promise<void> {
  const remaining = Math.max(0, params.invoice.amount - params.invoice.paidAmount);
  const amountToRecord = remaining > 0 ? remaining : params.invoice.amount;
  await recordInvoicePayment({
    invoice: params.invoice,
    paymentAmount: amountToRecord,
    method: params.method || 'instapay',
    reference: params.reference || 'MANUAL-OWNER',
    note: params.note || 'تأكيد يدوي من المالك (تم الدفع)',
    date: getCairoDateParts().isoDate,
    markPendingReview: false,
    tenantPhone: params.tenantPhone,
    settings: params.settings,
  });
}

export async function recordAdvancePayment(params: {
  ownerId: string;
  tenant: Tenant;
  startMonthKey: string;
  monthsCount: number;
  method: PaymentMethod;
  reference: string;
  note: string;
  existingInvoices: Invoice[];
  settings?: OwnerSettings | null;
}): Promise<void> {
  const count = clampInt(params.monthsCount, 1, 24);
  const todayIso = getCairoDateParts().isoDate;
  const endMonthKey = getCairoOffsetMonthKey(params.startMonthKey, count - 1);

  try {
    const batch = writeBatch(db);
    let totalPaid = 0;

    for (let i = 0; i < count; i++) {
      const mKey = getCairoOffsetMonthKey(params.startMonthKey, i);
      const invId = `${params.tenant.id}_${mKey}`;
      const existingInv = params.existingInvoices.find(
        (inv) => inv.id === invId || (inv.tenantId === params.tenant.id && inv.monthKey === mKey)
      );
      const amt = existingInv ? existingInv.amount : clampMoney(params.tenant.monthlyRent);
      totalPaid += amt;

      if (existingInv) {
        const rem = Math.max(0, amt - existingInv.paidAmount);
        const nextPayments =
          rem > 0
            ? [
                ...(existingInv.payments || []),
                {
                  id: makeSafeId('adv'),
                  amount: rem,
                  date: todayIso,
                  method: params.method,
                  reference: clampText(params.reference || 'ADVANCE', 60),
                  note: clampText(params.note || `دفعة مقدمة (${count} شهور)`, 200),
                },
              ].slice(0, 30)
            : existingInv.payments;

        batch.update(doc(db, 'invoices', existingInv.id), {
          paidAmount: amt,
          status: 'paid',
          isPrepaid: true,
          remindersStopped: true,
          payments: nextPayments,
          updatedAt: serverTimestamp(),
        });

        if (existingInv.paymentToken) {
          batch.update(doc(db, 'paymentLinks', existingInv.paymentToken), {
            paidAmount: amt,
            remainingAmount: 0,
            status: 'paid',
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        const pToken = generatePaymentToken(invId);
        const dueDate = getDueDateForMonth(mKey, params.tenant.rentDueDay);
        batch.set(doc(db, 'invoices', invId), {
          ownerId: params.ownerId,
          tenantId: params.tenant.id,
          tenantName: params.tenant.fullName,
          unitId: params.tenant.unitId,
          unitLabel: params.tenant.unitLabel,
          buildingId: params.tenant.buildingId,
          monthKey: mKey,
          dueDate,
          amount: amt,
          paidAmount: amt,
          status: 'paid',
          paymentToken: pToken,
          isPrepaid: true,
          remindersStopped: true,
          extractedTxId: '',
          screenshotUrl: '',
          payments: [
            {
              id: makeSafeId('adv'),
              amount: amt,
              date: todayIso,
              method: params.method,
              reference: clampText(params.reference || 'ADVANCE', 60),
              note: clampText(params.note || `دفعة مقدمة (${count} شهور)`, 200),
            },
          ],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(db, 'paymentLinks', pToken), {
          ...buildPaymentLinkDocPayload({
            paymentToken: pToken,
            ownerId: params.ownerId,
            invoiceId: invId,
            tenantId: params.tenant.id,
            tenantName: params.tenant.fullName,
            unitLabel: params.tenant.unitLabel,
            monthKey: mKey,
            dueDate,
            amount: amt,
            paidAmount: amt,
            status: 'paid',
            paymentRefCode: params.tenant.paymentRefCode,
            settings: params.settings,
          }),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const nextPrepaidUntil =
      !params.tenant.prepaidUntilMonth || endMonthKey > params.tenant.prepaidUntilMonth
        ? endMonthKey
        : params.tenant.prepaidUntilMonth;

    batch.update(doc(db, 'tenants', params.tenant.id), {
      prepaidUntilMonth: nextPrepaidUntil,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await sendTenantReceiptAndNotifyOwner({
      ownerId: params.ownerId,
      tenantId: params.tenant.id,
      tenantName: params.tenant.fullName,
      tenantPhone: params.tenant.phone,
      buildingId: params.tenant.buildingId,
      unitLabel: params.tenant.unitLabel,
      monthKey: endMonthKey,
      paidAmount: totalPaid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenants/${params.tenant.id}`);
  }
}

export async function approvePendingInvoicePayment(
  invoice: Invoice,
  paymentLink?: PaymentLink | null,
  tenantPhone?: string
): Promise<void> {
  const path = `invoices/${invoice.id}`;
  const linkAmount = Number(paymentLink?.extractedAmount || 0);
  const totalFromPayments = (invoice.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const confirmedPaid = clampMoney(
    Math.min(
      invoice.amount,
      Math.max(invoice.paidAmount, totalFromPayments, invoice.paidAmount + linkAmount, invoice.amount)
    )
  );
  const nextStatus: InvoiceStatus =
    confirmedPaid >= invoice.amount ? 'paid' : confirmedPaid > 0 ? 'partial' : 'unpaid';

  const nextPayments = [...(invoice.payments || [])];
  if (linkAmount > 0 && nextPayments.length === 0) {
    nextPayments.push({
      id: makeSafeId('scr'),
      amount: linkAmount,
      date: getCairoDateParts().isoDate,
      method: (paymentLink?.extractedMethod as PaymentMethod) || 'instapay',
      reference: paymentLink?.extractedTxId || paymentLink?.paymentRefCode || 'SCREENSHOT',
      note: 'تم اعتماد إيصال التحويل من المالك',
    });
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.id), {
      paidAmount: confirmedPaid,
      status: nextStatus,
      remindersStopped: nextStatus === 'paid',
      payments: nextPayments.slice(0, 30),
      updatedAt: serverTimestamp(),
    });

    if (invoice.paymentToken) {
      batch.update(doc(db, 'paymentLinks', invoice.paymentToken), {
        paidAmount: confirmedPaid,
        remainingAmount: Math.max(0, clampMoney(invoice.amount) - confirmedPaid),
        status: nextStatus,
        screenshotStatus: 'auto_matched',
        screenshotReviewNote: 'تم اعتماد الدفع من قبل المالك',
        updatedAt: serverTimestamp(),
      });
    }

    const txId = paymentLink?.extractedTxId || invoice.extractedTxId;
    if (txId) {
      const txKey = buildTxKey(invoice.ownerId, txId);
      const usedSnap = await getDoc(doc(db, 'usedTransactions', txKey));
      if (usedSnap.exists()) {
        if (usedSnap.data()?.invoiceId !== invoice.id) {
          throw new Error(
            `رقم العملية (${txId}) مستخدم بالفعل في فاتورة أخرى ولا يمكن اعتماده مرة ثانية.`
          );
        }
      } else {
        batch.set(doc(db, 'usedTransactions', txKey), {
          txKey,
          ownerId: invoice.ownerId,
          transactionId: clampText(txId, 120),
          invoiceId: invoice.id,
          source: 'screenshot',
          amount: confirmedPaid,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();

    if (nextStatus === 'paid') {
      await sendTenantReceiptAndNotifyOwner({
        ownerId: invoice.ownerId,
        tenantId: invoice.tenantId,
        tenantName: invoice.tenantName,
        tenantPhone,
        buildingId: invoice.buildingId,
        unitLabel: invoice.unitLabel,
        monthKey: invoice.monthKey,
        paidAmount: confirmedPaid,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rejectPendingPaymentLink(
  invoice: Invoice,
  paymentLink?: PaymentLink | null
): Promise<void> {
  const path = `invoices/${invoice.id}`;
  const nextStatus: InvoiceStatus = invoice.paidAmount > 0 ? 'partial' : 'unpaid';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.id), {
      status: nextStatus,
      remindersStopped: false,
      updatedAt: serverTimestamp(),
    });
    if (paymentLink) {
      batch.update(doc(db, 'paymentLinks', paymentLink.paymentToken), {
        status: nextStatus,
        paidAmount: invoice.paidAmount,
        remainingAmount: Math.max(0, invoice.amount - invoice.paidAmount),
        screenshotStatus: 'rejected_by_owner',
        screenshotReviewNote: 'رفض المالك الإيصال المرفق — يرجى إعادة التحويل أو التواصل.',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createManualInvoice(params: {
  ownerId: string;
  tenant: Tenant;
  monthKey: string;
  settings?: OwnerSettings | null;
}): Promise<Invoice> {
  const { ownerId, tenant, monthKey, settings } = params;
  const invId = `${tenant.id}_${monthKey}`;
  const path = `invoices/${invId}`;
  try {
    const existingSnap = await getDoc(doc(db, 'invoices', invId));
    if (existingSnap.exists()) {
      return { id: existingSnap.id, ...(existingSnap.data() as Omit<Invoice, 'id'>) };
    }

    const pToken = generatePaymentToken(invId);
    const dueDate = getDueDateForMonth(monthKey, tenant.rentDueDay);
    const isPrepaidMonth = Boolean(
      tenant.prepaidUntilMonth && tenant.prepaidUntilMonth >= monthKey
    );
    const cleanAmount = clampMoney(tenant.monthlyRent);
    const initialPayments: InvoicePayment[] = isPrepaidMonth
      ? [
          {
            id: makeSafeId('adv'),
            amount: cleanAmount,
            date: getCairoDateParts().isoDate,
            method: 'cash',
            reference: 'ADVANCE',
            note: 'مشمول بالدفع المقدم',
          },
        ]
      : [];

    const invoicePayload = {
      ownerId,
      tenantId: tenant.id,
      tenantName: tenant.fullName,
      unitId: tenant.unitId,
      unitLabel: tenant.unitLabel,
      buildingId: tenant.buildingId,
      monthKey,
      dueDate,
      graceDays: clampInt(tenant.graceDays ?? 0, 0, 30),
      amount: cleanAmount,
      paidAmount: isPrepaidMonth ? cleanAmount : 0,
      status: (isPrepaidMonth ? 'paid' : 'unpaid') as InvoiceStatus,
      paymentToken: pToken,
      isPrepaid: isPrepaidMonth,
      remindersStopped: isPrepaidMonth,
      extractedTxId: '',
      screenshotUrl: '',
      payments: initialPayments,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invId), {
      ...invoicePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'paymentLinks', pToken), {
      ...buildPaymentLinkDocPayload({
        paymentToken: pToken,
        ownerId,
        invoiceId: invId,
        tenantId: tenant.id,
        tenantName: tenant.fullName,
        unitLabel: tenant.unitLabel,
        monthKey,
        dueDate,
        amount: cleanAmount,
        paidAmount: isPrepaidMonth ? cleanAmount : 0,
        status: isPrepaidMonth ? 'paid' : 'unpaid',
        paymentRefCode: tenant.paymentRefCode,
        settings,
      }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { id: invId, ...invoicePayload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function ensureCurrentMonthInvoices(
  ownerId: string,
  activeTenants: Tenant[],
  existingInvoices: Invoice[],
  settings?: OwnerSettings | null
): Promise<number> {
  const { monthKey, isoDate, year } = getCairoDateParts();
  let createdCount = 0;
  let updatedCount = 0;

  try {
    const batch = writeBatch(db);
    for (const tenant of activeTenants) {
      if (tenant.status !== 'active') continue;

      let rentAmount = tenant.monthlyRent;
      if (
        tenant.annualIncreasePercent > 0 &&
        tenant.annualIncreaseDate &&
        tenant.annualIncreaseDate <= isoDate
      ) {
        let nextIncreaseDate = tenant.annualIncreaseDate;
        let loops = 0;
        while (nextIncreaseDate <= isoDate && loops < 10) {
          rentAmount = Math.round(rentAmount * (1 + tenant.annualIncreasePercent / 100));
          const incYear = Number(nextIncreaseDate.slice(0, 4)) || year;
          nextIncreaseDate = `${incYear + 1}-${nextIncreaseDate.slice(5)}`;
          loops++;
        }
        batch.update(doc(db, 'tenants', tenant.id), {
          monthlyRent: rentAmount,
          annualIncreaseDate: nextIncreaseDate,
          updatedAt: serverTimestamp(),
        });
        updatedCount++;
      }

      const alreadyExists = existingInvoices.some(
        (inv) => inv.tenantId === tenant.id && inv.monthKey === monthKey
      );
      if (!alreadyExists) {
        const invId = `${tenant.id}_${monthKey}`;
        const pToken = generatePaymentToken(invId);
        const dueDate = getDueDateForMonth(monthKey, tenant.rentDueDay);
        const isPrepaidMonth = Boolean(
          tenant.prepaidUntilMonth && tenant.prepaidUntilMonth >= monthKey
        );

        batch.set(doc(db, 'invoices', invId), {
          ownerId,
          tenantId: tenant.id,
          tenantName: tenant.fullName,
          unitId: tenant.unitId,
          unitLabel: tenant.unitLabel,
          buildingId: tenant.buildingId,
          monthKey,
          dueDate,
          graceDays: clampInt(tenant.graceDays ?? 0, 0, 30),
          amount: clampMoney(rentAmount),
          paidAmount: isPrepaidMonth ? clampMoney(rentAmount) : 0,
          status: isPrepaidMonth ? 'paid' : 'unpaid',
          paymentToken: pToken,
          isPrepaid: isPrepaidMonth,
          remindersStopped: isPrepaidMonth,
          extractedTxId: '',
          screenshotUrl: '',
          payments: isPrepaidMonth
            ? [
                {
                  id: makeSafeId('adv'),
                  amount: clampMoney(rentAmount),
                  date: isoDate,
                  method: 'cash',
                  reference: 'ADVANCE',
                  note: 'مشمول بالدفع المقدم',
                },
              ]
            : [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(db, 'paymentLinks', pToken), {
          ...buildPaymentLinkDocPayload({
            paymentToken: pToken,
            ownerId,
            invoiceId: invId,
            tenantId: tenant.id,
            tenantName: tenant.fullName,
            unitLabel: tenant.unitLabel,
            monthKey,
            dueDate,
            amount: clampMoney(rentAmount),
            paidAmount: isPrepaidMonth ? clampMoney(rentAmount) : 0,
            status: isPrepaidMonth ? 'paid' : 'unpaid',
            paymentRefCode: tenant.paymentRefCode,
            settings,
          }),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        createdCount++;
      }
    }

    if (createdCount > 0 || updatedCount > 0) {
      await batch.commit();
    }
    return createdCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'invoices');
  }
}

// ---------------------------------------------------------------------------
// Reconcile Public /pay/{token} Screenshot Submissions -> Owner Invoices
// ---------------------------------------------------------------------------
export async function syncSubmittedPaymentLinksToInvoices(params: {
  paymentLinks: PaymentLink[];
  invoices: Invoice[];
  tenants: Tenant[];
}): Promise<number> {
  let synced = 0;
  for (const link of params.paymentLinks) {
    if (!link.submittedAt || !link.screenshotUrl) continue;
    const inv = params.invoices.find((i) => i.id === link.invoiceId);
    if (!inv || inv.status === 'paid') continue;

    // Skip if already synced
    if (
      (link.screenshotStatus === 'pending_review' || link.screenshotStatus === 'auto_matched') &&
      inv.status === 'pending_review' &&
      inv.screenshotUrl === link.screenshotUrl
    ) {
      continue;
    }

    if (link.screenshotStatus === 'rejected_duplicate' || link.screenshotStatus === 'rejected_by_owner') {
      continue;
    }

    // Security safeguard: NEVER auto-mark invoices as paid from unverified client-writable paymentLinks.
    // Any submitted receipt must go through pending_review for explicit owner approval.
    if (link.screenshotStatus === 'pending_review' || link.screenshotStatus === 'auto_matched') {
      await updateDoc(doc(db, 'invoices', inv.id), {
        status: 'pending_review',
        extractedTxId: clampText(link.extractedTxId, 120),
        screenshotUrl: clampText(link.screenshotUrl, 99000),
        updatedAt: serverTimestamp(),
      });
      await showCairoNotification(
        'إيصال تحويل بانتظار مراجعتك',
        `رفع ${inv.tenantName} إيصالاً لفاتورة ${formatCairoMonthYear(inv.monthKey)} بقيمة ${link.extractedAmount || inv.amount} ج.م.`
      );
      synced++;
    }
  }
  return synced;
}

// ---------------------------------------------------------------------------
// Process Incoming Android SMS Forwarder Event (Ref Code First, Then Amount+Sender)
// ---------------------------------------------------------------------------
export async function processSmsEventForOwner(params: {
  ownerId: string;
  event: PendingServerSmsEvent;
  tenants: Tenant[];
  invoices: Invoice[];
  settings?: OwnerSettings | null;
}): Promise<{ matchStatus: string; matchedInvoiceId: string }> {
  const { ownerId, event, tenants, invoices, settings } = params;
  const openInvoices = invoices.filter((i) => i.status !== 'paid' && !i.isPrepaid);

  // 1) Anti-replay check if SMS contains transactionId
  if (event.transactionId) {
    const txKey = buildTxKey(ownerId, event.transactionId);
    const usedSnap = await getDoc(doc(db, 'usedTransactions', txKey));
    if (usedSnap.exists()) {
      await setDoc(doc(db, 'smsEvents', makeSafeId('smsev')), {
        ownerId,
        rawText: clampText(event.rawText, 1000),
        sender: clampText(event.sender, 120),
        amount: clampMoney(event.amount),
        referenceCode: clampText(event.referenceCode, 60),
        transactionId: clampText(event.transactionId, 120),
        method: clampText(event.method, 40),
        matchedInvoiceId: '',
        matchStatus: 'duplicate_tx',
        receivedAt: clampText(event.receivedAt, 40),
        createdAt: serverTimestamp(),
      });
      return { matchStatus: 'duplicate_tx', matchedInvoiceId: '' };
    }
  }

  // 2) Match by referenceCode first
  let matchedInv: Invoice | undefined;
  let matchedByRef = false;
  if (event.referenceCode) {
    const matchedTenant = tenants.find(
      (t) =>
        t.status === 'active' &&
        t.paymentRefCode.toUpperCase() === event.referenceCode.toUpperCase()
    );
    if (matchedTenant) {
      matchedInv = openInvoices.find((i) => i.tenantId === matchedTenant.id);
      if (matchedInv) matchedByRef = true;
    }
  }

  // 3) Fallback: Match by exact remaining amount + sender phone/name
  let ambiguousAmountMatches: Invoice[] = [];
  if (!matchedInv && event.amount > 0) {
    const cleanSender = event.sender.replace(/[^\d\p{L}]/gu, '').toLowerCase();
    const amountCandidates = openInvoices.filter((inv) => {
      const rem = Math.max(0, inv.amount - inv.paidAmount);
      return Math.abs(rem - event.amount) < 2 || Math.abs(inv.amount - event.amount) < 2;
    });

    if (cleanSender) {
      const senderMatch = amountCandidates.filter((inv) => {
        const t = tenants.find((ten) => ten.id === inv.tenantId);
        const cleanPhone = (t?.phone || '').replace(/[^\d]/g, '');
        const cleanName = (t?.fullName || '').replace(/[^\p{L}]/gu, '').toLowerCase();
        return (
          (cleanPhone && cleanSender.includes(cleanPhone.slice(-8))) ||
          (cleanName && cleanSender.length >= 3 && cleanName.includes(cleanSender))
        );
      });
      if (senderMatch.length === 1) {
        matchedInv = senderMatch[0];
      } else {
        ambiguousAmountMatches = senderMatch.length > 1 ? senderMatch : amountCandidates;
      }
    } else if (amountCandidates.length === 1) {
      ambiguousAmountMatches = amountCandidates;
    } else {
      ambiguousAmountMatches = amountCandidates;
    }
  }

  let matchStatus: 'matched_paid' | 'pending_review' | 'unmatched' = 'unmatched';
  let matchedInvoiceId = '';

  if (matchedInv) {
    matchedInvoiceId = matchedInv.id;
    const remaining = Math.max(0, matchedInv.amount - matchedInv.paidAmount);
    const highConfidence =
      (matchedByRef && event.amount > 0) ||
      (!matchedByRef && ambiguousAmountMatches.length === 0 && event.amount >= remaining);

    const payMethod = ([
      'instapay',
      'vodafone_cash',
      'etisalat_cash',
      'orange_cash',
      'we_pay',
      'bank_transfer',
    ].includes(event.method)
      ? event.method
      : 'instapay') as PaymentMethod;

    const tenant = tenants.find((t) => t.id === matchedInv!.tenantId);
    const batch = writeBatch(db);
    const nextPaid = highConfidence
      ? clampMoney(Math.min(matchedInv.amount, matchedInv.paidAmount + event.amount))
      : matchedInv.paidAmount;
    const isFullPaid = highConfidence && nextPaid >= matchedInv.amount;
    const nextStatus: InvoiceStatus = highConfidence
      ? isFullPaid
        ? 'paid'
        : 'partial'
      : 'pending_review';
    matchStatus = isFullPaid ? 'matched_paid' : 'pending_review';

    const newPay: InvoicePayment = {
      id: makeSafeId('sms'),
      amount: clampMoney(event.amount),
      date: getCairoDateParts().isoDate,
      method: payMethod,
      reference: clampText(event.transactionId || event.referenceCode || 'SMS-FWD', 60),
      note: 'وارد تلقائياً من SMS Forwarder',
    };

    batch.update(doc(db, 'invoices', matchedInv.id), {
      paidAmount: nextPaid,
      status: nextStatus,
      remindersStopped: isFullPaid,
      extractedTxId: clampText(event.transactionId, 120),
      payments: [...(matchedInv.payments || []), newPay].slice(0, 30),
      updatedAt: serverTimestamp(),
    });

    if (matchedInv.paymentToken) {
      batch.update(doc(db, 'paymentLinks', matchedInv.paymentToken), {
        paidAmount: nextPaid,
        remainingAmount: Math.max(0, clampMoney(matchedInv.amount) - nextPaid),
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }

    if (event.transactionId && isFullPaid) {
      const txKey = buildTxKey(ownerId, event.transactionId);
      batch.set(doc(db, 'usedTransactions', txKey), {
        txKey,
        ownerId,
        transactionId: clampText(event.transactionId, 120),
        invoiceId: matchedInv.id,
        source: 'sms',
        amount: clampMoney(event.amount),
        createdAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'smsEvents', makeSafeId('smsev')), {
      ownerId,
      rawText: clampText(event.rawText, 1000),
      sender: clampText(event.sender, 120),
      amount: clampMoney(event.amount),
      referenceCode: clampText(event.referenceCode, 60),
      transactionId: clampText(event.transactionId, 120),
      method: clampText(event.method, 40),
      matchedInvoiceId,
      matchStatus,
      receivedAt: clampText(event.receivedAt, 40),
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    if (isFullPaid) {
      await sendTenantReceiptAndNotifyOwner({
        ownerId,
        tenantId: matchedInv.tenantId,
        tenantName: matchedInv.tenantName,
        tenantPhone: tenant?.phone,
        buildingId: matchedInv.buildingId,
        unitLabel: matchedInv.unitLabel,
        monthKey: matchedInv.monthKey,
        paidAmount: event.amount,
        channels: settings?.reminderSettings?.channels
          ? [
              ...(settings.reminderSettings.channels.whatsapp ? (['whatsapp'] as const) : []),
              ...(settings.reminderSettings.channels.sms ? (['sms'] as const) : []),
            ]
          : ['whatsapp', 'sms'],
      });
    }
    return { matchStatus, matchedInvoiceId };
  }

  // Ambiguous amount match without clear sender -> flag first candidate for owner review
  if (ambiguousAmountMatches.length > 0) {
    const candidate = ambiguousAmountMatches[0];
    matchedInvoiceId = candidate.id;
    matchStatus = 'pending_review';
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', candidate.id), {
      status: 'pending_review',
      extractedTxId: clampText(event.transactionId, 120),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'smsEvents', makeSafeId('smsev')), {
      ownerId,
      rawText: clampText(event.rawText, 1000),
      sender: clampText(event.sender, 120),
      amount: clampMoney(event.amount),
      referenceCode: clampText(event.referenceCode, 60),
      transactionId: clampText(event.transactionId, 120),
      method: clampText(event.method, 40),
      matchedInvoiceId,
      matchStatus: 'pending_review',
      receivedAt: clampText(event.receivedAt, 40),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { matchStatus, matchedInvoiceId };
  }

  await setDoc(doc(db, 'smsEvents', makeSafeId('smsev')), {
    ownerId,
    rawText: clampText(event.rawText, 1000),
    sender: clampText(event.sender, 120),
    amount: clampMoney(event.amount),
    referenceCode: clampText(event.referenceCode, 60),
    transactionId: clampText(event.transactionId, 120),
    method: clampText(event.method, 40),
    matchedInvoiceId: '',
    matchStatus: 'unmatched',
    receivedAt: clampText(event.receivedAt, 40),
    createdAt: serverTimestamp(),
  });
  return { matchStatus: 'unmatched', matchedInvoiceId: '' };
}


// ---------------------------------------------------------------------------
// Live Multi-Owner Security Rules Probe (Tests real Firestore rejection)
// ---------------------------------------------------------------------------
export interface IsolationProbeResult {
  passed: boolean;
  readBlocked: boolean;
  writeBlocked: boolean;
  details: string;
}

export async function verifyMultiOwnerIsolation(currentUid: string): Promise<IsolationProbeResult> {
  const foreignOwnerId = `foreign_owner_${currentUid.slice(0, 6)}_test`;
  const readCollections = ['buildings', 'tenants', 'invoices'] as const;
  let allReadsBlocked = true;
  let writeBlocked = false;
  let networkFailure: unknown = null;

  for (const colName of readCollections) {
    let blocked = false;
    try {
      await getDocs(query(collection(db, colName), where('ownerId', '==', foreignOwnerId)));
    } catch (err) {
      if (isTransientFirestoreConnectivityError(err)) {
        networkFailure = err;
        break;
      }
      if (isPermissionDeniedError(err)) {
        blocked = true;
      }
    }
    if (!blocked) allReadsBlocked = false;
  }

  if (networkFailure) {
    return {
      passed: false,
      readBlocked: false,
      writeBlocked: false,
      details: formatArabicFirestoreError(networkFailure),
    };
  }

  try {
    await setDoc(doc(db, 'buildings', makeSafeId('probe')), {
      ownerId: foreignOwnerId,
      name: 'اختبار اختراق',
      address: '',
      notes: '',
      imageUrl: '',
      electricityBillAmount: 0,
      electricityBillMonth: '',
      waterBillAmount: 0,
      waterBillMonth: '',
      staff: [],
      expenses: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isTransientFirestoreConnectivityError(err)) {
      return {
        passed: false,
        readBlocked: allReadsBlocked,
        writeBlocked: false,
        details: formatArabicFirestoreError(err),
      };
    }
    if (isPermissionDeniedError(err)) {
      writeBlocked = true;
    }
  }

  const passed = allReadsBlocked && writeBlocked;
  return {
    passed,
    readBlocked: allReadsBlocked,
    writeBlocked,
    details: passed
      ? 'تم التحقق فعلياً من قواعد أمان Firestore: تم رفض القراءة (العمارات، المستأجرون، الفواتير) والكتابة لأي مالك آخر برمز PERMISSION_DENIED.'
      : 'تحذير: لم ترفض القواعد أحد طلبات الاختبار. يرجى مراجعة قواعد Firestore المنشورة.',
  };
}

// ---------------------------------------------------------------------------
// 1) Meters Module (Electricity & Water Readings + Anomaly/Leak Detection)
// ---------------------------------------------------------------------------
export async function saveMeterReading(params: {
  ownerId: string;
  buildingId: string;
  unitId: string;
  unitLabel: string;
  meterType: MeterKind;
  monthKey: string;
  previousReading: number;
  currentReading: number;
  photoUrl?: string;
  confirmedByOwner?: boolean;
  notes?: string;
  previousMonthConsumption?: number | null;
}): Promise<string> {
  const id = makeSafeId('mtr');
  const prev = Math.max(0, Number(params.previousReading) || 0);
  const curr = Math.max(prev, Number(params.currentReading) || 0);
  const consumption = Math.round((curr - prev) * 100) / 100;

  let anomalyFlag = false;
  let anomalyPercent = 0;
  if (params.previousMonthConsumption && params.previousMonthConsumption > 0) {
    const diffRatio = (consumption - params.previousMonthConsumption) / params.previousMonthConsumption;
    if (diffRatio >= 0.5) {
      anomalyFlag = true;
      anomalyPercent = Math.min(10000, Math.round(diffRatio * 100));
    }
  }

  try {
    await setDoc(doc(db, 'meterReadings', id), {
      ownerId: params.ownerId,
      buildingId: clampText(params.buildingId, 128),
      unitId: clampText(params.unitId, 128),
      unitLabel: clampText(params.unitLabel, 160),
      meterType: params.meterType,
      monthKey: clampText(params.monthKey, 7),
      previousReading: prev,
      currentReading: curr,
      consumption,
      anomalyFlag,
      anomalyPercent,
      photoUrl: clampText(params.photoUrl || '', 99000),
      confirmedByOwner: params.confirmedByOwner !== false,
      notes: clampText(params.notes || '', 400),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: params.ownerId,
      action: 'save_meter_reading',
      entityType: 'meterReadings',
      entityId: id,
      summary: `تسجيل قراءة عداد ${params.meterType === 'water' ? 'مياه' : 'كهرباء'} (${params.unitLabel}): استهلاك ${consumption}`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `meterReadings/${id}`);
  }
}

export async function deleteMeterReading(readingId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'meterReadings', readingId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `meterReadings/${readingId}`);
  }
}

// ---------------------------------------------------------------------------
// 2) Owner Calendar Obligations (Property Tax, Bills, Recurring Payments)
// ---------------------------------------------------------------------------
export async function saveOwnerObligation(
  ownerId: string,
  input: Omit<OwnerObligation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('obl');
  const payload = {
    ownerId,
    buildingId: clampText(input.buildingId || '', 128),
    buildingName: clampText(input.buildingName || 'عام', 120),
    title: clampText(input.title, 160),
    category: input.category,
    amount: clampMoney(input.amount),
    dueDate: clampText(input.dueDate, 30),
    recurrence: input.recurrence,
    status: input.status === 'paid' ? 'paid' : 'unpaid',
    paidDate: clampText(input.paidDate || '', 30),
    receiptUrl: clampText(input.receiptUrl || '', 99000),
    reminderDaysBefore: clampInt(input.reminderDaysBefore ?? 3, 0, 60),
    notes: clampText(input.notes || '', 500),
  };

  try {
    if (existingId) {
      await updateDoc(doc(db, 'ownerObligations', id), {
        buildingId: payload.buildingId,
        buildingName: payload.buildingName,
        title: payload.title,
        category: payload.category,
        amount: payload.amount,
        dueDate: payload.dueDate,
        recurrence: payload.recurrence,
        status: payload.status,
        paidDate: payload.paidDate,
        receiptUrl: payload.receiptUrl,
        reminderDaysBefore: payload.reminderDaysBefore,
        notes: payload.notes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'ownerObligations', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      ownerId,
      action: existingId ? 'update_obligation' : 'create_obligation',
      entityType: 'ownerObligations',
      entityId: id,
      summary: `${existingId ? 'تحديث' : 'إضافة'} التزام مالي: ${payload.title} (${payload.amount} ج.م)`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, `ownerObligations/${id}`);
  }
}

export async function markObligationPaid(params: {
  obligation: OwnerObligation;
  receiptUrl?: string;
}): Promise<void> {
  const { obligation, receiptUrl } = params;
  const todayIso = getCairoDateParts().isoDate;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'ownerObligations', obligation.id), {
      status: 'paid',
      paidDate: todayIso,
      receiptUrl: clampText(receiptUrl ?? obligation.receiptUrl ?? '', 99000),
      updatedAt: serverTimestamp(),
    });

    // Auto-schedule next cycle if recurring
    if (obligation.recurrence !== 'once') {
      const monthsJump =
        obligation.recurrence === 'monthly' ? 1 : obligation.recurrence === 'quarterly' ? 3 : 12;
      const nextDueDate = addMonthsCairo(obligation.dueDate, monthsJump);
      batch.set(doc(db, 'ownerObligations', makeSafeId('obl')), {
        ownerId: obligation.ownerId,
        buildingId: obligation.buildingId,
        buildingName: obligation.buildingName,
        title: obligation.title,
        category: obligation.category,
        amount: obligation.amount,
        dueDate: nextDueDate,
        recurrence: obligation.recurrence,
        status: 'unpaid',
        paidDate: '',
        receiptUrl: '',
        reminderDaysBefore: obligation.reminderDaysBefore,
        notes: obligation.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      ownerId: obligation.ownerId,
      action: 'pay_obligation',
      entityType: 'ownerObligations',
      entityId: obligation.id,
      summary: `سداد التزام: ${obligation.title} (${obligation.amount} ج.م)`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ownerObligations/${obligation.id}`);
  }
}

export async function deleteOwnerObligation(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'ownerObligations', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ownerObligations/${id}`);
  }
}

// ---------------------------------------------------------------------------
// 3) Periodic Maintenance & Tenant Portal / Maintenance Requests
// ---------------------------------------------------------------------------
export async function savePeriodicTask(
  ownerId: string,
  input: Omit<PeriodicTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('ptk');
  const payload = {
    ownerId,
    buildingId: clampText(input.buildingId, 128),
    buildingName: clampText(input.buildingName, 120),
    title: clampText(input.title, 160),
    category: input.category,
    intervalMonths: clampInt(input.intervalMonths, 1, 36),
    lastDoneDate: clampText(input.lastDoneDate || '', 30),
    nextDueDate: clampText(input.nextDueDate, 30),
    reminderDaysBefore: clampInt(input.reminderDaysBefore ?? 7, 0, 60),
    estimatedCost: clampMoney(input.estimatedCost),
    notes: clampText(input.notes || '', 500),
  };

  try {
    if (existingId) {
      await updateDoc(doc(db, 'periodicTasks', id), {
        buildingId: payload.buildingId,
        buildingName: payload.buildingName,
        title: payload.title,
        category: payload.category,
        intervalMonths: payload.intervalMonths,
        lastDoneDate: payload.lastDoneDate,
        nextDueDate: payload.nextDueDate,
        reminderDaysBefore: payload.reminderDaysBefore,
        estimatedCost: payload.estimatedCost,
        notes: payload.notes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'periodicTasks', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, `periodicTasks/${id}`);
  }
}

export async function completePeriodicTask(task: PeriodicTask): Promise<void> {
  const todayIso = getCairoDateParts().isoDate;
  const nextDueDate = addMonthsCairo(todayIso, task.intervalMonths || 1);
  try {
    await updateDoc(doc(db, 'periodicTasks', task.id), {
      lastDoneDate: todayIso,
      nextDueDate,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: task.ownerId,
      action: 'complete_periodic_task',
      entityType: 'periodicTasks',
      entityId: task.id,
      summary: `إنجاز صيانة دورية: ${task.title} — الموعد القادم ${nextDueDate}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `periodicTasks/${task.id}`);
  }
}

export async function deletePeriodicTask(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'periodicTasks', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `periodicTasks/${id}`);
  }
}

export async function ensureTenantPortalAndSync(params: {
  ownerId: string;
  tenant: Tenant;
  invoices: Invoice[];
  maintenanceRequests: MaintenanceRequest[];
  ownerName: string;
}): Promise<string> {
  const { ownerId, tenant, invoices, maintenanceRequests, ownerName } = params;
  const pToken = tenant.portalToken && tenant.portalToken.startsWith('prt_')
    ? tenant.portalToken
    : generatePortalToken(tenant.id);

  const myInvoices = invoices
    .filter((i) => i.tenantId === tenant.id)
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  const currentBalance = clampMoney(
    myInvoices.reduce((s, inv) => s + Math.max(0, inv.amount - inv.paidAmount), 0)
  );
  const openInv = myInvoices.find((i) => i.status !== 'paid') || myInvoices[0];

  const invoicesSummary: PortalInvoiceItem[] = myInvoices.slice(0, 36).map((inv) => ({
    monthKey: inv.monthKey,
    dueDate: inv.dueDate,
    amount: clampMoney(inv.amount),
    paidAmount: clampMoney(inv.paidAmount),
    status: inv.status,
    paymentToken: inv.paymentToken || '',
    lastPaymentDate: inv.payments?.[inv.payments.length - 1]?.date || '',
  }));

  const maintenanceSummary: PortalMaintenanceItem[] = maintenanceRequests
    .filter((m) => m.tenantId === tenant.id)
    .slice(0, 25)
    .map((m) => ({
      id: m.id,
      title: m.title,
      description: m.description,
      status: m.status,
      cost: clampMoney(m.cost),
      ownerNote: m.ownerNote,
      photoUrl: m.photoUrl,
      createdDate: extractCairoDateFromTimestamp(m.createdAt, getCairoDateParts().isoDate),
    }));

  try {
    const portalRef = doc(db, 'tenantPortals', pToken);
    const portalSnap = await getDoc(portalRef);
    const batch = writeBatch(db);

    if (!tenant.portalToken || tenant.portalToken !== pToken) {
      batch.update(doc(db, 'tenants', tenant.id), {
        portalToken: pToken,
        updatedAt: serverTimestamp(),
      });
    }

    if (!portalSnap.exists()) {
      batch.set(portalRef, {
        portalToken: pToken,
        ownerId,
        tenantId: tenant.id,
        buildingId: tenant.buildingId,
        unitId: tenant.unitId,
        tenantName: clampText(tenant.fullName, 120),
        unitLabel: clampText(tenant.unitLabel, 160),
        ownerName: clampText(ownerName, 120),
        paymentRefCode: clampText(tenant.paymentRefCode, 40),
        monthlyRent: clampMoney(tenant.monthlyRent),
        currentBalance,
        latestPayToken: openInv?.paymentToken || '',
        invoicesSummary,
        maintenanceSummary,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(portalRef, {
        tenantName: clampText(tenant.fullName, 120),
        unitLabel: clampText(tenant.unitLabel, 160),
        ownerName: clampText(ownerName, 120),
        monthlyRent: clampMoney(tenant.monthlyRent),
        currentBalance,
        latestPayToken: openInv?.paymentToken || '',
        invoicesSummary,
        maintenanceSummary,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return pToken;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenantPortals/${pToken}`);
  }
}

export async function submitPortalMaintenanceRequest(params: {
  portalToken: string;
  ownerId: string;
  buildingId: string;
  tenantId: string;
  tenantName: string;
  unitId: string;
  unitLabel: string;
  title: string;
  description: string;
  photoUrl: string;
  existingMaintenanceSummary: PortalMaintenanceItem[];
}): Promise<PortalMaintenanceItem> {
  const id = makeSafeId('mnt');
  const todayIso = getCairoDateParts().isoDate;
  const newItem: PortalMaintenanceItem = {
    id,
    title: clampText(params.title, 160),
    description: clampText(params.description, 1000),
    status: 'new',
    cost: 0,
    ownerNote: '',
    photoUrl: clampText(params.photoUrl, 99000),
    createdDate: todayIso,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'maintenanceRequests', id), {
      ownerId: params.ownerId,
      buildingId: params.buildingId,
      tenantId: params.tenantId,
      tenantName: clampText(params.tenantName, 120),
      unitId: params.unitId,
      unitLabel: clampText(params.unitLabel, 160),
      portalToken: params.portalToken,
      title: newItem.title,
      description: newItem.description,
      photoUrl: newItem.photoUrl,
      status: 'new',
      cost: 0,
      ownerNote: '',
      reportedBy: 'tenant',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const nextSummary = [newItem, ...(params.existingMaintenanceSummary || [])].slice(0, 25);
    batch.update(doc(db, 'tenantPortals', params.portalToken), {
      maintenanceSummary: nextSummary,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return newItem;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `maintenanceRequests/${id}`);
  }
}

export async function saveOwnerMaintenanceRequest(params: {
  ownerId: string;
  buildingId: string;
  tenantId: string;
  tenantName: string;
  unitId: string;
  unitLabel: string;
  portalToken?: string;
  title: string;
  description: string;
  photoUrl?: string;
  status: MaintenanceStatus;
  cost: number;
  ownerNote?: string;
}): Promise<string> {
  const id = makeSafeId('mnt');
  try {
    await setDoc(doc(db, 'maintenanceRequests', id), {
      ownerId: params.ownerId,
      buildingId: clampText(params.buildingId, 128),
      tenantId: clampText(params.tenantId, 128),
      tenantName: clampText(params.tenantName, 120),
      unitId: clampText(params.unitId, 128),
      unitLabel: clampText(params.unitLabel, 160),
      portalToken: clampText(params.portalToken || '', 80),
      title: clampText(params.title, 160),
      description: clampText(params.description, 1000),
      photoUrl: clampText(params.photoUrl || '', 99000),
      status: params.status,
      cost: clampMoney(params.cost),
      ownerNote: clampText(params.ownerNote || '', 500),
      reportedBy: 'owner',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: params.ownerId,
      action: 'create_maintenance',
      entityType: 'maintenanceRequests',
      entityId: id,
      summary: `طلب صيانة جديد: ${params.title} (${params.unitLabel})`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `maintenanceRequests/${id}`);
  }
}

export async function updateMaintenanceStatusAndCost(params: {
  req: MaintenanceRequest;
  status: MaintenanceStatus;
  cost: number;
  ownerNote: string;
  allTenantRequests: MaintenanceRequest[];
  tenantPortalToken?: string;
}): Promise<void> {
  const { req, status, cost, ownerNote, allTenantRequests, tenantPortalToken } = params;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'maintenanceRequests', req.id), {
      status,
      cost: clampMoney(cost),
      ownerNote: clampText(ownerNote, 500),
      updatedAt: serverTimestamp(),
    });

    const pToken = tenantPortalToken || req.portalToken;
    if (pToken && pToken.startsWith('prt_')) {
      const updatedSummary: PortalMaintenanceItem[] = allTenantRequests
        .filter((m) => m.tenantId === req.tenantId)
        .slice(0, 25)
        .map((m) =>
          m.id === req.id
            ? {
                id: m.id,
                title: m.title,
                description: m.description,
                status,
                cost: clampMoney(cost),
                ownerNote: clampText(ownerNote, 500),
                photoUrl: m.photoUrl,
                createdDate: extractCairoDateFromTimestamp(m.createdAt, getCairoDateParts().isoDate),
              }
            : {
                id: m.id,
                title: m.title,
                description: m.description,
                status: m.status,
                cost: clampMoney(m.cost),
                ownerNote: m.ownerNote,
                photoUrl: m.photoUrl,
                createdDate: extractCairoDateFromTimestamp(m.createdAt, getCairoDateParts().isoDate),
              }
        );

      batch.update(doc(db, 'tenantPortals', pToken), {
        maintenanceSummary: updatedSummary,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog({
      ownerId: req.ownerId,
      action: 'update_maintenance',
      entityType: 'maintenanceRequests',
      entityId: req.id,
      summary: `تحديث صيانة «${req.title}» إلى (${status}) بتكلفة ${cost} ج.م`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `maintenanceRequests/${req.id}`);
  }
}

// ---------------------------------------------------------------------------
// 7) Daily Backup Helper (Automatic & Manual JSON Snapshot)
// ---------------------------------------------------------------------------
export async function saveDailyBackupForOwner(params: {
  ownerId: string;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  archivedTenants: ArchivedTenant[];
  invoices: Invoice[];
  meterReadings: unknown[];
  obligations: OwnerObligation[];
  maintenanceRequests: MaintenanceRequest[];
}): Promise<string> {
  const { isoDate } = getCairoDateParts();
  const backupId = `bk_${params.ownerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14)}_${isoDate}`;
  const summaryCounts = {
    buildings: params.buildings.length,
    units: params.units.length,
    tenants: params.tenants.length,
    invoices: params.invoices.length,
    meterReadings: params.meterReadings.length,
    obligations: params.obligations.length,
    maintenance: params.maintenanceRequests.length,
  };

  const payload = {
    ownerId: params.ownerId,
    backupDate: isoDate,
    exportedAt: new Date().toISOString(),
    buildings: params.buildings,
    units: params.units,
    tenants: params.tenants,
    archivedTenants: params.archivedTenants,
    invoices: params.invoices,
    meterReadings: params.meterReadings,
    obligations: params.obligations,
    maintenanceRequests: params.maintenanceRequests,
  };

  const { json: payloadJson } = buildSafeBackupJson(payload, 740000);
  const validation = validateBackupPayloadJson(payloadJson, params.ownerId);
  if (!validation.ok) {
    throw new Error(validation.error || 'فشل التحقق من سلامة النسخة الاحتياطية قبل الحفظ.');
  }

  let currentOp: OperationType = OperationType.GET;
  try {
    const refDoc = doc(db, 'dailyBackups', backupId);
    const existingSnap = await getDoc(refDoc);
    if (existingSnap.exists()) {
      currentOp = OperationType.UPDATE;
      await updateDoc(refDoc, {
        summaryCounts,
        payloadJson,
        updatedAt: serverTimestamp(),
      });
    } else {
      currentOp = OperationType.CREATE;
      await setDoc(refDoc, {
        ownerId: params.ownerId,
        backupDate: isoDate,
        summaryCounts,
        payloadJson,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return backupId;
  } catch (error) {
    handleFirestoreError(error, currentOp, `dailyBackups/${backupId}`);
  }
}

export function buildEmergencyBackupJson(params: {
  ownerId: string;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  archivedTenants: ArchivedTenant[];
  invoices: Invoice[];
  meterReadings: unknown[];
  obligations: OwnerObligation[];
  maintenanceRequests: MaintenanceRequest[];
  marketingListings?: MarketingListing[];
  marketingLeads?: MarketingLead[];
}): { fileName: string; json: string } {
  const { isoDate } = getCairoDateParts();
  const payload = {
    ownerId: params.ownerId,
    backupDate: isoDate,
    exportedAt: new Date().toISOString(),
    meta: { backupVersion: 2, emergencyLocal: true, strippedPhotos: false },
    buildings: params.buildings,
    units: params.units,
    tenants: params.tenants,
    archivedTenants: params.archivedTenants,
    invoices: params.invoices,
    meterReadings: params.meterReadings,
    obligations: params.obligations,
    maintenanceRequests: params.maintenanceRequests,
    marketingListings: params.marketingListings || [],
    marketingLeads: params.marketingLeads || [],
  };
  const json = JSON.stringify(payload, null, 2);
  JSON.parse(json);
  return {
    fileName: `aqarati-emergency-backup-${isoDate}.json`,
    json,
  };
}

export interface RestoreBackupResult {
  restored: number;
  skippedExisting: number;
  errors: string[];
}

export async function restoreBackupForOwner(
  ownerId: string,
  rawJson: string
): Promise<RestoreBackupResult> {
  const check = validateBackupPayloadJson(rawJson, ownerId);
  if (!check.ok || !check.payload) {
    throw new Error(check.error || 'ملف النسخة الاحتياطية غير صالح.');
  }

  const safeIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
  const collectionsInOrder: Array<{ key: string; col: string }> = [
    { key: 'buildings', col: 'buildings' },
    { key: 'units', col: 'units' },
    { key: 'tenants', col: 'tenants' },
    { key: 'invoices', col: 'invoices' },
    { key: 'meterReadings', col: 'meterReadings' },
    { key: 'obligations', col: 'ownerObligations' },
    { key: 'maintenanceRequests', col: 'maintenanceRequests' },
    { key: 'marketingListings', col: 'marketingListings' },
    { key: 'marketingLeads', col: 'marketingLeads' },
  ];

  let restored = 0;
  let skippedExisting = 0;
  const errors: string[] = [];

  for (const { key, col } of collectionsInOrder) {
    const items = check.payload[key];
    if (!Array.isArray(items)) continue;

    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
      const item = { ...(rawItem as Record<string, unknown>) };
      const rawId = typeof item.id === 'string' ? item.id.trim() : '';
      if (!safeIdRe.test(rawId)) {
        errors.push(`${col}: تم تخطي سجل بمعرف غير صالح.`);
        continue;
      }
      delete item.id;
      item.ownerId = ownerId;
      item.createdAt = serverTimestamp();
      item.updatedAt = serverTimestamp();

      try {
        const refDoc = doc(db, col, rawId);
        const snap = await getDoc(refDoc);
        if (snap.exists()) {
          skippedExisting += 1;
          continue;
        }
        await setDoc(refDoc, item);
        restored += 1;
      } catch (err) {
        errors.push(
          `${col}/${rawId}: ${err instanceof Error ? err.message : 'تعذر استعادة السجل'}`
        );
      }
    }
  }

  await writeAuditLog({
    ownerId,
    action: 'restore_backup',
    entityType: 'dailyBackups',
    entityId: check.backupDate || 'manual_json',
    summary: `استعادة نسخة احتياطية: تم استعادة ${restored} سجل، وتخطي ${skippedExisting} سجل موجود مسبقاً`,
  });

  return { restored, skippedExisting, errors };
}

// ---------------------------------------------------------------------------
// 8) Marketing Listings & Client Leads CRUD
// ---------------------------------------------------------------------------
export async function saveMarketingListing(
  ownerId: string,
  input: Omit<MarketingListing, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('mkt');
  const payload = {
    ownerId,
    buildingId: clampText(input.buildingId || '', 128),
    unitId: clampText(input.unitId || '', 128),
    title: clampText(input.title, 160),
    category: input.category,
    purpose: input.purpose,
    status: input.status,
    price: clampMoney(input.price),
    areaSqm: clampInt(input.areaSqm, 0, 1000000),
    governorate: clampText(input.governorate || '', 80),
    district: clampText(input.district || '', 100),
    rooms: clampInt(input.rooms, 0, 100),
    bathrooms: clampInt(input.bathrooms, 0, 50),
    featured: Boolean(input.featured),
    imageUrl: clampText(input.imageUrl || '', 99000),
    description: clampText(input.description || '', 2000),
    contactPhone: clampText(input.contactPhone || '', 30),
    viewsCount: clampInt(input.viewsCount ?? 0, 0, 10000000),
  };

  try {
    if (existingId) {
      await updateDoc(doc(db, 'marketingListings', id), {
        buildingId: payload.buildingId,
        unitId: payload.unitId,
        title: payload.title,
        category: payload.category,
        purpose: payload.purpose,
        status: payload.status,
        price: payload.price,
        areaSqm: payload.areaSqm,
        governorate: payload.governorate,
        district: payload.district,
        rooms: payload.rooms,
        bathrooms: payload.bathrooms,
        featured: payload.featured,
        imageUrl: payload.imageUrl,
        description: payload.description,
        contactPhone: payload.contactPhone,
        viewsCount: payload.viewsCount,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'marketingListings', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      ownerId,
      action: existingId ? 'update_marketing_listing' : 'create_marketing_listing',
      entityType: 'marketingListings',
      entityId: id,
      summary: `${existingId ? 'تحديث' : 'إضافة'} عرض تسويقي: ${payload.title}`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(
      error,
      existingId ? OperationType.UPDATE : OperationType.CREATE,
      `marketingListings/${id}`
    );
  }
}

export async function deleteMarketingListing(listingId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'marketingListings', listingId));
    if (auth.currentUser?.uid) {
      await writeAuditLog({
        ownerId: auth.currentUser.uid,
        action: 'delete_marketing_listing',
        entityType: 'marketingListings',
        entityId: listingId,
        summary: `حذف عرض تسويقي (${listingId})`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketingListings/${listingId}`);
  }
}

export async function saveMarketingLead(
  ownerId: string,
  input: Omit<MarketingLead, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('lead');
  const payload = {
    ownerId,
    listingId: clampText(input.listingId || '', 128),
    listingTitle: clampText(input.listingTitle || '', 160),
    clientName: clampText(input.clientName, 120),
    phone: clampText(input.phone || '', 30),
    interestType: input.interestType,
    budget: clampMoney(input.budget),
    status: input.status,
    source: clampText(input.source || '', 80),
    followUpDate: clampText(input.followUpDate || '', 30),
    notes: clampText(input.notes || '', 1500),
  };

  try {
    if (existingId) {
      await updateDoc(doc(db, 'marketingLeads', id), {
        listingId: payload.listingId,
        listingTitle: payload.listingTitle,
        clientName: payload.clientName,
        phone: payload.phone,
        interestType: payload.interestType,
        budget: payload.budget,
        status: payload.status,
        source: payload.source,
        followUpDate: payload.followUpDate,
        notes: payload.notes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'marketingLeads', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      ownerId,
      action: existingId ? 'update_marketing_lead' : 'create_marketing_lead',
      entityType: 'marketingLeads',
      entityId: id,
      summary: `${existingId ? 'تحديث' : 'إضافة'} عميل محتمل: ${payload.clientName}`,
    });
    return id;
  } catch (error) {
    handleFirestoreError(
      error,
      existingId ? OperationType.UPDATE : OperationType.CREATE,
      `marketingLeads/${id}`
    );
  }
}

export async function deleteMarketingLead(leadId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'marketingLeads', leadId));
    if (auth.currentUser?.uid) {
      await writeAuditLog({
        ownerId: auth.currentUser.uid,
        action: 'delete_marketing_lead',
        entityType: 'marketingLeads',
        entityId: leadId,
        summary: `حذف استفسار عميل (${leadId})`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketingLeads/${leadId}`);
  }
}

// ---------------------------------------------------------------------------
// 9) Phase 2: AI Workforce Catalog, Permissions & Auditable Execution Logs
// ---------------------------------------------------------------------------
export interface AIEmployeeCatalogItem {
  employeeId: AIEmployeeId;
  titleAr: string;
  titleEn: string;
  roleDescAr: string;
  roleDescEn: string;
  defaultPermissions: AIEmployeePermissions;
}

export const AI_EMPLOYEE_CATALOG: AIEmployeeCatalogItem[] = [
  {
    employeeId: 'property_manager',
    titleAr: 'مدير العقارات والوحدات الذكي',
    titleEn: 'AI Property Manager',
    roleDescAr: 'إضافة وتعديل العمارات والوحدات، تحديث حالة الإشغال، ومنع تكرار أرقام الوحدات.',
    roleDescEn: 'Creates/updates buildings and units, tracks occupancy, and prevents duplicate unit entries.',
    defaultPermissions: { read: true, create: true, update: true, communicate: false, export: false, delete: false },
  },
  {
    employeeId: 'customer_manager',
    titleAr: 'مدير العملاء والمستأجرين الذكي',
    titleEn: 'AI Customer Manager',
    roleDescAr: 'تسجيل بيانات المستأجرين والعملاء، تحديث أرقام الهواتف، وفحص التكرار والنواقص.',
    roleDescEn: 'Registers tenants & prospects, updates phone numbers, and verifies duplicate or missing info.',
    defaultPermissions: { read: true, create: true, update: true, communicate: false, export: false, delete: false },
  },
  {
    employeeId: 'contract_manager',
    titleAr: 'مدير العقود والإيجارات الذكي',
    titleEn: 'AI Contract Manager',
    roleDescAr: 'متابعة تواريخ انتهاء العقود، قيم الإيجارات، أيام الاستحقاق، والزيادة السنوية.',
    roleDescEn: 'Monitors lease start/end dates, monthly rent terms, due days, and annual increases.',
    defaultPermissions: { read: true, create: true, update: true, communicate: false, export: false, delete: false },
  },
  {
    employeeId: 'collection_manager',
    titleAr: 'مدير التحصيل والمتأخرات الذكي',
    titleEn: 'AI Collection Manager',
    roleDescAr: 'إدارة فواتير الإيجار، تصعيد المتأخرات (أيام ١–٥)، تسجيل الدفع النقدي والجزئي، وتعليق التذكيرات.',
    roleDescEn: 'Manages rent schedules, day 1–5 escalation, cash/partial collections, and reminder suspension.',
    defaultPermissions: { read: true, create: true, update: true, communicate: true, export: false, delete: false },
  },
  {
    employeeId: 'communication_manager',
    titleAr: 'مدير التواصل والتذكيرات الذكي',
    titleEn: 'AI Communication Manager',
    roleDescAr: 'تجهيز وتوثيق رسائل واتساب وSMS للعملاء ومتابعة سجل المراسلات ومنع التكرار اليومي.',
    roleDescEn: 'Prepares and logs WhatsApp/SMS outreach, tracks delivery logs, and prevents duplicate daily sends.',
    defaultPermissions: { read: true, create: true, update: false, communicate: true, export: false, delete: false },
  },
  {
    employeeId: 'financial_manager',
    titleAr: 'المدير المالي والمصروفات الذكي',
    titleEn: 'AI Financial Manager',
    roleDescAr: 'تسجيل المصروفات والالتزامات المالية، تحليل صافي الدخل، ورصد الانحرافات المالية.',
    roleDescEn: 'Logs expenses and financial obligations, computes net operating balance, and tracks variances.',
    defaultPermissions: { read: true, create: true, update: true, communicate: false, export: true, delete: false },
  },
  {
    employeeId: 'maintenance_manager',
    titleAr: 'مدير الصيانة والعدادات الذكي',
    titleEn: 'AI Maintenance Manager',
    roleDescAr: 'تسجيل طلبات الصيانة وتحديث حالتها وتكلفتها ومتابعة الصيانة الدورية وقفزات العدادات.',
    roleDescEn: 'Logs maintenance tickets, updates repair cost/status, periodic tasks, and meter spike alerts.',
    defaultPermissions: { read: true, create: true, update: true, communicate: false, export: false, delete: false },
  },
  {
    employeeId: 'reports_excel_manager',
    titleAr: 'مدير التقارير وملفات إكسيل الذكي',
    titleEn: 'AI Reports & Excel Manager',
    roleDescAr: 'إنشاء وتصدير ملفات Excel RTL بالمعادلات وCSV وتقارير الطباعة/PDF من البيانات الفعلية.',
    roleDescEn: 'Generates RTL Excel workbooks with formulas, CSV files, and printable PDF reports from live data.',
    defaultPermissions: { read: true, create: false, update: false, communicate: false, export: true, delete: false },
  },
  {
    employeeId: 'operations_manager',
    titleAr: 'مدير العمليات والمتابعة الذكي',
    titleEn: 'AI Operations Manager',
    roleDescAr: 'تنسيق فريق الموظفين الذكي، فحص جودة السجلات، وإصدار التنبيهات الاستباقية للإدارة.',
    roleDescEn: 'Coordinates AI workflow, audits record completeness, and surfaces proactive portfolio risks.',
    defaultPermissions: { read: true, create: true, update: true, communicate: false, export: true, delete: false },
  },
];

export function getAIEmployeeDocId(ownerId: string, employeeId: AIEmployeeId): string {
  const cleanOwner = ownerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'owner';
  return `aie_${cleanOwner}_${employeeId}`.slice(0, 120);
}

export function buildDefaultAIEmployees(ownerId: string): AIEmployeeConfig[] {
  return AI_EMPLOYEE_CATALOG.map((item) => ({
    id: getAIEmployeeDocId(ownerId, item.employeeId),
    ownerId,
    employeeId: item.employeeId,
    titleAr: item.titleAr,
    titleEn: item.titleEn,
    roleDescAr: item.roleDescAr,
    roleDescEn: item.roleDescEn,
    enabled: true,
    permissions: { ...item.defaultPermissions },
    activeTasks: 0,
    completedTasks: 0,
    failedTasks: 0,
    lastRunAt: '',
  }));
}

const aiInitInFlight = new Map<string, Promise<number>>();
const aiInitDoneOwners = new Set<string>();

export function resetAIEmployeeInitCache(ownerId?: string): void {
  if (ownerId) {
    aiInitDoneOwners.delete(ownerId);
    aiInitInFlight.delete(ownerId);
    return;
  }
  aiInitDoneOwners.clear();
  aiInitInFlight.clear();
}

export async function ensureAIEmployeesInitialized(
  ownerId: string,
  forceRefresh = false
): Promise<number> {
  if (!ownerId) return 0;
  if (!forceRefresh && aiInitDoneOwners.has(ownerId)) {
    return 0;
  }
  const existingPromise = aiInitInFlight.get(ownerId);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    let currentOp: OperationType = OperationType.LIST;
    try {
      const existingSnap = await getDocsFromServer(
        query(collection(db, 'aiEmployees'), where('ownerId', '==', ownerId))
      );
      const existingIds = new Set(existingSnap.docs.map((d) => d.id));
      const defaults = buildDefaultAIEmployees(ownerId);
      const missing = defaults.filter((d) => !existingIds.has(d.id));
      if (missing.length === 0) {
        aiInitDoneOwners.add(ownerId);
        return 0;
      }

      currentOp = OperationType.WRITE;
      const batch = writeBatch(db);
      for (const emp of missing) {
        batch.set(doc(db, 'aiEmployees', emp.id), {
          ownerId: emp.ownerId,
          employeeId: emp.employeeId,
          titleAr: emp.titleAr,
          titleEn: emp.titleEn,
          roleDescAr: emp.roleDescAr,
          roleDescEn: emp.roleDescEn,
          enabled: emp.enabled,
          permissions: emp.permissions,
          activeTasks: 0,
          completedTasks: 0,
          failedTasks: 0,
          lastRunAt: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      aiInitDoneOwners.add(ownerId);
      return missing.length;
    } catch (error) {
      if (isTransientFirestoreConnectivityError(error)) {
        reportFirestoreNetworkError(error);
        return 0;
      }
      handleFirestoreError(error, currentOp, 'aiEmployees');
    } finally {
      aiInitInFlight.delete(ownerId);
    }
  })();

  aiInitInFlight.set(ownerId, run);
  return run;
}

export async function saveAIEmployeeConfigUpdate(params: {
  emp: AIEmployeeConfig;
  enabled?: boolean;
  permissions?: AIEmployeePermissions;
}): Promise<void> {
  const { emp, enabled, permissions } = params;
  const path = `aiEmployees/${emp.id}`;
  try {
    await updateDoc(doc(db, 'aiEmployees', emp.id), {
      enabled: enabled ?? emp.enabled,
      permissions: permissions ?? emp.permissions,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: emp.ownerId,
      action: 'update_ai_employee',
      entityType: 'aiEmployees',
      entityId: emp.id,
      summary: `تحديث صلاحيات/تفعيل ${emp.titleAr} (${(enabled ?? emp.enabled) ? 'مفعل' : 'متوقف'})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createAIExecutionLog(params: {
  ownerId: string;
  employeeId: AIEmployeeId;
  commandText: string;
  actionType: string;
  entityType: string;
  entityId: string;
  status: AIExecutionStatus;
  summary: string;
  errorMessage?: string;
  approvalRequired: boolean;
  employeeDoc?: AIEmployeeConfig;
}): Promise<string> {
  const id = makeSafeId('ailog');
  const nowIso = new Date().toISOString().slice(0, 40);
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'aiExecutionLogs', id), {
      ownerId: params.ownerId,
      employeeId: params.employeeId,
      commandText: clampText(params.commandText, 500),
      actionType: clampText(params.actionType, 80),
      entityType: clampText(params.entityType, 80),
      entityId: clampText(params.entityId, 128),
      status: params.status,
      summary: clampText(params.summary, 500),
      errorMessage: clampText(params.errorMessage || '', 500),
      approvalRequired: Boolean(params.approvalRequired),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (params.employeeDoc) {
      const e = params.employeeDoc;
      const nextActive =
        params.status === 'pending_approval' ? (e.activeTasks || 0) + 1 : e.activeTasks || 0;
      const nextCompleted =
        params.status === 'completed' ? (e.completedTasks || 0) + 1 : e.completedTasks || 0;
      const nextFailed =
        params.status === 'failed' ? (e.failedTasks || 0) + 1 : e.failedTasks || 0;

      batch.update(doc(db, 'aiEmployees', e.id), {
        activeTasks: Math.min(1000000, nextActive),
        completedTasks: Math.min(1000000, nextCompleted),
        failedTasks: Math.min(1000000, nextFailed),
        lastRunAt: nowIso,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `aiExecutionLogs/${id}`);
  }
}

export async function resolveAIExecutionLogStatus(params: {
  log: AIExecutionLog;
  nextStatus: 'completed' | 'failed' | 'cancelled';
  entityId?: string;
  summary?: string;
  errorMessage?: string;
  employeeDoc?: AIEmployeeConfig;
}): Promise<void> {
  const { log, nextStatus, entityId, summary, errorMessage, employeeDoc } = params;
  const path = `aiExecutionLogs/${log.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'aiExecutionLogs', log.id), {
      status: nextStatus,
      entityId: clampText(entityId ?? log.entityId, 128),
      summary: clampText(summary ?? log.summary, 500),
      errorMessage: clampText(errorMessage ?? log.errorMessage, 500),
      updatedAt: serverTimestamp(),
    });

    if (employeeDoc) {
      const nextActive = Math.max(0, (employeeDoc.activeTasks || 0) - 1);
      const nextCompleted =
        nextStatus === 'completed'
          ? (employeeDoc.completedTasks || 0) + 1
          : employeeDoc.completedTasks || 0;
      const nextFailed =
        nextStatus === 'failed' ? (employeeDoc.failedTasks || 0) + 1 : employeeDoc.failedTasks || 0;
      batch.update(doc(db, 'aiEmployees', employeeDoc.id), {
        activeTasks: nextActive,
        completedTasks: Math.min(1000000, nextCompleted),
        failedTasks: Math.min(1000000, nextFailed),
        lastRunAt: new Date().toISOString().slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUnitStatusByOwner(params: {
  ownerId: string;
  unit: Unit;
  nextStatus: Unit['status'];
}): Promise<void> {
  const { ownerId, unit, nextStatus } = params;
  const todayIso = getCairoDateParts().isoDate;
  try {
    await updateDoc(doc(db, 'units', unit.id), {
      status: nextStatus,
      vacantSince: nextStatus === 'vacant' ? todayIso : '',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId,
      action: 'ai_update_unit_status',
      entityType: 'units',
      entityId: unit.id,
      summary: `تحديث حالة الوحدة (${unit.buildingName} · ${unit.unitNumber}) إلى ${nextStatus === 'vacant' ? 'شاغرة' : 'مؤجرة'}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `units/${unit.id}`);
  }
}

export async function updateTenantPhoneByOwner(params: {
  ownerId: string;
  tenant: Tenant;
  newPhone: string;
}): Promise<void> {
  const cleanPhone = clampText(params.newPhone, 30);
  try {
    await updateDoc(doc(db, 'tenants', params.tenant.id), {
      phone: cleanPhone,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: params.ownerId,
      action: 'ai_update_tenant_phone',
      entityType: 'tenants',
      entityId: params.tenant.id,
      summary: `تحديث هاتف المستأجر ${params.tenant.fullName} إلى ${cleanPhone}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `tenants/${params.tenant.id}`);
  }
}

export async function suspendInvoiceRemindersByOwner(params: {
  invoice: Invoice;
  reason: string;
  actorName: string;
}): Promise<void> {
  const { invoice, reason, actorName } = params;
  const cleanReason = clampText(reason || 'إيقاف يدوي من المالك', 300);
  const cleanActor = clampText(actorName || 'المالك', 120);
  const remaining = clampMoney(Math.max(0, invoice.amount - invoice.paidAmount));
  const nowIso = new Date().toISOString().slice(0, 40);

  try {
    await updateDoc(doc(db, 'invoices', invoice.id), {
      remindersStopped: true,
      suspensionReason: cleanReason,
      suspendedBy: cleanActor,
      suspendedAt: nowIso,
      suspendedRemainingBalance: remaining,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: invoice.ownerId,
      action: 'suspend_invoice_reminders',
      entityType: 'invoices',
      entityId: invoice.id,
      summary: `إيقاف تذكيرات فاتورة ${invoice.tenantName} (${invoice.monthKey}) — المتبقي ${remaining} — السبب: ${cleanReason}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

export async function resumeInvoiceRemindersByOwner(params: {
  invoice: Invoice;
  actorName: string;
}): Promise<void> {
  const { invoice, actorName } = params;
  try {
    await updateDoc(doc(db, 'invoices', invoice.id), {
      remindersStopped: false,
      suspensionReason: '',
      suspendedBy: '',
      suspendedAt: '',
      suspendedRemainingBalance: 0,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      ownerId: invoice.ownerId,
      action: 'resume_invoice_reminders',
      entityType: 'invoices',
      entityId: invoice.id,
      summary: `إعادة تفعيل تذكيرات فاتورة ${invoice.tenantName} (${invoice.monthKey}) بواسطة ${actorName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

export async function recordEscalationReminderDispatch(params: {
  ownerId: string;
  invoice: Invoice;
  tenant: Tenant;
  stage: number;
  channel: MessageChannel;
  body: string;
}): Promise<{ dispatched: boolean; reason?: string; handoffUrl: string }> {
  const { ownerId, invoice, tenant, stage, channel, body } = params;
  const todayIso = getCairoDateParts().isoDate;

  if (invoice.status === 'paid' || invoice.isPrepaid) {
    return { dispatched: false, reason: 'الفاتورة مسددة بالكامل ولا تحتاج تذكير.', handoffUrl: '' };
  }
  if (invoice.remindersStopped) {
    return {
      dispatched: false,
      reason: `التذكيرات موقوفة لهذه الفاتورة (${invoice.suspensionReason || 'إيقاف يدوي'}).`,
      handoffUrl: '',
    };
  }
  if (invoice.lastReminderDate === todayIso) {
    return {
      dispatched: false,
      reason: 'تم تسجيل تذكير لهذا المستأجر اليوم بالفعل (منع الإزعاج والتكرار).',
      handoffUrl: '',
    };
  }

  const safeStage = clampInt(stage, 1, 5);
  const cleanPhone = String(tenant.phone || '').replace(/[^\d+]/g, '');
  const digits = cleanPhone.replace(/[^\d]/g, '');
  const waPhone =
    digits.startsWith('01') && digits.length === 11
      ? `2${digits}`
      : digits.startsWith('1') && digits.length === 10
        ? `20${digits}`
        : digits;

  const handoffUrl =
    channel === 'whatsapp'
      ? waPhone
        ? `https://wa.me/${waPhone}?text=${encodeURIComponent(body)}`
        : ''
      : cleanPhone
        ? `sms:${cleanPhone}?body=${encodeURIComponent(body)}`
        : '';

  const logId = makeSafeId('msg');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'messageLogs', logId), {
      ownerId,
      tenantId: tenant.id,
      tenantName: clampText(tenant.fullName, 120),
      buildingId: tenant.buildingId,
      phone: clampText(tenant.phone, 30),
      channel,
      messageType: 'escalation',
      body: clampText(body, 2000),
      status: handoffUrl ? 'sent' : 'failed',
      providerMessageId: handoffUrl
        ? `${channel === 'whatsapp' ? 'wa_me_handoff' : 'sms_uri_handoff'}_day_${safeStage}`
        : '',
      errorMessage: handoffUrl
        ? ''
        : 'رقم هاتف العميل غير مسجل — يرجى تحديث رقم الهاتف أولاً.',
      createdAt: serverTimestamp(),
    });

    if (handoffUrl) {
      batch.update(doc(db, 'invoices', invoice.id), {
        reminderStage: safeStage,
        lastReminderDate: todayIso,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    if (handoffUrl) {
      await writeAuditLog({
        ownerId,
        action: 'escalation_reminder_logged',
        entityType: 'invoices',
        entityId: invoice.id,
        summary: `تجهيز وتوثيق تذكير اليوم ${safeStage} لـ ${tenant.fullName} عبر ${channel}`,
      });
    }

    return {
      dispatched: Boolean(handoffUrl),
      reason: handoffUrl ? undefined : 'رقم هاتف العميل غير مسجل.',
      handoffUrl,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `invoices/${invoice.id}`);
  }
}

