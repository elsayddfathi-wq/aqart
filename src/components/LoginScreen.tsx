import React, { useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import {
  CheckCircle2,
  Globe,
  KeyRound,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { FIRESTORE_RULES_SOURCE } from '../rulesText';
import { useI18n } from '../utils/i18n';
import { AqaratiLogo } from './AqaratiLogo';
import { PWAInstallButton } from './PWAControls';
import heroCairoImg from '../assets/images/aqarati_cairo_architecture_1796148920154.jpg';

export const LoginScreen: React.FC = () => {
  const { lang, toggleLang, t } = useI18n();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showRules, setShowRules] = useState(false);

  const mapAuthError = (err: unknown): string => {
    const code = ((err as { code?: string })?.code || '').toLowerCase();
    const rawMsg = err instanceof Error ? err.message.toLowerCase() : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.';
    }
    if (code === 'auth/popup-blocked') {
      return 'المتصفح منع فتح نافذة تسجيل الدخول. يرجى السماح بالنوافذ المنبثقة ثم المحاولة مرة أخرى.';
    }
    if (code === 'auth/network-request-failed' || rawMsg.includes('network')) {
      return 'تعذر الاتصال بخادم المصادقة. يرجى التحقق من الشبكة والمحاولة مرة أخرى.';
    }
    if (code === 'auth/unauthorized-domain') {
      return 'نطاق هذا التطبيق غير مصرح به في إعدادات مصادقة Firebase (Authorized Domains).';
    }
    if (code === 'auth/too-many-requests') {
      return 'تم إرسال محاولات دخول متكررة. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';
    }
    if (code === 'auth/operation-not-allowed') {
      return 'تسجيل الدخول عبر Google غير مفعل في مشروع Firebase.';
    }
    return err instanceof Error ? err.message : 'تعذر تسجيل الدخول، حاول مرة أخرى.';
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#060D1D] text-slate-100 flex flex-col lg:flex-row">
      {/* Right Column: Royal Navy Auth Panel */}
      <div className="w-full lg:w-[48%] flex flex-col justify-between p-6 sm:p-10 lg:p-14 bg-[#091326] border-b lg:border-b-0 lg:border-l border-amber-400/20">
        <div className="flex items-center justify-between gap-3">
          <AqaratiLogo size="md" lang={lang} subtitle={t('brandTagline')} />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-amber-200 border border-amber-400/25 bg-[#0D1930] hover:bg-[#132446] rounded-lg transition-colors cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t('langSwitchLabel')}</span>
            </button>
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={() => setShowRules(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 hover:text-amber-200 hover:bg-[#101F3A] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
              <span>{lang === 'en' ? 'Security Rules' : 'قواعد العزل الأمني'}</span>
            </button>
          </div>
        </div>

        <div className="my-10 max-w-md w-full mx-auto space-y-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold font-display text-white leading-snug">
              {lang === 'en'
                ? 'Manage Your Properties & Rentals With Total Clarity'
                : 'إدارة عقاراتك وإيجاراتك بوضوح وفخامة'}
            </h1>
            <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
              {lang === 'en'
                ? 'A strictly isolated workspace per property owner: buildings, units, leases, meters, marketing, and rent collections.'
                : 'مساحة عمل خاصة ومعزولة بالكامل لكل مالك: العمارات، الوحدات، المستأجرون، العدادات، التسويق، والتحصيل الشهري بتوقيت القاهرة.'}
            </p>
          </div>

          <div className="aq-card rounded-2xl p-4 space-y-2.5 text-xs text-slate-200">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>حساب مستقل تماماً لكل مالك (أو فرد من العائلة) ومعزول بقواعد Firestore</span>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>روابط دفع مباشرة للمستأجرين بإنستاباي والمحافظ الإلكترونية</span>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>تذكير واتساب بضغطة واحدة لكل مستأجر وتقارير Excel بالعربية ونسخ احتياطي آمن</span>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-3.5 text-xs text-rose-200 leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="w-full h-12 rounded-xl aq-btn-gold text-sm disabled:opacity-60 flex items-center justify-center gap-2.5 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>
              {loading
                ? lang === 'en'
                  ? 'Signing in...'
                  : 'جاري تسجيل الدخول...'
                : lang === 'en'
                  ? 'Sign In or Create Account with Google'
                  : 'الدخول أو إنشاء حساب عبر Google'}
            </span>
          </button>

          <p className="text-[11px] text-slate-400 text-center leading-relaxed">
            عند تسجيل الدخول لأول مرة بأي حساب Google، يتم إنشاء مساحة عمل مستقلة ومعزولة تلقائياً ضمن خطة Firebase المجانية.
          </p>
        </div>

        <p className="text-xs text-slate-400">
          توقيت القاهرة (Africa/Cairo) · العملة الافتراضية جنيه مصري (ج.م) مع دعم العملات الدولية
        </p>
      </div>

      {/* Left Column: Architectural Royal Visual Showcase */}
      <div className="hidden lg:flex lg:w-[52%] relative bg-[#040915] overflow-hidden items-end p-12">
        <img
          src={heroCairoImg}
          alt="عمارة سكنية حديثة في المعادي القاهرة"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#060D1D] via-[#060D1D]/55 to-transparent" />
        <div className="relative z-10 max-w-lg text-white space-y-3">
          <div className="text-xs font-bold text-[#E7C86E]">
            منصة عقاراتي لإدارة الأملاك والتسويق العقاري · عزل كامل لكل مالك
          </div>
          <h2 className="text-3xl font-bold font-display leading-snug">
            تابع إيجاراتك، عداداتك، ومستأجريك وعروضك التسويقية من مكان واحد
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            أرشفة كاملة للمستأجرين السابقين دون حذف، تذكيرات واتساب بروابط الدفع، تقارير مالية شاملة، وحماية صارمة عبر قواعد أمان Firestore.
          </p>
        </div>
      </div>

      {/* Rules Viewer Modal */}
      {showRules && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[85vh] aq-card rounded-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/20">
              <h3 className="text-base font-bold text-slate-100">
                قواعد أمان Firestore للعزل التام بين الملاك
              </h3>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">
              <pre
                dir="ltr"
                className="text-xs font-mono bg-[#040915] border border-slate-800 text-slate-100 p-4 rounded-xl overflow-x-auto leading-relaxed"
              >
                {FIRESTORE_RULES_SOURCE}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
