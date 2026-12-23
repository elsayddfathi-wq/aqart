import { AdPackage, ListingKind, ListingPurpose, OrgRole, PublisherKind } from './types';

/** Egypt defaults. Every listing stores them, so a second country is a config change. */
export const DEFAULT_LOCALE = {
  country: 'مصر',
  countryCode: 'EG',
  currency: 'EGP',
  currencyLabel: 'ج.م',
  areaUnit: 'm2',
  areaUnitLabel: 'م²',
  language: 'ar',
  timezone: 'Africa/Cairo',
  phoneFormat: '+20 1X XXX XXXX',
  phonePrefix: '+20',
  addressFormat: 'governorate → city → district → street',
} as const;

export const PLATFORM_NAME = 'عقاراتي';
export const PLATFORM_TAGLINE = 'منصة العقارات';

export const AREA_UNITS: Record<string, string> = {
  m2: 'م²',
  ft2: 'قدم²',
  feddan: 'فدان',
};

export const GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'القليوبية', 'الشرقية', 'الدقهلية', 'البحيرة',
  'المنوفية', 'الغربية', 'كفر الشيخ', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس',
  'شمال سيناء', 'جنوب سيناء', 'الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'سوهاج',
  'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر', 'الوادي الجديد', 'مطروح',
];

export const KIND_LABELS: Record<ListingKind, string> = {
  apartment: 'شقة',
  studio: 'استوديو',
  villa: 'فيلا',
  chalet: 'شاليه',
  office: 'مكتب',
  shop: 'محل',
  warehouse: 'مخزن',
  land: 'أرض',
};

export const PURPOSE_LABELS: Record<ListingPurpose, string> = {
  rent: 'للإيجار',
  sale: 'للبيع',
};

export const PUBLISHER_LABELS: Record<PublisherKind, string> = {
  owner: 'مالك',
  broker: 'وسيط',
  company: 'شركة',
};

export const ROLE_LABELS: Record<OrgRole, string> = {
  owner: 'مالك الحساب',
  manager: 'مدير',
  broker: 'وسيط',
};

export const ORG_TYPE_LABELS = {
  owner: 'حساب مالك',
  broker: 'مكتب وساطة',
  company: 'شركة عقارات',
} as const;

/** Ad packages. Prices are real numbers he can change; nothing is charged yet (no gateway). */
export const AD_PACKAGES: AdPackage[] = [
  {
    id: 'boost_7',
    label: 'تثبيت ٧ أيام',
    days: 7,
    price: 150,
    reach: 'أعلى نتائج الحي لمدة أسبوع',
    perks: ['ترتيب أول في البحث', 'شارة «مميز»', 'ظهور في صفحة البحث الرئيسية'],
  },
  {
    id: 'boost_30',
    label: 'تثبيت ٣٠ يوم',
    days: 30,
    price: 450,
    reach: 'شهر كامل في المقدمة',
    perks: ['كل مزايا التثبيت', '٣ مرات ظهور في «وحدات مختارة»', 'تقرير مشاهدات أسبوعي'],
  },
  {
    id: 'district_7',
    label: 'ظهور أول في حي',
    days: 7,
    price: 300,
    reach: 'المركز الأول لكل باحث في حيك',
    perks: ['تثبيت في الحي المختار', 'شارة «الأكثر مشاهدة»', 'أولوية في نتائج الفلترة'],
  },
];

export const FREE_LINE = [
  'نشر الوحدات بلا حد أقصى',
  'البحث والتصفح بدون حساب',
  'إدارة الأملاك والتحصيل والعدادات',
  'صفحة المستأجر ورفع الإيصالات',
  'شارة «موثّق» بعد التحقق',
  '٣ صور ووصف كامل لكل وحدة',
];

export const PAID_LINE = [
  'تثبيت الإعلان أعلى النتائج',
  'الظهور الأول في حي بعينه',
  'شارة «مميز» في كل النتائج',
  'حملات ميتا وتيك توك وسناب (المرحلة ٢)',
];

export const PAYMENTS_ENABLED = false;

export const PAYMENT_NOTE =
  'الشحن بالفيزا أو المحفظة هيفتح أول ما بوابة الدفع تطلع. لحد ساعتها الشحن بيتم يدوي من فريق عقاراتي، والرصيد بيتحسب هنا.';
