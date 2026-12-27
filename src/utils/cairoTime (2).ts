export const CAIRO_TIMEZONE = 'Africa/Cairo';

export interface CairoDateParts {
  year: number;
  month: number;
  day: number;
  monthKey: string; // YYYY-MM
  isoDate: string; // YYYY-MM-DD
  hour: number;
}

export function getCairoDateParts(date: Date = new Date()): CairoDateParts {
  const dateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = dateFmt.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') % 24;
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const isoDate = `${monthKey}-${String(day).padStart(2, '0')}`;
  return { year, month, day, monthKey, isoDate, hour };
}

export function getCairoPreviousMonthKey(monthsBack = 1, date: Date = new Date()): string {
  const { year, month } = getCairoDateParts(date);
  const totalMonths = year * 12 + (month - 1) - monthsBack;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
}

export function getCairoOffsetMonthKey(baseMonthKey: string, offsetMonths: number): string {
  const [y, m] = baseMonthKey.split('-').map(Number);
  const totalMonths = (y || 2026) * 12 + ((m || 1) - 1) + offsetMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
}

export function addMonthsCairo(isoDate: string, months: number): string {
  const match = (isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = match
    ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
    : (() => {
        const p = getCairoDateParts();
        return { y: p.year, m: p.month, d: p.day };
      })();
  const totalMonths = base.y * 12 + (base.m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDayInMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const safeDay = Math.min(base.d, maxDayInMonth);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

export function formatCairoDate(isoDate?: string): string {
  if (!isoDate) return '—';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  const [, y, m, d] = match;
  const utcMidday = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 10, 0, 0));
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: CAIRO_TIMEZONE,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    numberingSystem: 'latn',
  }).format(utcMidday);
}

export function formatCairoShortDate(isoDate?: string): string {
  if (!isoDate) return '—';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  const [, y, m, d] = match;
  const utcMidday = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 10, 0, 0));
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: CAIRO_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(utcMidday);
}

export function formatCairoMonthYear(monthKey?: string): string {
  if (!monthKey) return '—';
  const match = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthKey;
  const [, y, m] = match;
  const utcMidday = new Date(Date.UTC(Number(y), Number(m) - 1, 15, 10, 0, 0));
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: CAIRO_TIMEZONE,
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(utcMidday);
}

export function formatCairoNowClock(): string {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: CAIRO_TIMEZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    numberingSystem: 'latn',
  }).format(new Date());
}

let activeCurrencyCode = 'EGP';
let activeLocale = 'ar-EG-u-nu-latn';

export function setActiveMarketCurrency(currencyCode?: string | null, locale?: string | null): void {
  const cleanCode = String(currencyCode || 'EGP').trim().toUpperCase();
  activeCurrencyCode = /^[A-Z]{3}$/.test(cleanCode) ? cleanCode : 'EGP';
  const cleanLoc = String(locale || 'ar-EG-u-nu-latn').trim();
  const baseLoc = cleanLoc.length >= 2 && cleanLoc.length <= 24 ? cleanLoc : 'ar-EG-u-nu-latn';
  activeLocale =
    baseLoc.startsWith('ar') && !baseLoc.includes('-u-nu-') ? `${baseLoc}-u-nu-latn` : baseLoc;
}

export function formatEGP(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (activeCurrencyCode === 'EGP') {
    return `${new Intl.NumberFormat('ar-EG-u-nu-latn', {
      maximumFractionDigits: 0,
      numberingSystem: 'latn',
    }).format(safe)} ج.م`;
  }
  try {
    return new Intl.NumberFormat(activeLocale, {
      style: 'currency',
      currency: activeCurrencyCode,
      numberingSystem: 'latn',
      maximumFractionDigits: activeCurrencyCode === 'KWD' || activeCurrencyCode === 'JOD' ? 3 : 2,
    }).format(safe);
  } catch {
    return `${safe.toLocaleString('en-US')} ${activeCurrencyCode}`;
  }
}

export function daysDiffCairo(fromIsoDate: string, toIsoDate: string): number {
  const parse = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, (m || 1) - 1, d || 1);
  };
  const ms = parse(toIsoDate) - parse(fromIsoDate);
  return Math.round(ms / (1000 * 60 * 60 * 24));
}

export function getDueDateForMonth(monthKey: string, dueDay: number): string {
  const clampedDay = Math.min(28, Math.max(1, Math.round(dueDay || 1)));
  return `${monthKey}-${String(clampedDay).padStart(2, '0')}`;
}

/** يزود أيام على تاريخ ISO (YYYY-MM-DD) بدون أي اعتماد على توقيت المتصفح. */
export function addDaysIso(isoDate: string, days: number): string {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  const base = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const next = new Date(base + Math.round(days || 0) * 86400000);
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(
    next.getUTCDate()
  ).padStart(2, '0')}`;
}

/** آخر يوم مسموح للسداد = تاريخ الاستحقاق + أيام المهلة. */
export function getGraceDueDate(dueDate: string, graceDays = 0): string {
  const days = Math.min(30, Math.max(0, Math.round(Number(graceDays) || 0)));
  if (!dueDate || days === 0) return dueDate;
  return addDaysIso(dueDate, days);
}

export function isInvoiceOverdue(
  dueDate: string,
  status: string,
  todayIso?: string,
  graceDays = 0
): boolean {
  if (status === 'paid' || status === 'pending_review') return false;
  const today = todayIso || getCairoDateParts().isoDate;
  return getGraceDueDate(dueDate, graceDays) < today;
}

export function isInvoiceUpcoming(
  dueDate: string,
  status: string,
  daysWindow = 5,
  todayIso?: string
): boolean {
  if (status === 'paid') return false;
  const today = todayIso || getCairoDateParts().isoDate;
  const diff = daysDiffCairo(today, dueDate);
  return diff >= 0 && diff <= daysWindow;
}
