import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Smartphone, WifiOff, X } from 'lucide-react';
import {
  checkFirestoreConnectionNow,
  enableLongPollingFallbackAndReload,
  FirestoreConnectionState,
  getFirestoreConnectionState,
  subscribeFirestoreConnection,
} from '../firebase';
import { useOnlineStatus, usePWAInstall } from '../utils/pwa';

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'full' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'full'
            ? 'w-full inline-flex items-center justify-center gap-2 rounded-xl aq-btn-gold px-4 py-2.5 text-xs sm:text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer'
            : 'inline-flex items-center gap-1.5 rounded-lg aq-btn-gold px-3 py-2 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer'
        }
      >
        <Download className="w-4 h-4" />
        <span>تثبيت التطبيق</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-[#0D1930] px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-[#132446] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Smartphone className="w-4 h-4 text-[#D4AF37]" />
          <span>تثبيت على iPhone</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm aq-card rounded-2xl p-6 shadow-xl">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-slate-100">تثبيت «عقاراتي» على الآيفون</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm text-slate-300 list-decimal list-inside leading-relaxed">
                <li>
                  اضغط على زر <strong>المشاركة (Share)</strong> أسفل متصفح Safari.
                </li>
                <li>
                  اسحب للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                </li>
                <li>
                  اضغط <strong>إضافة</strong> ليظهر التطبيق بأيقونته المستقلة.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl aq-btn-gold py-2.5 text-sm cursor-pointer"
              >
                فهمت
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [connState, setConnState] = useState<FirestoreConnectionState>(() =>
    getFirestoreConnectionState()
  );
  const [hadIssue, setHadIssue] = useState(false);

  useEffect(() => {
    return subscribeFirestoreConnection((next) => {
      setConnState(next);
      if (next.status === 'offline' || next.status === 'error') {
        setHadIssue(true);
      } else if (next.status === 'connected') {
        setHadIssue(false);
      }
    });
  }, []);

  const showBanner =
    !isOnline ||
    connState.status === 'offline' ||
    connState.status === 'error' ||
    (hadIssue && connState.status === 'checking');

  if (!showBanner) return null;

  const isChecking = connState.status === 'checking';
  const message = !isOnline
    ? 'انقطع اتصال الإنترنت — يتم عرض البيانات المخزنة مؤقتاً'
    : isChecking
      ? 'جاري إعادة الاتصال بخادم قاعدة البيانات (Cloud Firestore)...'
      : connState.errorMessage ||
        'تعذر الوصول إلى خادم قاعدة البيانات (Cloud Firestore) — يتم العمل بالبيانات المخزنة مؤقتاً.';

  return (
    <div
      role="status"
      dir="rtl"
      className="fixed bottom-20 lg:bottom-4 left-4 right-4 sm:right-auto z-50 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-300/60 bg-amber-500/95 px-3.5 py-2.5 text-xs font-bold text-[#060D1D] shadow-xl max-w-lg"
    >
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <WifiOff className="w-4 h-4 shrink-0" />
        <span className="leading-snug">{message}</span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {connState.canUseLongPollingFallback && !isChecking && (
          <button
            type="button"
            onClick={enableLongPollingFallbackAndReload}
            className="inline-flex items-center gap-1 rounded-lg border border-[#060D1D]/40 bg-amber-200 px-2.5 py-1.5 text-[11px] font-bold text-[#060D1D] hover:bg-amber-100 cursor-pointer"
          >
            <span>وضع التوافق</span>
          </button>
        )}
        <button
          type="button"
          disabled={isChecking}
          onClick={() => void checkFirestoreConnectionNow(true)}
          className="inline-flex items-center gap-1 rounded-lg bg-[#060D1D] px-2.5 py-1.5 text-[11px] font-bold text-[#F3DC93] hover:bg-[#0D1930] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin' : ''}`} />
          <span>{isChecking ? 'جاري الفحص...' : 'إعادة الاتصال'}</span>
        </button>
      </div>
    </div>
  );
};
