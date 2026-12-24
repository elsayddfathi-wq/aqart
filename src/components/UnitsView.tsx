import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Droplets,
  Edit3,
  Plus,
  Search,
  Trash2,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { Building, MeterType, Tenant, Unit, UnitStatus } from '../types';
import { formatCairoDate, getCairoDateParts } from '../utils/cairoTime';
import { deleteUnit, saveUnit } from '../services/firestoreService';

interface UnitsViewProps {
  ownerId: string;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  initialBuildingFilter: string;
  onClearBuildingFilter: () => void;
  onAssignTenantToUnit: (unit: Unit) => void;
  onOpenTenant: (tenantId: string) => void;
}

const PAGE_SIZE = 12;

export const UnitsView: React.FC<UnitsViewProps> = ({
  ownerId,
  buildings,
  units,
  tenants,
  initialBuildingFilter,
  onClearBuildingFilter,
  onAssignTenantToUnit,
  onOpenTenant,
}) => {
  const [search, setSearch] = useState('');
  const [buildingFilter, setBuildingFilter] = useState(initialBuildingFilter || 'all');
  const [statusFilter, setStatusFilter] = useState<'all' | UnitStatus>('all');
  const [meterFilter, setMeterFilter] = useState<'all' | MeterType>('all');
  const [sortBy, setSortBy] = useState<'unit' | 'status' | 'building'>('unit');
  const [page, setPage] = useState(1);

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Unit | null>(null);
  const [buildingId, setBuildingId] = useState('');
  const [unitNumber, setUnitNumber] = useState('');
  const [floor, setFloor] = useState('');
  const [status, setStatus] = useState<UnitStatus>('vacant');
  const [vacantSince, setVacantSince] = useState(getCairoDateParts().isoDate);
  const [elecNum, setElecNum] = useState('');
  const [elecType, setElecType] = useState<MeterType>('prepaid');
  const [waterNum, setWaterNum] = useState('');
  const [waterType, setWaterType] = useState<MeterType>('postpaid');
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (initialBuildingFilter) {
      setBuildingFilter(initialBuildingFilter);
      setPage(1);
    }
  }, [initialBuildingFilter]);

  const activeTenantsByUnit = useMemo(() => {
    const map = new Map<string, Tenant>();
    tenants
      .filter((t) => t.status === 'active')
      .forEach((t) => map.set(t.unitId, t));
    return map;
  }, [tenants]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = units.filter((u) => {
      if (buildingFilter !== 'all' && u.buildingId !== buildingFilter) return false;
      if (statusFilter !== 'all' && u.status !== statusFilter) return false;
      if (
        meterFilter !== 'all' &&
        u.electricityMeterType !== meterFilter &&
        u.waterMeterType !== meterFilter
      ) {
        return false;
      }
      if (!q) return true;
      const activeT = activeTenantsByUnit.get(u.id);
      return (
        u.unitNumber.toLowerCase().includes(q) ||
        u.buildingName.toLowerCase().includes(q) ||
        u.electricityMeterNumber.toLowerCase().includes(q) ||
        u.waterMeterNumber.toLowerCase().includes(q) ||
        (activeT?.fullName || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'status') {
        return a.status.localeCompare(b.status) || a.unitNumber.localeCompare(b.unitNumber, 'ar');
      }
      if (sortBy === 'building') {
        return (
          a.buildingName.localeCompare(b.buildingName, 'ar') ||
          a.unitNumber.localeCompare(b.unitNumber, 'ar')
        );
      }
      return a.unitNumber.localeCompare(b.unitNumber, 'ar');
    });
  }, [units, buildingFilter, statusFilter, meterFilter, search, sortBy, activeTenantsByUnit]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage]
  );

  const openCreate = () => {
    setEditing(null);
    setBuildingId(buildings[0]?.id || '');
    setUnitNumber('');
    setFloor('الأول');
    setStatus('vacant');
    setVacantSince(getCairoDateParts().isoDate);
    setElecNum('');
    setElecType('prepaid');
    setWaterNum('');
    setWaterType('postpaid');
    setShowModal(true);
  };

  const openEdit = (u: Unit) => {
    setEditing(u);
    setBuildingId(u.buildingId);
    setUnitNumber(u.unitNumber);
    setFloor(u.floor);
    setStatus(u.status);
    setVacantSince(u.vacantSince || getCairoDateParts().isoDate);
    setElecNum(u.electricityMeterNumber);
    setElecType(u.electricityMeterType);
    setWaterNum(u.waterMeterNumber);
    setWaterType(u.waterMeterType);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const bldg = buildings.find((b) => b.id === buildingId);
    if (!bldg || !unitNumber.trim()) return;
    setSaving(true);
    try {
      await saveUnit(
        ownerId,
        {
          buildingId: bldg.id,
          buildingName: bldg.name,
          unitNumber,
          floor,
          status,
          vacantSince: status === 'vacant' ? vacantSince : '',
          electricityMeterNumber: elecNum,
          electricityMeterType: elecType,
          waterMeterNumber: waterNum,
          waterMeterType: waterType,
        },
        editing?.id
      );
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            الوحدات والشقق والعدادات
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            متابعة حالة الإشغال، تاريخ الشغور، وأرقام وأنواع عدادات الكهرباء والمياه
          </p>
        </div>

        <button
          type="button"
          disabled={buildings.length === 0}
          onClick={openCreate}
          className="h-11 px-4 rounded-xl aq-btn-gold text-sm disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة وحدة</span>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="aq-card rounded-2xl p-3.5 flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-amber-300/70 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="بحث برقم الوحدة، العمارة، رقم العداد، أو المستأجر..."
            className="w-full h-10 pr-10 pl-3 rounded-xl aq-input text-sm"
          />
        </div>

        <select
          value={buildingFilter}
          onChange={(e) => {
            setBuildingFilter(e.target.value);
            setPage(1);
            if (e.target.value === 'all') onClearBuildingFilter();
          }}
          className="h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
        >
          <option value="all">جميع العمارات</option>
          {buildings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl">
          {(
            [
              ['all', 'الكل'],
              ['occupied', 'مؤجرة'],
              ['vacant', 'شاغرة'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setStatusFilter(key);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                statusFilter === key
                  ? 'bg-[#D4AF37] text-[#071124] font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={meterFilter}
          onChange={(e) => {
            setMeterFilter(e.target.value as 'all' | MeterType);
            setPage(1);
          }}
          className="h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
        >
          <option value="all">كل أنواع العدادات</option>
          <option value="prepaid">عداد كارت (مسبق الدفع)</option>
          <option value="postpaid">عداد فاتورة (آجل)</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'unit' | 'status' | 'building')}
          className="h-10 px-3 rounded-xl aq-input text-xs sm:text-sm"
        >
          <option value="unit">ترتيب: رقم الوحدة</option>
          <option value="status">ترتيب: حالة الإشغال</option>
          <option value="building">ترتيب: العمارة</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="aq-card rounded-2xl p-10 text-center space-y-2">
          <DoorOpen className="w-10 h-10 text-amber-300/40 mx-auto" />
          <p className="text-sm font-medium text-slate-300">
            {buildings.length === 0
              ? 'أضف عمارة أولاً لتتمكن من إضافة الوحدات التابعة لها.'
              : units.length === 0
                ? 'لا توجد وحدات بعد. اضغط «إضافة وحدة» لتسجيل أول وحدة في عمارتك.'
                : 'لا توجد وحدات مطابقة للفلاتر المحددة.'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {paginated.map((u) => {
              const tenant = activeTenantsByUnit.get(u.id);
              const isOccupied = u.status === 'occupied';
              return (
                <div
                  key={u.id}
                  className="aq-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs text-slate-400">{u.buildingName}</div>
                        <h3 className="text-base font-bold text-white mt-0.5">
                          {u.unitNumber} · الدور {u.floor || '—'}
                        </h3>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold ${
                          isOccupied ? 'text-emerald-300' : 'text-[#F3DC93]'
                        }`}
                      >
                        {isOccupied ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <DoorOpen className="w-3.5 h-3.5" />
                        )}
                        <span>{isOccupied ? 'مؤجرة' : 'شاغرة'}</span>
                      </span>
                    </div>

                    {isOccupied && tenant ? (
                      <div className="text-xs text-slate-300 pt-2 border-t border-slate-800">
                        المستأجر الحالي:{' '}
                        <button
                          type="button"
                          onClick={() => onOpenTenant(tenant.id)}
                          className="font-bold text-[#F3DC93] hover:underline cursor-pointer"
                        >
                          {tenant.fullName}
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs text-amber-200 pt-2 border-t border-slate-800">
                        شاغرة منذ: {u.vacantSince ? formatCairoDate(u.vacantSince) : 'غير محدد'}
                      </div>
                    )}

                    {/* Meters */}
                    <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-800 text-xs">
                      <div>
                        <div className="flex items-center gap-1 text-slate-400">
                          <Zap className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>عداد الكهرباء</span>
                        </div>
                        <div className="font-mono font-semibold text-white mt-1 tabular-nums">
                          {u.electricityMeterNumber || 'غير مسجل'}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {u.electricityMeterType === 'prepaid' ? 'كارت (مسبق الدفع)' : 'فاتورة شهرية'}
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center gap-1 text-slate-400">
                          <Droplets className="w-3.5 h-3.5 text-sky-400" />
                          <span>عداد المياه</span>
                        </div>
                        <div className="font-mono font-semibold text-white mt-1 tabular-nums">
                          {u.waterMeterNumber || 'غير مسجل'}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {u.waterMeterType === 'prepaid' ? 'كارت (مسبق الدفع)' : 'فاتورة شهرية'}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800">
                    {!isOccupied ? (
                      <button
                        type="button"
                        onClick={() => onAssignTenantToUnit(u)}
                        className="h-9 px-3 rounded-lg aq-btn-gold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>تسكين مستأجر</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-400">مرتبطة بعقد نشط</span>
                    )}

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
                        className="h-9 px-3 rounded-lg border border-amber-400/30 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      {!isOccupied && !tenant && (
                        <button
                          type="button"
                          onClick={() => deleteUnit(u.id)}
                          title="حذف الوحدة"
                          className="h-9 w-9 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-300">
              <span>
                صفحة {safePage} من {totalPages} ({filtered.length} وحدة)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 px-2.5 rounded-lg border border-amber-400/25 bg-[#081224] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-8 px-2.5 rounded-lg border border-amber-400/25 bg-[#081224] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Add/Edit Unit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <h3 className="text-base font-bold text-[#F3DC93]">
                {editing ? `تعديل ${editing.unitNumber}` : 'إضافة وحدة جديدة'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  العمارة *
                </label>
                <select
                  required
                  value={buildingId}
                  onChange={(e) => setBuildingId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                >
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    رقم / اسم الوحدة *
                  </label>
                  <input
                    type="text"
                    required
                    value={unitNumber}
                    onChange={(e) => setUnitNumber(e.target.value)}
                    placeholder="شقة 101 / محل 2"
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الدور
                  </label>
                  <input
                    type="text"
                    value={floor}
                    onChange={(e) => setFloor(e.target.value)}
                    placeholder="الأول / الأرضي"
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الحالة
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as UnitStatus)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="vacant">شاغرة</option>
                    <option value="occupied">مؤجرة</option>
                  </select>
                </div>
                {status === 'vacant' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      شاغرة منذ
                    </label>
                    <input
                      type="date"
                      dir="ltr"
                      value={vacantSince}
                      onChange={(e) => setVacantSince(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    رقم عداد الكهرباء
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={elecNum}
                    onChange={(e) => setElecNum(e.target.value)}
                    placeholder="ELC-..."
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    نوع عداد الكهرباء
                  </label>
                  <select
                    value={elecType}
                    onChange={(e) => setElecType(e.target.value as MeterType)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="prepaid">كارت (مسبق الدفع)</option>
                    <option value="postpaid">فاتورة (آجل)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    رقم عداد المياه
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={waterNum}
                    onChange={(e) => setWaterNum(e.target.value)}
                    placeholder="WAT-..."
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    نوع عداد المياه
                  </label>
                  <select
                    value={waterType}
                    onChange={(e) => setWaterType(e.target.value as MeterType)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="prepaid">كارت (مسبق الدفع)</option>
                    <option value="postpaid">فاتورة (آجل)</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : editing ? 'حفظ التعديلات' : 'إضافة الوحدة'}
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
