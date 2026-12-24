import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  HardDriveDownload,
  LogOut,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Terminal,
  Upload,
  User,
} from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth, formatArabicFirestoreError } from '../firebase';
import {
  buildDefaultOwnerSettings,
  DEFAULT_ARABIC_REMINDER_TEMPLATE,
  IsolationProbeResult,
  restoreBackupForOwner,
  saveOwnerSettings,
  verifyMultiOwnerIsolation,
} from '../services/firestoreService';
import { runInAppSelfTest, SelfTestSuiteResult } from '../services/selfTestService';
import { AuditLog, DailyBackup, OwnerSettings } from '../types';
import { formatCairoDate } from '../utils/cairoTime';
import {
  FcmDiagnostics,
  getFcmDiagnostics,
  requestWebPushPermission,
  showCairoNotification,
} from '../utils/pwa';
import {
  DEFAULT_COUNTRY_CODE,
  DEFAULT_CURRENCY_CODE,
  getMarketByCountry,
  resolveOwnerLocaleConfig,
  SUPPORTED_MARKETS,
} from '../utils/localeConfig';
import {
  generateWebhookSecret,
  sanitizeSafeHttpsUrl,
  validateBackupPayloadJson,
} from '../utils/validation';
import { LocalBackupMeta, readAutoLocalBackup } from '../utils/localBackup';
import { PWAInstallButton } from './PWAControls';

interface SettingsViewProps {
  ownerId: string;
  ownerEmail: string;
  settings: OwnerSettings | null;
  auditLogs?: AuditLog[];
  dailyBackups?: DailyBackup[];
  onCreateBackupNow?: () => Promise<void>;
  onDownloadEmergencyBackup?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  ownerId,
  ownerEmail,
  settings,
  auditLogs = [],
  dailyBackups = [],
  onCreateBackupNow,
  onDownloadEmergencyBackup,
}) => {
  const [form, setForm] = useState<OwnerSettings>(() =>
    settings || buildDefaultOwnerSettings(ownerId, ownerEmail)
  );
  const [daysInput, setDaysInput] = useState('1, 2, 3, 4, 5');
  const [hoursInput, setHoursInput] = useState('10, 20');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [statusTone, setStatusTone] = useState<'success' | 'error'>('success');
  const [pushStatus, setPushStatus] = useState('');
  const [pushTone, setPushTone] = useState<'success' | 'warn' | 'error'>('warn');
  const [activeFcmToken, setActiveFcmToken] = useState<string | null>(null);
  const [fcmDiag, setFcmDiag] = useState<FcmDiagnostics | null>(null);
  const [probeResult, setProbeResult] = useState<IsolationProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [selfTestResult, setSelfTestResult] = useState<SelfTestSuiteResult | null>(null);
  const [runningSelfTest, setRunningSelfTest] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState('');
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    fileName: string;
    rawJson: string;
    backupDate: string;
    counts: {
      buildings: number;
      units: number;
      tenants: number;
      invoices: number;
      meterReadings: number;
      obligations: number;
      maintenance: number;
    };
  } | null>(null);
  const [backupMsg, setBackupMsg] = useState<{ tone: 'success' | 'warn' | 'error'; text: string } | null>(null);
  const [localBackup, setLocalBackup] = useState<LocalBackupMeta | null>(null);

  useEffect(() => {
    setLocalBackup(readAutoLocalBackup(ownerId));
  }, [ownerId, dailyBackups.length]);

  useEffect(() => {
    if (settings) {
      setForm(settings);
      setDaysInput((settings.reminderSettings?.reminderDaysOfMonth || [1, 2, 3, 4, 5]).join(', '));
      setHoursInput((settings.reminderSettings?.reminderHoursCairo || [10, 20]).join(', '));
    }
  }, [settings]);

  useEffect(() => {
    getFcmDiagnostics()
      .then(setFcmDiag)
      .catch(() => setFcmDiag(null));
  }, []);

  const parseNumberList = (raw: string, min: number, max: number, fallback: number[]) => {
    const nums = raw
      .split(/[,،\s]+/)
      .map((s) => Math.round(Number(s.trim())))
      .filter((n) => Number.isFinite(n) && n >= min && n <= max);
    return nums.length > 0 ? Array.from(new Set(nums)) : fallback;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg('');
    if (form.instapayLink.trim() && !sanitizeSafeHttpsUrl(form.instapayLink)) {
      setStatusTone('error');
      setStatusMsg('رابط إنستاباي يجب أن يبدأ بـ https:// فقط للحفاظ على أمان صفحة الدفع.');
      setSaving(false);
      return;
    }
    const days = parseNumberList(daysInput, 1, 28, [1, 2, 3, 4, 5]);
    const hours = parseNumberList(hoursInput, 0, 23, [10, 20]);
    const updated: OwnerSettings = {
      ...form,
      instapayLink: sanitizeSafeHttpsUrl(form.instapayLink),
      reminderSettings: {
        ...form.reminderSettings,
        reminderDaysOfMonth: days,
        reminderHoursCairo: hours,
      },
    };
    try {
      await saveOwnerSettings(updated);
      setStatusTone('success');
      setStatusMsg('تم حفظ إعدادات المالك وقنوات التحصيل بنجاح.');
      setTimeout(() => setStatusMsg(''), 4000);
    } catch (err) {
      let rawErr: unknown = err;
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message);
          if (parsed && parsed.error) rawErr = new Error(String(parsed.error));
        } catch {
          // keep original
        }
      }
      setStatusTone('error');
      setStatusMsg(formatArabicFirestoreError(rawErr));
    } finally {
      setSaving(false);
    }
  };

  const handleEnablePush = async () => {
    const res = await requestWebPushPermission(ownerId);
    setPushStatus(res.message);
    setActiveFcmToken(res.fcmToken);
    if (res.status === 'fcm_active') {
      setPushTone('success');
      setForm((prev) => ({
        ...prev,
        reminderSettings: { ...prev.reminderSettings, pushEnabled: true },
      }));
      await showCairoNotification(
        'تم تفعيل إشعارات عقاراتي (FCM)',
        'تم ربط الجهاز بنجاح لاستقبال تنبيهات التحصيل بتوقيت القاهرة.'
      );
    } else if (res.status === 'missing_vapid' || res.status === 'invalid_vapid') {
      setPushTone('warn');
      if (res.granted) {
        await showCairoNotification(
          'إشعارات المتصفح المحلية تعمل',
          'لربط FCM Web Push عن بُعد، أضف مفتاح VITE_FIREBASE_VAPID_KEY الصحيح من Firebase Console.'
        );
      }
    } else {
      setPushTone('error');
    }
    const diag = await getFcmDiagnostics().catch(() => null);
    if (diag) setFcmDiag(diag);
  };

  const handleRunIsolationProbe = async () => {
    setProbing(true);
    try {
      const result = await verifyMultiOwnerIsolation(ownerId);
      setProbeResult(result);
    } finally {
      setProbing(false);
    }
  };

  const handleRunSelfTest = async () => {
    setRunningSelfTest(true);
    try {
      const res = await runInAppSelfTest(ownerId);
      setSelfTestResult(res);
    } finally {
      setRunningSelfTest(false);
    }
  };

  const webhookPlaceholder = `غير متاح — يحتاج خادم استقبال (${ownerId})`;

  const handleCopy = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedWebhook(key);
      setTimeout(() => setCopiedWebhook(''), 2000);
    } catch {
      // ignore
    }
  };

  const handleManualBackup = async () => {
    if (!onCreateBackupNow) return;
    setBackingUp(true);
    setBackupMsg(null);
    try {
      await onCreateBackupNow();
      const msg = 'تم إنشاء وتحديث النسخة الاحتياطية اليومية في السحابة بنجاح.';
      setBackupMsg({ tone: 'success', text: msg });
      setStatusTone('success');
      setStatusMsg(msg);
      setTimeout(() => setStatusMsg(''), 4000);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'تعذر حفظ النسخة الاحتياطية اليومية. يمكنك استخدام زر "نسخة طوارئ محلية" فوراً.';
      setBackupMsg({ tone: 'error', text: msg });
      setStatusTone('error');
      setStatusMsg(msg);
    } finally {
      setBackingUp(false);
      setLocalBackup(readAutoLocalBackup(ownerId));
    }
  };

  const handleDownloadAutoLocalBackup = () => {
    const snap = readAutoLocalBackup(ownerId);
    if (!snap) {
      setBackupMsg({
        tone: 'warn',
        text: 'لا توجد نسخة محلية محفوظة في المتصفح بعد. اضغط «نسخة طوارئ محلية» للتنزيل الفوري.',
      });
      return;
    }
    const blob = new Blob([snap.json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aqarati-local-backup-${snap.backupDate || 'latest'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg({
      tone: 'success',
      text: 'تم تحميل آخر نسخة محلية تلقائية بنجاح.',
    });
  };

  const handleEmergencyBackup = () => {
    if (!onDownloadEmergencyBackup) return;
    try {
      onDownloadEmergencyBackup();
      setBackupMsg({
        tone: 'success',
        text: 'تم تحميل نسخة الطوارئ المحلية (JSON) من البيانات الحالية بالكامل على جهازك.',
      });
    } catch (err) {
      setBackupMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل نسخة الطوارئ المحلية.',
      });
    }
  };

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupMsg(null);
    setPendingRestore(null);
    try {
      const rawJson = await file.text();
      const check = validateBackupPayloadJson(rawJson, ownerId);
      if (!check.ok || !check.counts) {
        setBackupMsg({
          tone: 'error',
          text: check.error || 'ملف النسخة الاحتياطية غير صالح أو يخص حساباً مختلفاً.',
        });
        return;
      }
      setPendingRestore({
        fileName: file.name,
        rawJson,
        backupDate: check.backupDate || '',
        counts: check.counts,
      });
    } catch (err) {
      setBackupMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'تعذرت قراءة ملف النسخة الاحتياطية.',
      });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoring(true);
    setBackupMsg(null);
    try {
      const result = await restoreBackupForOwner(ownerId, pendingRestore.rawJson);
      const totalRestored = result.restored;
      const totalSkipped = result.skippedExisting;
      const summary = `تمت الاستعادة الآمنة (دون حذف أو استبدال بيانات حالية): تم استرجاع ${totalRestored} سجل، تخطي ${totalSkipped} سجل موجود مسبقاً${result.errors.length > 0 ? `، أخطاء: ${result.errors.length}` : ''}.`;
      setBackupMsg({
        tone: result.errors.length > 0 ? 'warn' : 'success',
        text: result.errors.length > 0 ? `${summary} (${result.errors[0]})` : summary,
      });
      setPendingRestore(null);
    } catch (err) {
      setBackupMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'تعذرت استعادة النسخة الاحتياطية.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const handleDownloadBackup = (bk: DailyBackup) => {
    const raw = bk.payloadJson || '{}';
    const check = validateBackupPayloadJson(raw, ownerId);
    if (!check.ok) {
      const msg =
        check.error ||
        'تنبيه: هذه النسخة غير صالحة أو تالفة جزئياً. يرجى إنشاء نسخة احتياطية جديدة الآن.';
      setBackupMsg({ tone: 'error', text: msg });
      setStatusMsg(msg);
      return;
    }
    if (check.strippedPhotos) {
      const msg =
        'تم تحميل نسخة احتياطية سليمة (تم استبعاد الصور الكبيرة مؤقتاً لتناسب حد Firestore مع الحفاظ على كافة السجلات المالية).';
      setBackupMsg({ tone: 'warn', text: msg });
      setStatusMsg(msg);
    }
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aqarati-backup-${bk.backupDate}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            إعدادات المالك والتحصيل والأمان
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            حسابات الاستلام، جدولة التذكيرات، النسخ الاحتياطي، الفحص الذاتي الشامل، وعزل الملاك
          </p>
        </div>

        <div className="flex items-center gap-2">
          <PWAInstallButton variant="compact" />
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="h-10 px-3.5 rounded-xl border border-rose-400/35 bg-rose-500/15 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium ${
            statusTone === 'error'
              ? 'border-rose-400/35 bg-rose-500/15 text-rose-200'
              : 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
          }`}
        >
          {statusMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        {/* Owner Profile */}
        <section className="aq-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93] border-b border-[rgba(212,175,55,0.2)] pb-3">
            <User className="w-4 h-4 text-[#D4AF37]" />
            <span>بيانات المالك الأساسية والدولة والعملة</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                اسم المالك
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-300 mb-1.5">
                <span>رقم الهاتف</span>
                {!form.phone.trim() && (
                  <span className="text-[10px] font-bold text-amber-300/90 border border-amber-400/35 rounded-md px-1.5 py-0.5">
                    غير محدد
                  </span>
                )}
              </label>
              <input
                type="tel"
                dir="ltr"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="010..."
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm font-mono text-left"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                الدولة (الافتراضي: مصر)
              </label>
              <select
                value={form.countryCode || DEFAULT_COUNTRY_CODE}
                onChange={(e) => {
                  const market = getMarketByCountry(e.target.value);
                  setForm({
                    ...form,
                    countryCode: market.countryCode,
                    currencyCode: market.currencyCode,
                    locale: market.locale,
                    timezone: market.timezone,
                  });
                }}
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm"
              >
                {SUPPORTED_MARKETS.map((m) => (
                  <option key={m.countryCode} value={m.countryCode}>
                    {m.countryNameAr}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                العملة الأساسية (الافتراضي: EGP)
              </label>
              <select
                value={form.currencyCode || DEFAULT_CURRENCY_CODE}
                onChange={(e) => {
                  const cfg = resolveOwnerLocaleConfig({
                    ...form,
                    currencyCode: e.target.value,
                  });
                  setForm({
                    ...form,
                    countryCode: cfg.countryCode,
                    currencyCode: cfg.currencyCode,
                    locale: cfg.locale,
                    timezone: cfg.timezone,
                  });
                }}
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm"
              >
                {SUPPORTED_MARKETS.map((m) => (
                  <option key={m.currencyCode} value={m.currencyCode}>
                    {m.currencyLabelAr}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* InstaPay & Egyptian Mobile Wallets */}
        <section className="aq-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93] border-b border-[rgba(212,175,55,0.2)] pb-3">
            <CreditCard className="w-4 h-4 text-[#D4AF37]" />
            <span>حسابات الاستلام (إنستاباي والمحافظ الإلكترونية)</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                عنوان الدفع اللحظي (InstaPay IPA)
              </label>
              <input
                type="text"
                dir="ltr"
                value={form.instapayIpa}
                onChange={(e) => setForm({ ...form, instapayIpa: e.target.value })}
                placeholder="name@instapay"
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                رابط الدفع المباشر (InstaPay Link)
              </label>
              <input
                type="url"
                dir="ltr"
                value={form.instapayLink}
                onChange={(e) => setForm({ ...form, instapayLink: e.target.value })}
                placeholder="https://ipn.eg/..."
                className="aq-input w-full h-11 px-3.5 rounded-xl text-sm font-mono text-left"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                فودافون كاش
              </label>
              <input
                type="tel"
                dir="ltr"
                value={form.wallets.vodafoneCash}
                onChange={(e) =>
                  setForm({ ...form, wallets: { ...form.wallets, vodafoneCash: e.target.value } })
                }
                placeholder="010..."
                className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                اتصالات كاش
              </label>
              <input
                type="tel"
                dir="ltr"
                value={form.wallets.etisalatCash}
                onChange={(e) =>
                  setForm({ ...form, wallets: { ...form.wallets, etisalatCash: e.target.value } })
                }
                placeholder="011..."
                className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                أورنج كاش
              </label>
              <input
                type="tel"
                dir="ltr"
                value={form.wallets.orangeCash}
                onChange={(e) =>
                  setForm({ ...form, wallets: { ...form.wallets, orangeCash: e.target.value } })
                }
                placeholder="012..."
                className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                WE Pay
              </label>
              <input
                type="tel"
                dir="ltr"
                value={form.wallets.wePay}
                onChange={(e) =>
                  setForm({ ...form, wallets: { ...form.wallets, wePay: e.target.value } })
                }
                placeholder="015..."
                className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono text-left"
              />
            </div>
          </div>
        </section>

        {/* Reminders Schedule, Channels & Egyptian Arabic Template */}
        <section className="aq-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(212,175,55,0.2)] pb-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
              <Bell className="w-4 h-4 text-[#D4AF37]" />
              <span>جدولة التذكيرات وقنوات الإرسال (توقيت القاهرة)</span>
            </div>
            <button
              type="button"
              onClick={handleEnablePush}
              className="h-9 px-3 rounded-lg border border-[rgba(212,175,55,0.4)] text-xs font-semibold text-[#F3DC93] hover:bg-[rgba(212,175,55,0.1)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>تفعيل إشعارات الويب (Push)</span>
            </button>
          </div>

          {pushStatus && (
            <div
              className={`text-xs p-3 rounded-xl border space-y-2 ${
                pushTone === 'success'
                  ? 'text-emerald-200 bg-emerald-500/15 border-emerald-400/35'
                  : pushTone === 'error'
                    ? 'text-rose-200 bg-rose-500/15 border-rose-400/35'
                    : 'text-amber-200 bg-amber-500/15 border-amber-400/35'
              }`}
            >
              <div>{pushStatus}</div>
              {activeFcmToken && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopy('fcmToken', activeFcmToken)}
                    className="h-8 px-2.5 rounded-lg border border-emerald-400/40 bg-[#081224] text-[11px] font-semibold text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedWebhook === 'fcmToken' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedWebhook === 'fcmToken'
                        ? 'تم نسخ رمز FCM'
                        : 'نسخ رمز FCM لاختباره في Firebase Console'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {fcmDiag && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-300 bg-[#081224] border border-slate-800 rounded-xl p-3">
              <div>
                <span className="text-slate-400">مفتاح VAPID: </span>
                <span
                  className={`font-bold ${
                    fcmDiag.vapidStatus === 'configured'
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }`}
                >
                  {fcmDiag.vapidStatus === 'configured'
                    ? 'مضبوط'
                    : fcmDiag.vapidStatus === 'invalid_format'
                      ? 'صيغة غير صالحة'
                      : 'غير مضاف'}
                </span>
              </div>
              <div>
                <span className="text-slate-400">إذن المتصفح: </span>
                <span
                  className={`font-bold ${
                    fcmDiag.permission === 'granted'
                      ? 'text-emerald-300'
                      : fcmDiag.permission === 'denied'
                        ? 'text-rose-300'
                        : 'text-slate-200'
                  }`}
                >
                  {fcmDiag.permission === 'granted'
                    ? 'مسموح'
                    : fcmDiag.permission === 'denied'
                      ? 'مرفوض'
                      : fcmDiag.permission === 'default'
                        ? 'لم يُطلب بعد'
                        : 'غير مدعوم'}
                </span>
              </div>
              <div>
                <span className="text-slate-400">Service Worker: </span>
                <span
                  className={`font-bold ${
                    fcmDiag.fcmSwState === 'activated'
                      ? 'text-emerald-300'
                      : 'text-slate-200'
                  }`}
                >
                  {fcmDiag.fcmSwState === 'activated'
                    ? 'مفعّل'
                    : fcmDiag.fcmSwState === 'installing' || fcmDiag.fcmSwState === 'waiting'
                      ? 'قيد التفعيل'
                      : 'غير مسجّل بعد'}
                </span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                أيام التذكير في الشهر (مثال: 1, 2, 3, 4, 5)
              </label>
              <input
                type="text"
                dir="ltr"
                value={daysInput}
                onChange={(e) => setDaysInput(e.target.value)}
                className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                ساعات الإرسال بتوقيت القاهرة (مثال: 10, 20)
              </label>
              <input
                type="text"
                dir="ltr"
                value={hoursInput}
                onChange={(e) => setHoursInput(e.target.value)}
                className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                التنبيه قبل الاستحقاق بـ (أيام)
              </label>
              <input
                type="number"
                min="0"
                max="30"
                dir="ltr"
                value={form.reminderSettings.daysBeforeDue}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reminderSettings: {
                      ...form.reminderSettings,
                      daysBeforeDue: Number(e.target.value) || 0,
                    },
                  })
                }
                className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-slate-300">
                قالب رسالة التذكير بالعامية المصرية
              </label>
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    reminderSettings: {
                      ...form.reminderSettings,
                      messageTemplate: DEFAULT_ARABIC_REMINDER_TEMPLATE,
                    },
                  })
                }
                className="text-xs font-semibold text-[#F3DC93] hover:underline cursor-pointer"
              >
                استعادة القالب الافتراضي
              </button>
            </div>
            <textarea
              rows={3}
              value={form.reminderSettings.messageTemplate || ''}
              onChange={(e) =>
                setForm({
                  ...form,
                  reminderSettings: {
                    ...form.reminderSettings,
                    messageTemplate: e.target.value,
                  },
                })
              }
              className="aq-input w-full p-3 rounded-xl text-sm leading-relaxed"
            />
            <div className="text-[11px] text-slate-400 mt-1 font-mono" dir="ltr">
              {'{name} · {unit} · {month} · {amount} · {paymentLink} · {refCode}'}
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1 text-xs font-semibold text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.reminderSettings.enabled}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reminderSettings: { ...form.reminderSettings, enabled: e.target.checked },
                  })
                }
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>تفعيل التذكيرات التلقائية (تتوقف فور السداد)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.reminderSettings.channels?.whatsapp ?? true}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reminderSettings: {
                      ...form.reminderSettings,
                      channels: {
                        ...(form.reminderSettings.channels || { whatsapp: true, sms: true }),
                        whatsapp: e.target.checked,
                      },
                    },
                  })
                }
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>قناة واتساب (Cloud API)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.reminderSettings.channels?.sms ?? true}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reminderSettings: {
                      ...form.reminderSettings,
                      channels: {
                        ...(form.reminderSettings.channels || { whatsapp: true, sms: true }),
                        sms: e.target.checked,
                      },
                    },
                  })
                }
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>قناة رسائل SMS</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.reminderSettings.notifyOnPendingReview}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reminderSettings: {
                      ...form.reminderSettings,
                      notifyOnPendingReview: e.target.checked,
                    },
                  })
                }
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>إشعار عند وجود إيصال قيد المراجعة</span>
            </label>
          </div>
        </section>

        <button
          type="submit"
          disabled={saving}
          className="h-12 px-6 rounded-xl aq-btn-gold text-sm disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'جاري الحفظ...' : 'حفظ جميع الإعدادات'}</span>
        </button>
      </form>

      {/* Messaging & Paid Services Status (Spark Free Plan) */}
      <section className="aq-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93] border-b border-[rgba(212,175,55,0.2)] pb-3">
          <Bell className="w-4 h-4 text-[#D4AF37]" />
          <span>حالة الخدمات والقنوات الآلية (خطة Spark المجانية)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3">
            <div className="font-bold text-white">واتساب السريع (wa.me)</div>
            <div className="text-emerald-300 mt-1">نشط ويعمل فوراً بضغطة واحدة</div>
          </div>
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
            <div className="font-bold text-white">WhatsApp Business Cloud API</div>
            <div className="text-amber-300 font-semibold mt-1">غير مفعّل — يحتاج حساب WhatsApp Business</div>
          </div>
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
            <div className="font-bold text-white">بوابة رسائل SMS والجدولة الآلية</div>
            <div className="text-amber-300 font-semibold mt-1">غير مفعّل — يحتاج حساب بوابة SMS</div>
          </div>
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
            <div className="font-bold text-white">الوظائف السحابية المجدولة</div>
            <div className="text-amber-300 font-semibold mt-1">غير مفعّل — يحتاج خطة مدفوعة (Blaze)</div>
          </div>
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
            <div className="font-bold text-white">مرفقات المستأجرين (بطاقة وعقد)</div>
            <div className="text-emerald-300 font-semibold mt-1">تعمل الآن — تُحفظ في حسابك</div>
          </div>
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
            <div className="font-bold text-white">الذكاء الاصطناعي السحابي وإشعارات الخلفية</div>
            <div className="text-amber-300 font-semibold mt-1">المساعد الذكي يعمل — إشعارات الخلفية غير مفعّلة</div>
          </div>
        </div>
      </section>

      {/* Android SMS Forwarder Webhook Configuration */}
      <section className="aq-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(212,175,55,0.2)] pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <Terminal className="w-4 h-4 text-[#D4AF37]" />
            <span>ربط تطبيق SMS Forwarder (أندرويد) لتأكيد التحويلات تلقائياً</span>
          </div>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-200">
            يتفعّل لاحقًا
          </span>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          استقبال رسائل التحويل تلقائياً عبر Webhook: يتفعّل لاحقًا. بيانات الربط والرمز السري محفوظة في حسابك وجاهزة للتفعيل:
        </p>

        <div className="grid grid-cols-1 gap-3 text-xs">
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#081224] border border-slate-800 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-slate-400">معرف الربط (يتفعّل لاحقًا)</div>
              <div className="font-mono font-bold text-white truncate mt-0.5" dir="ltr">
                {webhookPlaceholder}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('url', webhookPlaceholder)}
              className="h-9 px-3 rounded-lg border border-slate-700 bg-[#0B172F] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedWebhook === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />}
              <span>{copiedWebhook === 'url' ? 'تم النسخ' : 'نسخ المعرف'}</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#081224] border border-slate-800 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-slate-400">الرمز السري (X-Webhook-Secret)</div>
              <div className="font-mono font-bold text-white truncate mt-0.5" dir="ltr">
                {form.smsWebhookSecret}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({ ...prev, smsWebhookSecret: generateWebhookSecret() }))
                }
                title="توليد رمز سري جديد (احفظ الإعدادات بعد التغيير)"
                className="h-9 px-2.5 rounded-lg border border-slate-700 bg-[#0B172F] text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleCopy('sec', form.smsWebhookSecret)}
                className="h-9 px-3 rounded-lg border border-slate-700 bg-[#0B172F] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedWebhook === 'sec' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5 text-[#D4AF37]" />}
                <span>{copiedWebhook === 'sec' ? 'تم النسخ' : 'نسخ الرمز'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* In-App Live Self-Test Panel */}
      <section className="aq-card-gold rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[rgba(212,175,55,0.2)] pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <Activity className="w-4 h-4 text-[#D4AF37]" />
            <span>الفحص الذاتي الشامل للتطبيق (اختبارات حقيقية غير مدمرة)</span>
          </div>
          <button
            type="button"
            disabled={runningSelfTest}
            onClick={handleRunSelfTest}
            className="h-9 px-3.5 rounded-lg aq-btn-gold text-xs disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runningSelfTest ? 'animate-spin' : ''}`} />
            <span>{runningSelfTest ? 'جاري تشغيل الفحص...' : 'تشغيل الفحص الذاتي الآن'}</span>
          </button>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          يختبر هذا الزر فعلياً: المصادقة، دورة CRUD على سجل مؤقت معزول (يُحذف تلقائياً دون المساس ببياناتك)، عزل الحسابات، تصدير/استيراد Excel بالمعادلات RTL، وصلاحية النسخ الاحتياطي.
        </p>

        {selfTestResult && (
          <div className="space-y-2.5">
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2 ${
                selfTestResult.allPassed
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-rose-400/35 bg-rose-500/15 text-rose-200'
              }`}
            >
              <span>
                {selfTestResult.allPassed
                  ? `نجحت جميع الاختبارات (${selfTestResult.passedCount}/${selfTestResult.totalCount})`
                  : `نجح ${selfTestResult.passedCount} من ${selfTestResult.totalCount} اختبارات — راجع التفاصيل أدناه`}
              </span>
              <span className="font-mono text-[11px] font-normal" dir="ltr">
                {new Date(selfTestResult.ranAt).toLocaleTimeString('en-GB')}
              </span>
            </div>

            <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 overflow-hidden bg-[#081224]">
              {selfTestResult.items.map((item) => (
                <div
                  key={item.id}
                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white flex items-center gap-2">
                      <span>{item.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          item.status === 'pass'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
                            : 'bg-rose-500/20 text-rose-300 border border-rose-400/35'
                        }`}
                      >
                        {item.status === 'pass' ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                    <div className="text-slate-400 mt-0.5 leading-relaxed">{item.details}</div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums" dir="ltr">
                    {item.durationMs} ms
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Multi-Owner Isolation Verification & Rules Display */}
      <section className="aq-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[rgba(212,175,55,0.2)] pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <ShieldCheck className="w-4 h-4 text-[#D4AF37]" />
            <span>عزل الملاك وقواعد أمان Firestore</span>
          </div>
          <button
            type="button"
            disabled={probing}
            onClick={handleRunIsolationProbe}
            className="h-9 px-3.5 rounded-lg border border-[rgba(212,175,55,0.45)] bg-[#081224] text-[#F3DC93] text-xs font-semibold hover:bg-[#11203D] cursor-pointer"
          >
            {probing ? 'جاري الفحص...' : 'اختبار العزل الأمني الحي'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#081224] p-3.5 rounded-xl border border-slate-800">
          <div>
            <span className="text-slate-400">معرف المالك الحالي (ownerId):</span>
            <div className="font-mono font-bold text-white mt-0.5 break-all" dir="ltr">
              {ownerId}
            </div>
          </div>
          <div>
            <span className="text-slate-400">البريد الإلكتروني:</span>
            <div className="font-mono font-semibold text-white mt-0.5" dir="ltr">
              {ownerEmail}
            </div>
          </div>
        </div>

        {probeResult && (
          <div
            className={`rounded-xl border p-3.5 text-xs leading-relaxed flex items-start gap-2.5 ${
              probeResult.passed
                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                : 'border-rose-400/35 bg-rose-500/15 text-rose-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">{probeResult.details}</div>
              <div className="mt-1">
                حظر قراءة مالك آخر: {probeResult.readBlocked ? 'نعم (PERMISSION_DENIED)' : 'لا'} ·
                حظر الكتابة لمالك آخر: {probeResult.writeBlocked ? 'نعم (PERMISSION_DENIED)' : 'لا'}
              </div>
            </div>
          </div>
        )}

        <div className="pt-2 space-y-2">
          <div className="text-xs font-bold text-slate-300">قواعد أمان Firestore</div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            النسخة الرسمية والمنشورة فعلياً على قاعدة البيانات هي الموجودة في ملف
            <span dir="ltr" className="font-mono"> firestore.rules </span>
            داخل المستودع. مش بنعرض نسخة مختصرة هنا عشان ما حدش يقرأ نص قديم ويحسبه الضمان الحالي.
          </p>
          <a
            href="https://github.com/elsayddfathi-wq/aqart/blob/main/firestore.rules"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-amber-400/35 bg-[#081224]/85 text-[#F3DC93] hover:bg-[#14274A] text-xs font-bold"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>فتح القواعد المنشورة</span>
          </a>
        </div>
      </section>

      {/* Daily Backups Section */}
      <section className="aq-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[rgba(212,175,55,0.2)] pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <HardDriveDownload className="w-4 h-4 text-[#D4AF37]" />
            <span>النسخ الاحتياطي اليومي (أمان البيانات والاستعادة)</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onCreateBackupNow && (
              <button
                type="button"
                disabled={backingUp}
                onClick={handleManualBackup}
                className="h-9 px-3.5 rounded-lg aq-btn-gold text-xs cursor-pointer disabled:opacity-60"
              >
                {backingUp ? 'جاري النسخ...' : 'نسخ احتياطي الآن'}
              </button>
            )}
            {onDownloadEmergencyBackup && (
              <button
                type="button"
                onClick={handleEmergencyBackup}
                className="h-9 px-3.5 rounded-lg border border-amber-400/40 bg-amber-500/15 text-amber-200 text-xs font-semibold hover:bg-amber-500/25 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>نسخة طوارئ محلية</span>
              </button>
            )}
            <label className="h-9 px-3.5 rounded-lg border border-slate-700 bg-[#081224] text-slate-200 text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{restoring ? 'جاري الاستعادة...' : 'استعادة من JSON'}</span>
              <input
                type="file"
                accept=".json,application/json"
                disabled={restoring}
                onChange={handleRestoreBackupFile}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          يتم إنشاء النسخة الاحتياطية عند فتح التطبيق أو بالضغط على زر النسخ الاحتياطي (ضمن الخطة المجانية بدون خادم مجدول)، مع إمكانية تحميل نسخة طوارئ محلية أو استعادة السجلات المفقودة في أي وقت دون حذف أي بيانات حالية.
        </p>

        {pendingRestore && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/15 p-3.5 text-xs space-y-2.5">
            <div className="font-bold text-amber-200">
              تأكيد استعادة النسخة الاحتياطية ({pendingRestore.fileName})
            </div>
            <div className="text-amber-100 tabular-nums leading-relaxed">
              {pendingRestore.backupDate ? `تاريخ النسخة: ${formatCairoDate(pendingRestore.backupDate)} · ` : ''}
              {pendingRestore.counts.buildings} عمارات · {pendingRestore.counts.units} وحدات ·{' '}
              {pendingRestore.counts.tenants} مستأجر · {pendingRestore.counts.invoices} فاتورة ·{' '}
              {pendingRestore.counts.obligations} التزام · {pendingRestore.counts.maintenance} صيانة.
              <br />
              سيتم استرجاع السجلات المفقودة فقط دون حذف أو استبدال أي بيانات حالية.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmRestore}
                className="h-8 px-3 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
              >
                {restoring ? 'جاري الاستعادة...' : 'تأكيد الاستعادة الآمنة'}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPendingRestore(null)}
                className="h-8 px-3 rounded-lg border border-slate-700 bg-[#081224] text-slate-200 font-semibold hover:bg-slate-800 cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}

        {backupMsg && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium leading-relaxed ${
              backupMsg.tone === 'success'
                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                : backupMsg.tone === 'warn'
                  ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                  : 'border-rose-400/35 bg-rose-500/15 text-rose-200'
            }`}
          >
            {backupMsg.text}
          </div>
        )}

        {localBackup && (
          <div className="rounded-xl border border-slate-800 bg-[#081224] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div>
              <div className="font-bold text-white">
                آخر نسخة محلية تلقائية على هذا الجهاز ({formatCairoDate(localBackup.backupDate)})
              </div>
              <div className="text-slate-400 mt-0.5 tabular-nums">
                {localBackup.counts.buildings} عمارات · {localBackup.counts.units} وحدات ·{' '}
                {localBackup.counts.tenants} مستأجر · {localBackup.counts.invoices} فاتورة
                {localBackup.strippedPhotos ? ' · (بدون صور لتوفير المساحة)' : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadAutoLocalBackup}
              className="h-8 px-3 rounded-lg border border-slate-700 bg-[#0B172F] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>تحميل النسخة المحلية</span>
            </button>
          </div>
        )}

        {dailyBackups.length === 0 ? (
          <div className="text-xs text-slate-400">
            لا توجد نسخ سحابية محفوظة بعد. اضغط «نسخ احتياطي الآن» لحفظ أول نسخة أو «نسخة طوارئ محلية» للتنزيل الفوري.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {dailyBackups.slice(0, 7).map((bk) => (
              <div
                key={bk.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="font-bold text-white">
                    نسخة يوم {formatCairoDate(bk.backupDate)}
                  </div>
                  <div className="text-slate-400 mt-0.5 tabular-nums">
                    {bk.summaryCounts.buildings} عمارات · {bk.summaryCounts.units} وحدات ·{' '}
                    {bk.summaryCounts.tenants} مستأجر · {bk.summaryCounts.invoices} فاتورة
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadBackup(bk)}
                  className="h-8 px-3 rounded-lg border border-slate-700 bg-[#081224] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>تحميل JSON</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Immutable Audit Log Section */}
      <section className="aq-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[rgba(212,175,55,0.2)] pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <Activity className="w-4 h-4 text-[#D4AF37]" />
            <span>سجل المراجعة والتعديلات (من / ماذا / متى)</span>
          </div>
          <span className="text-xs text-slate-400 tabular-nums">{auditLogs.length} سجل</span>
        </div>

        {auditLogs.length === 0 ? (
          <div className="text-xs text-slate-400">
            لا توجد تعديلات مسجلة بعد. أي إضافة أو دفع أو تحديث يتم توثيقه تلقائياً هنا.
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/70">
            {auditLogs.slice(0, 40).map((log) => (
              <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-white">{log.summary}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    بواسطة: <span className="font-mono text-slate-300" dir="ltr">{log.actorEmail || 'system'}</span> ·{' '}
                    <span className="font-mono text-[#F3DC93]">{log.action}</span>
                  </div>
                </div>
                <span className="text-[11px] text-slate-400 shrink-0 font-mono" dir="ltr">
                  {log.entityType}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
