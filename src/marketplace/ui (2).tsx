import React from 'react';
import { AqaratiLogo } from '../components/AqaratiLogo';
import { AREA_UNITS, DEFAULT_LOCALE, PLATFORM_NAME, PLATFORM_TAGLINE } from './config';

export function formatPrice(amount: number): string {
  return `${Math.round(amount || 0).toLocaleString('en-US')} ${DEFAULT_LOCALE.currencyLabel}`;
}

export function formatArea(area: number, unit = 'm2'): string {
  return `${Math.round(area || 0).toLocaleString('en-US')} ${AREA_UNITS[unit] || DEFAULT_LOCALE.areaUnitLabel}`;
}

export function compressImage(file: File, maxWidth = 1100, quality = 0.62): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / (img.width || maxWidth));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('image_load_failed'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('file_read_failed'));
    reader.readAsDataURL(file);
  });
}

export const MarketShell: React.FC<{ children: React.ReactNode; compact?: boolean }> = ({
  children,
  compact,
}) => (
  <div dir="rtl" className="min-h-screen bg-[#060D1D] text-slate-100">
    <header className="sticky top-0 z-30 border-b border-amber-400/15 bg-[#060D1D]/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <a href="/" className="flex items-center gap-2.5 no-underline">
          <AqaratiLogo size="sm" lang="ar" subtitle="" />
        </a>
        <nav className="flex items-center gap-1.5 text-sm">
          <a
            href="/search"
            className="rounded-lg px-3 py-2 font-semibold text-amber-100/90 hover:bg-white/5"
          >
            ابحث
          </a>
          <a
            href="/market"
            className="rounded-lg bg-gradient-to-b from-[#D4AF37] to-[#b8912b] px-3.5 py-2 font-bold text-[#0b1526] shadow-sm"
          >
            انشر وحدة
          </a>
        </nav>
      </div>
    </header>
    <main className={compact ? '' : 'mx-auto w-full max-w-6xl px-4 pb-16'}>{children}</main>
    <footer className="border-t border-white/5 bg-[#081224] px-4 py-8 text-center text-xs text-slate-400">
      <p className="font-semibold text-amber-200/80">
        {PLATFORM_NAME} — {PLATFORM_TAGLINE}
      </p>
      <p className="mt-2 leading-6">
        النشر والبحث مجاني. الدفع مقابل الترويج فقط، ولسه بيتفعّل مع بوابة الدفع.
      </p>
    </footer>
  </div>
);

export const Pill: React.FC<{ children: React.ReactNode; tone?: 'gold' | 'muted' | 'green' }> = ({
  children,
  tone = 'muted',
}) => {
  const tones: Record<string, string> = {
    gold: 'bg-amber-400/15 text-amber-200 border-amber-400/40',
    muted: 'bg-white/5 text-slate-300 border-white/10',
    green: 'bg-emerald-400/10 text-emerald-300 border-emerald-400/30',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
};

export const Field: React.FC<{
  label: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ label, hint, children }) => (
  <label className="block">
    <span className="mb-1.5 block text-[13px] font-semibold text-slate-200">{label}</span>
    {children}
    {hint ? <span className="mt-1 block text-[11px] text-slate-400">{hint}</span> : null}
  </label>
);

export const inputClass =
  'w-full rounded-xl border border-white/12 bg-[#081224] px-3.5 py-3 text-[15px] text-slate-100 placeholder:text-slate-500 outline-none focus:border-amber-400/60 focus:ring-2 focus:ring-amber-400/15';

export const primaryButton =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#D4AF37] to-[#b8912b] px-4 py-3.5 text-[15px] font-bold text-[#0b1526] shadow-lg shadow-amber-500/10 transition active:scale-[0.99] disabled:opacity-50';

export const ghostButton =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-[14px] font-semibold text-slate-100 transition hover:bg-white/10';

export const whatsappButton =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-3.5 text-[15px] font-bold text-[#052e16] transition active:scale-[0.99]';

export function openWhatsApp(text: string, phone?: string) {
  const target = phone ? `https://wa.me/${phone.replace(/[^\d]/g, '')}?text=` : 'https://wa.me/?text=';
  window.open(`${target}${encodeURIComponent(text)}`, '_blank', 'noopener');
}

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}
