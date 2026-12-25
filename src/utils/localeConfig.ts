export interface MarketConfig {
  countryCode: string;
  countryNameAr: string;
  currencyCode: string;
  currencyLabelAr: string;
  currencyShortAr: string;
  locale: string;
  timezone: string;
  dialCode: string;
}

export const DEFAULT_COUNTRY_CODE = 'EG';
export const DEFAULT_CURRENCY_CODE = 'EGP';
export const DEFAULT_LOCALE = 'ar-EG-u-nu-latn';
export const DEFAULT_TIMEZONE = 'Africa/Cairo';

export const SUPPORTED_MARKETS: readonly MarketConfig[] = [
  {
    countryCode: 'EG',
    countryNameAr: 'مصر',
    currencyCode: 'EGP',
    currencyLabelAr: 'جنيه مصري (EGP)',
    currencyShortAr: 'ج.م',
    locale: 'ar-EG-u-nu-latn',
    timezone: 'Africa/Cairo',
    dialCode: '20',
  },
  {
    countryCode: 'SA',
    countryNameAr: 'السعودية',
    currencyCode: 'SAR',
    currencyLabelAr: 'ريال سعودي (SAR)',
    currencyShortAr: 'ر.س',
    locale: 'ar-SA-u-nu-latn',
    timezone: 'Asia/Riyadh',
    dialCode: '966',
  },
  {
    countryCode: 'AE',
    countryNameAr: 'الإمارات',
    currencyCode: 'AED',
    currencyLabelAr: 'درهم إماراتي (AED)',
    currencyShortAr: 'د.إ',
    locale: 'ar-AE-u-nu-latn',
    timezone: 'Asia/Dubai',
    dialCode: '971',
  },
  {
    countryCode: 'KW',
    countryNameAr: 'الكويت',
    currencyCode: 'KWD',
    currencyLabelAr: 'دينار كويتي (KWD)',
    currencyShortAr: 'د.ك',
    locale: 'ar-KW-u-nu-latn',
    timezone: 'Asia/Kuwait',
    dialCode: '965',
  },
  {
    countryCode: 'JO',
    countryNameAr: 'الأردن',
    currencyCode: 'JOD',
    currencyLabelAr: 'دينار أردني (JOD)',
    currencyShortAr: 'د.أ',
    locale: 'ar-JO-u-nu-latn',
    timezone: 'Asia/Amman',
    dialCode: '962',
  },
  {
    countryCode: 'QA',
    countryNameAr: 'قطر',
    currencyCode: 'QAR',
    currencyLabelAr: 'ريال قطري (QAR)',
    currencyShortAr: 'ر.ق',
    locale: 'ar-QA-u-nu-latn',
    timezone: 'Asia/Qatar',
    dialCode: '974',
  },
  {
    countryCode: 'US',
    countryNameAr: 'الولايات المتحدة',
    currencyCode: 'USD',
    currencyLabelAr: 'دولار أمريكي (USD)',
    currencyShortAr: '$',
    locale: 'en-US',
    timezone: 'America/New_York',
    dialCode: '1',
  },
  {
    countryCode: 'GB',
    countryNameAr: 'المملكة المتحدة',
    currencyCode: 'GBP',
    currencyLabelAr: 'جنيه إسترليني (GBP)',
    currencyShortAr: '£',
    locale: 'en-GB',
    timezone: 'Europe/London',
    dialCode: '44',
  },
  {
    countryCode: 'DE',
    countryNameAr: 'أوروبا (اليورو)',
    currencyCode: 'EUR',
    currencyLabelAr: 'يورو (EUR)',
    currencyShortAr: '€',
    locale: 'de-DE',
    timezone: 'Europe/Berlin',
    dialCode: '49',
  },
] as const;

export const DEFAULT_MARKET: MarketConfig = SUPPORTED_MARKETS[0];

export function isValidCountryCode(code?: string | null): boolean {
  return typeof code === 'string' && /^[A-Z]{2}$/.test(code.trim());
}

export function isValidCurrencyCode(code?: string | null): boolean {
  return typeof code === 'string' && /^[A-Z]{3}$/.test(code.trim());
}

export function getMarketByCountry(countryCode?: string | null): MarketConfig {
  const norm = String(countryCode || DEFAULT_COUNTRY_CODE).trim().toUpperCase();
  return SUPPORTED_MARKETS.find((m) => m.countryCode === norm) || DEFAULT_MARKET;
}

export function getCurrencyShortLabel(currencyCode?: string | null): string {
  const norm = String(currencyCode || DEFAULT_CURRENCY_CODE).trim().toUpperCase();
  return SUPPORTED_MARKETS.find((m) => m.currencyCode === norm)?.currencyShortAr || norm;
}

export function resolveOwnerLocaleConfig(settings?: {
  countryCode?: string;
  currencyCode?: string;
  locale?: string;
  timezone?: string;
} | null): {
  countryCode: string;
  currencyCode: string;
  locale: string;
  timezone: string;
} {
  const rawCountry = String(settings?.countryCode || '').trim().toUpperCase();
  const countryCode = isValidCountryCode(rawCountry) ? rawCountry : DEFAULT_COUNTRY_CODE;
  const market = getMarketByCountry(countryCode);

  const rawCurrency = String(settings?.currencyCode || '').trim().toUpperCase();
  const currencyCode = isValidCurrencyCode(rawCurrency) ? rawCurrency : market.currencyCode;

  const rawLocale = String(settings?.locale || '').trim();
  const baseLocale = rawLocale.length >= 2 && rawLocale.length <= 20 ? rawLocale : market.locale;
  const locale = baseLocale.startsWith('ar') && !baseLocale.includes('-u-nu-')
    ? `${baseLocale}-u-nu-latn`
    : baseLocale;

  const rawTimezone = String(settings?.timezone || '').trim();
  const timezone = rawTimezone.length >= 3 && rawTimezone.length <= 60 ? rawTimezone : market.timezone;

  return { countryCode, currencyCode, locale, timezone };
}

export function formatMarketCurrency(
  amount: number,
  currencyCode: string = DEFAULT_CURRENCY_CODE,
  locale: string = DEFAULT_LOCALE
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const cleanCurrency = isValidCurrencyCode(currencyCode)
    ? currencyCode.trim().toUpperCase()
    : DEFAULT_CURRENCY_CODE;
  const safeLocale = (locale || DEFAULT_LOCALE).startsWith('ar') && !(locale || '').includes('-u-nu-')
    ? `${locale}-u-nu-latn`
    : (locale || DEFAULT_LOCALE);
  try {
    return new Intl.NumberFormat(safeLocale, {
      style: 'currency',
      currency: cleanCurrency,
      numberingSystem: 'latn',
      maximumFractionDigits: cleanCurrency === 'KWD' || cleanCurrency === 'JOD' ? 3 : 2,
    }).format(safeAmount);
  } catch {
    return `${safeAmount.toLocaleString('en-US')} ${getCurrencyShortLabel(cleanCurrency)}`;
  }
}

export function normalizePhoneForMarket(
  phone: string,
  countryCode: string = DEFAULT_COUNTRY_CODE
): string {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  const market = getMarketByCountry(countryCode);

  if (market.countryCode === 'EG') {
    if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
    if (digits.startsWith('1') && digits.length === 10) return `20${digits}`;
    if (digits.startsWith('20')) return digits;
    return digits;
  }

  if (digits.startsWith(market.dialCode)) return digits;
  if (digits.startsWith('0') && digits.length >= 9) {
    return `${market.dialCode}${digits.slice(1)}`;
  }
  return digits;
}
