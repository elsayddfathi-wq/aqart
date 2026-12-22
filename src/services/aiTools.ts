import {
  Building,
  Invoice,
  MaintenanceRequest,
  MarketingListing,
  MessageLog,
  MeterReading,
  OwnerObligation,
  OwnerSettings,
  PeriodicTask,
  Tenant,
  Unit,
} from '../types';
import { saveBuilding, saveTenant, saveUnit } from './firestoreService';
import { AiToolCall } from './aiBackend';

export interface PortfolioData {
  ownerId: string;
  ownerName?: string;
  settings?: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  meterReadings?: MeterReading[];
  maintenanceRequests?: MaintenanceRequest[];
  obligations?: OwnerObligation[];
  periodicTasks?: PeriodicTask[];
  marketingListings?: MarketingListing[];
  messageLogs?: MessageLog[];
}

export interface ToolRunResult {
  ok: boolean;
  /** Compact JSON handed back to the model as the tool result. */
  result: unknown;
  /** Short Arabic line shown in the chat UI. */
  summary: string;
}

const CAIRO_ISO = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function cairoTodayIso(): string {
  const parts = CAIRO_ISO.formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function currentMonthKey(): string {
  return cairoTodayIso().slice(0, 7);
}

function money(value: number): number {
  return Math.round(Number.isFinite(value) ? value : 0);
}

function str(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return fallback;
}

function normalizeArabic(value: string): string {
  return value
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function matchBuilding(buildings: Building[], needle: string): Building | undefined {
  const target = normalizeArabic(needle);
  if (!target) return undefined;
  return (
    buildings.find((b) => b.id === needle) ||
    buildings.find((b) => normalizeArabic(b.name) === target) ||
    buildings.find((b) => normalizeArabic(b.name).includes(target)) ||
    buildings.find((b) => target.includes(normalizeArabic(b.name)))
  );
}

function matchUnit(units: Unit[], buildingId: string, unitNumber: string): Unit | undefined {
  const target = normalizeArabic(unitNumber);
  const inBuilding = units.filter((u) => u.buildingId === buildingId);
  return (
    inBuilding.find((u) => normalizeArabic(u.unitNumber) === target) ||
    inBuilding.find((u) => normalizeArabic(u.unitNumber).replace(/[^0-9a-z\u0600-\u06FF]/g, '') === target.replace(/[^0-9a-z\u0600-\u06FF]/g, ''))
  );
}

function outstanding(inv: Invoice): number {
  return Math.max(0, money(inv.amount) - money(inv.paidAmount));
}

/** Compact, model-friendly snapshot of the owner's real data. */
export function buildPortfolioContext(data: PortfolioData, options?: { full?: boolean }) {
  const monthKey = currentMonthKey();
  const full = Boolean(options?.full);
  const activeTenants = data.tenants.filter((t) => t.status !== 'archived');
  const monthInvoices = data.invoices.filter((inv) => inv.monthKey === monthKey);
  const expected = monthInvoices.reduce((sum, inv) => sum + money(inv.amount), 0);
  const collected = monthInvoices.reduce((sum, inv) => sum + money(inv.paidAmount), 0);
  const dues = data.invoices
    .filter((inv) => outstanding(inv) > 0)
    .sort((a, b) => outstanding(b) - outstanding(a))
    .slice(0, 40)
    .map((inv) => ({
      tenant: inv.tenantName,
      unit: inv.unitLabel,
      month: inv.monthKey,
      amount: money(inv.amount),
      paid: money(inv.paidAmount),
      remaining: outstanding(inv),
      dueDate: inv.dueDate,
      status: inv.status,
    }));
  const vacantUnits = data.units
    .filter((u) => u.status !== 'occupied')
    .map((u) => ({
      building: u.buildingName,
      unit: u.unitNumber,
      floor: u.floor,
      vacantSince: u.vacantSince,
    }));

  const base = {
    today: cairoTodayIso(),
    currency: data.settings?.currencyCode || 'EGP',
    ownerName: data.ownerName || data.settings?.name || 'المالك',
    counts: {
      buildings: data.buildings.length,
      units: data.units.length,
      occupiedUnits: data.units.filter((u) => u.status === 'occupied').length,
      vacantUnits: vacantUnits.length,
      activeTenants: activeTenants.length,
    },
    month: {
      monthKey,
      expectedRent: expected,
      collected,
      outstandingThisMonth: Math.max(0, expected - collected),
      collectionRatePercent: expected > 0 ? Math.round((collected / expected) * 100) : 0,
    },
    buildings: data.buildings.map((b) => ({
      id: b.id,
      name: b.name,
      address: b.address,
      units: data.units
        .filter((u) => u.buildingId === b.id)
        .map((u) => ({ unit: u.unitNumber, floor: u.floor, status: u.status })),
    })),
    tenants: activeTenants.slice(0, full ? 200 : 60).map((t) => ({
      name: t.fullName,
      phone: t.phone,
      building: data.buildings.find((b) => b.id === t.buildingId)?.name || '',
      unit: t.unitLabel,
      monthlyRent: money(t.monthlyRent),
      dueDay: t.rentDueDay,
      rating: t.rating,
      contractEnd: t.contractEnd,
    })),
    dues,
    vacantUnits,
  };

  const maintenance = (data.maintenanceRequests || []).slice(0, full ? 40 : 15).map((m) => ({
    title: m.title,
    description: (m.description || '').slice(0, 180),
    building: data.buildings.find((b) => b.id === m.buildingId)?.name || '',
    unit: m.unitLabel || '',
    tenant: m.tenantName || '',
    status: m.status,
    cost: money(m.cost),
    reportedBy: m.reportedBy,
  }));

  const obligations = (data.obligations || []).slice(0, full ? 40 : 15).map((o) => ({
    title: o.title,
    building: o.buildingName || '',
    amount: money(o.amount),
    dueDate: o.dueDate,
    status: o.status,
  }));

  const marketing = (data.marketingListings || []).slice(0, full ? 20 : 10).map((l) => ({
    title: l.title,
    price: money(l.price),
    status: l.status,
    purpose: l.purpose,
    district: l.district,
    rooms: l.rooms,
    areaSqm: l.areaSqm,
  }));

  return { ...base, maintenance, obligations, marketing };
}

export function describeToolCall(call: AiToolCall): string {
  const a = call.args || {};
  switch (call.name) {
    case 'create_building':
      return `إنشاء عمارة جديدة: «${str(a.name, 'بدون اسم')}»${str(a.address) ? ` — ${str(a.address)}` : ''}`;
    case 'create_unit':
      return `إنشاء وحدة «${str(a.unitNumber, '؟')}» في عمارة «${str(a.building, '؟')}»${str(a.floor) ? ` — الدور ${str(a.floor)}` : ''}`;
    case 'add_tenant':
      return `إضافة مستأجر «${str(a.fullName, '؟')}» على وحدة «${str(a.unitNumber, '؟')}» في «${str(a.building, '؟')}» بإيجار ${num(a.monthlyRent)} جنيه`;
    default:
      return `تنفيذ إجراء: ${call.name}`;
  }
}

export function isWriteTool(name: string): boolean {
  return name === 'create_building' || name === 'create_unit' || name === 'add_tenant';
}

export async function executeTool(call: AiToolCall, data: PortfolioData): Promise<ToolRunResult> {
  const a = call.args || {};
  try {
    switch (call.name) {
      case 'get_portfolio_summary': {
        const ctx = buildPortfolioContext(data);
        return { ok: true, result: ctx, summary: 'قرأت ملخص المحفظة من بياناتك' };
      }
      case 'list_tenants': {
        const query = normalizeArabic(str(a.query));
        const rows = data.tenants
          .filter((t) => t.status !== 'archived')
          .filter((t) => {
            if (!query) return true;
            const haystack = normalizeArabic(
              `${t.fullName} ${t.unitLabel} ${t.phone} ${data.buildings.find((b) => b.id === t.buildingId)?.name || ''}`
            );
            return haystack.includes(query);
          })
          .map((t) => ({
            name: t.fullName,
            phone: t.phone,
            unit: t.unitLabel,
            building: data.buildings.find((b) => b.id === t.buildingId)?.name || '',
            monthlyRent: money(t.monthlyRent),
            rating: t.rating,
            contractEnd: t.contractEnd,
          }));
        return { ok: true, result: { count: rows.length, tenants: rows }, summary: `قرأت ${rows.length} مستأجر` };
      }
      case 'get_dues': {
        const monthKey = str(a.monthKey) || '';
        const rows = data.invoices
          .filter((inv) => outstanding(inv) > 0)
          .filter((inv) => (monthKey ? inv.monthKey === monthKey : true))
          .sort((x, y) => outstanding(y) - outstanding(x))
          .map((inv) => ({
            tenant: inv.tenantName,
            unit: inv.unitLabel,
            month: inv.monthKey,
            remaining: outstanding(inv),
            dueDate: inv.dueDate,
            status: inv.status,
          }));
        const total = rows.reduce((sum, row) => sum + row.remaining, 0);
        return {
          ok: true,
          result: { totalRemaining: total, count: rows.length, rows },
          summary: `قرأت المتأخرات: ${rows.length} فاتورة بإجمالي ${total} جنيه`,
        };
      }
      case 'list_vacant_units': {
        const rows = data.units
          .filter((u) => u.status !== 'occupied')
          .map((u) => ({ building: u.buildingName, unit: u.unitNumber, floor: u.floor, vacantSince: u.vacantSince }));
        return { ok: true, result: { count: rows.length, units: rows }, summary: `قرأت ${rows.length} وحدة شاغرة` };
      }
      case 'create_building': {
        const name = str(a.name);
        if (!name) return { ok: false, result: { error: 'اسم العمارة مطلوب' }, summary: 'اسم العمارة مطلوب' };
        const existing = matchBuilding(data.buildings, name);
        if (existing && normalizeArabic(existing.name) === normalizeArabic(name)) {
          return {
            ok: false,
            result: { error: 'توجد عمارة بنفس الاسم بالفعل', buildingId: existing.id },
            summary: `عمارة «${existing.name}» موجودة بالفعل`,
          };
        }
        const id = await saveBuilding(data.ownerId, {
          name,
          address: str(a.address),
          notes: str(a.notes),
          imageUrl: '',
          electricityBillAmount: 0,
          electricityBillMonth: '',
          waterBillAmount: 0,
          waterBillMonth: '',
          staff: [],
          expenses: [],
        });
        return {
          ok: true,
          result: { created: true, buildingId: id, name, address: str(a.address) },
          summary: `تم إنشاء عمارة «${name}»`,
        };
      }
      case 'create_unit': {
        const buildingName = str(a.building);
        const unitNumber = str(a.unitNumber);
        const building = matchBuilding(data.buildings, buildingName);
        if (!building) {
          return {
            ok: false,
            result: { error: 'لم أجد العمارة', buildings: data.buildings.map((b) => b.name) },
            summary: `مفيش عمارة بالاسم «${buildingName}»`,
          };
        }
        if (!unitNumber) {
          return { ok: false, result: { error: 'رقم الوحدة مطلوب' }, summary: 'رقم الوحدة مطلوب' };
        }
        const duplicate = matchUnit(data.units, building.id, unitNumber);
        if (duplicate) {
          return {
            ok: false,
            result: { error: 'الوحدة موجودة بالفعل', unitId: duplicate.id, building: building.name },
            summary: `وحدة ${unitNumber} موجودة بالفعل في «${building.name}»`,
          };
        }
        const status = str(a.status).toLowerCase() === 'occupied' ? 'occupied' : 'vacant';
        const id = await saveUnit(data.ownerId, {
          buildingId: building.id,
          buildingName: building.name,
          unitNumber,
          floor: str(a.floor),
          status,
          vacantSince: status === 'vacant' ? cairoTodayIso() : '',
          electricityMeterNumber: '',
          electricityMeterType: 'postpaid',
          waterMeterNumber: '',
          waterMeterType: 'postpaid',
        });
        return {
          ok: true,
          result: { created: true, unitId: id, building: building.name, unitNumber, floor: str(a.floor), status },
          summary: `تم إنشاء وحدة ${unitNumber} في «${building.name}»`,
        };
      }
      case 'add_tenant': {
        const building = matchBuilding(data.buildings, str(a.building));
        if (!building) {
          return {
            ok: false,
            result: { error: 'لم أجد العمارة', buildings: data.buildings.map((b) => b.name) },
            summary: `مفيش عمارة بالاسم «${str(a.building)}»`,
          };
        }
        const unitNumber = str(a.unitNumber);
        const unit = matchUnit(data.units, building.id, unitNumber);
        if (!unit) {
          return {
            ok: false,
            result: {
              error: 'لم أجد الوحدة داخل العمارة',
              units: data.units.filter((u) => u.buildingId === building.id).map((u) => u.unitNumber),
            },
            summary: `مفيش وحدة ${unitNumber} في «${building.name}»`,
          };
        }
        const occupiedBy = data.tenants.find((t) => t.unitId === unit.id && t.status !== 'archived');
        if (occupiedBy) {
          return {
            ok: false,
            result: { error: 'الوحدة مشغولة بالفعل', tenant: occupiedBy.fullName },
            summary: `الوحدة ${unitNumber} مشغولة بالمستأجر ${occupiedBy.fullName}`,
          };
        }
        const fullName = str(a.fullName);
        const phone = str(a.phone);
        const monthlyRent = money(num(a.monthlyRent));
        if (!fullName || !phone || monthlyRent <= 0) {
          return {
            ok: false,
            result: { error: 'الاسم والتليفون والإيجار مطلوبين' },
            summary: 'الاسم والتليفون والإيجار مطلوبين',
          };
        }
        const dueDay = Math.min(28, Math.max(1, Math.round(num(a.rentDueDay, 1))));
        const contractStart = str(a.contractStart) || cairoTodayIso();
        const contractEnd = str(a.contractEnd) || `${Number(contractStart.slice(0, 4)) + 1}${contractStart.slice(4)}`;
        const unitLabel = `${building.name} · ${unit.unitNumber}`;
        const tenantId = await saveTenant(
          data.ownerId,
          {
            buildingId: building.id,
            unitId: unit.id,
            unitLabel,
            fullName,
            phone,
            nationalId: '',
            idPhotoUrl: '',
            contractFileUrl: '',
            contractFileName: '',
            contractStart,
            contractEnd,
            monthlyRent,
            rentDueDay: dueDay,
            securityDepositAmount: money(num(a.deposit)),
            securityDepositReturned: false,
            annualIncreasePercent: 0,
            annualIncreaseDate: '',
            prepaidUntilMonth: '',
            paymentRefCode: '',
            privateNote: 'أضيف بواسطة المساعد الذكي',
            rating: 'committed',
          },
          undefined,
          data.settings || null
        );
        return {
          ok: true,
          result: {
            created: true,
            tenantId,
            name: fullName,
            unit: unitLabel,
            monthlyRent,
            invoiceCreatedForMonth: currentMonthKey(),
          },
          summary: `تم إضافة المستأجر ${fullName} على وحدة ${unit.unitNumber} في «${building.name}»`,
        };
      }
      default:
        return { ok: false, result: { error: `أداة غير معروفة: ${call.name}` }, summary: 'أداة غير معروفة' };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'فشل تنفيذ الإجراء';
    return { ok: false, result: { error: message }, summary: message };
  }
}
