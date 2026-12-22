import React, { useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  Plus,
  ShieldAlert,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  Building,
  MaintenanceRequest,
  MaintenanceStatus,
  PeriodicTask,
  PeriodicTaskCategory,
  Tenant,
  Unit,
} from '../types';
import {
  addMonthsCairo,
  daysDiffCairo,
  formatCairoDate,
  formatEGP,
  getCairoDateParts,
} from '../utils/cairoTime';
import {
  completePeriodicTask,
  deletePeriodicTask,
  saveOwnerMaintenanceRequest,
  savePeriodicTask,
  updateMaintenanceStatusAndCost,
} from '../services/firestoreService';

interface MaintenanceViewProps {
  ownerId: string;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  maintenanceRequests: MaintenanceRequest[];
  periodicTasks: PeriodicTask[];
}

const STATUS_META: Record<MaintenanceStatus, { label: string; cls: string }> = {
  new: { label: 'جديد', cls: 'text-rose-300 bg-rose-500/15 border-rose-400/35' },
  in_progress: { label: 'جاري التنفيذ', cls: 'text-amber-300 bg-amber-500/15 border-amber-400/35' },
  done: { label: 'تم الإنجاز', cls: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35' },
};

const PERIODIC_CATEGORY_LABELS: Record<PeriodicTaskCategory, string> = {
  elevator: 'مصعد',
  fire_extinguisher: 'طفايات حريق',
  water_tank: 'خزان مياه',
  generator: 'مولد كهرباء',
  other: 'صيانة دورية أخرى',
};

export const MaintenanceView: React.FC<MaintenanceViewProps> = ({
  ownerId,
  buildings,
  units,
  tenants,
  maintenanceRequests,
  periodicTasks,
}) => {
  const { isoDate } = getCairoDateParts();
  const [subTab, setSubTab] = useState<'requests' | 'periodic'>('requests');
  const [statusFilter, setStatusFilter] = useState<'all' | MaintenanceStatus>('all');
  const [editingReq, setEditingReq] = useState<MaintenanceRequest | null>(null);
  const [editStatus, setEditStatus] = useState<MaintenanceStatus>('in_progress');
  const [editCost, setEditCost] = useState<string>('0');
  const [editNote, setEditNote] = useState<string>('');
  const [saving, setSaving] = useState(false);

  // Add Maintenance Request Modal (Owner)
  const [showAddReq, setShowAddReq] = useState(false);
  const [reqUnitId, setReqUnitId] = useState('');
  const [reqTitle, setReqTitle] = useState('');
  const [reqDesc, setReqDesc] = useState('');
  const [reqCost, setReqCost] = useState('0');

  // Add Periodic Task Modal
  const [showAddTask, setShowAddTask] = useState(false);
  const [taskBuildingId, setTaskBuildingId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskCat, setTaskCat] = useState<PeriodicTaskCategory>('elevator');
  const [taskInterval, setTaskInterval] = useState(1);
  const [taskNextDue, setTaskNextDue] = useState(addMonthsCairo(isoDate, 1));
  const [taskEstCost, setTaskEstCost] = useState('1000');

  const filteredRequests = useMemo(() => {
    return maintenanceRequests
      .filter((r) => statusFilter === 'all' || r.status === statusFilter)
      .sort((a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0));
  }, [maintenanceRequests, statusFilter]);

  const sortedPeriodic = useMemo(() => {
    return [...periodicTasks].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  }, [periodicTasks]);

  const totalMaintCost = useMemo(
    () => maintenanceRequests.reduce((s, r) => s + (r.cost || 0), 0),
    [maintenanceRequests]
  );

  const openEditReq = (req: MaintenanceRequest) => {
    setEditingReq(req);
    setEditStatus(req.status);
    setEditCost(String(req.cost || 0));
    setEditNote(req.ownerNote || '');
  };

  const handleUpdateReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReq) return;
    setSaving(true);
    try {
      const tenant = tenants.find((t) => t.id === editingReq.tenantId);
      await updateMaintenanceStatusAndCost({
        req: editingReq,
        status: editStatus,
        cost: Number(editCost) || 0,
        ownerNote: editNote,
        allTenantRequests: maintenanceRequests,
        tenantPortalToken: tenant?.portalToken,
      });
      setEditingReq(null);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateOwnerReq = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = units.find((item) => item.id === reqUnitId) || units[0];
    if (!u || !reqTitle.trim()) return;
    const t = tenants.find((item) => item.unitId === u.id && item.status === 'active');
    setSaving(true);
    try {
      await saveOwnerMaintenanceRequest({
        ownerId,
        buildingId: u.buildingId,
        tenantId: t?.id || '',
        tenantName: t?.fullName || 'المالك',
        unitId: u.id,
        unitLabel: `${u.buildingName} · ${u.unitNumber}`,
        portalToken: t?.portalToken || '',
        title: reqTitle.trim(),
        description: reqDesc.trim(),
        status: 'new',
        cost: Number(reqCost) || 0,
      });
      setReqTitle('');
      setReqDesc('');
      setReqCost('0');
      setShowAddReq(false);
    } finally {
      setSaving(false);
    }
  };

  const handleCreatePeriodicTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = buildings.find((item) => item.id === taskBuildingId) || buildings[0];
    if (!b || !taskTitle.trim()) return;
    setSaving(true);
    try {
      await savePeriodicTask(ownerId, {
        buildingId: b.id,
        buildingName: b.name,
        title: taskTitle.trim(),
        category: taskCat,
        intervalMonths: taskInterval,
        lastDoneDate: isoDate,
        nextDueDate: taskNextDue,
        reminderDaysBefore: 7,
        estimatedCost: Number(taskEstCost) || 0,
        notes: '',
      });
      setTaskTitle('');
      setShowAddTask(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#F3DC93]">
            الصيانة وطلبات المستأجرين
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            متابعة بلاغات الوحدات بالتكلفة والصور، وجدولة الصيانة الدورية للمصاعد وطفايات الحريق
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={units.length === 0}
            onClick={() => {
              setReqUnitId(units[0]?.id || '');
              setShowAddReq(true);
            }}
            className="h-10 px-4 rounded-xl aq-btn-gold text-xs sm:text-sm disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>بلاغ صيانة جديد</span>
          </button>
          <button
            type="button"
            disabled={buildings.length === 0}
            onClick={() => {
              setTaskBuildingId(buildings[0]?.id || '');
              setShowAddTask(true);
            }}
            className="h-10 px-3.5 rounded-xl border border-[rgba(212,175,55,0.35)] bg-[#0B172F] text-xs font-semibold text-[#F3DC93] hover:bg-[#11203D] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CalendarCheck className="w-4 h-4 text-[#D4AF37]" />
            <span>صيانة دورية</span>
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setSubTab('requests')}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer ${
              subTab === 'requests'
                ? 'bg-[#D4AF37] text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            طلبات الصيانة ({maintenanceRequests.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('periodic')}
            className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer ${
              subTab === 'periodic'
                ? 'bg-[#D4AF37] text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            الصيانة الدورية للعمارات ({periodicTasks.length})
          </button>
        </div>

        <div className="text-xs font-semibold text-slate-300 tabular-nums">
          إجمالي تكلفة طلبات الصيانة: <strong className="text-[#F3DC93]">{formatEGP(totalMaintCost)}</strong>
        </div>
      </div>

      {subTab === 'requests' ? (
        <section className="space-y-4">
          <div className="flex items-center gap-1 p-1 bg-[#081224] border border-slate-800 rounded-xl w-fit">
            {(
              [
                ['all', 'الكل'],
                ['new', 'جديد'],
                ['in_progress', 'جاري التنفيذ'],
                ['done', 'تم الإنجاز'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatusFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  statusFilter === k
                    ? 'bg-[#D4AF37] text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredRequests.length === 0 ? (
            <div className="aq-card rounded-2xl p-10 text-center text-xs text-slate-400">
              لا توجد طلبات صيانة في هذا التصنيف حالياً.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredRequests.map((req) => {
                const st = STATUS_META[req.status];
                return (
                  <div
                    key={req.id}
                    className="aq-card rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-white">{req.title}</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {req.unitLabel} · المبلغ من: {req.reportedBy === 'tenant' ? req.tenantName : 'المالك'}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border shrink-0 ${st.cls}`}
                      >
                        {st.label}
                      </span>
                    </div>

                    {req.description && (
                      <p className="text-xs text-slate-300 leading-relaxed bg-[#081224] p-3 rounded-xl border border-slate-800">
                        {req.description}
                      </p>
                    )}

                    {req.photoUrl && (
                      <img
                        src={req.photoUrl}
                        alt={req.title}
                        className="max-h-40 rounded-xl border border-slate-700 object-cover"
                      />
                    )}

                    {req.ownerNote && (
                      <div className="text-xs text-[#F3DC93] bg-[rgba(212,175,55,0.1)] border border-[rgba(212,175,55,0.28)] p-2.5 rounded-lg">
                        <strong>رد المالك:</strong> {req.ownerNote}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                      <div className="text-xs font-bold text-white tabular-nums">
                        التكلفة: {formatEGP(req.cost || 0)}
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditReq(req)}
                        className="h-9 px-3.5 rounded-lg border border-slate-700 bg-[#081224] text-xs font-semibold text-slate-200 hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Wrench className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span>تحديث الحالة والتكلفة</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {sortedPeriodic.length === 0 ? (
            <div className="aq-card rounded-2xl p-10 text-center text-xs text-slate-400">
              لم تُضف مهام صيانة دورية بعد (مصعد، طفايات حريق، خزانات).
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {sortedPeriodic.map((task) => {
                const daysLeft = daysDiffCairo(isoDate, task.nextDueDate);
                const isDueSoon = daysLeft <= task.reminderDaysBefore;
                return (
                  <div
                    key={task.id}
                    className="aq-card rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-white">{task.title}</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {task.buildingName} · {PERIODIC_CATEGORY_LABELS[task.category]} · كل{' '}
                          {task.intervalMonths} شهر
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deletePeriodicTask(task.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div
                      className={`rounded-xl p-3 border text-xs flex items-center justify-between ${
                        isDueSoon
                          ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                          : 'bg-[#081224] border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="inline-flex items-center gap-1.5 font-semibold">
                        {isDueSoon ? (
                          <ShieldAlert className="w-4 h-4 text-amber-300" />
                        ) : (
                          <Clock className="w-4 h-4 text-slate-400" />
                        )}
                        <span>
                          الموعد القادم: {formatCairoDate(task.nextDueDate)}{' '}
                          {daysLeft <= 0
                            ? '(مستحق الآن!)'
                            : `(متبقي ${daysLeft} يوم)`}
                        </span>
                      </div>
                      <span className="font-bold tabular-nums text-[#F3DC93]">{formatEGP(task.estimatedCost)}</span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>آخر تنفيذ: {formatCairoDate(task.lastDoneDate)}</span>
                      <button
                        type="button"
                        onClick={() => completePeriodicTask(task)}
                        className="h-9 px-3 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-500 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>تمت الصيانة (جدولة القادم)</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Update Maintenance Request Modal */}
      {editingReq && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3DC93]">تحديث طلب الصيانة</h3>
              <button
                type="button"
                onClick={() => setEditingReq(null)}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleUpdateReq} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">الحالة</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as MaintenanceStatus)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                >
                  <option value="new">جديد</option>
                  <option value="in_progress">جاري التنفيذ</option>
                  <option value="done">تم الإنجاز</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  التكلفة الفعلية (ج.م)
                </label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={editCost}
                  onChange={(e) => setEditCost(e.target.value)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  ملاحظة للمستأجر (تظهر في بوابته)
                </label>
                <textarea
                  rows={2}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="aq-input w-full p-2.5 rounded-xl text-xs sm:text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full h-11 rounded-xl aq-btn-gold text-sm cursor-pointer"
              >
                {saving ? 'جاري التحديث...' : 'حفظ التحديث'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Create Owner Request Modal */}
      {showAddReq && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3DC93]">إضافة طلب / بند صيانة</h3>
              <button
                type="button"
                onClick={() => setShowAddReq(false)}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateOwnerReq} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">الوحدة</label>
                <select
                  value={reqUnitId}
                  onChange={(e) => setReqUnitId(e.target.value)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.buildingName} · {u.unitNumber}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">العنوان</label>
                <input
                  type="text"
                  required
                  value={reqTitle}
                  onChange={(e) => setReqTitle(e.target.value)}
                  placeholder="مثال: تصليح موتور مياه أو سباكة الحمام"
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">التفاصيل</label>
                <textarea
                  rows={2}
                  value={reqDesc}
                  onChange={(e) => setReqDesc(e.target.value)}
                  className="aq-input w-full p-2.5 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  التكلفة المبدئية (ج.م)
                </label>
                <input
                  type="number"
                  min="0"
                  dir="ltr"
                  value={reqCost}
                  onChange={(e) => setReqCost(e.target.value)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full h-11 rounded-xl aq-btn-gold text-sm cursor-pointer"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ الطلب'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Add Periodic Task Modal */}
      {showAddTask && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-[#0B172F] rounded-t-3xl sm:rounded-2xl border border-[rgba(212,175,55,0.3)] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3DC93]">جدولة صيانة دورية</h3>
              <button
                type="button"
                onClick={() => setShowAddTask(false)}
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePeriodicTask} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">العمارة</label>
                <select
                  value={taskBuildingId}
                  onChange={(e) => setTaskBuildingId(e.target.value)}
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                >
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  اسم الصيانة الدورية
                </label>
                <input
                  type="text"
                  required
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="مثال: صيانة المصعد أو فحص طفايات الحريق"
                  className="aq-input w-full h-10 px-3 rounded-xl text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">النوع</label>
                  <select
                    value={taskCat}
                    onChange={(e) => setTaskCat(e.target.value as PeriodicTaskCategory)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-xs sm:text-sm"
                  >
                    {Object.entries(PERIODIC_CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    كل كم شهر؟
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="36"
                    dir="ltr"
                    value={taskInterval}
                    onChange={(e) => setTaskInterval(Number(e.target.value) || 1)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    الموعد القادم
                  </label>
                  <input
                    type="date"
                    required
                    dir="ltr"
                    value={taskNextDue}
                    onChange={(e) => setTaskNextDue(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    التكلفة التقديرية (ج.م)
                  </label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={taskEstCost}
                    onChange={(e) => setTaskEstCost(e.target.value)}
                    className="aq-input w-full h-10 px-3 rounded-xl text-sm font-mono text-left"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full h-11 rounded-xl aq-btn-gold text-sm cursor-pointer"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ التذكير الدوري'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
