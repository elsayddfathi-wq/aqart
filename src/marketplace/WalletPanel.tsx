import React, { useEffect, useState } from 'react';
import { BadgeCheck, Coins, Loader2, Rocket, Wallet } from 'lucide-react';
import { AD_PACKAGES, FREE_LINE, PAID_LINE, PAYMENTS_ENABLED, PAYMENT_NOTE } from './config';
import { fetchWallet, promoteListing, requestTopUp } from './marketplaceService';
import { AdPackage, AdWallet, PublicListing } from './types';
import { Field, Pill, formatPrice, inputClass, primaryButton } from './ui';

export const WalletPanel: React.FC<{ uid: string; listings: PublicListing[] }> = ({ uid, listings }) => {
  const [wallet, setWallet] = useState<AdWallet | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [topUp, setTopUp] = useState('500');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    setLoading(true);
    fetchWallet(uid)
      .then(setWallet)
      .catch(() => setError('مش قادرين نقرا المحفظة دلوقتي.'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [uid]);

  const handleTopUp = async () => {
    const amount = Number(topUp);
    if (!amount || amount < 50) {
      setError('أقل مبلغ للشحن ٥٠ جنيه.');
      return;
    }
    setBusy('topup');
    setError('');
    try {
      const next = await requestTopUp(uid, amount, 'طلب شحن — بانتظار التحويل');
      setWallet(next);
      setMessage('سجّلنا طلب الشحن. هيتم إضافته للرصيد بعد ما يتم التحويل (الدفع الإلكتروني لسه بيتفعّل).');
    } catch {
      setError('مش قادرين نسجل طلب الشحن دلوقتي.');
    } finally {
      setBusy('');
    }
  };

  const handlePromote = async (listing: PublicListing, pkg: AdPackage) => {
    setBusy(`${listing.token}:${pkg.id}`);
    setError('');
    setMessage('');
    try {
      const next = await promoteListing(uid, listing, pkg);
      setWallet(next);
      setMessage(`تم ترويج «${listing.title}» — ${pkg.label}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'الترويج مش تم.');
    } finally {
      setBusy('');
    }
  };

  const balance = wallet?.balance || 0;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-[#1a2f56] to-[#0d1930] p-4">
        <p className="flex items-center gap-2 text-[12px] font-semibold text-amber-200/80">
          <Wallet className="h-4 w-4" /> رصيد المحفظة
        </p>
        <p className="mt-1 text-3xl font-extrabold text-slate-50">
          {loading ? '…' : formatPrice(balance)}
        </p>
        <p className="mt-1 text-[11.5px] text-slate-400">
          {PAYMENTS_ENABLED ? 'الشحن متاح بالفيزا والمحفظة.' : PAYMENT_NOTE}
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
        <p className="mb-2 flex items-center gap-2 text-[14px] font-bold text-slate-100">
          <Coins className="h-4 w-4 text-amber-400" /> إيه المجاني وإيه المدفوع
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Pill tone="green">مجاني دايمًا</Pill>
            <ul className="mt-2 space-y-1 text-[12.5px] leading-6 text-slate-300">
              {FREE_LINE.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          </div>
          <div>
            <Pill tone="gold">مدفوع — ترويج</Pill>
            <ul className="mt-2 space-y-1 text-[12.5px] leading-6 text-slate-300">
              {PAID_LINE.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
        <p className="mb-3 flex items-center gap-2 text-[14px] font-bold text-slate-100">
          <Rocket className="h-4 w-4 text-amber-400" /> باقات الترويج
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {AD_PACKAGES.map((pkg) => (
            <div key={pkg.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <p className="text-[13.5px] font-bold text-slate-100">{pkg.label}</p>
              <p className="mt-0.5 text-[15px] font-extrabold text-amber-300">{formatPrice(pkg.price)}</p>
              <p className="mt-1 text-[11px] leading-5 text-slate-400">{pkg.reach}</p>
            </div>
          ))}
        </div>

        {listings.length ? (
          <div className="mt-3 space-y-2">
            {listings.slice(0, 4).map((listing) => (
              <div key={listing.token} className="rounded-xl border border-white/10 bg-[#081224] p-3">
                <p className="line-clamp-1 text-[13px] font-bold text-slate-100">{listing.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {listing.promotion ? `مميز لحد ${String(listing.promotion.endsAt).slice(0, 10)}` : 'مش مروّج'}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {AD_PACKAGES.map((pkg) => (
                    <button
                      key={pkg.id}
                      type="button"
                      disabled={Boolean(busy) || balance < pkg.price}
                      onClick={() => handlePromote(listing, pkg)}
                      className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[11px] font-bold text-amber-200 disabled:opacity-40"
                    >
                      {busy === `${listing.token}:${pkg.id}` ? '…' : pkg.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-[12px] text-slate-400">انشر وحدة الأول عشان تروّجها.</p>
        )}
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
        <p className="mb-3 text-[14px] font-bold text-slate-100">اشحن الرصيد</p>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="المبلغ (ج.م)">
              <input
                className={inputClass}
                inputMode="numeric"
                value={topUp}
                onChange={(e) => setTopUp(e.target.value.replace(/[^\d]/g, ''))}
              />
            </Field>
          </div>
          <button type="button" onClick={handleTopUp} disabled={busy === 'topup'} className={`${primaryButton} w-auto px-5`}>
            {busy === 'topup' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'سجّل طلب شحن'}
          </button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[200, 500, 1000].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setTopUp(String(v))}
              className="rounded-lg border border-white/12 px-2.5 py-1 text-[11px] font-semibold text-slate-300"
            >
              {v}
            </button>
          ))}
        </div>
        {!PAYMENTS_ENABLED ? (
          <p className="mt-2 rounded-lg bg-amber-400/5 px-2.5 py-2 text-[11px] leading-5 text-amber-200/80">
            الدفع لسه مقفول لحد ما بوابة الدفع تطلع. الطلب بيتسجل، والرصيد بيتضاف يدوي من فريق عقاراتي.
          </p>
        ) : null}
      </div>

      {message ? (
        <p className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5 text-[12.5px] text-emerald-200">
          <BadgeCheck className="h-4 w-4" /> {message}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2.5 text-[12.5px] text-red-200">{error}</p>
      ) : null}

      {wallet?.ledger?.length ? (
        <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
          <p className="mb-2 text-[14px] font-bold text-slate-100">كشف المحفظة</p>
          <div className="divide-y divide-white/5">
            {wallet.ledger.slice(0, 12).map((entryRow) => (
              <div key={entryRow.id} className="flex items-center justify-between py-2 text-[12px]">
                <span className="text-slate-300">{entryRow.note}</span>
                <span className={entryRow.kind === 'spend' ? 'font-bold text-red-300' : 'font-bold text-emerald-300'}>
                  {entryRow.kind === 'spend' ? '−' : '+'}
                  {entryRow.amount}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
