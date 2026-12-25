import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  FileText,
  RefreshCw,
  Send,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  checkFirestoreConnectionNow,
  db,
  formatArabicFirestoreError,
  isTransientFirestoreConnectivityError,
  markFirestoreConnected,
  reportFirestoreNetworkError,
} from '../firebase';
import { MaintenanceStatus, PortalMaintenanceItem, TenantPortal } from '../types';
import { formatCairoMonthYear, formatEGP } from '../utils/cairoTime';
import { compressImageToBase64 } from '../utils/validation';
import { submitPortalMaintenanceRequest } from '../services/firestoreService';
import { AqaratiLogo } from './AqaratiLogo';
import { sanitizeOwnerName } from '../utils/ownerIdentity';

interface TenantPortalPageProps {
  portalToken: string;
}

const MAINT_STATUS_AR: Record<MaintenanceStatus, { label: string; cls: string }> = {
  new: { label: 'تم الاستلام', cls: 'text-sky-300 bg-sky-500/15 border-sky-400/35' },
  in_progress: { label: 'جاري العمل', cls: 'text-amber-300 bg-amber-500/15 border-amber-400/35' },
  done: { label: 'تم الإصلاح', cls: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35' },
};

export const TenantPortalPage: React.FC<TenantPortalPageProps> = ({ portalToken }) => {
  const [portal, setPortal] = useState<TenantPortal | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);

  // Maintenance request form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState('');

  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        const snap = await getDoc(doc(db, 'tenantPortals', portalToken));
        markFirestoreConnected();
        if (!active) return;
        if (!snap.exists()) {
          setErrorMsg('الرابط غير صحيح أو منتهي');
        } else {
          setPortal(snap.data() as TenantPortal);
        }
      } catch (err) {
        if (!active) return;
        if (isTransientFirestoreConnectivityError(err)) {
          reportFirestoreNetworkError(err);
          setErrorMsg('تعذر تحميل بيانات البوابة مؤقتاً. تحقق من الاتصال ثم أعد المحاولة.');
        } else {
          setErrorMsg('الرابط غير صحيح أو منتهي');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [portalToken, retryCount]);

  const handleCopyRef = async () => {
    if (!portal?.paymentRefCode) return;
    try {
      await navigator.clipboard.writeText(portal.paymentRefCode);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2000);
    } catch {
      // ignore
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const { dataUrl } = await compressImageToBase64(file, 900, 0.72);
    setPhotoUrl(dataUrl);
  };

  const handleSubmitMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portal || !title.trim()) return;
    setSubmitting(true);
    setSubmitSuccess('');
    try {
      const created: PortalMaintenanceItem = await submitPortalMaintenanceRequest({
        portalToken: portal.portalToken,
        ownerId: portal.ownerId,
        buildingId: portal.buildingId,
        tenantId: portal.tenantId,
        tenantName: portal.tenantName,
        unitId: portal.unitId,
        unitLabel: portal.unitLabel,
        title: title.trim(),
        description: description.trim(),
        photoUrl,
        existingMaintenanceSummary: portal.maintenanceSummary || [],
      });

      setPortal((prev) =>
        prev
          ? {
              ...prev,
              maintenanceSummary: [created, ...(prev.maintenanceSummary || [])],
            }
          : prev
      );
      setTitle('');
      setDescription('');
      setPhotoUrl('');
      setSubmitSuccess('تم إرسال طلب الصيانة للمالك بنجاح، ويمكنك متابعة حالته هنا.');
    } catch (err) {
      if (isTransientFirestoreConnectivityError(err)) {
        reportFirestoreNetworkError(err);
      }
      setErrorMsg(formatArabicFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#060D1D] flex items-center justify-center p-4" dir="rtl">
        <div className="text-sm font-semibold text-[#F3DC93]">جاري تحميل بوابة المستأجر...</div>
      </div>
    );
  }

  if (errorMsg || !portal) {
    return (
      <div className="min-h-screen bg-[#060D1D] flex items-center justify-center p-4" dir="rtl">
        <div className="max-w-md w-full aq-card rounded-2xl p-6 text-center space-y-4">
          <div className="flex justify-center">
            <AqaratiLogo size="md" showWordmark={false} />
          </div>
          <h1 className="text-lg font-bold font-display text-[#F3DC93]">الرابط غير صحيح أو منتهي</h1>
          <p className="text-sm text-rose-300 leading-relaxed">
            {errorMsg || 'الرابط غير صحيح أو منتهي'}
          </p>
          <p className="text-[13px] text-slate-300 leading-relaxed">
            تواصل مع المالك عبر واتساب أو الهاتف ليشارك معك رابط بوابة محدّثاً.
          </p>
          <button
            type="button"
            onClick={async () => {
              await checkFirestoreConnectionNow(true);
              setRetryCount((c) => c + 1);
            }}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl aq-btn-gold px-5 py-2.5 text-sm cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#060D1D] py-6 px-4" dir="rtl">
      <div className="max-w-2xl mx-auto space-y-5">
        {/* Header Card */}
        <header className="aq-card-gold rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <AqaratiLogo size="md" showWordmark={false} />
              <div>
                <h1 className="text-lg sm:text-xl font-bold font-display text-[#F3DC93]">
                  أهلاً أ/ {portal.tenantName}
                </h1>
                <p className="text-[13px] sm:text-sm text-slate-300 mt-0.5">
                  {portal.unitLabel} · المالك: {sanitizeOwnerName(portal.ownerName, 'المالك')}
                </p>
              </div>
            </div>
            <ShieldCheck className="w-5 h-5 text-[#D4AF37] shrink-0" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[rgba(212,175,55,0.2)]">
            <div className="rounded-xl bg-[#081224] border border-slate-800 p-3.5">
              <div className="text-xs text-slate-400">الرصيد المستحق حالياً</div>
              <div
                className={`text-2xl font-bold tabular-nums mt-1 ${
                  portal.currentBalance > 0 ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {formatEGP(portal.currentBalance)}
              </div>
            </div>

            <div className="rounded-xl bg-[#081224] border border-slate-800 p-3.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-slate-400">كود المرجع للتحويلات</div>
                <div className="font-mono font-bold text-[#F3DC93] mt-1" dir="ltr">
                  {portal.paymentRefCode}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyRef}
                className="h-9 px-3 rounded-lg border border-slate-700 bg-[#0B172F] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>{copiedRef ? 'نُسخ' : 'نسخ'}</span>
              </button>
            </div>
          </div>

          {portal.latestPayToken && (
            <a
              href={`/pay/${portal.latestPayToken}`}
              className="w-full h-12 rounded-xl aq-btn-gold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <CreditCard className="w-4 h-4" />
              <span>
                {portal.currentBalance > 0 ? 'سداد المستحق ورفع الإيصال' : 'عرض صفحة الدفع والإيصالات'}
              </span>
            </a>
          )}
        </header>

        {/* Invoice History & Receipts */}
        <section className="aq-card rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[rgba(212,175,55,0.2)] flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <FileText className="w-4 h-4 text-[#D4AF37]" />
            <span>كشف حساب الإيجار والإيصالات</span>
          </div>

          {!portal.invoicesSummary || portal.invoicesSummary.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">لا توجد فواتير مسجلة حالياً.</div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {portal.invoicesSummary.map((inv) => {
                const isPaid = inv.status === 'paid';
                return (
                  <div
                    key={inv.monthKey}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm"
                  >
                    <div>
                      <div className="font-bold text-white">
                        {formatCairoMonthYear(inv.monthKey)}
                      </div>
                      <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                        القيمة: {formatEGP(inv.amount)} · المدفوع: {formatEGP(inv.paidAmount)}
                        {inv.lastPaymentDate ? ` · آخر سداد: ${inv.lastPaymentDate}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold ${
                          isPaid ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {isPaid ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        <span>{isPaid ? 'مسدد' : 'مفتوح للسداد'}</span>
                      </span>

                      {inv.paymentToken && (
                        <a
                          href={`/pay/${inv.paymentToken}`}
                          className="h-8 px-3 rounded-lg border border-[rgba(212,175,55,0.4)] text-xs font-semibold text-[#F3DC93] hover:bg-[rgba(212,175,55,0.12)] inline-flex items-center"
                        >
                          {isPaid ? 'الإيصال' : 'ادفع الآن'}
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Submit & Track Maintenance Requests */}
        <section className="aq-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93] border-b border-[rgba(212,175,55,0.2)] pb-3">
            <Wrench className="w-4 h-4 text-[#D4AF37]" />
            <span>طلبات الصيانة والدعم للوحدة</span>
          </div>

          {submitSuccess && (
            <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-3 text-xs text-emerald-200 font-semibold">
              {submitSuccess}
            </div>
          )}

          <form onSubmit={handleSubmitMaintenance} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                عنوان المشكلة / الصيانة المطلوبة
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: تسريب بسيط تحت حوض المطبخ"
                className="aq-input w-full h-10 px-3 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                تفاصيل إضافية
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="اكتب وصفاً مختصراً والموعد المناسب للزيارة..."
                className="aq-input w-full p-2.5 rounded-xl text-sm"
              />
            </div>

            <label className="flex items-center justify-center gap-2 h-10 rounded-xl border border-dashed border-[rgba(212,175,55,0.4)] bg-[#081224] text-xs font-semibold text-[#F3DC93] hover:bg-[#0D1930] cursor-pointer">
              <Camera className="w-4 h-4 text-[#D4AF37]" />
              <span>{photoUrl ? 'تم إرفاق الصورة (تغيير)' : 'إرفاق صورة للمشكلة (اختياري)'}</span>
              <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
            </label>

            {photoUrl && (
              <img
                src={photoUrl}
                alt="صورة الصيانة"
                className="max-h-36 mx-auto rounded-lg border border-slate-700 object-contain"
              />
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-xl aq-btn-gold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{submitting ? 'جاري الإرسال...' : 'إرسال طلب الصيانة للمالك'}</span>
            </button>
          </form>

          {portal.maintenanceSummary && portal.maintenanceSummary.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t border-slate-800">
              <div className="text-xs font-bold text-slate-300">طلباتك السابقة</div>
              {portal.maintenanceSummary.map((m) => {
                const st = MAINT_STATUS_AR[m.status] || MAINT_STATUS_AR.new;
                return (
                  <div
                    key={m.id}
                    className="rounded-xl border border-slate-800 bg-[#081224] p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{m.title}</span>
                      <span className={`px-2 py-0.5 rounded-md border font-bold ${st.cls}`}>
                        {st.label}
                      </span>
                    </div>
                    {m.ownerNote && <div className="text-[#F3DC93]">رد المالك: {m.ownerNote}</div>}
                    {m.cost > 0 && (
                      <div className="text-slate-400 tabular-nums">
                        التكلفة المسجلة: {formatEGP(m.cost)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
