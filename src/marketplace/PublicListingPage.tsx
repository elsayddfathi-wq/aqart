import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BedDouble,
  Building2,
  Bath,
  Copy,
  Layers,
  MapPin,
  Phone,
  Ruler,
  Share2,
  Sofa,
  Sparkles,
} from 'lucide-react';
import { KIND_LABELS, PLATFORM_NAME, PURPOSE_LABELS, PUBLISHER_LABELS } from './config';
import { fetchListing, fetchPublishedListings, listingShareText } from './marketplaceService';
import { PublicListing } from './types';
import {
  MarketShell,
  Pill,
  copyText,
  formatArea,
  formatPrice,
  openWhatsApp,
  primaryButton,
  whatsappButton,
} from './ui';

const ListingCard: React.FC<{ listing: PublicListing }> = ({ listing }) => (
  <a
    href={`/l/${listing.token}`}
    className="group block overflow-hidden rounded-2xl border border-white/10 bg-[#0d1930] transition hover:border-amber-400/40"
  >
    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#081224]">
      {listing.photos[0] ? (
        <img
          src={listing.photos[0]}
          alt={listing.title}
          loading="lazy"
          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
        />
      ) : (
        <div className="flex h-full items-center justify-center text-slate-600">
          <Building2 className="h-10 w-10" />
        </div>
      )}
      <div className="absolute right-2 top-2 flex gap-1">
        <Pill tone="gold">{PURPOSE_LABELS[listing.purpose]}</Pill>
        {listing.promotion ? <Pill tone="green">مميز</Pill> : null}
      </div>
    </div>
    <div className="space-y-1.5 p-3">
      <p className="line-clamp-1 text-[15px] font-bold text-slate-50">{listing.title}</p>
      <p className="text-sm font-extrabold text-amber-300">
        {formatPrice(listing.price)}
        {listing.purpose === 'rent' ? <span className="text-[11px] font-medium text-slate-400"> / شهر</span> : null}
      </p>
      <p className="flex items-center gap-1 text-[12px] text-slate-400">
        <MapPin className="h-3.5 w-3.5" />
        {[listing.district, listing.governorate].filter(Boolean).join('، ')}
        <span className="mx-1">•</span>
        {formatArea(listing.area, listing.areaUnit)}
      </p>
    </div>
  </a>
);

export const PublicListingPage: React.FC<{ token: string }> = ({ token }) => {
  const [listing, setListing] = useState<PublicListing | null>(null);
  const [related, setRelated] = useState<PublicListing[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [activePhoto, setActivePhoto] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    setState('loading');
    fetchListing(token)
      .then((found) => {
        if (!alive) return;
        if (!found) {
          setState('missing');
          return;
        }
        setListing(found);
        setState('ready');
        document.title = `${found.title} — ${formatPrice(found.price)} | ${PLATFORM_NAME}`;
        fetchPublishedListings(60)
          .then((all) => {
            if (!alive) return;
            setRelated(
              all
                .filter((l) => l.token !== found.token && l.governorate === found.governorate)
                .slice(0, 3),
            );
          })
          .catch(() => undefined);
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
  }, [token]);

  const shareText = useMemo(() => (listing ? listingShareText(listing) : ''), [listing]);

  const handleShare = async () => {
    if (!listing) return;
    const url = listing.url || `${window.location.origin}/l/${listing.token}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: listing.title, text: shareText, url });
        return;
      } catch {
        /* fall through to WhatsApp */
      }
    }
    openWhatsApp(shareText);
  };

  if (state === 'loading') {
    return (
      <MarketShell>
        <div className="mx-auto mt-10 max-w-3xl animate-pulse space-y-4 px-4">
          <div className="aspect-[16/10] w-full rounded-3xl bg-white/5" />
          <div className="h-8 w-2/3 rounded bg-white/5" />
          <div className="h-5 w-1/3 rounded bg-white/5" />
        </div>
      </MarketShell>
    );
  }

  if (state !== 'ready' || !listing) {
    return (
      <MarketShell>
        <div className="mx-auto mt-16 max-w-md px-4 text-center">
          <Building2 className="mx-auto h-12 w-12 text-amber-400/70" />
          <h1 className="mt-4 text-xl font-bold font-display">الوحدة غير متاحة</h1>
          <p className="mt-2 text-sm text-slate-400">
            الرابط غير صحيح أو تم إيقاف الإعلان. يمكنك البحث عن وحدات متاحة أخرى.
          </p>
          <a href="/search" className={`${primaryButton} mt-6`}>
            ابحث عن وحدات
          </a>
        </div>
      </MarketShell>
    );
  }

  const photos = listing.photos.length ? listing.photos : [];
  const facts = [
    { Icon: Ruler, label: formatArea(listing.area, listing.areaUnit) },
    { Icon: BedDouble, label: `${listing.rooms} غرف` },
    { Icon: Bath, label: `${listing.bathrooms} حمام` },
    { Icon: Layers, label: listing.floor === 0 ? 'أرضي' : `دور ${listing.floor}` },
    ...(listing.furnished ? [{ Icon: Sofa, label: 'مفروشة' }] : []),
  ];

  return (
    <MarketShell compact>
      <div className="mx-auto w-full max-w-5xl px-0 pb-28 sm:px-4 sm:pb-12">
        <div className="relative w-full overflow-hidden bg-[#081224] sm:rounded-3xl">
          <div className="aspect-[4/3] w-full sm:aspect-[16/9]">
            {photos[activePhoto] ? (
              <img
                src={photos[activePhoto]}
                alt={listing.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-500">
                <Building2 className="h-12 w-12" />
                <span className="text-xs">صاحب الوحدة مرفقش صور</span>
              </div>
            )}
          </div>
          <div className="absolute right-3 top-3 flex flex-wrap gap-1.5">
            <Pill tone="gold">{PURPOSE_LABELS[listing.purpose]}</Pill>
            <Pill tone="muted">{KIND_LABELS[listing.kind]}</Pill>
            {listing.promotion ? <Pill tone="green">مميز</Pill> : null}
          </div>
          {photos.length > 1 ? (
            <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1.5 px-3">
              {photos.map((p, i) => (
                <button
                  key={p.slice(-24) + i}
                  type="button"
                  onClick={() => setActivePhoto(i)}
                  aria-label={`صورة ${i + 1}`}
                  className={`h-12 w-12 overflow-hidden rounded-lg border-2 transition ${
                    i === activePhoto ? 'border-amber-400' : 'border-white/30 opacity-70'
                  }`}
                >
                  <img src={p} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="px-4 sm:px-0">
          <div className="mt-5 flex items-start justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-extrabold leading-8 text-slate-50">{listing.title}</h1>
              <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-slate-400">
                <MapPin className="h-4 w-4 text-amber-400/80" />
                {[...new Set([listing.district, listing.city, listing.governorate].filter(Boolean))].join('، ')}
              </p>
            </div>
            <div className="shrink-0 text-left">
              <p className="text-xl font-extrabold text-amber-300">{formatPrice(listing.price)}</p>
              {listing.purpose === 'rent' ? (
                <p className="text-[11px] text-slate-400">شهريًا</p>
              ) : null}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {facts.map(({ Icon, label }) => (
              <div
                key={label}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[13px] font-semibold text-slate-200"
              >
                <Icon className="h-4 w-4 text-amber-400/80" />
                {label}
              </div>
            ))}
          </div>

          {listing.description ? (
            <section className="mt-6">
              <h2 className="mb-2 text-[15px] font-bold text-slate-100">التفاصيل</h2>
              <p className="whitespace-pre-line text-[14px] leading-7 text-slate-300">
                {listing.description}
              </p>
            </section>
          ) : null}

          <section className="mt-6 rounded-2xl border border-amber-400/25 bg-gradient-to-b from-[#132446] to-[#0d1930] p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400/15 text-amber-300">
                <Building2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-[15px] font-bold text-slate-50">
                  {listing.publisherName || 'معلن'}
                  {listing.verified ? <BadgeCheck className="h-4 w-4 text-emerald-400" /> : null}
                </p>
                <p className="text-[12px] text-slate-400">
                  {PUBLISHER_LABELS[listing.publisherKind]} • منشور على {PLATFORM_NAME}
                </p>
              </div>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => openWhatsApp(`أهلاً، بخصوص ${listing.title}\n${listing.url || ''}`, listing.publisherPhone)} className={whatsappButton}>
                واتساب
              </button>
              <a href={`tel:${listing.publisherPhone}`} className={primaryButton}>
                <Phone className="h-4 w-4" /> اتصل
              </a>
            </div>
          </section>

          <section className="mt-4 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={handleShare} className="flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-[14px] font-semibold">
              <Share2 className="h-4 w-4" /> شارك الوحدة
            </button>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyText(listing.url || `${window.location.origin}/l/${listing.token}`);
                setCopied(ok);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-[14px] font-semibold"
            >
              <Copy className="h-4 w-4" /> {copied ? 'اتنسخ الرابط' : 'انسخ الرابط'}
            </button>
          </section>

          <div className="mt-6 flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-[11.5px] leading-5 text-slate-400">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-400/70" />
            <p>
              النشر والبحث على {PLATFORM_NAME} مجاني. المعاينة والاتفاق مسؤولية الطرفين، ومفيش عمولة
              على الإيجار أو البيع.
            </p>
          </div>

          {related.length ? (
            <section className="mt-8">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[15px] font-bold text-slate-100">وحدات تانية في {listing.governorate}</h2>
                <a href={`/search?gov=${encodeURIComponent(listing.governorate)}`} className="flex items-center gap-1 text-[12px] font-semibold text-amber-300">
                  الكل <ArrowRight className="h-3.5 w-3.5" />
                </a>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {related.map((l) => (
                  <ListingCard key={l.token} listing={l} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#081224]/95 px-3 py-2.5 backdrop-blur sm:hidden">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openWhatsApp(`أهلاً، بخصوص ${listing.title}\n${listing.url || ''}`, listing.publisherPhone)}
            className={`${whatsappButton} py-3`}
          >
            واتساب
          </button>
          <button type="button" onClick={handleShare} className={`${primaryButton} w-auto px-4 py-3`}>
            <Share2 className="h-4 w-4" /> مشاركة
          </button>
        </div>
      </div>
    </MarketShell>
  );
};

export { ListingCard };
