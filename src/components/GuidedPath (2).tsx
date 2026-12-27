import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  DoorOpen,
  FileText,
  Link2,
  Loader2,
  MessageCircle,
  Sparkles,
  Users,
} from 'lucide-react';
import { Building, Invoice, OwnerSettings, Tenant, Unit } from '../types';
import {
  createManualInvoice,
  saveBuilding,
  saveTenant,
  saveUnit,
} from '../services/firestoreService';
import { formatArabicFirestoreError } from '../firebase';
import {
  addMonthsCairo,
  formatCairoMonthYear,
  formatEGP,
  getCairoDateParts,
} from '../utils/cairoTime';
import { buildPublicPaymentUrl, normalizeEgyptWhatsApp } from '../utils/validation';

interface GuidedPathProps {
  ownerId: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  onFinish: () => void;
  onOpenAssistant?: () => void;
}

interface StepMeta {
  num: number;
  title: string;
  hint: string;
  done: boolean;
  Icon: React.ComponentType<{ className?: string }>;
}

/**
 * مسار أول تشغيل: أربع خطوات فقط (عمارة، وحدة، مستأجر، أول فاتورة).
 * كل خطوة تطلب حقولها وحدها وتحفظ فعلياً في Firestore، وتُعرض الخطوة التالية
 * تلقائياً بعد الحفظ — بدل لوحة تحكم كل أرقامها صفر.
 */
export const GuidedPath: React.FC<GuidedPathProps> = ({
  ownerId,
  settings,
  buildings,
  units,
  tenants,
  invoices,
  onFinish,
  onOpenAssistant,
}) => {
  const { isoDate, monthKey } = getCairoDateParts();

  const vacantUnits = useMemo(() => units.filter((u) => u.status !== 'occupied'), [units]);
  const hasBuilding = buildings.length > 0;
  const hasUnit = units.length > 0;
  const hasTenant = tenants.length > 0;
  const hasInvoice = invoices.length > 0;

  const activeStep = !hasBuilding ? 1 : !hasUnit ? 2 : !hasTenant ? 3 : 4;

  const steps: StepMeta[] = [
    { num: 1, title: 'أضف عمارة', hint: 'الاسم والعنوان', done: hasBuilding, Icon: Building2 },
    { num: 2, title: 'أضف وحدة', hint: 'رقم الوحدة والدور', done: hasUnit, Icon: DoorOpen },
    { num: 3, title: 'أضف مستأجر', hint: 'الاسم والهاتف والإيجار', done: hasTenant, Icon: Users },
    { num: 4, title: 'أصدر أول فاتورة', hint: 'فاتورة الشهر ورابط الدفع', done: hasInvoice, Icon: FileText },
  ];

  // ---------- step 1: building ----------
  const [buildingName, setBuildingName] = useState('');
  const [buildingAddress, setBuildingAddress] = useState('');
  const [savingBuilding, setSavingBuilding] = useState(false);
  const [buildingError, setBuildingError] = useState('');

  const submitBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBuildingError('');
    const name = buildingName.trim();
    if (name.length < 2) {
      setBuildingError('اكتب اسم العمارة كما تعرفه (حرفان على الأقل).');
      return;
    }
    setSavingBuilding(true);
    try {
      await saveBuilding(ownerId, {
        name,
        address: buildingAddress.trim(),
        notes: '',
        imageUrl: '',
        electricityBillAmount: 0,
        electricityBillMonth: '',
        waterBillAmount: 0,
        waterBillMonth: '',
        staff: [],
        expenses: [],
      });
      setBuildingName('');
      setBuildingAddress('');
    } catch (err) {
      setBuildingError(formatArabicFirestoreError(err));
    } finally {
      setSavingBuilding(false);
    }
  };

  // ---------- step 2: unit ----------
  const [unitBuildingId, setUnitBuildingId] = useState('');
  const [unitNumber, setUnitNumber] = useState('');
  const [unitFloor, setUnitFloor] = useState('');
  const [savingUnit, setSavingUnit] = useState(false);
  const [unitError, setUnitError] = useState('');

  const targetBuilding =
    buildings.find((b) => b.id === unitBuildingId) || (buildings.length === 1 ? buildings[0] : null);

  const submitUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnitError('');
    if (!targetBuilding) {
      setUnitError('اختر العمارة أولاً.');
      return;
    }
    const number = unitNumber.trim();
    if (!number) {
      setUnitError('اكتب رقم الوحدة (مثال: 3 أو 12أ).');
      return;
    }
    setSavingUnit(true);
    try {
      await saveUnit(ownerId, {
        buildingId: targetBuilding.id,
        buildingName: targetBuilding.name,
        unitNumber: number,
        floor: unitFloor.trim(),
        status: 'vacant',
        vacantSince: isoDate,
        electricityMeterNumber: '',
        electricityMeterType: 'postpaid',
        waterMeterNumber: '',
        waterMeterType: 'postpaid',
      });
      setUnitNumber('');
      setUnitFloor('');
    } catch (err) {
      setUnitError(formatArabicFirestoreError(err));
    } finally {
      setSavingUnit(false);
    }
  };

  // ---------- step 3: tenant ----------
  const [tenantUnitId, setTenantUnitId] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantPhone, setTenantPhone] = useState('');
  const [tenantRent, setTenantRent] = useState('');
  const [tenantDueDay, setTenantDueDay] = useState('1');
  const [tenantGraceDays, setTenantGraceDays] = useState('0');
  const [savingTenant, setSavingTenant] = useState(false);
  const [tenantError, setTenantError] = useState('');

  const targetUnit =
    vacantUnits.find((u) => u.id === tenantUnitId) ||
    (vacantUnits.length === 1 ? vacantUnits[0] : null);

  const submitTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setTenantError('');
    if (!targetUnit) {
      setTenantError('اختر الوحدة التي سيسكنها المستأجر.');
      return;
    }
    const name = tenantName.trim();
    if (name.length < 3) {
      setTenantError('اكتب اسم المستأجر الكامل.');
      return;
    }
    const digits = tenantPhone.replace(/[^\d]/g, '');
    if (digits.length < 8) {
      setTenantError('اكتب رقم هاتف صحيح للمستأجر.');
      return;
    }
    const rent = Number(String(tenantRent).replace(/[^\d.]/g, ''));
    if (!rent || rent <= 0) {
      setTenantError('اكتب قيمة الإيجار الشهري بالأرقام.');
      return;
    }
    const dueDay = Math.min(28, Math.max(1, Number(tenantDueDay) || 1));
    const grace = Math.min(30, Math.max(0, Number(tenantGraceDays) || 0));
    setSavingTenant(true);
    try {
      await saveTenant(
        ownerId,
        {
          buildingId: targetUnit.buildingId,
          unitId: targetUnit.id,
          unitLabel: `${targetUnit.buildingName} · ${targetUnit.unitNumber}`,
          fullName: name,
          phone: tenantPhone.trim(),
          nationalId: '',
          idPhotoUrl: '',
          contractFileUrl: '',
          contractFileName: '',
          contractStart: isoDate,
          contractEnd: addMonthsCairo(isoDate, 12),
          monthlyRent: rent,
          rentDueDay: dueDay,
          graceDays: grace,
          securityDepositAmount: 0,
          securityDepositReturned: false,
          annualIncreasePercent: 0,
          annualIncreaseDate: '',
          prepaidUntilMonth: '',
          paymentRefCode: '',
          privateNote: '',
          rating: 'committed',
        },
        undefined,
        settings
      );
      setTenantName('');
      setTenantPhone('');
      setTenantRent('');
      setTenantDueDay('1');
      setTenantGraceDays('0');
    } catch (err) {
      setTenantError(formatArabicFirestoreError(err));
    } finally {
      setSavingTenant(false);
    }
  };

  // ---------- step 4: first invoice ----------
  const [issuingInvoice, setIssuingInvoice] = useState(false);
  const [invoiceError, setInvoiceError] = useState('');
  const [copied, setCopied] = useState(false);

  const latestInvoice = invoices[0] || null;
  const firstTenant = tenants[0] || null;

  const issueInvoice = async () => {
    setInvoiceError('');
    if (!firstTenant) {
      setInvoiceError('أضف مستأجراً أولاً.');
      return;
    }
    setIssuingInvoice(true);
    try {
      await createManualInvoice({ ownerId, tenant: firstTenant, monthKey, settings });
    } catch (err) {
      setInvoiceError(formatArabicFirestoreError(err));
    } finally {
      setIssuingInvoice(false);
    }
  };

  const paymentUrl = latestInvoice ? buildPublicPaymentUrl(latestInvoice.paymentToken) : '';
  const tenantWa = firstTenant ? normalizeEgyptWhatsApp(firstTenant.phone) : '';
  const reminderText = latestInvoice
    ? `إيجار ${formatCairoMonthYear(latestInvoice.monthKey)} — ${formatEGP(latestInvoice.amount)}\nالرابط: ${paymentUrl}`
    : '';

  const copyPaymentLink = async () => {
    if (!paymentUrl) return;
    try {
      await navigator.clipboard.writeText(paymentUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const cardClass = 'aq-card rounded-2xl p-5 space-y-4';
  const labelClass = 'mb-1.5 block text-[13px] font-semibold text-slate-200';
  const inputClass = 'aq-input w-full min-h-[44px] px-3.5 rounded-xl text-sm';
  const goldBtn =
    'min-h-[44px] px-5 rounded-xl aq-btn-gold text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer';

  return (
    <div className="space-y-5">
      <section className="aq-card-gold rounded-2xl p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="aq-section-index">00</span>
              <h1 className="text-lg font-bold font-display text-white">مسار أول تشغيل</h1>
            </div>
            <p className="text-[13px] text-slate-300 leading-relaxed">
              أربع خطوات فقط تفصلك عن لوحة تحكم حقيقية بأرقامك. الخطوة الحالية مفتوحة، والباقي يظهر بعدها.
            </p>
          </div>
          <span className="text-xs font-bold text-[#F3DC93] font-mono tabular-nums shrink-0" dir="ltr">
            {Math.min(4, activeStep)} / 4
          </span>
        </div>

        <ol className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {steps.map((step) => {
            const isActive = step.num === activeStep;
            return (
              <li
                key={step.num}
                className={`rounded-xl border px-3 py-2.5 flex items-center gap-2.5 ${
                  step.done
                    ? 'border-emerald-400/40 bg-emerald-500/12'
                    : isActive
                      ? 'border-[#D4AF37]/60 bg-[#081224]'
                      : 'border-white/10 bg-[#081224]/60'
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    step.done
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : isActive
                        ? 'bg-[#D4AF37]/20 text-[#F3DC93]'
                        : 'bg-white/5 text-slate-400'
                  }`}
                >
                  {step.done ? <Check className="w-4 h-4" /> : <step.Icon className="w-4 h-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-bold text-white leading-tight">
                    {step.num}. {step.title}
                  </span>
                  <span className="block text-[11px] text-slate-400 truncate">{step.hint}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      {activeStep === 1 && (
        <section className={cardClass}>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-sm font-bold text-[#F3DC93]">1. بيانات العمارة</h2>
          </div>
          <form onSubmit={submitBuilding} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className={labelClass}>اسم العمارة</span>
                <input
                  type="text"
                  value={buildingName}
                  onChange={(e) => setBuildingName(e.target.value)}
                  placeholder="مثال: عمارة النور"
                  className={inputClass}
                  autoFocus
                />
              </label>
              <label className="block">
                <span className={labelClass}>العنوان</span>
                <input
                  type="text"
                  value={buildingAddress}
                  onChange={(e) => setBuildingAddress(e.target.value)}
                  placeholder="الشارع والحي"
                  className={inputClass}
                />
              </label>
            </div>
            {buildingError && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3 text-[13px] text-rose-200">
                {buildingError}
              </div>
            )}
            <button type="submit" disabled={savingBuilding} className={goldBtn}>
              {savingBuilding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>{savingBuilding ? 'جاري الحفظ...' : 'حفظ العمارة والانتقال للوحدة'}</span>
            </button>
          </form>
        </section>
      )}

      {activeStep === 2 && (
        <section className={cardClass}>
          <div className="flex items-center gap-2">
            <DoorOpen className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-sm font-bold text-[#F3DC93]">2. بيانات أول وحدة في {buildings[0]?.name}</h2>
          </div>
          <form onSubmit={submitUnit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {buildings.length > 1 && (
                <label className="block">
                  <span className={labelClass}>العمارة</span>
                  <select
                    value={unitBuildingId}
                    onChange={(e) => setUnitBuildingId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">اختر العمارة</option>
                    {buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block">
                <span className={labelClass}>رقم الوحدة</span>
                <input
                  type="text"
                  value={unitNumber}
                  onChange={(e) => setUnitNumber(e.target.value)}
                  placeholder="مثال: 3"
                  className={inputClass}
                  autoFocus
                />
              </label>
              <label className="block">
                <span className={labelClass}>الدور</span>
                <input
                  type="text"
                  value={unitFloor}
                  onChange={(e) => setUnitFloor(e.target.value)}
                  placeholder="مثال: الثاني"
                  className={inputClass}
                />
              </label>
            </div>
            {unitError && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3 text-[13px] text-rose-200">
                {unitError}
              </div>
            )}
            <button type="submit" disabled={savingUnit} className={goldBtn}>
              {savingUnit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>{savingUnit ? 'جاري الحفظ...' : 'حفظ الوحدة والانتقال للمستأجر'}</span>
            </button>
          </form>
        </section>
      )}

      {activeStep === 3 && (
        <section className={cardClass}>
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-sm font-bold text-[#F3DC93]">3. بيانات المستأجر</h2>
          </div>
          {vacantUnits.length === 0 ? (
            <p className="text-[13px] text-amber-200 leading-relaxed">
              كل الوحدات مسكونة. أضف وحدة شاغرة من صفحة الوحدات ثم عُد لهذه الخطوة.
            </p>
          ) : (
            <form onSubmit={submitTenant} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {vacantUnits.length > 1 && (
                  <label className="block sm:col-span-2">
                    <span className={labelClass}>الوحدة</span>
                    <select
                      value={tenantUnitId}
                      onChange={(e) => setTenantUnitId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">اختر الوحدة</option>
                      {vacantUnits.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.buildingName} · {u.unitNumber}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block">
                  <span className={labelClass}>اسم المستأجر</span>
                  <input
                    type="text"
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                    placeholder="الاسم الكامل"
                    className={inputClass}
                    autoFocus
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>هاتف المستأجر</span>
                  <input
                    type="tel"
                    dir="ltr"
                    value={tenantPhone}
                    onChange={(e) => setTenantPhone(e.target.value)}
                    placeholder="01012345678"
                    className={`${inputClass} font-mono text-left`}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>الإيجار الشهري (ج.م)</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={tenantRent}
                    onChange={(e) => setTenantRent(e.target.value)}
                    placeholder="3000"
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>يوم الاستحقاق في الشهر</span>
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={tenantDueDay}
                    onChange={(e) => setTenantDueDay(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>مهلة السداد (أيام)</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={tenantGraceDays}
                    onChange={(e) => setTenantGraceDays(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                  <span className="mt-1 block text-[11px] text-slate-400 leading-relaxed">
                    مثال: استحقاق يوم 1 ومهلة 4 أيام = المتأخر يبدأ يوم 6.
                  </span>
                </label>
              </div>
              {tenantError && (
                <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3 text-[13px] text-rose-200">
                  {tenantError}
                </div>
              )}
              <button type="submit" disabled={savingTenant} className={goldBtn}>
                {savingTenant ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>{savingTenant ? 'جاري الحفظ...' : 'حفظ المستأجر وإصدار أول فاتورة'}</span>
              </button>
              <p className="text-[12px] text-slate-400 leading-relaxed">
                عند الحفظ تُسكَّن الوحدة وتُنشأ فاتورة الشهر الحالي ورابط دفع خاص بالمستأجر.
              </p>
            </form>
          )}
        </section>
      )}

      {activeStep === 4 && (
        <section className={cardClass}>
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#D4AF37]" />
            <h2 className="text-sm font-bold text-[#F3DC93]">4. أول فاتورة</h2>
          </div>

          {!latestInvoice ? (
            <div className="space-y-3">
              <p className="text-[13px] text-slate-300 leading-relaxed">
                لا توجد فاتورة لهذا الشهر بعد. أصدرها الآن لتصبح جاهزة للإرسال.
              </p>
              {invoiceError && (
                <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-3 text-[13px] text-rose-200">
                  {invoiceError}
                </div>
              )}
              <button
                type="button"
                onClick={issueInvoice}
                disabled={issuingInvoice}
                className={goldBtn}
              >
                {issuingInvoice ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                <span>{issuingInvoice ? 'جاري الإصدار...' : `إصدار فاتورة ${formatCairoMonthYear(monthKey)}`}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-[rgba(212,175,55,0.25)] bg-[#081224] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] text-slate-400">فاتورة {formatCairoMonthYear(latestInvoice.monthKey)}</div>
                  <div className="text-lg font-extrabold text-white font-mono tabular-nums">
                    {formatEGP(latestInvoice.amount)}
                  </div>
                  <div className="text-[12px] text-slate-300 mt-0.5">
                    {latestInvoice.tenantName} · {latestInvoice.unitLabel}
                  </div>
                </div>
                <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {latestInvoice.status === 'paid' ? 'مسددة' : 'صادرة'}
                </span>
              </div>

              {paymentUrl && (
                <div className="space-y-2">
                  <div className="text-[12px] text-slate-400">رابط الدفع الخاص بالمستأجر</div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={copyPaymentLink} className="min-h-[40px] px-3.5 rounded-xl border border-[rgba(212,175,55,0.35)] bg-[#081224] text-[12.5px] font-bold text-[#F3DC93] inline-flex items-center gap-1.5 cursor-pointer">
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copied ? 'تم النسخ' : 'نسخ الرابط'}</span>
                    </button>
                    {tenantWa && (
                      <a
                        href={`https://wa.me/${tenantWa}?text=${encodeURIComponent(reminderText)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3.5 rounded-xl border border-emerald-400/35 bg-emerald-500/12 text-[12.5px] font-bold text-emerald-200 inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>إرسال للمستأجر على واتساب</span>
                      </a>
                    )}
                    <a
                      href={paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3.5 rounded-xl border border-white/15 bg-white/5 text-[12.5px] font-bold text-slate-200 inline-flex items-center gap-1.5"
                    >
                      <Link2 className="w-4 h-4" />
                      <span>معاينة صفحة الدفع</span>
                    </a>
                  </div>
                </div>
              )}

              <button type="button" onClick={onFinish} className={goldBtn}>
                <ArrowLeft className="w-4 h-4" />
                <span>ابدأ استخدام لوحة التحكم</span>
              </button>
            </div>
          )}
        </section>
      )}

      <section className="aq-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
          <p className="text-[12.5px] text-slate-300 leading-relaxed">
            في أي وقت يمكنك سؤال المساعد الذكي أو التحدث إليه بصوتك بدل الكتابة.
          </p>
        </div>
        {onOpenAssistant && (
          <button
            type="button"
            onClick={onOpenAssistant}
            className="min-h-[40px] px-3.5 rounded-xl border border-[rgba(212,175,55,0.35)] bg-[#081224] text-[12.5px] font-bold text-[#F3DC93] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>افتح المساعد</span>
          </button>
        )}
      </section>

      {hasBuilding && (
        <div className="text-center">
          <button
            type="button"
            onClick={onFinish}
            className="text-[12px] text-slate-400 underline underline-offset-4 cursor-pointer"
          >
            تخطي المسار والعمل على النظام كاملاً
          </button>
        </div>
      )}
    </div>
  );
};
