import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar as CalendarIcon,
  Check,
  FileImage,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  Building,
  Invoice,
  ObligationCategory,
  ObligationRecurrence,
  OwnerObligation,
} from '../types';
import {
  formatCairoDate,
  formatCairoMonthYear,
  formatEGP,
  getCairoDateParts,
} from '../utils/cairoTime';
import { compressImageToBase64 } from '../utils/validation';
import {
  deleteOwnerObligation,
  markObligationPaid,
  saveOwnerObligation,
} from '../services/firestoreService';

interface CalendarViewProps {
  ownerId: string;
  buildings: Building[];
  invoices: Invoice[];
  obligations: OwnerObligation[];
}

const CATEGORY_LABELS: Record<ObligationCategory, string> = {
  property_tax: 'ضريبة عقارية / عوائد',
  electricity_bill: 'فاتورة كهرباء عمارة',
  water_bill: 'فاتورة مياه عمارة',
  staff: 'رواتب عمال وحراسة',
  maintenance: 'صيانة وتجهيزات',
  other: 'مصروف آخر',
};

const RECURRENCE_LABELS: Record<ObligationRecurrence, string> = {
  once: 'مرة واحدة',
  monthly: 'شهري',
  quarterly: 'كل ٣ شهور',
  annual: 'سنوي',
};

interface UnifiedCalendarEvent {
  id: string;
  kind: 'collect' | 'pay';
  date: string;
  dayNum: number;
  title: string;
  subtitle: string;
  amount: number;
  isPaid: boolean;
  obligation?: OwnerObligation;
  receiptUrl?: string;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  ownerId,
  buildings,
  invoices,
  obligations,
}) => {
  const { monthKey: currentMonthKey, isoDate } = getCairoDateParts();
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey);
  const [kindFilter, setKindFilter] = useState<'all' | 'collect' | 'pay'>('all');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [showAddModal, setShowAddModal] = useState(false);

  // Add Obligation state
  const [title, setTitle] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [category, setCategory] = useState<ObligationCategory>('property_tax');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState(isoDate);
  const [recurrence, setRecurrence] = useState<ObligationRecurrence>('monthly');
  const [reminderDaysBefore, setReminderDaysBefore] = useState(3);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Mark paid + receipt upload
  const [payingObligation, setPayingObligation] = useState<OwnerObligation | null>(null);
  const [receiptDataUrl, setReceiptDataUrl] = useState('');

  const events = useMemo<UnifiedCalendarEvent[]>(() => {
    const collectEvents: UnifiedCalendarEvent[] = invoices
      .filter((inv) => inv.dueDate.startsWith(selectedMonth))
      .map((inv) => ({
        id: `col_${inv.id}`,
        kind: 'collect',
        date: inv.dueDate,
        dayNum: Number(inv.dueDate.slice(8, 10)) || 1,
        title: `تحصيل إيجار: ${inv.tenantName}`,
        subtitle: inv.unitLabel,
        amount: inv.amount,
        isPaid: inv.status === 'paid',
      }));

    const payEvents: UnifiedCalendarEvent[] = obligations
      .filter((ob) => ob.dueDate.startsWith(selectedMonth))
      .map((ob) => ({
        id: `pay_${ob.id}`,
        kind: 'pay',
        date: ob.dueDate,
        dayNum: Number(ob.dueDate.slice(8, 10)) || 1,
        title: ob.title,
        subtitle: `${ob.buildingName || 'عام'} · ${RECURRENCE_LABELS[ob.recurrence]}`,
        amount: ob.amount,
        isPaid: ob.status === 'paid',
        obligation: ob,
        receiptUrl: ob.receiptUrl,
      }));

    return [...collectEvents, ...payEvents]
      .filter((ev) => kindFilter === 'all' || ev.kind === kindFilter)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [invoices, obligations, selectedMonth, kindFilter]);

  const totals = useMemo(() => {
    const toCollect = events
      .filter((e) => e.kind === 'collect')
      .reduce((s, e) => s + e.amount, 0);
    const toPay = events
      .filter((e) => e.kind === 'pay')
      .reduce((s, e) => s + e.amount, 0);
    return { toCollect, toPay, net: toCollect - toPay };
  }, [events]);

  const daysInMonth = useMemo(() => {
    const [y, m] = selectedMonth.split('-').map(Number);
    const count = new Date(Date.UTC(y || 2026, m || 1, 0)).getUTCDate();
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [selectedMonth]);

  const handleCreateObligation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const b = buildings.find((item) => item.id === buildingId);
      await saveOwnerObligation(ownerId, {
        buildingId: b?.id || '',
        buildingName: b?.name || 'التزام عام',
        title: title.trim(),
        category,
        amount: Number(amount) || 0,
        dueDate,
        recurrence,
        status: 'unpaid',
        paidDate: '',
        receiptUrl: '',
        reminderDaysBefore,
        notes,
      });
      setTitle('');
      setAmount('');
      setNotes('');
      setShowAddModal(false);
    } finally {
      setSaving(false);
    }
  };

  const handleReceiptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const { dataUrl } = await compressImageToBase64(file, 900, 0.72);
    setReceiptDataUrl(dataUrl);
  };

  const handleConfirmObligationPay = async () => {
    if (!payingObligation) return;
    setSaving(true);
    try {
      await markObligationPaid({
        obligation: payingObligation,
        receiptUrl: receiptDataUrl,
      });
      setPayingObligation(null);
      setReceiptDataUrl('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            تقويم المالك الموحد
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            «متى أقبض» ومتى أدفع (ضرائب، كهرباء ومياه عمارات، التزامات دورية) بتوقيت القاهرة
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="h-10 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة التزام على المالك</span>
        </button>
      </div>

      {/* Month Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="aq-card rounded-2xl border-emerald-400/35 p-4">
          <div className="text-xs text-slate-400">متوقع تحصيله (للمالك)</div>
          <div className="text-lg sm:text-xl font-bold text-emerald-300 tabular-nums mt-1">
            {formatEGP(totals.toCollect)}
          </div>
        </div>
        <div className="aq-card rounded-2xl border-rose-400/35 p-4">
          <div className="text-xs text-slate-400">التزامات مطلوب دفعها</div>
          <div className="text-lg sm:text-xl font-bold text-rose-300 tabular-nums mt-1">
            {formatEGP(totals.toPay)}
          </div>
        </div>
        <div className="aq-card-gold rounded-2xl p-4">
          <div className="text-xs text-slate-300">صافي التدفق المتوقع</div>
          <div className="text-lg sm:text-xl font-bold text-[#F3DC93] tabular-nums mt-1">
            {formatEGP(totals.net)}
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="aq-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="month"
            dir="ltr"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="اختيار الشهر"
            className="aq-input h-10 px-3 rounded-xl text-xs font-mono text-left"
          />
          <span className="text-xs font-bold text-[#F3DC93] whitespace-nowrap">
            {formatCairoMonthYear(selectedMonth)}
          </span>

          <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl">
            {(
              [
                ['all', 'الكل'],
                ['collect', 'متى أقبض'],
                ['pay', 'متى أدفع'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  kindFilter === k
                    ? 'bg-[#D4AF37] text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              viewMode === 'list'
                ? 'bg-[#D4AF37] text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            قائمة المواعيد
          </button>
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              viewMode === 'grid'
                ? 'bg-[#D4AF37] text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            شبكة الشهر
          </button>
        </div>
      </div>

      {viewMode === 'grid' ? (
        <section className="aq-card rounded-2xl p-4">
          <h2 className="text-sm font-bold text-[#F3DC93] mb-3">
            {formatCairoMonthYear(selectedMonth)}
          </h2>
          <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
            {daysInMonth.map((day) => {
              const dayEvents = events.filter((e) => e.dayNum === day);
              const isToday = `${selectedMonth}-${String(day).padStart(2, '0')}` === isoDate;
              return (
                <div
                  key={day}
                  className={`min-h-[82px] rounded-xl border p-2 flex flex-col gap-1 ${
                    isToday
                      ? 'border-[#D4AF37] bg-[rgba(212,175,55,0.12)]'
                      : 'border-slate-800 bg-[#081224]'
                  }`}
                >
                  <div
                    className={`text-xs font-bold tabular-nums ${
                      isToday ? 'text-[#F3DC93]' : 'text-slate-300'
                    }`}
                  >
                    {day}
                  </div>
                  {dayEvents.slice(0, 3).map((ev) => (
                    <div
                      key={ev.id}
                      className={`text-[10px] px-1.5 py-0.5 rounded-md truncate font-semibold ${
                        ev.kind === 'collect'
                          ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-400/35'
                          : 'bg-rose-500/15 text-rose-200 border border-rose-400/35'
                      }`}
                    >
                      {ev.kind === 'collect' ? '+' : '-'} {ev.amount}
                    </div>
                  ))}
                  {dayEvents.length > 3 && (
                    <div className="text-[10px] text-slate-400">+{dayEvents.length - 3} أخرى</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="aq-card rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[rgba(212,175,55,0.2)] flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
              <CalendarIcon className="w-4 h-4 text-[#D4AF37]" />
              <span>مواعيد {formatCairoMonthYear(selectedMonth)} ({events.length})</span>
            </div>
          </div>

          {events.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              لا توجد مواعيد تحصيل أو سداد في هذا الشهر.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#11203D]/50 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                        ev.kind === 'collect'
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                      }`}
                    >
                      {ev.kind === 'collect' ? (
                        <ArrowDownLeft className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">{ev.title}</div>
                      <div className="text-xs text-slate-400 mt-0.5 truncate">
                        {formatCairoDate(ev.date)} · {ev.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                    <div className="text-right sm:text-left">
                      <div
                        className={`text-sm font-bold tabular-nums ${
                          ev.kind === 'collect' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {ev.kind === 'collect' ? '+' : '-'} {formatEGP(ev.amount)}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          ev.isPaid ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {ev.isPaid
                          ? ev.kind === 'collect'
                            ? 'تم التحصيل'
                            : 'مدفوع'
                          : ev.kind === 'collect'
                            ? 'في انتظار السداد'
                            : 'مستحق الدفع'}
                      </div>
                    </div>

                    {ev.kind === 'pay' && ev.obligation && !ev.isPaid && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingObligation(ev.obligation || null);
                          setReceiptDataUrl('');
                        }}
                        className="h-9 px-3 rounded-lg aq-btn-gold text-xs inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>سداد + إيصال</span>
                      </button>
                    )}

                    {ev.receiptUrl && (
                      <a
                        href={ev.receiptUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-[#F3DC93] hover:underline inline-flex items-center gap-1"
                      >
                        <FileImage className="w-3.5 h-3.5" />
                        <span>الإيصال</span>
                      </a>
                    )}

                    {ev.kind === 'pay' && ev.obligation && (
                      <button
                        type="button"
                        onClick={() => deleteOwnerObligation(ev.obligation!.id)}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Add Obligation Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[rgba(212,175,55,0.2)]">
              <h3 className="text-base font-bold text-[#F3DC93]">إضافة التزام مالي على المالك</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateObligation} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  وصف الالتزام / البند
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: الضريبة العقارية السنوية أو فاتورة كهرباء السلم"
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">التصنيف</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ObligationCategory)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">العمارة</label>
                  <select
                    value={buildingId}
                    onChange={(e) => setBuildingId(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                  >
                    <option value="">عام (جميع العقارات)</option>
                    {buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    المبلغ (ج.م)
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    dir="ltr"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    تاريخ الاستحقاق
                  </label>
                  <input
                    type="date"
                    required
                    dir="ltr"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">التكرار</label>
                  <select
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value as ObligationRecurrence)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                  >
                    {Object.entries(RECURRENCE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    تنبيه قبل الموعد بـ (أيام)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="60"
                    dir="ltr"
                    value={reminderDaysBefore}
                    onChange={(e) => setReminderDaysBefore(Number(e.target.value) || 0)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full h-11 rounded-xl aq-btn-gold text-sm cursor-pointer"
              >
                {saving ? 'جاري الحفظ...' : 'إضافة للتقويم'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Pay Obligation + Receipt Upload Modal */}
      {payingObligation && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3DC93]">تأكيد سداد التزام</h3>
              <button
                type="button"
                onClick={() => setPayingObligation(null)}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#081224] border border-slate-800 p-3.5 text-xs space-y-1">
              <div className="font-bold text-white text-sm">{payingObligation.title}</div>
              <div className="text-slate-300 tabular-nums">
                المبلغ: {formatEGP(payingObligation.amount)} · الاستحقاق:{' '}
                {formatCairoDate(payingObligation.dueDate)}
              </div>
              {payingObligation.recurrence !== 'once' && (
                <div className="text-[#F3DC93] font-semibold">
                  سيتم تلقائياً جدولة الدورة القادمة ({RECURRENCE_LABELS[payingObligation.recurrence]}).
                </div>
              )}
            </div>

            <label className="flex items-center justify-center gap-2 h-11 rounded-xl border border-dashed border-[rgba(212,175,55,0.4)] bg-[#081224] text-xs font-semibold text-[#F3DC93] hover:bg-[#0D1930] cursor-pointer">
              <FileImage className="w-4 h-4 text-[#D4AF37]" />
              <span>{receiptDataUrl ? 'تم إرفاق صورة الإيصال (تغيير)' : 'رفع صورة إيصال الدفع (اختياري)'}</span>
              <input type="file" accept="image/*" onChange={handleReceiptPick} className="hidden" />
            </label>

            {receiptDataUrl && (
              <img
                src={receiptDataUrl}
                alt="إيصال"
                className="max-h-36 mx-auto rounded-lg border border-slate-700 object-contain"
              />
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleConfirmObligationPay}
              className="w-full h-11 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-500 cursor-pointer"
            >
              {saving ? 'جاري التأكيد...' : 'تأكيد السداد'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
