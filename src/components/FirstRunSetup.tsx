import React, { useState } from 'react';
import { signOut } from 'firebase/auth';
import { CheckCircle2, CreditCard, LogOut, Phone, Save, ShieldCheck, User } from 'lucide-react';
import { OwnerSettings } from '../types';
import { buildDefaultOwnerSettings, saveOwnerSettings } from '../services/firestoreService';
import { auth, formatArabicFirestoreError } from '../firebase';
import { sanitizeSafeHttpsUrl } from '../utils/validation';
import { sanitizeOwnerName } from '../utils/ownerIdentity';
import { AqaratiLogo } from './AqaratiLogo';

interface FirstRunSetupProps {
  ownerId: string;
  ownerEmail: string;
  initialSettings: OwnerSettings | null;
  onComplete: () => void;
}

export const FirstRunSetup: React.FC<FirstRunSetupProps> = ({
  ownerId,
  ownerEmail,
  initialSettings,
  onComplete,
}) => {
  const base = initialSettings || buildDefaultOwnerSettings(ownerId, ownerEmail, '');
  const [name, setName] = useState(sanitizeOwnerName(base.name, ''));
  const [phone, setPhone] = useState(base.phone || '');
  const [instapayIpa, setInstapayIpa] = useState(base.instapayIpa || '');
  const [instapayLink, setInstapayLink] = useState(base.instapayLink || '');
  const [vodafoneCash, setVodafoneCash] = useState(base.wallets?.vodafoneCash || '');
  const [etisalatCash, setEtisalatCash] = useState(base.wallets?.etisalatCash || '');
  const [orangeCash, setOrangeCash] = useState(base.wallets?.orangeCash || '');
  const [wePay, setWePay] = useState(base.wallets?.wePay || '');
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut(auth);
    } catch {
      setSigningOut(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = sanitizeOwnerName(name, '');
    if (cleanName.length < 2) {
      setError('يرجى إدخال اسم المالك الحقيقي (لا يقل عن حرفين، وليس Real Estate).');
      return;
    }

    const cleanPhone = phone.trim();
    if (cleanPhone.replace(/[^\d]/g, '').length < 8) {
      setError('يرجى إدخال رقم هاتف صحيح للتواصل مع المستأجرين.');
      return;
    }

    const cleanLink = instapayLink.trim() ? sanitizeSafeHttpsUrl(instapayLink) : '';
    if (instapayLink.trim() && !cleanLink) {
      setError('رابط إنستاباي يجب أن يبدأ بـ https:// فقط.');
      return;
    }

    const hasAccount = Boolean(
      instapayIpa.trim() ||
        cleanLink ||
        vodafoneCash.trim() ||
        etisalatCash.trim() ||
        orangeCash.trim() ||
        wePay.trim()
    );
    if (!hasAccount) {
      setError('أضف حساب استلام واحد على الأقل (إنستاباي أو محفظة إلكترونية) لتفعيل روابط الدفع.');
      return;
    }

    setSaving(true);
    try {
      const next: OwnerSettings = {
        ...base,
        ownerId,
        email: base.email || ownerEmail,
        name: cleanName,
        phone: cleanPhone,
        instapayIpa: instapayIpa.trim(),
        instapayLink: cleanLink,
        wallets: {
          vodafoneCash: vodafoneCash.trim(),
          etisalatCash: etisalatCash.trim(),
          orangeCash: orangeCash.trim(),
          wePay: wePay.trim(),
        },
        reminderSettings: {
          ...base.reminderSettings,
          channels: {
            whatsapp: false,
            sms: false,
          },
        },
      };
      await saveOwnerSettings(next);
      onComplete();
    } catch (err) {
      setError(formatArabicFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-[#060D1D] text-slate-100 flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-xl aq-card-gold rounded-3xl p-6 sm:p-8 space-y-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[rgba(212,175,55,0.2)] pb-4">
          <div className="space-y-1">
            <AqaratiLogo size="sm" subtitle="إعداد الحساب لأول مرة" />
            <h1 className="font-display text-2xl font-bold text-white mt-3 flex items-center gap-2">
              <span className="aq-section-index">01</span>
              <span>بيانات المالك وحسابات الاستلام</span>
            </h1>
            <p className="text-[13px] text-slate-300 leading-relaxed">
              لا تُفتح لوحة التحكم أو روابط الدفع قبل حفظ اسمك ورقم هاتفك وحساب استلام واحد على الأقل، حتى لا يرى المستأجر اسماً افتراضياً أو رابط دفع بدون حساب.
            </p>
          </div>
          <ShieldCheck className="w-6 h-6 text-[#D4AF37] shrink-0 mt-1" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-slate-200">
                <User className="w-4 h-4 text-[#D4AF37]" />
                <span>اسم المالك (إلزامي)</span>
              </span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: أحمد محمود"
                className="aq-input w-full min-h-[44px] px-3.5 rounded-xl text-sm"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-slate-200">
                <Phone className="w-4 h-4 text-[#D4AF37]" />
                <span>رقم الهاتف للتواصل (إلزامي)</span>
              </span>
              <input
                type="tel"
                required
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01012345678"
                className="aq-input w-full min-h-[44px] px-3.5 rounded-xl text-sm font-mono text-left"
              />
            </label>
          </div>

          <div className="rounded-2xl border border-amber-400/20 bg-[#081224] p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
              <CreditCard className="w-4 h-4 text-[#D4AF37]" />
              <span>حساب استلام واحد على الأقل (يظهر للمستأجر في صفحة الدفع)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-[13px] text-slate-300">عنوان إنستاباي (IPA)</span>
                <input
                  type="text"
                  dir="ltr"
                  value={instapayIpa}
                  onChange={(e) => setInstapayIpa(e.target.value)}
                  placeholder="name@instapay"
                  className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[13px] text-slate-300">رابط إنستاباي المباشر</span>
                <input
                  type="url"
                  dir="ltr"
                  value={instapayLink}
                  onChange={(e) => setInstapayLink(e.target.value)}
                  placeholder="https://ipn.eg/..."
                  className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[13px] text-slate-300">فودافون كاش</span>
                <input
                  type="tel"
                  dir="ltr"
                  value={vodafoneCash}
                  onChange={(e) => setVodafoneCash(e.target.value)}
                  placeholder="010..."
                  className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[13px] text-slate-300">اتصالات كاش</span>
                <input
                  type="tel"
                  dir="ltr"
                  value={etisalatCash}
                  onChange={(e) => setEtisalatCash(e.target.value)}
                  placeholder="011..."
                  className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[13px] text-slate-300">أورنج كاش</span>
                <input
                  type="tel"
                  dir="ltr"
                  value={orangeCash}
                  onChange={(e) => setOrangeCash(e.target.value)}
                  placeholder="012..."
                  className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[13px] text-slate-300">WE Pay</span>
                <input
                  type="tel"
                  dir="ltr"
                  value={wePay}
                  onChange={(e) => setWePay(e.target.value)}
                  placeholder="015..."
                  className="aq-input w-full min-h-[44px] px-3 rounded-xl text-sm font-mono text-left"
                />
              </label>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5 text-[13px] text-rose-200 leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[48px] rounded-xl aq-btn-gold text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {saving ? (
              <span>جاري الحفظ...</span>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>حفظ البيانات وفتح لوحة التحكم</span>
              </>
            )}
          </button>

          <p className="text-[13px] text-slate-400 flex items-center justify-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>يمكنك تعديل هذه البيانات لاحقاً في أي وقت من الإعدادات</span>
          </p>

          <div className="pt-2 border-t border-[rgba(212,175,55,0.18)] space-y-2">
            <p className="text-[12px] text-slate-400 leading-relaxed">
              دخلت بحساب Google غير مقصود؟ اخرج وادخل بالحساب الصحيح — لن يُنشأ أو يُعدّل أي شيء.
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="w-full min-h-[44px] rounded-xl border border-white/15 bg-white/5 text-[13px] font-bold text-slate-200 inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{signingOut ? 'جاري الخروج...' : 'تسجيل الخروج واستخدام حساب آخر'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
