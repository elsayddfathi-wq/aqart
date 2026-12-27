import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  FileSpreadsheet,
  Printer,
  TrendingUp,
} from 'lucide-react';
import {
  Building,
  Invoice,
  MaintenanceRequest,
  OwnerObligation,
  Tenant,
  Unit,
} from '../types';
import {
  formatCairoMonthYear,
  getCairoDateParts,
  getCairoOffsetMonthKey,
  isInvoiceOverdue,
} from '../utils/cairoTime';
import {
  DEFAULT_CURRENCY_CODE,
  DEFAULT_LOCALE,
  formatMarketCurrency,
  getCurrencyShortLabel,
} from '../utils/localeConfig';
import { buildFinancialReportWorkbook } from '../utils/excelExport';

interface ReportsViewProps {
  ownerName: string;
  currencyCode?: string;
  locale?: string;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  obligations: OwnerObligation[];
  maintenanceRequests: MaintenanceRequest[];
  onOpenTenant: (tenantId: string) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  ownerName,
  currencyCode = DEFAULT_CURRENCY_CODE,
  locale = DEFAULT_LOCALE,
  buildings,
  units,
  tenants,
  invoices,
  obligations,
  maintenanceRequests,
  onOpenTenant,
}) => {
  const formatMoney = (amount: number) => formatMarketCurrency(amount, currencyCode, locale);
  const currencyShort = getCurrencyShortLabel(currencyCode);
  const { monthKey: currentMonthKey, isoDate } = getCairoDateParts();
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey);
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('all');

  const buildingRows = useMemo(() => {
    const targetBuildings =
      selectedBuildingId === 'all'
        ? buildings
        : buildings.filter((b) => b.id === selectedBuildingId);

    return targetBuildings.map((b) => {
      const bInvs = invoices.filter(
        (inv) => inv.buildingId === b.id && inv.monthKey === selectedMonth
      );
      const expected = bInvs.reduce((s, i) => s + i.amount, 0);
      const income = bInvs.reduce((s, i) => s + i.paidAmount, 0);
      const rate = expected > 0 ? Math.round((income / expected) * 100) : 0;

      const staffCost = (b.staff || []).reduce((s, st) => s + (st.monthlySalary || 0), 0);
      const elecCost = b.electricityBillMonth === selectedMonth ? b.electricityBillAmount || 0 : 0;
      const waterCost = b.waterBillMonth === selectedMonth ? b.waterBillAmount || 0 : 0;
      const miscExpenses = (b.expenses || [])
        .filter((e) => e.date.startsWith(selectedMonth))
        .reduce((s, e) => s + (e.amount || 0), 0);
      const maintCost = maintenanceRequests
        .filter((m) => {
          if (m.buildingId !== b.id || !(m.cost > 0)) return false;
          const ts = m.createdAt as { toDate?: () => Date; seconds?: number } | string | undefined;
          let dateObj: Date | null = null;
          if (ts && typeof ts === 'object' && typeof ts.toDate === 'function') {
            dateObj = ts.toDate();
          } else if (ts && typeof ts === 'object' && typeof ts.seconds === 'number') {
            dateObj = new Date(ts.seconds * 1000);
          } else if (typeof ts === 'string' && ts.length >= 7) {
            const parsed = new Date(ts);
            if (!Number.isNaN(parsed.getTime())) dateObj = parsed;
          }
          if (!dateObj) return selectedMonth === currentMonthKey;
          return getCairoDateParts(dateObj).monthKey === selectedMonth;
        })
        .reduce((s, m) => s + m.cost, 0);
      const obCost = obligations
        .filter((o) => o.buildingId === b.id && o.dueDate.startsWith(selectedMonth))
        .reduce((s, o) => s + o.amount, 0);

      const expenses = staffCost + elecCost + waterCost + miscExpenses + maintCost + obCost;
      const net = income - expenses;
      const lateCount = bInvs.filter((i) => isInvoiceOverdue(i.dueDate, i.status, isoDate, i.graceDays)).length;

      return {
        building: b,
        expected,
        income,
        expenses,
        net,
        rate,
        lateCount,
      };
    });
  }, [
    buildings,
    selectedBuildingId,
    invoices,
    selectedMonth,
    maintenanceRequests,
    obligations,
    isoDate,
    currentMonthKey,
  ]);

  const ownerTotals = useMemo(() => {
    const expected = buildingRows.reduce((s, r) => s + r.expected, 0);
    const income = buildingRows.reduce((s, r) => s + r.income, 0);
    const buildingExpenses = buildingRows.reduce((s, r) => s + r.expenses, 0);
    const generalObs =
      selectedBuildingId === 'all'
        ? obligations
            .filter((o) => !o.buildingId && o.dueDate.startsWith(selectedMonth))
            .reduce((s, o) => s + o.amount, 0)
        : 0;
    const expenses = buildingExpenses + generalObs;
    const net = income - expenses;
    const rate = expected > 0 ? Math.round((income / expected) * 100) : 0;
    return { expected, income, expenses, net, rate };
  }, [buildingRows, obligations, selectedBuildingId, selectedMonth]);

  const lateTenantsInScope = useMemo(() => {
    return invoices
      .filter((inv) => {
        if (selectedBuildingId !== 'all' && inv.buildingId !== selectedBuildingId) return false;
        return inv.monthKey === selectedMonth && isInvoiceOverdue(inv.dueDate, inv.status, isoDate, inv.graceDays);
      })
      .sort((a, b) => b.amount - b.paidAmount - (a.amount - a.paidAmount));
  }, [invoices, selectedBuildingId, selectedMonth, isoDate]);

  // 6-Month Income Forecast (Cairo Months +1 to +6, applying annual increases automatically)
  const forecastRows = useMemo(() => {
    const activeTenants = tenants.filter(
      (t) =>
        t.status === 'active' &&
        (selectedBuildingId === 'all' || t.buildingId === selectedBuildingId)
    );
    const rows: Array<{
      monthKey: string;
      label: string;
      projectedIncome: number;
      recurringObligations: number;
      projectedNet: number;
    }> = [];

    for (let offset = 1; offset <= 6; offset++) {
      const mKey = getCairoOffsetMonthKey(currentMonthKey, offset);
      const monthEndIso = `${mKey}-28`;

      const projectedIncome = activeTenants.reduce((sum, t) => {
        if (t.contractEnd && t.contractEnd < `${mKey}-01`) return sum;
        let rent = t.monthlyRent;
        if (
          t.annualIncreasePercent > 0 &&
          t.annualIncreaseDate &&
          t.annualIncreaseDate <= monthEndIso
        ) {
          rent = Math.round(rent * (1 + t.annualIncreasePercent / 100));
        }
        return sum + rent;
      }, 0);

      const bStaff = (
        selectedBuildingId === 'all'
          ? buildings
          : buildings.filter((b) => b.id === selectedBuildingId)
      ).reduce(
        (s, b) => s + (b.staff || []).reduce((stSum, st) => stSum + (st.monthlySalary || 0), 0),
        0
      );

      const seenMonthlyObs = new Set<string>();
      const monthlyObs = obligations
        .filter((o) => {
          if (o.recurrence !== 'monthly' || o.status === 'paid') return false;
          if (selectedBuildingId !== 'all' && o.buildingId !== selectedBuildingId) return false;
          const dedupKey = `${o.buildingId || 'general'}::${o.title.trim()}::${o.amount}`;
          if (seenMonthlyObs.has(dedupKey)) return false;
          seenMonthlyObs.add(dedupKey);
          return true;
        })
        .reduce((s, o) => s + o.amount, 0);

      const recurringObligations = bStaff + monthlyObs;
      rows.push({
        monthKey: mKey,
        label: formatCairoMonthYear(mKey),
        projectedIncome,
        recurringObligations,
        projectedNet: projectedIncome - recurringObligations,
      });
    }
    return rows;
  }, [tenants, buildings, obligations, selectedBuildingId, currentMonthKey]);

  const maxForecastIncome = useMemo(
    () => Math.max(1000, ...forecastRows.map((r) => r.projectedIncome)),
    [forecastRows]
  );

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const wb = buildFinancialReportWorkbook(XLSX, {
      selectedMonth,
      currencyShort,
      buildingRows,
      lateTenantsInScope,
      forecastRows,
      obligations,
      buildings,
      selectedBuildingId,
    });
    XLSX.writeFile(wb, `aqarati-report-${selectedMonth}.xlsx`);
  };

  const handleExportPdfPrint = () => {
    window.print();
  };

  const occupiedCount = units.filter(
    (u) =>
      u.status === 'occupied' &&
      (selectedBuildingId === 'all' || u.buildingId === selectedBuildingId)
  ).length;
  const totalUnitsScope = units.filter(
    (u) => selectedBuildingId === 'all' || u.buildingId === selectedBuildingId
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            التقارير المالية وتوقعات الدخل
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            تحليل الدخل والمصروفات وصافي الربح لكل عمارة وللمالك، مع التصدير إلى Excel و PDF
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="h-10 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تصدير Excel</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdfPrint}
            className="h-10 px-4 rounded-xl border border-[rgba(212,175,55,0.35)] bg-[#0B172F] text-xs sm:text-sm font-semibold text-[#F3DC93] hover:bg-[#11203D] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4 text-[#D4AF37]" />
            <span>تصدير PDF / طباعة</span>
          </button>
        </div>
      </div>

      {/* Print Header */}
      <div className="hidden print-only border-b border-slate-300 pb-4 mb-4">
        <div className="text-xl font-bold font-display text-slate-900">
          تقرير عقاراتي المالي — {ownerName}
        </div>
        <div className="text-xs text-slate-600 mt-1">
          الشهر: {formatCairoMonthYear(selectedMonth)} · تاريخ الطباعة: {isoDate}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="aq-card rounded-2xl p-4 flex flex-wrap items-center gap-3 no-print">
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-300">الشهر:</label>
          <input
            type="month"
            dir="ltr"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="اختيار الشهر"
            className="aq-input h-10 px-3 rounded-xl text-xs font-mono"
          />
          <span className="text-xs font-bold text-[#F3DC93] whitespace-nowrap">
            {formatCairoMonthYear(selectedMonth)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-300">العمارة:</label>
          <select
            value={selectedBuildingId}
            onChange={(e) => setSelectedBuildingId(e.target.value)}
            className="aq-input h-10 px-3 rounded-xl text-xs sm:text-sm"
          >
            <option value="all">جميع العمارات ({buildings.length})</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mr-auto text-xs text-slate-300 tabular-nums">
          الإشغال: <strong className="text-[#F3DC93]">{occupiedCount}</strong> / {totalUnitsScope} وحدة
        </div>
      </div>

      {/* Owner Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="aq-card rounded-2xl border-emerald-400/30 p-4">
          <div className="text-xs text-slate-400">الدخل المحصل</div>
          <div className="text-xl font-bold text-emerald-300 tabular-nums mt-1.5">
            {formatMoney(ownerTotals.income)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            من أصل {formatMoney(ownerTotals.expected)}
          </div>
        </div>

        <div className="aq-card rounded-2xl border-rose-400/30 p-4">
          <div className="text-xs text-slate-400">إجمالي المصروفات</div>
          <div className="text-xl font-bold text-rose-300 tabular-nums mt-1.5">
            {formatMoney(ownerTotals.expenses)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">رواتب + مرافق + صيانة</div>
        </div>

        <div className="aq-card-gold rounded-2xl p-4">
          <div className="text-xs text-slate-300">صافي العائد</div>
          <div
            className={`text-xl font-bold tabular-nums mt-1.5 ${
              ownerTotals.net >= 0 ? 'text-[#F3DC93]' : 'text-rose-300'
            }`}
          >
            {formatMoney(ownerTotals.net)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">بعد خصم كافة الالتزامات</div>
        </div>

        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">نسبة التحصيل</div>
          <div className="text-xl font-bold text-sky-300 tabular-nums mt-1.5">
            {ownerTotals.rate}%
          </div>
          <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
            {lateTenantsInScope.length} مستأجر متأخر
          </div>
        </div>
      </div>

      {/* Per-Building Table */}
      <section className="aq-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[rgba(212,175,55,0.2)] flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
          <Building2 className="w-4 h-4 text-[#D4AF37]" />
          <span>الأداء المالي حسب العمارة — {formatCairoMonthYear(selectedMonth)}</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-[#081224] text-xs font-semibold text-slate-400 border-b border-[rgba(212,175,55,0.2)]">
              <tr>
                <th className="py-3 px-4">العمارة</th>
                <th className="py-3 px-4">المتوقع</th>
                <th className="py-3 px-4">المحصل</th>
                <th className="py-3 px-4">المصروفات</th>
                <th className="py-3 px-4">الصافي</th>
                <th className="py-3 px-4">التحصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 tabular-nums">
              {buildingRows.map((row) => (
                <tr key={row.building.id} className="hover:bg-[#11203D]/50 transition-colors">
                  <td className="py-3.5 px-4 font-bold text-white">{row.building.name}</td>
                  <td className="py-3.5 px-4 text-slate-300">{formatMoney(row.expected)}</td>
                  <td className="py-3.5 px-4 font-semibold text-emerald-300">
                    {formatMoney(row.income)}
                  </td>
                  <td className="py-3.5 px-4 font-semibold text-rose-300">
                    {formatMoney(row.expenses)}
                  </td>
                  <td className="py-3.5 px-4 font-bold text-[#F3DC93]">{formatMoney(row.net)}</td>
                  <td className="py-3.5 px-4 font-semibold text-sky-300">{row.rate}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Late Tenants in Report */}
      {lateTenantsInScope.length > 0 && (
        <section className="aq-card rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[rgba(212,175,55,0.2)] flex items-center gap-2 text-sm font-bold text-rose-300">
            <AlertCircle className="w-4 h-4 text-rose-400" />
            <span>المستأجرون المتأخرون في {formatCairoMonthYear(selectedMonth)}</span>
          </div>
          <div className="divide-y divide-slate-800/70">
            {lateTenantsInScope.map((inv) => (
              <div
                key={inv.id}
                className="px-5 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm"
              >
                <div>
                  <button
                    type="button"
                    onClick={() => onOpenTenant(inv.tenantId)}
                    className="font-bold text-white hover:text-[#F3DC93] cursor-pointer"
                  >
                    {inv.tenantName}
                  </button>
                  <div className="text-xs text-slate-400">
                    {inv.unitLabel} · استحقاق {inv.dueDate}
                  </div>
                </div>
                <div className="font-bold text-rose-300 tabular-nums">
                  متبقي {formatMoney(Math.max(0, inv.amount - inv.paidAmount))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 6-Month Income Forecast */}
      <section className="aq-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="aq-section-index">04</span>
            <TrendingUp className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-sm font-bold text-[#F3DC93]">
              توقعات الدخل للـ 6 شهور القادمة (شاملة الزيادة السنوية المجدولة)
            </h2>
          </div>
          <span className="text-xs text-slate-400">بتوقيت القاهرة</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end min-h-[11rem] pt-3 border-t border-slate-800/80">
          {forecastRows.map((row) => {
            const pct = Math.min(100, Math.round((row.projectedIncome / maxForecastIncome) * 100));
            return (
              <div key={row.monthKey} className="flex flex-col items-center h-full justify-end gap-2">
                <div className="w-8 sm:w-10 h-28 flex items-end justify-center">
                  <div
                    style={{ height: `${Math.max(12, pct)}%` }}
                    className="w-full rounded-t-lg bg-gradient-to-t from-[#9E7818] via-[#D4AF37] to-[#F5E096]"
                  />
                </div>
                <div className="text-center space-y-0.5">
                  <div className="text-xs font-bold text-white font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(row.projectedIncome)}
                  </div>
                  <div className="text-[12px] text-slate-300 leading-tight whitespace-nowrap">
                    {row.label}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2">
          {forecastRows.map((row) => (
            <div
              key={row.monthKey}
              className="rounded-xl bg-[#081224] border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs"
            >
              <div>
                <div className="font-bold text-white">{row.label}</div>
                <div className="text-slate-400 mt-0.5 tabular-nums">
                  مصروفات متكررة: {formatMoney(row.recurringObligations)}
                </div>
              </div>
              <div className="text-left tabular-nums">
                <div className="font-bold text-[#F3DC93]">{formatMoney(row.projectedIncome)}</div>
                <div className="text-[11px] text-emerald-300">صافي: {formatMoney(row.projectedNet)}</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
