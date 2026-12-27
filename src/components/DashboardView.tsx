import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BellRing,
  Building2,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorOpen,
  Eye,
  FileText,
  FileWarning,
  Link2,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  AppTab,
  Building,
  Invoice,
  InvoiceStatus,
  MarketingListing,
  MeterReading,
  OwnerObligation,
  OwnerSettings,
  OwnerTaskItem,
  PaymentLink,
  PeriodicTask,
  SmsEvent,
  Tenant,
  Unit,
} from '../types';
import {
  daysDiffCairo,
  formatCairoDate,
  formatCairoMonthYear,
  formatCairoNowClock,
  formatEGP,
  getCairoDateParts,
  getCairoOffsetMonthKey,
  isInvoiceOverdue,
  isInvoiceUpcoming,
} from '../utils/cairoTime';
import { useI18n } from '../utils/i18n';
import {
  buildPublicPaymentUrl,
  normalizeEgyptWhatsApp,
} from '../utils/validation';
import { sanitizeOwnerName } from '../utils/ownerIdentity';
import {
  approvePendingInvoicePayment,
  ensureCurrentMonthInvoices,
  markInvoicePaidManually,
  rejectPendingPaymentLink,
} from '../services/firestoreService';
import { PaymentModal } from './PaymentModal';
import { GuidedPath } from './GuidedPath';

interface DashboardViewProps {
  ownerId: string;
  ownerEmail: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  paymentLinks: PaymentLink[];
  smsEvents: SmsEvent[];
  meterReadings?: MeterReading[];
  obligations?: OwnerObligation[];
  periodicTasks?: PeriodicTask[];
  marketingListings?: MarketingListing[];
  onOpenTenant: (tenantId: string) => void;
  onAssignTenantToUnit: (unit: Unit) => void;
  onNavigateTab: (tab: AppTab) => void;
  onOpenAssistant?: () => void;
}

export const INVOICE_STATUS_META: Record<
  InvoiceStatus,
  { label: string; textClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  paid: { label: 'مسدد', textClass: 'text-emerald-300', Icon: CheckCircle2 },
  partial: { label: 'سداد جزئي', textClass: 'text-amber-300', Icon: Clock },
  pending_review: { label: 'قيد المراجعة', textClass: 'text-sky-300', Icon: Clock },
  unpaid: { label: 'غير مسدد', textClass: 'text-rose-300', Icon: AlertCircle },
};

const EGYPT_GOV_COORDS: Array<{
  name: string;
  enName: string;
  keywords: string[];
  cx: number;
  cy: number;
}> = [
  { name: 'الإسكندرية', enName: 'Alexandria', keywords: ['اسكندر', 'الإسكندر', 'الاسكندر', 'alex'], cx: 92, cy: 36 },
  { name: 'القاهرة', enName: 'Cairo', keywords: ['القاهرة', 'قاهرة', 'المعادي', 'مدينة نصر', 'زمالك', 'مصر الجديدة', 'cairo'], cx: 128, cy: 58 },
  { name: 'التجمع الخامس', enName: 'New Cairo', keywords: ['التجمع', 'القاهرة الجديدة', 'الرحاب', 'مدينتي', 'new cairo'], cx: 142, cy: 61 },
  { name: 'الجيزة', enName: 'Giza', keywords: ['الجيزة', 'جيزة', 'الدقي', 'المهندسين', 'فيصل', 'الهرم', 'giza'], cx: 122, cy: 68 },
  { name: '6 أكتوبر', enName: '6th of October', keywords: ['أكتوبر', 'اكتوبر', 'حدائق أكتوبر', 'october'], cx: 109, cy: 69 },
  { name: 'الشيخ زايد', enName: 'Sheikh Zayed', keywords: ['زايد', 'الشيخ زايد', 'zayed'], cx: 112, cy: 61 },
  { name: 'المنصورة', enName: 'Mansoura', keywords: ['المنصورة', 'الدقهلية', 'mansoura'], cx: 130, cy: 39 },
  { name: 'طنطا', enName: 'Tanta', keywords: ['طنطا', 'الغربية', 'tanta'], cx: 120, cy: 43 },
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  ownerId,
  ownerEmail: _ownerEmail,
  settings,
  buildings,
  units,
  tenants,
  invoices,
  paymentLinks,
  smsEvents,
  meterReadings = [],
  obligations = [],
  periodicTasks = [],
  marketingListings = [],
  onOpenTenant,
  onAssignTenantToUnit,
  onNavigateTab,
  onOpenAssistant,
}) => {
  const { lang, isRtl, t } = useI18n();
  const { monthKey: currentMonthKey, isoDate, day } = getCairoDateParts();
  const [selectedMonthKey, setSelectedMonthKey] = useState(currentMonthKey);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [reviewingPair, setReviewingPair] = useState<{
    invoice: Invoice;
    link: PaymentLink | null;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [copiedInvId, setCopiedInvId] = useState('');
  const [showBatchWhatsApp, setShowBatchWhatsApp] = useState(false);
  const [sentBatchIds, setSentBatchIds] = useState<Record<string, boolean>>({});
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);

  // مسار أول تشغيل: يظهر حتى تُستكمل الخطوات الأربع (عمارة، وحدة، مستأجر، أول فاتورة)
  const guidedPathKey = `aqarati_guided_path_done_v1_${ownerId}`;
  const [guidedPathDone, setGuidedPathDone] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(guidedPathKey) === '1';
    } catch {
      return false;
    }
  });

  const guidedAlreadyEstablished =
    buildings.length > 0 &&
    units.length > 0 &&
    tenants.length > 0 &&
    invoices.length > 0 &&
    (tenants.length > 1 || invoices.length > 1);
  const showGuidedPath = !guidedAlreadyEstablished && !guidedPathDone;

  const finishGuidedPath = () => {
    try {
      window.localStorage.setItem(guidedPathKey, '1');
    } catch {
      // ignore storage errors
    }
    setGuidedPathDone(true);
  };

  // Persistent owner tasks in localStorage (isolated per ownerId)
  const [tasks, setTasks] = useState<OwnerTaskItem[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [addingTask, setAddingTask] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(`aqarati_owner_tasks_v1_${ownerId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setTasks(parsed);
      }
    } catch {
      setTasks([]);
    }
  }, [ownerId]);

  const saveTasks = (next: OwnerTaskItem[]) => {
    setTasks(next);
    try {
      window.localStorage.setItem(`aqarati_owner_tasks_v1_${ownerId}`, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const activeTenants = useMemo(() => tenants.filter((tn) => tn.status === 'active'), [tenants]);

  const monthInvoices = useMemo(
    () => invoices.filter((inv) => inv.monthKey === selectedMonthKey),
    [invoices, selectedMonthKey]
  );

  const stats = useMemo(() => {
    const expected = monthInvoices.reduce((s, inv) => s + inv.amount, 0);
    const collected = monthInvoices.reduce((s, inv) => s + inv.paidAmount, 0);
    const remaining = Math.max(0, expected - collected);
    const vacantCount = units.filter((u) => u.status === 'vacant').length;
    const occupiedCount = units.filter((u) => u.status === 'occupied').length;
    const collectionRate = expected > 0 ? Math.round((collected / expected) * 100) : 0;
    return { expected, collected, remaining, vacantCount, occupiedCount, collectionRate };
  }, [monthInvoices, units]);

  const lateInvoices = useMemo(() => {
    return invoices
      .filter((inv) => isInvoiceOverdue(inv.dueDate, inv.status, isoDate, inv.graceDays))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [invoices, isoDate]);

  const isDays1To5Window = day >= 1 && day <= 5 && selectedMonthKey === currentMonthKey;
  const days1To5PendingInvoices = useMemo(() => {
    if (!isDays1To5Window) return [];
    return monthInvoices.filter(
      (inv) => inv.status !== 'paid' && !inv.isPrepaid && inv.amount - inv.paidAmount > 0
    );
  }, [isDays1To5Window, monthInvoices]);

  const upcomingInvoices = useMemo(() => {
    const windowDays = settings?.reminderSettings?.daysBeforeDue ?? 5;
    return monthInvoices.filter((inv) =>
      isInvoiceUpcoming(inv.dueDate, inv.status, Math.max(3, windowDays), isoDate)
    );
  }, [monthInvoices, settings, isoDate]);

  const vacantUnits = useMemo(() => units.filter((u) => u.status === 'vacant'), [units]);
  const pendingReviewInvoices = useMemo(
    () => invoices.filter((inv) => inv.status === 'pending_review'),
    [invoices]
  );

  const expiringContracts = useMemo(() => {
    return activeTenants
      .map((tn) => ({
        tenant: tn,
        daysLeft: tn.contractEnd ? daysDiffCairo(isoDate, tn.contractEnd) : 999,
      }))
      .filter((item) => item.daysLeft >= 0 && item.daysLeft <= 60)
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [activeTenants, isoDate]);

  const meterAnomalies = useMemo(
    () => meterReadings.filter((m) => m.anomalyFlag),
    [meterReadings]
  );

  const upcomingPayAlerts = useMemo(() => {
    const dueObs = obligations
      .filter((o) => o.status === 'unpaid' && daysDiffCairo(isoDate, o.dueDate) <= 7)
      .map((o) => ({
        id: o.id,
        title: o.title,
        dueDate: o.dueDate,
        tab: 'calendar' as AppTab,
        kindLabel: lang === 'en' ? 'Obligation' : 'التزام مالي',
      }));
    const dueTasks = periodicTasks
      .filter((pt) => daysDiffCairo(isoDate, pt.nextDueDate) <= (pt.reminderDaysBefore || 7))
      .map((pt) => ({
        id: pt.id,
        title: `${pt.title} (${pt.buildingName})`,
        dueDate: pt.nextDueDate,
        tab: 'maintenance' as AppTab,
        kindLabel: lang === 'en' ? 'Periodic Maint.' : 'صيانة دورية',
      }));
    return [...dueObs, ...dueTasks].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [obligations, periodicTasks, isoDate, lang]);

  // Unique overdue tenant count and total remaining for the hero sentence
  const overdueSummary = useMemo(() => {
    const tenantIds = new Set<string>();
    let total = 0;
    lateInvoices.forEach((inv) => {
      tenantIds.add(inv.tenantId);
      total += Math.max(0, inv.amount - inv.paidAmount);
    });
    return { count: tenantIds.size, total: Math.round(total) };
  }, [lateInvoices]);

  // 6-Month Collection Performance Series (Real Invoices)
  const sixMonthSeries = useMemo(() => {
    const pts = [];
    for (let offset = -5; offset <= 0; offset += 1) {
      const mk = getCairoOffsetMonthKey(selectedMonthKey, offset);
      const list = invoices.filter((i) => i.monthKey === mk);
      const collected = list.reduce((s, i) => s + i.paidAmount, 0);
      const expected = list.reduce((s, i) => s + i.amount, 0);
      const shortLabel = formatCairoMonthYear(mk).split(' ')[0] || mk;
      pts.push({ monthKey: mk, label: shortLabel, collected, expected });
    }
    const maxVal = Math.max(1, ...pts.map((p) => Math.max(p.collected, p.expected)));
    const curr = pts[5]?.collected || 0;
    const prev = pts[4]?.collected || 0;
    const momDelta = prev > 0 ? Math.round(((curr - prev) / prev) * 100) : curr > 0 ? 100 : 0;
    return { pts, maxVal, momDelta };
  }, [invoices, selectedMonthKey]);

  // Most Active Buildings (Real Collection + Unit Activity)
  const topBuildingsStats = useMemo(() => {
    const rows = buildings.map((b) => {
      const bUnits = units.filter((u) => u.buildingId === b.id);
      const bInvs = monthInvoices.filter((inv) => inv.buildingId === b.id);
      const bCollected = bInvs.reduce((s, inv) => s + inv.paidAmount, 0);
      const bExpected = bInvs.reduce((s, inv) => s + inv.amount, 0);
      const occ = bUnits.filter((u) => u.status === 'occupied').length;
      const pct =
        bExpected > 0
          ? Math.round((bCollected / bExpected) * 100)
          : bUnits.length > 0
            ? Math.round((occ / bUnits.length) * 100)
            : 0;
      return {
        id: b.id,
        name: b.name,
        collected: bCollected,
        unitsCount: bUnits.length,
        pct,
      };
    });
    return rows
      .sort((a, b) => b.collected - a.collected || b.unitsCount - a.unitsCount)
      .slice(0, 5);
  }, [buildings, units, monthInvoices]);

  // Geographic Distribution across Governorates (Real Buildings + Marketing Listings)
  const govBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    EGYPT_GOV_COORDS.forEach((g) => {
      counts[g.name] = 0;
    });
    let otherCount = 0;

    const matchGov = (text: string) => {
      const lower = (text || '').toLowerCase();
      const hit = EGYPT_GOV_COORDS.find((g) =>
        g.keywords.some((kw) => lower.includes(kw.toLowerCase()))
      );
      if (hit) {
        counts[hit.name] = (counts[hit.name] || 0) + 1;
      } else if (lower.trim()) {
        otherCount += 1;
      }
    };

    buildings.forEach((b) => matchGov(`${b.address} ${b.name}`));
    marketingListings.forEach((ml) => matchGov(`${ml.governorate} ${ml.district}`));

    const list = EGYPT_GOV_COORDS.map((g) => ({
      ...g,
      count: counts[g.name] || 0,
    }))
      .filter((g) => g.count > 0)
      .sort((a, b) => b.count - a.count);

    return {
      rows: list.slice(0, 5),
      otherCount: otherCount + list.slice(5).reduce((s, r) => s + r.count, 0),
      total: buildings.length + marketingListings.length,
    };
  }, [buildings, marketingListings]);

  // Donut Status Breakdown (Real Units + Marketing Listings)
  const statusDonut = useMemo(() => {
    const occupied = stats.occupiedCount;
    const vacant = stats.vacantCount;
    const listedAvail = marketingListings.filter((l) => l.status === 'available').length;
    const negotiating = marketingListings.filter(
      (l) => l.status === 'reserved' || l.status === 'under_negotiation'
    ).length;
    const total = occupied + vacant + listedAvail + negotiating;
    const segments = [
      {
        key: 'occupied',
        label: lang === 'en' ? 'Occupied Units' : 'وحدات مؤجرة',
        count: occupied,
        color: '#10B981',
      },
      {
        key: 'vacant',
        label: lang === 'en' ? 'Vacant Units' : 'وحدات شاغرة',
        count: vacant,
        color: '#D4AF37',
      },
      {
        key: 'listed',
        label: lang === 'en' ? 'Active Listings' : 'عروض تسويقية متاحة',
        count: listedAvail,
        color: '#38BDF8',
      },
      {
        key: 'neg',
        label: lang === 'en' ? 'Reserved / Negotiating' : 'محجوز / تفاوض',
        count: negotiating,
        color: '#A855F7',
      },
    ];
    return { total, segments };
  }, [stats.occupiedCount, stats.vacantCount, marketingListings, lang]);

  // Auto reminders merged cleanly for "Today's Tasks"
  const urgentTaskLinks = useMemo(() => {
    const items: Array<{ id: string; label: string; tab: AppTab }> = [];
    if (lateInvoices.length > 0) {
      items.push({
        id: 'auto_late',
        label:
          lang === 'en'
            ? `Follow up ${lateInvoices.length} overdue invoices`
            : `متابعة ${lateInvoices.length} إيجار متأخر`,
        tab: 'ledger',
      });
    }
    if (pendingReviewInvoices.length > 0) {
      items.push({
        id: 'auto_rev',
        label:
          lang === 'en'
            ? `Review ${pendingReviewInvoices.length} transfer proofs`
            : `مراجعة ${pendingReviewInvoices.length} إيصال تحويل`,
        tab: 'dashboard',
      });
    }
    if (expiringContracts.length > 0) {
      items.push({
        id: 'auto_exp',
        label:
          lang === 'en'
            ? `Review ${expiringContracts.length} expiring leases`
            : `تجديد ${expiringContracts.length} عقد يقترب انتهاؤه`,
        tab: 'tenants',
      });
    }
    return items;
  }, [lateInvoices.length, pendingReviewInvoices.length, expiringContracts.length, lang]);

  const filteredMonthInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthInvoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      const tenant = tenants.find((tn) => tn.id === inv.tenantId);
      return (
        inv.tenantName.toLowerCase().includes(q) ||
        inv.unitLabel.toLowerCase().includes(q) ||
        (tenant?.paymentRefCode || '').toLowerCase().includes(q)
      );
    });
  }, [monthInvoices, statusFilter, search, tenants]);

  const getPaymentLinkForInvoice = (inv: Invoice): PaymentLink | null => {
    return (
      paymentLinks.find(
        (l) => l.invoiceId === inv.id || (inv.paymentToken && l.paymentToken === inv.paymentToken)
      ) || null
    );
  };

  const buildWhatsAppLink = (inv: Invoice) => {
    const tenant = tenants.find((tn) => tn.id === inv.tenantId);
    const waPhone = normalizeEgyptWhatsApp(tenant?.phone || '');
    const rem = Math.max(0, inv.amount - inv.paidAmount);
    const payUrl = inv.paymentToken ? buildPublicPaymentUrl(inv.paymentToken) : '';

    const text = [
      `أهلاً أ/ ${inv.tenantName}`,
      `تذكير ودي بإيجار ${formatCairoMonthYear(inv.monthKey)} للوحدة (${inv.unitLabel}).`,
      `المبلغ المستحق: ${formatEGP(rem)} (تاريخ الاستحقاق: ${inv.dueDate}).`,
      tenant?.paymentRefCode ? `كود المرجع الخاص بك: ${tenant.paymentRefCode}` : '',
      payUrl ? `رابط الدفع ورفع الإيصال: ${payUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return `https://wa.me/${waPhone}?text=${encodeURIComponent(text)}`;
  };

  const handleCopyPayLink = async (inv: Invoice) => {
    if (!inv.paymentToken) return;
    try {
      await navigator.clipboard.writeText(buildPublicPaymentUrl(inv.paymentToken));
      setCopiedInvId(inv.id);
      setTimeout(() => setCopiedInvId(''), 2000);
    } catch {
      // ignore
    }
  };

  const handleMarkPaid = async (inv: Invoice) => {
    setBusyAction(`paid_${inv.id}`);
    try {
      const tenant = tenants.find((tn) => tn.id === inv.tenantId);
      await markInvoicePaidManually({
        invoice: inv,
        tenantPhone: tenant?.phone,
        settings,
      });
      setToastMsg(`تم تأكيد دفع إيجار ${inv.tenantName} وإيقاف التذكيرات وإرسال الإيصال.`);
      setTimeout(() => setToastMsg(''), 4000);
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveReview = async (inv: Invoice, link: PaymentLink | null) => {
    setBusyAction(`approve_${inv.id}`);
    try {
      const tenant = tenants.find((tn) => tn.id === inv.tenantId);
      await approvePendingInvoicePayment(inv, link, tenant?.phone);
      setReviewingPair(null);
      setToastMsg(`تم اعتماد التحصيل لفاتورة ${inv.tenantName} وإيقاف التذكيرات.`);
      setTimeout(() => setToastMsg(''), 4000);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectReview = async (inv: Invoice, link: PaymentLink | null) => {
    setBusyAction(`reject_${inv.id}`);
    try {
      await rejectPendingPaymentLink(inv, link);
      setReviewingPair(null);
      setToastMsg('تم رفض الإيصال وإعادة الفاتورة لحالة السداد المفتوحة.');
      setTimeout(() => setToastMsg(''), 4000);
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateMonthInvoices = async () => {
    setBusyAction('generate');
    try {
      const count = await ensureCurrentMonthInvoices(ownerId, activeTenants, invoices, settings);
      setToastMsg(
        count > 0
          ? `تم إصدار ${count} فاتورة ورابط دفع جديدة لشهر ${formatCairoMonthYear(currentMonthKey)}.`
          : 'جميع فواتير الشهر الحالي مصدرة بالفعل.'
      );
      setTimeout(() => setToastMsg(''), 4000);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTaskTitle.trim();
    if (!clean) return;
    const item: OwnerTaskItem = {
      id: `tsk_${Date.now()}`,
      title: clean,
      done: false,
      createdAt: isoDate,
    };
    saveTasks([item, ...tasks]);
    setNewTaskTitle('');
    setAddingTask(false);
  };

  const handleToggleTask = (id: string) => {
    saveTasks(tasks.map((tk) => (tk.id === id ? { ...tk, done: !tk.done } : tk)));
  };

  const handleDeleteTask = (id: string) => {
    saveTasks(tasks.filter((tk) => tk.id !== id));
  };

  const ownerDisplayName = sanitizeOwnerName(settings?.name, 'المالك');

  // SVG Chart Path Coordinates for 6-Month Collection Area Chart
  const chartCoords = useMemo(() => {
    const w = 360;
    const h = 140;
    const padX = 18;
    const padY = 16;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;

    const coords = sixMonthSeries.pts.map((p, idx) => {
      const x = padX + (idx / 5) * plotW;
      const ratio = p.collected / sixMonthSeries.maxVal;
      const y = padY + plotH - ratio * plotH;
      return { ...p, x, y };
    });

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padY + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padY + plotH).toFixed(1)} Z`;

    return { w, h, coords, linePath, areaPath };
  }, [sixMonthSeries]);

  // Donut SVG math
  const donutArcs = useMemo(() => {
    const r = 42;
    const circumference = 2 * Math.PI * r;
    const total = Math.max(1, statusDonut.total);
    let offset = 0;
    return statusDonut.segments.map((seg) => {
      const dash = (seg.count / total) * circumference;
      const item = {
        ...seg,
        dashArray: `${dash} ${circumference - dash}`,
        dashOffset: -offset,
      };
      offset += dash;
      return item;
    });
  }, [statusDonut]);

  const coreTasks: Array<{
    id: string;
    label: string;
    hint: string;
    Icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      id: 'add_unit',
      label: 'إضافة وحدة',
      hint: 'شقة أو محل أو مكتب',
      Icon: DoorOpen,
      onClick: () => onNavigateTab('units'),
    },
    {
      id: 'record_payment',
      label: 'تسجيل دفعة إيجار',
      hint: 'من دفتر التحصيل',
      Icon: Wallet,
      onClick: () => onNavigateTab('ledger'),
    },
    {
      id: 'send_reminder',
      label: 'إرسال تذكير',
      hint: overdueSummary.count > 0 ? `${overdueSummary.count} متأخر` : 'واتساب سريع',
      Icon: MessageCircle,
      onClick: () => {
        if (lateInvoices.length > 0) setShowBatchWhatsApp(true);
        else onNavigateTab('tenants');
      },
    },
    {
      id: 'export_report',
      label: 'تصدير التقرير الشهري',
      hint: 'Excel أو طباعة',
      Icon: BarChart3,
      onClick: () => onNavigateTab('reports'),
    },
  ];

  const heroSentence =
    overdueSummary.count === 1
      ? `عليك ${formatEGP(overdueSummary.total)} من مستأجر واحد`
      : overdueSummary.count > 1
        ? `عليك ${formatEGP(overdueSummary.total)} من ${overdueSummary.count} مستأجرين`
        : stats.remaining > 0
          ? `المتبقي للتحصيل هذا الشهر ${formatEGP(stats.remaining)}`
          : monthInvoices.length > 0
            ? `كل إيجارات ${formatCairoMonthYear(selectedMonthKey)} محصّلة بالكامل`
            : `أهلاً يا ${ownerDisplayName} — جاهز لمتابعة عقاراتك`;

  const occupancyPct = units.length > 0 ? Math.round((stats.occupiedCount / units.length) * 100) : 0;

  if (showGuidedPath) {
    return (
      <GuidedPath
        ownerId={ownerId}
        settings={settings}
        buildings={buildings}
        units={units}
        tenants={tenants}
        invoices={invoices}
        onFinish={finishGuidedPath}
        onOpenAssistant={onOpenAssistant}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Guided First-Time Path (Zero-Buildings / No Tenants Yet) */}
      {tenants.length === 0 && (
        <section className="aq-card rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center gap-2.5">
            <span className="aq-section-index">00</span>
            <h2 className="text-sm font-bold text-[#F3DC93]">ابدأ من هنا في 3 خطوات</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              {
                num: '1',
                done: buildings.length > 0,
                label: 'عمارتك الأولى',
                tab: 'buildings' as AppTab,
                Icon: Building2,
              },
              {
                num: '2',
                done: units.length > 0,
                label: 'وحدات العمارة',
                tab: 'units' as AppTab,
                Icon: DoorOpen,
              },
              {
                num: '3',
                done: tenants.length > 0,
                label: 'أول مستأجر',
                tab: 'tenants' as AppTab,
                Icon: Users,
              },
            ].map((step) => (
              <button
                key={step.tab}
                type="button"
                onClick={() => onNavigateTab(step.tab)}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer border transition-colors ${
                  step.done
                    ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-200'
                    : 'border-[rgba(212,175,55,0.3)] bg-[#081224]/90 text-[#F3DC93] hover:border-[#D4AF37]/60'
                }`}
              >
                {step.done ? <Check className="w-4 h-4 shrink-0" /> : <step.Icon className="w-4 h-4 shrink-0" />}
                <span className="font-mono">{step.num}.</span>
                <span>{step.label}</span>
              </button>
            ))}
          </div>
          <p className="text-[13px] text-slate-400">
            يختفي هذا الدليل تلقائياً بمجرد تسكين أول مستأجر.
          </p>
        </section>
      )}

      {/* 01. Single-Sentence Hero + One Gold Action */}
      <section className="aq-card-gold rounded-3xl p-5 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#F3DC93]">
            <span className="aq-section-index">01</span>
            <CalendarDays className="w-4 h-4 text-[#D4AF37]" />
            <span>{formatCairoNowClock()}</span>
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl border border-amber-400/30 bg-[#081224]/90 px-2 h-11">
            <button
              type="button"
              onClick={() => setSelectedMonthKey(getCairoOffsetMonthKey(selectedMonthKey, -1))}
              aria-label="الشهر السابق"
              className="w-9 h-9 rounded-lg text-amber-200 hover:bg-[#14274A] flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedMonthKey(currentMonthKey)}
              className="px-2.5 text-xs sm:text-sm font-bold text-[#F3DC93] whitespace-nowrap cursor-pointer"
            >
              {formatCairoMonthYear(selectedMonthKey)}
            </button>
            <button
              type="button"
              onClick={() => setSelectedMonthKey(getCairoOffsetMonthKey(selectedMonthKey, 1))}
              aria-label="الشهر التالي"
              className="w-9 h-9 rounded-lg text-amber-200 hover:bg-[#14274A] flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-white leading-snug tabular-nums">
              {heroSentence}
            </h1>
            <p className="text-[13px] sm:text-sm text-slate-300">
              {formatCairoMonthYear(selectedMonthKey)} · {ownerDisplayName}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {lateInvoices.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowBatchWhatsApp(true)}
                className="min-h-[44px] h-12 px-6 rounded-xl aq-btn-gold text-sm inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                <span>ابعت تذكير</span>
              </button>
            ) : buildings.length === 0 ? (
              <button
                type="button"
                onClick={() => onNavigateTab('buildings')}
                className="min-h-[44px] h-12 px-6 rounded-xl aq-btn-gold text-sm inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>أضف أول عمارة</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGenerateMonthInvoices}
                disabled={busyAction === 'generate'}
                className="min-h-[44px] h-12 px-6 rounded-xl aq-btn-gold text-sm inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                <span>{busyAction === 'generate' ? 'جاري الإصدار...' : 'إصدار فواتير الشهر'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenAssistant?.()}
              className="min-h-[44px] h-12 px-4 rounded-xl border border-amber-400/35 bg-[#081224]/85 text-[#F3DC93] hover:bg-[#14274A] text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#D4AF37]" />
              <span>اسأل المساعد</span>
            </button>
          </div>
        </div>
      </section>

      {toastMsg && (
        <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-4 py-3 text-[13px] font-medium text-emerald-100">
          {toastMsg}
        </div>
      )}

      {/* 02. Compact Summary Strip (Collected / Remaining / Occupancy) */}
      <section className="aq-card rounded-2xl overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-[rgba(212,175,55,0.16)]">
          <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] text-slate-400 font-medium">المحصّل</div>
              <div className="text-xl font-extrabold text-white font-mono tabular-nums mt-0.5">
                {formatEGP(stats.collected)}
              </div>
            </div>
            <span className="text-xs font-bold text-emerald-300 font-mono tabular-nums">
              {stats.collectionRate}%
            </span>
          </div>

          <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] text-slate-400 font-medium">المتبقي</div>
              <div className="text-xl font-extrabold text-white font-mono tabular-nums mt-0.5">
                {formatEGP(stats.remaining)}
              </div>
            </div>
            <span
              className={`text-xs font-bold font-mono tabular-nums ${
                overdueSummary.count > 0 ? 'text-rose-300' : 'text-slate-300'
              }`}
            >
              {overdueSummary.count > 0 ? `${overdueSummary.count} متأخر` : 'منتظم'}
            </span>
          </div>

          <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
            <div>
              <div className="text-[13px] text-slate-400 font-medium">الإشغال</div>
              <div className="text-xl font-extrabold text-white font-mono tabular-nums mt-0.5">
                {stats.occupiedCount} / {units.length}
              </div>
            </div>
            <span className="text-xs font-bold text-[#F3DC93] font-mono tabular-nums">
              {occupancyPct}%
            </span>
          </div>
        </div>
      </section>

      {/* 03. Core 4 Tasks (Two Taps Away) */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2 px-1">
          <span className="aq-section-index">02</span>
          <h2 className="text-sm font-bold text-[#F3DC93]">المهام الأساسية</h2>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {coreTasks.map(({ id, label, hint, Icon, onClick }) => (
            <button
              key={id}
              type="button"
              onClick={onClick}
              className="aq-card rounded-2xl p-4 text-right flex items-start gap-3 hover:border-amber-400/50 hover:bg-[#132547] cursor-pointer min-h-[72px]"
            >
              <div className="w-10 h-10 rounded-xl bg-[#081224] border border-amber-400/25 flex items-center justify-center shrink-0">
                <Icon className="w-5 h-5 text-[#D4AF37]" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] sm:text-sm font-bold text-white leading-snug">{label}</div>
                <div className="text-[12px] text-slate-400 mt-0.5 truncate">{hint}</div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 5. Analytics Row: 6-Month Performance Area Chart + Top Properties + Gov Map + Status Donut + Today's Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 6-Month Collection Area Chart */}
        <section className="lg:col-span-4 aq-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">{t('periodPerformance')}</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {lang === 'en' ? 'Monthly actual rent collected' : 'التحصيل الفعلي عبر الفواتير'}
              </p>
            </div>
            <span
              className={`text-xs font-bold px-2.5 py-1 rounded-lg tabular-nums inline-flex items-center gap-1 ${
                sixMonthSeries.momDelta >= 0
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                  : 'bg-rose-500/15 text-rose-300 border border-rose-400/30'
              }`}
              dir="ltr"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              {sixMonthSeries.momDelta >= 0 ? `+${sixMonthSeries.momDelta}%` : `${sixMonthSeries.momDelta}%`}
            </span>
          </div>

          <div className="relative">
            <svg viewBox={`0 0 ${chartCoords.w} ${chartCoords.h}`} className="w-full h-36 overflow-visible">
              <defs>
                <linearGradient id="goldAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#D4AF37" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#D4AF37" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {/* Subtle Horizontal Grid */}
              {[0.25, 0.5, 0.75, 1].map((g) => {
                const gy = 16 + (140 - 32) * g;
                return (
                  <line
                    key={g}
                    x1={18}
                    y1={gy}
                    x2={342}
                    y2={gy}
                    stroke="#334155"
                    strokeOpacity="0.4"
                    strokeDasharray="3 3"
                  />
                );
              })}
              <path d={chartCoords.areaPath} fill="url(#goldAreaGrad)" />
              <path d={chartCoords.linePath} fill="none" stroke="#F3DC93" strokeWidth="2.5" strokeLinecap="round" />
              {chartCoords.coords.map((pt, idx) => (
                <g key={pt.monthKey}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={hoveredMonthIdx === idx ? 5.5 : 3.8}
                    fill="#F3DC93"
                    stroke="#071124"
                    strokeWidth="2"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredMonthIdx(idx)}
                    onMouseLeave={() => setHoveredMonthIdx(null)}
                  />
                </g>
              ))}
            </svg>

            <div className="grid grid-cols-6 text-[10px] text-slate-400 text-center mt-1">
              {sixMonthSeries.pts.map((p, idx) => (
                <button
                  key={p.monthKey}
                  type="button"
                  onMouseEnter={() => setHoveredMonthIdx(idx)}
                  onMouseLeave={() => setHoveredMonthIdx(null)}
                  onClick={() => setSelectedMonthKey(p.monthKey)}
                  className={`truncate cursor-pointer ${
                    p.monthKey === selectedMonthKey ? 'text-[#F3DC93] font-bold' : ''
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {hoveredMonthIdx !== null && sixMonthSeries.pts[hoveredMonthIdx] && (
              <div className="mt-2 rounded-xl border border-amber-400/25 bg-[#081224] px-3 py-1.5 flex items-center justify-between text-[11px]">
                <span className="text-slate-300">
                  {formatCairoMonthYear(sixMonthSeries.pts[hoveredMonthIdx].monthKey)}
                </span>
                <span className="font-bold text-[#F3DC93] tabular-nums">
                  {formatEGP(sixMonthSeries.pts[hoveredMonthIdx].collected)}
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Most Active Properties Horizontal Bar Chart */}
        <section className="lg:col-span-4 aq-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">{t('topBuildings')}</h2>
            <button
              type="button"
              onClick={() => onNavigateTab('buildings')}
              className="text-[11px] font-semibold text-[#F3DC93] hover:underline cursor-pointer"
            >
              {t('buildings')}
            </button>
          </div>

          {topBuildingsStats.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              {lang === 'en' ? 'No buildings registered yet.' : 'لا توجد عمارات مسجلة بعد.'}
            </div>
          ) : (
            <div className="space-y-3">
              {topBuildingsStats.map((b, i) => (
                <div key={b.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-full bg-[#081224] border border-amber-400/35 text-[10px] font-bold text-[#F3DC93] flex items-center justify-center shrink-0">
                        {i + 1}
                      </span>
                      <span className="font-semibold text-slate-100 truncate">{b.name}</span>
                    </div>
                    <span className="text-[11px] font-bold text-[#F3DC93] tabular-nums shrink-0">
                      {b.pct}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#081224] overflow-hidden border border-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-l from-[#F3DC93] to-[#D4AF37]"
                      style={{ width: `${Math.min(100, Math.max(4, b.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Egypt Governorates Map & Distribution */}
        <section className="lg:col-span-4 aq-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#D4AF37]" />
              <span>{t('geoDistribution')}</span>
            </h2>
            <span className="text-[11px] text-slate-400 tabular-nums">
              {govBreakdown.total} {lang === 'en' ? 'total' : 'سجل'}
            </span>
          </div>

          <div className="grid grid-cols-12 gap-3 items-center">
            {/* Egypt SVG Map */}
            <div className="col-span-5">
              <svg viewBox="0 0 220 220" className="w-full h-36" aria-hidden="true">
                <path
                  d="M46,24 L152,22 L176,46 L160,64 L178,108 L188,186 L46,188 L42,88 Z"
                  fill="#0A1935"
                  stroke="#D4AF37"
                  strokeOpacity="0.5"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                {/* Sinai peninsula */}
                <path
                  d="M162,48 L192,46 L176,92 L160,64 Z"
                  fill="#0E2144"
                  stroke="#D4AF37"
                  strokeOpacity="0.4"
                  strokeWidth="1.5"
                />
                {/* Nile River curve */}
                <path
                  d="M126,24 Q122,42 126,60 Q116,95 130,130 Q140,160 132,188"
                  fill="none"
                  stroke="#38BDF8"
                  strokeOpacity="0.45"
                  strokeWidth="2"
                />
                {govBreakdown.rows.map((g) => (
                  <g key={g.name}>
                    <circle cx={g.cx} cy={g.cy} r="7" fill="#D4AF37" fillOpacity="0.25" />
                    <circle cx={g.cx} cy={g.cy} r="3.5" fill="#F3DC93" stroke="#071124" strokeWidth="1" />
                  </g>
                ))}
              </svg>
            </div>

            <div className="col-span-7 space-y-2 text-xs">
              {govBreakdown.rows.length === 0 && govBreakdown.otherCount === 0 ? (
                <div className="text-slate-400 text-[11px]">
                  {lang === 'en'
                    ? 'Add property addresses or marketing listings to plot regions.'
                    : 'أضف عناوين العقارات أو عروض التسويق لعرض التوزيع الجغرافي.'}
                </div>
              ) : (
                <>
                  {govBreakdown.rows.map((g) => (
                    <div key={g.name} className="flex items-center justify-between gap-2">
                      <span className="text-slate-200 truncate">
                        {lang === 'en' ? g.enName : g.name}
                      </span>
                      <span className="font-bold text-[#F3DC93] tabular-nums">{g.count}</span>
                    </div>
                  ))}
                  {govBreakdown.otherCount > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">
                        {lang === 'en' ? 'Other Regions' : 'مناطق أخرى'}
                      </span>
                      <span className="font-bold text-slate-300 tabular-nums">
                        {govBreakdown.otherCount}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 6. Status Donut + Interactive Today's Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Units & Listings Status Donut */}
        <section className="lg:col-span-6 aq-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">{t('propertyStatus')}</h2>
            <span className="text-xs text-slate-400 tabular-nums">
              {statusDonut.total} {lang === 'en' ? 'items' : 'وحدة وعرض'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 110 110" className="w-full h-full -rotate-90">
                <circle
                  cx="55"
                  cy="55"
                  r="42"
                  fill="none"
                  stroke="#081224"
                  strokeWidth="12"
                />
                {statusDonut.total > 0 &&
                  donutArcs.map(
                    (arc) =>
                      arc.count > 0 && (
                        <circle
                          key={arc.key}
                          cx="55"
                          cy="55"
                          r="42"
                          fill="none"
                          stroke={arc.color}
                          strokeWidth="12"
                          strokeDasharray={arc.dashArray}
                          strokeDashoffset={arc.dashOffset}
                          strokeLinecap="round"
                        />
                      )
                  )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-xl font-extrabold text-white tabular-nums">
                  {statusDonut.total}
                </span>
                <span className="text-[10px] text-slate-400">
                  {lang === 'en' ? 'Total' : 'الإجمالي'}
                </span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-2.5 text-xs">
              {statusDonut.segments.map((seg) => (
                <div key={seg.key} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span className="text-slate-200 truncate">{seg.label}</span>
                  </div>
                  <span className="font-bold text-white tabular-nums">{seg.count}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive Today's Tasks Card */}
        <section className="lg:col-span-6 aq-card rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">{t('todayTasks')}</h2>
            <button
              type="button"
              onClick={() => setAddingTask((p) => !p)}
              className="h-8 px-3 rounded-lg border border-amber-400/35 bg-[#081224] text-[11px] font-bold text-[#F3DC93] hover:bg-[#132547] cursor-pointer"
            >
              {t('addTask')}
            </button>
          </div>

          {addingTask && (
            <form onSubmit={handleAddTask} className="flex items-center gap-2">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder={
                  lang === 'en' ? 'Enter task title...' : 'أدخل عنوان المهمة (مثال: متابعة عقد شقة 4)...'
                }
                className="flex-1 h-9 px-3 rounded-xl aq-input text-xs"
              />
              <button type="submit" className="h-9 px-3.5 rounded-xl aq-btn-gold text-xs cursor-pointer">
                {lang === 'en' ? 'Save' : 'إضافة'}
              </button>
            </form>
          )}

          <div className="space-y-2 max-h-48 overflow-y-auto">
            {urgentTaskLinks.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => onNavigateTab(u.tab)}
                className="w-full rounded-xl border border-amber-400/25 bg-[#081224]/90 px-3 py-2 flex items-center justify-between gap-2 text-start hover:border-amber-300/60 cursor-pointer"
              >
                <span className="text-xs font-semibold text-amber-100 truncate">{u.label}</span>
                <span className="text-[10px] font-bold text-[#D4AF37] shrink-0">
                  {lang === 'en' ? 'Open' : 'فتح'}
                </span>
              </button>
            ))}

            {tasks.map((tk) => (
              <div
                key={tk.id}
                className="rounded-xl border border-slate-700/80 bg-[#0A162D] px-3 py-2 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => handleToggleTask(tk.id)}
                  className="flex items-center gap-2.5 min-w-0 text-start cursor-pointer"
                >
                  <span
                    className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                      tk.done
                        ? 'bg-emerald-500 border-emerald-400 text-[#071124]'
                        : 'border-amber-400/40 bg-[#081224]'
                    }`}
                  >
                    {tk.done && <Check className="w-3 h-3" />}
                  </span>
                  <span
                    className={`text-xs truncate ${
                      tk.done ? 'line-through text-slate-500' : 'text-slate-100'
                    }`}
                  >
                    {tk.title}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteTask(tk.id)}
                  className="p-1 text-slate-500 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            {urgentTaskLinks.length === 0 && tasks.length === 0 && (
              <div className="py-5 text-center text-xs text-slate-400">
                {lang === 'en'
                  ? 'No pending tasks today — click "+ Add task" to plan your day.'
                  : 'لا توجد مهام مسجلة اليوم — اضغط «+ إضافة مهمة» لتدوين متابعاتك.'}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 7. Days 1-5 Rent Reminder Banner */}
      {isDays1To5Window && days1To5PendingInvoices.length > 0 && (
        <section className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
              <BellRing className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>
                فترة التحصيل (أيام ١–٥ من الشهر): {days1To5PendingInvoices.length} مستأجر ما زال عليه إيجار هذا الشهر
              </span>
            </div>
            <span className="text-[11px] font-semibold text-amber-200 bg-[#081224] border border-amber-400/30 px-2.5 py-1 rounded-lg w-fit">
              تذكير يدوي بضغطة لكل مستأجر (لا يوجد إرسال آلي مجدول)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {days1To5PendingInvoices.map((inv) => {
              const rem = Math.max(0, inv.amount - inv.paidAmount);
              return (
                <div
                  key={inv.id}
                  className="rounded-xl border border-amber-400/25 bg-[#081224] p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenTenant(inv.tenantId)}
                      className="text-xs sm:text-sm font-bold text-white hover:text-[#F3DC93] truncate block text-start cursor-pointer"
                    >
                      {inv.tenantName}
                    </button>
                    <div className="text-[11px] text-slate-400 truncate">
                      {inv.unitLabel} · المتبقي:{' '}
                      <strong className="text-[#F3DC93] tabular-nums">{formatEGP(rem)}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={buildWhatsAppLink(inv)}
                      target="_blank"
                      rel="noreferrer"
                      className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>ابعت على واتساب</span>
                    </a>
                    <button
                      type="button"
                      disabled={busyAction === `paid_${inv.id}`}
                      onClick={() => handleMarkPaid(inv)}
                      className="h-8 px-2.5 rounded-lg border border-emerald-400/40 text-emerald-300 text-xs font-semibold hover:bg-emerald-500/15 whitespace-nowrap cursor-pointer"
                    >
                      تم الدفع
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 8. Pending Review Screenshots Banner */}
      {pendingReviewInvoices.length > 0 && (
        <section className="rounded-2xl border border-sky-400/35 bg-sky-500/10 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-sky-200">
            <Clock className="w-4 h-4 text-sky-300" />
            <span>إيصالات وتحويلات بانتظار المراجعة ({pendingReviewInvoices.length})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingReviewInvoices.map((inv) => {
              const link = getPaymentLinkForInvoice(inv);
              return (
                <div
                  key={inv.id}
                  className="rounded-xl border border-sky-400/25 bg-[#081224] p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{inv.tenantName}</div>
                    <div className="text-xs text-slate-400 truncate">
                      {inv.unitLabel} · {formatCairoMonthYear(inv.monthKey)}
                    </div>
                    {link?.screenshotReviewNote && (
                      <div className="text-[11px] text-sky-300 mt-1 line-clamp-2">
                        {link.screenshotReviewNote}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {link?.screenshotUrl && (
                      <button
                        type="button"
                        onClick={() => setReviewingPair({ invoice: inv, link })}
                        className="h-9 px-2.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-[#132547] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>الإيصال</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyAction === `approve_${inv.id}`}
                      onClick={() => handleApproveReview(inv, link)}
                      className="h-9 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500 whitespace-nowrap cursor-pointer"
                    >
                      تأكيد الدفع
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 9. Attention Panels: Late Tenants, Upcoming Dues, Vacant Units */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Late Tenants */}
        <section className="aq-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-amber-400/15 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400" />
              <h2 className="text-sm font-bold text-white">المستأجرون المتأخرون</h2>
            </div>
            <span className="text-xs font-bold text-rose-300 tabular-nums">
              {lateInvoices.length} حالة
            </span>
          </div>

          <div className="divide-y divide-slate-800 flex-1">
            {lateInvoices.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                لا توجد إيجارات متأخرة حتى اليوم.
              </div>
            ) : (
              lateInvoices.map((inv) => {
                const daysLate = Math.max(1, daysDiffCairo(inv.dueDate, isoDate));
                const rem = Math.max(0, inv.amount - inv.paidAmount);
                return (
                  <div key={inv.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenTenant(inv.tenantId)}
                          className="text-sm font-bold text-white hover:text-[#F3DC93] text-start cursor-pointer"
                        >
                          {inv.tenantName}
                        </button>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {inv.unitLabel} · متأخر {daysLate} يوم
                        </div>
                      </div>
                      <div className="text-sm font-bold text-rose-300 tabular-nums shrink-0">
                        {formatEGP(rem)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleMarkPaid(inv)}
                        className="flex-1 h-9 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 transition-colors inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>تم الدفع</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedInvoice(inv)}
                        className="h-9 px-3 rounded-lg aq-btn-gold text-xs inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        <span>دفعة</span>
                      </button>
                      <a
                        href={buildWhatsAppLink(inv)}
                        target="_blank"
                        rel="noreferrer"
                        className="h-9 px-3 rounded-lg border border-emerald-400/35 bg-emerald-500/10 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>واتساب</span>
                      </a>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Upcoming Dues */}
        <section className="aq-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-amber-400/15 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#D4AF37]" />
              <h2 className="text-sm font-bold text-white">استحقاقات قادمة قريباً</h2>
            </div>
            <span className="text-xs font-bold text-[#F3DC93] tabular-nums">
              {upcomingInvoices.length} استحقاق
            </span>
          </div>

          <div className="divide-y divide-slate-800 flex-1">
            {upcomingInvoices.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                لا توجد استحقاقات جديدة خلال الأيام القادمة.
              </div>
            ) : (
              upcomingInvoices.map((inv) => (
                <div key={inv.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenTenant(inv.tenantId)}
                      className="text-sm font-bold text-white hover:text-[#F3DC93] truncate block cursor-pointer"
                    >
                      {inv.tenantName}
                    </button>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {inv.unitLabel} · يستحق {formatCairoDate(inv.dueDate)}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <div className="text-sm font-bold text-white tabular-nums">
                      {formatEGP(Math.max(0, inv.amount - inv.paidAmount))}
                    </div>
                    <a
                      href={buildWhatsAppLink(inv)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-[#F3DC93] hover:underline inline-block mt-0.5"
                    >
                      إرسال تذكير
                    </a>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Vacant Units */}
        <section className="aq-card rounded-2xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-amber-400/15 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <DoorOpen className="w-4 h-4 text-[#D4AF37]" />
              <h2 className="text-sm font-bold text-white">الوحدات الشاغرة</h2>
            </div>
            <span className="text-xs font-bold text-slate-300 tabular-nums">
              {vacantUnits.length} وحدة
            </span>
          </div>

          <div className="divide-y divide-slate-800 flex-1">
            {vacantUnits.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                جميع الوحدات مؤجرة حالياً (إشغال ١٠٠٪).
              </div>
            ) : (
              vacantUnits.map((unit) => (
                <div key={unit.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {unit.buildingName} · {unit.unitNumber}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      الدور {unit.floor || '—'} · شاغرة منذ{' '}
                      {unit.vacantSince ? formatCairoDate(unit.vacantSince) : 'غير محدد'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAssignTenantToUnit(unit)}
                    className="h-9 px-3 rounded-lg border border-amber-400/40 bg-[#081224] text-xs font-bold text-[#F3DC93] hover:bg-[#132547] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    تسكين مستأجر
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* 10. 60/30-Day Contract Expiry, Meter Spikes & Calendar/Maintenance Alerts */}
      {(expiringContracts.length > 0 || meterAnomalies.length > 0 || upcomingPayAlerts.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {expiringContracts.length > 0 && (
            <section className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#F3DC93]">
                <FileWarning className="w-4 h-4 text-[#D4AF37]" />
                <span>عقود تقترب من الانتهاء (٦٠ / ٣٠ يوماً)</span>
              </div>
              <div className="space-y-2">
                {expiringContracts.slice(0, 4).map(({ tenant, daysLeft }) => (
                  <button
                    key={tenant.id}
                    type="button"
                    onClick={() => onOpenTenant(tenant.id)}
                    className="w-full rounded-xl bg-[#081224] border border-amber-400/25 px-3 py-2 flex items-center justify-between text-start hover:bg-[#132547] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{tenant.fullName}</div>
                      <div className="text-[11px] text-slate-400 truncate">{tenant.unitLabel}</div>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-lg shrink-0 ${
                        daysLeft <= 30
                          ? 'bg-rose-500/20 text-rose-200 border border-rose-400/30'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                      }`}
                    >
                      باقي {daysLeft} يوم
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {meterAnomalies.length > 0 && (
            <section className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  <span>تنبيهات استهلاك العدادات (تسريب محتمل)</span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('meters')}
                  className="text-[11px] font-bold text-rose-200 hover:underline cursor-pointer"
                >
                  العدادات
                </button>
              </div>
              <div className="space-y-2">
                {meterAnomalies.slice(0, 3).map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl bg-[#081224] border border-rose-400/25 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{m.unitLabel}</div>
                      <div className="text-[11px] text-slate-400">
                        {m.meterType === 'water' ? 'عداد مياه' : 'عداد كهرباء'} · {m.monthKey}
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-rose-300 shrink-0 tabular-nums">
                      +{m.anomalyPercent}%
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {upcomingPayAlerts.length > 0 && (
            <section className="aq-card rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#F3DC93]">
                <CalendarDays className="w-4 h-4 text-[#D4AF37]" />
                <span>التزامات وصيانة دورية قريبة</span>
              </div>
              <div className="space-y-2">
                {upcomingPayAlerts.slice(0, 4).map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => onNavigateTab(al.tab)}
                    className="w-full rounded-xl bg-[#081224] border border-slate-700/80 px-3 py-2 flex items-center justify-between gap-2 text-start hover:border-amber-400/40 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{al.title}</div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-1">
                        <Wrench className="w-3 h-3" />
                        <span>{al.kindLabel}</span>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono font-bold text-[#F3DC93] shrink-0" dir="ltr">
                      {al.dueDate}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* 11. Recent Incoming SMS Forwarder Events */}
      {smsEvents.length > 0 && (
        <section className="aq-card rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-amber-400/15 flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">
              آخر رسائل التحويل الواردة عبر SMS Forwarder
            </h2>
            <span className="text-xs text-slate-400 tabular-nums">{smsEvents.length} رسالة</span>
          </div>
          <div className="divide-y divide-slate-800">
            {smsEvents.slice(0, 4).map((ev) => (
              <div
                key={ev.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-bold text-white tabular-nums">{formatEGP(ev.amount)}</span>
                  {ev.referenceCode && (
                    <span className="font-mono text-[#F3DC93] font-bold mx-2">
                      {ev.referenceCode}
                    </span>
                  )}
                  <span className="text-slate-400 truncate block sm:inline">{ev.rawText}</span>
                </div>
                <span
                  className={`font-semibold whitespace-nowrap ${
                    ev.matchStatus === 'matched_paid'
                      ? 'text-emerald-300'
                      : ev.matchStatus === 'duplicate_tx'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                  }`}
                >
                  {ev.matchStatus === 'matched_paid'
                    ? 'مطابق ومسدد تلقائياً'
                    : ev.matchStatus === 'duplicate_tx'
                      ? 'رقم عملية مكرر (مرفوض)'
                      : ev.matchStatus === 'pending_review'
                        ? 'قيد المراجعة'
                        : 'غير مطابق'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 12. Monthly Invoices Table + Search & Filters */}
      <section className="aq-card rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-amber-400/15 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-white">
            فواتير إيجار {formatCairoMonthYear(selectedMonthKey)}
          </h2>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative">
              <Search
                className={`w-4 h-4 text-amber-300/70 absolute ${
                  isRtl ? 'right-3' : 'left-3'
                } top-1/2 -translate-y-1/2 pointer-events-none`}
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم المستأجر أو الوحدة أو كود الدفع..."
                className={`w-full sm:w-64 h-10 ${
                  isRtl ? 'pr-9 pl-3' : 'pl-9 pr-3'
                } rounded-xl aq-input text-xs sm:text-sm`}
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl overflow-x-auto">
              {(
                [
                  ['all', 'الكل'],
                  ['unpaid', 'غير مسدد'],
                  ['partial', 'جزئي'],
                  ['pending_review', 'مراجعة'],
                  ['paid', 'مسدد'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                    statusFilter === key
                      ? 'bg-[#D4AF37] text-[#071124] font-bold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredMonthInvoices.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Building2 className="w-8 h-8 text-amber-300/40 mx-auto" />
            <p className="text-sm font-medium text-slate-400">
              لا توجد فواتير مطابقة للبحث أو الشهر الحالي.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-[#081224] text-xs font-semibold text-amber-200/80 border-b border-amber-400/15">
                  <tr>
                    <th className="py-3 px-4">المستأجر</th>
                    <th className="py-3 px-4">الوحدة</th>
                    <th className="py-3 px-4">الاستحقاق</th>
                    <th className="py-3 px-4">الإيجار</th>
                    <th className="py-3 px-4">المدفوع</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredMonthInvoices.map((inv) => {
                    const meta = INVOICE_STATUS_META[inv.status];
                    const StatusIcon = meta.Icon;
                    const link = getPaymentLinkForInvoice(inv);
                    return (
                      <tr key={inv.id} className="hover:bg-[#122241]/60 transition-colors">
                        <td className="py-3.5 px-4 font-semibold text-white">
                          <button
                            type="button"
                            onClick={() => onOpenTenant(inv.tenantId)}
                            className="hover:text-[#F3DC93] cursor-pointer"
                          >
                            {inv.tenantName}
                          </button>
                        </td>
                        <td className="py-3.5 px-4 text-slate-300 text-xs">{inv.unitLabel}</td>
                        <td className="py-3.5 px-4 text-slate-300 font-mono text-xs tabular-nums">
                          {inv.dueDate}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-white tabular-nums">
                          {formatEGP(inv.amount)}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-emerald-300 tabular-nums">
                          {formatEGP(inv.paidAmount)}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.textClass}`}
                          >
                            <StatusIcon className="w-3.5 h-3.5" />
                            <span>{inv.isPrepaid ? 'مدفوع مقدماً' : meta.label}</span>
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5">
                            {inv.status === 'pending_review' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApproveReview(inv, link)}
                                  className="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500 whitespace-nowrap cursor-pointer"
                                >
                                  تأكيد الدفع
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReviewingPair({ invoice: inv, link })}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-[#132547] whitespace-nowrap cursor-pointer"
                                >
                                  مراجعة
                                </button>
                              </>
                            )}
                            {inv.status !== 'paid' && inv.status !== 'pending_review' && (
                              <button
                                type="button"
                                disabled={busyAction === `paid_${inv.id}`}
                                onClick={() => handleMarkPaid(inv)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 whitespace-nowrap cursor-pointer"
                              >
                                تم الدفع
                              </button>
                            )}
                            {inv.status !== 'paid' && (
                              <button
                                type="button"
                                onClick={() => setSelectedInvoice(inv)}
                                className="px-2.5 py-1.5 rounded-lg border border-amber-400/35 text-xs font-semibold text-[#F3DC93] hover:bg-[#132547] whitespace-nowrap cursor-pointer"
                              >
                                تسجيل دفعة
                              </button>
                            )}
                            {inv.paymentToken && (
                              <button
                                type="button"
                                onClick={() => handleCopyPayLink(inv)}
                                title="نسخ رابط الدفع"
                                className="p-1.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-[#132547] cursor-pointer"
                              >
                                {copiedInvId === inv.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                                ) : (
                                  <Link2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-800">
              {filteredMonthInvoices.map((inv) => {
                const meta = INVOICE_STATUS_META[inv.status];
                const StatusIcon = meta.Icon;
                const link = getPaymentLinkForInvoice(inv);
                return (
                  <div key={inv.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenTenant(inv.tenantId)}
                          className="text-sm font-bold text-white hover:text-[#F3DC93] cursor-pointer"
                        >
                          {inv.tenantName}
                        </button>
                        <div className="text-xs text-slate-400 mt-0.5">{inv.unitLabel}</div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${meta.textClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5" />
                        <span>{inv.isPrepaid ? 'مدفوع مقدماً' : meta.label}</span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-300 tabular-nums">
                      <span>الاستحقاق: {inv.dueDate}</span>
                      <span>
                        المدفوع {formatEGP(inv.paidAmount)} من {formatEGP(inv.amount)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {inv.status === 'pending_review' && (
                        <button
                          type="button"
                          onClick={() => handleApproveReview(inv, link)}
                          className="flex-1 h-10 rounded-xl bg-sky-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          تأكيد الدفع
                        </button>
                      )}
                      {inv.status !== 'paid' && inv.status !== 'pending_review' && (
                        <button
                          type="button"
                          onClick={() => handleMarkPaid(inv)}
                          className="flex-1 h-10 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          تم الدفع
                        </button>
                      )}
                      {inv.status !== 'paid' && (
                        <button
                          type="button"
                          onClick={() => setSelectedInvoice(inv)}
                          className="flex-1 h-10 rounded-xl aq-btn-gold text-xs cursor-pointer"
                        >
                          تسجيل دفعة
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {selectedInvoice && (
        <PaymentModal
          invoice={selectedInvoice}
          tenant={tenants.find((tn) => tn.id === selectedInvoice.tenantId) || null}
          allInvoices={invoices}
          settings={settings}
          onClose={() => setSelectedInvoice(null)}
        />
      )}

      {/* Pending Screenshot Review Modal */}
      {reviewingPair && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <div>
                <h3 className="text-base font-bold text-[#F3DC93]">مراجعة إيصال التحويل</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {reviewingPair.invoice.tenantName} ·{' '}
                  {formatCairoMonthYear(reviewingPair.invoice.monthKey)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewingPair(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {reviewingPair.link?.screenshotUrl ? (
                <img
                  src={reviewingPair.link.screenshotUrl}
                  alt="إيصال التحويل"
                  className="max-h-72 mx-auto rounded-xl border border-amber-400/25 object-contain"
                />
              ) : (
                <div className="p-4 rounded-xl bg-[#081224] text-xs text-slate-400 text-center">
                  لا توجد صورة مرفقة (مراجعة تحويل بنكي / SMS).
                </div>
              )}

              {reviewingPair.link && (
                <div className="grid grid-cols-2 gap-2.5 text-xs bg-[#081224] p-3.5 rounded-xl border border-slate-800">
                  <div>
                    <span className="text-slate-400">المبلغ المستخرج:</span>{' '}
                    <strong className="tabular-nums text-white">
                      {formatEGP(reviewingPair.link.extractedAmount)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400">رقم العملية:</span>{' '}
                    <strong className="font-mono text-[#F3DC93]" dir="ltr">
                      {reviewingPair.link.extractedTxId || '—'}
                    </strong>
                  </div>
                  <div className="col-span-2 text-sky-300">
                    {reviewingPair.link.screenshotReviewNote}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => handleApproveReview(reviewingPair.invoice, reviewingPair.link)}
                  className="flex-1 h-11 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 cursor-pointer"
                >
                  اعتماد وتأكيد الدفع
                </button>
                <button
                  type="button"
                  onClick={() => handleRejectReview(reviewingPair.invoice, reviewingPair.link)}
                  className="h-11 px-4 rounded-xl border border-rose-500/40 text-rose-300 text-sm font-semibold hover:bg-rose-500/15 cursor-pointer"
                >
                  رفض الإيصال
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick WhatsApp Batch Modal */}
      {showBatchWhatsApp && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <div>
                <h3 className="text-base font-bold text-[#F3DC93]">
                  إرسال تذكير واتساب سريع للمتأخرين ({lateInvoices.length})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  اضغط «ابعت على واتساب» أمام كل مستأجر لفتح رسالة جاهزة ورابط الدفع
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBatchWhatsApp(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 max-h-[75vh] overflow-y-auto">
              {lateInvoices.map((inv) => {
                const rem = Math.max(0, inv.amount - inv.paidAmount);
                const isSent = Boolean(sentBatchIds[inv.id]);
                return (
                  <div
                    key={inv.id}
                    className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                      isSent
                        ? 'border-emerald-400/35 bg-emerald-500/10'
                        : 'border-slate-800 bg-[#081224]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">{inv.tenantName}</div>
                      <div className="text-xs text-slate-400 truncate">
                        {inv.unitLabel} · المتبقي {formatEGP(rem)}
                      </div>
                    </div>
                    <a
                      href={buildWhatsAppLink(inv)}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setSentBatchIds((prev) => ({ ...prev, [inv.id]: true }))}
                      className={`h-9 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 ${
                        isSent
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                          : 'bg-emerald-600 text-white hover:bg-emerald-500'
                      }`}
                    >
                      {isSent ? <Check className="w-3.5 h-3.5" /> : <MessageCircle className="w-3.5 h-3.5" />}
                      <span>{isSent ? 'تم الفتح' : 'ابعت على واتساب'}</span>
                    </a>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
