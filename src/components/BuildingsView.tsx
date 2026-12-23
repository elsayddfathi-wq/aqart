import React, { useMemo, useState } from 'react';
import {
  Building2,
  Droplets,
  Edit3,
  MapPin,
  Megaphone,
  MessageCircle,
  Plus,
  Receipt,
  Search,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  Building,
  BuildingExpense,
  BuildingStaffMember,
  OwnerSettings,
  Tenant,
  Unit,
} from '../types';
import { formatEGP, getCairoDateParts } from '../utils/cairoTime';
import { makeSafeId, normalizeEgyptWhatsApp } from '../utils/validation';
import { deleteBuilding, saveBuilding } from '../services/firestoreService';
import maadiBuildingImg from '../assets/images/aqarati_cairo_architecture_1796148920154.jpg';
import nasrCityTowerImg from '../assets/images/building_nasr_city_tower_1796148919392.jpg';
import zamalekClassicImg from '../assets/images/building_zamalek_classic_1796148920734.jpg';

const BUILDING_IMAGE_PRESETS = [
  { label: 'واجهة المعادي الحديثة', url: maadiBuildingImg },
  { label: 'برج مدينة نصر', url: nasrCityTowerImg },
  { label: 'عمارة الزمالك الكلاسيكية', url: zamalekClassicImg },
];

const BROADCAST_PRESETS = [
  'السادة سكان العمارة، نحيطكم علماً بقطع المياه غداً من الساعة ١٠ صباحاً حتى ٢ ظهراً لأعمال صيانة الخزان.',
  'السادة السكان، سيتم إجراء الصيانة الدورية للمصعد اليوم من الساعة ٣ إلى ٥ عصراً. نشكر تفهمكم.',
  'السادة السكان، يرجى عدم ترك أي متعلقات في المدخل أو السلم للحفاظ على نظافة العقار وسلامة الجميع.',
];

interface BuildingsViewProps {
  ownerId: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  onFilterUnitsByBuilding: (buildingId: string) => void;
}

export const BuildingsView: React.FC<BuildingsViewProps> = ({
  ownerId,
  settings,
  buildings,
  units,
  tenants,
  onFilterUnitsByBuilding,
}) => {
  const { monthKey, isoDate } = getCairoDateParts();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Building | null>(null);
  const [showModal, setShowModal] = useState(false);

  // Broadcast modal state
  const [broadcastBuilding, setBroadcastBuilding] = useState<Building | null>(null);
  const [broadcastText, setBroadcastText] = useState(BROADCAST_PRESETS[0]);

  // Form state
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [imageUrl, setImageUrl] = useState(BUILDING_IMAGE_PRESETS[0].url);
  const [electricityBillAmount, setElectricityBillAmount] = useState('0');
  const [electricityBillMonth, setElectricityBillMonth] = useState(monthKey);
  const [waterBillAmount, setWaterBillAmount] = useState('0');
  const [waterBillMonth, setWaterBillMonth] = useState(monthKey);
  const [staff, setStaff] = useState<BuildingStaffMember[]>([]);
  const [expenses, setExpenses] = useState<BuildingExpense[]>([]);

  // Inline add staff / expense
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('بواب العقار');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffSalary, setNewStaffSalary] = useState('');

  const [newExpTitle, setNewExpTitle] = useState('');
  const [newExpCat, setNewExpCat] = useState('صيانة');
  const [newExpAmount, setNewExpAmount] = useState('');
  const [newExpDate, setNewExpDate] = useState(isoDate);

  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return buildings;
    return buildings.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.address.toLowerCase().includes(q) ||
        b.notes.toLowerCase().includes(q)
    );
  }, [buildings, search]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setAddress('');
    setNotes('');
    setImageUrl(BUILDING_IMAGE_PRESETS[0].url);
    setElectricityBillAmount('0');
    setElectricityBillMonth(monthKey);
    setWaterBillAmount('0');
    setWaterBillMonth(monthKey);
    setStaff([]);
    setExpenses([]);
    setShowModal(true);
  };

  const openEdit = (b: Building) => {
    setEditing(b);
    setName(b.name);
    setAddress(b.address);
    setNotes(b.notes);
    setImageUrl(b.imageUrl || BUILDING_IMAGE_PRESETS[0].url);
    setElectricityBillAmount(String(b.electricityBillAmount || 0));
    setElectricityBillMonth(b.electricityBillMonth || monthKey);
    setWaterBillAmount(String(b.waterBillAmount || 0));
    setWaterBillMonth(b.waterBillMonth || monthKey);
    setStaff(b.staff || []);
    setExpenses(b.expenses || []);
    setShowModal(true);
  };

  const addStaffRow = () => {
    if (!newStaffName.trim()) return;
    setStaff((prev) => [
      ...prev,
      {
        id: makeSafeId('stf'),
        name: newStaffName.trim(),
        role: newStaffRole.trim() || 'عامل',
        phone: newStaffPhone.trim(),
        monthlySalary: Number(newStaffSalary) || 0,
      },
    ]);
    setNewStaffName('');
    setNewStaffPhone('');
    setNewStaffSalary('');
  };

  const addExpenseRow = () => {
    if (!newExpTitle.trim()) return;
    setExpenses((prev) => [
      ...prev,
      {
        id: makeSafeId('exp'),
        title: newExpTitle.trim(),
        category: newExpCat,
        amount: Number(newExpAmount) || 0,
        date: newExpDate || isoDate,
        notes: '',
      },
    ]);
    setNewExpTitle('');
    setNewExpAmount('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await saveBuilding(
        ownerId,
        {
          name,
          address,
          notes,
          imageUrl,
          electricityBillAmount: Number(electricityBillAmount) || 0,
          electricityBillMonth,
          waterBillAmount: Number(waterBillAmount) || 0,
          waterBillMonth,
          staff,
          expenses,
        },
        editing?.id
      );
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (b: Building) => {
    const buildingUnits = units.filter((u) => u.buildingId === b.id);
    if (buildingUnits.length > 0) return;
    await deleteBuilding(b.id);
  };

  return (
    <div className="space-y-5">
      {/* Header & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            العمارات والعقارات
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            إدارة فواتير كهرباء ومياه العمارة، طاقم الحراسة والصيانة، والرسائل الجماعية للسكان
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="h-11 px-4 rounded-xl aq-btn-gold text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة عمارة</span>
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-amber-300/70 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث باسم العمارة أو العنوان أو الملاحظات..."
          className="w-full h-11 pr-10 pl-4 rounded-xl aq-input text-sm"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="aq-card rounded-2xl p-10 text-center space-y-3">
          <Building2 className="w-10 h-10 text-amber-300/40 mx-auto" />
          <div className="text-sm font-semibold text-slate-300">لا توجد عمارات مطابقة</div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-xl aq-btn-gold px-4 py-2 text-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة أول عمارة</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filtered.map((b) => {
            const bUnits = units.filter((u) => u.buildingId === b.id);
            const occupied = bUnits.filter((u) => u.status === 'occupied').length;
            const bActiveTenants = tenants.filter(
              (tn) => tn.buildingId === b.id && tn.status === 'active'
            );
            const totalStaffSal = (b.staff || []).reduce((s, m) => s + Number(m.monthlySalary || 0), 0);
            const totalExpenses = (b.expenses || []).reduce((s, ex) => s + Number(ex.amount || 0), 0);

            return (
              <article key={b.id} className="aq-card rounded-2xl overflow-hidden flex flex-col">
                <div className="h-44 bg-[#081224] relative overflow-hidden">
                  {b.imageUrl ? (
                    <img
                      src={b.imageUrl}
                      alt={b.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#081224] text-amber-300/40">
                      <Building2 className="w-12 h-12" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#060D1D] via-[#060D1D]/45 to-transparent" />
                  <div className="absolute bottom-3 right-4 left-4 flex items-end justify-between gap-2 text-white">
                    <div>
                      <h2 className="text-lg font-bold font-display text-white">{b.name}</h2>
                      <div className="text-xs text-slate-200 flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3.5 h-3.5 shrink-0 text-[#D4AF37]" />
                        <span>{b.address || 'بدون عنوان مسجل'}</span>
                      </div>
                    </div>
                    <span className="text-xs font-bold tabular-nums bg-[#081224]/85 border border-amber-400/35 text-[#F3DC93] px-2.5 py-1 rounded-lg">
                      {occupied} / {bUnits.length} وحدة مؤجرة
                    </span>
                  </div>
                </div>

                <div className="p-5 space-y-4 flex-1">
                  {b.notes && <p className="text-xs text-slate-300 leading-relaxed">{b.notes}</p>}

                  {/* Building Utility Bills */}
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="p-3 rounded-xl bg-[#081224] border border-slate-800">
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <Zap className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span>كهرباء العمارة</span>
                      </div>
                      <div className="text-sm font-bold text-white tabular-nums mt-1">
                        {formatEGP(b.electricityBillAmount || 0)}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {b.electricityBillMonth || '—'}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-[#081224] border border-slate-800">
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <Droplets className="w-3.5 h-3.5 text-sky-400" />
                        <span>مياه العمارة</span>
                      </div>
                      <div className="text-sm font-bold text-white tabular-nums mt-1">
                        {formatEGP(b.waterBillAmount || 0)}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {b.waterBillMonth || '—'}
                      </div>
                    </div>
                  </div>

                  {/* Staff & Expenses Summary */}
                  <div className="grid grid-cols-2 gap-3 text-xs border-t border-slate-800 pt-3">
                    <div className="flex items-center justify-between text-slate-200">
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <Users className="w-3.5 h-3.5" />
                        <span>العاملون ({(b.staff || []).length})</span>
                      </span>
                      <span className="font-bold tabular-nums text-[#F3DC93]">
                        {formatEGP(totalStaffSal)}/ش
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-200">
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <Receipt className="w-3.5 h-3.5" />
                        <span>مصروفات ({(b.expenses || []).length})</span>
                      </span>
                      <span className="font-bold tabular-nums text-[#F3DC93]">
                        {formatEGP(totalExpenses)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="px-5 py-3.5 bg-[#081224] border-t border-amber-400/15 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onFilterUnitsByBuilding(b.id)}
                    className="text-xs font-semibold text-[#F3DC93] hover:underline cursor-pointer"
                  >
                    عرض وحدات العمارة ({bUnits.length})
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={bActiveTenants.length === 0}
                      onClick={() => {
                        void settings;
                        setBroadcastBuilding(b);
                      }}
                      className="h-9 px-3 rounded-lg aq-btn-gold text-xs disabled:opacity-45 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Megaphone className="w-3.5 h-3.5" />
                      <span>رسالة جماعية ({bActiveTenants.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(b)}
                      className="h-9 px-3 rounded-lg border border-amber-400/30 bg-[#0F1E3A] text-xs font-semibold text-amber-100 hover:bg-[#162C54] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>تعديل وإدارة</span>
                    </button>
                    {bUnits.length === 0 && (
                      <button
                        type="button"
                        onClick={() => handleDelete(b)}
                        title="حذف العمارة (متاح فقط عند عدم وجود وحدات)"
                        className="h-9 w-9 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Broadcast Modal */}
      {broadcastBuilding && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <div>
                <h3 className="text-base font-bold text-[#F3DC93]">
                  مراسلة سكان {broadcastBuilding.name}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  إرسال فردي بضغطة واحدة لكل ساكن عبر واتساب (يعمل الآن)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBroadcastBuilding(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100 font-semibold">
                الإرسال الآلي عبر WhatsApp Business API أو SMS غير مفعّل (يحتاج حساب إرسال). استخدم الأزرار أدناه لإرسال الرسالة لكل ساكن على واتساب بضغطة واحدة:
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-300">قوالب سريعة:</span>
                <div className="flex flex-wrap gap-1.5">
                  {['انقطاع مياه', 'صيانة أسانسير', 'نظافة العقار'].map((label, idx) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setBroadcastText(BROADCAST_PRESETS[idx])}
                      className="px-3 py-1.5 rounded-lg border border-amber-400/25 bg-[#081224] hover:bg-[#132547] text-xs font-semibold text-amber-100 cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  نص الرسالة
                </label>
                <textarea
                  rows={3}
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  className="w-full p-3 rounded-xl aq-input text-sm"
                />
              </div>

              <div className="space-y-2 max-h-48 overflow-y-auto divide-y divide-slate-800 border border-slate-800 rounded-xl bg-[#081224]">
                {tenants
                  .filter((tn) => tn.buildingId === broadcastBuilding.id && tn.status === 'active')
                  .map((tn) => {
                    const waPhone = normalizeEgyptWhatsApp(tn.phone);
                    const fullMsg = `أهلاً أ/ ${tn.fullName} (${broadcastBuilding.name}): ${broadcastText}`;
                    const href = waPhone
                      ? `https://wa.me/${waPhone}?text=${encodeURIComponent(fullMsg)}`
                      : '';
                    return (
                      <div key={tn.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="font-bold text-white">{tn.fullName}</div>
                          <div className="text-slate-400">{tn.unitLabel}</div>
                        </div>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="h-8 px-3 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-500 inline-flex items-center gap-1"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>ابعت على واتساب</span>
                          </a>
                        ) : (
                          <span className="text-slate-500">بدون رقم هاتف</span>
                        )}
                      </div>
                    );
                  })}
              </div>

              <button
                type="button"
                onClick={() => setBroadcastBuilding(null)}
                className="w-full h-11 rounded-xl border border-slate-700 text-sm font-semibold text-slate-200 hover:bg-[#132547] cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Building Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl max-h-[90vh] bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <h3 className="text-base font-bold text-[#F3DC93]">
                {editing ? `تعديل ${editing.name}` : 'إضافة عمارة جديدة'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-5 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    اسم العمارة *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثال: عمارة النيل — المعادي"
                    className="w-full h-11 px-3.5 rounded-xl aq-input text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    العنوان بالتفصيل
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="مثال: 14 شارع 9، المعادي، القاهرة"
                    className="w-full h-11 px-3.5 rounded-xl aq-input text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  صورة الواجهة
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {BUILDING_IMAGE_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setImageUrl(preset.url)}
                      className={`p-2 rounded-xl border text-xs font-medium text-center transition-colors cursor-pointer ${
                        imageUrl === preset.url
                          ? 'border-amber-400 bg-amber-400/15 text-[#F3DC93]'
                          : 'border-slate-700 bg-[#081224] hover:border-amber-400/40 text-slate-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  ملاحظات العمارة
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مواعيد الصيانة، كود البوابة، ملاحظات اتحاد الملاك..."
                  className="w-full p-3 rounded-xl aq-input text-sm"
                />
              </div>

              {/* Building Utilities */}
              <div className="pt-2 border-t border-slate-800 space-y-3">
                <h4 className="text-xs font-bold text-[#F3DC93]">
                  فواتير كهرباء ومياه العمارة (الخدمات المشتركة)
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">فاتورة الكهرباء</label>
                    <input
                      type="number"
                      min="0"
                      dir="ltr"
                      value={electricityBillAmount}
                      onChange={(e) => setElectricityBillAmount(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">شهر الكهرباء</label>
                    <input
                      type="month"
                      dir="ltr"
                      value={electricityBillMonth}
                      onChange={(e) => setElectricityBillMonth(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl aq-input text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">فاتورة المياه</label>
                    <input
                      type="number"
                      min="0"
                      dir="ltr"
                      value={waterBillAmount}
                      onChange={(e) => setWaterBillAmount(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl aq-input text-sm font-mono text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">شهر المياه</label>
                    <input
                      type="month"
                      dir="ltr"
                      value={waterBillMonth}
                      onChange={(e) => setWaterBillMonth(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl aq-input text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Staff Section */}
              <div className="pt-2 border-t border-slate-800 space-y-3">
                <h4 className="text-xs font-bold text-[#F3DC93]">طاقم العمارة (البواب / الأمن / الصيانة)</h4>
                {staff.length > 0 && (
                  <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-[#081224]">
                    {staff.map((st) => (
                      <div key={st.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-semibold text-white">{st.name}</span>
                          <span className="text-slate-400"> · {st.role} · {st.phone || 'بدون هاتف'}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-bold tabular-nums text-[#F3DC93]">
                            {formatEGP(st.monthlySalary)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setStaff((prev) => prev.filter((x) => x.id !== st.id))}
                            className="text-rose-300 hover:underline cursor-pointer"
                          >
                            حذف
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <input
                    type="text"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    placeholder="الاسم"
                    className="h-9 px-2.5 rounded-lg aq-input text-xs"
                  />
                  <input
                    type="text"
                    value={newStaffRole}
                    onChange={(e) => setNewStaffRole(e.target.value)}
                    placeholder="الدور (بواب/أمن)"
                    className="h-9 px-2.5 rounded-lg aq-input text-xs"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={newStaffPhone}
                    onChange={(e) => setNewStaffPhone(e.target.value)}
                    placeholder="010..."
                    className="h-9 px-2.5 rounded-lg aq-input text-xs font-mono text-left"
                  />
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={newStaffSalary}
                    onChange={(e) => setNewStaffSalary(e.target.value)}
                    placeholder="الراتب"
                    className="h-9 px-2.5 rounded-lg aq-input text-xs font-mono text-left"
                  />
                  <button
                    type="button"
                    onClick={addStaffRow}
                    className="h-9 rounded-lg border border-amber-400/35 bg-[#12264A] text-[#F3DC93] text-xs font-semibold hover:bg-[#193361] cursor-pointer"
                  >
                    + إضافة فرد
                  </button>
                </div>
              </div>

              {/* Expenses Section */}
              <div className="pt-2 border-t border-slate-800 space-y-3">
                <h4 className="text-xs font-bold text-[#F3DC93]">مصروفات العمارة</h4>
                {expenses.length > 0 && (
                  <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-[#081224] max-h-40 overflow-y-auto">
                    {expenses.map((ex) => (
                      <div key={ex.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-semibold text-white">{ex.title}</span>
                          <span className="text-slate-400"> · {ex.category} · {ex.date}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-bold tabular-nums text-[#F3DC93]">
                            {formatEGP(ex.amount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpenses((prev) => prev.filter((x) => x.id !== ex.id))}
                            className="text-rose-300 hover:underline cursor-pointer"
                          >
                            حذف
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <input
                    type="text"
                    value={newExpTitle}
                    onChange={(e) => setNewExpTitle(e.target.value)}
                    placeholder="بند المصروف"
                    className="h-9 px-2.5 rounded-lg aq-input text-xs col-span-2 sm:col-span-1"
                  />
                  <select
                    value={newExpCat}
                    onChange={(e) => setNewExpCat(e.target.value)}
                    className="h-9 px-2 rounded-lg aq-input text-xs"
                  >
                    <option value="صيانة">صيانة</option>
                    <option value="كهرباء">كهرباء</option>
                    <option value="سباكة ونظافة">سباكة ونظافة</option>
                    <option value="مصعد">مصعد</option>
                    <option value="أخرى">أخرى</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={newExpAmount}
                    onChange={(e) => setNewExpAmount(e.target.value)}
                    placeholder="المبلغ"
                    className="h-9 px-2.5 rounded-lg aq-input text-xs font-mono text-left"
                  />
                  <input
                    type="date"
                    dir="ltr"
                    value={newExpDate}
                    onChange={(e) => setNewExpDate(e.target.value)}
                    className="h-9 px-2 rounded-lg aq-input text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={addExpenseRow}
                    className="h-9 rounded-lg border border-amber-400/35 bg-[#12264A] text-[#F3DC93] text-xs font-semibold hover:bg-[#193361] cursor-pointer"
                  >
                    + إضافة مصروف
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-3 border-t border-slate-800">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة العمارة'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="h-12 px-5 rounded-xl border border-slate-700 text-sm font-semibold text-slate-200 hover:bg-[#132547] cursor-pointer"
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
