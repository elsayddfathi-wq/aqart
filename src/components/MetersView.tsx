import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Droplets,
  Gauge,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Building, MeterKind, MeterReading, Unit } from '../types';
import { formatCairoMonthYear, getCairoDateParts, getCairoPreviousMonthKey } from '../utils/cairoTime';
import { compressImageToBase64 } from '../utils/validation';
import { aiReadMeterPhoto } from '../services/aiBackend';
import { deleteMeterReading, saveMeterReading } from '../services/firestoreService';

interface MetersViewProps {
  ownerId: string;
  buildings: Building[];
  units: Unit[];
  meterReadings: MeterReading[];
}

export const MetersView: React.FC<MetersViewProps> = ({
  ownerId,
  buildings,
  units,
  meterReadings,
}) => {
  const { monthKey } = getCairoDateParts();
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('all');
  const [meterFilter, setMeterFilter] = useState<'all' | MeterKind>('all');
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);

  // Form state
  const [unitId, setUnitId] = useState('');
  const [meterType, setMeterType] = useState<MeterKind>('electricity');
  const [targetMonth, setTargetMonth] = useState(monthKey);
  const [previousReading, setPreviousReading] = useState<number>(0);
  const [currentReading, setCurrentReading] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [aiStatus, setAiStatus] = useState('');
  const [aiConfidence, setAiConfidence] = useState<number | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const sortedReadings = useMemo(
    () =>
      [...meterReadings].sort((a, b) => {
        if (b.monthKey !== a.monthKey) return b.monthKey.localeCompare(a.monthKey);
        return a.unitLabel.localeCompare(b.unitLabel, 'ar');
      }),
    [meterReadings]
  );

  const anomalies = useMemo(
    () => sortedReadings.filter((r) => r.anomalyFlag),
    [sortedReadings]
  );

  const filteredReadings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedReadings.filter((r) => {
      if (selectedBuildingId !== 'all' && r.buildingId !== selectedBuildingId) return false;
      if (meterFilter !== 'all' && r.meterType !== meterFilter) return false;
      if (q && !r.unitLabel.toLowerCase().includes(q) && !r.notes.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [sortedReadings, selectedBuildingId, meterFilter, search]);

  // Consumption comparison chart across last 6 Cairo months
  const chartMonths = useMemo(() => {
    const list: string[] = [];
    for (let i = 5; i >= 0; i--) {
      list.push(getCairoPreviousMonthKey(i));
    }
    return list;
  }, []);

  const monthlyTotals = useMemo(() => {
    return chartMonths.map((m) => {
      const monthItems = filteredReadings.filter((r) => r.monthKey === m);
      const elec = monthItems
        .filter((r) => r.meterType === 'electricity')
        .reduce((s, r) => s + r.consumption, 0);
      const water = monthItems
        .filter((r) => r.meterType === 'water')
        .reduce((s, r) => s + r.consumption, 0);
      return { monthKey: m, elec, water };
    });
  }, [chartMonths, filteredReadings]);

  const maxChartVal = useMemo(() => {
    const max = Math.max(
      10,
      ...monthlyTotals.map((t) => Math.max(t.elec, t.water * 5))
    );
    return max;
  }, [monthlyTotals]);

  const findPreviousUnitReading = (uId: string, kind: MeterKind, mKey: string) => {
    const prevReadings = meterReadings
      .filter((r) => r.unitId === uId && r.meterType === kind && r.monthKey < mKey)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    return prevReadings[0] || null;
  };

  const openModal = (presetUnit?: Unit, presetType: MeterKind = 'electricity') => {
    const chosenUnit = presetUnit || units[0];
    const uId = chosenUnit?.id || '';
    const lastRec = uId ? findPreviousUnitReading(uId, presetType, monthKey) : null;
    setUnitId(uId);
    setMeterType(presetType);
    setTargetMonth(monthKey);
    setPreviousReading(lastRec ? lastRec.currentReading : 0);
    setCurrentReading(lastRec ? lastRec.currentReading : 0);
    setPhotoUrl('');
    setNotes('');
    setAiStatus('');
    setAiConfidence(null);
    setErrorMsg('');
    setShowAddModal(true);
  };

  const handleUnitOrTypeChange = (nextUnitId: string, nextType: MeterKind, nextMonth: string) => {
    setUnitId(nextUnitId);
    setMeterType(nextType);
    setTargetMonth(nextMonth);
    const lastRec = nextUnitId ? findPreviousUnitReading(nextUnitId, nextType, nextMonth) : null;
    if (lastRec) {
      setPreviousReading(lastRec.currentReading);
      setCurrentReading(lastRec.currentReading);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAnalyzing(true);
    setErrorMsg('');
    setAiStatus('');
    setAiConfidence(null);
    try {
      const { dataUrl } = await compressImageToBase64(file, 960, 0.78);
      setPhotoUrl(dataUrl);
      const res = await aiReadMeterPhoto(
        dataUrl,
        meterType === 'water' ? 'water' : 'electric'
      );
      if (typeof res.reading === 'number' && res.reading >= 0) {
        setCurrentReading(res.reading);
      }
      const confScore = res.confidence === 'high' ? 0.92 : res.confidence === 'medium' ? 0.65 : 0.35;
      setAiConfidence(confScore);
      setAiStatus(
        res.notesArabic ||
          (res.reading !== null
            ? `تمت قراءة الرقم ${res.reading} من الصورة — تأكد منه قبل الحفظ.`
            : 'تعذر تمييز الرقم بوضوح من الصورة. أدخله يدوياً.')
      );
    } catch (err) {
      setAiStatus(
        err instanceof Error
          ? `تم حفظ الصورة كمرفق. (${err.message})`
          : 'تم حفظ الصورة كمرفق. أدخل القراءة يدوياً.'
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = units.find((item) => item.id === unitId);
    if (!u) {
      setErrorMsg('يرجى اختيار الوحدة أولاً.');
      return;
    }
    if (currentReading < previousReading) {
      setErrorMsg('القراءة الحالية يجب أن تكون أكبر من أو تساوي القراءة السابقة.');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const prevRec = findPreviousUnitReading(u.id, meterType, targetMonth);
      await saveMeterReading({
        ownerId,
        buildingId: u.buildingId,
        unitId: u.id,
        unitLabel: `${u.buildingName} · ${u.unitNumber}`,
        meterType,
        monthKey: targetMonth,
        previousReading,
        currentReading,
        photoUrl,
        confirmedByOwner: true,
        notes,
        previousMonthConsumption: prevRec ? prevRec.consumption : null,
      });
      setShowAddModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ القراءة.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            عدادات الكهرباء والمياه
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            تسجيل القراءات الشهرية بالصورة، مقارنة الاستهلاك، وكشف التسريبات والارتفاع المفاجئ
          </p>
        </div>

        <button
          type="button"
          disabled={units.length === 0}
          onClick={() => openModal()}
          className="h-10 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>تسجيل قراءة عداد</span>
        </button>
      </div>

      {/* Leak / Spike Anomaly Alert */}
      {anomalies.length > 0 && (
        <section className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-bold text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
            <span>تنبيه ارتفاع غير طبيعي في الاستهلاك (احتمال تسريب أو خلل — {anomalies.length})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {anomalies.slice(0, 4).map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-rose-400/30 bg-[#0B172F] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white truncate">{a.unitLabel}</div>
                  <div className="text-slate-400 mt-0.5">
                    {a.meterType === 'water' ? 'عداد مياه' : 'عداد كهرباء'} · {formatCairoMonthYear(a.monthKey)}
                  </div>
                </div>
                <div className="text-left shrink-0">
                  <div className="font-bold text-rose-300 tabular-nums">
                    +{a.anomalyPercent}% عن السابق
                  </div>
                  <div className="text-slate-400 tabular-nums">
                    الاستهلاك: {a.consumption} {a.meterType === 'water' ? 'م³' : 'ك.و'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="aq-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم الوحدة أو الملاحظات..."
              className="aq-input w-full sm:w-56 h-10 pr-9 pl-3 rounded-xl text-xs sm:text-sm"
            />
          </div>

          <select
            value={selectedBuildingId}
            onChange={(e) => setSelectedBuildingId(e.target.value)}
            className="aq-input h-10 px-3 rounded-xl text-xs sm:text-sm"
          >
            <option value="all">جميع العمارات</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl w-fit">
          {(
            [
              ['all', 'الكل'],
              ['electricity', 'كهرباء'],
              ['water', 'مياه'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMeterFilter(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                meterFilter === k
                  ? 'bg-[#D4AF37] text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 6-Month Consumption Comparison Chart */}
      <section className="aq-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">مقارنة الاستهلاك الشهري (آخر 6 أشهر)</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              إجمالي استهلاك الكهرباء (ك.و.س) والمياه (م³) للوحدات المفلترة
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold">
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-400 inline-block" />
              كهرباء (ك.و)
            </span>
            <span className="inline-flex items-center gap-1.5 text-sky-300">
              <span className="w-2.5 h-2.5 rounded-xs bg-sky-400 inline-block" />
              مياه (م³)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-6 gap-2 sm:gap-4 items-end h-44 pt-4 border-t border-slate-800/80">
          {monthlyTotals.map((row) => {
            const elecPct = Math.min(100, Math.round((row.elec / maxChartVal) * 100));
            const waterPct = Math.min(100, Math.round(((row.water * 5) / maxChartVal) * 100));
            return (
              <div key={row.monthKey} className="flex flex-col items-center h-full justify-end gap-2">
                <div className="flex items-end justify-center gap-1.5 w-full flex-1">
                  <div className="flex flex-col items-center justify-end h-full w-4 sm:w-6">
                    <div
                      title={`كهرباء: ${row.elec}`}
                      style={{ height: `${Math.max(row.elec > 0 ? 10 : 2, elecPct)}%` }}
                      className="w-full rounded-t-md bg-gradient-to-t from-amber-600 to-amber-300 transition-all"
                    />
                  </div>
                  <div className="flex flex-col items-center justify-end h-full w-4 sm:w-6">
                    <div
                      title={`مياه: ${row.water}`}
                      style={{ height: `${Math.max(row.water > 0 ? 10 : 2, waterPct)}%` }}
                      className="w-full rounded-t-md bg-gradient-to-t from-sky-600 to-sky-300 transition-all"
                    />
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-[11px] font-bold text-slate-200 tabular-nums">
                    {row.elec}/{row.water}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">{row.monthKey.slice(5)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Meter Readings Table / Cards */}
      <section className="aq-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[rgba(212,175,55,0.2)] flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3DC93]">
            <Gauge className="w-4 h-4 text-[#D4AF37]" />
            <span>سجل قراءات العدادات ({filteredReadings.length})</span>
          </div>
        </div>

        {filteredReadings.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            لا توجد قراءات مسجلة بعد. اضغط «تسجيل قراءة عداد» لرفع صورة العداد وتسجيل القراءة.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {filteredReadings.map((r) => (
              <div
                key={r.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#11203D]/50 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      r.meterType === 'water'
                        ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                        : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                    }`}
                  >
                    {r.meterType === 'water' ? (
                      <Droplets className="w-4 h-4" />
                    ) : (
                      <Zap className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{r.unitLabel}</div>
                    <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {formatCairoMonthYear(r.monthKey)} · السابقة: {r.previousReading} ← الحالية:{' '}
                      <strong className="text-slate-100">{r.currentReading}</strong>
                    </div>
                    {r.notes && <div className="text-xs text-slate-300 mt-1">{r.notes}</div>}
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-right sm:text-left">
                    <div className="text-sm font-bold text-white tabular-nums">
                      {r.consumption} {r.meterType === 'water' ? 'م³' : 'ك.و'}
                    </div>
                    {r.anomalyFlag ? (
                      <div className="text-[11px] font-bold text-rose-300 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        <span>قفزة +{r.anomalyPercent}%</span>
                      </div>
                    ) : (
                      <div className="text-[11px] font-semibold text-emerald-300 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>معدل طبيعي</span>
                      </div>
                    )}
                  </div>

                  {r.photoUrl && (
                    <a
                      href={r.photoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-[#F3DC93] hover:underline"
                    >
                      الصورة
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => deleteMeterReading(r.id)}
                    title="حذف القراءة"
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Reading Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[rgba(212,175,55,0.2)]">
              <div>
                <h3 className="text-base font-bold text-[#F3DC93]">تسجيل قراءة عداد</h3>
                <p className="text-[13px] text-slate-400 mt-0.5">
                  صوّر العداد ليتم قراءة الرقم عبر خادم Gemini، وتأكد منه قبل الحفظ
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">الوحدة</label>
                  <select
                    value={unitId}
                    onChange={(e) => handleUnitOrTypeChange(e.target.value, meterType, targetMonth)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.buildingName} · {u.unitNumber}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">نوع العداد</label>
                  <select
                    value={meterType}
                    onChange={(e) =>
                      handleUnitOrTypeChange(unitId, e.target.value as MeterKind, targetMonth)
                    }
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                  >
                    <option value="electricity">عداد كهرباء</option>
                    <option value="water">عداد مياه</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">الشهر</label>
                <input
                  type="month"
                  dir="ltr"
                  value={targetMonth}
                  onChange={(e) => handleUnitOrTypeChange(unitId, meterType, e.target.value)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-xs font-mono text-left"
                />
              </div>

              <div className="rounded-xl border border-dashed border-[rgba(212,175,55,0.45)] bg-[rgba(212,175,55,0.06)] p-4 space-y-2.5">
                <label className="flex items-center justify-center gap-2 h-11 rounded-xl bg-[#081224] border border-[rgba(212,175,55,0.3)] text-xs sm:text-sm font-bold text-[#F3DC93] hover:bg-[#0D1930] cursor-pointer px-3 text-center">
                  <Camera className="w-4 h-4 text-[#D4AF37] shrink-0" />
                  <span>{analyzing ? 'جاري قراءة صورة العداد...' : 'التقاط أو رفع صورة العداد للقراءة'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>

                {aiStatus && (
                  <div className="flex items-start gap-2 text-xs text-slate-200 bg-[#081224] p-2.5 rounded-lg border border-slate-700/70">
                    <Sparkles className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                    <div>
                      <div>{aiStatus}</div>
                      {aiConfidence !== null && (
                        <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                          نسبة الثقة: {Math.round(aiConfidence * 100)}%
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {photoUrl && (
                  <img
                    src={photoUrl}
                    alt="صورة العداد"
                    className="max-h-40 mx-auto rounded-lg border border-slate-700 object-contain"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    القراءة السابقة
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={previousReading}
                    onChange={(e) => setPreviousReading(Number(e.target.value) || 0)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    القراءة الحالية (تأكيد المالك)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={currentReading}
                    onChange={(e) => setCurrentReading(Number(e.target.value) || 0)}
                    className="aq-input w-full h-10 px-3 rounded-xl border-[#D4AF37] text-sm font-mono font-bold text-left"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-[#081224] border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-400">الاستهلاك المحسوب لهذا الشهر:</span>
                <strong className="text-sm text-[#F3DC93] tabular-nums">
                  {Math.max(0, Math.round((currentReading - previousReading) * 100) / 100)}{' '}
                  {meterType === 'water' ? 'م³' : 'ك.و'}
                </strong>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="ملاحظة اختيارية..."
                  className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                />
              </div>

              {errorMsg && (
                <div className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 p-3 rounded-xl">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full h-11 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'جاري الحفظ...' : 'تأكيد وحفظ القراءة'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
