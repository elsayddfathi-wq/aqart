import React, { useCallback, useEffect, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  CheckCircle2,
  Copy,
  Eye,
  Loader2,
  LogOut,
  Pause,
  Play,
  PlusCircle,
  Rocket,
  Share2,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { auth } from '../firebase';
import { AD_PACKAGES, KIND_LABELS, PLATFORM_NAME, PURPOSE_LABELS } from './config';
import {
  ensurePersonalOrg,
  fetchMyListings,
  fetchMyOrgs,
  listingShareText,
  removeListing,
  setListingStatus,
} from './marketplaceService';
import { Org, PublicListing } from './types';
import { PostUnitForm } from './PostUnitForm';
import { TeamPanel } from './TeamPanel';
import { WalletPanel } from './WalletPanel';
import {
  MarketShell,
  Pill,
  copyText,
  formatArea,
  formatPrice,
  ghostButton,
  openWhatsApp,
  primaryButton,
  whatsappButton,
} from './ui';

type Tab = 'post' | 'mine' | 'wallet' | 'team';

const TABS: { id: Tab; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'post', label: 'انشر وحدة', Icon: PlusCircle },
  { id: 'mine', label: 'وحداتي', Icon: Eye },
  { id: 'wallet', label: 'المحفظة والباقات', Icon: Wallet },
  { id: 'team', label: 'الفريق', Icon: Users },
];

const SignInCard: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="mx-auto mt-12 max-w-md rounded-3xl border border-amber-400/25 bg-gradient-to-b from-[#132446] to-[#0d1930] p-6 text-center">
      <h1 className="text-xl font-extrabold text-slate-50">سجّل دخولك وانشر وحدتك</h1>
      <p className="mt-2 text-[13px] leading-6 text-slate-400">
        حساب واحد بيفتحلك النشر والترويج والفريق. نفس حساب {PLATFORM_NAME} بتاعك.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await signInWithPopup(auth, new GoogleAuthProvider());
          } catch {
            setError('تسجيل الدخول مش تم. جرّب تاني.');
          } finally {
            setBusy(false);
          }
        }}
        className={`${primaryButton} mt-5`}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'الدخول بجوجل'}
      </button>
      {error ? <p className="mt-3 text-[12px] text-red-300">{error}</p> : null}
      <a href="/search" className="mt-4 block text-[12px] font-semibold text-amber-300">
        أو اتصفح الوحدات من غير حساب
      </a>
    </div>
  );
};

const ListingRow: React.FC<{
  listing: PublicListing;
  onChanged: () => void;
  onPromote: () => void;
}> = ({ listing, onChanged, onPromote }) => {
  const [busy, setBusy] = useState('');
  const [copied, setCopied] = useState(false);
  const url = listing.url || `${window.location.origin}/l/${listing.token}`;
  return (
    <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-3">
      <div className="flex gap-3">
        <div className="h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-[#081224]">
          {listing.photos[0] ? (
            <img src={listing.photos[0]} alt="" className="h-full w-full object-cover" />
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-1 text-[14px] font-bold text-slate-100">{listing.title}</p>
          <p className="mt-0.5 text-[12.5px] font-extrabold text-amber-300">{formatPrice(listing.price)}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Pill tone="muted">{KIND_LABELS[listing.kind]}</Pill>
            <Pill tone="muted">{PURPOSE_LABELS[listing.purpose]}</Pill>
            {listing.status === 'paused' ? <Pill tone="muted">موقوفة</Pill> : <Pill tone="green">لايف</Pill>}
            {listing.promotion ? <Pill tone="gold">مميز</Pill> : null}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">{formatArea(listing.area, listing.areaUnit)}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => openWhatsApp(listingShareText(listing))}
          className="flex items-center gap-1 rounded-lg bg-[#25D366]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#7ee2a8]"
        >
          <Share2 className="h-3 w-3" /> واتساب
        </button>
        <button
          type="button"
          onClick={async () => {
            const ok = await copyText(url);
            setCopied(ok);
            setTimeout(() => setCopied(false), 2000);
          }}
          className="flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
        >
          <Copy className="h-3 w-3" /> {copied ? 'اتنسخ' : 'الرابط'}
        </button>
        <a
          href={`/l/${listing.token}`}
          className="flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
        >
          <Eye className="h-3 w-3" /> اعرض
        </a>
        <button
          type="button"
          onClick={onPromote}
          className="flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[11px] font-bold text-amber-200"
        >
          <Rocket className="h-3 w-3" /> روّج
        </button>
        <button
          type="button"
          disabled={busy === 'status'}
          onClick={async () => {
            setBusy('status');
            try {
              await setListingStatus(listing.token, listing.status === 'published' ? 'paused' : 'published');
              onChanged();
            } finally {
              setBusy('');
            }
          }}
          className="flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
        >
          {listing.status === 'published' ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {listing.status === 'published' ? 'إيقاف' : 'تفعيل'}
        </button>
        <button
          type="button"
          disabled={busy === 'delete'}
          onClick={async () => {
            if (!window.confirm('تحذف الوحدة نهائي؟')) return;
            setBusy('delete');
            try {
              await removeListing(listing.token);
              onChanged();
            } finally {
              setBusy('');
            }
          }}
          className="flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-[11px] font-semibold text-red-300"
        >
          <Trash2 className="h-3 w-3" /> حذف
        </button>
      </div>
    </div>
  );
};

const Dashboard: React.FC<{ user: User }> = ({ user }) => {
  const [tab, setTab] = useState<Tab>('post');
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [published, setPublished] = useState<PublicListing | null>(null);
  const [loading, setLoading] = useState(true);

  const displayName = user.displayName || (user.email ? user.email.split('@')[0] : 'مستخدم');

  const reload = useCallback(() => {
    fetchMyListings(user.uid)
      .then(setListings)
      .catch(() => setListings([]))
      .finally(() => setLoading(false));
  }, [user.uid]);

  const loadOrgs = useCallback(() => {
    fetchMyOrgs(user.uid)
      .then(setOrgs)
      .catch(() => setOrgs([]));
  }, [user.uid]);

  useEffect(() => {
    ensurePersonalOrg(user.uid, displayName)
      .then(() => loadOrgs())
      .catch(() => undefined);
    reload();
    loadOrgs();
  }, [user.uid, displayName, reload, loadOrgs]);

  if (published) {
    const url = published.url || `${window.location.origin}/l/${published.token}`;
    return (
      <MarketShell>
        <div className="mx-auto mt-6 max-w-lg rounded-3xl border border-emerald-500/30 bg-gradient-to-b from-[#12352a] to-[#0d1930] p-5 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-400" />
          <h1 className="mt-3 text-xl font-extrabold text-slate-50">الوحدة بقت لايف</h1>
          <p className="mt-1 text-[13px] text-slate-300">{published.title}</p>
          <p className="mt-1 text-[12px] text-slate-400">{url}</p>
          <div className="mt-4 space-y-2">
            <button type="button" onClick={() => openWhatsApp(listingShareText(published))} className={whatsappButton}>
              شارك على واتساب
            </button>
            <a href={`/l/${published.token}`} className={primaryButton}>
              اعرض الصفحة
            </a>
            <button
              type="button"
              onClick={() => {
                setPublished(null);
                setTab('post');
                reload();
              }}
              className={`${ghostButton} w-full`}
            >
              انشر وحدة تانية
            </button>
          </div>
          <p className="mt-3 text-[11px] text-slate-500">
            صفحة الوحدة شغالة على طول، وأي حد يفتحها من غير حساب.
          </p>
        </div>
      </MarketShell>
    );
  }

  return (
    <MarketShell>
      <div className="flex items-center justify-between gap-2 pt-4">
        <div>
          <h1 className="text-[20px] font-extrabold text-slate-50">أهلاً {displayName}</h1>
          <p className="text-[12px] text-slate-400">{user.email}</p>
        </div>
        <button
          type="button"
          onClick={() => signOut(auth)}
          className="flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-2 text-[11px] font-semibold text-slate-300"
        >
          <LogOut className="h-3.5 w-3.5" /> خروج
        </button>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-1 rounded-2xl border border-white/10 bg-[#0d1930] p-1.5">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10.5px] font-bold transition ${
              tab === id ? 'bg-amber-400 text-[#0b1526]' : 'text-slate-300'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {tab === 'post' ? (
          <PostUnitForm
            user={{ uid: user.uid, name: displayName, email: user.email || '' }}
            orgs={orgs}
            onPublished={(listing) => {
              setPublished(listing);
              reload();
            }}
          />
        ) : null}

        {tab === 'mine' ? (
          loading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
            </div>
          ) : listings.length ? (
            <div className="space-y-2.5">
              {listings.map((l) => (
                <ListingRow key={l.token} listing={l} onChanged={reload} onPromote={() => setTab('wallet')} />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-8 text-center">
              <PlusCircle className="mx-auto h-8 w-8 text-amber-400/70" />
              <p className="mt-3 font-bold text-slate-100">مفيش وحدات منشورة</p>
              <button type="button" onClick={() => setTab('post')} className={`${primaryButton} mt-4`}>
                انشر أول وحدة
              </button>
            </div>
          )
        ) : null}

        {tab === 'wallet' ? <WalletPanel uid={user.uid} listings={listings} /> : null}

        {tab === 'team' ? (
          <TeamPanel
            user={{ uid: user.uid, name: displayName, email: user.email || '' }}
            orgs={orgs}
            onOrgsChanged={loadOrgs}
          />
        ) : null}
      </div>

      <p className="mt-6 text-center text-[11px] leading-5 text-slate-500">
        باقات الترويج الحالية: {AD_PACKAGES.map((p) => p.label).join(' • ')}
      </p>
    </MarketShell>
  );
};

export const MarketplaceView: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setReady(true);
    });
    return unsub;
  }, []);

  if (!ready) {
    return (
      <MarketShell>
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
        </div>
      </MarketShell>
    );
  }

  return user ? <Dashboard user={user} /> : (
    <MarketShell>
      <SignInCard />
    </MarketShell>
  );
};
