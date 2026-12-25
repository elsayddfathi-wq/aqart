import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Play, Sparkles, Wifi, WifiOff } from 'lucide-react';
import { AiText } from './AiText';
import {
  AIEmployeeConfig,
  AIEmployeeId,
  Building,
  Invoice,
  MaintenanceRequest,
  MarketingListing,
  OwnerObligation,
  OwnerSettings,
  Tenant,
  Unit,
} from '../types';
import { aiChatStream, aiHealth } from '../services/aiBackend';
import { buildPortfolioContext, PortfolioData } from '../services/aiTools';
import { createAIExecutionLog } from '../services/firestoreService';

interface AIWorkforceLiveProps {
  ownerId: string;
  ownerName: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  maintenanceRequests: MaintenanceRequest[];
  obligations: OwnerObligation[];
  marketingListings: MarketingListing[];
  aiEmployees: AIEmployeeConfig[];
}

interface RoleDefinition {
  id: AIEmployeeId;
  title: string;
  subtitle: string;
  prompt: string;
  needsAccount?: string;
}

const ROLES: RoleDefinition[] = [
  {
    id: 'operations_manager',
    title: 'المدير التنفيذي',
    subtitle: 'ملخص تنفيذي للمحفظة + أهم 3 خطوات الأسبوع ده',
    prompt: 'اعمل لي الملخص التنفيذي للمحفظة دلوقتي.',
  },
  {
    id: 'financial_manager',
    title: 'المحاسب',
    subtitle: 'تحليل التحصيل والمتأخرات بأرقامك الحقيقية',
    prompt: 'حلّل التحصيل والمتأخرات دلوقتي.',
  },
  {
    id: 'collection_manager',
    title: 'مسؤول التحصيل',
    subtitle: 'قائمة أولويات المتأخرين + رسالة تذكير لكل واحد',
    prompt: 'جهّز قائمة التحصيل ورسالة لكل متأخر.',
  },
  {
    id: 'maintenance_manager',
    title: 'مدير الصيانة',
    subtitle: 'ترتيب طلبات الصيانة بالأولوية وتقدير التكلفة',
    prompt: 'رتّب طلبات الصيانة بالأولوية.',
  },
  {
    id: 'property_manager',
    title: 'مسؤول التأجير',
    subtitle: 'خطة تأجير للوحدات الشاغرة',
    prompt: 'اعمل خطة تأجير للوحدات الشاغرة.',
  },
  {
    id: 'contract_manager',
    title: 'مدير العقود',
    subtitle: 'العقود المنتهية أو القريبة من الانتهاء',
    prompt: 'راجع العقود اللي بتنتهي قريب.',
  },
  {
    id: 'communication_manager',
    title: 'مسؤول التواصل',
    subtitle: 'نصوص رسائل واتساب جاهزة للنسخ',
    prompt: 'جهّز رسائل التواصل الجاهزة.',
    needsAccount: 'الإرسال الفعلي عبر واتساب/SMS يحتاج ربط حساب إرسال — النصوص هنا جاهزة للنسخ فقط.',
  },
];

export const AIWorkforceLive: React.FC<AIWorkforceLiveProps> = ({
  ownerId,
  ownerName,
  settings,
  buildings,
  units,
  tenants,
  invoices,
  maintenanceRequests,
  obligations,
  marketingListings,
  aiEmployees,
}) => {
  const [health, setHealth] = useState<{ ok: boolean; model: string; note: string }>({
    ok: false,
    model: '',
    note: 'جاري فحص الاتصال بالخادم...',
  });
  const [running, setRunning] = useState<AIEmployeeId | ''>('');
  const [outputs, setOutputs] = useState<Record<string, { text: string; at: string; ok: boolean }>>({});

  const portfolio = useMemo<PortfolioData>(
    () => ({
      ownerId,
      ownerName,
      settings,
      buildings,
      units,
      tenants,
      invoices,
      maintenanceRequests,
      obligations,
      marketingListings,
    }),
    [ownerId, ownerName, settings, buildings, units, tenants, invoices, maintenanceRequests, obligations, marketingListings]
  );

  useEffect(() => {
    let cancelled = false;
    aiHealth()
      .then((res) => {
        if (cancelled) return;
        setHealth({
          ok: Boolean(res.geminiKeyConfigured && res.model),
          model: res.model,
          note: res.geminiKeyConfigured
            ? `متصل بالموديل ${res.model}`
            : 'الخادم شغال بس مفتاح الموديل مش مضبوط',
        });
      })
      .catch(() => {
        if (cancelled) return;
        setHealth({ ok: false, model: '', note: 'الخادم مش متاح دلوقتي — جرّب بعد شوية' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runRole = useCallback(
    async (role: RoleDefinition) => {
      setRunning(role.id);
      const employeeDoc = aiEmployees.find((e) => e.employeeId === role.id);
      const atLabel = new Date().toLocaleTimeString('ar-EG-u-nu-latn', { numberingSystem: 'latn' });
      let streamed = '';
      setOutputs((prev) => ({
        ...prev,
        [role.id]: { text: 'جاري التحليل...', at: atLabel, ok: true },
      }));
      try {
        const result = await aiChatStream({
          mode: 'role',
          roleId: role.id,
          messages: [{ role: 'user', text: role.prompt }],
          context: buildPortfolioContext(portfolio, { full: true }),
          onDelta: (chunk) => {
            streamed += chunk;
            setOutputs((prev) => ({
              ...prev,
              [role.id]: { text: streamed, at: atLabel, ok: true },
            }));
          },
        });
        const text = (streamed || result.reply).trim() || 'الموديل رجع رد فاضي. جرّب تاني.';
        setOutputs((prev) => ({
          ...prev,
          [role.id]: { text, at: atLabel, ok: true },
        }));
        await createAIExecutionLog({
          ownerId,
          employeeId: role.id,
          commandText: role.prompt,
          actionType: 'role_analysis',
          entityType: 'ai_workforce',
          entityId: role.id,
          status: 'completed',
          summary: text.slice(0, 400),
          approvalRequired: false,
          employeeDoc,
        }).catch((logErr) => {
          console.warn('[AIWorkforceLive] execution log failed:', logErr);
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'تعذر تشغيل الدور.';
        setOutputs((prev) => ({
          ...prev,
          [role.id]: { text: message, at: atLabel, ok: false },
        }));
      } finally {
        setRunning('');
      }
    },
    [aiEmployees, ownerId, portfolio]
  );

  return (
    <section className="aq-card p-4 sm:p-5 space-y-4" dir="rtl">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#F3DC93] to-[#C29422] text-[#060D1D] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold font-display text-white flex items-center gap-2">
              <span className="aq-section-index">01</span>
              <span>فريق الذكاء الاصطناعي (7 أدوار Gemini)</span>
            </h2>
            <p className="text-[13px] text-slate-400 mt-0.5">
              كل دور يعمل على <span dir="ltr" className="font-mono text-slate-300">gemini-2.5-flash</span> ببث فوري ويقرأ بياناتك الحقيقية فقط.
            </p>
          </div>
        </div>
        <div
          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold border ${
            health.ok
              ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-400/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          {health.ok ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          <span>{health.note}</span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {ROLES.map((role) => {
          const output = outputs[role.id];
          const isRunning = running === role.id;
          return (
            <div key={role.id} className="rounded-2xl border border-amber-400/20 bg-[#0C1930] p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-slate-100">{role.title}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{role.subtitle}</div>
                </div>
                <button
                  type="button"
                  disabled={Boolean(running) || !health.ok}
                  onClick={() => void runRole(role)}
                  className="h-8 px-3 rounded-lg aq-btn-gold text-[11px] font-bold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0 cursor-pointer"
                >
                  {isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isRunning ? 'بيشتغل' : 'شغّل'}</span>
                </button>
              </div>

              {role.needsAccount && (
                <div className="rounded-lg border border-amber-400/25 bg-amber-500/5 px-2.5 py-1.5 text-[10px] text-amber-200/90 leading-relaxed">
                  {role.needsAccount}
                </div>
              )}

              {output ? (
                <div
                  className={`rounded-xl border p-2.5 text-[11px] sm:text-xs leading-relaxed whitespace-pre-line ${
                    output.ok
                      ? 'border-slate-700 bg-[#081226] text-slate-200'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-1 text-[10px] font-bold text-slate-400">
                    {output.ok ? <CheckCircle2 className="w-3 h-3 text-emerald-400" /> : <AlertTriangle className="w-3 h-3" />}
                    <span>آخر تشغيل {output.at}</span>
                  </div>
                  <AiText text={output.text} />
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-700 px-2.5 py-3 text-[11px] text-slate-500 text-center">
                  اضغط «شغّل» عشان الموديل يقرأ بياناتك ويطلع النتيجة
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-[10px] text-slate-500 leading-relaxed">
        ملاحظة أمانة: التنبيهات والأرقام المحسوبة تحت (الإشغال، التحصيل، العقود) حسابات مباشرة من قاعدة بياناتك وليست ردود موديل.
        الإرسال الفعلي على واتساب أو SMS أو الإشعارات (Push) لسه محتاج ربط حسابات إرسال، ومش بيحصل تلقائياً.
      </p>
    </section>
  );
};
