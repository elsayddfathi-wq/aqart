import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Lock,
  MessageSquare,
  PauseCircle,
  Play,
  PlayCircle,
  Power,
  RefreshCw,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  XCircle,
} from 'lucide-react';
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
  PeriodicTask,
  Tenant,
  Unit,
} from '../types';
import { formatArabicFirestoreError } from '../firebase';
import { formatEGP } from '../utils/cairoTime';
import { useI18n } from '../utils/i18n';
import {
  AI_EMPLOYEE_CATALOG,
  buildDefaultAIEmployees,
  ensureAIEmployeesInitialized,
  recordEscalationReminderDispatch,
  resolveAIExecutionLogStatus,
  resumeInvoiceRemindersByOwner,
  saveAIEmployeeConfigUpdate,
  suspendInvoiceRemindersByOwner,
} from '../services/firestoreService';
import {
  computeCollectionEscalationQueue,
  computeProactiveIntelligence,
  ExecutivePortfolioContext,
  getEmployeeTitle,
  ProactiveAlertItem,
} from '../services/aiExecutiveEngine';
import { generateAIDocumentReport } from '../utils/aiDocuments';
import { AIWorkforceLive } from './AIWorkforceLive';

interface AIWorkforceViewProps {
  ownerId: string;
  ownerName: string;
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
  onRunCommandInDrawer: (commandText?: string) => void;
}

const PERMISSION_LABELS: Array<{ key: keyof AIEmployeePermissions; ar: string; en: string }> = [
  { key: 'read', ar: 'قراءة', en: 'Read' },
  { key: 'create', ar: 'إنشاء', en: 'Create' },
  { key: 'update', ar: 'تعديل', en: 'Update' },
  { key: 'communicate', ar: 'مراسلة', en: 'Communicate' },
  { key: 'export', ar: 'تصدير تقارير', en: 'Export' },
  { key: 'delete', ar: 'حذف / أرشفة', en: 'Delete' },
];

const QUICK_COMMANDS_BY_EMP: Record<AIEmployeeId, string> = {
  property_manager: 'ابحث عن الوحدات الشاغرة',
  customer_manager: 'اعمل شيت إكسيل بالمستأجرين',
  contract_manager: 'هل في عقود هتنتهي قريب؟',
  collection_manager: 'مين ما دفعش الإيجار لحد دلوقتي؟',
  communication_manager: 'ابعت تذكير لكل المتأخرين',
  financial_manager: 'ملخص التحصيل للشهر ده كام؟',
  maintenance_manager: 'هل في أي تسريب مياه أو قفزة في العدادات؟',
  reports_excel_manager: 'اعمل شيت إكسيل بالمتأخرين',
  operations_manager: 'هل في تنبيهات أو بيانات ناقصة أو مكررة؟',
};

export const AIWorkforceView: React.FC<AIWorkforceViewProps> = ({
  ownerId,
  ownerName,
  settings,
  buildings,
  units,
  tenants,
  archivedTenants,
  invoices,
  meterReadings,
  maintenanceRequests,
  obligations,
  periodicTasks,
  marketingListings,
  marketingLeads,
  messageLogs,
  aiEmployees,
  aiExecutionLogs,
  onRunCommandInDrawer,
}) => {
  const { lang } = useI18n();
  const [viewTab, setViewTab] = useState<'live' | 'automation'>('live');
  const [commandInput, setCommandInput] = useState('');
  const [expandedEmpId, setExpandedEmpId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Suspension modal/inline state
  const [suspendingInvoice, setSuspendingInvoice] = useState<Invoice | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  // Dispatched handoff links map (invoiceId -> link)
  const [dispatchedLinks, setDispatchedLinks] = useState<Record<string, { label: string; url: string }>>({});

  // Filters
  const [alertFilter, setAlertFilter] = useState<'all' | 'danger' | 'warn' | 'info'>('all');
  const [logEmpFilter, setLogEmpFilter] = useState<'all' | AIEmployeeId>('all');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | AIExecutionLog['status']>('all');

  const effectiveEmployees = useMemo(
    () => (aiEmployees.length > 0 ? aiEmployees : buildDefaultAIEmployees(ownerId)),
    [aiEmployees, ownerId]
  );

  const executiveCtx = useMemo<ExecutivePortfolioContext>(
    () => ({
      ownerId,
      ownerName,
      currencyCode: settings?.currencyCode || 'EGP',
      settings,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      maintenanceRequests,
      obligations,
      periodicTasks,
      marketingListings,
      marketingLeads,
      messageLogs,
      aiEmployees,
      aiExecutionLogs,
    }),
    [
      ownerId,
      ownerName,
      settings,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      maintenanceRequests,
      obligations,
      periodicTasks,
      marketingListings,
      marketingLeads,
      messageLogs,
      aiEmployees,
      aiExecutionLogs,
    ]
  );

  const proactiveAlerts = useMemo<ProactiveAlertItem[]>(
    () => computeProactiveIntelligence(executiveCtx),
    [executiveCtx]
  );

  const filteredAlerts = useMemo(
    () =>
      alertFilter === 'all'
        ? proactiveAlerts
        : proactiveAlerts.filter((a) => a.severity === alertFilter),
    [proactiveAlerts, alertFilter]
  );

  const collectionQueue = useMemo(
    () => computeCollectionEscalationQueue(executiveCtx),
    [executiveCtx]
  );

  const filteredLogs = useMemo(() => {
    return aiExecutionLogs.filter((l) => {
      if (logEmpFilter !== 'all' && l.employeeId !== logEmpFilter) return false;
      if (logStatusFilter !== 'all' && l.status !== logStatusFilter) return false;
      return true;
    });
  }, [aiExecutionLogs, logEmpFilter, logStatusFilter]);

  const metrics = useMemo(() => {
    const activeCount = effectiveEmployees.filter((e) => e.enabled).length;
    const completedSum = effectiveEmployees.reduce((s, e) => s + (e.completedTasks || 0), 0);
    const failedSum = effectiveEmployees.reduce((s, e) => s + (e.failedTasks || 0), 0);
    const readyEscalations = collectionQueue.filter((q) => q.canSendNow).length;
    const stoppedCount = collectionQueue.filter((q) => q.invoice.remindersStopped).length;
    return { activeCount, completedSum, failedSum, readyEscalations, stoppedCount };
  }, [effectiveEmployees, collectionQueue]);

  const handleInitializeRoster = async () => {
    setBusyKey('init');
    setFeedback(null);
    try {
      const added = await ensureAIEmployeesInitialized(ownerId, true);
      setFeedback({
        kind: 'ok',
        text:
          added > 0
            ? `تمت تهيئة ومزامنة ${added} موظف ذكي بنجاح في حسابك.`
            : 'جميع الموظفين الذكيين الـ 9 مزامنون ومفعلون بالفعل في حسابك.',
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? formatArabicFirestoreError(err) : 'تعذر مزامنة فريق الموظفين.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleToggleEmployee = async (emp: AIEmployeeConfig) => {
    setBusyKey(`tog_${emp.employeeId}`);
    setFeedback(null);
    try {
      if (aiEmployees.length === 0) {
        await ensureAIEmployeesInitialized(ownerId);
      }
      await saveAIEmployeeConfigUpdate({
        emp,
        enabled: !emp.enabled,
      });
      setFeedback({
        kind: 'ok',
        text: `تم ${!emp.enabled ? 'تفعيل' : 'إيقاف'} «${emp.titleAr}» وتحديث سجل المراقبة.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة الموظف.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleTogglePermission = async (
    emp: AIEmployeeConfig,
    permKey: keyof AIEmployeePermissions
  ) => {
    setBusyKey(`perm_${emp.employeeId}_${permKey}`);
    setFeedback(null);
    try {
      if (aiEmployees.length === 0) {
        await ensureAIEmployeesInitialized(ownerId);
      }
      const nextPerms: AIEmployeePermissions = {
        ...emp.permissions,
        [permKey]: !emp.permissions[permKey],
      };
      await saveAIEmployeeConfigUpdate({
        emp,
        permissions: nextPerms,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث الصلاحيات.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleDispatchEscalation = async (
    inv: Invoice,
    tenant: Tenant | null,
    stage: number,
    channel: MessageChannel,
    body: string
  ) => {
    if (!tenant) {
      setFeedback({ kind: 'err', text: 'سجل المستأجر غير متوفر لهذه الفاتورة.' });
      return;
    }
    setBusyKey(`esc_${inv.id}_${channel}`);
    setFeedback(null);
    try {
      const res = await recordEscalationReminderDispatch({
        ownerId,
        invoice: inv,
        tenant,
        stage,
        channel,
        body,
      });
      if (!res.dispatched) {
        setFeedback({ kind: 'err', text: res.reason || 'تعذر تجهيز التذكير.' });
      } else {
        setDispatchedLinks((prev) => ({
          ...prev,
          [inv.id]: {
            label: `${channel === 'whatsapp' ? 'واتساب' : 'SMS'} — ${tenant.fullName} (اليوم ${stage})`,
            url: res.handoffUrl,
          },
        }));
        setFeedback({
          kind: 'ok',
          text: `تم توثيق تذكير اليوم ${stage} لـ ${tenant.fullName} في سجل المراسلات. اضغط على الرابط المباشر للإرسال الفوري.`,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'حدث خطأ أثناء تجهيز التذكير.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleConfirmSuspend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendingInvoice) return;
    setBusyKey(`susp_${suspendingInvoice.id}`);
    setFeedback(null);
    try {
      await suspendInvoiceRemindersByOwner({
        invoice: suspendingInvoice,
        reason: suspendReason.trim() || 'إيقاف يدوي بناءً على قرار المالك',
        actorName: ownerName,
      });
      setFeedback({
        kind: 'ok',
        text: `تم تعليق التذكيرات لفاتورة ${suspendingInvoice.tenantName} وتوثيق السبب والرصيد المتبقي.`,
      });
      setSuspendingInvoice(null);
      setSuspendReason('');
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر تعليق التذكير.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleResumeReminders = async (inv: Invoice) => {
    setBusyKey(`res_${inv.id}`);
    setFeedback(null);
    try {
      await resumeInvoiceRemindersByOwner({ invoice: inv, actorName: ownerName });
      setFeedback({
        kind: 'ok',
        text: `تم استئناف التذكيرات التصعيدية لفاتورة ${inv.tenantName}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر استئناف التذكير.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleExportOverdueWorkbook = async (format: 'xlsx' | 'csv' | 'pdf') => {
    setBusyKey(`doc_${format}`);
    try {
      const artifact = await generateAIDocumentReport({
        topic: 'overdue',
        format,
        dataset: {
          ownerName,
          currencyShort: settings?.currencyCode === 'EGP' ? 'ج.م' : settings?.currencyCode || 'ج.م',
          buildings,
          units,
          tenants,
          invoices,
          obligations,
          maintenanceRequests,
        },
      });
      const url = URL.createObjectURL(artifact.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = artifact.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setFeedback({ kind: 'ok', text: `تم تنزيل ${artifact.fileName} (${artifact.rowCount} سجل).` });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر توليد الملف.',
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleResolvePendingLog = async (
    log: AIExecutionLog,
    nextStatus: 'completed' | 'cancelled'
  ) => {
    setBusyKey(`log_${log.id}`);
    try {
      const empDoc = aiEmployees.find((e) => e.employeeId === log.employeeId);
      await resolveAIExecutionLogStatus({
        log,
        nextStatus,
        summary:
          nextStatus === 'completed'
            ? `${log.summary} (تم الاعتماد بواسطة ${ownerName})`
            : `تم رفض/إلغاء المهمة بواسطة ${ownerName}`,
        employeeDoc: empDoc,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة السجل.',
      });
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-amber-400/20 pb-3">
        <button
          type="button"
          onClick={() => setViewTab('live')}
          className={`min-h-[44px] px-4 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
            viewTab === 'live'
              ? 'aq-btn-gold'
              : 'border border-amber-400/25 bg-[#0C1930] text-slate-200 hover:bg-[#14274A]'
          }`}
        >
          الفريق الذكي (7)
        </button>
        <button
          type="button"
          onClick={() => setViewTab('automation')}
          className={`min-h-[44px] px-4 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
            viewTab === 'automation'
              ? 'aq-btn-gold'
              : 'border border-amber-400/25 bg-[#0C1930] text-slate-200 hover:bg-[#14274A]'
          }`}
        >
          أتمتة
        </button>
      </div>

      {viewTab === 'live' && (
        <AIWorkforceLive
          ownerId={ownerId}
          ownerName={ownerName}
          settings={settings}
          buildings={buildings}
          units={units}
          tenants={tenants}
          invoices={invoices}
          maintenanceRequests={maintenanceRequests}
          obligations={obligations}
          marketingListings={marketingListings}
          aiEmployees={aiEmployees}
        />
      )}

      {viewTab === 'automation' && (
      <>
      {/* Header & Quick Executive Command Bar */}
      <section className="aq-card-gold rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#F3DC93]">
              <Bot className="w-4 h-4 text-[#D4AF37]" />
              <span>{lang === 'en' ? 'Aqarati AI Executive Control Center' : 'مركز قيادة المدير التنفيذي وفريق عقاراتي AI'}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold font-display text-white">
              {lang === 'en'
                ? '9 Specialized AI Employees & Automated Collection'
                : 'إدارة الموظفين الذكي (9 موظفين متخصصين)'}
            </h1>
            <p className="text-xs text-slate-300 max-w-2xl">
              {lang === 'en'
                ? 'Enable/disable AI employees, control 6 permissions, manage Day 1–5 escalation & manual reminder suspension, and audit every execution.'
                : 'فعّل أو أوقف كل قاعدة أتمتة، تحكم في 6 صلاحيات دقيقة، أدر التحصيل التصعيدي (اليوم 1–5) وتعليق التذكيرات يدوياً، وراجع كل عملية موثقة.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyKey === 'init'}
              onClick={handleInitializeRoster}
              className="h-10 px-4 rounded-xl border border-amber-400/35 bg-[#0B172E] hover:bg-[#14274A] text-xs font-bold text-[#F3DC93] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyKey === 'init' ? 'animate-spin' : ''}`} />
              <span>{aiEmployees.length < 9 ? 'تهيئة الموظفين الـ 9' : 'مزامنة الفريق'}</span>
            </button>
            <button
              type="button"
              onClick={() => onRunCommandInDrawer()}
              className="h-10 px-4 rounded-xl aq-btn-gold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>فتح المساعد التنفيذي</span>
            </button>
          </div>
        </div>

        {/* Direct Command Launcher */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onRunCommandInDrawer(commandInput.trim() || undefined);
            setCommandInput('');
          }}
          className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-amber-400/20"
        >
          <input
            type="text"
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder="أعطِ أمراً للمدير التنفيذي (مثال: أحمد دفع 3000 كاش · اعمل شيت إكسيل بالمتأخرين · وقف التذكير لـ أحمد عشان مسافر)..."
            className="flex-1 h-11 px-4 rounded-xl aq-input text-xs sm:text-sm"
          />
          <button
            type="submit"
            className="h-11 px-5 rounded-xl aq-btn-gold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>تفويض وتنفيذ</span>
          </button>
        </form>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium ${
            feedback.kind === 'ok'
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
              : 'border-rose-400/40 bg-rose-500/15 text-rose-100'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* KPI Overview Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="aq-card rounded-2xl p-4">
          <div className="text-[11px] font-bold text-[#F3DC93]">الموظفون المفعلون</div>
          <div className="text-2xl font-extrabold text-white mt-1 tabular-nums">
            {metrics.activeCount} / 9
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {aiEmployees.length === 0 ? 'تعمل بالوضع الافتراضي' : 'محفوظة في Firestore'}
          </div>
        </div>

        <div className="aq-card rounded-2xl p-4">
          <div className="text-[11px] font-bold text-emerald-300">المهام المنفذة بنجاح</div>
          <div className="text-2xl font-extrabold text-white mt-1 tabular-nums">
            {metrics.completedSum}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">سجل مراجعة كامل</div>
        </div>

        <div className="aq-card rounded-2xl p-4">
          <div className="text-[11px] font-bold text-amber-300">قائمة التصعيد (اليوم 1–5)</div>
          <div className="text-2xl font-extrabold text-white mt-1 tabular-nums">
            {metrics.readyEscalations} جاهز
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            {metrics.stoppedCount} موقوف يدوياً بواسطة المالك
          </div>
        </div>

        <div className="aq-card rounded-2xl p-4">
          <div className="text-[11px] font-bold text-rose-300">المهام المرفوضة / المعطلة</div>
          <div className="text-2xl font-extrabold text-white mt-1 tabular-nums">
            {metrics.failedSum}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">حماية تلقائية عند نقص الصلاحية</div>
        </div>
      </section>

      {/* 9 Specialized AI Employees Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
            <span>فريق الموظفين الذكي (9 وكلاء متخصصين)</span>
          </h2>
          <span className="text-xs text-slate-400">كل تعديل صلاحيات يتطلب المالك فقط</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {effectiveEmployees.map((emp) => {
            const isExpanded = expandedEmpId === emp.employeeId;
            return (
              <div
                key={emp.employeeId}
                className={`aq-card rounded-2xl p-4 flex flex-col justify-between gap-3 border transition-colors ${
                  emp.enabled ? 'border-amber-400/25' : 'border-slate-700/70 opacity-75'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white">
                        {lang === 'en' ? emp.titleEn : emp.titleAr}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                        {lang === 'en' ? emp.roleDescEn : emp.roleDescAr}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyKey === `tog_${emp.employeeId}`}
                      onClick={() => handleToggleEmployee(emp)}
                      title={emp.enabled ? 'إيقاف الموظف' : 'تفعيل الموظف'}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                        emp.enabled
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-slate-800 text-slate-400 border border-slate-600'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{emp.enabled ? 'مفعل' : 'متوقف'}</span>
                    </button>
                  </div>

                  {/* Counters */}
                  <div className="flex items-center gap-3 text-[11px] text-slate-300 tabular-nums pt-1">
                    <span className="text-emerald-300 font-semibold">
                      منجز: {emp.completedTasks || 0}
                    </span>
                    <span className="text-rose-300 font-semibold">
                      موقوف/فاشل: {emp.failedTasks || 0}
                    </span>
                    {emp.lastRunAt && (
                      <span className="text-slate-400 truncate" dir="ltr">
                        {emp.lastRunAt.slice(0, 10)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Permission Controls & Actions */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedEmpId(isExpanded ? null : emp.employeeId)}
                      className="h-8 px-2.5 rounded-lg border border-amber-400/25 bg-[#0D1A33] text-[11px] font-semibold text-amber-100 hover:bg-[#14274A] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sliders className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span>{isExpanded ? 'إخفاء الصلاحيات' : 'الصلاحيات (6)'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!emp.enabled}
                      onClick={() => onRunCommandInDrawer(QUICK_COMMANDS_BY_EMP[emp.employeeId])}
                      className="h-8 px-3 rounded-lg aq-btn-gold disabled:opacity-40 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>تكليف سريع</span>
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="grid grid-cols-2 gap-1.5 pt-2">
                      {PERMISSION_LABELS.map((p) => {
                        const checked = Boolean(emp.permissions?.[p.key]);
                        return (
                          <label
                            key={p.key}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer ${
                              checked
                                ? 'border-amber-400/35 bg-[#112242] text-amber-100'
                                : 'border-slate-700 bg-[#091326] text-slate-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={busyKey === `perm_${emp.employeeId}_${p.key}`}
                              onChange={() => handleTogglePermission(emp, p.key)}
                              className="accent-[#D4AF37]"
                            />
                            <span>{lang === 'en' ? p.en : p.ar}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Automated Collection & Day 1-5 Escalation Queue + Manual Suspension */}
      <section className="aq-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#D4AF37]" />
              <span>محرك التحصيل التصعيدي (اليوم 1–5) والتعليق اليدوي</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              يستبعد تلقائياً الفواتير المسددة، الموقوفة يدوياً، والتي أُرسل لها اليوم. يعمل مجاناً عبر روابط واتساب/SMS المباشرة الموثقة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportOverdueWorkbook('xlsx')}
              disabled={busyKey === 'doc_xlsx'}
              className="h-9 px-3 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>تصدير المتأخرين Excel</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportOverdueWorkbook('pdf')}
              disabled={busyKey === 'doc_pdf'}
              className="h-9 px-3 rounded-xl border border-amber-400/30 bg-[#0D1A33] text-amber-100 hover:bg-[#14274A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF للطباعة</span>
            </button>
          </div>
        </div>

        {/* Inline Suspension Reason Form */}
        {suspendingInvoice && (
          <form
            onSubmit={handleConfirmSuspend}
            className="rounded-2xl border border-amber-400/45 bg-[#122342] p-4 space-y-3"
          >
            <div className="text-xs font-bold text-[#F3DC93]">
              تعليق التذكيرات يدوياً — {suspendingInvoice.tenantName} ({suspendingInvoice.monthKey}) · المتبقي:{' '}
              {formatEGP(Math.max(0, suspendingInvoice.amount - suspendingInvoice.paidAmount))}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                required
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="اكتب سبب التعليق للتوثيق (مثال: المستأجر مسافر وسيسدد يوم 10)..."
                className="flex-1 h-10 px-3 rounded-xl aq-input text-xs"
              />
              <button
                type="submit"
                disabled={busyKey === `susp_${suspendingInvoice.id}`}
                className="h-10 px-4 rounded-xl aq-btn-gold text-xs cursor-pointer"
              >
                حفظ وتعليق التذكير
              </button>
              <button
                type="button"
                onClick={() => {
                  setSuspendingInvoice(null);
                  setSuspendReason('');
                }}
                className="h-10 px-3 rounded-xl border border-slate-700 bg-[#091326] text-xs text-slate-300 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}

        {collectionQueue.length === 0 ? (
          <div className="p-6 text-center rounded-2xl border border-slate-800 bg-[#091326] text-xs text-slate-400">
            جميع الفواتير مسددة بالكامل — لا توجد مستحقات مفتوحة في طابور التحصيل الآن.
          </div>
        ) : (
          <div className="space-y-2.5">
            {collectionQueue.slice(0, 15).map((item) => {
              const linkEntry = dispatchedLinks[item.invoice.id];
              return (
                <div
                  key={item.invoice.id}
                  className="rounded-2xl border border-slate-800 bg-[#091429] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-white">{item.invoice.tenantName}</span>
                      <span className="text-[11px] text-slate-400">({item.invoice.unitLabel})</span>
                      <span className="px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-[10px] font-bold text-[#F3DC93]">
                        {item.stageLabel}
                      </span>
                      {item.invoice.remindersStopped && (
                        <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/35 text-[10px] font-bold text-rose-300 inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          <span>موقوف يدوياً</span>
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-slate-300 tabular-nums">
                      شهر {item.invoice.monthKey} · المتبقي:{' '}
                      <span className="font-bold text-white">{formatEGP(item.remaining)}</span> · تأخير:{' '}
                      {item.daysPastDue} يوم
                    </div>

                    {item.blockedReason && (
                      <div className="text-[11px] text-amber-200/90">
                        {item.blockedReason}
                        {item.invoice.suspendedBy ? ` (بواسطة: ${item.invoice.suspendedBy})` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {linkEntry ? (
                      <a
                        href={linkEntry.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <span>فتح {linkEntry.label}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={!item.canSendNow || busyKey === `esc_${item.invoice.id}_whatsapp`}
                          onClick={() =>
                            handleDispatchEscalation(
                              item.invoice,
                              item.tenant,
                              item.escalationStage,
                              'whatsapp',
                              item.draftMessage
                            )
                          }
                          className="h-9 px-3 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                        >
                          واتساب اليوم {item.escalationStage}
                        </button>
                        <button
                          type="button"
                          disabled={!item.canSendNow || busyKey === `esc_${item.invoice.id}_sms`}
                          onClick={() =>
                            handleDispatchEscalation(
                              item.invoice,
                              item.tenant,
                              item.escalationStage,
                              'sms',
                              item.draftMessage
                            )
                          }
                          className="h-9 px-3 rounded-xl border border-slate-700 bg-[#0F1E3A] hover:bg-[#162C54] disabled:opacity-40 text-slate-200 text-xs font-bold cursor-pointer"
                        >
                          SMS
                        </button>
                      </>
                    )}

                    {item.invoice.remindersStopped ? (
                      <button
                        type="button"
                        disabled={busyKey === `res_${item.invoice.id}`}
                        onClick={() => handleResumeReminders(item.invoice)}
                        className="h-9 px-3 rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-emerald-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PlayCircle className="w-3.5 h-3.5" />
                        <span>استئناف</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setSuspendingInvoice(item.invoice);
                          setSuspendReason('');
                        }}
                        className="h-9 px-3 rounded-xl border border-rose-400/35 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>تعليق يدوي</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Proactive Intelligence Feed + Execution Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Proactive Alerts */}
        <section className="lg:col-span-5 aq-card rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#D4AF37]" />
              <span>التنبيهات الاستباقية الذكية ({filteredAlerts.length})</span>
            </h2>
            <select
              value={alertFilter}
              onChange={(e) => setAlertFilter(e.target.value as 'all' | 'danger' | 'warn' | 'info')}
              className="h-8 px-2.5 rounded-lg bg-[#091326] border border-amber-400/25 text-xs text-slate-100"
            >
              <option value="all" className="bg-[#091326] text-slate-100">
                الكل
              </option>
              <option value="danger" className="bg-[#091326] text-slate-100">
                عاجل
              </option>
              <option value="warn" className="bg-[#091326] text-slate-100">
                تنبيه
              </option>
              <option value="info" className="bg-[#091326] text-slate-100">
                معلومات
              </option>
            </select>
          </div>

          {filteredAlerts.length === 0 ? (
            <div className="p-6 text-center rounded-2xl border border-slate-800 bg-[#091326] text-xs text-slate-400">
              لا توجد مخاطر أو تنبيهات في هذا التصنيف حالياً.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
              {filteredAlerts.map((al) => (
                <div
                  key={al.id}
                  className="rounded-xl border border-slate-800 bg-[#091429] p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold ${
                        al.severity === 'danger'
                          ? 'text-rose-300'
                          : al.severity === 'warn'
                            ? 'text-amber-300'
                            : 'text-sky-300'
                      }`}
                    >
                      {al.title}
                    </span>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {getEmployeeTitle(al.employeeId, lang)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300">{al.detail}</div>
                  <button
                    type="button"
                    onClick={() => onRunCommandInDrawer(al.suggestedCommand)}
                    className="text-[11px] font-bold text-[#F3DC93] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>معالجة: «{al.suggestedCommand}»</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* AI Execution Audit Logs */}
        <section className="lg:col-span-7 aq-card rounded-3xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#D4AF37]" />
              <span>سجل مهام وتنفيذ الموظفين الذكي ({filteredLogs.length})</span>
            </h2>
            <div className="flex items-center gap-2">
              <select
                value={logEmpFilter}
                onChange={(e) => setLogEmpFilter(e.target.value as 'all' | AIEmployeeId)}
                className="h-8 px-2 rounded-lg bg-[#091326] border border-amber-400/25 text-xs text-slate-100"
              >
                <option value="all" className="bg-[#091326] text-slate-100">
                  كل الموظفين
                </option>
                {AI_EMPLOYEE_CATALOG.map((c) => (
                  <option key={c.employeeId} value={c.employeeId} className="bg-[#091326] text-slate-100">
                    {c.titleAr}
                  </option>
                ))}
              </select>

              <select
                value={logStatusFilter}
                onChange={(e) =>
                  setLogStatusFilter(e.target.value as 'all' | AIExecutionLog['status'])
                }
                className="h-8 px-2 rounded-lg bg-[#091326] border border-amber-400/25 text-xs text-slate-100"
              >
                <option value="all" className="bg-[#091326] text-slate-100">
                  كل الحالات
                </option>
                <option value="completed" className="bg-[#091326] text-slate-100">
                  مكتمل
                </option>
                <option value="pending_approval" className="bg-[#091326] text-slate-100">
                  بانتظار الموافقة
                </option>
                <option value="failed" className="bg-[#091326] text-slate-100">
                  مرفوض/فاشل
                </option>
                <option value="cancelled" className="bg-[#091326] text-slate-100">
                  ملغى
                </option>
              </select>
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="p-6 text-center rounded-2xl border border-slate-800 bg-[#091326] text-xs text-slate-400">
              لا توجد سجلات تنفيذ مطابقة حتى الآن. وجّه أي أمر للمساعد التنفيذي ليتم توثيقه هنا تلقائياً.
            </div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-xl border border-slate-800 bg-[#091429] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-[#F3DC93]">
                        {getEmployeeTitle(log.employeeId, lang)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold inline-flex items-center gap-1 ${
                          log.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : log.status === 'pending_approval'
                              ? 'bg-amber-500/15 text-amber-300'
                              : log.status === 'failed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-slate-700 text-slate-300'
                        }`}
                      >
                        {log.status === 'completed' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : log.status === 'failed' ? (
                          <XCircle className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        <span>{log.status}</span>
                      </span>
                    </div>
                    <div className="text-xs text-slate-200 truncate">{log.commandText}</div>
                    <div className="text-[11px] text-slate-400">{log.summary}</div>
                    {log.errorMessage && (
                      <div className="text-[11px] text-rose-300">{log.errorMessage}</div>
                    )}
                  </div>

                  {log.status === 'pending_approval' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyKey === `log_${log.id}`}
                        onClick={() => handleResolvePendingLog(log, 'completed')}
                        className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                      >
                        اعتماد
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `log_${log.id}`}
                        onClick={() => handleResolvePendingLog(log, 'cancelled')}
                        className="h-8 px-2.5 rounded-lg border border-slate-700 bg-[#0A152B] text-slate-300 text-[11px] cursor-pointer"
                      >
                        رفض
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      </>
      )}
    </div>
  );
};
