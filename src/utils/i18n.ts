import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type AppLang = 'ar' | 'en';

const LANG_STORAGE_KEY = 'aqarati_lang';

const MESSAGES = {
  ar: {
    brandName: 'عقاراتي',
    brandTagline: 'منصة إدارة الأملاك والعقارات',
    dashboard: 'لوحة التحكم',
    buildings: 'العقارات',
    units: 'الوحدات',
    tenants: 'المستأجرون والعملاء',
    ledger: 'كشف التحصيل',
    meters: 'العدادات',
    calendar: 'التقويم المالي',
    maintenance: 'الصيانة والدورية',
    marketing: 'التسويق والإعلانات',
    reports: 'التقارير والتحليلات',
    settings: 'الإعدادات والأمان',
    assistant: 'المساعد الذكي',
    aiWorkforce: 'إدارة الموظفين الذكي',
    aiWorkforceDesc: 'تحكم في 9 موظفين بالذكاء الاصطناعي، الصلاحيات، التحصيل التصعيدي وسجلات التنفيذ',
    askAssistantCta: 'اسأل الآن',
    searchPlaceholder: 'ابحث عن عقار، مستأجر، وحدة، فاتورة...',
    notificationsTitle: 'التنبيهات المباشرة',
    markAllRead: 'تحديد الكل كمقروء',
    noNotifications: 'لا توجد تنبيهات نشطة حالياً — كل الأمور مستقرة.',
    welcomePrefix: 'مرحباً بك يا',
    heroSubtitle: 'إليك ملخص أداء محفظتك العقارية وتحصيلاتك اليوم بتوقيت القاهرة',
    planTitle: 'حساب مالك معزول (Spark المجاني)',
    planSubtitle: 'بياناتك محفوظة ومعزولة بالكامل عبر Firebase',
    signOut: 'تسجيل الخروج',
    more: 'المزيد',
    moreSections: 'بقية الأقسام',
    kpiCollected: 'إجمالي المحصل هذا الشهر',
    kpiTenants: 'المستأجرون النشطون',
    kpiAvailable: 'الوحدات المتاحة للإيجار',
    kpiContracts: 'عقود نشطة / متابعة',
    featuredTitle: 'أحدث العقارات والعروض المميزة',
    featuredEmpty: 'أضف أول عمارة أو عرض تسويقي لتظهر هنا مباشرة',
    browseNow: 'تصفح الآن',
    aiCardTitle: 'المساعد العقاري الذكي',
    aiCardDesc: 'استعلم فوراً عن المتأخرين، ملخص التحصيل، العقود القريبة، وتنبيهات العدادات.',
    periodPerformance: 'أداء التحصيل (آخر 6 شهور)',
    topBuildings: 'أكثر العقارات نشاطاً وتحصيلاً',
    geoDistribution: 'توزيع العقارات على المحافظات',
    propertyStatus: 'حالة الوحدات والعروض',
    todayTasks: 'المهام اليوم',
    addTask: '+ إضافة مهمة',
    quickAccess: 'الوصول السريع للأقسام',
    allResultsEmpty: 'لا توجد نتائج مطابقة للبحث في سجلاتك.',
    langSwitchLabel: 'EN',
  },
  en: {
    brandName: 'AQARATI',
    brandTagline: 'Real Estate & Rental Management',
    dashboard: 'Dashboard',
    buildings: 'Properties',
    units: 'Units',
    tenants: 'Tenants & Clients',
    ledger: 'Collection Grid',
    meters: 'Meters',
    calendar: 'Financial Calendar',
    maintenance: 'Maintenance',
    marketing: 'Marketing & Listings',
    reports: 'Reports & Analytics',
    settings: 'Settings & Security',
    assistant: 'Smart Assistant',
    aiWorkforce: 'AI Workforce',
    aiWorkforceDesc: 'Manage 9 AI employees, permissions, escalation collection & execution logs',
    askAssistantCta: 'Ask Now',
    searchPlaceholder: 'Search property, tenant, unit, invoice...',
    notificationsTitle: 'Live Notifications',
    markAllRead: 'Mark all read',
    noNotifications: 'No active alerts right now — portfolio is up to date.',
    welcomePrefix: 'Welcome back,',
    heroSubtitle: 'Live snapshot of your properties, leases, and rent collections today',
    planTitle: 'Isolated Owner Workspace (Spark Free)',
    planSubtitle: 'Your data is strictly isolated per owner in Firebase',
    signOut: 'Sign Out',
    more: 'More',
    moreSections: 'More Sections',
    kpiCollected: 'Collected This Month',
    kpiTenants: 'Active Tenants',
    kpiAvailable: 'Vacant Units',
    kpiContracts: 'Active Leases',
    featuredTitle: 'Featured Properties & Listings',
    featuredEmpty: 'Add your first building or marketing listing to display it here',
    browseNow: 'Explore Now',
    aiCardTitle: 'Smart Property Assistant',
    aiCardDesc: 'Instant real-data answers for overdue rent, collections, leases & meters.',
    periodPerformance: 'Collection Performance (6 Months)',
    topBuildings: 'Most Active Properties',
    geoDistribution: 'Distribution by Governorate',
    propertyStatus: 'Units & Listings Status',
    todayTasks: "Today's Tasks",
    addTask: '+ Add task',
    quickAccess: 'Quick Access',
    allResultsEmpty: 'No matching records found in your account.',
    langSwitchLabel: 'عربي',
  },
} as const;

export type TranslationKeys = keyof typeof MESSAGES.ar;

interface I18nContextValue {
  lang: AppLang;
  isRtl: boolean;
  setLang: (next: AppLang) => void;
  toggleLang: () => void;
  t: (key: TranslationKeys) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'ar',
  isRtl: true,
  setLang: () => {},
  toggleLang: () => {},
  t: (k) => MESSAGES.ar[k],
});

function getInitialLang(): AppLang {
  if (typeof window === 'undefined') return 'ar';
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'en' ? 'en' : 'ar';
  } catch {
    return 'ar';
  }
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLang>(getInitialLang);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';
      document.documentElement.lang = lang === 'en' ? 'en' : 'ar-EG';
    }
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // ignore storage quota errors
    }
  }, [lang]);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      isRtl: lang === 'ar',
      setLang: setLangState,
      toggleLang: () => setLangState((prev) => (prev === 'ar' ? 'en' : 'ar')),
      t: (key) => MESSAGES[lang][key] || MESSAGES.ar[key],
    }),
    [lang]
  );

  return React.createElement(I18nContext.Provider, { value }, children);
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
