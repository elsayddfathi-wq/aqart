import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  MessageCircle,
  MessageSquareText,
  Plus,
  Printer,
  RefreshCw,
  Send,
  Shield,
  Star,
  Wallet,
} from 'lucide-react';
import {
  Invoice,
  MaintenanceRequest,
  MessageLog,
  OwnerSettings,
  PaymentLink,
  Tenant,
} from '../types';
import {
  formatCairoDate,
  formatCairoMonthYear,
  formatEGP,
  getCairoDateParts,
} from '../utils/cairoTime';
import {
  buildPublicPaymentUrl,
  buildTenantPortalUrl,
  normalizeEgyptWhatsApp,
} from '../utils/validation';
import { isAttachmentRef, loadAttachment } from '../utils/attachments';
import { formatArabicFirestoreError } from '../firebase';
import {
  approvePendingInvoicePayment,
  createManualInvoice,
  ensureTenantPortalAndSync,
  markInvoicePaidManually,
  rejectPendingPaymentLink,
  saveTenant,
} from '../services/firestoreService';
import { INVOICE_STATUS_META } from './DashboardView';
import { PAYMENT_METHOD_LABELS, PaymentModal } from './PaymentModal';
import { RATING_LABELS } from './TenantsView';

interface TenantProfileViewProps {
  ownerId: string;
  tenant: Tenant;
  invoices: Invoice[];
  paymentLinks: PaymentLink[];
  messageLogs: MessageLog[];
  maintenanceRequests?: MaintenanceRequest[];
  settings: OwnerSettings | null;
  onBack: () => void;
}

const MESSAGE_TYPE_AR: Record<string, string> = {
  welcome: 'ترحيب',
  reminder: 'تذكير إيجار',
  payment_link: 'لينك الدفع',
  receipt: 'إيصال سداد',
  broadcast: 'رسالة جماعية',
};

export const TenantProfileView: React.FC<TenantProfileViewProps> = ({
  ownerId,
  tenant,
  invoices,
  paymentLinks,
  messageLogs,
  maintenanceRequests = [],
  settings,
  onBack,
}) => {
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [newMonthKey, setNewMonthKey] = useState(getCairoDateParts().monthKey);
  const [creatingInv, setCreatingInv] = useState(false);
  const [sendingPayLink, setSendingPayLink] = useState(false);
  const [syncingPortal, setSyncingPortal] = useState(false);
  const [portalTokenOverride, setPortalTokenOverride] = useState('');
  const [copiedPortal, setCopiedPortal] = useState(false);
  const [actionToast, setActionToast] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedLinkId, setCopiedLinkId] = useState('');
  const [showRenewModal, setShowRenewModal] = useState(false);
  const [renewStart, setRenewStart] = useState('');
  const [renewMonths, setRenewMonths] = useState(12);
  const [renewApplyIncrease, setRenewApplyIncrease] = useState(true);
  const [renewRent, setRenewRent] = useState(tenant.monthlyRent);
  const [renewing, setRenewing] = useState(false);
  const [idPhotoHref, setIdPhotoHref] = useState('');
  const [contractHref, setContractHref] = useState('');

  // المرفقات تُحفظ في مجموعة مستقلة ويُخزَّن في المستأجر مرجع قصير فقط،
  // فنحوّل المرجع إلى رابط قابل للفتح عند عرض الملف.
  useEffect(() => {
    let cancelled = false;
    const resolve = async () => {
      try {
        if (isAttachmentRef(tenant.idPhotoUrl)) {
          const att = await loadAttachment(tenant.idPhotoUrl);
          if (!cancelled) setIdPhotoHref(att?.dataUrl || '');
        } else if (!cancelled) {
          setIdPhotoHref(tenant.idPhotoUrl || '');
        }
        if (isAttachmentRef(tenant.contractFileUrl)) {
          const att = await loadAttachment(tenant.contractFileUrl);
          if (!cancelled) setContractHref(att?.dataUrl || '');
        } else if (!cancelled) {
          setContractHref(tenant.contractFileUrl || '');
        }
      } catch {
        /* عرض المرفق اختياري */
      }
    };
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [tenant.idPhotoUrl, tenant.contractFileUrl]);

  const openRenewModal = () => {
    const today = getCairoDateParts().isoDate;
    let start = today;
    if (tenant.contractEnd && /^\d{4}-\d{2}-\d{2}$/.test(tenant.contractEnd)) {
      const dt = new Date(`${tenant.contractEnd}T12:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() + 1);
      start = dt.toISOString().slice(0, 10);
    }
    const pct = tenant.annualIncreasePercent || 0;
    const nextRent = pct > 0 ? Math.round(tenant.monthlyRent * (1 + pct / 100)) : tenant.monthlyRent;
    setRenewStart(start);
    setRenewMonths(12);
    setRenewApplyIncrease(pct > 0);
    setRenewRent(pct > 0 ? nextRent : tenant.monthlyRent);
    setShowRenewModal(true);
  };

  const computeRenewEndDate = (startIso: string, months: number): string => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso)) return startIso;
    const dt = new Date(`${startIso}T12:00:00Z`);
    dt.setUTCMonth(dt.getUTCMonth() + Math.max(1, months));
    dt.setUTCDate(dt.getUTCDate() - 1);
    return dt.toISOString().slice(0, 10);
  };

  const handleConfirmRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewStart || !Number.isFinite(renewRent) || renewRent <= 0) return;
    setRenewing(true);
    try {
      const newEnd = computeRenewEndDate(renewStart, renewMonths);
      await saveTenant(
        ownerId,
        {
          buildingId: tenant.buildingId,
          unitId: tenant.unitId,
          unitLabel: tenant.unitLabel,
          fullName: tenant.fullName,
          phone: tenant.phone,
          nationalId: tenant.nationalId,
          idPhotoUrl: tenant.idPhotoUrl,
          contractFileUrl: tenant.contractFileUrl,
          contractFileName: tenant.contractFileName,
          contractStart: renewStart,
          contractEnd: newEnd,
          monthlyRent: Math.round(renewRent * 100) / 100,
          rentDueDay: tenant.rentDueDay,
          securityDepositAmount: tenant.securityDepositAmount,
          securityDepositReturned: tenant.securityDepositReturned,
          annualIncreasePercent: tenant.annualIncreasePercent,
          annualIncreaseDate: newEnd,
          prepaidUntilMonth: tenant.prepaidUntilMonth,
          paymentRefCode: tenant.paymentRefCode,
          portalToken: tenant.portalToken,
          privateNote: tenant.privateNote,
          rating: tenant.rating,
        },
        tenant.id,
        settings
      );
      setShowRenewModal(false);
      setActionToast(`تم تجديد العقد حتى ${formatCairoDate(newEnd)} بإيجار ${formatEGP(renewRent)}.`);
    } catch (err) {
      setActionToast(err ? formatArabicFirestoreError(err) : 'تعذر تجديد العقد.');
    } finally {
      setRenewing(false);
    }
  };

  const effectivePortalToken = portalTokenOverride || tenant.portalToken || '';

  const tenantInvoices = useMemo(
    () =>
      invoices
        .filter((inv) => inv.tenantId === tenant.id)
        .sort((a, b) => b.monthKey.localeCompare(a.monthKey)),
    [invoices, tenant.id]
  );

  const tenantLogs = useMemo(
    () => messageLogs.filter((m) => m.tenantId === tenant.id),
    [messageLogs, tenant.id]
  );

  const primaryInvoice = useMemo(
    () => tenantInvoices.find((i) => i.status !== 'paid') || tenantInvoices[0] || null,
    [tenantInvoices]
  );

  const totals = useMemo(() => {
    const expected = tenantInvoices.reduce((s, inv) => s + inv.amount, 0);
    const paid = tenantInvoices.reduce((s, inv) => s + inv.paidAmount, 0);
    return {
      expected,
      paid,
      remaining: Math.max(0, expected - paid),
    };
  }, [tenantInvoices]);

  const rMeta = RATING_LABELS[tenant.rating] || RATING_LABELS.committed;

  const copyPaymentRef = async () => {
    try {
      await navigator.clipboard.writeText(tenant.paymentRefCode);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2000);
    } catch {
      // ignore
    }
  };

  const copyInvoicePayLink = async (inv: Invoice) => {
    if (!inv.paymentToken) return;
    try {
      await navigator.clipboard.writeText(buildPublicPaymentUrl(inv.paymentToken));
      setCopiedLinkId(inv.id);
      setTimeout(() => setCopiedLinkId(''), 2000);
    } catch {
      // ignore
    }
  };

  const handleSyncPortal = async () => {
    setSyncingPortal(true);
    setActionToast('');
    try {
      const tok = await ensureTenantPortalAndSync({
        ownerId,
        tenant,
        invoices,
        maintenanceRequests,
        ownerName: settings?.name || 'المالك',
      });
      setPortalTokenOverride(tok);
      setActionToast('تم تحديث ومزامنة بوابة المستأجر بنجاح.');
      setTimeout(() => setActionToast(''), 4000);
    } catch (err) {
      setActionToast(err ? formatArabicFirestoreError(err) : 'تعذر تحديث بوابة المستأجر.');
    } finally {
      setSyncingPortal(false);
    }
  };

  const copyPortalUrl = async () => {
    if (!effectivePortalToken) return;
    try {
      await navigator.clipboard.writeText(buildTenantPortalUrl(effectivePortalToken));
      setCopiedPortal(true);
      setTimeout(() => setCopiedPortal(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleSendPaymentLink = async () => {
    if (!primaryInvoice) {
      setActionToast('يرجى إصدار فاتورة شهر أولاً لنسخ أو مشاركة رابط الدفع.');
      return;
    }
    setSendingPayLink(true);
    setActionToast('');
    try {
      const url = buildPublicPaymentUrl(primaryInvoice.paymentToken);
      await navigator.clipboard.writeText(url).catch(() => {});
      setActionToast('تم نسخ رابط الدفع. استخدم «ابعت على واتساب» للإرسال المباشر للمستأجر.');
      setTimeout(() => setActionToast(''), 5000);
    } finally {
      setSendingPayLink(false);
    }
  };

  const buildWhatsAppHref = (includePortalOnly = false) => {
    const waPhone = normalizeEgyptWhatsApp(tenant.phone);
    const payUrl = primaryInvoice?.paymentToken
      ? buildPublicPaymentUrl(primaryInvoice.paymentToken)
      : '';
    const portalUrl = effectivePortalToken ? buildTenantPortalUrl(effectivePortalToken) : '';
    const msg =
      includePortalOnly && portalUrl
        ? [
            `أهلاً أ/ ${tenant.fullName}`,
            `رابط بوابة المستأجر الخاصة بك للوحدة (${tenant.unitLabel}):`,
            portalUrl,
            'من خلالها تقدر تتابع الرصيد، الإيصالات، الدفع، وطلبات الصيانة.',
          ].join('\n')
        : [
            `أهلاً أ/ ${tenant.fullName}`,
            `تفاصيل سداد الإيجار للوحدة: ${tenant.unitLabel}`,
            primaryInvoice ? `الشهر: ${formatCairoMonthYear(primaryInvoice.monthKey)}` : '',
            totals.remaining > 0 ? `المبلغ المطلوب سداده: ${formatEGP(totals.remaining)}` : '',
            `كود المرجع الخاص بك: ${tenant.paymentRefCode}`,
            payUrl ? `رابط الدفع ورفع الإيصال: ${payUrl}` : '',
            portalUrl ? `بوابة المستأجر الخاصة بك: ${portalUrl}` : '',
          ]
            .filter(Boolean)
            .join('\n');

    return `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`;
  };

  const handleAddManualInvoice = async () => {
    if (!/^\d{4}-\d{2}$/.test(newMonthKey)) return;
    setCreatingInv(true);
    try {
      await createManualInvoice({ ownerId, tenant, monthKey: newMonthKey, settings });
      setActionToast(`تم إصدار فاتورة شهر ${formatCairoMonthYear(newMonthKey)}.`);
      setTimeout(() => setActionToast(''), 4000);
    } catch (err) {
      setActionToast(err ? formatArabicFirestoreError(err) : 'تعذر إصدار فاتورة الشهر.');
    } finally {
      setCreatingInv(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="رجوع"
            className="no-print h-10 w-10 rounded-xl border border-amber-400/30 bg-[#081224] flex items-center justify-center text-[#F3DC93] hover:bg-[#132547] cursor-pointer"
          >
            <ArrowRight className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
                {tenant.fullName}
              </h1>
              {tenant.status === 'archived' && (
                <span className="text-xs font-bold text-amber-200 bg-amber-500/15 border border-amber-400/30 px-2 py-0.5 rounded-lg">
                  مؤرشف
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              {tenant.unitLabel} · تقييم المالك:{' '}
              <span className={`font-bold ${rMeta.colorClass}`}>{rMeta.label}</span>
              {tenant.prepaidUntilMonth && (
                <span className="text-emerald-300 font-semibold mr-2">
                  · مدفوع مقدماً حتى {formatCairoMonthYear(tenant.prepaidUntilMonth)}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="h-10 px-3.5 rounded-xl border border-amber-400/30 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4 text-[#D4AF37]" />
            <span>طباعة ملخص العقد</span>
          </button>

          {tenant.status === 'active' && (
            <button
              type="button"
              disabled={sendingPayLink}
              onClick={handleSendPaymentLink}
              className="h-10 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{sendingPayLink ? 'جاري النسخ...' : 'ابعت لينك الدفع'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={copyPaymentRef}
            className="h-10 px-3.5 rounded-xl border border-amber-400/30 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Copy className="w-4 h-4 text-[#D4AF37]" />
            <span className="font-mono">{copiedRef ? 'تم النسخ!' : tenant.paymentRefCode}</span>
          </button>

          {tenant.phone && (
            <a
              href={buildWhatsAppHref(false)}
              target="_blank"
              rel="noreferrer"
              className="h-10 px-3.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-500 inline-flex items-center gap-1.5"
            >
              <MessageCircle className="w-4 h-4" />
              <span>ابعت على واتساب</span>
            </a>
          )}
        </div>
      </div>

      {actionToast && (
        <div className="no-print rounded-xl border border-amber-400/35 bg-amber-500/15 px-4 py-3 text-xs sm:text-sm font-medium text-amber-100">
          {actionToast}
        </div>
      )}

      {/* Financial Totals */}
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">إجمالي الفواتير</div>
          <div className="text-lg sm:text-xl font-bold text-white tabular-nums mt-1">
            {formatEGP(totals.expected)}
          </div>
        </div>
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">إجمالي المحصل</div>
          <div className="text-lg sm:text-xl font-bold text-emerald-300 tabular-nums mt-1">
            {formatEGP(totals.paid)}
          </div>
        </div>
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">المتبقي</div>
          <div className="text-lg sm:text-xl font-bold text-[#F3DC93] tabular-nums mt-1">
            {formatEGP(totals.remaining)}
          </div>
        </div>
      </div>

      {/* Secure Tenant Portal Link Section */}
      {tenant.status === 'active' && (
        <section className="no-print aq-card-gold rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
              <Globe className="w-4 h-4 text-[#D4AF37]" />
              <span>بوابة المستأجر الخاصة (بدون تسجيل دخول)</span>
            </div>
            <p className="text-xs text-slate-300">
              رابط آمن يتيح للمستأجر متابعة الرصيد، سجل الإيصالات، الدفع، ورفع طلبات الصيانة بالصور.
            </p>
            {effectivePortalToken && (
              <div className="text-[11px] font-mono text-amber-200 break-all pt-1" dir="ltr">
                {buildTenantPortalUrl(effectivePortalToken)}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectivePortalToken ? (
              <>
                <button
                  type="button"
                  onClick={copyPortalUrl}
                  aria-label={copiedPortal ? "تم نسخ رابط البوابة" : "نسخ رابط البوابة"}
                  className="h-9 px-3 rounded-xl border border-amber-400/35 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPortal ? (
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedPortal ? 'تم النسخ' : 'نسخ رابط البوابة'}</span>
                </button>
                <a
                  href={`/portal/${effectivePortalToken}`}
                  target="_blank"
                  rel="noreferrer"
                  className="h-9 px-3 rounded-xl border border-amber-400/35 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>فتح البوابة</span>
                </a>
                {tenant.phone && (
                  <a
                    href={buildWhatsAppHref(true)}
                    target="_blank"
                    rel="noreferrer"
                    className="h-9 px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>إرسال البوابة واتساب</span>
                  </a>
                )}
              </>
            ) : null}
            <button
              type="button"
              disabled={syncingPortal}
              onClick={handleSyncPortal}
              className="h-9 px-3 rounded-xl aq-btn-gold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingPortal ? 'animate-spin' : ''}`} />
              <span>
                {syncingPortal
                  ? 'جاري المزامنة...'
                  : effectivePortalToken
                    ? 'تحديث البوابة'
                    : 'إنشاء رابط البوابة'}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* Contract & Personal Info Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 aq-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/15 pb-3">
            <h2 className="text-sm font-bold text-[#F3DC93]">بيانات العقد والمستأجر</h2>
            {tenant.status === 'active' && (
              <button
                type="button"
                onClick={openRenewModal}
                className="no-print h-8 px-3 rounded-lg aq-btn-gold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تجديد العقد</span>
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <div className="text-slate-400">رقم الموبايل</div>
              <div className="font-mono font-semibold text-white mt-1" dir="ltr">
                {tenant.phone || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">الرقم القومي</div>
              <div className="font-mono font-semibold text-white mt-1 tabular-nums" dir="ltr">
                {tenant.nationalId || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">الإيجار الشهري</div>
              <div className="font-bold text-[#F3DC93] mt-1 tabular-nums">
                {formatEGP(tenant.monthlyRent)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">يوم الاستحقاق الشهري</div>
              <div className="font-semibold text-white mt-1 tabular-nums">
                يوم {tenant.rentDueDay} من كل شهر
              </div>
            </div>
            <div>
              <div className="text-slate-400">بداية العقد</div>
              <div className="font-semibold text-white mt-1">
                {formatCairoDate(tenant.contractStart)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">نهاية العقد</div>
              <div className="font-semibold text-white mt-1">
                {formatCairoDate(tenant.contractEnd)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">مبلغ التأمين</div>
              <div className="font-bold text-white mt-1 tabular-nums">
                {formatEGP(tenant.securityDepositAmount)} ·{' '}
                <span className={tenant.securityDepositReturned ? 'text-emerald-300' : 'text-slate-400'}>
                  {tenant.securityDepositReturned ? 'تم رده' : 'محتجز'}
                </span>
              </div>
            </div>
            <div>
              <div className="text-slate-400">الزيادة السنوية</div>
              <div className="font-semibold text-white mt-1 tabular-nums">
                {tenant.annualIncreasePercent}% ·{' '}
                {tenant.annualIncreaseDate ? formatCairoDate(tenant.annualIncreaseDate) : 'غير محدد'}
              </div>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center gap-3 pt-3 border-t border-slate-800">
            {idPhotoHref ? (
              <a
                href={idPhotoHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-400/30 text-xs font-semibold text-[#F3DC93] hover:bg-[#132547]"
              >
                <ImageIcon className="w-4 h-4" />
                <span>عرض صورة البطاقة</span>
              </a>
            ) : (
              <span className="text-xs text-slate-400">لم تُرفع صورة بطاقة</span>
            )}

            {contractHref ? (
              <a
                href={contractHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-400/30 text-xs font-semibold text-[#F3DC93] hover:bg-[#132547]"
              >
                <FileText className="w-4 h-4" />
                <span>فتح العقد ({tenant.contractFileName || 'ملف'})</span>
              </a>
            ) : tenant.contractFileName ? (
              <span className="text-xs text-slate-400 inline-flex items-center gap-1">
                <FileText className="w-4 h-4 text-[#D4AF37]" />
                <span>العقد: {tenant.contractFileName}</span>
              </span>
            ) : null}
          </div>
        </div>

        {/* Private Owner Note */}
        <div className="aq-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93] border-b border-amber-400/15 pb-3">
            <Shield className="w-4 h-4 text-[#D4AF37]" />
            <span>ملاحظات المالك السرية</span>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <Star className="w-4 h-4 text-[#D4AF37]" />
            <span className="text-slate-400">التقييم:</span>
            <span className={`font-bold ${rMeta.colorClass}`}>{rMeta.label}</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed bg-[#081224] p-3.5 rounded-xl border border-slate-800">
            {tenant.privateNote || 'لا توجد ملاحظات مسجلة لهذا المستأجر.'}
          </p>
          {tenant.status === 'archived' && (
            <div className="text-xs text-amber-200 bg-amber-500/15 border border-amber-400/30 p-3 rounded-xl">
              تمت الأرشفة بتاريخ {formatCairoDate(tenant.archivedAt)} — {tenant.archiveReason}
            </div>
          )}
        </div>
      </div>

      {/* Full Payment & Invoice History */}
      <section className="aq-card rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-amber-400/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">سجل الفواتير والدفعات الكامل</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              جميع الفواتير بتوقيت القاهرة — بدون أي غرامات تأخير
            </p>
          </div>

          {tenant.status === 'active' && (
            <div className="no-print flex items-center gap-2">
              <input
                type="month"
                dir="ltr"
                value={newMonthKey}
                onChange={(e) => setNewMonthKey(e.target.value)}
                className="h-9 px-2.5 rounded-xl aq-input text-xs font-mono"
              />
              <button
                type="button"
                disabled={creatingInv}
                onClick={handleAddManualInvoice}
                className="h-9 px-3.5 rounded-xl aq-btn-gold text-xs inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إصدار فاتورة شهر</span>
              </button>
            </div>
          )}
        </div>

        {tenantInvoices.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            لا توجد فواتير مسجلة لهذا المستأجر حتى الآن.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {tenantInvoices.map((inv) => {
              const meta = INVOICE_STATUS_META[inv.status];
              const StatusIcon = meta.Icon;
              const rem = Math.max(0, inv.amount - inv.paidAmount);
              const link = paymentLinks.find((l) => l.invoiceId === inv.id) || null;
              return (
                <div key={inv.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-[#081224] border border-amber-400/25 text-[#D4AF37] flex items-center justify-center shrink-0">
                        <Calendar className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white">
                          {formatCairoMonthYear(inv.monthKey)}
                        </div>
                        <div className="text-xs text-slate-400 tabular-nums">
                          الاستحقاق: {inv.dueDate} · قيمة الإيجار: {formatEGP(inv.amount)} · المدفوع:{' '}
                          {formatEGP(inv.paidAmount)}
                          {rem > 0 ? ` · المتبقي: ${formatEGP(rem)}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="no-print flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1 text-xs font-bold ${meta.textClass}`}>
                        <StatusIcon className="w-4 h-4" />
                        <span>{inv.isPrepaid ? 'مدفوع مقدماً' : meta.label}</span>
                      </span>

                      {inv.paymentToken && (
                        <>
                          <button
                            type="button"
                            onClick={() => copyInvoicePayLink(inv)}
                            className="h-9 px-2.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-[#132547] inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedLinkId === inv.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-300" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedLinkId === inv.id ? 'نُسخ الرابط' : 'رابط الدفع'}</span>
                          </button>
                          <a
                            href={`/pay/${inv.paymentToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="h-9 px-2.5 rounded-lg border border-amber-400/30 text-xs font-semibold text-[#F3DC93] hover:bg-[#132547] inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>معاينة</span>
                          </a>
                        </>
                      )}

                      {inv.status === 'pending_review' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void approvePendingInvoicePayment(inv, link, tenant.phone).catch((err) => {
                                setActionToast(formatArabicFirestoreError(err));
                              });
                            }}
                            className="h-9 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-500 cursor-pointer"
                          >
                            تأكيد الدفع
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void rejectPendingPaymentLink(inv, link).catch((err) => {
                                setActionToast(formatArabicFirestoreError(err));
                              });
                            }}
                            className="h-9 px-3 rounded-lg border border-rose-500/40 text-rose-300 text-xs font-semibold hover:bg-rose-500/15 cursor-pointer"
                          >
                            رفض
                          </button>
                        </>
                      )}

                      {inv.status !== 'paid' && inv.status !== 'pending_review' && tenant.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => {
                            void markInvoicePaidManually({
                              invoice: inv,
                              tenantPhone: tenant.phone,
                              settings,
                            }).catch((err) => {
                              setActionToast(formatArabicFirestoreError(err));
                            });
                          }}
                          className="h-9 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 cursor-pointer"
                        >
                          تم الدفع
                        </button>
                      )}

                      {inv.status !== 'paid' && tenant.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => setSelectedInvoice(inv)}
                          className="h-9 px-3 rounded-lg border border-amber-400/35 text-xs font-semibold text-[#F3DC93] hover:bg-[#132547] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>تسجيل دفعة / مقدم</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {(inv.screenshotUrl || link?.screenshotUrl) && (
                    <div className="mr-0 sm:mr-12 rounded-xl border border-slate-800 bg-[#081224] p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                      <img
                        src={inv.screenshotUrl || link?.screenshotUrl}
                        alt="إيصال التحويل"
                        className="w-24 h-24 rounded-lg object-cover border border-amber-400/25 bg-[#060D1D] shrink-0"
                      />
                      <div className="text-xs space-y-1 text-slate-300">
                        <div className="font-bold text-white">صورة إيصال التحويل المرفوعة</div>
                        {link?.extractedTxId && (
                          <div>
                            رقم العملية:{' '}
                            <span className="font-mono font-bold text-[#F3DC93]">
                              {link.extractedTxId}
                            </span>
                          </div>
                        )}
                        {link?.screenshotReviewNote && (
                          <div className="text-slate-400">{link.screenshotReviewNote}</div>
                        )}
                      </div>
                    </div>
                  )}

                  {inv.payments && inv.payments.length > 0 && (
                    <div className="mr-0 sm:mr-12 rounded-xl bg-[#081224] border border-slate-800 divide-y divide-slate-800">
                      {inv.payments.map((p) => (
                        <div
                          key={p.id}
                          className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 text-slate-300">
                            <span className="font-bold text-emerald-300 tabular-nums">
                              {formatEGP(p.amount)}
                            </span>
                            <span>· {PAYMENT_METHOD_LABELS[p.method] || p.method}</span>
                            {p.reference && (
                              <span className="font-mono text-slate-400">({p.reference})</span>
                            )}
                            {p.note && <span className="text-slate-400">— {p.note}</span>}
                          </div>
                          <span className="font-mono text-slate-400 tabular-nums">{p.date}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Tenant Message Log */}
      <section className="no-print aq-card rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-amber-400/15 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquareText className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-base font-bold text-white">
              سجل الرسائل والتذكيرات ({tenantLogs.length})
            </h2>
          </div>
          <span className="text-[13px] text-slate-400">سجل الرسائل الموثقة</span>
        </div>

        {tenantLogs.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-slate-400">
            لا توجد رسائل مسجلة بعد. استخدم زر «ابعت على واتساب» أعلاه لفتح المحادثة مباشرة.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {tenantLogs.map((log) => (
              <div key={log.id} className="p-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">
                      {log.channel === 'whatsapp' ? 'واتساب' : 'رسالة SMS'}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="font-semibold text-[#F3DC93]">
                      {MESSAGE_TYPE_AR[log.messageType] || log.messageType}
                    </span>
                  </div>
                  <span
                    className={`font-bold ${
                      log.status === 'delivered'
                        ? 'text-emerald-300'
                        : log.status === 'sent'
                          ? 'text-sky-300'
                          : 'text-rose-300'
                    }`}
                  >
                    {log.status === 'delivered'
                      ? 'تم التسليم'
                      : log.status === 'sent'
                        ? 'تم الإرسال'
                        : 'فشل الإرسال'}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed bg-[#081224] p-2.5 rounded-lg border border-slate-800">
                  {log.body}
                </p>
                {log.errorMessage && (
                  <div className="text-[11px] text-rose-300">{log.errorMessage}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {showRenewModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmRenew}
            className="w-full max-w-md bg-[#0B172F] rounded-2xl border border-amber-400/35 p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-amber-400/15 pb-3">
              <h3 className="text-base font-bold text-[#F3DC93]">تجديد عقد الإيجار</h3>
              <button
                type="button"
                onClick={() => setShowRenewModal(false)}
                className="text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
              >
                إغلاق
              </button>
            </div>
            <div className="text-xs text-slate-300">
              المستأجر: <strong className="text-white">{tenant.fullName}</strong> ({tenant.unitLabel})
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-semibold text-slate-300 block">بداية العقد الجديد</span>
                <input
                  type="date"
                  dir="ltr"
                  required
                  value={renewStart}
                  onChange={(e) => setRenewStart(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl aq-input font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-300 block">المدة (شهور)</span>
                <select
                  value={renewMonths}
                  onChange={(e) => setRenewMonths(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl aq-input"
                >
                  <option value={6}>6 شهور</option>
                  <option value={12}>سنة (12 شهر)</option>
                  <option value={24}>سنتان (24 شهر)</option>
                  <option value={36}>3 سنوات (36 شهر)</option>
                </select>
              </label>
            </div>
            <div className="text-[11px] text-slate-300 bg-[#081224] rounded-lg px-3 py-2 border border-slate-800">
              تاريخ نهاية العقد الجديد:{' '}
              <strong className="font-mono text-[#F3DC93]" dir="ltr">
                {computeRenewEndDate(renewStart, renewMonths)}
              </strong>
            </div>
            {tenant.annualIncreasePercent > 0 && (
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={renewApplyIncrease}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRenewApplyIncrease(checked);
                    setRenewRent(
                      checked
                        ? Math.round(tenant.monthlyRent * (1 + tenant.annualIncreasePercent / 100))
                        : tenant.monthlyRent
                    );
                  }}
                  className="accent-[#D4AF37]"
                />
                <span>تطبيق الزيادة السنوية ({tenant.annualIncreasePercent}%) تلقائياً</span>
              </label>
            )}
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-300 block">الإيجار الشهري الجديد</span>
              <input
                type="number"
                min={1}
                step="any"
                required
                dir="ltr"
                value={renewRent}
                onChange={(e) => setRenewRent(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl aq-input font-mono"
              />
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRenewModal(false)}
                className="h-10 px-4 rounded-xl border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-[#132547] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={renewing}
                className="h-10 px-4 rounded-xl aq-btn-gold text-xs disabled:opacity-60 cursor-pointer"
              >
                {renewing ? 'جاري التجديد...' : 'تأكيد تجديد العقد'}
              </button>
            </div>
          </form>
        </div>
      )}

      {selectedInvoice && (
        <PaymentModal
          invoice={selectedInvoice}
          tenant={tenant}
          allInvoices={invoices}
          settings={settings}
          onClose={() => setSelectedInvoice(null)}
        />
      )}
    </div>
  );
};
