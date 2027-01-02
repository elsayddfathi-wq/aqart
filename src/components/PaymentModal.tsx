import React, { useState } from 'react';
import { CalendarPlus, CheckCircle2, Clock, X } from 'lucide-react';
import { Invoice, OwnerSettings, PaymentMethod, Tenant } from '../types';
import {
  formatCairoMonthYear,
  formatEGP,
  getCairoDateParts,
  getCairoOffsetMonthKey,
} from '../utils/cairoTime';
import { formatArabicFirestoreError } from '../firebase';
import { recordAdvancePayment, recordInvoicePayment } from '../services/firestoreService';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  instapay: 'إنستاباي (InstaPay)',
  vodafone_cash: 'فودافون كاش',
  etisalat_cash: 'اتصالات كاش',
  orange_cash: 'أورنج كاش',
  we_pay: 'WE Pay',
  bank_transfer: 'تحويل بنكي',
  cash: 'نقدي (كاش)',
};

interface PaymentModalProps {
  invoice: Invoice;
  tenant?: Tenant | null;
  allInvoices?: Invoice[];
  settings?: OwnerSettings | null;
  onClose: () => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  invoice,
  tenant,
  allInvoices = [],
  settings,
  onClose,
}) => {
  const remaining = Math.max(0, invoice.amount - invoice.paidAmount);
  const [mode, setMode] = useState<'single' | 'advance'>('single');
  const [amount, setAmount] = useState(String(remaining > 0 ? remaining : invoice.amount));
  const [monthsCount, setMonthsCount] = useState('3');
  const [startMonthKey, setStartMonthKey] = useState(invoice.monthKey);
  const [method, setMethod] = useState<PaymentMethod>('instapay');
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(getCairoDateParts().isoDate);
  const [note, setNote] = useState('');
  const [markPendingReview, setMarkPendingReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const advCount = Math.min(24, Math.max(1, Math.round(Number(monthsCount) || 1)));
  const advTotal = tenant ? advCount * tenant.monthlyRent : advCount * invoice.amount;
  const advEndMonth = getCairoOffsetMonthKey(startMonthKey, advCount - 1);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (mode === 'advance' && tenant) {
        await recordAdvancePayment({
          ownerId: invoice.ownerId,
          tenant,
          startMonthKey,
          monthsCount: advCount,
          method,
          reference,
          note,
          existingInvoices: allInvoices,
          settings,
        });
      } else {
        const numeric = Number(amount);
        if (!Number.isFinite(numeric) || numeric <= 0) {
          setError('يرجى إدخال مبلغ صحيح أكبر من صفر.');
          setSaving(false);
          return;
        }
        await recordInvoicePayment({
          invoice,
          paymentAmount: numeric,
          method,
          reference,
          note,
          date,
          markPendingReview,
          tenantPhone: tenant?.phone,
          settings,
        });
      }
      onClose();
    } catch (err) {
      setError(err ? formatArabicFirestoreError(err) : 'تعذر تسجيل الدفعة.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[rgba(212,175,55,0.2)]">
          <div>
            <h3 className="text-base font-bold text-[#F3DC93]">تسجيل دفعة إيجار</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {invoice.tenantName} · {formatCairoMonthYear(invoice.monthKey)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {tenant && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setMode('single')}
                className={`h-9 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  mode === 'single'
                    ? 'bg-[#D4AF37] text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                سداد كلي / جزئي للشهر
              </button>
              <button
                type="button"
                onClick={() => setMode('advance')}
                className={`h-9 rounded-lg text-xs font-bold transition-colors cursor-pointer inline-flex items-center justify-center gap-1 ${
                  mode === 'advance'
                    ? 'bg-[#D4AF37] text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>دفع مقدم (عدة شهور)</span>
              </button>
            </div>
          )}

          {mode === 'single' ? (
            <>
              <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#081224] border border-slate-800 text-center">
                <div>
                  <div className="text-[11px] text-slate-400">قيمة الفاتورة</div>
                  <div className="text-sm font-bold text-white tabular-nums mt-0.5">
                    {formatEGP(invoice.amount)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">المدفوع</div>
                  <div className="text-sm font-bold text-emerald-300 tabular-nums mt-0.5">
                    {formatEGP(invoice.paidAmount)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">المتبقي</div>
                  <div className="text-sm font-bold text-amber-300 tabular-nums mt-0.5">
                    {formatEGP(remaining)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    المبلغ المدفوع (ج.م)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    dir="ltr"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="aq-input w-full h-11 px-3.5 rounded-xl text-sm font-mono tabular-nums text-left"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    تاريخ السداد (بتوقيت القاهرة)
                  </label>
                  <input
                    type="date"
                    required
                    dir="ltr"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="aq-input w-full h-11 px-3.5 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-[rgba(212,175,55,0.35)] bg-[rgba(212,175,55,0.08)] p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    بداية من شهر
                  </label>
                  <input
                    type="month"
                    dir="ltr"
                    value={startMonthKey}
                    onChange={(e) => setStartMonthKey(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    عدد الشهور المدفوعة مقدماً
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="24"
                    dir="ltr"
                    value={monthsCount}
                    onChange={(e) => setMonthsCount(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
              </div>
              <div className="text-xs text-slate-200 leading-relaxed">
                سيتم سداد <strong className="text-[#F3DC93]">{advCount} شهور</strong> حتى نهاية شهر{' '}
                <strong className="text-[#F3DC93]">{formatCairoMonthYear(advEndMonth)}</strong> بإجمالي{' '}
                <strong className="tabular-nums text-emerald-300">{formatEGP(advTotal)}</strong>، مع تخطي الفواتير والتذكيرات التلقائية طوال هذه المدة.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                وسيلة الدفع
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="aq-input w-full h-11 px-3 rounded-xl text-sm"
              >
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                رقم المرجع / التحويل
              </label>
              <input
                type="text"
                dir="ltr"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="مثال: IPN-92014"
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm font-mono text-left"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              ملاحظة (اختياري)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثال: تم إرسال سكرين شوت على الواتساب"
              className="aq-input w-full h-11 px-3.5 rounded-xl text-sm"
            />
          </div>

          {mode === 'single' && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-800 bg-[#081224] cursor-pointer">
              <input
                type="checkbox"
                checked={markPendingReview}
                onChange={(e) => setMarkPendingReview(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#D4AF37]"
              />
              <div className="text-xs text-slate-300 leading-relaxed">
                <span className="font-semibold text-white block">حفظ كـ «قيد المراجعة» مؤقتاً</span>
                استخدم هذا الخيار إذا أرسل المستأجر إشعار تحويل ولم تراجع الحساب البنكي أو المحفظة بعد.
              </div>
            </label>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 h-12 rounded-xl aq-btn-gold text-sm disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
            >
              {markPendingReview && mode === 'single' ? (
                <Clock className="w-4 h-4" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>
                {saving
                  ? 'جاري الحفظ...'
                  : mode === 'advance'
                    ? 'تأكيد الدفع المقدم'
                    : 'حفظ الدفعة'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-12 px-5 rounded-xl border border-slate-700 bg-[#081224] text-sm font-semibold text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
