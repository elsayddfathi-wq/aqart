import {
  AIEmployeeConfig,
  AIEmployeeId,
  AIEmployeePermissions,
  AIExecutionLog,
  ArchivedTenant,
  Building,
  Invoice,
  MaintenanceRequest,
  MarketingLead,
  MarketingListing,
  MessageChannel,
  MessageLog,
  MeterReading,
  OwnerObligation,
  OwnerSettings,
  PaymentMethod,
  PeriodicTask,
  Tenant,
  Unit,
} from '../types';
import { daysDiffCairo, formatCairoMonthYear, formatEGP, getCairoDateParts } from '../utils/cairoTime';
import { AIReportFormat, AIReportTopic, generateAIDocumentReport, GeneratedReportArtifact } from '../utils/aiDocuments';
import {
  AI_EMPLOYEE_CATALOG,
  createAIExecutionLog,
  ensureCurrentMonthInvoices,
  recordEscalationReminderDispatch,
  recordInvoicePayment,
  resumeInvoiceRemindersByOwner,
  saveBuilding,
  saveOwnerMaintenanceRequest,
  saveOwnerObligation,
  saveTenant,
  saveUnit,
  suspendInvoiceRemindersByOwner,
  updateTenantPhoneByOwner,
  updateUnitStatusByOwner,
} from './firestoreService';

export interface ExecutivePortfolioContext {
  ownerId: string;
  ownerName: string;
  currencyCode: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  archivedTenants: ArchivedTenant[];
  invoices: Invoice[];
  meterReadings: MeterReading[];
  maintenanceRequests: MaintenanceRequest[];
  obligations: OwnerObligation[];
  periodicTasks: PeriodicTask[];
  marketingListings: MarketingListing[];
  marketingLeads: MarketingLead[];
  messageLogs: MessageLog[];
  aiEmployees: AIEmployeeConfig[];
  aiExecutionLogs: AIExecutionLog[];
}

export interface AIConversationDraft {
  kind: 'composite_property_onboarding' | 'create_building' | 'create_tenant' | 'record_payment' | 'create_maintenance' | 'create_obligation' | 'suspend_reminders';
  fields: Record<string, string | number | undefined>;
  missingFields: string[];
  employeeId: AIEmployeeId;
}

export interface ExecutivePendingAction {
  id: string;
  employeeId: AIEmployeeId;
  requiredPermission: keyof AIEmployeePermissions;
  actionType:
    | 'composite_property_onboarding'
    | 'create_building'
    | 'create_unit'
    | 'update_unit_status'
    | 'create_tenant'
    | 'update_tenant_phone'
    | 'record_payment'
    | 'create_maintenance'
    | 'create_obligation'
    | 'send_reminder'
    | 'send_all_late_reminders'
    | 'suspend_reminders'
    | 'resume_reminders'
    | 'generate_invoices';
  entityType: string;
  payload: Record<string, unknown>;
  summaryArabic: string;
  summaryEnglish: string;
  commandText: string;
  approvalRequired: boolean;
}

export interface ExecutiveResponse {
  reply: string;
  employeeId: AIEmployeeId;
  extractedFields?: Record<string, string | number>;
  duplicateWarnings?: string[];
  pendingAction?: ExecutivePendingAction | null;
  nextDraft?: AIConversationDraft | null;
  generatedDocument?: GeneratedReportArtifact | null;
  permissionBlockedReason?: string;
}

export interface ProactiveAlertItem {
  id: string;
  category:
    | 'expiring_contract'
    | 'overdue_invoice'
    | 'meter_anomaly'
    | 'vacant_unit'
    | 'missing_info'
    | 'duplicate_data'
    | 'delayed_maintenance'
    | 'high_expense';
  severity: 'danger' | 'warn' | 'info';
  employeeId: AIEmployeeId;
  title: string;
  detail: string;
  suggestedCommand: string;
}

export interface CollectionQueueItem {
  invoice: Invoice;
  tenant: Tenant | null;
  remaining: number;
  daysPastDue: number;
  escalationStage: number; // 1..5
  stageLabel: string;
  alreadySentToday: boolean;
  canSendNow: boolean;
  blockedReason: string;
  draftMessage: string;
  whatsappUrl: string;
  smsUrl: string;
}

// ---------------------------------------------------------------------------
// Text Normalization & Bilingual Entity Extraction
// ---------------------------------------------------------------------------
const ARABIC_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

export function normalizeCommandText(raw: string): string {
  return String(raw || '')
    .replace(/[٠-٩]/g, (d) => ARABIC_DIGITS[d] || d)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getEmployeeTitle(empId: AIEmployeeId, lang: 'ar' | 'en' = 'ar'): string {
  const found = AI_EMPLOYEE_CATALOG.find((c) => c.employeeId === empId);
  if (!found) return empId;
  return lang === 'en' ? found.titleEn : found.titleAr;
}

export function checkEmployeeAuthorization(
  employees: AIEmployeeConfig[],
  employeeId: AIEmployeeId,
  requiredPerm: keyof AIEmployeePermissions
): { allowed: boolean; reason: string; employeeDoc?: AIEmployeeConfig } {
  const docItem = employees.find((e) => e.employeeId === employeeId);
  if (!docItem) {
    // Allow catalog default if owner hasn't initialized AI roster yet
    const cat = AI_EMPLOYEE_CATALOG.find((c) => c.employeeId === employeeId);
    if (!cat) return { allowed: false, reason: 'الموظف الذكي غير معرف.' };
    if (!cat.defaultPermissions[requiredPerm]) {
      return {
        allowed: false,
        reason: `الموظف «${cat.titleAr}» لا يملك صلاحية (${requiredPerm}).`,
      };
    }
    return { allowed: true, reason: '' };
  }
  if (!docItem.enabled) {
    return {
      allowed: false,
      reason: `تم إيقاف «${docItem.titleAr}» من لوحة تحكم فريق الذكاء الاصطناعي. قم بتفعيله أولاً لتنفيذ هذا الأمر.`,
      employeeDoc: docItem,
    };
  }
  if (!docItem.permissions?.[requiredPerm]) {
    return {
      allowed: false,
      reason: `الموظف «${docItem.titleAr}» لا يملك صلاحية (${requiredPerm}). يمكنك تعديل صلاحياته من لوحة التحكم.`,
      employeeDoc: docItem,
    };
  }
  return { allowed: true, reason: '', employeeDoc: docItem };
}

function extractPhoneNumber(raw: string): string {
  const normalized = raw.replace(/[٠-٩]/g, (d) => ARABIC_DIGITS[d] || d);
  const match = normalized.match(/(?:\+?20|0020)?0?1[0125][0-9\s-]{8,10}/) || normalized.match(/\+?[0-9]{9,15}/);
  if (!match) return '';
  const digits = match[0].replace(/[^\d]/g, '');
  if (digits.startsWith('201') && digits.length === 12) return `0${digits.slice(2)}`;
  if (digits.startsWith('1') && digits.length === 10) return `0${digits}`;
  return digits.slice(0, 15);
}

function extractUnitNumber(raw: string, normalized: string): string {
  const m =
    raw.match(/(?:unit\s*(?:number|no\.?|#)?|شقه\s*(?:رقم)?|وحده\s*(?:رقم)?|شقة\s*(?:رقم)?|وحدة\s*(?:رقم)?)\s*[:#-]?\s*([A-Za-z0-9\u0621-\u064A-]{1,12})/i) ||
    normalized.match(/(?:شقه|وحده)\s*(\d+[a-zA-Z]?)/i);
  return m ? m[1].trim() : '';
}

function extractPropertyRef(raw: string): string {
  const m =
    raw.match(/(?:property\s*(?:reference|ref\.?|number|no\.?|#)|building\s*(?:number|no\.?|#)?|عماره\s*(?:رقم)?|عمارة\s*(?:رقم)?|عقار\s*(?:رقم)?|برج)\s*[:#-]?\s*([A-Za-z0-9\u0621-\u064A\s-]{1,35}?)(?=\.|,|،|\n|$|\s+(?:unit|location|phone|his|شقه|وحده|وحدة|شقة|في|بشارع|تليفون|رقم|ايجار|إيجار)(?=\s|$|\.|,|،))/i);
  return m ? m[1].trim() : '';
}

function extractLocation(raw: string): string {
  const m =
    raw.match(/(?:location|address|city|governorate|العنوان|الموقع|بمنطقه|بمنطقة|في\s+محافظه|في\s+محافظة|بمحافظة|في\s+(?:القاهره|القاهرة|الجيزه|الجيزة|المعادي|الاسكندريه|الاسكندرية|الإسكندرية|التجمع|اكتوبر|أكتوبر|الشيخ زايد|مدينه نصر|مدينة نصر|الزمالك|مصر الجديده|مصر الجديدة|المنصوره|المنصورة|طنطا))\s*[:\-]?\s*([A-Za-z0-9\u0621-\u064A\s,-]{2,50}?)(?=\.|,|،|\n|$|\s+(?:unit|phone|property|rent|ايجار|إيجار|تليفون)(?=\s|$|\.|,|،))/i);
  if (m && m[1]) return m[1].trim();
  const known = raw.match(/(?:^|\s)(Cairo|Giza|Alexandria|Maadi|Nasr City|New Cairo|Zamalek|October|Sheikh Zayed|القاهرة|القاهره|الجيزة|المعادي|مدينة نصر|التجمع الخامس|التجمع|الشيخ زايد|6 أكتوبر|أكتوبر|الإسكندرية|الاسكندرية|الزمالك|مصر الجديدة)(?=\s|$|\.|,|،)/i);
  return known ? known[1].trim() : '';
}

function extractPersonName(raw: string): string {
  const m =
    raw.match(/(?:^|\s)(?:under|for tenant|tenant name|customer name|client name|باسم|تحت اسم|للمستأجر|للمستاجر|المستأجر|المستاجر|العميل|اسمه|اسمها|لـ)\s+([A-Za-z\u0621-\u064A]+(?:\s+[A-Za-z\u0621-\u064A]+){0,3}?)(?=\.|,|،|\n|$|\s+(?:his|her|phone|number|mobile|property|unit|location|rent|reason|عشان|بسبب|رقمه|تليفون|رقم|هاتف|ايجار|إيجار|شقه|شقة|وحده|وحدة|كاش|انستاباي|فودافون|دفع)(?=\s|$|\.|,|،))/i);
  if (!m || !m[1]) return '';
  return m[1].replace(/^(أ\/|ا\/|استاذ|الأستاذ|Mr\.?|Mrs\.?)\s+/i, '').trim();
}

function extractMoneyAmount(raw: string, normalized: string): number {
  const clean = normalized.replace(/,/g, '');
  const rentMatch =
    clean.match(/(?:ايجار|بقيمه|بمبلغ|مبلغ|بتكلفه|تكلفه|دفع|سدد|سداد|كاش|rent|amount|cost|paid|cash)\s*(?:قدره|شهري|يساوي)?\s*(\d+(?:\.\d+)?)\s*(?:الف|الاف|k)?/i) ||
    clean.match(/(\d+(?:\.\d+)?)\s*(?:جنيه|ج\.م|جم|egp|usd|sar|الف|الاف|k)(?=\s|$|\.|,|،)/i);
  if (!rentMatch) return 0;
  let num = Number(rentMatch[1]);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (/الف|الاف|\bk\b/i.test(rentMatch[0])) {
    num *= 1000;
  }
  return Math.round(num * 100) / 100;
}

function detectPaymentMethod(normalized: string): PaymentMethod {
  if (/انستاباي|instapay/.test(normalized)) return 'instapay';
  if (/فودافون|vodafone/.test(normalized)) return 'vodafone_cash';
  if (/اتصالات|etisalat/.test(normalized)) return 'etisalat_cash';
  if (/اورانج|orange/.test(normalized)) return 'orange_cash';
  if (/وي باي|we pay|wepay/.test(normalized)) return 'we_pay';
  if (/تحويل|بنك|bank/.test(normalized)) return 'bank_transfer';
  return 'cash';
}

function findMatchingTenant(raw: string, normalized: string, tenants: Tenant[]): Tenant | null {
  const extractedPhone = extractPhoneNumber(raw);
  if (extractedPhone) {
    const byPhone = tenants.find((t) => t.phone.replace(/[^\d]/g, '').includes(extractedPhone.slice(-9)));
    if (byPhone) return byPhone;
  }

  const active = tenants.filter((t) => t.status === 'active');
  const sorted = [...active].sort((a, b) => b.fullName.length - a.fullName.length);
  for (const t of sorted) {
    const normFull = normalizeCommandText(t.fullName).toLowerCase();
    if (normFull && normalized.toLowerCase().includes(normFull)) return t;
    const parts = normFull.split(' ').filter((p) => p.length >= 3);
    if (parts.length > 0 && normalized.toLowerCase().includes(parts[0])) {
      return t;
    }
  }
  const unitNum = extractUnitNumber(raw, normalized);
  if (unitNum) {
    const byUnit = active.find((t) => normalizeCommandText(t.unitLabel).includes(unitNum));
    if (byUnit) return byUnit;
  }
  return null;
}

function findMatchingBuilding(raw: string, normalized: string, buildings: Building[]): Building | null {
  const normLow = normalized.toLowerCase();
  const sorted = [...buildings].sort((a, b) => b.name.length - a.name.length);
  for (const b of sorted) {
    const bn = normalizeCommandText(b.name).toLowerCase();
    if (bn && normLow.includes(bn)) return b;
  }
  const propRef = extractPropertyRef(raw);
  if (propRef) {
    const prNorm = normalizeCommandText(propRef).toLowerCase();
    const hit = buildings.find((b) => normalizeCommandText(b.name).toLowerCase().includes(prNorm));
    if (hit) return hit;
  }
  return null;
}

function findMatchingUnit(raw: string, normalized: string, units: Unit[], building?: Building | null): Unit | null {
  const num = extractUnitNumber(raw, normalized);
  if (!num) return null;
  const scoped = building ? units.filter((u) => u.buildingId === building.id) : units;
  return (
    scoped.find((u) => normalizeCommandText(u.unitNumber).toLowerCase() === normalizeCommandText(num).toLowerCase()) ||
    null
  );
}

// ---------------------------------------------------------------------------
// Proactive Real-Data Intelligence Engine
// ---------------------------------------------------------------------------
export function computeProactiveIntelligence(ctx: ExecutivePortfolioContext): ProactiveAlertItem[] {
  const { isoDate } = getCairoDateParts();
  const alerts: ProactiveAlertItem[] = [];
  const activeTenants = ctx.tenants.filter((t) => t.status === 'active');

  // 1) Overdue invoices
  const overdueInvs = ctx.invoices.filter(
    (inv) => inv.status !== 'paid' && !inv.isPrepaid && inv.dueDate < isoDate
  );
  if (overdueInvs.length > 0) {
    const totalOverdue = overdueInvs.reduce((s, i) => s + Math.max(0, i.amount - i.paidAmount), 0);
    alerts.push({
      id: 'pro_overdue_all',
      category: 'overdue_invoice',
      severity: 'danger',
      employeeId: 'collection_manager',
      title: `${overdueInvs.length} فاتورة إيجار متأخرة عن الاستحقاق`,
      detail: `إجمالي المبالغ المتبقية المتأخرة: ${formatEGP(totalOverdue)}`,
      suggestedCommand: 'اعمل شيت إكسيل بالمتأخرين',
    });
  }

  // 2) Expiring contracts (<= 30 days)
  activeTenants.forEach((t) => {
    if (!t.contractEnd) return;
    const diff = daysDiffCairo(isoDate, t.contractEnd);
    if (diff >= 0 && diff <= 30) {
      alerts.push({
        id: `pro_exp_${t.id}`,
        category: 'expiring_contract',
        severity: 'warn',
        employeeId: 'contract_manager',
        title: `عقد قريب الانتهاء: ${t.fullName}`,
        detail: `${t.unitLabel} — ينتهي خلال ${diff} يوم (${t.contractEnd})`,
        suggestedCommand: `ملخص عقد ${t.fullName}`,
      });
    }
  });

  // 3) Meter anomalies
  ctx.meterReadings
    .filter((m) => m.anomalyFlag)
    .slice(0, 5)
    .forEach((m) => {
      alerts.push({
        id: `pro_mtr_${m.id}`,
        category: 'meter_anomaly',
        severity: 'danger',
        employeeId: 'maintenance_manager',
        title: `قفزة استهلاك ${m.meterType === 'water' ? 'مياه' : 'كهرباء'} (+${m.anomalyPercent}%)`,
        detail: `${m.unitLabel} — استهلاك ${m.consumption} في ${m.monthKey}`,
        suggestedCommand: `سجل صيانة فحص تسريب ${m.unitLabel}`,
      });
    });

  // 4) Vacant units
  const vacantUnits = ctx.units.filter((u) => u.status === 'vacant');
  if (vacantUnits.length > 0) {
    alerts.push({
      id: 'pro_vacant',
      category: 'vacant_unit',
      severity: 'info',
      employeeId: 'property_manager',
      title: `${vacantUnits.length} وحدة شاغرة متاحة للتأجير`,
      detail: vacantUnits
        .slice(0, 3)
        .map((u) => `${u.buildingName} (${u.unitNumber})`)
        .join(' · '),
      suggestedCommand: 'ابحث عن الوحدات الشاغرة',
    });
  }

  // 5) Missing customer info (no phone or missing contractEnd)
  const incompleteTenants = activeTenants.filter((t) => !t.phone.trim() || !t.contractEnd.trim());
  if (incompleteTenants.length > 0) {
    alerts.push({
      id: 'pro_missing_info',
      category: 'missing_info',
      severity: 'warn',
      employeeId: 'customer_manager',
      title: `${incompleteTenants.length} مستأجر ببيانات ناقصة`,
      detail: incompleteTenants
        .slice(0, 3)
        .map((t) => `${t.fullName} (${!t.phone.trim() ? 'بدون هاتف' : 'بدون نهاية عقد'})`)
        .join(' · '),
      suggestedCommand: `غير رقم تليفون ${incompleteTenants[0].fullName}`,
    });
  }

  // 6) Potential duplicates (duplicate active phone numbers or duplicate unit numbers in same building)
  const phoneMap = new Map<string, Tenant[]>();
  activeTenants.forEach((t) => {
    const clean = t.phone.replace(/[^\d]/g, '');
    if (clean.length >= 8) {
      phoneMap.set(clean, [...(phoneMap.get(clean) || []), t]);
    }
  });
  phoneMap.forEach((list, phone) => {
    if (list.length > 1) {
      alerts.push({
        id: `pro_dup_ph_${phone}`,
        category: 'duplicate_data',
        severity: 'warn',
        employeeId: 'operations_manager',
        title: `تنبيه تكرار رقم هاتف (${phone})`,
        detail: `مسجل لأكثر من مستأجر: ${list.map((t) => t.fullName).join(' و ')}`,
        suggestedCommand: `دور على ${phone}`,
      });
    }
  });

  // 7) Delayed / open maintenance requests
  const openMaint = ctx.maintenanceRequests.filter((m) => m.status !== 'done');
  if (openMaint.length > 0) {
    alerts.push({
      id: 'pro_maint_open',
      category: 'delayed_maintenance',
      severity: 'warn',
      employeeId: 'maintenance_manager',
      title: `${openMaint.length} طلب صيانة قيد الانتظار/التنفيذ`,
      detail: openMaint
        .slice(0, 3)
        .map((m) => `${m.title} (${m.unitLabel})`)
        .join(' · '),
      suggestedCommand: 'حالة الصيانة المفتوحة',
    });
  }

  // 8) High unpaid obligations
  const unpaidObs = ctx.obligations.filter((o) => o.status === 'unpaid' && o.dueDate <= isoDate);
  if (unpaidObs.length > 0) {
    const sum = unpaidObs.reduce((s, o) => s + o.amount, 0);
    alerts.push({
      id: 'pro_obs_due',
      category: 'high_expense',
      severity: 'danger',
      employeeId: 'financial_manager',
      title: `${unpaidObs.length} التزام مالي مستحق السداد`,
      detail: `إجمالي الالتزامات المستحقة: ${formatEGP(sum)}`,
      suggestedCommand: 'ملخص المصروفات والالتزامات',
    });
  }

  return alerts;
}

// ---------------------------------------------------------------------------
// Automated Day 1–5 Escalation Collection Queue Engine
// ---------------------------------------------------------------------------
export function buildEscalationMessageText(params: {
  tenantName: string;
  unitLabel: string;
  monthKey: string;
  remainingAmount: number;
  stage: number;
  refCode: string;
  paymentToken: string;
}): string {
  const mLabel = formatCairoMonthYear(params.monthKey);
  const amtText = formatEGP(params.remainingAmount);
  const payUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/pay/${params.paymentToken}`
      : `/pay/${params.paymentToken}`;

  if (params.stage <= 1) {
    return `أهلاً أ/ ${params.tenantName}، تذكير لطيف بموعد إيجار ${mLabel} للوحدة (${params.unitLabel}) بمبلغ متبقٍ ${amtText}. كود المرجع: ${params.refCode}. رابط السداد: ${payUrl}`;
  }
  if (params.stage === 2) {
    return `مرحباً أ/ ${params.tenantName}، متابعة ودية بخصوص المتبقي من إيجار ${mLabel} (${params.unitLabel}) وقيمته ${amtText}. يسعدنا استلام التحويل أو إشعار الدفع عبر: ${payUrl}`;
  }
  if (params.stage === 3) {
    return `تنبيه مهم أ/ ${params.tenantName}: تجاوز إيجار ${mLabel} للوحدة (${params.unitLabel}) موعد الاستحقاق. المتبقي للسداد: ${amtText}. نرجو السداد ورفع الإيصال هنا: ${payUrl}`;
  }
  if (params.stage === 4) {
    return `تذكير عاجل أ/ ${params.tenantName}: نرجو سرعة سداد المتبقي من إيجار ${mLabel} للوحدة (${params.unitLabel}) وقيمته ${amtText} تجنباً لتعطيل إجراءات العقد. رابط السداد: ${payUrl}`;
  }
  return `إشعار أخير أ/ ${params.tenantName}: تأخر سداد مبلغ ${amtText} عن إيجار ${mLabel} (${params.unitLabel}) لمدة 5 أيام. يرجى السداد اليوم أو التواصل فوراً مع الإدارة: ${payUrl}`;
}

export function computeCollectionEscalationQueue(ctx: ExecutivePortfolioContext): CollectionQueueItem[] {
  const { isoDate, day } = getCairoDateParts();
  const stageLabels: Record<number, string> = {
    1: 'اليوم ١ — تذكير ودي',
    2: 'اليوم ٢ — متابعة لطيفة',
    3: 'اليوم ٣ — تنبيه استحقاق',
    4: 'اليوم ٤ — إنذار مبكر',
    5: 'اليوم ٥ — إشعار أخير قبل تدخل المالك',
  };

  return ctx.invoices
    .filter((inv) => inv.status !== 'paid' && !inv.isPrepaid)
    .map((inv) => {
      const tenant = ctx.tenants.find((t) => t.id === inv.tenantId) || null;
      const remaining = Math.max(0, inv.amount - inv.paidAmount);
      const diff = Math.max(0, daysDiffCairo(inv.dueDate, isoDate));
      const dayOfCycle = diff > 0 ? diff : day >= 1 && day <= 5 ? day : 1;
      const nextStage = Math.min(5, Math.max(1, inv.reminderStage ? inv.reminderStage + 1 : dayOfCycle));
      const alreadySentToday = inv.lastReminderDate === isoDate;

      let blockedReason = '';
      if (inv.remindersStopped) {
        blockedReason = `التذكيرات موقوفة: ${inv.suspensionReason || 'إيقاف يدوي من المالك'}`;
      } else if (alreadySentToday) {
        blockedReason = 'تم إرسال تذكير اليوم بالفعل';
      } else if (!tenant?.phone?.trim()) {
        blockedReason = 'رقم هاتف المستأجر غير مسجل';
      } else if (remaining <= 0) {
        blockedReason = 'لا يوجد رصيد متبقٍ';
      }

      const draftMessage = buildEscalationMessageText({
        tenantName: inv.tenantName,
        unitLabel: inv.unitLabel,
        monthKey: inv.monthKey,
        remainingAmount: remaining,
        stage: nextStage,
        refCode: tenant?.paymentRefCode || 'AQR',
        paymentToken: inv.paymentToken,
      });

      const cleanPhone = String(tenant?.phone || '').replace(/[^\d+]/g, '');
      const digits = cleanPhone.replace(/[^\d]/g, '');
      const waPhone =
        digits.startsWith('01') && digits.length === 11
          ? `2${digits}`
          : digits.startsWith('1') && digits.length === 10
            ? `20${digits}`
            : digits;

      return {
        invoice: inv,
        tenant,
        remaining,
        daysPastDue: diff,
        escalationStage: nextStage,
        stageLabel: stageLabels[nextStage] || stageLabels[5],
        alreadySentToday,
        canSendNow: !blockedReason,
        blockedReason,
        draftMessage,
        whatsappUrl: waPhone ? `https://wa.me/${waPhone}?text=${encodeURIComponent(draftMessage)}` : '',
        smsUrl: cleanPhone ? `sms:${cleanPhone}?body=${encodeURIComponent(draftMessage)}` : '',
      };
    })
    .sort((a, b) => b.daysPastDue - a.daysPastDue || b.remaining - a.remaining);
}

// ---------------------------------------------------------------------------
// AI Executive Manager Command Processor (Bilingual + Multi-turn Context)
// ---------------------------------------------------------------------------
export async function processExecutiveCommand(params: {
  rawMessage: string;
  ctx: ExecutivePortfolioContext;
  activeDraft?: AIConversationDraft | null;
}): Promise<ExecutiveResponse> {
  const raw = params.rawMessage.trim();
  const norm = normalizeCommandText(raw);
  const low = norm.toLowerCase();
  const { ctx, activeDraft } = params;
  const { isoDate, monthKey } = getCairoDateParts();

  // Handle conversational cancellation of an active draft
  if (activeDraft && /^(الغاء|إلغاء|cancel|stop|لا|خلاص)$/i.test(low)) {
    return {
      reply: 'تم إلغاء الطلب الحالي والاحتفاظ بالبيانات كما هي. يمكنك إعطائي أي أمر آخر.',
      employeeId: 'operations_manager',
      nextDraft: null,
    };
  }

  // Handle conversational correction / slot-filling continuation on activeDraft
  if (activeDraft) {
    const updatedFields = { ...activeDraft.fields };
    const newPhone = extractPhoneNumber(raw);
    const newRent = extractMoneyAmount(raw, norm);
    const newLoc = extractLocation(raw);
    const newUnit = extractUnitNumber(raw, norm);
    const newName = extractPersonName(raw);

    if (newPhone) updatedFields.phone = newPhone;
    if (newRent > 0) updatedFields.monthlyRent = newRent;
    if (newLoc) updatedFields.location = newLoc;
    if (newUnit) updatedFields.unitNumber = newUnit;
    if (newName) updatedFields.customerName = newName;
    if (/بدون ايجار|عميل محتمل|lead only|no rent/.test(low)) {
      updatedFields.skipRent = 1;
    }

    if (activeDraft.kind === 'composite_property_onboarding') {
      const rentVal = Number(updatedFields.monthlyRent || 0);
      if (rentVal > 0 || updatedFields.skipRent) {
        return buildCompositeOnboardingResponse(raw, updatedFields, ctx);
      }
      return {
        reply: `تم تحديث البيانات: العميل ${updatedFields.customerName || '—'} · الهاتف ${updatedFields.phone || '—'} · العقار ${updatedFields.propertyRef || '—'} · وحدة ${updatedFields.unitNumber || '—'}.\nكم قيمة الإيجار الشهري؟ (أو اكتب «بدون إيجار» لتسجيل العقار والوحدة والعميل فقط)`,
        employeeId: 'property_manager',
        nextDraft: { ...activeDraft, fields: updatedFields },
      };
    }

    if (activeDraft.kind === 'create_tenant') {
      const phone = String(updatedFields.phone || '');
      const unitNumber = String(updatedFields.unitNumber || '');
      const rent = Number(updatedFields.monthlyRent || 0);
      if (phone && unitNumber && rent > 0) {
        return buildCreateTenantResponse(raw, updatedFields, ctx);
      }
      const missing: string[] = [];
      if (!phone) missing.push('رقم الهاتف');
      if (!unitNumber) missing.push('رقم الوحدة/الشقة');
      if (rent <= 0) missing.push('قيمة الإيجار الشهري');
      return {
        reply: `تم تحديث مسودة تسجيل المستأجر (${updatedFields.customerName || '—'}).\nيرجى تزويدي بـ: ${missing.join('، ')}.`,
        employeeId: 'customer_manager',
        nextDraft: { ...activeDraft, fields: updatedFields, missingFields: missing },
      };
    }
  }

  // -------------------------------------------------------------------------
  // 1) AI Document / Excel / CSV / PDF Generation
  // -------------------------------------------------------------------------
  if (
    /(اكسيل|اكسل|excel|xlsx|csv|pdf|تقرير|شيت|صدر|استخرج|export|report|sheet|spreadsheet)/.test(low) &&
    !/(اعدادات|settings)/.test(low)
  ) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'reports_excel_manager', 'export');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'reports_excel_manager', raw, 'generate_report', authCheck.reason);
      return {
        reply: authCheck.reason,
        employeeId: 'reports_excel_manager',
        permissionBlockedReason: authCheck.reason,
      };
    }

    const format: AIReportFormat = /\bcsv\b/.test(low)
      ? 'csv'
      : /\bpdf\b|طباع|بي دي اف/.test(low)
        ? 'pdf'
        : 'xlsx';
    const topic: AIReportTopic = /(متاخر|مديون|overdue|late|unpaid|ما دفع)/.test(low)
      ? 'overdue'
      : /(عقار|عماره|وحد|شاغر|propert|unit|building)/.test(low)
        ? 'properties'
        : /(مستاجر|عملاء|عقد|عقود|tenant|contract)/.test(low)
          ? 'tenants'
          : /(مالي|ايراد|مصروف|ربح|شهري|سنوي|financial|income|expense)/.test(low)
            ? 'financial'
            : 'all_summary';

    const artifact = await generateAIDocumentReport({
      topic,
      format,
      dataset: {
        ownerName: ctx.ownerName,
        currencyShort: ctx.currencyCode === 'EGP' ? 'ج.م' : ctx.currencyCode,
        buildings: ctx.buildings,
        units: ctx.units,
        tenants: ctx.tenants,
        invoices: ctx.invoices,
        obligations: ctx.obligations,
        maintenanceRequests: ctx.maintenanceRequests,
      },
    });

    try {
      await createAIExecutionLog({
        ownerId: ctx.ownerId,
        employeeId: 'reports_excel_manager',
        commandText: raw,
        actionType: `generate_${format}`,
        entityType: topic,
        entityId: artifact.fileName,
        status: 'completed',
        summary: `توليد ملف ${artifact.fileName} (${artifact.rowCount} سجل)`,
        approvalRequired: false,
        employeeDoc: authCheck.employeeDoc,
      });
    } catch {
      // Non-fatal: artifact generation succeeds even if remote log fails
    }

    return {
      reply: `تم تجهيز الملف عبر «مدير التقارير وملفات إكسيل الذكي» من بيانات حسابك الحقيقية:\n• ${artifact.summaryText}\nاضغط على زر التحميل بالأسفل لحفظ الملف فوراً.`,
      employeeId: 'reports_excel_manager',
      generatedDocument: artifact,
    };
  }

  // -------------------------------------------------------------------------
  // 2) Suspend / Resume Reminders (Manual Owner Control)
  // -------------------------------------------------------------------------
  if (/(وقف|ايقاف|تعليق|suspend|pause|stop|mute)\s+.*?(تذكير|تذكيرات|رسائل|reminder)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'collection_manager', 'update');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'collection_manager', raw, 'suspend_reminders', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'collection_manager', permissionBlockedReason: authCheck.reason };
    }
    const tenant = findMatchingTenant(raw, norm, ctx.tenants);
    const inv = tenant
      ? ctx.invoices.find((i) => i.tenantId === tenant.id && i.status !== 'paid')
      : null;

    if (!tenant || !inv) {
      return {
        reply: 'لم أتمكن من تحديد فاتورة مفتوحة لهذا المستأجر لإيقاف التذكيرات. اذكر اسم المستأجر بوضوح (مثال: «وقف التذكير لـ أحمد محمد عشان مسافر»).',
        employeeId: 'collection_manager',
      };
    }

    const reasonMatch = raw.match(/(?:عشان|بسبب|لأن|لان|reason|because)\s+(.+)$/i);
    const reason = reasonMatch ? reasonMatch[1].trim() : 'إيقاف يدوي بناءً على طلب المالك';
    const rem = Math.max(0, inv.amount - inv.paidAmount);

    return {
      reply: `جهز «مدير التحصيل والمتأخرات الذكي» طلب تعليق التذكيرات:\n• المستأجر: ${tenant.fullName} (${inv.unitLabel})\n• الفاتورة: ${inv.monthKey} · الرصيد المتبقي: ${formatEGP(rem)}\n• السبب المسجل: ${reason}\n• المنفذ: ${ctx.ownerName}\nيرجى تأكيد التنفيذ لحفظ التوثيق في السجل.`,
      employeeId: 'collection_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'collection_manager',
        requiredPermission: 'update',
        actionType: 'suspend_reminders',
        entityType: 'invoices',
        payload: { invoiceId: inv.id, reason },
        summaryArabic: `إيقاف تذكيرات ${tenant.fullName} (${inv.monthKey}) — المتبقي ${formatEGP(rem)} — السبب: ${reason}`,
        summaryEnglish: `Suspend reminders for ${tenant.fullName} (${inv.monthKey})`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  if (/(شغل|تشغيل|استئناف|تفعيل|resume|unpause)\s+.*?(تذكير|تذكيرات|reminder)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'collection_manager', 'update');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'collection_manager', raw, 'resume_reminders', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'collection_manager', permissionBlockedReason: authCheck.reason };
    }
    const tenant = findMatchingTenant(raw, norm, ctx.tenants);
    const inv = tenant ? ctx.invoices.find((i) => i.tenantId === tenant.id && i.remindersStopped) : null;
    if (!tenant || !inv) {
      return {
        reply: 'لا توجد فاتورة موقوفة التذكير لهذا المستأجر حالياً.',
        employeeId: 'collection_manager',
      };
    }
    return {
      reply: `سيتم إعادة تفعيل التذكيرات الآلية لفاتورة ${tenant.fullName} (${inv.monthKey}). أكد التنفيذ بالأسفل.`,
      employeeId: 'collection_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'collection_manager',
        requiredPermission: 'update',
        actionType: 'resume_reminders',
        entityType: 'invoices',
        payload: { invoiceId: inv.id },
        summaryArabic: `إعادة تفعيل تذكيرات ${tenant.fullName} (${inv.monthKey})`,
        summaryEnglish: `Resume reminders for ${tenant.fullName}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 3) Record Cash / Digital Payment (Full or Partial)
  // -------------------------------------------------------------------------
  if (/(دفع|سدد|تحصيل|قبض|كاش|paid|payment|collect|received)/.test(low) && !/(ما دفع|مادفع|مين|مين ما)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'collection_manager', 'update');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'collection_manager', raw, 'record_payment', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'collection_manager', permissionBlockedReason: authCheck.reason };
    }

    const tenant = findMatchingTenant(raw, norm, ctx.tenants);
    const openInv = tenant
      ? ctx.invoices
          .filter((i) => i.tenantId === tenant.id && i.status !== 'paid')
          .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
      : null;

    if (!tenant || !openInv) {
      return {
        reply: 'حدد اسم المستأجر أو رقم الوحدة لتسجيل التحصيل على الفاتورة المفتوحة (مثال: «أحمد محمد دفع 3000 كاش»).',
        employeeId: 'collection_manager',
      };
    }

    const remaining = Math.max(0, openInv.amount - openInv.paidAmount);
    const parsedAmt = extractMoneyAmount(raw, norm);
    const amount = parsedAmt > 0 ? Math.min(remaining, parsedAmt) : remaining;
    const method = detectPaymentMethod(low);
    const isPartial = amount < remaining;

    return {
      reply: `جهز «مدير التحصيل والمتأخرات الذكي» عملية تسجيل تحصيل:\n• المستأجر: ${tenant.fullName} (${openInv.unitLabel})\n• الفاتورة: ${openInv.monthKey} (المتبقي الحالي: ${formatEGP(remaining)})\n• المبلغ المحصل الآن: ${formatEGP(amount)} (${method === 'cash' ? 'نقدي/كاش' : method})\n${isPartial ? `• ملاحظة: دفع جزئي — سيتبقى ${formatEGP(remaining - amount)} وتستمر التذكيرات على المتبقي فقط.` : '• سيصبح الإيجار مسدداً بالكامل وتتوقف التذكيرات تلقائياً مع إصدار الإيصال.'}`,
      employeeId: 'collection_manager',
      extractedFields: { tenant: tenant.fullName, amount, method },
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'collection_manager',
        requiredPermission: 'update',
        actionType: 'record_payment',
        entityType: 'invoices',
        payload: {
          invoiceId: openInv.id,
          tenantId: tenant.id,
          amount,
          method,
        },
        summaryArabic: `تسجيل تحصيل ${formatEGP(amount)} (${method === 'cash' ? 'كاش' : method}) للمستأجر ${tenant.fullName} — شهر ${openInv.monthKey}`,
        summaryEnglish: `Record ${amount} (${method}) for ${tenant.fullName} (${openInv.monthKey})`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 4) Send Reminder / Escalation (Single or All Overdue)
  // -------------------------------------------------------------------------
  if (/(ابعت|ارسل|تذكير|انذار|متابعه|send\s+reminder|remind|whatsapp|sms)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'communication_manager', 'communicate');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'communication_manager', raw, 'send_reminder', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'communication_manager', permissionBlockedReason: authCheck.reason };
    }

    const queue = computeCollectionEscalationQueue(ctx);
    const channel: MessageChannel = /\bsms\b|رساله نصيه|اس ام اس/.test(low) ? 'sms' : 'whatsapp';
    const tenant = findMatchingTenant(raw, norm, ctx.tenants);

    if (tenant) {
      const qItem = queue.find((q) => q.invoice.tenantId === tenant.id);
      if (!qItem) {
        return {
          reply: `المستأجر ${tenant.fullName} ليس لديه فواتير مفتوحة تحتاج إلى تذكير حالياً.`,
          employeeId: 'communication_manager',
        };
      }
      if (!qItem.canSendNow) {
        return {
          reply: `تعذر تجهيز تذكير لـ ${tenant.fullName}: ${qItem.blockedReason}.`,
          employeeId: 'communication_manager',
        };
      }
      return {
        reply: `جهز «مدير التواصل والتذكيرات الذكي» تذكير ${qItem.stageLabel} عبر ${channel === 'whatsapp' ? 'واتساب' : 'SMS'} لـ ${tenant.fullName} (المتبقي ${formatEGP(qItem.remaining)}).\nأكد لتسجيل الإرسال وتجهيز رابط الإرسال المباشر.`,
        employeeId: 'communication_manager',
        pendingAction: {
          id: `act_${Date.now()}`,
          employeeId: 'communication_manager',
          requiredPermission: 'communicate',
          actionType: 'send_reminder',
          entityType: 'messageLogs',
          payload: {
            invoiceId: qItem.invoice.id,
            tenantId: tenant.id,
            stage: qItem.escalationStage,
            channel,
            body: qItem.draftMessage,
          },
          summaryArabic: `تجهيز وتوثيق تذكير ${qItem.stageLabel} لـ ${tenant.fullName} عبر ${channel}`,
          summaryEnglish: `Send Day-${qItem.escalationStage} ${channel} reminder to ${tenant.fullName}`,
          commandText: raw,
          approvalRequired: true,
        },
      };
    }

    const readyList = queue.filter((q) => q.canSendNow);
    if (readyList.length === 0) {
      return {
        reply: 'لا توجد مستحقات متأخرة جاهزة للتذكير الآن (إما مسددة، أو موقوفة يدوياً، أو تم تذكيرها اليوم بالفعل).',
        employeeId: 'communication_manager',
      };
    }

    return {
      reply: `جهز «مدير التواصل والتذكيرات الذكي» حملة تذكير لعدد ${readyList.length} مستأجر مستحق/متأخر عبر ${channel === 'whatsapp' ? 'واتساب' : 'SMS'} (تم استثناء المسدد والموقوف والمُرسل له اليوم).\nيرجى تأكيد الإرسال لتسجيل الرسائل وتوليد روابط الإرسال المباشرة.`,
      employeeId: 'communication_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'communication_manager',
        requiredPermission: 'communicate',
        actionType: 'send_all_late_reminders',
        entityType: 'messageLogs',
        payload: {
          channel,
          items: readyList.map((q) => ({
            invoiceId: q.invoice.id,
            tenantId: q.invoice.tenantId,
            stage: q.escalationStage,
            body: q.draftMessage,
          })),
        },
        summaryArabic: `تجهيز وتوثيق تذكير تصعيدي لعدد ${readyList.length} مستأجر عبر ${channel}`,
        summaryEnglish: `Queue escalation reminders for ${readyList.length} tenants via ${channel}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 5) Composite Natural Onboarding (Prompt Example: Property + Unit + Customer)
  // -------------------------------------------------------------------------
  const hasPropertyWord = /(عماره|عمارة|عقار|برج|property|building)/.test(low);
  const hasUnitWord = /(وحده|وحدة|شقه|شقة|مكتب|محل|unit|apt|apartment)/.test(low);
  const hasPersonWord = /(باسم|تحت اسم|عميل|مستاجر|مستأجر|اسمه|under|tenant|customer|client)/.test(low);
  const extractedPhone = extractPhoneNumber(raw);
  const extractedUnit = extractUnitNumber(raw, norm);
  const extractedPropRef = extractPropertyRef(raw);
  const extractedLocation = extractLocation(raw);
  const extractedName = extractPersonName(raw);
  const extractedRent = extractMoneyAmount(raw, norm);

  const isMaintenanceOrExpense =
    /(صيانه|صيانة|عطل|سباكه|سباكة|نجاره|تكييف|اسانسير|مصعد|تسريب|مصروف|مصاريف|ضريبه|ضريبة|التزام|maintenance|repair|leak|expense|obligation|tax)/.test(low);

  if (
    !isMaintenanceOrExpense &&
    ((hasPropertyWord && (hasUnitWord || hasPersonWord || extractedPhone)) ||
      (/(ضيف|اضف|سجل|انشئ|register|add|create)/.test(low) && extractedName && (extractedUnit || extractedPropRef)))
  ) {
    const authProp = checkEmployeeAuthorization(ctx.aiEmployees, 'property_manager', 'create');
    if (!authProp.allowed) {
      await logFailedExecution(ctx, 'property_manager', raw, 'composite_property_onboarding', authProp.reason);
      return { reply: authProp.reason, employeeId: 'property_manager', permissionBlockedReason: authProp.reason };
    }

    const fields: Record<string, string | number | undefined> = {
      customerName: extractedName,
      phone: extractedPhone,
      propertyRef: extractedPropRef || (extractedLocation ? `عقار ${extractedLocation}` : ''),
      unitNumber: extractedUnit,
      location: extractedLocation,
      monthlyRent: extractedRent || undefined,
    };

    return buildCompositeOnboardingResponse(raw, fields, ctx);
  }

  // -------------------------------------------------------------------------
  // 6) Update Tenant Phone
  // -------------------------------------------------------------------------
  if (/(غير|عدل|تعديل|تحديث|حدث|update|change|edit).*(رقم|هاتف|تليفون|موبايل|phone|mobile)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'customer_manager', 'update');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'customer_manager', raw, 'update_tenant_phone', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'customer_manager', permissionBlockedReason: authCheck.reason };
    }

    const newPhone = extractPhoneNumber(raw);
    const tenant = findMatchingTenant(raw.replace(newPhone, ''), normalizeCommandText(raw.replace(newPhone, '')), ctx.tenants);
    if (!tenant || !newPhone) {
      return {
        reply: 'يرجى ذكر اسم المستأجر ورقم الهاتف الجديد بوضوح (مثال: «غير رقم تليفون أحمد محمد لـ 01099887766»).',
        employeeId: 'customer_manager',
      };
    }

    const dupTenant = ctx.tenants.find(
      (t) => t.id !== tenant.id && t.status === 'active' && t.phone.replace(/[^\d]/g, '').includes(newPhone.slice(-9))
    );

    return {
      reply: `جهز «مدير العملاء والمستأجرين الذكي» تحديث رقم الهاتف:\n• المستأجر: ${tenant.fullName}\n• الرقم القديم: ${tenant.phone || 'غير مسجل'}\n• الرقم الجديد: ${newPhone}${dupTenant ? `\n⚠️ تنبيه تكرار: هذا الرقم مستخدم أيضاً للمستأجر (${dupTenant.fullName}).` : ''}`,
      employeeId: 'customer_manager',
      duplicateWarnings: dupTenant ? [`الرقم مكرر لدى ${dupTenant.fullName}`] : undefined,
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'customer_manager',
        requiredPermission: 'update',
        actionType: 'update_tenant_phone',
        entityType: 'tenants',
        payload: { tenantId: tenant.id, newPhone },
        summaryArabic: `تحديث هاتف ${tenant.fullName} إلى ${newPhone}`,
        summaryEnglish: `Update ${tenant.fullName} phone to ${newPhone}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 7) Update Unit Status (Vacant / Occupied)
  // -------------------------------------------------------------------------
  if (/(غير|حول|اجعل|حدث|تحديث|حاله|حالة|mark|set|update).*(وحده|وحدة|شقه|شقة|unit).*(شاغر|فاضي|فاضيه|مؤجر|مشغول|vacant|occupied)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'property_manager', 'update');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'property_manager', raw, 'update_unit_status', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'property_manager', permissionBlockedReason: authCheck.reason };
    }

    const bldg = findMatchingBuilding(raw, norm, ctx.buildings);
    const unit = findMatchingUnit(raw, norm, ctx.units, bldg);
    if (!unit) {
      return {
        reply: 'لم أجد وحدة مطابقة لرقم الوحدة المذكور. اذكر رقم الوحدة واسم العمارة بوضوح.',
        employeeId: 'property_manager',
      };
    }

    const nextStatus: Unit['status'] = /(شاغر|فاضي|فاضيه|vacant)/.test(low) ? 'vacant' : 'occupied';
    return {
      reply: `جهز «مدير العقارات والوحدات الذكي» تغيير حالة الوحدة (${unit.buildingName} · ${unit.unitNumber}) إلى «${nextStatus === 'vacant' ? 'شاغرة' : 'مؤجرة'}». أكد التنفيذ بالأسفل.`,
      employeeId: 'property_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'property_manager',
        requiredPermission: 'update',
        actionType: 'update_unit_status',
        entityType: 'units',
        payload: { unitId: unit.id, nextStatus },
        summaryArabic: `تحديث حالة ${unit.buildingName} · وحدة ${unit.unitNumber} إلى ${nextStatus === 'vacant' ? 'شاغرة' : 'مؤجرة'}`,
        summaryEnglish: `Set unit ${unit.unitNumber} status to ${nextStatus}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 8) Log Maintenance Request
  // -------------------------------------------------------------------------
  if (/(صيانه|صيانة|عطل|سباكه|سباكة|نجاره|تكييف|اسانسير|مصعد|تسريب|maintenance|repair|leak|ac)/.test(low) && /(سجل|ضيف|اضف|log|add|create|افتح)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'maintenance_manager', 'create');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'maintenance_manager', raw, 'create_maintenance', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'maintenance_manager', permissionBlockedReason: authCheck.reason };
    }

    const bldg = findMatchingBuilding(raw, norm, ctx.buildings) || ctx.buildings[0];
    if (!bldg) {
      return {
        reply: 'يرجى إضافة عمارة واحدة على الأقل قبل تسجيل طلبات الصيانة.',
        employeeId: 'maintenance_manager',
      };
    }
    const unit = findMatchingUnit(raw, norm, ctx.units, bldg);
    const tenant = unit
      ? ctx.tenants.find((t) => t.unitId === unit.id && t.status === 'active') || null
      : findMatchingTenant(raw, norm, ctx.tenants);
    const cost = extractMoneyAmount(raw, norm);
    const title = raw.slice(0, 100);

    return {
      reply: `جهز «مدير الصيانة والعدادات الذكي» بلاغ صيانة جديد:\n• العنوان: ${title}\n• العقار/الوحدة: ${unit ? `${unit.buildingName} · ${unit.unitNumber}` : bldg.name}\n• التكلفة المقدرة: ${formatEGP(cost)}\nيرجى تأكيد الحفظ.`,
      employeeId: 'maintenance_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'maintenance_manager',
        requiredPermission: 'create',
        actionType: 'create_maintenance',
        entityType: 'maintenanceRequests',
        payload: {
          buildingId: bldg.id,
          unitId: unit?.id || '',
          unitLabel: unit ? `${unit.buildingName} · ${unit.unitNumber}` : bldg.name,
          tenantId: tenant?.id || '',
          tenantName: tenant?.fullName || 'عام للعمارة',
          title,
          description: raw,
          cost,
        },
        summaryArabic: `تسجيل طلب صيانة (${title}) بتكلفة ${formatEGP(cost)}`,
        summaryEnglish: `Create maintenance request (${title}) cost ${cost}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 9) Log Expense / Financial Obligation
  // -------------------------------------------------------------------------
  if (/(مصروف|مصاريف|فاتوره|فاتورة|ضريبه|ضريبة|التزام|expense|bill|obligation|tax)/.test(low) && /(سجل|ضيف|اضف|log|add|create)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'financial_manager', 'create');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'financial_manager', raw, 'create_obligation', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'financial_manager', permissionBlockedReason: authCheck.reason };
    }

    const amount = extractMoneyAmount(raw, norm);
    if (amount <= 0) {
      return {
        reply: 'يرجى تحديد قيمة المصروف أو الالتزام المالي (مثال: «سجل مصروف كهرباء عمارة النيل 1200 جنيه»).',
        employeeId: 'financial_manager',
      };
    }

    const bldg = findMatchingBuilding(raw, norm, ctx.buildings);
    const category = /كهرب/.test(low)
      ? 'electricity_bill'
      : /مياه/.test(low)
        ? 'water_bill'
        : /ضريب/.test(low)
          ? 'property_tax'
          : /صيان/.test(low)
            ? 'maintenance'
            : /حارس|بواب|راتب|موظف/.test(low)
              ? 'staff'
              : 'other';

    return {
      reply: `جهز «المدير المالي والمصروفات الذكي» قيد مصروف/التزام جديد:\n• البيان: ${raw.slice(0, 90)}\n• العقار: ${bldg?.name || 'عام'}\n• القيمة: ${formatEGP(amount)}\n• التاريخ: ${isoDate}`,
      employeeId: 'financial_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'financial_manager',
        requiredPermission: 'create',
        actionType: 'create_obligation',
        entityType: 'ownerObligations',
        payload: {
          buildingId: bldg?.id || '',
          buildingName: bldg?.name || 'عام',
          title: raw.slice(0, 120),
          category,
          amount,
          dueDate: isoDate,
        },
        summaryArabic: `تسجيل التزام/مصروف بقيمة ${formatEGP(amount)} (${bldg?.name || 'عام'})`,
        summaryEnglish: `Record expense/obligation of ${amount}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 10) Add Standalone Building / Property or Unit or Tenant
  // -------------------------------------------------------------------------
  if (/(ضيف|اضف|سجل|انشئ|add|create|register)\s+.*?(عماره|عمارة|عقار|برج|property|building)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'property_manager', 'create');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'property_manager', raw, 'create_building', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'property_manager', permissionBlockedReason: authCheck.reason };
    }
    const nameMatch =
      raw.match(/(?:باسم|اسمها|عمارة|عماره|برج|عقار|property|building)\s+([A-Za-z0-9\u0621-\u064A\s-]{2,45}?)(?=\.|,|،|\n|$|\s+(?:في|بالعنوان|address|location|cairo|giza)(?=\s|$|\.|,|،))/i);
    const bName = nameMatch ? nameMatch[1].trim() : extractedPropRef ? `عقار ${extractedPropRef}` : '';
    const loc = extractedLocation;
    if (!bName) {
      return {
        reply: 'ما اسم العمارة أو العقار وموقعه؟ (مثال: «ضيف عمارة برج السلام في المعادي»)',
        employeeId: 'property_manager',
      };
    }
    const dupB = ctx.buildings.find((b) => normalizeCommandText(b.name).toLowerCase() === normalizeCommandText(bName).toLowerCase());
    return {
      reply: `جهز «مدير العقارات والوحدات الذكي» إضافة عقار جديد:\n• الاسم: ${bName}\n• الموقع: ${loc || 'غير محدد'}${dupB ? `\n⚠️ تنبيه تكرار: توجد عمارة مسجلة بنفس الاسم (${dupB.name}).` : ''}`,
      employeeId: 'property_manager',
      duplicateWarnings: dupB ? [`توجد عمارة بنفس الاسم: ${dupB.name}`] : undefined,
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'property_manager',
        requiredPermission: 'create',
        actionType: 'create_building',
        entityType: 'buildings',
        payload: { name: bName, address: loc },
        summaryArabic: `إضافة عمارة جديدة: ${bName}${loc ? ` (${loc})` : ''}`,
        summaryEnglish: `Add property: ${bName}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  if (/(ضيف|اضف|سجل|انشئ|add|create|register)\s+.*?(مستاجر|مستأجر|تعاقد|عقد|tenant)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'customer_manager', 'create');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'customer_manager', raw, 'create_tenant', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'customer_manager', permissionBlockedReason: authCheck.reason };
    }

    const fields: Record<string, string | number | undefined> = {
      customerName: extractedName,
      phone: extractedPhone,
      unitNumber: extractedUnit,
      propertyRef: extractedPropRef,
      monthlyRent: extractedRent || undefined,
    };
    return buildCreateTenantResponse(raw, fields, ctx);
  }

  if (/(اصدار|إصدار|توليد|generate).*(فواتير|الشهر|invoices)/.test(low)) {
    const authCheck = checkEmployeeAuthorization(ctx.aiEmployees, 'collection_manager', 'create');
    if (!authCheck.allowed) {
      await logFailedExecution(ctx, 'collection_manager', raw, 'generate_invoices', authCheck.reason);
      return { reply: authCheck.reason, employeeId: 'collection_manager', permissionBlockedReason: authCheck.reason };
    }
    return {
      reply: `سيقوم «مدير التحصيل والمتأخرات الذكي» بفحص جميع المستأجرين النشطين وإصدار الفواتير الناقصة لشهر ${formatCairoMonthYear(monthKey)} وتطبيق الزيادة السنوية المستحقة.`,
      employeeId: 'collection_manager',
      pendingAction: {
        id: `act_${Date.now()}`,
        employeeId: 'collection_manager',
        requiredPermission: 'create',
        actionType: 'generate_invoices',
        entityType: 'invoices',
        payload: { monthKey },
        summaryArabic: `إصدار فواتير شهر ${formatCairoMonthYear(monthKey)} لجميع المستأجرين النشطين`,
        summaryEnglish: `Generate monthly invoices for ${monthKey}`,
        commandText: raw,
        approvalRequired: true,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 11) Authorized Real-Data Natural Search, Financial Q&A & Proactive Summary
  // -------------------------------------------------------------------------
  return handleAuthorizedSearchAndQuestions(raw, norm, low, ctx);
}

function buildCompositeOnboardingResponse(
  raw: string,
  fields: Record<string, string | number | undefined>,
  ctx: ExecutivePortfolioContext
): ExecutiveResponse {
  const name = String(fields.customerName || '').trim();
  const phone = String(fields.phone || '').trim();
  const propRef = String(fields.propertyRef || '').trim();
  const unitNum = String(fields.unitNumber || '').trim();
  const location = String(fields.location || '').trim();
  const rent = Number(fields.monthlyRent || 0);

  const missing: string[] = [];
  if (!name) missing.push('اسم العميل/المستأجر');
  if (!phone) missing.push('رقم الهاتف');
  if (!propRef) missing.push('اسم أو رقم مرجع العقار');
  if (!unitNum) missing.push('رقم الوحدة');

  const duplicateWarnings: string[] = [];
  if (phone) {
    const dupPhone = ctx.tenants.find(
      (t) => t.phone.replace(/[^\d]/g, '').endsWith(phone.slice(-9)) && phone.length >= 9
    );
    if (dupPhone) {
      duplicateWarnings.push(`رقم الهاتف (${phone}) مسجل مسبقاً للمستأجر: ${dupPhone.fullName}`);
    }
  }

  const matchedBuilding = ctx.buildings.find(
    (b) => normalizeCommandText(b.name).toLowerCase().includes(normalizeCommandText(propRef).toLowerCase()) && propRef.length > 0
  );
  if (matchedBuilding && unitNum) {
    const dupUnit = ctx.units.find(
      (u) =>
        u.buildingId === matchedBuilding.id &&
        normalizeCommandText(u.unitNumber).toLowerCase() === normalizeCommandText(unitNum).toLowerCase()
    );
    if (dupUnit) {
      duplicateWarnings.push(
        `الوحدة (${unitNum}) موجودة بالفعل في «${matchedBuilding.name}» وحالتها (${dupUnit.status === 'occupied' ? 'مؤجرة' : 'شاغرة'})`
      );
    }
  }

  if (missing.length > 0) {
    return {
      reply: `فهم المدير التنفيذي طلبك وفوّض «مدير العقارات والعملاء»:\nتم استخراج:\n• الاسم: ${name || 'ناقص'}\n• الهاتف: ${phone || 'ناقص'}\n• مرجع العقار: ${propRef || 'ناقص'}\n• رقم الوحدة: ${unitNum || 'ناقص'}\n• الموقع: ${location || 'غير محدد'}\n\nيرجى استكمال الحقول الناقصة: ${missing.join('، ')}.`,
      employeeId: 'property_manager',
      extractedFields: cleanStringNumberRecord(fields),
      duplicateWarnings,
      nextDraft: {
        kind: 'composite_property_onboarding',
        fields,
        missingFields: missing,
        employeeId: 'property_manager',
      },
    };
  }

  const bldgLabel = matchedBuilding ? matchedBuilding.name : /^\d+$/.test(propRef) ? `عقار رقم ${propRef}` : propRef;

  const extractedSummary = [
    `• العميل/المستأجر: ${name}`,
    `• الهاتف: ${phone}`,
    `• العقار: ${bldgLabel}${matchedBuilding ? ' (موجود مسبقاً)' : ' (سيتم إنشاؤه)'}`,
    `• الوحدة: ${unitNum}`,
    `• الموقع: ${location || '—'}`,
    `• الإيجار الشهري: ${rent > 0 ? formatEGP(rent) : 'غير محدد (يمكنك كتابة قيمة الإيجار الآن أو التأكيد للتسجيل)'}`,
  ].join('\n');

  const warnBlock =
    duplicateWarnings.length > 0 ? `\n⚠️ تنبيهات تكرار مكتشفة:\n${duplicateWarnings.map((w) => `• ${w}`).join('\n')}` : '';

  return {
    reply: `استخرج المدير التنفيذي البيانات التالية وفوّض «مدير العقارات» و«مدير العملاء»:\n${extractedSummary}${warnBlock}\n\n${rent === 0 ? 'يمكنك الرد بقيمة الإيجار الشهري (مثال: «إيجار 6000») لتضمين العقد، أو الضغط على «تأكيد التنفيذ» لحفظ العقار والوحدة والعميل مباشرة.' : 'اضغط «تأكيد التنفيذ» لإنشاء السجلات في قاعدة البيانات.'}`,
    employeeId: 'property_manager',
    extractedFields: cleanStringNumberRecord(fields),
    duplicateWarnings,
    nextDraft:
      rent === 0 && !fields.skipRent
        ? {
            kind: 'composite_property_onboarding',
            fields,
            missingFields: ['monthlyRent (اختياري)'],
            employeeId: 'property_manager',
          }
        : null,
    pendingAction: {
      id: `act_${Date.now()}`,
      employeeId: 'property_manager',
      requiredPermission: 'create',
      actionType: 'composite_property_onboarding',
      entityType: 'buildings_units_tenants',
      payload: {
        existingBuildingId: matchedBuilding?.id || '',
        buildingName: bldgLabel,
        location,
        unitNumber: unitNum,
        customerName: name,
        phone,
        monthlyRent: rent,
      },
      summaryArabic: `إنشاء/ربط العقار (${bldgLabel}) + الوحدة (${unitNum}) + تسجيل ${name} (${phone})${rent > 0 ? ` بإيجار ${formatEGP(rent)}` : ''}`,
      summaryEnglish: `Onboard ${bldgLabel}, Unit ${unitNum}, ${name} (${phone})`,
      commandText: raw,
      approvalRequired: true,
    },
  };
}

function buildCreateTenantResponse(
  raw: string,
  fields: Record<string, string | number | undefined>,
  ctx: ExecutivePortfolioContext
): ExecutiveResponse {
  const name = String(fields.customerName || '').trim();
  const phone = String(fields.phone || '').trim();
  const unitNum = String(fields.unitNumber || '').trim();
  const propRef = String(fields.propertyRef || '').trim();
  const rent = Number(fields.monthlyRent || 0);

  const missing: string[] = [];
  if (!name) missing.push('اسم المستأجر');
  if (!phone) missing.push('رقم الهاتف');
  if (!unitNum) missing.push('رقم الوحدة');
  if (rent <= 0) missing.push('الإيجار الشهري');

  if (missing.length > 0) {
    return {
      reply: `لتسجيل المستأجر عبر «مدير العملاء الذكي»${name ? ` (${name})` : ''}، يرجى إرسال الحقول التالية: ${missing.join('، ')}.`,
      employeeId: 'customer_manager',
      extractedFields: cleanStringNumberRecord(fields),
      nextDraft: {
        kind: 'create_tenant',
        fields,
        missingFields: missing,
        employeeId: 'customer_manager',
      },
    };
  }

  const matchedBldg = propRef ? findMatchingBuilding(propRef, normalizeCommandText(propRef), ctx.buildings) : null;
  const matchedUnit = findMatchingUnit(raw, normalizeCommandText(raw), ctx.units, matchedBldg);
  const dupPhone = ctx.tenants.find((t) => t.phone.replace(/[^\d]/g, '').endsWith(phone.slice(-9)));

  if (!matchedUnit) {
    const vacant = ctx.units.filter((u) => u.status === 'vacant');
    return {
      reply: `لم أجد وحدة بالرقم «${unitNum}». ${
        vacant.length > 0
          ? `الوحدات الشاغرة المتاحة حالياً: ${vacant.slice(0, 5).map((u) => `${u.buildingName} (${u.unitNumber})`).join('، ')}`
          : 'أضف الوحدة أولاً أو اطلب «ضيف عمارة ... وحدة ... باسم ...».'
      }`,
      employeeId: 'customer_manager',
    };
  }

  return {
    reply: `جهز «مدير العملاء والمستأجرين الذكي» تسجيل مستأجر جديد:\n• الاسم: ${name}\n• الهاتف: ${phone}\n• الوحدة: ${matchedUnit.buildingName} · ${matchedUnit.unitNumber}\n• الإيجار الشهري: ${formatEGP(rent)}${dupPhone ? `\n⚠️ تنبيه: رقم الهاتف مستخدم بالفعل للمستأجر (${dupPhone.fullName}).` : ''}`,
    employeeId: 'customer_manager',
    extractedFields: cleanStringNumberRecord(fields),
    duplicateWarnings: dupPhone ? [`تكرار الهاتف مع ${dupPhone.fullName}`] : undefined,
    pendingAction: {
      id: `act_${Date.now()}`,
      employeeId: 'customer_manager',
      requiredPermission: 'create',
      actionType: 'create_tenant',
      entityType: 'tenants',
      payload: {
        buildingId: matchedUnit.buildingId,
        unitId: matchedUnit.id,
        unitLabel: `${matchedUnit.buildingName} · ${matchedUnit.unitNumber}`,
        fullName: name,
        phone,
        monthlyRent: rent,
      },
      summaryArabic: `تسجيل المستأجر ${name} في ${matchedUnit.buildingName} · ${matchedUnit.unitNumber} بإيجار ${formatEGP(rent)}`,
      summaryEnglish: `Register tenant ${name} on ${matchedUnit.unitNumber} at ${rent}`,
      commandText: raw,
      approvalRequired: true,
    },
  };
}

function handleAuthorizedSearchAndQuestions(
  raw: string,
  norm: string,
  low: string,
  ctx: ExecutivePortfolioContext
): ExecutiveResponse {
  const { monthKey, isoDate } = getCairoDateParts();
  const monthInvoices = ctx.invoices.filter((i) => i.monthKey === monthKey);
  const unpaidInvoices = ctx.invoices.filter((i) => i.status !== 'paid');
  const lateInvoices = unpaidInvoices.filter((i) => i.dueDate < isoDate);

  // Overdue / Collection Q&A
  if (/(مين|متاخر|متأخر|ما دفع|مادفع|overdue|unpaid|late)/.test(low)) {
    if (unpaidInvoices.length === 0) {
      return {
        reply: 'تقرير «مدير التحصيل الذكي»: ممتاز! جميع الفواتير مسددة بالكامل ولا توجد متأخرات.',
        employeeId: 'collection_manager',
      };
    }
    const lines = unpaidInvoices.slice(0, 8).map((inv) => {
      const rem = Math.max(0, inv.amount - inv.paidAmount);
      const stopNote = inv.remindersStopped ? ' [التذكير موقوف]' : '';
      return `• ${inv.tenantName} (${inv.unitLabel}) — المتبقي ${formatEGP(rem)} · شهر ${inv.monthKey}${stopNote}`;
    });
    return {
      reply: `تقرير «مدير التحصيل والمتأخرات الذكي»:\nيوجد ${unpaidInvoices.length} فاتورة مفتوحة (${lateInvoices.length} متأخرة):\n${lines.join('\n')}`,
      employeeId: 'collection_manager',
    };
  }

  // Monthly financial summary
  if (/(ملخص|تحصيل|اجمالي|إجمالي|كام|صافي|مصروف|التزام|summary|revenue|financial)/.test(low)) {
    const expected = monthInvoices.reduce((s, i) => s + i.amount, 0);
    const collected = monthInvoices.reduce((s, i) => s + i.paidAmount, 0);
    const rem = Math.max(0, expected - collected);
    const rate = expected > 0 ? Math.round((collected / expected) * 100) : 0;
    const unpaidObs = ctx.obligations.filter((o) => o.status === 'unpaid').reduce((s, o) => s + o.amount, 0);
    const maintCosts = ctx.maintenanceRequests.reduce((s, m) => s + (m.cost || 0), 0);

    return {
      reply: `تقرير «المدير المالي الذكي» لشهر ${formatCairoMonthYear(monthKey)}:\n• المتوقع تحصيله: ${formatEGP(expected)}\n• المحصل فعلياً: ${formatEGP(collected)} (${rate}%)\n• المتبقي للتحصيل: ${formatEGP(rem)}\n• الالتزامات المفتوحة: ${formatEGP(unpaidObs)}\n• تكلفة الصيانة المسجلة: ${formatEGP(maintCosts)}`,
      employeeId: 'financial_manager',
    };
  }

  // Proactive alerts / anomalies / expiring contracts
  if (/(تنبيه|مخاطر|تحليل|ذكاء|نواقص|مكرر|عقد|عقود|عداد|تسريب|صيانه|صيانة|alert|proactive|risk|contract|meter)/.test(low)) {
    const alerts = computeProactiveIntelligence(ctx);
    if (alerts.length === 0) {
      return {
        reply: 'فحص «مدير العمليات الذكي» جميع السجلات: الوضع مستقر ولا توجد مخاطر أو عقود متأخرة حالياً.',
        employeeId: 'operations_manager',
      };
    }
    return {
      reply: `تحليل «مدير العمليات المتابعة الذكي» (${alerts.length} تنبيه حقيقي):\n${alerts
        .slice(0, 7)
        .map((a) => `• ${a.title} — ${a.detail}`)
        .join('\n')}`,
      employeeId: 'operations_manager',
    };
  }

  // Workforce status check
  if (/(موظف|فريق|صلاحيات|workforce|employees|team)/.test(low)) {
    const activeCount = ctx.aiEmployees.filter((e) => e.enabled).length || AI_EMPLOYEE_CATALOG.length;
    return {
      reply: `فريق «عقاراتي AI» يضم ${AI_EMPLOYEE_CATALOG.length} موظفاً متخصصاً (${activeCount} مفعل الآن). يمكنك تعديل صلاحياتهم ومراقبة سجل مهامهم من تبويب «إدارة الموظفين الذكي».`,
      employeeId: 'operations_manager',
    };
  }

  // Authorized entity search across owner's records
  const qTokens = norm
    .replace(/(دور علي|ابحث عن|هات|اعرض|جيب|search|find|show|who is|details for|معلومات عن)\s*/gi, '')
    .trim()
    .toLowerCase();

  if (qTokens.length >= 2) {
    const hits: string[] = [];

    ctx.buildings.forEach((b) => {
      if (normalizeCommandText(`${b.name} ${b.address}`).toLowerCase().includes(qTokens)) {
        const bUnits = ctx.units.filter((u) => u.buildingId === b.id);
        hits.push(`🏢 عقار: ${b.name} (${b.address || '—'}) — ${bUnits.length} وحدة`);
      }
    });

    ctx.tenants.forEach((t) => {
      if (normalizeCommandText(`${t.fullName} ${t.phone} ${t.unitLabel} ${t.paymentRefCode}`).toLowerCase().includes(qTokens)) {
        hits.push(`👤 مستأجر (${t.status === 'active' ? 'نشط' : 'مؤرشف'}): ${t.fullName} · ${t.phone || '—'} · ${t.unitLabel} · إيجار ${formatEGP(t.monthlyRent)}`);
      }
    });

    ctx.units.forEach((u) => {
      if (
        normalizeCommandText(`${u.buildingName} ${u.unitNumber} ${u.status === 'vacant' ? 'شاغرة فاضية vacant' : 'مؤجرة occupied'}`).toLowerCase().includes(qTokens)
      ) {
        hits.push(`🚪 وحدة: ${u.buildingName} · ${u.unitNumber} (${u.status === 'vacant' ? 'شاغرة' : 'مؤجرة'})`);
      }
    });

    ctx.maintenanceRequests.forEach((m) => {
      if (normalizeCommandText(`${m.title} ${m.description} ${m.unitLabel}`).toLowerCase().includes(qTokens)) {
        hits.push(`🔧 صيانة: ${m.title} (${m.unitLabel}) — ${m.status} · ${formatEGP(m.cost)}`);
      }
    });

    ctx.marketingListings.forEach((ml) => {
      if (normalizeCommandText(`${ml.title} ${ml.governorate} ${ml.district}`).toLowerCase().includes(qTokens)) {
        hits.push(`📢 تسويق: ${ml.title} (${ml.governorate}) — ${formatEGP(ml.price)}`);
      }
    });

    if (hits.length > 0) {
      return {
        reply: `نتائج البحث المصرح به في سجلاتك لـ «${qTokens}» (${hits.length} نتيجة):\n${hits.slice(0, 8).join('\n')}`,
        employeeId: 'operations_manager',
      };
    }
  }

  return {
    reply: `يمكنك توجيهي بالصوت أو النص بالعربية أو المصرية أو الإنجليزية، مثل:\n• «ضيف عمارة برج النيل في المعادي» أو «Register a new property under Ahmed Mohamed...»\n• «أحمد محمد دفع 3000 كاش» أو «غير رقم تليفون أحمد لـ 01099887766»\n• «وقف التذكير لـ أحمد عشان مسافر» أو «ابعت تذكير لكل المتأخرين»\n• «سجل صيانة سباكة شقة 4 تكلفة 500» أو «اعمل شيت إكسيل بالمتأخرين»`,
    employeeId: 'operations_manager',
  };
}

function cleanStringNumberRecord(fields: Record<string, string | number | undefined>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== '') out[k] = v;
  }
  return out;
}

async function logFailedExecution(
  ctx: ExecutivePortfolioContext,
  employeeId: AIEmployeeId,
  commandText: string,
  actionType: string,
  reason: string
): Promise<void> {
  const empDoc = ctx.aiEmployees.find((e) => e.employeeId === employeeId);
  try {
    await createAIExecutionLog({
      ownerId: ctx.ownerId,
      employeeId,
      commandText,
      actionType,
      entityType: 'permission_gate',
      entityId: '',
      status: 'failed',
      summary: `تم رفض التنفيذ لعدم توافر الصلاحية أو إيقاف الموظف`,
      errorMessage: reason,
      approvalRequired: false,
      employeeDoc: empDoc,
    });
  } catch {
    // Non-fatal if remote log fails or user session is offline
  }
}

// ---------------------------------------------------------------------------
// Authenticated & Audited Tool Executor (Executes real Firestore writes)
// ---------------------------------------------------------------------------
export async function executeConfirmedExecutiveAction(params: {
  action: ExecutivePendingAction;
  ctx: ExecutivePortfolioContext;
}): Promise<{
  success: boolean;
  summary: string;
  handoffLinks: Array<{ label: string; url: string }>;
  errorMessage?: string;
}> {
  const { action, ctx } = params;
  const authCheck = checkEmployeeAuthorization(
    ctx.aiEmployees,
    action.employeeId,
    action.requiredPermission
  );

  if (!authCheck.allowed) {
    await logFailedExecution(
      ctx,
      action.employeeId,
      action.commandText,
      action.actionType,
      authCheck.reason
    );
    return {
      success: false,
      summary: authCheck.reason,
      handoffLinks: [],
      errorMessage: authCheck.reason,
    };
  }

  const { isoDate } = getCairoDateParts();
  const handoffLinks: Array<{ label: string; url: string }> = [];
  let entityId = '';
  let resultSummary = action.summaryArabic;

  try {
    if (action.actionType === 'composite_property_onboarding') {
      const p = action.payload;
      let buildingId = String(p.existingBuildingId || '');
      const bName = String(p.buildingName || 'عمارة جديدة');
      const location = String(p.location || '');
      const unitNumber = String(p.unitNumber || '1');
      const customerName = String(p.customerName || '');
      const phone = String(p.phone || '');
      const monthlyRent = Number(p.monthlyRent || 0);

      if (!buildingId) {
        buildingId = await saveBuilding(ctx.ownerId, {
          name: bName,
          address: location,
          notes: 'مضاف عبر مساعد عقاراتي AI',
          imageUrl: '',
          electricityBillAmount: 0,
          electricityBillMonth: '',
          waterBillAmount: 0,
          waterBillMonth: '',
          staff: [],
          expenses: [],
        });
      }

      const existingUnit = ctx.units.find(
        (u) =>
          u.buildingId === buildingId &&
          normalizeCommandText(u.unitNumber).toLowerCase() === normalizeCommandText(unitNumber).toLowerCase()
      );

      const unitId =
        existingUnit?.id ||
        (await saveUnit(ctx.ownerId, {
          buildingId,
          buildingName: bName,
          unitNumber,
          floor: '',
          status: 'occupied',
          vacantSince: '',
          electricityMeterNumber: '',
          electricityMeterType: 'postpaid',
          waterMeterNumber: '',
          waterMeterType: 'postpaid',
        }));

      const tenantId = await saveTenant(
        ctx.ownerId,
        {
          buildingId,
          unitId,
          unitLabel: `${bName} · ${unitNumber}`,
          fullName: customerName,
          phone,
          nationalId: '',
          idPhotoUrl: '',
          contractFileUrl: '',
          contractFileName: '',
          contractStart: isoDate,
          contractEnd: '',
          monthlyRent: monthlyRent > 0 ? monthlyRent : 0,
          rentDueDay: 1,
          securityDepositAmount: 0,
          securityDepositReturned: false,
          annualIncreasePercent: 0,
          annualIncreaseDate: '',
          prepaidUntilMonth: '',
          paymentRefCode: '',
          privateNote: `مسجل عبر الأمر الذكي (${location || bName})`,
          rating: 'committed',
        },
        undefined,
        ctx.settings
      );

      entityId = tenantId;
      resultSummary = `تم تسجيل العقار (${bName}) والوحدة (${unitNumber}) والمستأجر ${customerName} (${phone}) بنجاح.`;
    } else if (action.actionType === 'create_building') {
      entityId = await saveBuilding(ctx.ownerId, {
        name: String(action.payload.name || ''),
        address: String(action.payload.address || ''),
        notes: 'مضاف عبر مساعد عقاراتي AI',
        imageUrl: '',
        electricityBillAmount: 0,
        electricityBillMonth: '',
        waterBillAmount: 0,
        waterBillMonth: '',
        staff: [],
        expenses: [],
      });
      resultSummary = `تمت إضافة العمارة «${action.payload.name}» بنجاح.`;
    } else if (action.actionType === 'create_tenant') {
      const p = action.payload;
      entityId = await saveTenant(
        ctx.ownerId,
        {
          buildingId: String(p.buildingId),
          unitId: String(p.unitId),
          unitLabel: String(p.unitLabel),
          fullName: String(p.fullName),
          phone: String(p.phone || ''),
          nationalId: '',
          idPhotoUrl: '',
          contractFileUrl: '',
          contractFileName: '',
          contractStart: isoDate,
          contractEnd: '',
          monthlyRent: Number(p.monthlyRent || 0),
          rentDueDay: 1,
          securityDepositAmount: 0,
          securityDepositReturned: false,
          annualIncreasePercent: 0,
          annualIncreaseDate: '',
          prepaidUntilMonth: '',
          paymentRefCode: '',
          privateNote: 'مسجل عبر مساعد عقاراتي AI',
          rating: 'committed',
        },
        undefined,
        ctx.settings
      );
      resultSummary = `تم تسكين المستأجر ${p.fullName} في (${p.unitLabel}) وتفعيل فاتورة الشهر ورابط الدفع.`;
    } else if (action.actionType === 'update_tenant_phone') {
      const tenant = ctx.tenants.find((t) => t.id === action.payload.tenantId);
      if (!tenant) throw new Error('لم يعد سجل المستأجر موجوداً.');
      await updateTenantPhoneByOwner({
        ownerId: ctx.ownerId,
        tenant,
        newPhone: String(action.payload.newPhone || ''),
      });
      entityId = tenant.id;
      resultSummary = `تم تحديث هاتف ${tenant.fullName} إلى ${action.payload.newPhone}.`;
    } else if (action.actionType === 'update_unit_status') {
      const unit = ctx.units.find((u) => u.id === action.payload.unitId);
      if (!unit) throw new Error('لم تعد الوحدة موجودة.');
      const nextStatus = action.payload.nextStatus as Unit['status'];
      await updateUnitStatusByOwner({ ownerId: ctx.ownerId, unit, nextStatus });
      entityId = unit.id;
      resultSummary = `تم تحديث حالة ${unit.buildingName} · ${unit.unitNumber} إلى ${nextStatus === 'vacant' ? 'شاغرة' : 'مؤجرة'}.`;
    } else if (action.actionType === 'record_payment') {
      const inv = ctx.invoices.find((i) => i.id === action.payload.invoiceId);
      const ten = ctx.tenants.find((t) => t.id === inv?.tenantId);
      if (!inv) throw new Error('لم تعد الفاتورة موجودة.');
      const amt = Number(action.payload.amount || 0);
      const method = (action.payload.method || 'cash') as PaymentMethod;
      await recordInvoicePayment({
        invoice: inv,
        paymentAmount: amt,
        method,
        reference: 'AI-EXEC-CONFIRMED',
        note: `تحصيل مسجل عبر ${getEmployeeTitle(action.employeeId)}`,
        date: isoDate,
        tenantPhone: ten?.phone,
        settings: ctx.settings,
      });
      entityId = inv.id;
      const newRem = Math.max(0, inv.amount - (inv.paidAmount + amt));
      resultSummary =
        newRem === 0
          ? `تم تحصيل ${formatEGP(amt)} بالكامل لـ ${inv.tenantName} وإيقاف التذكيرات وإصدار الإيصال.`
          : `تم تسجيل دفعة جزئية بقيمة ${formatEGP(amt)} لـ ${inv.tenantName}، والمتبقي ${formatEGP(newRem)} فقط.`;
    } else if (action.actionType === 'create_maintenance') {
      const p = action.payload;
      entityId = await saveOwnerMaintenanceRequest({
        ownerId: ctx.ownerId,
        buildingId: String(p.buildingId),
        tenantId: String(p.tenantId || ''),
        tenantName: String(p.tenantName || ''),
        unitId: String(p.unitId || ''),
        unitLabel: String(p.unitLabel || ''),
        title: String(p.title),
        description: String(p.description || ''),
        status: 'new',
        cost: Number(p.cost || 0),
        ownerNote: 'مسجل عبر مساعد الصيانة الذكي',
      });
      resultSummary = `تم تسجيل طلب الصيانة «${p.title}» بتكلفة ${formatEGP(Number(p.cost || 0))}.`;
    } else if (action.actionType === 'create_obligation') {
      const p = action.payload;
      entityId = await saveOwnerObligation(ctx.ownerId, {
        buildingId: String(p.buildingId || ''),
        buildingName: String(p.buildingName || 'عام'),
        title: String(p.title),
        category: p.category as OwnerObligation['category'],
        amount: Number(p.amount || 0),
        dueDate: String(p.dueDate || isoDate),
        recurrence: 'once',
        status: 'unpaid',
        paidDate: '',
        receiptUrl: '',
        reminderDaysBefore: 3,
        notes: 'مضاف عبر المدير المالي الذكي',
      });
      resultSummary = `تم تسجيل المصروف/الالتزام «${p.title}» بقيمة ${formatEGP(Number(p.amount || 0))}.`;
    } else if (action.actionType === 'suspend_reminders') {
      const inv = ctx.invoices.find((i) => i.id === action.payload.invoiceId);
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      await suspendInvoiceRemindersByOwner({
        invoice: inv,
        reason: String(action.payload.reason || ''),
        actorName: ctx.ownerName,
      });
      entityId = inv.id;
      resultSummary = `تم إيقاف تذكيرات ${inv.tenantName} وتوثيق السبب والرصيد المتبقي والمنفذ في السجل.`;
    } else if (action.actionType === 'resume_reminders') {
      const inv = ctx.invoices.find((i) => i.id === action.payload.invoiceId);
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      await resumeInvoiceRemindersByOwner({ invoice: inv, actorName: ctx.ownerName });
      entityId = inv.id;
      resultSummary = `تمت إعادة تفعيل تذكيرات ${inv.tenantName}.`;
    } else if (action.actionType === 'send_reminder') {
      const inv = ctx.invoices.find((i) => i.id === action.payload.invoiceId);
      const ten = ctx.tenants.find((t) => t.id === action.payload.tenantId);
      if (!inv || !ten) throw new Error('تعذر العثور على الفاتورة أو المستأجر.');
      const res = await recordEscalationReminderDispatch({
        ownerId: ctx.ownerId,
        invoice: inv,
        tenant: ten,
        stage: Number(action.payload.stage || 1),
        channel: (action.payload.channel || 'whatsapp') as MessageChannel,
        body: String(action.payload.body || ''),
      });
      entityId = inv.id;
      if (!res.dispatched) throw new Error(res.reason || 'تعذر تجهيز التذكير.');
      if (res.handoffUrl) {
        handoffLinks.push({
          label: `إرسال مباشر لـ ${ten.fullName}`,
          url: res.handoffUrl,
        });
      }
      resultSummary = `تم توثيق تذكير اليوم ${action.payload.stage} لـ ${ten.fullName} في سجل المراسلات وتجهيز رابط الإرسال المباشر.`;
    } else if (action.actionType === 'send_all_late_reminders') {
      const items = (action.payload.items || []) as Array<{
        invoiceId: string;
        tenantId: string;
        stage: number;
        body: string;
      }>;
      const channel = (action.payload.channel || 'whatsapp') as MessageChannel;
      let count = 0;
      for (const item of items) {
        const inv = ctx.invoices.find((i) => i.id === item.invoiceId);
        const ten = ctx.tenants.find((t) => t.id === item.tenantId);
        if (!inv || !ten) continue;
        const res = await recordEscalationReminderDispatch({
          ownerId: ctx.ownerId,
          invoice: inv,
          tenant: ten,
          stage: item.stage,
          channel,
          body: item.body,
        });
        if (res.dispatched) {
          count++;
          if (res.handoffUrl) {
            handoffLinks.push({ label: `${ten.fullName} (اليوم ${item.stage})`, url: res.handoffUrl });
          }
        }
      }
      entityId = `batch_${count}`;
      resultSummary = `تم تجهيز وتوثيق ${count} رسالة تذكير تصعيدية عبر ${channel}. (ملاحظة: الإرسال التلقائي دون تدخل يتطلب تفعيل بوابة WhatsApp/SMS المدفوعة، والروابط المباشرة جاهزة بالأسفل).`;
    } else if (action.actionType === 'generate_invoices') {
      const activeTenants = ctx.tenants.filter((t) => t.status === 'active');
      const created = await ensureCurrentMonthInvoices(
        ctx.ownerId,
        activeTenants,
        ctx.invoices,
        ctx.settings
      );
      entityId = String(action.payload.monthKey || '');
      resultSummary =
        created > 0
          ? `تم إصدار ${created} فاتورة ورابط دفع جديدة للشهر الحالي.`
          : 'جميع فواتير الشهر الحالي مصدرة بالفعل.';
    }

    await createAIExecutionLog({
      ownerId: ctx.ownerId,
      employeeId: action.employeeId,
      commandText: action.commandText,
      actionType: action.actionType,
      entityType: action.entityType,
      entityId,
      status: 'completed',
      summary: resultSummary,
      approvalRequired: action.approvalRequired,
      employeeDoc: authCheck.employeeDoc,
    });

    return { success: true, summary: resultSummary, handoffLinks };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذر تنفيذ العملية.';
    await logFailedExecution(ctx, action.employeeId, action.commandText, action.actionType, msg);
    return { success: false, summary: msg, handoffLinks: [], errorMessage: msg };
  }
}
