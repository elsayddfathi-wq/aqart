import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  MessageCircle,
  Search,
  Table2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  Building,
  Invoice,
  OwnerSettings,
  PaymentMethod,
  Tenant,
  Unit,
} from '../types';
import {
  formatCairoDate,
  formatCairoMonthYear,
  formatEGP,
  getCairoDateParts,
} from '../utils/cairoTime';
import {
  buildPublicPaymentUrl,
  buildWhatsAppDirectUrl,
  clampMoney,
} from '../utils/validation';
import { formatArabicFirestoreError } from '../firebase';
import {
  createManualInvoice,
  markInvoicePaidManually,
  recordInvoicePayment,
  renderOwnerMessageTemplate,
} from '../services/firestoreService';

const ARABIC_MONTHS: { num: string; label: string }[] = [
  { num: '01', label: 'يناير' },
  { num: '02', label: 'فبراير' },
  { num: '03', label: 'مارس' },
  { num: '04', label: 'أبريل' },
  { num: '05', label: 'مايو' },
  { num: '06', label: 'يونيو' },
  { num: '07', label: 'يوليو' },
  { num: '08', label: 'أغسطس' },
  { num: '09', label: 'سبتمبر' },
  { num: '10', label: 'أكتوبر' },
  { num: '11', label: 'نوفمبر' },
  { num: '12', label: 'ديسمبر' },
];

const PAYMENT_METHOD_LABELS: { id: PaymentMethod; label: string }[] = [
  { id: 'instapay', label: 'إنستاباي (InstaPay)' },
  { id: 'vodafone_cash', label: 'فودافون كاش' },
  { id: 'etisalat_cash', label: 'اتصالات كاش' },
  { id: 'orange_cash', label: 'أورنج كاش' },
  { id: 'we_pay', label: 'WE Pay' },
  { id: 'bank_transfer', label: 'تحويل بنكي' },
  { id: 'cash', label: 'نقدي (كاش)' },
];

type CellDisplayStatus = 'paid' | 'partial' | 'unpaid' | 'vacant';
type StatusFilter = 'all' | 'paid' | 'unpaid' | 'partial';

interface GridCellData {
  tenant: Tenant;
  monthKey: string;
  monthLabel: string;
  invoice: Invoice | null;
  inContract: boolean;
  isFutureMonth: boolean;
  beforeContract: boolean;
  rawStatus: CellDisplayStatus;
  visible: boolean;
  expected: number;
  collected: number;
  remaining: number;
  isPendingReview: boolean;
  isPrepaid: boolean;
}

interface TenantGridRow {
  tenant: Tenant;
  buildingName: string;
  unitNumber: string;
  cells: GridCellData[];
  rowPaid: number;
  rowRemaining: number;
  rowExpected: number;
}

interface CollectionGridViewProps {
  ownerId: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  onOpenTenant: (tenantId: string) => void;
}

function formatCompactMoney(val: number): string {
  return new Intl.NumberFormat('ar-EG-u-nu-latn', {
    numberingSystem: 'latn',
    maximumFractionDigits: 0,
  }).format(Math.round(val || 0));
}

export const CollectionGridView: React.FC<CollectionGridViewProps> = ({
  ownerId,
  settings,
  buildings,
  units,
  tenants,
  invoices,
  onOpenTenant,
}) => {
  const { year: currentYear, monthKey: currentMonthKey } = getCairoDateParts();

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState<string>('');
  const [toastMsg, setToastMsg] = useState<string>('');
  const [exporting, setExporting] = useState(false);

  // Quick Action Modal State
  const [activeCell, setActiveCell] = useState<{ tenantId: string; monthKey: string } | null>(
    null
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('instapay');
  const [partialAmount, setPartialAmount] = useState<string>('');
  const [partialNote, setPartialNote] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [panelError, setPanelError] = useState<string>('');

  const availableYears = useMemo(() => {
    const yearSet = new Set<number>([currentYear - 1, currentYear, currentYear + 1]);
    invoices.forEach((inv) => {
      const y = Number((inv.monthKey || '').slice(0, 4));
      if (Number.isFinite(y) && y > 2000) yearSet.add(y);
    });
    tenants.forEach((t) => {
      const sy = Number((t.contractStart || '').slice(0, 4));
      const ey = Number((t.contractEnd || '').slice(0, 4));
      if (Number.isFinite(sy) && sy > 2000) yearSet.add(sy);
      if (Number.isFinite(ey) && ey > 2000) yearSet.add(ey);
    });
    return Array.from(yearSet).sort((a, b) => b - a);
  }, [currentYear, invoices, tenants]);

  const buildingMap = useMemo(() => {
    const m = new Map<string, Building>();
    buildings.forEach((b) => m.set(b.id, b));
    return m;
  }, [buildings]);

  const unitMap = useMemo(() => {
    const m = new Map<string, Unit>();
    units.forEach((u) => m.set(u.id, u));
    return m;
  }, [units]);

  const invoiceLookup = useMemo(() => {
    const m = new Map<string, Invoice>();
    invoices.forEach((inv) => {
      m.set(`${inv.tenantId}_${inv.monthKey}`, inv);
    });
    return m;
  }, [invoices]);

  const monthKeys = useMemo(
    () =>
      ARABIC_MONTHS.map((m) => ({
        monthKey: `${selectedYear}-${m.num}`,
        label: m.label,
      })),
    [selectedYear]
  );

  const gridRows: TenantGridRow[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    const yearStr = String(selectedYear);

    const eligibleTenants = tenants.filter((t) => {
      if (selectedBuildingId !== 'all' && t.buildingId !== selectedBuildingId) return false;

      if (t.status !== 'active') {
        const hasYearInvoice = invoices.some(
          (inv) => inv.tenantId === t.id && inv.monthKey.startsWith(`${yearStr}-`)
        );
        if (!hasYearInvoice) return false;
      }

      if (q) {
        const bName = buildingMap.get(t.buildingId)?.name || '';
        const uNum = unitMap.get(t.unitId)?.unitNumber || '';
        const haystack = `${t.fullName} ${t.unitLabel} ${bName} ${uNum}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sortedTenants = [...eligibleTenants].sort((a, b) => {
      const bA = buildingMap.get(a.buildingId)?.name || '';
      const bB = buildingMap.get(b.buildingId)?.name || '';
      if (bA !== bB) return bA.localeCompare(bB, 'ar');
      return a.fullName.localeCompare(b.fullName, 'ar');
    });

    const rows: TenantGridRow[] = [];

    for (const t of sortedTenants) {
      const bName = buildingMap.get(t.buildingId)?.name || 'عقار';
      const uNum = unitMap.get(t.unitId)?.unitNumber || t.unitLabel;
      const startMonth = t.contractStart ? t.contractStart.slice(0, 7) : '';
      const endMonth = t.contractEnd ? t.contractEnd.slice(0, 7) : '';
      const archivedMonth =
        t.status === 'archived' && t.archivedAt ? t.archivedAt.slice(0, 7) : '';

      const cells: GridCellData[] = monthKeys.map(({ monthKey, label }) => {
        const inv = invoiceLookup.get(`${t.id}_${monthKey}`) || null;
        const inContract =
          (!startMonth || monthKey >= startMonth) &&
          (!endMonth || monthKey <= endMonth) &&
          (!archivedMonth || monthKey <= archivedMonth);
        const beforeContract = Boolean(startMonth) && monthKey < startMonth;
        const isFutureMonth = monthKey > currentMonthKey;

        let rawStatus: CellDisplayStatus = 'vacant';
        let expected = 0;
        let collected = 0;
        let remaining = 0;
        let isPendingReview = false;
        let isPrepaid = false;

        if (inv) {
          expected = clampMoney(inv.amount);
          collected = clampMoney(inv.paidAmount);
          remaining = Math.max(0, expected - collected);
          isPendingReview = inv.status === 'pending_review';
          isPrepaid = inv.isPrepaid;

          if (inv.status === 'paid' || (expected > 0 && remaining === 0)) {
            rawStatus = 'paid';
          } else if (inv.status === 'partial' || (collected > 0 && remaining > 0)) {
            rawStatus = 'partial';
          } else {
            rawStatus = 'unpaid';
          }
        } else if (inContract && !isFutureMonth && t.status === 'active') {
          expected = clampMoney(t.monthlyRent);
          if (t.prepaidUntilMonth && t.prepaidUntilMonth >= monthKey) {
            rawStatus = 'paid';
            collected = expected;
            remaining = 0;
            isPrepaid = true;
          } else {
            rawStatus = 'unpaid';
            collected = 0;
            remaining = expected;
          }
        }

        const visible = statusFilter === 'all' || rawStatus === statusFilter;

        return {
          tenant: t,
          monthKey,
          monthLabel: label,
          invoice: inv,
          inContract,
          isFutureMonth,
          beforeContract,
          rawStatus,
          visible,
          expected: visible ? expected : 0,
          collected: visible ? collected : 0,
          remaining: visible ? remaining : 0,
          isPendingReview,
          isPrepaid,
        };
      });

      if (statusFilter !== 'all' && !cells.some((c) => c.visible)) {
        continue;
      }

      const rowExpected = cells.reduce((s, c) => s + c.expected, 0);
      const rowPaid = cells.reduce((s, c) => s + c.collected, 0);
      const rowRemaining = cells.reduce((s, c) => s + c.remaining, 0);

      rows.push({
        tenant: t,
        buildingName: bName,
        unitNumber: uNum,
        cells,
        rowPaid,
        rowRemaining,
        rowExpected,
      });
    }

    return rows;
  }, [
    tenants,
    invoices,
    selectedYear,
    selectedBuildingId,
    statusFilter,
    search,
    buildingMap,
    unitMap,
    monthKeys,
    invoiceLookup,
    currentMonthKey,
  ]);

  const monthTotals = useMemo(() => {
    return monthKeys.map((m, idx) => {
      let expected = 0;
      let collected = 0;
      let remaining = 0;
      gridRows.forEach((row) => {
        const cell = row.cells[idx];
        if (cell) {
          expected += cell.expected;
          collected += cell.collected;
          remaining += cell.remaining;
        }
      });
      return {
        monthKey: m.monthKey,
        label: m.label,
        expected,
        collected,
        remaining,
      };
    });
  }, [monthKeys, gridRows]);

  const grandTotals = useMemo(() => {
    return monthTotals.reduce(
      (acc, m) => ({
        expected: acc.expected + m.expected,
        collected: acc.collected + m.collected,
        remaining: acc.remaining + m.remaining,
      }),
      { expected: 0, collected: 0, remaining: 0 }
    );
  }, [monthTotals]);

  const selectedCellData: GridCellData | null = useMemo(() => {
    if (!activeCell) return null;
    for (const row of gridRows) {
      if (row.tenant.id === activeCell.tenantId) {
        const found = row.cells.find((c) => c.monthKey === activeCell.monthKey);
        if (found) return found;
      }
    }
    return null;
  }, [activeCell, gridRows]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 4000);
  };

  const openCellPanel = (cell: GridCellData) => {
    if (!cell.invoice && (!cell.inContract || cell.tenant.status !== 'active')) {
      return;
    }
    const baseRemaining = cell.invoice
      ? Math.max(0, cell.invoice.amount - cell.invoice.paidAmount)
      : clampMoney(cell.tenant.monthlyRent);
    setActiveCell({ tenantId: cell.tenant.id, monthKey: cell.monthKey });
    setPartialAmount(baseRemaining > 0 ? String(Math.round(baseRemaining / 2) || baseRemaining) : '');
    setPartialNote('');
    setPanelError('');
  };

  const ensureInvoiceForActiveCell = async (cell: GridCellData): Promise<Invoice> => {
    if (cell.invoice) return cell.invoice;
    return createManualInvoice({
      ownerId,
      tenant: cell.tenant,
      monthKey: cell.monthKey,
      settings,
    });
  };

  const handleMarkPaid = async () => {
    if (!selectedCellData) return;
    setSubmitting(true);
    setPanelError('');
    try {
      const inv = await ensureInvoiceForActiveCell(selectedCellData);
      if (inv.status === 'paid') {
        showToast('هذه الفاتورة مسددة بالكامل بالفعل.');
        setActiveCell(null);
        return;
      }
      await markInvoicePaidManually({
        invoice: inv,
        method: paymentMethod,
        tenantPhone: selectedCellData.tenant.phone,
        settings,
      });
      showToast(
        `تم تسجيل سداد إيجار ${selectedCellData.tenant.fullName} لشهر ${formatCairoMonthYear(selectedCellData.monthKey)}.`
      );
      setActiveCell(null);
    } catch (err) {
      setPanelError(err ? formatArabicFirestoreError(err) : 'تعذر تسجيل السداد.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordPartial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCellData) return;
    const amt = Number(partialAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setPanelError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    setSubmitting(true);
    setPanelError('');
    try {
      const inv = await ensureInvoiceForActiveCell(selectedCellData);
      await recordInvoicePayment({
        invoice: inv,
        paymentAmount: amt,
        method: paymentMethod,
        reference: 'GRID-PARTIAL',
        note: partialNote.trim() || 'دفعة جزئية من كشف التحصيل',
        date: getCairoDateParts().isoDate,
        tenantPhone: selectedCellData.tenant.phone,
        settings,
      });
      showToast(
        `تم تسجيل دفعة بمبلغ ${formatEGP(amt)} للمستأجر ${selectedCellData.tenant.fullName}.`
      );
      setActiveCell(null);
    } catch (err) {
      setPanelError(err ? formatArabicFirestoreError(err) : 'تعذر تسجيل الدفعة الجزئية.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGeneratePaymentLink = async () => {
    if (!selectedCellData || selectedCellData.invoice) return;
    setSubmitting(true);
    setPanelError('');
    try {
      await ensureInvoiceForActiveCell(selectedCellData);
      showToast('تم إنشاء فاتورة الشهر ورابط الدفع المباشر بنجاح.');
    } catch (err) {
      setPanelError(err ? formatArabicFirestoreError(err) : 'تعذر إنشاء رابط الدفع.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeWhatsAppHref = useMemo(() => {
    if (!selectedCellData) return '';
    const { tenant, invoice, monthKey } = selectedCellData;
    const dueAmt = invoice
      ? Math.max(0, invoice.amount - invoice.paidAmount) || invoice.amount
      : clampMoney(tenant.monthlyRent);
    if (invoice?.paymentToken) {
      const text = renderOwnerMessageTemplate({
        settings,
        tenantName: tenant.fullName,
        unitLabel: tenant.unitLabel,
        monthKey,
        amount: dueAmt,
        paymentToken: invoice.paymentToken,
        refCode: tenant.paymentRefCode,
      });
      return buildWhatsAppDirectUrl(tenant.phone, text);
    }
    const instapayInfo = settings?.instapayIpa
      ? `\nإنستاباي: ${settings.instapayIpa}`
      : '';
    const text = [
      `أهلاً أ/ ${tenant.fullName}،`,
      `تذكير بإيجار ${tenant.unitLabel} عن شهر ${formatCairoMonthYear(monthKey)} بقيمة ${Math.round(dueAmt)} ج.م.`,
      `كود المرجع للتحويل: ${tenant.paymentRefCode}${instapayInfo}`,
      'شكراً لالتزامك.',
    ].join('\n');
    return buildWhatsAppDirectUrl(tenant.phone, text);
  }, [selectedCellData, settings]);

  const formatCellForExport = (cell: GridCellData): string => {
    if (!cell.visible) return '—';
    if (cell.rawStatus === 'vacant') {
      if (cell.inContract && cell.isFutureMonth) return 'قادم';
      return cell.beforeContract ? 'لا يوجد عقد' : '—';
    }
    if (cell.rawStatus === 'paid') {
      return `${Math.round(cell.collected)} (مدفوع)`;
    }
    if (cell.rawStatus === 'partial') {
      return `${Math.round(cell.collected)} (متبقي ${Math.round(cell.remaining)})`;
    }
    return `${Math.round(cell.remaining)} (غير مدفوع)`;
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const header = [
        'المستأجر',
        'العمارة',
        'الوحدة',
        ...monthKeys.map((m) => `${m.label} ${selectedYear}`),
        'إجمالي المدفوع',
        'إجمالي المتبقي',
      ];

      const bodyRows = gridRows.map((row) => [
        row.tenant.status === 'archived'
          ? `${row.tenant.fullName} (مؤرشف)`
          : row.tenant.fullName,
        row.buildingName,
        row.unitNumber,
        ...row.cells.map((c) => formatCellForExport(c)),
        Math.round(row.rowPaid),
        Math.round(row.rowRemaining),
      ]);

      const expectedRow = [
        'إجمالي المتوقع',
        '',
        '',
        ...monthTotals.map((m) => Math.round(m.expected)),
        Math.round(grandTotals.expected),
        '',
      ];
      const collectedRow = [
        'إجمالي المحصل',
        '',
        '',
        ...monthTotals.map((m) => Math.round(m.collected)),
        Math.round(grandTotals.collected),
        '',
      ];
      const remainingRow = [
        'إجمالي المتبقي',
        '',
        '',
        ...monthTotals.map((m) => Math.round(m.remaining)),
        '',
        Math.round(grandTotals.remaining),
      ];

      const aoa = [header, ...bodyRows, [], expectedRow, collectedRow, remainingRow];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!views'] = [{ rightToLeft: true }];
      ws['!cols'] = [
        { wch: 24 },
        { wch: 18 },
        { wch: 14 },
        ...monthKeys.map(() => ({ wch: 16 })),
        { wch: 16 },
        { wch: 16 },
      ];

      if (bodyRows.length > 0) {
        const lastCol = XLSX.utils.encode_col(header.length - 1);
        ws['!autofilter'] = { ref: `A1:${lastCol}${bodyRows.length + 1}` };
      }

      const wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };
      XLSX.utils.book_append_sheet(wb, ws, `كشف التحصيل ${selectedYear}`);
      XLSX.writeFile(wb, `aqarati-collection-grid-${selectedYear}.xlsx`);
      showToast(`تم تصدير كشف التحصيل لسنة ${selectedYear} بنجاح.`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Excel Export */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Table2 className="w-5 h-5 text-[#D4AF37] shrink-0" />
            <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
              كشف التحصيل السنوي
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            جدول متابعة تحصيل الإيجارات على مدار ١٢ شهراً — اضغط على أي خانة لتسجيل الدفع أو إرسال تذكير واتساب
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportExcel}
          disabled={exporting}
          className="h-11 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>{exporting ? 'جاري التصدير...' : 'تصدير Excel'}</span>
        </button>
      </div>

      {toastMsg && (
        <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-200">
          {toastMsg}
        </div>
      )}

      {/* Grand Totals Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="aq-card rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-400">
            الإجمالي المتوقع ({selectedYear})
          </div>
          <div className="mt-1 text-base sm:text-xl font-bold font-display text-white tabular-nums">
            {formatEGP(grandTotals.expected)}
          </div>
        </div>
        <div className="aq-card rounded-2xl border-emerald-400/35 p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-emerald-300">
            إجمالي المحصل
          </div>
          <div className="mt-1 text-base sm:text-xl font-bold font-display text-emerald-300 tabular-nums">
            {formatEGP(grandTotals.collected)}
          </div>
        </div>
        <div className="aq-card rounded-2xl border-rose-400/35 p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-rose-300">
            إجمالي المتبقي
          </div>
          <div className="mt-1 text-base sm:text-xl font-bold font-display text-rose-300 tabular-nums">
            {formatEGP(grandTotals.remaining)}
          </div>
        </div>
      </div>

      {/* Filters Bar */}
      <section className="aq-card rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم المستأجر أو الوحدة..."
              className="aq-input w-full h-10 pr-9 pl-3 rounded-xl text-xs sm:text-sm"
            />
          </div>

          <select
            value={selectedBuildingId}
            onChange={(e) => setSelectedBuildingId(e.target.value)}
            aria-label="تصفية حسب العمارة"
            className="aq-input h-10 px-3 rounded-xl text-xs sm:text-sm"
          >
            <option value="all">كل العمارات</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            aria-label="تصفية حسب السنة"
            className="aq-input h-10 px-3 rounded-xl text-xs sm:text-sm font-mono"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                سنة {y}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5">
            <Filter className="w-4 h-4 text-[#D4AF37] shrink-0 hidden sm:block" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              aria-label="تصفية حسب الحالة"
              className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
            >
              <option value="all">كل الحالات</option>
              <option value="paid">مدفوع بالكامل (أخضر)</option>
              <option value="partial">مدفوع جزئياً (أصفر)</option>
              <option value="unpaid">غير مدفوع (أحمر)</option>
            </select>
          </div>
        </div>

        {/* Color Legend */}
        <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] font-semibold text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-emerald-500/30 border border-emerald-400/60 inline-block" />
            مدفوع
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-amber-500/30 border border-amber-400/60 inline-block" />
            مدفوع جزئياً (يظهر المتبقي)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-rose-500/30 border border-rose-400/60 inline-block" />
            غير مدفوع
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#081224] border border-slate-600 inline-block" />
            — (شاغر / خارج العقد) / قادم
          </span>
        </div>
      </section>

      {/* Excel-Style Grid Table */}
      {gridRows.length === 0 ? (
        <div className="aq-card rounded-2xl p-10 text-center space-y-2">
          <Table2 className="w-9 h-9 text-slate-500 mx-auto" />
          <p className="text-sm font-bold text-white">
            لا توجد سجلات مطابقة للفلاتر المحددة
          </p>
          <p className="text-xs text-slate-400">
            أضف مستأجرين أو جرّب تغيير السنة أو العمارة أو حالة الفلترة.
          </p>
        </div>
      ) : (
        <section className="aq-card rounded-2xl overflow-hidden">
          <div className="overflow-auto max-h-[68vh] relative" dir="rtl">
            <table className="w-full border-collapse text-xs text-right min-w-[1260px]">
              <thead>
                <tr className="bg-[#081224] text-slate-200 border-b border-[rgba(212,175,55,0.25)]">
                  <th className="sticky right-0 top-0 z-30 bg-[#0B172F] px-3.5 py-3 font-bold min-w-[180px] sm:min-w-[210px] border-l border-[rgba(212,175,55,0.2)] text-[#F3DC93] shadow-[-4px_0_12px_-4px_rgba(2,6,18,0.85)]">
                    المستأجر / العقار / الوحدة
                  </th>
                  {monthKeys.map((m) => (
                    <th
                      key={m.monthKey}
                      className={`sticky top-0 z-20 px-2 py-3 font-bold text-center min-w-[92px] border-l border-slate-800/80 ${
                        m.monthKey === currentMonthKey
                          ? 'bg-[#17284B] text-[#F3DC93]'
                          : 'bg-[#081224] text-slate-300'
                      }`}
                    >
                      <div>{m.label}</div>
                      <div className="text-[10px] font-normal text-slate-400 font-mono">
                        {selectedYear}
                      </div>
                    </th>
                  ))}
                  <th className="sticky top-0 z-20 bg-[#0A2226] text-emerald-300 px-3 py-3 font-bold text-center min-w-[100px] border-l border-slate-800/80">
                    إجمالي المدفوع
                  </th>
                  <th className="sticky top-0 z-20 bg-[#240F1C] text-rose-300 px-3 py-3 font-bold text-center min-w-[100px]">
                    إجمالي المتبقي
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-800/70">
                {gridRows.map((row) => (
                  <tr key={row.tenant.id} className="hover:bg-[#11203D]/60 transition-colors">
                    {/* Sticky First Column (RTL right edge) */}
                    <td className="sticky right-0 z-10 bg-[#0B172F] px-3.5 py-2.5 border-l border-[rgba(212,175,55,0.2)] shadow-[-4px_0_12px_-4px_rgba(2,6,18,0.85)]">
                      <button
                        type="button"
                        onClick={() => onOpenTenant(row.tenant.id)}
                        className="text-right block w-full group cursor-pointer"
                      >
                        <div className="font-bold text-white group-hover:text-[#F3DC93] truncate max-w-[190px]">
                          {row.tenant.fullName}
                          {row.tenant.status === 'archived' && (
                            <span className="mr-1 text-[10px] font-normal text-slate-400">
                              (مؤرشف)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate max-w-[190px] mt-0.5">
                          {row.buildingName} · {row.unitNumber}
                        </div>
                      </button>
                    </td>

                    {/* 12 Month Cells */}
                    {row.cells.map((cell) => {
                      const canTap =
                        Boolean(cell.invoice) ||
                        (cell.inContract && cell.tenant.status === 'active');

                      if (!cell.visible) {
                        return (
                          <td
                            key={cell.monthKey}
                            className="p-1.5 border-l border-slate-800/70 bg-[#081224]/60 text-center"
                          >
                            <div className="h-12 rounded-lg border border-slate-800 bg-[#081224] text-slate-600 flex items-center justify-center">
                              —
                            </div>
                          </td>
                        );
                      }

                      if (cell.rawStatus === 'vacant') {
                        return (
                          <td
                            key={cell.monthKey}
                            className="p-1.5 border-l border-slate-800/70 text-center"
                          >
                            {canTap ? (
                              <button
                                type="button"
                                onClick={() => openCellPanel(cell)}
                                title="شهر قادم ضمن العقد — اضغط للتسجيل المبكر"
                                className="w-full h-12 rounded-lg border border-slate-700/70 bg-[#081224] text-slate-300 hover:bg-[#11203D] hover:border-[rgba(212,175,55,0.4)] flex flex-col items-center justify-center px-1 cursor-pointer transition-colors"
                              >
                                <span className="text-[10px] font-semibold text-[#F3DC93]">قادم</span>
                                <span className="text-[10px] tabular-nums">
                                  {formatCompactMoney(cell.tenant.monthlyRent)}
                                </span>
                              </button>
                            ) : (
                              <div className={`w-full h-12 rounded-lg border border-slate-800/80 bg-[#081224]/60 flex items-center justify-center px-1 text-center ${cell.beforeContract ? 'text-[10px] text-slate-500' : 'text-sm text-slate-500 font-mono'}`}>
                                {cell.beforeContract ? 'لا يوجد عقد' : '—'}
                              </div>
                            )}
                          </td>
                        );
                      }

                      const colorClass =
                        cell.rawStatus === 'paid'
                          ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                          : cell.rawStatus === 'partial'
                            ? 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                            : 'border-rose-400/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25';

                      return (
                        <td
                          key={cell.monthKey}
                          className="p-1.5 border-l border-slate-800/70 text-center"
                        >
                          <button
                            type="button"
                            onClick={() => openCellPanel(cell)}
                            className={`w-full h-12 rounded-lg border px-1.5 flex flex-col items-center justify-center cursor-pointer transition-colors ${colorClass}`}
                          >
                            {cell.rawStatus === 'paid' && (
                              <>
                                <span className="font-bold tabular-nums text-[11px] sm:text-xs text-white">
                                  {formatCompactMoney(cell.collected)}
                                </span>
                                <span className="text-[10px] text-emerald-300 font-semibold">
                                  {cell.isPrepaid ? 'مقدم' : 'مدفوع'}
                                </span>
                              </>
                            )}
                            {cell.rawStatus === 'partial' && (
                              <>
                                <span className="font-bold tabular-nums text-[11px] sm:text-xs text-white">
                                  {formatCompactMoney(cell.collected)}
                                </span>
                                <span className="text-[10px] text-amber-300 font-semibold tabular-nums">
                                  متبقي {formatCompactMoney(cell.remaining)}
                                </span>
                              </>
                            )}
                            {cell.rawStatus === 'unpaid' && (
                              <>
                                <span className="font-bold tabular-nums text-[11px] sm:text-xs text-white">
                                  {formatCompactMoney(cell.remaining)}
                                </span>
                                <span className="text-[10px] text-rose-300 font-semibold">
                                  {cell.isPendingReview ? 'مراجعة' : 'غير مدفوع'}
                                </span>
                              </>
                            )}
                          </button>
                        </td>
                      );
                    })}

                    {/* Row Totals */}
                    <td className="px-3 py-2.5 border-l border-slate-800/70 bg-emerald-500/10 text-center font-bold text-emerald-300 tabular-nums">
                      {formatCompactMoney(row.rowPaid)} ج.م
                    </td>
                    <td className="px-3 py-2.5 bg-rose-500/10 text-center font-bold text-rose-300 tabular-nums">
                      {formatCompactMoney(row.rowRemaining)} ج.م
                    </td>
                  </tr>
                ))}
              </tbody>

              {/* Column Totals & Grand Total */}
              <tfoot className="border-t-2 border-[rgba(212,175,55,0.3)] font-bold">
                <tr className="bg-[#081224] text-slate-200 border-b border-slate-800">
                  <td className="sticky right-0 z-10 bg-[#0B172F] px-3.5 py-2.5 border-l border-[rgba(212,175,55,0.2)] text-[#F3DC93] shadow-[-4px_0_12px_-4px_rgba(2,6,18,0.85)]">
                    إجمالي المتوقع الشهري
                  </td>
                  {monthTotals.map((mt) => (
                    <td
                      key={mt.monthKey}
                      className="px-2 py-2.5 text-center border-l border-slate-800 tabular-nums"
                    >
                      {formatCompactMoney(mt.expected)}
                    </td>
                  ))}
                  <td
                    colSpan={2}
                    className="px-3 py-2.5 text-center bg-[#0D1930] text-[#F3DC93] tabular-nums"
                  >
                    الإجمالي العام المتوقع: {formatEGP(grandTotals.expected)}
                  </td>
                </tr>

                <tr className="bg-[#091D23] text-emerald-300 border-b border-slate-800">
                  <td className="sticky right-0 z-10 bg-[#0A2226] px-3.5 py-2.5 border-l border-[rgba(212,175,55,0.2)] shadow-[-4px_0_12px_-4px_rgba(2,6,18,0.85)]">
                    إجمالي المحصل الشهري
                  </td>
                  {monthTotals.map((mt) => (
                    <td
                      key={mt.monthKey}
                      className="px-2 py-2.5 text-center border-l border-slate-800 tabular-nums"
                    >
                      {formatCompactMoney(mt.collected)}
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-center border-l border-slate-800 bg-emerald-500/20 text-emerald-200 tabular-nums">
                    {formatEGP(grandTotals.collected)}
                  </td>
                  <td className="px-3 py-2.5 text-center bg-[#081224] text-slate-600">—</td>
                </tr>

                <tr className="bg-[#1F0F1B] text-rose-300">
                  <td className="sticky right-0 z-10 bg-[#240F1C] px-3.5 py-2.5 border-l border-[rgba(212,175,55,0.2)] shadow-[-4px_0_12px_-4px_rgba(2,6,18,0.85)]">
                    إجمالي المتبقي الشهري
                  </td>
                  {monthTotals.map((mt) => (
                    <td
                      key={mt.monthKey}
                      className="px-2 py-2.5 text-center border-l border-slate-800 tabular-nums"
                    >
                      {formatCompactMoney(mt.remaining)}
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-center border-l border-slate-800 bg-[#081224] text-slate-600">
                    —
                  </td>
                  <td className="px-3 py-2.5 text-center bg-rose-500/20 text-rose-200 tabular-nums">
                    {formatEGP(grandTotals.remaining)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {/* Quick Action Panel (Modal / Mobile Sheet) */}
      {selectedCellData && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActiveCell(null)}
        >
          <div
            className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] overflow-hidden max-h-[90vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[rgba(212,175,55,0.2)]">
              <div>
                <h3 className="text-base font-bold text-[#F3DC93]">
                  {selectedCellData.tenant.fullName}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {selectedCellData.tenant.unitLabel} ·{' '}
                  {formatCairoMonthYear(selectedCellData.monthKey)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveCell(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {(() => {
                const expectedAmt = selectedCellData.invoice
                  ? selectedCellData.invoice.amount
                  : clampMoney(selectedCellData.tenant.monthlyRent);
                const paidAmt = selectedCellData.invoice
                  ? selectedCellData.invoice.paidAmount
                  : 0;
                const remAmt = Math.max(0, expectedAmt - paidAmt);

                return (
                  <>
                    <div className="grid grid-cols-3 gap-2.5 text-center">
                      <div className="rounded-xl border border-slate-700/70 bg-[#081224] p-2.5">
                        <div className="text-[11px] text-slate-400">المستحق</div>
                        <div className="text-sm font-bold text-white tabular-nums mt-0.5">
                          {formatEGP(expectedAmt)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-2.5">
                        <div className="text-[11px] text-emerald-300">المدفوع</div>
                        <div className="text-sm font-bold text-emerald-200 tabular-nums mt-0.5">
                          {formatEGP(paidAmt)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-2.5">
                        <div className="text-[11px] text-rose-300">المتبقي</div>
                        <div className="text-sm font-bold text-rose-200 tabular-nums mt-0.5">
                          {formatEGP(remAmt)}
                        </div>
                      </div>
                    </div>

                    {panelError && (
                      <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3 text-xs text-rose-200">
                        {panelError}
                      </div>
                    )}

                    {remAmt > 0 ? (
                      <>
                        <div>
                          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                            طريقة الدفع
                          </label>
                          <select
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                            className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                          >
                            {PAYMENT_METHOD_LABELS.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleMarkPaid}
                          className="w-full h-11 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-500 disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {submitting
                              ? 'جاري الحفظ...'
                              : `تسجيل السداد بالكامل (${formatEGP(remAmt)})`}
                          </span>
                        </button>

                        <form
                          onSubmit={handleRecordPartial}
                          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 space-y-2.5"
                        >
                          <div className="text-xs font-bold text-amber-200">
                            أو تسجيل دفعة جزئية
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="number"
                              min="1"
                              max={remAmt}
                              step="0.01"
                              dir="ltr"
                              required
                              value={partialAmount}
                              onChange={(e) => setPartialAmount(e.target.value)}
                              placeholder="المبلغ المدفوع"
                              className="aq-input h-10 px-3 rounded-xl text-sm font-mono text-left"
                            />
                            <input
                              type="text"
                              value={partialNote}
                              onChange={(e) => setPartialNote(e.target.value)}
                              placeholder="ملاحظة (اختياري)"
                              className="aq-input h-10 px-3 rounded-xl text-xs sm:text-sm"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={submitting}
                            className="w-full h-10 rounded-xl bg-amber-500 text-slate-950 text-xs sm:text-sm font-bold hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
                          >
                            حفظ الدفعة الجزئية
                          </button>
                        </form>
                      </>
                    ) : (
                      <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-3.5 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-200">
                          <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                          <span>تم سداد هذا الشهر بالكامل</span>
                        </div>
                        {selectedCellData.invoice?.payments &&
                          selectedCellData.invoice.payments.length > 0 && (
                            <div className="space-y-1 text-[11px] text-emerald-200/90">
                              {selectedCellData.invoice.payments.map((p) => (
                                <div key={p.id} className="flex justify-between">
                                  <span>
                                    {formatCairoDate(p.date)} · {p.note || p.method}
                                  </span>
                                  <span className="font-bold tabular-nums">
                                    {formatEGP(p.amount)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                      </div>
                    )}

                    {/* WhatsApp Reminder & Payment Link */}
                    <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2">
                      {activeWhatsAppHref ? (
                        <a
                          href={activeWhatsAppHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-w-[180px] h-11 px-4 rounded-xl bg-[#16A34A] text-white text-xs sm:text-sm font-bold hover:bg-[#15803D] inline-flex items-center justify-center gap-2"
                        >
                          <MessageCircle className="w-4 h-4" />
                          <span>ابعت تذكير على واتساب</span>
                        </a>
                      ) : (
                        <div className="flex-1 text-xs text-slate-400 py-2">
                          لا يوجد رقم واتساب مسجل لهذا المستأجر.
                        </div>
                      )}

                      {selectedCellData.invoice?.paymentToken ? (
                        <a
                          href={buildPublicPaymentUrl(selectedCellData.invoice.paymentToken)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-11 px-3.5 rounded-xl border border-slate-700 bg-[#081224] text-slate-200 hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>رابط الدفع</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={handleGeneratePaymentLink}
                          className="h-11 px-3.5 rounded-xl border border-[rgba(212,175,55,0.45)] text-[#F3DC93] hover:bg-[rgba(212,175,55,0.1)] text-xs font-semibold cursor-pointer"
                        >
                          إنشاء رابط الدفع
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          const tId = selectedCellData.tenant.id;
                          setActiveCell(null);
                          onOpenTenant(tId);
                        }}
                        className="h-11 px-3.5 rounded-xl border border-slate-700 bg-[#081224] text-slate-200 hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <UserCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span>ملف المستأجر</span>
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
