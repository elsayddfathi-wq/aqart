import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Edit3,
  FileText,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Star,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { ArchivedTenant, Building, Invoice, OwnerSettings, Tenant, TenantRating, Unit } from '../types';
import { formatCairoDate, formatCairoMonthYear, formatEGP, getCairoDateParts } from '../utils/cairoTime';
import { generatePaymentRefCode } from '../utils/validation';
import {
  attachmentPermissionMessage,
  deleteAttachment,
  isAttachmentRef,
  loadAttachment,
  storeAttachment,
} from '../utils/attachments';
import { formatArabicFirestoreError } from '../firebase';
import {
  archiveTenantAndVacateUnit,
  saveBuilding,
  saveTenant,
  saveUnit,
} from '../services/firestoreService';
import {
  downloadExcelImportTemplate,
  ExcelImportParseResult,
  executeExcelImportToFirestore,
  parseExcelFile,
} from '../utils/excelImport';

export const RATING_LABELS: Record<TenantRating, { label: string; colorClass: string }> = {
  committed: { label: 'ملتزم', colorClass: 'text-emerald-300' },
  late: { label: 'متأخر أحياناً', colorClass: 'text-amber-300' },
  problematic: { label: 'متعثر / مشاكل', colorClass: 'text-rose-300' },
};

interface TenantsViewProps {
  ownerId: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  archivedTenants: ArchivedTenant[];
  invoices: Invoice[];
  preselectedUnit: Unit | null;
  onClearPreselectedUnit: () => void;
  onOpenTenantProfile: (tenantId: string) => void;
}

export const TenantsView: React.FC<TenantsViewProps> = ({
  ownerId,
  settings,
  buildings,
  units,
  tenants,
  archivedTenants,
  invoices,
  preselectedUnit,
  onClearPreselectedUnit,
  onOpenTenantProfile,
}) => {
  const [subTab, setSubTab] = useState<'active' | 'archived'>('active');
  const [search, setSearch] = useState('');
  const [ratingFilter, setRatingFilter] = useState<'all' | TenantRating>('all');
  const [buildingFilter, setBuildingFilter] = useState('all');

  // Add/Edit Modal State
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [unitId, setUnitId] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [idPhotoUrl, setIdPhotoUrl] = useState('');
  const [contractFileUrl, setContractFileUrl] = useState('');
  const [contractFileName, setContractFileName] = useState('');
  const [contractStart, setContractStart] = useState(getCairoDateParts().isoDate);
  const [contractEnd, setContractEnd] = useState('');
  const [monthlyRent, setMonthlyRent] = useState('');
  const [rentDueDay, setRentDueDay] = useState('1');
  const [graceDays, setGraceDays] = useState('0');
  const [securityDepositAmount, setSecurityDepositAmount] = useState('');
  const [securityDepositReturned, setSecurityDepositReturned] = useState(false);
  const [annualIncreasePercent, setAnnualIncreasePercent] = useState('10');
  const [annualIncreaseDate, setAnnualIncreaseDate] = useState('');
  const [prepaidUntilMonth, setPrepaidUntilMonth] = useState('');
  const [paymentRefCode, setPaymentRefCode] = useState('');
  const [privateNote, setPrivateNote] = useState('');
  const [rating, setRating] = useState<TenantRating>('committed');
  const [uploadingNote, setUploadingNote] = useState('');
  const [idPhotoPreview, setIdPhotoPreview] = useState('');
  const [contractPreview, setContractPreview] = useState('');
  const [uploadingKind, setUploadingKind] = useState<'' | 'id_photo' | 'contract'>('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Archive Modal State
  const [archivingTenant, setArchivingTenant] = useState<Tenant | null>(null);
  const [leftDate, setLeftDate] = useState(getCairoDateParts().isoDate);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveDepositReturned, setArchiveDepositReturned] = useState(true);
  const [archiveNote, setArchiveNote] = useState('');
  const [archiveRating, setArchiveRating] = useState<TenantRating>('committed');

  // Excel Import Modal State
  const [showImportModal, setShowImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState<ExcelImportParseResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState('');

  const availableUnitsForNew = useMemo(
    () => units.filter((u) => u.status === 'vacant' || u.id === editingTenant?.unitId),
    [units, editingTenant]
  );

  React.useEffect(() => {
    if (preselectedUnit) {
      openCreateModal(preselectedUnit);
      onClearPreselectedUnit();
    }
  }, [preselectedUnit]);

  const activeList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (t.status !== 'active') return false;
      if (ratingFilter !== 'all' && t.rating !== ratingFilter) return false;
      if (buildingFilter !== 'all' && t.buildingId !== buildingFilter) return false;
      if (!q) return true;
      return (
        t.fullName.toLowerCase().includes(q) ||
        t.phone.toLowerCase().includes(q) ||
        t.nationalId.toLowerCase().includes(q) ||
        t.unitLabel.toLowerCase().includes(q) ||
        t.paymentRefCode.toLowerCase().includes(q)
      );
    });
  }, [tenants, ratingFilter, buildingFilter, search]);

  const archivedList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return archivedTenants.filter((a) => {
      if (!q) return true;
      return (
        a.fullName.toLowerCase().includes(q) ||
        a.phone.toLowerCase().includes(q) ||
        a.nationalId.toLowerCase().includes(q) ||
        a.unitLabel.toLowerCase().includes(q)
      );
    });
  }, [archivedTenants, search]);

  const openCreateModal = (presetUnit?: Unit) => {
    const targetUnit = presetUnit || units.find((u) => u.status === 'vacant') || units[0];
    setEditingTenant(null);
    setUnitId(targetUnit?.id || '');
    setFullName('');
    setPhone('');
    setNationalId('');
    setIdPhotoUrl('');
    setContractFileUrl('');
    setContractFileName('');
    const today = getCairoDateParts().isoDate;
    setContractStart(today);
    const nextYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
    setContractEnd(nextYear);
    setMonthlyRent('');
    setRentDueDay('1');
    setSecurityDepositAmount('');
    setSecurityDepositReturned(false);
    setAnnualIncreasePercent('10');
    setAnnualIncreaseDate(nextYear);
    setPrepaidUntilMonth('');
    setPaymentRefCode(generatePaymentRefCode(targetUnit?.unitNumber || '1'));
    setPrivateNote('');
    setRating('committed');
    setUploadingNote('');
    setFormError('');
    setShowFormModal(true);
  };

  const openEditModal = (t: Tenant) => {
    setEditingTenant(t);
    setUnitId(t.unitId);
    setFullName(t.fullName);
    setPhone(t.phone);
    setNationalId(t.nationalId);
    setIdPhotoUrl(t.idPhotoUrl);
    setContractFileUrl(t.contractFileUrl);
    setContractFileName(t.contractFileName);
    setContractStart(t.contractStart);
    setContractEnd(t.contractEnd);
    setMonthlyRent(String(t.monthlyRent));
    setRentDueDay(String(t.rentDueDay));
    setGraceDays(String(t.graceDays ?? 0));
    setSecurityDepositAmount(String(t.securityDepositAmount));
    setSecurityDepositReturned(t.securityDepositReturned);
    setAnnualIncreasePercent(String(t.annualIncreasePercent));
    setAnnualIncreaseDate(t.annualIncreaseDate);
    setPrepaidUntilMonth(t.prepaidUntilMonth || '');
    setPaymentRefCode(t.paymentRefCode);
    setPrivateNote(t.privateNote);
    setRating(t.rating);
    setUploadingNote('');
    setShowFormModal(true);
  };

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    folder: 'id_photos' | 'contracts'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const kind = folder === 'contracts' ? 'contract' : 'id_photo';
    setUploadingKind(kind);
    setUploadingNote('جاري رفع الملف وحفظه في حسابك...');
    try {
      const result = await storeAttachment({
        ownerId,
        tenantId: editingTenant?.id || 'draft',
        kind,
        file,
      });
      if (kind === 'contract') {
        setContractFileUrl(result.ref);
        setContractFileName(result.fileName);
        setContractPreview(result.dataUrl);
      } else {
        setIdPhotoUrl(result.ref);
        setIdPhotoPreview(result.dataUrl);
      }
      setUploadingNote(
        kind === 'contract'
          ? 'تم رفع العقد وحفظه في حسابك. لا تنسَ حفظ بيانات المستأجر.'
          : 'تم رفع صورة البطاقة وحفظها في حسابك. لا تنسَ حفظ بيانات المستأجر.'
      );
    } catch (err) {
      setUploadingNote(
        attachmentPermissionMessage(err) ||
          (err instanceof Error ? err.message : 'تعذر رفع الملف. حاول مرة أخرى.')
      );
    } finally {
      setUploadingKind('');
    }
  };

  const handleRemoveAttachment = async (kind: 'id_photo' | 'contract') => {
    const refValue = kind === 'id_photo' ? idPhotoUrl : contractFileUrl;
    try {
      if (isAttachmentRef(refValue)) await deleteAttachment(refValue);
    } catch {
      /* الحذف غير حاسم: نكمل بإزالة المرجع من النموذج */
    }
    if (kind === 'id_photo') {
      setIdPhotoUrl('');
      setIdPhotoPreview('');
    } else {
      setContractFileUrl('');
      setContractFileName('');
      setContractPreview('');
    }
    setUploadingNote('تم حذف الملف من حسابك.');
  };

  // تحميل معاينات المرفقات المحفوظة عند فتح نموذج التعديل
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!showFormModal) return;
      try {
        if (isAttachmentRef(idPhotoUrl)) {
          const att = await loadAttachment(idPhotoUrl);
          if (!cancelled) setIdPhotoPreview(att?.dataUrl || '');
        } else if (!cancelled) {
          setIdPhotoPreview(idPhotoUrl || '');
        }
        if (isAttachmentRef(contractFileUrl)) {
          const att = await loadAttachment(contractFileUrl);
          if (!cancelled) setContractPreview(att?.dataUrl || '');
        } else if (!cancelled) {
          setContractPreview(contractFileUrl || '');
        }
      } catch {
        /* المعاينة اختيارية */
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [showFormModal, idPhotoUrl, contractFileUrl]);

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const unit = units.find((u) => u.id === unitId);
    if (!unit) {
      setFormError(
        units.length === 0
          ? 'لا توجد وحدات بعد. أضف عمارة أولاً من تبويب «العمارات»، ثم أضف وحداتها من تبويب «الوحدات»، وبعدها يمكنك تسكين مستأجر.'
          : 'اختر الوحدة السكنية أو الإدارية أولاً.'
      );
      return;
    }
    if (!fullName.trim()) {
      setFormError('أدخل اسم المستأجر بالكامل.');
      return;
    }
    setSaving(true);
    try {
      await saveTenant(
        ownerId,
        {
          buildingId: unit.buildingId,
          unitId: unit.id,
          unitLabel: `${unit.buildingName} · ${unit.unitNumber}`,
          fullName,
          phone,
          nationalId,
          idPhotoUrl,
          contractFileUrl,
          contractFileName,
          contractStart,
          contractEnd,
          monthlyRent: Number(monthlyRent) || 0,
          rentDueDay: Number(rentDueDay) || 1,
          graceDays: Math.min(30, Math.max(0, Number(graceDays) || 0)),
          securityDepositAmount: Number(securityDepositAmount) || 0,
          securityDepositReturned,
          annualIncreasePercent: Number(annualIncreasePercent) || 0,
          annualIncreaseDate,
          prepaidUntilMonth,
          paymentRefCode: paymentRefCode || generatePaymentRefCode(unit.unitNumber),
          privateNote,
          rating,
        },
        editingTenant?.id,
        settings
      );
      setShowFormModal(false);
      setFormError('');
    } catch (err) {
      setFormError(`تعذر حفظ المستأجر: ${formatArabicFirestoreError(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const openArchiveModal = (t: Tenant) => {
    setArchivingTenant(t);
    setLeftDate(getCairoDateParts().isoDate);
    setArchiveReason('انتهاء مدة العقد وإخلاء الوحدة');
    setArchiveDepositReturned(t.securityDepositReturned);
    setArchiveNote(t.privateNote);
    setArchiveRating(t.rating);
  };

  const handleConfirmArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!archivingTenant) return;
    setSaving(true);
    try {
      const bldg = buildings.find((b) => b.id === archivingTenant.buildingId);
      const tInvoices = invoices.filter((inv) => inv.tenantId === archivingTenant.id);
      await archiveTenantAndVacateUnit({
        ownerId,
        tenant: archivingTenant,
        buildingName: bldg?.name || '',
        tenantInvoices: tInvoices,
        leftDate,
        archiveReason,
        securityDepositReturned: archiveDepositReturned,
        privateNote: archiveNote,
        rating: archiveRating,
      });
      setArchivingTenant(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            المستأجرون والأرشيف
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            عقود الإيجار، الزيادة السنوية، التأمين، وأرشيف كامل لكل مستأجر سابق (بدون حذف)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setImportPreview(null);
              setImportMsg('');
              setShowImportModal(true);
            }}
            className="h-11 px-3.5 rounded-xl border border-amber-400/35 bg-[#081224] text-amber-100 text-sm font-semibold hover:bg-[#132547] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#D4AF37]" />
            <span>استيراد Excel</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal()}
            className="h-11 px-4 rounded-xl aq-btn-gold text-sm disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة مستأجر</span>
          </button>
        </div>
      </div>

      {/* Tabs + Search + Filters */}
      <div className="aq-card rounded-2xl p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setSubTab('active')}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                subTab === 'active'
                  ? 'bg-[#D4AF37] text-[#071124] font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              المستأجرون الحاليون ({tenants.filter((t) => t.status === 'active').length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('archived')}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                subTab === 'archived'
                  ? 'bg-[#D4AF37] text-[#071124] font-bold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              الأرشيف ({archivedTenants.length})
            </button>
          </div>

          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-amber-300/70 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم، الموبايل، الرقم القومي، الوحدة، أو كود الدفع..."
              className="w-full h-10 pr-10 pl-3 rounded-xl aq-input text-sm"
            />
          </div>
        </div>

        {subTab === 'active' && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
            <select
              value={buildingFilter}
              onChange={(e) => setBuildingFilter(e.target.value)}
              className="h-9 px-3 rounded-lg aq-input text-xs font-medium"
            >
              <option value="all">جميع العمارات</option>
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-lg">
              {(
                [
                  ['all', 'كل التقييمات'],
                  ['committed', 'ملتزم'],
                  ['late', 'متأخر أحياناً'],
                  ['problematic', 'متعثر'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRatingFilter(k)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                    ratingFilter === k
                      ? 'bg-[#D4AF37] text-[#071124] font-bold'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Active Tenants List */}
      {subTab === 'active' ? (
        activeList.length === 0 ? (
          <div className="aq-card rounded-2xl p-10 text-center space-y-2">
            <Users className="w-10 h-10 text-amber-300/40 mx-auto" />
            <p className="text-sm font-medium text-slate-300">
              {tenants.length === 0
                ? 'لا يوجد مستأجرون بعد. اضغط «إضافة مستأجر» لتسجيل أول مستأجر على وحدة.'
                : 'لا يوجد مستأجرون حاليون مطابقون للبحث.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeList.map((t) => {
              const rMeta = RATING_LABELS[t.rating] || RATING_LABELS.committed;
              return (
                <div
                  key={t.id}
                  className="aq-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onOpenTenantProfile(t.id)}
                          className="text-base font-bold text-white hover:text-[#F3DC93] text-right cursor-pointer"
                        >
                          {t.fullName}
                        </button>
                        <div className="text-xs text-slate-400 mt-0.5">{t.unitLabel}</div>
                      </div>
                      <span className={`inline-flex items-center gap-1 text-xs font-bold ${rMeta.colorClass}`}>
                        <Star className="w-3.5 h-3.5" />
                        <span>{rMeta.label}</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 pt-2 border-t border-slate-800">
                      <div className="flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span className="font-mono tabular-nums" dir="ltr">
                          {t.phone || '—'}
                        </span>
                      </div>
                      <div>
                        كود الدفع:{' '}
                        <span className="font-mono font-bold text-[#F3DC93]">{t.paymentRefCode}</span>
                      </div>
                      <div>
                        الإيجار:{' '}
                        <span className="font-bold text-white tabular-nums">
                          {formatEGP(t.monthlyRent)}
                        </span>
                      </div>
                      <div>
                        الاستحقاق:{' '}
                        <span className="font-mono tabular-nums">يوم {t.rentDueDay}</span>
                        {Number(t.graceDays || 0) > 0 && (
                          <span className="text-[#F3DC93] font-bold">
                            {' '}
                            · مهلة {Number(t.graceDays)} أيام (حتى يوم{' '}
                            {Math.min(28, Number(t.rentDueDay) + Number(t.graceDays))})
                          </span>
                        )}
                      </div>
                      <div>
                        نهاية العقد:{' '}
                        <span className="font-mono tabular-nums">{t.contractEnd || '—'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => onOpenTenantProfile(t.id)}
                      className="h-9 px-3.5 rounded-lg aq-btn-gold text-xs cursor-pointer"
                    >
                      الملف وسجل الدفعات
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(t)}
                        className="h-9 px-3 rounded-lg border border-amber-400/30 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openArchiveModal(t)}
                        className="h-9 px-3 rounded-lg border border-amber-400/35 bg-amber-500/15 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>أرشفة (إخلاء)</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Archived Tenants List */
        archivedList.length === 0 ? (
          <div className="aq-card rounded-2xl p-10 text-center space-y-2">
            <Archive className="w-10 h-10 text-amber-300/40 mx-auto" />
            <p className="text-sm font-medium text-slate-300">
              لا توجد سجلات في الأرشيف بعد. عند مغادرة أي مستأجر يتم حفظ سجلّه بالكامل هنا.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {archivedList.map((a) => {
              const rMeta = RATING_LABELS[a.rating] || RATING_LABELS.committed;
              return (
                <div key={a.id} className="aq-card rounded-2xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenTenantProfile(a.originalTenantId)}
                        className="text-base font-bold text-white hover:text-[#F3DC93] text-right cursor-pointer"
                      >
                        {a.fullName}
                      </button>
                      <div className="text-xs text-slate-400 mt-0.5">{a.unitLabel}</div>
                    </div>
                    <span className={`text-xs font-bold ${rMeta.colorClass}`}>{rMeta.label}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 pt-2 border-t border-slate-800 tabular-nums">
                    <div>تاريخ الإخلاء: {formatCairoDate(a.leftDate)}</div>
                    <div>
                      التأمين:{' '}
                      {a.securityDepositReturned ? 'تم رده بالكامل' : 'لم يُرد / مسوّى'}
                    </div>
                    <div>إجمالي المحصل: {formatEGP(a.totalPaid)}</div>
                    <div>عدد الفواتير: {a.invoicesCount}</div>
                  </div>

                  {a.archiveReason && (
                    <div className="text-xs text-slate-300 bg-[#081224] p-2.5 rounded-xl border border-slate-800">
                      سبب المغادرة: {a.archiveReason}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Add / Edit Tenant Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-2xl max-h-[92vh] bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <h3 className="text-base font-bold text-[#F3DC93]">
                {editingTenant ? `تعديل بيانات ${editingTenant.fullName}` : 'إضافة مستأجر جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTenant} className="p-5 space-y-4 overflow-y-auto">
              {units.length === 0 && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-100">
                  <div className="font-bold mb-1">مطلوب قبل تسكين مستأجر</div>
                  <div>
                    لا توجد وحدات بعد. أضف عمارة أولاً من تبويب «العمارات»، ثم أضف وحداتها من تبويب «الوحدات»، ثم ارجع هنا لتسكين المستأجر. يتم إنشاء إيجار الشهر الحالي ورابط الدفع وبوابة المستأجر تلقائياً عند التسكين.
                  </div>
                </div>
              )}
              {formError && (
                <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3.5 text-xs font-semibold leading-relaxed text-rose-100">
                  {formError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الوحدة السكنية / الإدارية *
                  </label>
                  <select
                    required
                    value={unitId}
                    onChange={(e) => {
                      setUnitId(e.target.value);
                      const chosen = units.find((u) => u.id === e.target.value);
                      if (chosen && !editingTenant) {
                        setPaymentRefCode(generatePaymentRefCode(chosen.unitNumber));
                      }
                    }}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  >
                    {availableUnitsForNew.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.buildingName} — {u.unitNumber}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الاسم بالكامل *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="الاسم الثلاثي أو الرباعي"
                    className="w-full h-11 px-3.5 rounded-xl aq-input text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    رقم الموبايل (واتساب)
                  </label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01012345678"
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الرقم القومي (١٤ رقم)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    maxLength={14}
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value)}
                    placeholder="29001010101234"
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    كود مرجع الدفع الفريد
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={paymentRefCode}
                    onChange={(e) => setPaymentRefCode(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
              </div>

              {/* Financial Terms */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الإيجار الشهري *
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    dir="ltr"
                    value={monthlyRent}
                    onChange={(e) => setMonthlyRent(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    يوم الاستحقاق (1–28)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="28"
                    required
                    dir="ltr"
                    value={rentDueDay}
                    onChange={(e) => setRentDueDay(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    مهلة السداد (أيام)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="30"
                    dir="ltr"
                    value={graceDays}
                    onChange={(e) => setGraceDays(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                  <span className="mt-1 block text-[11px] text-slate-400 leading-relaxed">
                    المهلة بعد يوم الاستحقاق قبل ما يتحسب متأخراً.
                  </span>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    مبلغ التأمين
                  </label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={securityDepositAmount}
                    onChange={(e) => setSecurityDepositAmount(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    الزيادة السنوية (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    dir="ltr"
                    value={annualIncreasePercent}
                    onChange={(e) => setAnnualIncreasePercent(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono text-left"
                  />
                </div>
              </div>

              {/* Contract Dates */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    بداية العقد
                  </label>
                  <input
                    type="date"
                    dir="ltr"
                    value={contractStart}
                    onChange={(e) => setContractStart(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    نهاية العقد
                  </label>
                  <input
                    type="date"
                    dir="ltr"
                    value={contractEnd}
                    onChange={(e) => setContractEnd(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    تاريخ تطبيق الزيادة السنوية
                  </label>
                  <input
                    type="date"
                    dir="ltr"
                    value={annualIncreaseDate}
                    onChange={(e) => setAnnualIncreaseDate(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  مدفوع مقدماً حتى شهر (اختياري — يتخطى الفواتير والتذكيرات)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="month"
                    dir="ltr"
                    value={prepaidUntilMonth}
                    onChange={(e) => setPrepaidUntilMonth(e.target.value)}
                    className="h-10 px-3 rounded-xl aq-input text-sm font-mono"
                  />
                  {prepaidUntilMonth && (
                    <span className="text-xs text-emerald-300 font-semibold">
                      حتى {formatCairoMonthYear(prepaidUntilMonth)}
                    </span>
                  )}
                </div>
              </div>

              {/* Storage Uploads */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <div className="space-y-2">
                  <label className="p-3 rounded-xl border border-dashed border-amber-400/35 bg-[#081224] hover:border-amber-300 cursor-pointer flex items-center gap-3">
                    <Upload className="w-5 h-5 text-[#D4AF37] shrink-0" />
                    <div className="min-w-0 text-xs">
                      <div className="font-semibold text-white">صورة البطاقة الشخصية</div>
                      <div className="text-amber-300 truncate">
                        {uploadingKind === 'id_photo'
                          ? 'جاري الرفع...'
                          : idPhotoUrl
                            ? 'تم رفع الصورة (اضغط للتغيير)'
                            : 'اضغط لرفع صورة البطاقة (تُحفظ في حسابك)'}
                      </div>
                    </div>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, 'id_photos')}
                    />
                  </label>
                  {idPhotoPreview && (
                    <div className="flex items-center gap-2">
                      <img
                        src={idPhotoPreview}
                        alt="صورة البطاقة"
                        className="h-16 w-24 object-cover rounded-lg border border-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRemoveAttachment('id_photo')}
                        className="text-xs font-semibold text-rose-300 hover:text-rose-200 cursor-pointer"
                      >
                        حذف الصورة
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <label className="p-3 rounded-xl border border-dashed border-amber-400/35 bg-[#081224] hover:border-amber-300 cursor-pointer flex items-center gap-3">
                    <FileText className="w-5 h-5 text-[#D4AF37] shrink-0" />
                    <div className="min-w-0 text-xs">
                      <div className="font-semibold text-white">ملف عقد الإيجار (PDF / صورة)</div>
                      <div className="text-slate-400 truncate">
                        {uploadingKind === 'contract'
                          ? 'جاري الرفع...'
                          : contractFileName || (contractFileUrl ? 'تم رفع العقد' : 'اضغط لرفع العقد (حتى ٦٥٠ ك.ب)')}
                      </div>
                    </div>
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, 'contracts')}
                    />
                  </label>
                  {contractFileUrl && (
                    <div className="flex items-center gap-3">
                      {contractPreview && contractPreview.startsWith('data:image') && (
                        <img
                          src={contractPreview}
                          alt="عقد الإيجار"
                          className="h-16 w-24 object-cover rounded-lg border border-slate-700"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => void handleRemoveAttachment('contract')}
                        className="text-xs font-semibold text-rose-300 hover:text-rose-200 cursor-pointer"
                      >
                        حذف العقد
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {uploadingNote && (
                <p className="text-xs text-amber-200 bg-amber-500/15 border border-amber-400/30 p-2.5 rounded-lg">
                  {uploadingNote}
                </p>
              )}

              {/* Owner Private Rating & Note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    تقييم المستأجر (خاص بالمالك فقط)
                  </label>
                  <select
                    value={rating}
                    onChange={(e) => setRating(e.target.value as TenantRating)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="committed">ملتزم بالسداد</option>
                    <option value="late">متأخر أحياناً</option>
                    <option value="problematic">متعثر / به مشاكل</option>
                  </select>
                </div>

                <label className="flex items-center gap-2.5 pt-5 cursor-pointer text-xs font-semibold text-slate-300">
                  <input
                    type="checkbox"
                    checked={securityDepositReturned}
                    onChange={(e) => setSecurityDepositReturned(e.target.checked)}
                    className="w-4 h-4 accent-[#D4AF37]"
                  />
                  <span>تم رد مبلغ التأمين للمستأجر</span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  ملاحظات سرية (تظهر للمالك فقط)
                </label>
                <textarea
                  rows={2}
                  value={privateNote}
                  onChange={(e) => setPrivateNote(e.target.value)}
                  placeholder="تفاصيل التسليم، التزام المستأجر، أي اتفاقات خاصة..."
                  className="w-full p-3 rounded-xl aq-input text-sm"
                />
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الحفظ...' : editingTenant ? 'حفظ التعديلات' : 'تسكين المستأجر'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="h-12 px-5 rounded-xl border border-slate-700 text-sm font-semibold text-slate-200 hover:bg-[#132547] cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Archive Tenant Modal */}
      {archivingTenant && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-amber-400/35 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#D4AF37]" />
                <h3 className="text-base font-bold text-[#F3DC93]">
                  أرشفة المستأجر وإخلاء الوحدة
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setArchivingTenant(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmArchive} className="p-5 space-y-4">
              <p className="text-xs text-amber-100 leading-relaxed bg-amber-500/10 border border-amber-400/30 p-3 rounded-xl">
                سيتم نقل <strong>{archivingTenant.fullName}</strong> إلى الأرشيف مع حفظ كامل تاريخ الفواتير والدفعات بشكل دائم (بدون حذف)، وتحويل حالة الوحدة <strong>{archivingTenant.unitLabel}</strong> إلى «شاغرة».
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    تاريخ الإخلاء
                  </label>
                  <input
                    type="date"
                    required
                    dir="ltr"
                    value={leftDate}
                    onChange={(e) => setLeftDate(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    التقييم النهائي
                  </label>
                  <select
                    value={archiveRating}
                    onChange={(e) => setArchiveRating(e.target.value as TenantRating)}
                    className="w-full h-11 px-3 rounded-xl aq-input text-sm"
                  >
                    <option value="committed">ملتزم</option>
                    <option value="late">متأخر أحياناً</option>
                    <option value="problematic">متعثر / مشاكل</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  سبب الإخلاء / المغادرة
                </label>
                <input
                  type="text"
                  value={archiveReason}
                  onChange={(e) => setArchiveReason(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl aq-input text-sm"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={archiveDepositReturned}
                  onChange={(e) => setArchiveDepositReturned(e.target.checked)}
                  className="w-4 h-4 accent-[#D4AF37]"
                />
                <span>تم رد مبلغ التأمين ({formatEGP(archivingTenant.securityDepositAmount)})</span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  ملاحظة ختامية للأرشيف
                </label>
                <textarea
                  rows={2}
                  value={archiveNote}
                  onChange={(e) => setArchiveNote(e.target.value)}
                  className="w-full p-3 rounded-xl aq-input text-sm"
                />
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-xl aq-btn-gold text-sm disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جاري الأرشفة...' : 'تأكيد الأرشفة وإخلاء الوحدة'}
                </button>
                <button
                  type="button"
                  onClick={() => setArchivingTenant(null)}
                  className="h-12 px-5 rounded-xl border border-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[88vh] bg-[#0B172F] rounded-2xl border border-amber-400/35 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-amber-400/15">
              <h3 className="text-base font-bold text-[#F3DC93]">
                استيراد العمارات والوحدات والمستأجرين من Excel
              </h3>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-[#132547] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto text-xs sm:text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void downloadExcelImportTemplate();
                  }}
                  className="h-10 px-3.5 rounded-xl border border-amber-400/30 bg-[#081224] text-xs font-semibold text-amber-100 hover:bg-[#132547] cursor-pointer"
                >
                  تحميل نموذج Excel
                </button>
                <label className="h-10 px-3.5 rounded-xl aq-btn-gold text-xs inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>اختيار ملف (.xlsx / .csv)</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setImportMsg('');
                      try {
                        const result = await parseExcelFile(file, tenants);
                        setImportPreview(result);
                      } catch (err) {
                        setImportMsg(
                          err instanceof Error ? err.message : 'تعذر قراءة ملف Excel.'
                        );
                      }
                    }}
                  />
                </label>
              </div>

              {importMsg && (
                <div className="rounded-xl border border-amber-400/35 bg-amber-500/15 p-3 text-xs text-amber-100">
                  {importMsg}
                </div>
              )}

              {importPreview && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-2.5">
                      <div className="font-bold text-emerald-300 tabular-nums">
                        {importPreview.validRows.length}
                      </div>
                      <div className="text-emerald-200">جاهز للاستيراد</div>
                    </div>
                    <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-2.5">
                      <div className="font-bold text-amber-300 tabular-nums">
                        {importPreview.skippedDuplicates}
                      </div>
                      <div className="text-amber-200">مكرر (يُتخطى)</div>
                    </div>
                    <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 p-2.5">
                      <div className="font-bold text-rose-300 tabular-nums">
                        {importPreview.errors.length}
                      </div>
                      <div className="text-rose-200">صفوف بها أخطاء</div>
                    </div>
                  </div>

                  {importPreview.errors.length > 0 && (
                    <div className="rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-1 max-h-32 overflow-y-auto">
                      {importPreview.errors.slice(0, 10).map((err, i) => (
                        <div key={i}>• {err}</div>
                      ))}
                    </div>
                  )}

                  {importPreview.validRows.length > 0 && (
                    <div className="border border-slate-800 rounded-xl overflow-x-auto max-h-48">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-[#081224] border-b border-slate-800 text-amber-200/80">
                          <tr>
                            <th className="py-2 px-3">العمارة</th>
                            <th className="py-2 px-3">الوحدة</th>
                            <th className="py-2 px-3">المستأجر</th>
                            <th className="py-2 px-3">الإيجار</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {importPreview.validRows.slice(0, 15).map((r) => (
                            <tr key={r.rowNumber}>
                              <td className="py-1.5 px-3">{r.buildingName}</td>
                              <td className="py-1.5 px-3">{r.unitNumber}</td>
                              <td className="py-1.5 px-3 font-semibold text-white">{r.fullName}</td>
                              <td className="py-1.5 px-3 tabular-nums text-[#F3DC93]">
                                {r.monthlyRent}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={importing || importPreview.validRows.length === 0}
                      onClick={async () => {
                        setImporting(true);
                        setImportMsg('');
                        try {
                          const res = await executeExcelImportToFirestore({
                            ownerId,
                            rows: importPreview.validRows,
                            existingBuildings: buildings,
                            existingUnits: units,
                            settings,
                            saveBuildingFn: saveBuilding,
                            saveUnitFn: saveUnit,
                            saveTenantFn: saveTenant,
                          });
                          setImportMsg(
                            `تم استيراد ${res.imported} مستأجر (${res.createdBuildings} عمارة جديدة، ${res.createdUnits} وحدة جديدة).${
                              res.errors.length > 0 ? ` أخطاء: ${res.errors.length}` : ''
                            }`
                          );
                          setImportPreview(null);
                        } catch (err) {
                          setImportMsg(
                            err instanceof Error ? err.message : 'فشل الاستيراد إلى قاعدة البيانات.'
                          );
                        } finally {
                          setImporting(false);
                        }
                      }}
                      className="flex-1 h-11 rounded-xl aq-btn-gold text-xs sm:text-sm disabled:opacity-50 cursor-pointer"
                    >
                      {importing
                        ? 'جاري الاستيراد...'
                        : `تأكيد استيراد (${importPreview.validRows.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowImportModal(false)}
                      className="h-11 px-4 rounded-xl border border-slate-700 text-xs sm:text-sm font-semibold text-slate-200 cursor-pointer"
                    >
                      إغلاق
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
