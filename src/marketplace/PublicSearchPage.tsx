import React, { useEffect, useMemo, useState } from 'react';
import { Filter, Loader2, Search, SlidersHorizontal, X } from 'lucide-react';
import { GOVERNORATES, KIND_LABELS, PURPOSE_LABELS } from './config';
import { applyFilters, fetchPublishedListings } from './marketplaceService';
import { ListingKind, ListingPurpose, ListingSearchFilters, PublicListing } from './types';
import { ListingCard } from './PublicListingPage';
import { MarketShell, inputClass, primaryButton } from './ui';

const emptyFilters: ListingSearchFilters = {
  purpose: 'all',
  kind: 'all',
  governorate: '',
  minPrice: '',
  maxPrice: '',
  minArea: '',
  rooms: '',
  sort: 'newest',
};

export const PublicSearchPage: React.FC = () => {
  const [all, setAll] = useState<PublicListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState<ListingSearchFilters>(() => {
    const params = new URLSearchParams(window.location.search);
    const gov = params.get('gov') || '';
    const purpose = (params.get('purpose') || 'all') as ListingPurpose | 'all';
    return { ...emptyFilters, governorate: gov, purpose };
  });
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    fetchPublishedListings(150)
      .then((rows) => {
        if (!alive) return;
        setAll(rows);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setError('مش قادرين نحمّل الوحدات دلوقتي. جرّب تحديث الصفحة.');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const results = useMemo(() => applyFilters(all, filters), [all, filters]);
  const activeCount = [
    filters.governorate,
    filters.minPrice,
    filters.maxPrice,
    filters.minArea,
    filters.rooms,
    filters.kind !== 'all' ? filters.kind : '',
  ].filter(Boolean).length;

  const update = (patch: Partial<ListingSearchFilters>) =>
    setFilters((prev) => ({ ...prev, ...patch }));

  const filterBody = (
    <div className="space-y-3">
      <div>
        <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">الغرض</span>
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#081224] p-1">
          {(['all', 'rent', 'sale'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => update({ purpose: p })}
              className={`rounded-lg px-2 py-2 text-[13px] font-bold transition ${
                filters.purpose === p ? 'bg-amber-400 text-[#0b1526]' : 'text-slate-300'
              }`}
            >
              {p === 'all' ? 'الكل' : PURPOSE_LABELS[p]}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">المحافظة</span>
          <select
            className={inputClass}
            value={filters.governorate}
            onChange={(e) => update({ governorate: e.target.value })}
          >
            <option value="">كل المحافظات</option>
            {GOVERNORATES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">النوع</span>
          <select
            className={inputClass}
            value={filters.kind}
            onChange={(e) => update({ kind: e.target.value as ListingKind | 'all' })}
          >
            <option value="all">كل الأنواع</option>
            {(Object.keys(KIND_LABELS) as ListingKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">أقل سعر</span>
          <input
            className={inputClass}
            inputMode="numeric"
            placeholder="من"
            value={filters.minPrice}
            onChange={(e) => update({ minPrice: e.target.value.replace(/[^\d]/g, '') })}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">أعلى سعر</span>
          <input
            className={inputClass}
            inputMode="numeric"
            placeholder="لـ"
            value={filters.maxPrice}
            onChange={(e) => update({ maxPrice: e.target.value.replace(/[^\d]/g, '') })}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">أقل مساحة (م²)</span>
          <input
            className={inputClass}
            inputMode="numeric"
            placeholder="من"
            value={filters.minArea}
            onChange={(e) => update({ minArea: e.target.value.replace(/[^\d]/g, '') })}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">أقل عدد غرف</span>
          <select
            className={inputClass}
            value={filters.rooms}
            onChange={(e) => update({ rooms: e.target.value })}
          >
            <option value="">أي عدد</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}+
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block">
        <span className="mb-1.5 block text-[12px] font-semibold text-slate-300">الترتيب</span>
        <select
          className={inputClass}
          value={filters.sort}
          onChange={(e) => update({ sort: e.target.value as ListingSearchFilters['sort'] })}
        >
          <option value="newest">الأحدث</option>
          <option value="priceAsc">الأرخص أولاً</option>
          <option value="priceDesc">الأغلى أولاً</option>
        </select>
      </label>

      <button type="button" onClick={() => setFilters({ ...emptyFilters })} className="w-full rounded-xl border border-white/12 py-2.5 text-[13px] font-semibold text-slate-300">
        مسح الفلاتر
      </button>
    </div>
  );

  return (
    <MarketShell>
      <div className="pt-5">
        <h1 className="text-[24px] font-extrabold leading-9 text-slate-50">
          ابحث عن وحدة في {filters.governorate || 'مصر'}
        </h1>
        <p className="mt-1 text-[13px] text-slate-400">
          {loading ? 'بنجهّز النتائج…' : `${results.length} وحدة متاحة الآن`}
        </p>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
          <aside className="hidden h-fit rounded-2xl border border-white/10 bg-[#0d1930] p-4 lg:block">
            <p className="mb-3 flex items-center justify-between text-[14px] font-bold text-slate-100">
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-amber-400" /> الفلاتر
              </span>
              {activeCount > 0 && (
                <span className="font-mono text-[13px] text-amber-300">
                  نشط: {activeCount}
                </span>
              )}
            </p>
            {filterBody}
          </aside>

          <div>
            <div className="mb-3 flex items-center gap-2 lg:hidden">
              <button type="button" onClick={() => setSheetOpen(true)} className={`${primaryButton} min-h-[44px] w-auto flex-1 py-2.5`}>
                <Filter className="h-4 w-4" /> فلاتر {activeCount > 0 ? `(${activeCount})` : ''}
              </button>
              <a href="/market" className="min-h-[44px] inline-flex items-center rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-[13px] font-semibold">
                انشر وحدة
              </a>
            </div>

            {activeCount > 0 && (
              <div className="mb-3 flex items-center justify-between rounded-xl border border-amber-400/20 bg-amber-500/5 px-3.5 py-2 text-[13px] text-amber-200">
                <span className="font-mono">فلاتر نشطة: {activeCount}</span>
                <button
                  type="button"
                  onClick={() => setFilters({ ...emptyFilters })}
                  className="font-bold text-[#F3DC93] hover:underline cursor-pointer"
                >
                  امسح الفلاتر
                </button>
              </div>
            )}

            {loading ? (
              <div className="flex h-64 items-center justify-center text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : error ? (
              <p className="rounded-2xl border border-red-500/30 bg-red-500/5 p-6 text-center text-sm text-red-200">{error}</p>
            ) : results.length ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {results.map((l) => (
                  <ListingCard key={l.token} listing={l} />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-10 text-center space-y-3">
                <Search className="mx-auto h-8 w-8 text-amber-400/70" />
                <p className="font-bold text-slate-100">لا توجد نتائج مطابقة للفلاتر الحالية</p>
                <p className="text-[13px] text-slate-400">امسح الفلاتر أو غيّر المحافظة والسعر لعرض وحدات أخرى.</p>
                <button
                  type="button"
                  onClick={() => setFilters({ ...emptyFilters })}
                  className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 px-5 py-2 text-[13px] font-bold text-[#F3DC93] hover:bg-amber-400/20 cursor-pointer"
                >
                  امسح الفلاتر
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {sheetOpen ? (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 lg:hidden" onClick={() => setSheetOpen(false)}>
          <div className="max-h-[85vh] overflow-y-auto rounded-t-3xl border-t border-amber-400/25 bg-[#0d1930] p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[15px] font-bold">الفلاتر</p>
              <button type="button" onClick={() => setSheetOpen(false)} aria-label="إغلاق">
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            {filterBody}
            <button type="button" onClick={() => setSheetOpen(false)} className={`${primaryButton} mt-3`}>
              اعرض {results.length} وحدة
            </button>
          </div>
        </div>
      ) : null}
    </MarketShell>
  );
};
