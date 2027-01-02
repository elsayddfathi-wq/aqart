import React, { useCallback, useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  RefreshCw,
  Smartphone,
  Upload,
} from 'lucide-react';
import {
  checkFirestoreConnectionNow,
  db,
  isTransientFirestoreConnectivityError,
  markFirestoreConnected,
  reportFirestoreNetworkError,
  storage,
} from '../firebase';
import { PaymentLink, ScreenshotStatus } from '../types';
import {
  formatCairoDate,
  formatCairoMonthYear,
  formatEGP,
  getCairoDateParts,
} from '../utils/cairoTime';
import {
  buildTxKey,
  clampText,
  compressImageToBase64,
  isSafeImageSrc,
  sanitizeSafeHttpsUrl,
} from '../utils/validation';
import { sanitizeOwnerName } from '../utils/ownerIdentity';
import { buildQrMatrix, qrSvgPath } from '../utils/qrcode';
import { PUSH_API_BASE } from '../utils/pwa';
import { AqaratiLogo } from './AqaratiLogo';

interface PublicPaymentPageProps {
  paymentToken: string;
}

function dataUrlToBlob(dataUrl: string, mimeType: string): Blob {
  const b64 = dataUrl.split(',')[1] || '';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    arr[i] = bin.charCodeAt(i);
  }
  return new Blob([arr], { type: mimeType || 'image/jpeg' });
}


/** Fire-and-forget push to the owner's devices; the receipt is already saved. */
async function notifyOwnerOfReceipt(data: PaymentLink): Promise<void> {
  const subscription = data.pushSubscription;
  if (!subscription || !subscription.endpoint || !subscription.keys?.p256dh) return;
  try {
    await fetch(`${PUSH_API_BASE}/api/notify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subscription,
        title: 'إيصال تحويل جديد',
        body: `${data.tenantName} رفع إيصال ${formatEGP(data.remainingAmount > 0 ? data.remainingAmount : data.amount)} — ${data.unitLabel}`,
        url: '/',
      }),
      keepalive: true,
    });
  } catch {
    // Push is a courtesy; never block the tenant on it.
  }
}

export const PublicPaymentPage: React.FC<PublicPaymentPageProps> = ({ paymentToken }) => {
  const [linkData, setLinkData] = useState<PaymentLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const [manualTxId, setManualTxId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [submitMessage, setSubmitMessage] = useState('');
  const [submitError, setSubmitError] = useState('');

  const loadLink = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setLoadError('');

    const attemptRead = async () => getDoc(doc(db, 'paymentLinks', paymentToken));

    try {
      let snap;
      try {
        snap = await attemptRead();
      } catch (firstErr) {
        if (!isTransientFirestoreConnectivityError(firstErr)) throw firstErr;
        // Single retry with backoff before showing a tenant-friendly message.
        await new Promise((resolve) => window.setTimeout(resolve, 800));
        snap = await attemptRead();
      }
      markFirestoreConnected();
      if (!snap.exists()) {
        setNotFound(true);
        setLinkData(null);
      } else {
        const data = snap.data() as PaymentLink;
        setLinkData(data);
        if (data.screenshotUrl) {
          setPreviewUrl(data.screenshotUrl);
          setAgreed(true);
        }
      }
    } catch (err) {
      if (isTransientFirestoreConnectivityError(err)) {
        reportFirestoreNetworkError(err);
        setLoadError('تعذر تحميل بيانات الدفع مؤقتاً بسبب الاتصال. يرجى إعادة المحاولة بعد لحظات.');
      } else {
        setNotFound(true);
      }
    } finally {
      setLoading(false);
    }
  }, [paymentToken]);

  useEffect(() => {
    void loadLink();
  }, [loadLink]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      setSubmitError('تعذر النسخ تلقائياً. يرجى نسخ الرقم يدوياً.');
    }
  };

  const handleUploadScreenshot = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !linkData) return;

    setUploading(true);
    setSubmitError('');
    setSubmitMessage('');

    try {
      const { dataUrl, mimeType } = await compressImageToBase64(file, 960, 0.78);
      setPreviewUrl(dataUrl);

      // رفع الإيصال على Firebase Storage، ولو التخزين مش متاح أو القواعد رفضت
      // نحفظ الصورة مضغوطة داخل نفس الحقل (data URL) لحد ما تتنشر قواعد التخزين.
      let proofUrl = '';
      try {
        const blob = dataUrlToBlob(dataUrl, mimeType);
        const storageRef = ref(storage, `paymentProofs/${paymentToken}/${Date.now()}_receipt.jpg`);
        await uploadBytes(storageRef, blob, { contentType: mimeType || 'image/jpeg' });
        proofUrl = await getDownloadURL(storageRef);
      } catch {
        proofUrl = '';
      }
      if (!proofUrl) {
        const inline = await compressImageToBase64(file, 720, 0.55);
        let candidate = inline.dataUrl;
        if (candidate.length > 99000) {
          const smaller = await compressImageToBase64(file, 560, 0.42);
          candidate = smaller.dataUrl;
        }
        if (candidate.length > 99000) {
          const tiny = await compressImageToBase64(file, 420, 0.35);
          candidate = tiny.dataUrl;
        }
        if (candidate.length > 99000) {
          setSubmitError('حجم صورة الإيصال كبير. صوّر الإيصال بإضاءة أوضح أو ابعته للمالك على واتساب.');
          return;
        }
        proofUrl = candidate;
      }

      const txId = clampText(manualTxId, 120);
      let isDuplicateTx = false;
      if (txId.length >= 3) {
        const txKey = buildTxKey(linkData.ownerId, txId);
        const usedSnap = await getDoc(doc(db, 'usedTransactions', txKey));
        if (usedSnap.exists() && usedSnap.data()?.invoiceId !== linkData.invoiceId) {
          isDuplicateTx = true;
        }
      }

      const nextScreenshotStatus: ScreenshotStatus = isDuplicateTx
        ? 'rejected_duplicate'
        : 'pending_review';
      const reviewNote = isDuplicateTx
        ? `رقم العملية (${txId}) مستخدم سابقاً في فاتورة أخرى — مرفوض.`
        : 'تم رفع إيصال التحويل بنجاح وبانتظار مراجعة وتأكيد المالك.';

      await updateDoc(doc(db, 'paymentLinks', paymentToken), {
        screenshotUrl: proofUrl,
        screenshotStatus: nextScreenshotStatus,
        screenshotReviewNote: clampText(reviewNote, 500),
        extractedAmount: 0,
        extractedDate: getCairoDateParts().isoDate,
        extractedRef: clampText(linkData.paymentRefCode, 60),
        extractedTxId: txId,
        extractedMethod: '',
        extractedConfidence: 0,
        status: 'pending_review',
        submittedAt: getCairoDateParts().isoDate,
        updatedAt: serverTimestamp(),
      });

      if (isDuplicateTx) {
        setSubmitError(reviewNote);
      } else {
        setSubmitMessage('تم رفع صورة التحويل بنجاح وإرسالها للمالك للمراجعة والتأكيد.');
        void notifyOwnerOfReceipt(linkData);
      }

      await loadLink();
    } catch (err) {
      if (isTransientFirestoreConnectivityError(err)) {
        reportFirestoreNetworkError(err);
      }
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      // eslint-disable-next-line no-console
      console.warn('[receipt-upload] failed', code, String(err));
      if (code.includes('storage/')) {
        setSubmitError('تعذر رفع صورة الإيصال الآن. يرجى التأكد من تفعيل مخزن الملفات أو إرسال الإيصال للمالك عبر واتساب.');
      } else {
        setSubmitError('تعذر حفظ إيصال التحويل الآن. يرجى المحاولة مرة أخرى.');
      }
    } finally {
      setUploading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#060D1D] flex items-center justify-center p-4" dir="rtl">
        <div className="text-sm font-semibold text-[#F3DC93]">جاري تحميل بيانات فاتورة الإيجار...</div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#060D1D] flex items-center justify-center p-4" dir="rtl">
        <div className="max-w-md w-full aq-card rounded-2xl p-8 text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-lg font-bold font-display text-white">تعذر تحميل بيانات الدفع</h1>
          <p className="text-sm text-slate-300 leading-relaxed">{loadError}</p>
          <button
            type="button"
            onClick={async () => {
              await checkFirestoreConnectionNow(true);
              await loadLink();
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

  if (notFound || !linkData) {
    return (
      <div className="min-h-screen bg-[#060D1D] flex items-center justify-center p-4" dir="rtl">
        <div className="max-w-md w-full aq-card rounded-2xl p-8 text-center space-y-3">
          <AlertCircle className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-bold font-display text-white">الرابط غير صحيح أو منتهي</h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            يرجى التأكد من الرابط المرسل إليك عبر واتساب، أو التواصل مباشرة مع المالك لإصدار رابط جديد.
          </p>
        </div>
      </div>
    );
  }

  const amountDue = linkData.remainingAmount > 0 ? linkData.remainingAmount : linkData.amount;
  const safeInstapayLink = sanitizeSafeHttpsUrl(linkData.instapayLink);
  const safeInstapayIpa = String(linkData.instapayIpa || '').trim();
  const hasInstaPay = Boolean(safeInstapayLink || safeInstapayIpa);
  const walletList = [
    { key: 'vodafone', label: 'فودافون كاش', num: String(linkData.wallets?.vodafoneCash || '').trim() },
    { key: 'etisalat', label: 'اتصالات كاش', num: String(linkData.wallets?.etisalatCash || '').trim() },
    { key: 'orange', label: 'أورنج كاش', num: String(linkData.wallets?.orangeCash || '').trim() },
    { key: 'wepay', label: 'WE Pay', num: String(linkData.wallets?.wePay || '').trim() },
  ].filter((w) => Boolean(w.num));
  const hasAnyReceivingAccount = hasInstaPay || walletList.length > 0;
  const safeOwnerName = sanitizeOwnerName(linkData.ownerName, 'المالك');
  const isPaid = linkData.status === 'paid';

  // QR content: the InstaPay payment link when the owner saved one (any phone
  // camera opens it and the InstaPay app takes over), otherwise the IPA itself.
  const instapayQrPayload = safeInstapayLink || safeInstapayIpa;
  // Computed inline rather than with useMemo: this component returns early
  // above, and a hook after an early return breaks the render.
  const instapayQr = (() => {
    if (!instapayQrPayload) return null;
    try {
      return buildQrMatrix(instapayQrPayload);
    } catch {
      return null;
    }
  })();

  let stepCounter = 1;
  const instapayStepNum = hasInstaPay ? stepCounter++ : 0;
  const walletStepNum = walletList.length > 0 ? stepCounter++ : 0;
  const uploadStepNum = stepCounter;

  return (
    <div className="min-h-screen bg-[#060D1D] py-6 px-4 sm:py-10" dir="rtl">
      <div className="max-w-lg mx-auto space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-2">
          <AqaratiLogo size="md" subtitle="بوابة سداد الإيجار الآمنة" />
          <span className="text-[13px] font-semibold text-slate-400">بدون غرامات تأخير</span>
        </div>

        {/* Invoice Card */}
        <section className="aq-card-gold rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="space-y-1 border-b border-[rgba(212,175,55,0.2)] pb-4">
            <div className="text-[13px] text-slate-400">المستأجر</div>
            <h1 className="text-xl font-bold font-display text-[#F3DC93]">{linkData.tenantName}</h1>
            <div className="text-sm text-slate-300">
              {linkData.unitLabel} · المالك: {safeOwnerName}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-[13px] text-slate-400">شهر الإيجار</div>
              <div className="font-bold text-white mt-1">
                {formatCairoMonthYear(linkData.monthKey)}
              </div>
            </div>
            <div>
              <div className="text-[13px] text-slate-400">تاريخ الاستحقاق</div>
              <div className="font-semibold text-white mt-1 font-mono">
                {formatCairoDate(linkData.dueDate)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-[#081224] border border-slate-800 p-4 flex items-center justify-between">
            <div>
              <div className="text-[13px] font-medium text-slate-400">
                {isPaid ? 'تم السداد بالكامل' : 'المبلغ المطلوب سداده'}
              </div>
              <div
                className={`text-2xl sm:text-3xl font-bold font-mono tabular-nums mt-1 ${
                  isPaid ? 'text-emerald-300' : 'text-[#F3DC93]'
                }`}
              >
                {formatEGP(isPaid ? linkData.amount : amountDue)}
              </div>
            </div>
            {linkData.paidAmount > 0 && !isPaid && (
              <div className="text-left text-[13px] text-slate-300 font-mono tabular-nums">
                <div>الإجمالي: {formatEGP(linkData.amount)}</div>
                <div className="text-emerald-300 font-semibold mt-0.5">
                  مدفوع: {formatEGP(linkData.paidAmount)}
                </div>
              </div>
            )}
          </div>

          {isPaid ? (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/15 p-5 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-300 mx-auto" />
              <div className="text-base font-bold text-emerald-200">
                تم تأكيد سداد هذه الفاتورة بالكامل
              </div>
              <p className="text-[13px] text-emerald-200/90 leading-relaxed">
                {linkData.screenshotReviewNote ||
                  'تم تسجيل السداد وإيقاف رسائل التذكير لهذا الشهر.'}
              </p>
            </div>
          ) : !hasAnyReceivingAccount ? (
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-6 text-center space-y-2">
              <AlertCircle className="w-9 h-9 text-amber-300 mx-auto" />
              <div className="text-base font-bold text-amber-200">
                المالك لم يضف حسابات استلام بعد
              </div>
              <p className="text-[13px] text-slate-300 leading-relaxed">
                لا يمكن إتمام التحويل أو رفع الإيصال حالياً حتى يضيف المالك ({safeOwnerName}) حساب إنستاباي أو محفظة إلكترونية من إعدادات الحساب.
              </p>
            </div>
          ) : (
            <>
              {!agreed && (
                <button
                  type="button"
                  onClick={() => setAgreed(true)}
                  className="w-full min-h-[52px] rounded-2xl aq-btn-gold text-base transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CreditCard className="w-5 h-5" />
                  <span>موافق وادفع</span>
                </button>
              )}

              {agreed && (
                <div className="space-y-5 pt-2 border-t border-[rgba(212,175,55,0.2)]">
                  {/* Reference Code Instruction */}
                  <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 space-y-2">
                    <div className="text-[13px] font-bold text-amber-200">
                      ملاحظة قبل التحويل:
                    </div>
                    <p className="text-[13px] text-amber-100 leading-relaxed">
                      اكتب كود المرجع التالي في خانة <strong>ملاحظات التحويل (Note)</strong> لمطابقة دفعتك بسرعة:
                    </p>
                    <div className="flex items-center justify-between gap-2 bg-[#081224] border border-amber-400/35 rounded-xl px-3.5 py-2.5">
                      <span className="font-mono text-base font-bold text-[#F3DC93]" dir="ltr">
                        {linkData.paymentRefCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('ref', linkData.paymentRefCode)}
                        className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg aq-btn-gold text-[13px] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === 'ref' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'ref' ? 'تم النسخ' : 'نسخ الكود'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Step 1: InstaPay */}
                  {hasInstaPay && (
                    <div className="rounded-2xl border border-slate-800 bg-[#081224] p-4 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
                        <CreditCard className="w-4 h-4 text-[#D4AF37]" />
                        <span>{instapayStepNum}) التحويل عبر إنستاباي (InstaPay)</span>
                      </div>

                      {safeInstapayLink && (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <a
                            href={safeInstapayLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 min-h-[44px] rounded-xl aq-btn-gold text-sm flex items-center justify-center gap-2"
                          >
                            <span>ادفع بإنستاباي</span>
                            <ExternalLink className="w-4 h-4" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopy('instapayLink', safeInstapayLink)}
                            className="min-h-[44px] px-3 rounded-xl border border-slate-700 bg-[#0B172F] text-[13px] font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {copiedKey === 'instapayLink' ? (
                              <Check className="w-4 h-4 text-emerald-300" />
                            ) : (
                              <Copy className="w-4 h-4 text-[#D4AF37]" />
                            )}
                            <span>{copiedKey === 'instapayLink' ? 'تم النسخ' : 'نسخ الرابط'}</span>
                          </button>
                        </div>
                      )}

                      {instapayQr && (
                        <div className="rounded-xl bg-white p-3">
                          <div className="text-center text-[12px] font-semibold text-slate-700 mb-1.5">
                            امسح الكود بكاميرا الموبايل للدفع عبر إنستاباي
                          </div>
                          <svg
                            viewBox={`0 0 ${instapayQr.size} ${instapayQr.size}`}
                            className="mx-auto block w-40 h-40"
                            role="img"
                            aria-label="كود QR للدفع عبر إنستاباي"
                          >
                            <rect width={instapayQr.size} height={instapayQr.size} fill="#ffffff" />
                            <path
                              d={qrSvgPath(instapayQr)}
                              fill="#0B172F"
                              shapeRendering="crispEdges"
                            />
                          </svg>
                          <div className="mt-1.5 text-center text-[12px] text-slate-700">
                            إنستاباي —{' '}
                            <span dir="ltr" className="font-mono font-bold">
                              {safeInstapayIpa || 'العنوان غير مسجّل'}
                            </span>
                          </div>
                        </div>
                      )}

                      {!safeInstapayIpa && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[13px] text-amber-200 leading-relaxed">
                          المالك لم يسجّل عنوان إنستاباي بعد. استخدم زر «ادفع بإنستاباي» أو أحد أرقام المحافظ أدناه.
                        </div>
                      )}

                      {safeInstapayIpa && (
                        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#0B172F] border border-slate-700 px-3 py-2.5">
                          <div className="min-w-0">
                            <div className="text-[13px] text-slate-400">عنوان الدفع (IPA)</div>
                            <div className="font-mono text-sm font-bold text-white truncate" dir="ltr">
                              {safeInstapayIpa}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopy('ipa', safeInstapayIpa)}
                            className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-700 bg-[#081224] text-[13px] font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'ipa' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />}
                            <span>{copiedKey === 'ipa' ? 'تم النسخ' : 'نسخ IPA'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Step 2: Mobile Wallets */}
                  {walletList.length > 0 && (
                    <div className="rounded-2xl border border-slate-800 bg-[#081224] p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
                        <Smartphone className="w-4 h-4 text-[#D4AF37]" />
                        <span>{walletStepNum}) المحافظ الإلكترونية للمالك ({safeOwnerName})</span>
                      </div>
                      <div className="space-y-2">
                        {walletList.map((w) => (
                          <div
                            key={w.key}
                            className="flex items-center justify-between gap-2 rounded-xl bg-[#0B172F] border border-slate-700 px-3 py-2.5"
                          >
                            <div>
                              <div className="text-[13px] text-slate-400">{w.label}</div>
                              <div className="font-mono text-sm font-bold text-white tabular-nums" dir="ltr">
                                {w.num}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopy(w.key, w.num)}
                              className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-700 bg-[#081224] text-[13px] font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === w.key ? (
                                <Check className="w-3.5 h-3.5 text-emerald-300" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />
                              )}
                              <span>{copiedKey === w.key ? 'تم النسخ' : 'نسخ الرقم'}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Step 3: Upload Screenshot */}
                  <div className="rounded-2xl border border-slate-800 bg-[#081224] p-4 space-y-3">
                    <div className="text-sm font-bold text-[#F3DC93]">
                      {uploadStepNum}) رفع إيصال التحويل (لتأكيد الدفع)
                    </div>
                    <p className="text-[13px] text-slate-400 leading-relaxed">
                      بعد إتمام التحويل، ارفع صورة الإيصال لإرسالها مباشرة إلى المالك للمراجعة والاعتماد.
                    </p>

                    <div>
                      <label className="block text-[13px] font-semibold text-slate-300 mb-1">
                        رقم العملية المرجعي من الإيصال (اختياري)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={manualTxId}
                        onChange={(e) => setManualTxId(e.target.value)}
                        placeholder="مثال: IPN123456"
                        className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                      />
                    </div>

                    <label className="w-full min-h-[96px] rounded-xl border-2 border-dashed border-[rgba(212,175,55,0.45)] hover:border-[#D4AF37] bg-[#0B172F] flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors">
                      <Upload className="w-6 h-6 text-[#D4AF37]" />
                      <span className="text-sm font-semibold text-[#F3DC93]">
                        {uploading ? 'جاري رفع إيصال التحويل...' : 'اضغط لرفع صورة إيصال التحويل'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploading}
                        onChange={handleUploadScreenshot}
                        className="hidden"
                      />
                    </label>

                    {isSafeImageSrc(previewUrl) && (
                      <div className="rounded-xl overflow-hidden border border-slate-700 bg-[#0B172F] p-2">
                        <img
                          src={previewUrl}
                          alt="إيصال التحويل"
                          className="max-h-56 mx-auto rounded-lg object-contain"
                        />
                      </div>
                    )}

                    {linkData.screenshotStatus === 'pending_review' && !submitError && (
                      <div className="rounded-xl border border-sky-400/35 bg-sky-500/15 p-3.5 text-[13px] text-sky-200 flex items-start gap-2">
                        <Clock className="w-4 h-4 shrink-0 mt-0.5 text-sky-300" />
                        <div>
                          <div className="font-bold">الإيصال قيد مراجعة المالك</div>
                          <div className="mt-0.5">{linkData.screenshotReviewNote}</div>
                        </div>
                      </div>
                    )}

                    {(linkData.screenshotStatus === 'rejected_duplicate' ||
                      linkData.screenshotStatus === 'rejected_by_owner' ||
                      submitError) && (
                      <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5 text-[13px] text-rose-200 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>{submitError || linkData.screenshotReviewNote}</div>
                      </div>
                    )}

                    {submitMessage && (
                      <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-3.5 text-[13px] text-emerald-200 flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                        <div>{submitMessage}</div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
