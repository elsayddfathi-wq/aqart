import { MessageChannel, MessageDeliveryStatus, MessageType } from '../types';
import { formatEGP } from '../utils/cairoTime';

export interface ServerDispatchResult {
  channel: MessageChannel;
  status: MessageDeliveryStatus;
  providerMessageId: string;
  errorMessage: string;
  mode?: string;
}

export const BILLING_REQUIRED_NOTE = 'يتفعّل لاحقًا';

export async function dispatchMessageViaServer(params: {
  toPhone: string;
  channels: MessageChannel[];
  messageType: MessageType;
  body: string;
  templateParams?: string[];
}): Promise<ServerDispatchResult[]> {
  return params.channels.map((ch) => ({
    channel: ch,
    status: 'failed',
    providerMessageId: '',
    errorMessage: BILLING_REQUIRED_NOTE,
    mode: 'spark_free',
  }));
}

export async function dispatchBroadcastViaServer(params: {
  recipients: Array<{ tenantId: string; tenantName: string; phone: string }>;
  channels: MessageChannel[];
  body: string;
}): Promise<
  Array<{
    tenantId: string;
    tenantName: string;
    phone: string;
    results: ServerDispatchResult[];
  }>
> {
  return params.recipients.map((r) => ({
    ...r,
    results: params.channels.map((ch) => ({
      channel: ch,
      status: 'failed',
      providerMessageId: '',
      errorMessage: BILLING_REQUIRED_NOTE,
      mode: 'spark_free',
    })),
  }));
}

export async function registerSmsWebhookSecretWithServer(
  _ownerId: string,
  _secret: string
): Promise<void> {
  // يتفعّل لاحقًا
}

export interface PendingServerSmsEvent {
  id: string;
  ownerId: string;
  rawText: string;
  sender: string;
  amount: number;
  referenceCode: string;
  transactionId: string;
  method: string;
  receivedAt: string;
}

export async function fetchPendingServerSmsEvents(
  _ownerId: string
): Promise<PendingServerSmsEvent[]> {
  return [];
}

export async function ackServerSmsEvent(_ownerId: string, _eventId: string): Promise<void> {
  // يتفعّل لاحقًا
}

export interface MessagingStatus {
  whatsappApiActive: boolean;
  smsApiActive: boolean;
  quickWhatsappAvailable: boolean;
}

export async function fetchMessagingStatus(): Promise<MessagingStatus> {
  return {
    whatsappApiActive: false,
    smsApiActive: false,
    quickWhatsappAvailable: true,
  };
}

export interface MeterExtractionResult {
  reading: number;
  meterNumber: string;
  confidence: number;
  notesArabic: string;
}

export async function extractMeterReadingWithAI(_params: {
  imageBase64: string;
  mimeType: string;
  meterType: 'electricity' | 'water';
  previousReading: number;
}): Promise<MeterExtractionResult> {
  return {
    reading: 0,
    meterNumber: '',
    confidence: 0,
    notesArabic: `قراءة العداد بالذكاء الاصطناعي: ${BILLING_REQUIRED_NOTE} — أدخل القراءة الحالية يدوياً وأكدها.`,
  };
}

export interface AssistantPendingAction {
  type: 'record_payment' | 'send_reminders';
  invoiceId?: string;
  tenantId?: string;
  tenantName?: string;
  unitLabel?: string;
  monthKey?: string;
  amount?: number;
  method?: string;
  scope?: 'all_late' | 'single';
  channel?: string;
  invoiceIds?: string[];
  recipients?: Array<{
    invoiceId: string;
    tenantId: string;
    tenantName: string;
    unitLabel: string;
    remaining: number;
  }>;
  summaryArabic: string;
}

interface PortfolioSnapshot {
  monthKey?: string;
  isoDate?: string;
  buildings?: Array<{
    id: string;
    name: string;
    address?: string;
  }>;
  units?: Array<{
    id: string;
    buildingName: string;
    unitNumber: string;
    status: string;
  }>;
  tenants?: Array<{
    id: string;
    fullName: string;
    unitLabel: string;
    monthlyRent: number;
    contractEnd: string;
    status: string;
  }>;
  invoices?: Array<{
    id: string;
    tenantId: string;
    tenantName: string;
    unitLabel: string;
    monthKey: string;
    dueDate: string;
    amount: number;
    paidAmount: number;
    status: string;
  }>;
  meterAnomalies?: Array<{
    unitLabel: string;
    meterType: string;
    monthKey: string;
    consumption: number;
    anomalyPercent: number;
  }>;
  maintenanceRequests?: Array<{
    id: string;
    title: string;
    unitLabel: string;
    status: string;
    cost: number;
  }>;
  obligations?: Array<{
    id: string;
    title: string;
    amount: number;
    dueDate: string;
    status: string;
  }>;
  marketingListings?: Array<{
    id: string;
    title: string;
    status: string;
    price: number;
    governorate: string;
  }>;
  marketingLeads?: Array<{
    id: string;
    clientName: string;
    status: string;
  }>;
}

export async function sendAssistantChat(params: {
  message?: string;
  audioBase64?: string;
  audioMimeType?: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  portfolioContext: Record<string, unknown>;
}): Promise<{ reply: string; pendingAction?: AssistantPendingAction | null }> {
  if (params.audioBase64) {
    return {
      reply: `الأوامر الصوتية بالذكاء الاصطناعي: ${BILLING_REQUIRED_NOTE}. يمكنك كتابة سؤالك نصياً للبحث الفوري في بيانات حسابك.`,
      pendingAction: null,
    };
  }

  const ctx = params.portfolioContext as unknown as PortfolioSnapshot;
  const q = (params.message || '').trim().toLowerCase();
  const monthKey = ctx.monthKey || '';
  const isoDate = ctx.isoDate || '';
  const invoices = ctx.invoices || [];
  const monthInvoices = invoices.filter((i) => i.monthKey === monthKey);
  const unpaidInvoices = invoices.filter((i) => i.status !== 'paid');
  const lateInvoices = unpaidInvoices.filter((i) => i.dueDate <= isoDate);

  if (q.includes('مين') || q.includes('متأخر') || q.includes('ما دفع') || q.includes('مادفع') || q.includes('overdue')) {
    if (unpaidInvoices.length === 0) {
      return {
        reply: 'ممتاز! جميع الفواتير المسجلة مسددة بالكامل ولا يوجد مستأجرون متأخرون حالياً.',
      };
    }
    const lines = unpaidInvoices.slice(0, 8).map((inv) => {
      const rem = Math.max(0, inv.amount - inv.paidAmount);
      return `• ${inv.tenantName} (${inv.unitLabel}) — المتبقي ${formatEGP(rem)} (${inv.monthKey})`;
    });
    return {
      reply: `يوجد ${unpaidInvoices.length} فواتير غير مسددة (${lateInvoices.length} متأخرة عن الاستحقاق):\n${lines.join('\n')}`,
    };
  }

  if (q.includes('ملخص') || q.includes('تحصيل') || q.includes('إجمالي') || q.includes('كام') || q.includes('summary')) {
    const expected = monthInvoices.reduce((s, i) => s + i.amount, 0);
    const collected = monthInvoices.reduce((s, i) => s + i.paidAmount, 0);
    const rem = Math.max(0, expected - collected);
    const rate = expected > 0 ? Math.round((collected / expected) * 100) : 0;
    return {
      reply: `ملخص شهر ${monthKey}:\n• المتوقع تحصيله: ${formatEGP(expected)}\n• المحصل فعلياً: ${formatEGP(collected)} (${rate}%)\n• المتبقي: ${formatEGP(rem)}\n• عدد الفواتير: ${monthInvoices.length}`,
    };
  }

  if (q.includes('عقد') || q.includes('عقود') || q.includes('انته') || q.includes('contract')) {
    const activeTenants = (ctx.tenants || []).filter((t) => t.status === 'active' && t.contractEnd);
    const soon = activeTenants.filter((t) => t.contractEnd >= isoDate).slice(0, 6);
    if (soon.length === 0) {
      return { reply: 'لا توجد عقود نشطة بتواريخ انتهاء قريبة حالياً.' };
    }
    return {
      reply: `تواريخ انتهاء العقود النشطة:\n${soon
        .map((t) => `• ${t.fullName} (${t.unitLabel}): ينتهي في ${t.contractEnd}`)
        .join('\n')}`,
    };
  }

  if (q.includes('عداد') || q.includes('تسريب') || q.includes('مياه') || q.includes('كهرباء')) {
    const anomalies = ctx.meterAnomalies || [];
    if (anomalies.length === 0) {
      return { reply: 'قراءات العدادات طبيعية ولا توجد أي قفزات استهلاك أو تنبيهات تسريب.' };
    }
    return {
      reply: `تم رصد ${anomalies.length} تنبيه في استهلاك العدادات:\n${anomalies
        .slice(0, 5)
        .map(
          (a) =>
            `• ${a.unitLabel} (${a.meterType === 'water' ? 'مياه' : 'كهرباء'}) — زيادة +${a.anomalyPercent}%`
        )
        .join('\n')}`,
    };
  }

  if (q.includes('صيان') || q.includes('عطل')) {
    const openMaint = (ctx.maintenanceRequests || []).filter((m) => m.status !== 'done');
    if (openMaint.length === 0) {
      return { reply: 'لا توجد طلبات صيانة مفتوحة حالياً.' };
    }
    return {
      reply: `طلبات الصيانة المفتوحة (${openMaint.length}):\n${openMaint
        .slice(0, 5)
        .map((m) => `• ${m.title} — ${m.unitLabel} (${m.status === 'new' ? 'جديد' : 'جاري التنفيذ'})`)
        .join('\n')}`,
    };
  }

  if (q.includes('التزام') || q.includes('ضريب') || q.includes('فاتور')) {
    const unpaidObs = (ctx.obligations || []).filter((o) => o.status !== 'paid');
    if (unpaidObs.length === 0) {
      return { reply: 'لا توجد التزامات مالية غير مسددة في التقويم.' };
    }
    return {
      reply: `الالتزامات المالية المستحقة (${unpaidObs.length}):\n${unpaidObs
        .slice(0, 5)
        .map((o) => `• ${o.title}: ${formatEGP(o.amount)} (استحقاق ${o.dueDate})`)
        .join('\n')}`,
    };
  }

  if (q.includes('عمارة') || q.includes('عمارات') || q.includes('عقار') || q.includes('وحد') || q.includes('فاض')) {
    const bCount = (ctx.buildings || []).length;
    const allUnits = ctx.units || [];
    const vacant = allUnits.filter((u) => u.status === 'vacant');
    if (bCount === 0 && allUnits.length === 0) {
      return { reply: 'لم يتم إضافة عمارات أو وحدات في حسابك حتى الآن.' };
    }
    return {
      reply: `حالة العقارات والوحدات:\n• إجمالي العمارات: ${bCount}\n• إجمالي الوحدات: ${allUnits.length}\n• الوحدات الشاغرة المتاحة: ${vacant.length}${
        vacant.length > 0
          ? `\nأمثلة للوحدات الشاغرة:\n${vacant
              .slice(0, 4)
              .map((u) => `• ${u.buildingName} — وحدة ${u.unitNumber}`)
              .join('\n')}`
          : ''
      }`,
    };
  }

  if (q.includes('تسويق') || q.includes('إعلان') || q.includes('اعلان') || q.includes('عميل') || q.includes('معروض')) {
    const listings = ctx.marketingListings || [];
    const leads = ctx.marketingLeads || [];
    const active = listings.filter((l) => l.status === 'available' || l.status === 'under_negotiation');
    return {
      reply: `حالة التسويق العقاري:\n• إجمالي العروض المسجلة: ${listings.length} (متاح/قيد التفاوض: ${active.length})\n• استفسارات العملاء المحتملين: ${leads.length}`,
    };
  }

  return {
    reply: `يمكنك سؤالي عن: «مين ما دفعش؟»، «ملخص التحصيل»، «العقارات والوحدات الفاضية»، «التسويق والإعلانات»، «العقود القريبة من الانتهاء»، «تنبيهات العدادات»، أو «طلبات الصيانة».\n(ملاحظة: المساعد السحابي Gemini AI ${BILLING_REQUIRED_NOTE})`,
    pendingAction: null,
  };
}
