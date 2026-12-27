import React from 'react';
import { ArrowRight, Mail, ShieldCheck } from 'lucide-react';
import { AqaratiLogo } from './AqaratiLogo';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '../utils/contact';

export type LegalKind = 'privacy' | 'terms';

interface LegalPageProps {
  kind: LegalKind;
}

const PRIVACY_SECTIONS: { title: string; body: string[] }[] = [
  {
    title: 'ما نجمعه',
    body: [
      'بيانات حسابك: بريد Google واسم العرض عند تسجيل الدخول، لتحديد مساحة عملك وحدها.',
      'بيانات العمل التي تُدخلها بنفسك: العمارات، الوحدات، المستأجرون، العقود، الفواتير، المدفوعات، العدادات والصيانة.',
      'بيانات التواصل مع المستأجرين التي تكتبها (الاسم والهاتف) لإنشاء روابط الدفع والتنبيهات.',
    ],
  },
  {
    title: 'لماذا نستخدمها',
    body: [
      'لتشغيل التطبيق فقط: عرض لوحة التحكم، إصدار الفواتير، حساب المتأخرات، وتوليد روابط الدفع والتقارير.',
      'لا نبيع بياناتك ولا نشاركها مع جهات إعلانية. لا نستخدم بيانات مستأجريك لأي غرض غير تشغيل حسابك.',
    ],
  },
  {
    title: 'أين تُحفظ',
    body: [
      'تُحفظ البيانات في قاعدة بيانات Google Cloud (Firebase) المرتبطة بحسابك، ولكل مالك مساحة معزولة بقواعد أمان تمنع أي مالك آخر من قراءة بياناتك.',
      'الملفات التي ترفعها (صور البطاقات، العقود، إيصالات الدفع) تُحفظ في مساحة التخزين الخاصة بالمشروع نفسه.',
    ],
  },
  {
    title: 'الصفحات العامة',
    body: [
      'روابط الدفع وصفحات المستأجر تعمل بدون تسجيل دخول، وتعرض فقط ما يلزم للسداد: اسم المستأجر، الوحدة، المبلغ، وحساب الاستلام الذي أدخلته.',
      'إعلانات الوحدات في صفحة البحث العام تعرض بيانات الوحدة والسعر ووسيلة التواصل التي يضعها المعلن، وتظهر فقط إذا نشرتها بنفسك.',
    ],
  },
  {
    title: 'حذف البيانات',
    body: [
      'يمكنك حذف عماراتك ووحداتك ومستأجريك من داخل التطبيق في أي وقت.',
      'لحذف الحساب وكل بياناته نهائياً، راسلنا من البريد المسجّل في التطبيق على عنوان الدعم أدناه وسنحذفها.',
    ],
  },
];

const TERMS_SECTIONS: { title: string; body: string[] }[] = [
  {
    title: 'طبيعة الخدمة',
    body: [
      '«عقاراتي» أداة لإدارة الأملاك والإيجارات: تنظيم العمارات والوحدات والمستأجرين، إصدار الفواتير، متابعة التحصيل، والتقارير.',
      'التطبيق ليس جهة تحصيل ولا وسيطاً مالياً ولا جهة استشارية قانونية أو ضريبية. التحويلات تحدث مباشرة بين المستأجر وحساب الاستلام الذي تضعه أنت.',
    ],
  },
  {
    title: 'مسؤوليتك',
    body: [
      'أنت مسؤول عن صحة البيانات التي تُدخلها (أسماء المستأجرين، أرقام الهواتف، المبالغ، تواريخ العقود، وحسابات الاستلام).',
      'أنت مسؤول عن إخطار مستأجريك ومتابعتهم، وعن الالتزام بالقوانين المعمول بها في التعاقد والإيجار والإعلان عن الوحدات.',
      'لا تنشر وحدة لا تملك حق تأجيرها أو الإعلان عنها.',
    ],
  },
  {
    title: 'الحساب والأمان',
    body: [
      'الدخول عبر حساب Google. أنت مسؤول عن الحفاظ على أمان حسابك، وأي نشاط يتم من خلاله يُعد صادراً عنك.',
      'لا تشارك رابط الدفع أو كود المرجع الخاص بمستأجر مع شخص آخر.',
    ],
  },
  {
    title: 'الاستخدام المقبول',
    body: [
      'يُمنع استخدام التطبيق في أي غرض مخالف للقانون، أو لإرسال رسائل مزعجة للمستأجرين، أو لمحاولة الوصول إلى بيانات مالك آخر.',
    ],
  },
  {
    title: 'التغييرات والتوفر',
    body: [
      'قد نضيف مزايا أو نعدّل التطبيق لتحسينه، وسنحدّث هذه الصفحة عند تغيير جوهري.',
      'الخدمة تُقدَّم كما هي، وقد تتوقف مؤقتاً للصيانة أو لأسباب خارجة عن إرادتنا.',
    ],
  },
];

/**
 * صفحتا الخصوصية والشروط — بنفس هوية التطبيق (كحلي وذهبي)، بلا أي عناصر تسويقية.
 */
export const LegalPage: React.FC<LegalPageProps> = ({ kind }) => {
  const isPrivacy = kind === 'privacy';
  const sections = isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS;

  return (
    <div dir="rtl" className="min-h-screen bg-[#060D1D] text-slate-100">
      <div className="max-w-3xl mx-auto p-5 sm:p-8 space-y-6">
        <div className="flex items-center justify-between gap-3 border-b border-[rgba(212,175,55,0.2)] pb-4">
          <AqaratiLogo size="sm" subtitle="عقاراتي — إدارة الأملاك والإيجارات" />
          <a
            href="/"
            className="min-h-[40px] px-3.5 rounded-xl border border-[rgba(212,175,55,0.35)] bg-[#081224] text-[12.5px] font-bold text-[#F3DC93] inline-flex items-center gap-1.5"
          >
            <ArrowRight className="w-4 h-4" />
            <span>الرئيسية</span>
          </a>
        </div>

        <header className="space-y-2">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            {isPrivacy ? 'سياسة الخصوصية' : 'شروط الاستخدام'}
          </h1>
          <p className="text-[13px] text-slate-400">آخر تحديث: ديسمبر 2026</p>
        </header>

        <div className="space-y-4">
          {sections.map((section, idx) => (
            <section key={section.title} className="aq-card rounded-2xl p-4 sm:p-5 space-y-2">
              <h2 className="text-sm font-bold text-[#F3DC93] flex items-center gap-2">
                <span className="aq-section-index">{String(idx + 1).padStart(2, '0')}</span>
                <span>{section.title}</span>
              </h2>
              {section.body.map((line) => (
                <p key={line} className="text-[13px] text-slate-300 leading-relaxed">
                  {line}
                </p>
              ))}
            </section>
          ))}
        </div>

        <section className="aq-card-gold rounded-2xl p-4 sm:p-5 space-y-2">
          <h2 className="text-sm font-bold text-[#F3DC93] flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#D4AF37]" />
            <span>التواصل والدعم</span>
          </h2>
          <p className="text-[13px] text-slate-300 leading-relaxed">
            لأي سؤال عن بياناتك أو حسابك، راسلنا على{' '}
            <a href={SUPPORT_MAILTO} className="text-[#F3DC93] underline underline-offset-4" dir="ltr">
              {SUPPORT_EMAIL}
            </a>
          </p>
          <p className="text-[12.5px] text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              {isPrivacy
                ? 'بياناتك محفوظة في حسابك ولا يراها مالك آخر.'
                : 'باستخدامك التطبيق فأنت توافق على هذه الشروط.'}
            </span>
          </p>
        </section>

        <nav className="flex flex-wrap items-center gap-4 text-[12.5px] text-slate-400 pb-6">
          <a href={isPrivacy ? '/terms' : '/privacy'} className="underline underline-offset-4">
            {isPrivacy ? 'شروط الاستخدام' : 'سياسة الخصوصية'}
          </a>
          <a href="/search" className="underline underline-offset-4">
            تصفح الوحدات المعروضة
          </a>
        </nav>
      </div>
    </div>
  );
};
