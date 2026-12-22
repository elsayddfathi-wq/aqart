import React, { useCallback, useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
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
  formatArabicFirestoreError,
  isTransientFirestoreConnectivityError,
  markFirestoreConnected,
  reportFirestoreNetworkError,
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
import { AqaratiLogo } from './AqaratiLogo';

interface PublicPaymentPageProps {
  paymentToken: string;
}

export const PublicPaymentPage: React.FC<PublicPaymentPageProps> = ({ paymentToken }) => {
  const [linkData, setLinkData] = useState<PaymentLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Screenshot upload state (Spark client-only)
  const [manualTxId, setManualTxId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [submitMessage, setSubmitMessage] = useState('');
  const [submitError, setSubmitError] = useState('');

  const loadLink = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    setLoadError('');
    try {
      const snap = await getDoc(doc(db, 'paymentLinks', paymentToken));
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
        setLoadError(formatArabicFirestoreError(err));
      } else {
        setNotFound(true);
      }
    } finally {
      setLoading(false);
    }
  }, [paymentToken]);

  useEffect(() => {
    loadLink();
  }, [loadLink]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleUploadScreenshot = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !linkData) return;

    setUploading(true);
    setSubmitError('');
    setSubmitMessage('');

    try {
      const { dataUrl } = await compressImageToBase64(file, 760, 0.72);
      setPreviewUrl(dataUrl);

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
        : 'تم رفع إيصال التحويل من المستأجر بانتظار مراجعة وتأكيد المالك (الفحص التلقائي بالذكاء الاصطناعي يتفعّل لاحقًا).';

      await updateDoc(doc(db, 'paymentLinks', paymentToken), {
        screenshotUrl: dataUrl,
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
        setSubmitMessage(
          'تم رفع صورة التحويل بنجاح وإرسالها للمالك للمراجعة والتأكيد. (الفحص الآلي بالذكاء الاصطناعي يتفعّل لاحقًا)'
        );
      }

      await loadLink();
    } catch (err) {
      if (isTransientFirestoreConnectivityError(err)) {
        reportFirestoreNetworkError(err);
      }
      setSubmitError(formatArabicFirestoreError(err));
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
          <h1 className="text-lg font-bold text-white">تعذر الاتصال بقاعدة البيانات</h1>
          <p className="text-sm text-slate-300 leading-relaxed">{loadError}</p>
          <button
            type="button"
            onClick={async () => {
              await checkFirestoreConnectionNow(true);
              await loadLink();
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl aq-btn-gold px-5 py-2.5 text-sm cursor-pointer"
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
          <h1 className="text-lg font-bold text-white">رابط الدفع غير صالح أو منتهي</h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            يرجى التأكد من الرابط المرسل إليك عبر واتساب، أو التواصل مباشرة مع المالك.
          </p>
        </div>
      </div>
    );
  }

  const amountDue = linkData.remainingAmount > 0 ? linkData.remainingAmount : linkData.amount;
  const walletList = [
    { key: 'vodafone', label: 'فودافون كاش', num: linkData.wallets?.vodafoneCash },
    { key: 'etisalat', label: 'اتصالات كاش', num: linkData.wallets?.etisalatCash },
    { key: 'orange', label: 'أورنج كاش', num: linkData.wallets?.orangeCash },
    { key: 'wepay', label: 'WE Pay', num: linkData.wallets?.wePay },
  ].filter((w) => Boolean(w.num));

  const isPaid = linkData.status === 'paid';

  return (
    <div className="min-h-screen bg-[#060D1D] py-6 px-4 sm:py-10" dir="rtl">
      <div className="max-w-lg mx-auto space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-2">
          <AqaratiLogo size="md" subtitle="بوابة سداد الإيجار الآمنة" />
          <span className="text-xs font-semibold text-slate-400">بدون أي غرامات تأخير</span>
        </div>

        {/* Invoice Card */}
        <section className="aq-card-gold rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="space-y-1 border-b border-[rgba(212,175,55,0.2)] pb-4">
            <div className="text-xs text-slate-400">المستأجر</div>
            <h1 className="text-xl font-bold text-[#F3DC93]">{linkData.tenantName}</h1>
            <div className="text-sm text-slate-300">{linkData.unitLabel}</div>
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs text-slate-400">شهر الإيجار</div>
              <div className="font-bold text-white mt-1">
                {formatCairoMonthYear(linkData.monthKey)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">تاريخ الاستحقاق</div>
              <div className="font-semibold text-white mt-1">
                {formatCairoDate(linkData.dueDate)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-[#081224] border border-slate-800 p-4 flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-slate-400">
                {isPaid ? 'تم السداد بالكامل' : 'المبلغ المطلوب سداده'}
              </div>
              <div
                className={`text-2xl sm:text-3xl font-bold tabular-nums mt-1 ${
                  isPaid ? 'text-emerald-300' : 'text-[#F3DC93]'
                }`}
              >
                {formatEGP(isPaid ? linkData.amount : amountDue)}
              </div>
            </div>
            {linkData.paidAmount > 0 && !isPaid && (
              <div className="text-left text-xs text-slate-300 tabular-nums">
                <div>إجمالي الفاتورة: {formatEGP(linkData.amount)}</div>
                <div className="text-emerald-300 font-semibold mt-0.5">
                  مدفوع سابقاً: {formatEGP(linkData.paidAmount)}
                </div>
              </div>
            )}
          </div>

          {/* Paid State */}
          {isPaid ? (
            <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/15 p-5 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-300 mx-auto" />
              <div className="text-base font-bold text-emerald-200">
                تم تأكيد سداد هذه الفاتورة بالكامل
              </div>
              <p className="text-xs text-emerald-200/90 leading-relaxed">
                {linkData.screenshotReviewNote ||
                  'تم تسجيل السداد وإيقاف رسائل التذكير لهذا الشهر.'}
              </p>
            </div>
          ) : (
            <>
              {!agreed && (
                <button
                  type="button"
                  onClick={() => setAgreed(true)}
                  className="w-full h-14 rounded-2xl aq-btn-gold text-base transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CreditCard className="w-5 h-5" />
                  <span>موافق وادفع</span>
                </button>
              )}

              {agreed && (
                <div className="space-y-5 pt-2 border-t border-[rgba(212,175,55,0.2)]">
                  {/* Reference Code Instruction */}
                  <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 space-y-2">
                    <div className="text-xs font-bold text-amber-200">
                      ملاحظة هامة جداً قبل التحويل:
                    </div>
                    <p className="text-xs text-amber-100 leading-relaxed">
                      يرجى كتابة كود المرجع التالي في خانة <strong>ملاحظات التحويل (Note)</strong> ليتم مطابقة دفعتك بسهولة:
                    </p>
                    <div className="flex items-center justify-between gap-2 bg-[#081224] border border-amber-400/35 rounded-xl px-3.5 py-2.5">
                      <span className="font-mono text-base font-bold text-[#F3DC93]" dir="ltr">
                        {linkData.paymentRefCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('ref', linkData.paymentRefCode)}
                        className="h-9 px-3 rounded-lg aq-btn-gold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === 'ref' ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>نسخ الكود</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Option 1: InstaPay */}
                  {(sanitizeSafeHttpsUrl(linkData.instapayLink) || linkData.instapayIpa) && (
                    <div className="rounded-2xl border border-slate-800 bg-[#081224] p-4 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
                        <CreditCard className="w-4 h-4 text-[#D4AF37]" />
                        <span>١) التحويل عبر إنستاباي (InstaPay)</span>
                      </div>

                      {sanitizeSafeHttpsUrl(linkData.instapayLink) && (
                        <a
                          href={sanitizeSafeHttpsUrl(linkData.instapayLink)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full h-11 rounded-xl aq-btn-gold text-sm flex items-center justify-center gap-2"
                        >
                          <span>فتح رابط إنستاباي للدفع المباشر</span>
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}

                      {linkData.instapayIpa && (
                        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#0B172F] border border-slate-700 px-3 py-2.5">
                          <div className="min-w-0">
                            <div className="text-[11px] text-slate-400">عنوان الدفع (IPA)</div>
                            <div className="font-mono text-xs sm:text-sm font-bold text-white truncate" dir="ltr">
                              {linkData.instapayIpa}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopy('ipa', linkData.instapayIpa)}
                            className="h-9 px-3 rounded-lg border border-slate-700 bg-[#081224] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'ipa' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />}
                            <span>{copiedKey === 'ipa' ? 'تم النسخ' : 'نسخ'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Option 2: Mobile Wallets */}
                  {walletList.length > 0 && (
                    <div className="rounded-2xl border border-slate-800 bg-[#081224] p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
                        <Smartphone className="w-4 h-4 text-[#D4AF37]" />
                        <span>٢) المحافظ الإلكترونية للمالك ({linkData.ownerName})</span>
                      </div>
                      <div className="space-y-2">
                        {walletList.map((w) => (
                          <div
                            key={w.key}
                            className="flex items-center justify-between gap-2 rounded-xl bg-[#0B172F] border border-slate-700 px-3 py-2.5"
                          >
                            <div>
                              <div className="text-[11px] text-slate-400">{w.label}</div>
                              <div className="font-mono text-sm font-bold text-white tabular-nums" dir="ltr">
                                {w.num}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopy(w.key, w.num)}
                              className="h-9 px-3 rounded-lg border border-slate-700 bg-[#081224] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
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

                  {/* Option 3: Upload Screenshot */}
                  <div className="rounded-2xl border border-slate-800 bg-[#081224] p-4 space-y-3">
                    <div className="text-sm font-bold text-[#F3DC93]">
                      ٣) رفع لقطة شاشة التحويل (لتأكيد الدفع)
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      بعد إتمام التحويل، ارفع صورة إيصال التحويل لإرسالها مباشرة للمالك للمراجعة والاعتماد. (الفحص الآلي بالذكاء الاصطناعي يتفعّل لاحقًا)
                    </p>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        رقم العملية المرجعي من الإيصال (اختياري)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={manualTxId}
                        onChange={(e) => setManualTxId(e.target.value)}
                        placeholder="مثال: IPN123456"
                        className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono text-left"
                      />
                    </div>

                    <label className="w-full min-h-[96px] rounded-xl border-2 border-dashed border-[rgba(212,175,55,0.45)] hover:border-[#D4AF37] bg-[#0B172F] flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors">
                      <Upload className="w-6 h-6 text-[#D4AF37]" />
                      <span className="text-xs sm:text-sm font-semibold text-[#F3DC93]">
                        {uploading ? 'جاري رفع لقطة الشاشة...' : 'اضغط لرفع صورة إيصال التحويل'}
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
                      <div className="rounded-xl border border-sky-400/35 bg-sky-500/15 p-3.5 text-xs text-sky-200 flex items-start gap-2">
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
                      <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5 text-xs text-rose-200 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>{submitError || linkData.screenshotReviewNote}</div>
                      </div>
                    )}

                    {submitMessage && (
                      <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-3.5 text-xs text-emerald-200 flex items-start gap-2">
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
