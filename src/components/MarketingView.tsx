import React, { useMemo, useState } from 'react';
import {
  Building2,
  Camera,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Filter,
  MapPin,
  Megaphone,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  Building,
  MarketingCategory,
  MarketingLead,
  MarketingLeadStatus,
  MarketingListing,
  MarketingListingStatus,
  MarketingPurpose,
  Unit,
} from '../types';
import { formatCairoDate, formatEGP, getCairoDateParts } from '../utils/cairoTime';
import { useI18n } from '../utils/i18n';
import {
  buildWhatsAppDirectUrl,
  compressImageToBase64,
  isSafeImageSrc,
} from '../utils/validation';
import {
  deleteMarketingLead,
  deleteMarketingListing,
  saveMarketingLead,
  saveMarketingListing,
} from '../services/firestoreService';
import maadiBuildingImg from '../assets/images/aqarati_cairo_architecture_1796148920154.jpg';
import nasrCityTowerImg from '../assets/images/building_nasr_city_tower_1796148919392.jpg';
import zamalekClassicImg from '../assets/images/building_zamalek_classic_1796148920734.jpg';

const CATEGORY_LABELS: Record<MarketingCategory, string> = {
  apartment: 'شقة سكنية',
  villa: 'فيلا / دوبلكس',
  building: 'عمارة كاملة',
  commercial: 'محل تجاري',
  office: 'مكتب إداري',
  land: 'أرض',
};

const LISTING_STATUS_LABELS: Record<MarketingListingStatus, { label: string; textClass: string }> = {
  available: { label: 'متاح', textClass: 'text-emerald-400' },
  reserved: { label: 'محجوز', textClass: 'text-amber-300' },
  under_negotiation: { label: 'تحت التفاوض', textClass: 'text-sky-300' },
  rented: { label: 'مؤجر', textClass: 'text-slate-300' },
  sold: { label: 'مُباع', textClass: 'text-rose-300' },
};

const LEAD_STATUS_LABELS: Record<MarketingLeadStatus, { label: string; textClass: string }> = {
  new: { label: 'جديد', textClass: 'text-amber-300' },
  contacted: { label: 'تم التواصل', textClass: 'text-sky-300' },
  viewing: { label: 'موعد معاينة', textClass: 'text-emerald-400' },
  negotiating: { label: 'قيد التفاوض', textClass: 'text-purple-300' },
  closed: { label: 'مغلق', textClass: 'text-slate-400' },
};

const EGYPT_GOVERNORATES = [
  'القاهرة',
  'الجيزة',
  '6 أكتوبر',
  'الشيخ زايد',
  'التجمع الخامس',
  'الإسكندرية',
  'المنصورة',
  'طنطا',
  'أخرى',
];

const FALLBACK_IMAGES: Record<MarketingCategory, string> = {
  apartment: maadiBuildingImg,
  villa: zamalekClassicImg,
  building: nasrCityTowerImg,
  commercial: maadiBuildingImg,
  office: nasrCityTowerImg,
  land: zamalekClassicImg,
};

interface MarketingViewProps {
  ownerId: string;
  buildings: Building[];
  units: Unit[];
  listings: MarketingListing[];
  leads: MarketingLead[];
}

export const MarketingView: React.FC<MarketingViewProps> = ({
  ownerId,
  buildings,
  units,
  listings,
  leads,
}) => {
  const { lang } = useI18n();
  const { isoDate } = getCairoDateParts();
  const [subTab, setSubTab] = useState<'listings' | 'leads'>('listings');

  // Listing Filters, Sort & Pagination
  const [search, setSearch] = useState('');
  const [filterPurpose, setFilterPurpose] = useState<'all' | MarketingPurpose>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | MarketingListingStatus>('all');
  const [filterCategory, setFilterCategory] = useState<'all' | MarketingCategory>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc' | 'area_desc'>('newest');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 6;

  // Lead Filters
  const [leadSearch, setLeadSearch] = useState('');
  const [leadStatusFilter, setLeadStatusFilter] = useState<'all' | MarketingLeadStatus>('all');

  // Listing Modal
  const [showListingModal, setShowListingModal] = useState(false);
  const [editingListing, setEditingListing] = useState<MarketingListing | null>(null);
  const [lBuildingId, setLBuildingId] = useState('');
  const [lUnitId, setLUnitId] = useState('');
  const [lTitle, setLTitle] = useState('');
  const [lCategory, setLCategory] = useState<MarketingCategory>('apartment');
  const [lPurpose, setLPurpose] = useState<MarketingPurpose>('rent');
  const [lStatus, setLStatus] = useState<MarketingListingStatus>('available');
  const [lPrice, setLPrice] = useState('');
  const [lAreaSqm, setLAreaSqm] = useState('120');
  const [lGovernorate, setLGovernorate] = useState('القاهرة');
  const [lDistrict, setLDistrict] = useState('');
  const [lRooms, setLRooms] = useState('3');
  const [lBathrooms, setLBathrooms] = useState('2');
  const [lFeatured, setLFeatured] = useState(true);
  const [lImageUrl, setLImageUrl] = useState('');
  const [lDescription, setLDescription] = useState('');
  const [lContactPhone, setLContactPhone] = useState('');

  // Lead Modal
  const [showLeadModal, setShowLeadModal] = useState(false);
  const [editingLead, setEditingLead] = useState<MarketingLead | null>(null);
  const [cListingId, setCListingId] = useState('');
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cInterestType, setCInterestType] = useState<MarketingPurpose>('rent');
  const [cBudget, setCBudget] = useState('');
  const [cStatus, setCStatus] = useState<MarketingLeadStatus>('new');
  const [cSource, setCSource] = useState('واتساب / مباشر');
  const [cFollowUpDate, setCFollowUpDate] = useState(isoDate);
  const [cNotes, setCNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const vacantUnits = useMemo(() => units.filter((u) => u.status === 'vacant'), [units]);

  const stats = useMemo(() => {
    const availableCount = listings.filter((l) => l.status === 'available').length;
    const negotiatingCount = listings.filter(
      (l) => l.status === 'under_negotiation' || l.status === 'reserved'
    ).length;
    const activeLeads = leads.filter((ld) => ld.status !== 'closed').length;
    const viewingLeads = leads.filter((ld) => ld.status === 'viewing').length;
    return { availableCount, negotiatingCount, activeLeads, viewingLeads };
  }, [listings, leads]);

  const filteredListings = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result = listings.filter((item) => {
      if (filterPurpose !== 'all' && item.purpose !== filterPurpose) return false;
      if (filterStatus !== 'all' && item.status !== filterStatus) return false;
      if (filterCategory !== 'all' && item.category !== filterCategory) return false;
      if (q) {
        const hay = `${item.title} ${item.governorate} ${item.district} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    result.sort((a, b) => {
      if (sortBy === 'price_asc') return a.price - b.price;
      if (sortBy === 'price_desc') return b.price - a.price;
      if (sortBy === 'area_desc') return b.areaSqm - a.areaSqm;
      const tA = (a.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tB = (b.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tB - tA;
    });
    return result;
  }, [listings, search, filterPurpose, filterStatus, filterCategory, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredListings.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedListings = filteredListings.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const filteredLeads = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    return leads.filter((ld) => {
      if (leadStatusFilter !== 'all' && ld.status !== leadStatusFilter) return false;
      if (q) {
        const hay = `${ld.clientName} ${ld.phone} ${ld.listingTitle} ${ld.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leads, leadSearch, leadStatusFilter]);

  const openCreateListing = (presetUnit?: Unit) => {
    setEditingListing(null);
    setFormError('');
    setLBuildingId(presetUnit?.buildingId || buildings[0]?.id || '');
    setLUnitId(presetUnit?.id || '');
    setLTitle(
      presetUnit
        ? `وحدة ${presetUnit.unitNumber} — ${presetUnit.buildingName}`
        : ''
    );
    setLCategory('apartment');
    setLPurpose('rent');
    setLStatus('available');
    setLPrice('');
    setLAreaSqm('120');
    const bldg = buildings.find((b) => b.id === (presetUnit?.buildingId || buildings[0]?.id));
    const matchedGov = EGYPT_GOVERNORATES.find((g) => bldg?.address?.includes(g)) || 'القاهرة';
    setLGovernorate(matchedGov);
    setLDistrict(bldg?.address || '');
    setLRooms('3');
    setLBathrooms('2');
    setLFeatured(true);
    setLImageUrl('');
    setLDescription('');
    setLContactPhone('');
    setShowListingModal(true);
  };

  const openEditListing = (item: MarketingListing) => {
    setEditingListing(item);
    setFormError('');
    setLBuildingId(item.buildingId);
    setLUnitId(item.unitId);
    setLTitle(item.title);
    setLCategory(item.category);
    setLPurpose(item.purpose);
    setLStatus(item.status);
    setLPrice(String(item.price));
    setLAreaSqm(String(item.areaSqm));
    setLGovernorate(item.governorate || 'القاهرة');
    setLDistrict(item.district || '');
    setLRooms(String(item.rooms));
    setLBathrooms(String(item.bathrooms));
    setLFeatured(Boolean(item.featured));
    setLImageUrl(item.imageUrl || '');
    setLDescription(item.description || '');
    setLContactPhone(item.contactPhone || '');
    setShowListingModal(true);
  };

  const handleListingImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { dataUrl } = await compressImageToBase64(file, 900, 0.72);
      setLImageUrl(dataUrl);
      setFormError('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر ضغط الصورة.');
    }
  };

  const handleSaveListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lTitle.trim()) return;
    setSaving(true);
    setFormError('');
    try {
      await saveMarketingListing(
        ownerId,
        {
          buildingId: lBuildingId,
          unitId: lUnitId,
          title: lTitle.trim(),
          category: lCategory,
          purpose: lPurpose,
          status: lStatus,
          price: Number(lPrice) || 0,
          areaSqm: Number(lAreaSqm) || 0,
          governorate: lGovernorate.trim(),
          district: lDistrict.trim(),
          rooms: Number(lRooms) || 0,
          bathrooms: Number(lBathrooms) || 0,
          featured: lFeatured,
          imageUrl: isSafeImageSrc(lImageUrl) ? lImageUrl : '',
          description: lDescription.trim(),
          contactPhone: lContactPhone.trim(),
          viewsCount: editingListing?.viewsCount ?? 0,
        },
        editingListing?.id
      );
      setShowListingModal(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ العرض التسويقي.');
    } finally {
      setSaving(false);
    }
  };

  const openCreateLead = (forListing?: MarketingListing) => {
    setEditingLead(null);
    setFormError('');
    setCListingId(forListing?.id || listings[0]?.id || '');
    setCName('');
    setCPhone('');
    setCInterestType(forListing?.purpose || 'rent');
    setCBudget(forListing ? String(forListing.price) : '');
    setCStatus('new');
    setCSource('واتساب / مباشر');
    setCFollowUpDate(isoDate);
    setCNotes('');
    setShowLeadModal(true);
  };

  const openEditLead = (lead: MarketingLead) => {
    setEditingLead(lead);
    setFormError('');
    setCListingId(lead.listingId);
    setCName(lead.clientName);
    setCPhone(lead.phone);
    setCInterestType(lead.interestType);
    setCBudget(String(lead.budget));
    setCStatus(lead.status);
    setCSource(lead.source);
    setCFollowUpDate(lead.followUpDate || isoDate);
    setCNotes(lead.notes || '');
    setShowLeadModal(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim()) return;
    setSaving(true);
    setFormError('');
    const linked = listings.find((l) => l.id === cListingId);
    try {
      await saveMarketingLead(
        ownerId,
        {
          listingId: cListingId,
          listingTitle: linked?.title || editingLead?.listingTitle || 'استفسار عام',
          clientName: cName.trim(),
          phone: cPhone.trim(),
          interestType: cInterestType,
          budget: Number(cBudget) || 0,
          status: cStatus,
          source: cSource.trim(),
          followUpDate: cFollowUpDate,
          notes: cNotes.trim(),
        },
        editingLead?.id
      );
      setShowLeadModal(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ بيانات العميل المحتمل.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-slate-100">
            {lang === 'en' ? 'Property Marketing & Leads' : 'التسويق العقاري والعملاء المحتملين'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            اعرض وحداتك الشاغرة أو عقاراتك للبيع والإيجار وتابع استفسارات المهتمين ومعايناتهم في مكان واحد.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openCreateLead()}
            className="h-10 px-4 rounded-xl border border-amber-400/35 bg-[#101F3A] text-amber-200 text-xs sm:text-sm font-semibold hover:bg-[#16294B] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-[#D4AF37]" />
            <span>إضافة عميل مهتم</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateListing()}
            className="h-10 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة عرض عقاري</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">العروض المتاحة</div>
          <div className="text-2xl font-bold text-emerald-400 tabular-nums mt-1">
            {stats.availableCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">من إجمالي {listings.length} عرض</div>
        </div>
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">قيد التفاوض / محجوز</div>
          <div className="text-2xl font-bold text-[#E7C86E] tabular-nums mt-1">
            {stats.negotiatingCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">عروض نشطة قريبة من الإغلاق</div>
        </div>
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">العملاء المهتمون النشطون</div>
          <div className="text-2xl font-bold text-sky-300 tabular-nums mt-1">
            {stats.activeLeads}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            منهم {stats.viewingLeads} في مرحلة المعاينة
          </div>
        </div>
        <div className="aq-card rounded-2xl p-4">
          <div className="text-xs text-slate-400">وحدات شاغرة جاهزة للنشر</div>
          <div className="text-2xl font-bold text-slate-100 tabular-nums mt-1">
            {vacantUnits.length}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">يمكن تسويقها بضغطة واحدة</div>
        </div>
      </div>

      {/* Quick Promote Vacant Units Banner */}
      {vacantUnits.length > 0 && (
        <section className="aq-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs">
            <Megaphone className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-amber-200">
                لديك {vacantUnits.length} وحدة شاغرة حالياً في سجل الوحدات
              </div>
              <div className="text-slate-400 mt-0.5">
                حوّل أي وحدة شاغرة إلى عرض تسويقي منظم بالصور والمواصفات لاستقبال طلبات المعاينة.
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {vacantUnits.slice(0, 3).map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => openCreateListing(u)}
                className="h-8 px-3 rounded-lg border border-amber-400/30 bg-[#0A152B] text-amber-100 text-xs font-semibold hover:bg-[#132446] cursor-pointer"
              >
                + تسويق {u.buildingName} · {u.unitNumber}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-amber-400/15 pb-3">
        <button
          type="button"
          onClick={() => setSubTab('listings')}
          className={`h-10 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            subTab === 'listings'
              ? 'aq-btn-gold'
              : 'bg-[#0D1930] text-slate-300 border border-slate-700 hover:text-white'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>العروض العقارية ({listings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('leads')}
          className={`h-10 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors ${
            subTab === 'leads'
              ? 'aq-btn-gold'
              : 'bg-[#0D1930] text-slate-300 border border-slate-700 hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>العملاء المهتمون ({leads.length})</span>
        </button>
      </div>

      {/* Listings Tab */}
      {subTab === 'listings' && (
        <div className="space-y-4">
          {/* Filter & Sort Controls */}
          <div className="aq-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="ابحث بالعنوان أو المحافظة أو الحي..."
                className="w-full h-10 pr-9 pl-3 rounded-xl aq-input text-xs sm:text-sm"
              />
            </div>

            <select
              value={filterPurpose}
              onChange={(e) => {
                setFilterPurpose(e.target.value as 'all' | MarketingPurpose);
                setPage(1);
              }}
              className="h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
            >
              <option value="all">كل الأغراض (إيجار + بيع)</option>
              <option value="rent">للإيجار</option>
              <option value="sale">للبيع</option>
            </select>

            <select
              value={filterStatus}
              onChange={(e) => {
                setFilterStatus(e.target.value as 'all' | MarketingListingStatus);
                setPage(1);
              }}
              className="h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
            >
              <option value="all">كل الحالات</option>
              <option value="available">متاح</option>
              <option value="under_negotiation">تحت التفاوض</option>
              <option value="reserved">محجوز</option>
              <option value="rented">مؤجر</option>
              <option value="sold">مُباع</option>
            </select>

            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                aria-label="ترتيب العروض"
                className="flex-1 min-w-[10.5rem] h-10 px-2.5 rounded-xl aq-input text-xs"
              >
                <option value="newest">الأحدث تحديثاً</option>
                <option value="price_asc">السعر: الأقل أولاً</option>
                <option value="price_desc">السعر: الأعلى أولاً</option>
                <option value="area_desc">المساحة: الأكبر أولاً</option>
              </select>
            </div>

            {/* Category filter strip */}
            <div className="sm:col-span-2 lg:col-span-5 flex items-center gap-1.5 overflow-x-auto pt-1">
              {(
                [
                  ['all', 'كل التصنيفات'],
                  ...Object.entries(CATEGORY_LABELS),
                ] as Array<['all' | MarketingCategory, string]>
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setFilterCategory(k);
                    setPage(1);
                  }}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    filterCategory === k
                      ? 'bg-[#D4AF37]/20 text-amber-200 border border-[#D4AF37]/45'
                      : 'bg-[#091224] text-slate-400 border border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {pagedListings.length === 0 ? (
            <div className="aq-card rounded-2xl p-10 text-center space-y-3">
              <Megaphone className="w-10 h-10 text-[#D4AF37]/70 mx-auto" />
              <div className="text-base font-bold text-slate-100">لا توجد عروض تسويقية مطابقة</div>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                أضف عروضاً عقارية للوحدات الشاغرة أو العقارات المتاحة للبيع والإيجار لتظهر هنا وفي بطاقة «أحدث العقارات المميزة» بلوحة التحكم.
              </p>
              <button
                type="button"
                onClick={() => openCreateListing()}
                className="h-10 px-5 rounded-xl aq-btn-gold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة أول عرض عقاري</span>
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {pagedListings.map((item) => {
                  const st = LISTING_STATUS_LABELS[item.status] || LISTING_STATUS_LABELS.available;
                  const imgSrc = isSafeImageSrc(item.imageUrl)
                    ? item.imageUrl
                    : FALLBACK_IMAGES[item.category] || maadiBuildingImg;
                  const leadCount = leads.filter((l) => l.listingId === item.id).length;

                  return (
                    <article
                      key={item.id}
                      className="aq-card rounded-2xl overflow-hidden flex flex-col justify-between hover:border-amber-400/45 transition-colors"
                    >
                      <div>
                        <div className="relative h-44 bg-[#081022]">
                          <img
                            src={imgSrc}
                            alt={item.title}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#060D1D] via-transparent to-transparent" />
                          <div className="absolute top-3 right-3 flex items-center gap-2 text-[11px] font-bold">
                            <span className="px-2.5 py-1 rounded-md bg-[#060D1D]/85 text-amber-200 border border-amber-400/30">
                              {item.purpose === 'sale' ? 'للبيع' : 'للإيجار'} · {CATEGORY_LABELS[item.category]}
                            </span>
                            {item.featured && (
                              <span className="px-2 py-1 rounded-md bg-[#D4AF37] text-[#060D1D] inline-flex items-center gap-1">
                                <Star className="w-3 h-3 fill-current" />
                                <span>مميز</span>
                              </span>
                            )}
                          </div>
                          <div className="absolute bottom-3 right-3 left-3 flex items-end justify-between gap-2">
                            <div className="text-lg font-extrabold text-[#F5DC8E] tabular-nums">
                              {formatEGP(item.price)}
                              {item.purpose === 'rent' && (
                                <span className="text-[11px] font-normal text-slate-300"> / شهرياً</span>
                              )}
                            </div>
                            <span className={`text-xs font-bold ${st.textClass}`}>● {st.label}</span>
                          </div>
                        </div>

                        <div className="p-4 space-y-2.5">
                          <h3 className="text-sm sm:text-base font-bold text-slate-100 line-clamp-1">
                            {item.title}
                          </h3>
                          <div className="flex items-center gap-1.5 text-xs text-slate-400">
                            <MapPin className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                            <span className="truncate">
                              {item.governorate || 'مصر'}
                              {item.district ? ` · ${item.district}` : ''}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-xs text-slate-300 pt-2 border-t border-slate-800 tabular-nums">
                            <span>المساحة: {item.areaSqm} م²</span>
                            <span>الغرف: {item.rooms}</span>
                            <span>المهتمون: {leadCount}</span>
                          </div>

                          {item.description && (
                            <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                              {item.description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="p-3.5 pt-0 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openCreateLead(item)}
                          className="flex-1 h-9 px-3 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-200 text-xs font-bold hover:bg-amber-400/25 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>تسجيل عميل مهتم</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditListing(item)}
                          title="تعديل العرض"
                          className="h-9 px-2.5 rounded-xl border border-slate-700 bg-[#0A152B] text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`حذف العرض «${item.title}»؟`)) {
                              void deleteMarketingListing(item.id);
                            }
                          }}
                          title="حذف العرض"
                          className="h-9 px-2.5 rounded-xl border border-rose-500/30 bg-rose-950/30 text-rose-300 hover:bg-rose-950/60 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-300">
                  <span>
                    صفحة {safePage} من {totalPages} (إجمالي {filteredListings.length} عرض)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="h-9 px-3 rounded-xl border border-slate-700 bg-[#0D1930] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                      <span>السابق</span>
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="h-9 px-3 rounded-xl border border-slate-700 bg-[#0D1930] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>التالي</span>
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Leads Pipeline Tab */}
      {subTab === 'leads' && (
        <div className="space-y-4">
          <div className="aq-card rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={leadSearch}
                onChange={(e) => setLeadSearch(e.target.value)}
                placeholder="ابحث باسم العميل أو الهاتف أو العقار المطلوب..."
                className="w-full h-10 pr-9 pl-3 rounded-xl aq-input text-xs sm:text-sm"
              />
            </div>

            <select
              value={leadStatusFilter}
              onChange={(e) => setLeadStatusFilter(e.target.value as 'all' | MarketingLeadStatus)}
              className="h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
            >
              <option value="all">كل حالات المتابعة</option>
              {Object.entries(LEAD_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          {filteredLeads.length === 0 ? (
            <div className="aq-card rounded-2xl p-10 text-center space-y-3">
              <Users className="w-10 h-10 text-[#D4AF37]/70 mx-auto" />
              <div className="text-base font-bold text-slate-100">لا يوجد عملاء مهتمون مسجلون بعد</div>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
                سجّل كل استفسار وارد من الإعلانات أو الاتصالات لتحديد مواعيد المعاينة والتفاوض دون نسيان أي عميل.
              </p>
              <button
                type="button"
                onClick={() => openCreateLead()}
                className="h-10 px-5 rounded-xl aq-btn-gold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>إضافة أول استفسار عميل</span>
              </button>
            </div>
          ) : (
            <div className="aq-card rounded-2xl overflow-hidden">
              <div className="divide-y divide-slate-800/80">
                {filteredLeads.map((ld) => {
                  const st = LEAD_STATUS_LABELS[ld.status] || LEAD_STATUS_LABELS.new;
                  const waHref = ld.phone
                    ? buildWhatsAppDirectUrl(
                        ld.phone,
                        `أهلاً أ/ ${ld.clientName}، بخصوص استفساركم عن (${ld.listingTitle || 'العرض العقاري'}) في عقاراتي، يسعدنا تحديد موعد للمعاينة أو الرد على استفساراتكم.`
                      )
                    : '';
                  return (
                    <div
                      key={ld.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-[#101F3A]/50 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-100">{ld.clientName}</span>
                          <span className={`text-xs font-bold ${st.textClass}`}>· {st.label}</span>
                          <span className="text-[11px] text-slate-400">
                            ({ld.interestType === 'sale' ? 'شراء' : 'إيجار'})
                          </span>
                        </div>
                        <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>العرض: {ld.listingTitle || 'استفسار عام'}</span>
                          {ld.budget > 0 && (
                            <span className="text-[#E7C86E] font-semibold tabular-nums">
                              الميزانية: {formatEGP(ld.budget)}
                            </span>
                          )}
                          {ld.followUpDate && (
                            <span className="text-slate-400">
                              متابعة: {formatCairoDate(ld.followUpDate)}
                            </span>
                          )}
                          {ld.source && <span className="text-slate-400">المصدر: {ld.source}</span>}
                        </div>
                        {ld.notes && <div className="text-xs text-slate-400">{ld.notes}</div>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {ld.phone && (
                          <a
                            href={`tel:${ld.phone}`}
                            className="h-9 px-3 rounded-xl border border-slate-700 bg-[#0A152B] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5"
                          >
                            <Phone className="w-3.5 h-3.5 text-[#D4AF37]" />
                            <span dir="ltr">{ld.phone}</span>
                          </a>
                        )}
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-9 px-3 rounded-xl bg-emerald-600/20 border border-emerald-500/35 text-emerald-300 text-xs font-bold hover:bg-emerald-600/30 inline-flex items-center gap-1.5"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>واتساب</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditLead(ld)}
                          className="h-9 px-2.5 rounded-xl border border-slate-700 bg-[#0A152B] text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`حذف سجل العميل «${ld.clientName}»؟`)) {
                              void deleteMarketingLead(ld.id);
                            }
                          }}
                          className="h-9 px-2.5 rounded-xl border border-rose-500/30 bg-rose-950/30 text-rose-300 hover:bg-rose-950/60 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Listing Modal */}
      {showListingModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-xl aq-card rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-amber-400/20 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-100">
                {editingListing ? 'تعديل العرض العقاري' : 'إضافة عرض تسويقي جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setShowListingModal(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveListing} className="p-5 space-y-3.5 max-h-[82vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  عنوان العرض *
                </label>
                <input
                  type="text"
                  required
                  value={lTitle}
                  onChange={(e) => setLTitle(e.target.value)}
                  placeholder="مثال: شقة سوبر لوكس ٢١٠م في التجمع الخامس"
                  className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">التصنيف</label>
                  <select
                    value={lCategory}
                    onChange={(e) => setLCategory(e.target.value as MarketingCategory)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الغرض</label>
                  <select
                    value={lPurpose}
                    onChange={(e) => setLPurpose(e.target.value as MarketingPurpose)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
                  >
                    <option value="rent">للإيجار</option>
                    <option value="sale">للبيع</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الحالة</label>
                  <select
                    value={lStatus}
                    onChange={(e) => setLStatus(e.target.value as MarketingListingStatus)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
                  >
                    {Object.entries(LISTING_STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">السعر / الإيجار *</label>
                  <input
                    type="number"
                    min="0"
                    required
                    dir="ltr"
                    value={lPrice}
                    onChange={(e) => setLPrice(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">المساحة (م²)</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={lAreaSqm}
                    onChange={(e) => setLAreaSqm(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الغرف</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={lRooms}
                    onChange={(e) => setLRooms(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الحمامات</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={lBathrooms}
                    onChange={(e) => setLBathrooms(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">المحافظة</label>
                  <select
                    value={lGovernorate}
                    onChange={(e) => setLGovernorate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  >
                    {EGYPT_GOVERNORATES.map((gov) => (
                      <option key={gov} value={gov}>
                        {gov}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الحي / العنوان التفصيلي</label>
                  <input
                    type="text"
                    value={lDistrict}
                    onChange={(e) => setLDistrict(e.target.value)}
                    placeholder="مثال: حي السفارات · شارع ..."
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  />
                </div>
              </div>

              {buildings.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    ربط بعمارة مسجلة (اختياري)
                  </label>
                  <select
                    value={lBuildingId}
                    onChange={(e) => setLBuildingId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="">عرض مستقل بدون ربط</option>
                    {buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">وصف العرض والمميزات</label>
                <textarea
                  rows={2}
                  value={lDescription}
                  onChange={(e) => setLDescription(e.target.value)}
                  placeholder="تفاصيل التشطيب، الدور، القرب من المحاور، شروط التعاقد..."
                  className="w-full p-2.5 rounded-xl aq-input text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lFeatured}
                    onChange={(e) => setLFeatured(e.target.checked)}
                    className="w-4 h-4 accent-[#D4AF37]"
                  />
                  <span>تمييز هذا العرض في قسم «أحدث العقارات المميزة»</span>
                </label>

                <label className="h-10 px-3 rounded-xl border border-dashed border-amber-400/35 bg-[#091224] text-xs font-semibold text-amber-200 hover:bg-[#101F3A] flex items-center justify-center gap-2 cursor-pointer">
                  <Camera className="w-4 h-4 text-[#D4AF37]" />
                  <span>{lImageUrl ? 'تم إرفاق صورة (تغيير)' : 'رفع صورة للعرض (اختياري)'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleListingImageUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {formError && (
                <div className="rounded-xl bg-rose-950/60 border border-rose-500/40 p-3 text-xs text-rose-200">
                  {formError}
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-11 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : editingListing ? 'حفظ التعديلات' : 'نشر العرض في الحساب'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowListingModal(false)}
                  className="h-11 px-4 rounded-xl border border-slate-700 text-sm text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Lead Modal */}
      {showLeadModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg aq-card rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-amber-400/20 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-100">
                {editingLead ? 'تحديث بيانات العميل المهتم' : 'إضافة استفسار عميل جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setShowLeadModal(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveLead} className="p-5 space-y-3.5 max-h-[82vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">اسم العميل *</label>
                  <input
                    type="text"
                    required
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">رقم الهاتف / واتساب</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    placeholder="01xxxxxxxxx"
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">العرض المرتبط</label>
                <select
                  value={cListingId}
                  onChange={(e) => setCListingId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                >
                  <option value="">استفسار عام</option>
                  {listings.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الطلب</label>
                  <select
                    value={cInterestType}
                    onChange={(e) => setCInterestType(e.target.value as MarketingPurpose)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="rent">إيجار</option>
                    <option value="sale">شراء</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">مرحلة المتابعة</label>
                  <select
                    value={cStatus}
                    onChange={(e) => setCStatus(e.target.value as MarketingLeadStatus)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  >
                    {Object.entries(LEAD_STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الميزانية</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={cBudget}
                    onChange={(e) => setCBudget(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">موعد المتابعة / المعاينة</label>
                  <input
                    type="date"
                    dir="ltr"
                    value={cFollowUpDate}
                    onChange={(e) => setCFollowUpDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">مصدر العميل</label>
                  <input
                    type="text"
                    value={cSource}
                    onChange={(e) => setCSource(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl aq-input text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">ملاحظات المتابعة</label>
                <textarea
                  rows={2}
                  value={cNotes}
                  onChange={(e) => setCNotes(e.target.value)}
                  className="w-full p-2.5 rounded-xl aq-input text-sm"
                />
              </div>

              {formError && (
                <div className="rounded-xl bg-rose-950/60 border border-rose-500/40 p-3 text-xs text-rose-200">
                  {formError}
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-11 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : 'حفظ بيانات العميل'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowLeadModal(false)}
                  className="h-11 px-4 rounded-xl border border-slate-700 text-sm text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
