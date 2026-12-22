import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  AIEmployeeConfig,
  AIEmployeeId,
  AIExecutionLog,
  AppTab,
  ArchivedTenant,
  Building,
  Invoice,
  MaintenanceRequest,
  MarketingLead,
  MarketingListing,
  MessageLog,
  MeterReading,
  OwnerObligation,
  OwnerSettings,
  PeriodicTask,
  Tenant,
  Unit,
} from '../types';
import {
  AIConversationDraft,
  ExecutivePendingAction,
  ExecutivePortfolioContext,
  executeConfirmedExecutiveAction,
  getEmployeeTitle,
  processExecutiveCommand,
} from '../services/aiExecutiveEngine';
import { GeneratedReportArtifact } from '../utils/aiDocuments';
import { useI18n } from '../utils/i18n';

interface AssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  ownerId: string;
  settings: OwnerSettings | null;
  buildings: Building[];
  units?: Unit[];
  tenants: Tenant[];
  archivedTenants?: ArchivedTenant[];
  invoices: Invoice[];
  meterReadings: MeterReading[];
  maintenanceRequests: MaintenanceRequest[];
  obligations: OwnerObligation[];
  periodicTasks?: PeriodicTask[];
  marketingListings?: MarketingListing[];
  marketingLeads?: MarketingLead[];
  messageLogs?: MessageLog[];
  aiEmployees?: AIEmployeeConfig[];
  aiExecutionLogs?: AIExecutionLog[];
  prefilledCommand?: string;
  onConsumePrefilledCommand?: () => void;
  onNavigateTab?: (tab: AppTab) => void;
}

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  employeeId?: AIEmployeeId;
  extractedFields?: Record<string, string | number>;
  duplicateWarnings?: string[];
  pendingAction?: ExecutivePendingAction | null;
  actionStatus?: 'pending' | 'confirmed' | 'cancelled';
  generatedDocument?: GeneratedReportArtifact | null;
  handoffLinks?: Array<{ label: string; url: string }>;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const SUGGESTED_PROMPTS = [
  'مين ما دفعش الإيجار لحد دلوقتي؟',
  'ملخص التحصيل للشهر ده كام؟',
  'اعمل شيت إكسيل بالمتأخرين',
  'ابعت تذكير لكل المتأخرين',
  'ضيف عمارة برج النيل في المعادي',
  'هل في عقود هتنتهي قريب؟',
];

function downloadArtifactBlob(artifact: GeneratedReportArtifact) {
  const url = URL.createObjectURL(artifact.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const AssistantDrawer: React.FC<AssistantDrawerProps> = ({
  open,
  onClose,
  ownerId,
  settings,
  buildings,
  units = [],
  tenants,
  archivedTenants = [],
  invoices,
  meterReadings,
  maintenanceRequests,
  obligations,
  periodicTasks = [],
  marketingListings = [],
  marketingLeads = [],
  messageLogs = [],
  aiEmployees = [],
  aiExecutionLogs = [],
  prefilledCommand,
  onConsumePrefilledCommand,
  onNavigateTab,
}) => {
  const { lang } = useI18n();
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: 'welcome',
      role: 'assistant',
      employeeId: 'operations_manager',
      text: 'أهلاً بك في المدير التنفيذي «عقاراتي AI».\nوجّه لي أوامر نصية أو صوتية بالعربية أو العامية المصرية أو الإنجليزية: تسجيل عقار ومستأجر، تحصيل كاش أو جزئي، إيقاف أو إرسال تذكيرات، صيانة، مصروفات، أو توليد ملفات Excel / CSV / PDF من بياناتك الحقيقية.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [activeDraft, setActiveDraft] = useState<AIConversationDraft | null>(null);

  // Free Browser Web Speech API State
  const [speechLang, setSpeechLang] = useState<'ar-EG' | 'en-US'>('ar-EG');
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const executiveCtx = useMemo<ExecutivePortfolioContext>(
    () => ({
      ownerId,
      ownerName: settings?.name || 'المالك',
      currencyCode: settings?.currencyCode || 'EGP',
      settings,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      maintenanceRequests,
      obligations,
      periodicTasks,
      marketingListings,
      marketingLeads,
      messageLogs,
      aiEmployees,
      aiExecutionLogs,
    }),
    [
      ownerId,
      settings,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      maintenanceRequests,
      obligations,
      periodicTasks,
      marketingListings,
      marketingLeads,
      messageLogs,
      aiEmployees,
      aiExecutionLogs,
    ]
  );

  useEffect(() => {
    if (open && prefilledCommand && prefilledCommand.trim()) {
      setInput(prefilledCommand.trim());
      onConsumePrefilledCommand?.();
    }
  }, [open, prefilledCommand, onConsumePrefilledCommand]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    if (!open && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
    }
  }, [open]);

  const dispatchCommand = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || loading) return;

    setMessages((prev) => [
      ...prev,
      {
        id: `u_${Date.now()}`,
        role: 'user',
        text: clean,
      },
    ]);
    setLoading(true);
    setVoiceError('');

    try {
      const res = await processExecutiveCommand({
        rawMessage: clean,
        ctx: executiveCtx,
        activeDraft,
      });

      setActiveDraft(res.nextDraft ?? null);

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          employeeId: res.employeeId,
          extractedFields: res.extractedFields,
          duplicateWarnings: res.duplicateWarnings,
          pendingAction: res.pendingAction || null,
          actionStatus: res.pendingAction ? 'pending' : undefined,
          generatedDocument: res.generatedDocument || null,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          employeeId: 'operations_manager',
          text: err instanceof Error ? err.message : 'تعذر تنفيذ الأمر حالياً.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;
    const text = input.trim();
    setInput('');
    await dispatchCommand(text);
  };

  const handleToggleVoice = () => {
    setVoiceError('');
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRecCtor) {
      setVoiceError(
        'متصفحك الحالي لا يدعم ميزة التعرف الصوتي المجاني (Web Speech API). استخدم Chrome أو Edge أو اكتب الأمر نصياً.'
      );
      return;
    }

    try {
      const rec = new SpeechRecCtor();
      rec.lang = speechLang;
      rec.continuous = false;
      rec.interimResults = true;

      let finalCaptured = '';
      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalCaptured += `${piece} `;
          } else {
            interim += piece;
          }
        }
        setInterimTranscript(interim.trim());
        if (finalCaptured.trim()) {
          setInput((prev) => (prev ? `${prev.trim()} ${finalCaptured.trim()}` : finalCaptured.trim()));
        }
      };

      rec.onerror = (ev) => {
        setIsListening(false);
        setInterimTranscript('');
        if (ev?.error === 'not-allowed') {
          setVoiceError('تم رفض صلاحية الميكروفون. فعّل إذن الميكروفون من إعدادات المتصفح.');
        } else if (ev?.error !== 'aborted') {
          setVoiceError(`تعذر الالتقاط الصوتي (${ev?.error || 'خطأ غير متوقع'}). يمكنك الكتابة نصياً.`);
        }
      };

      rec.onend = () => {
        setIsListening(false);
        setInterimTranscript('');
      };

      recognitionRef.current = rec;
      rec.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      setVoiceError('تعذر بدء الميكروفون في هذا الجهاز.');
    }
  };

  const handleConfirmPendingAction = async (msgId: string, action: ExecutivePendingAction) => {
    setLoading(true);
    try {
      const res = await executeConfirmedExecutiveAction({
        action,
        ctx: executiveCtx,
      });

      setActiveDraft(null);
      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === msgId
            ? { ...m, actionStatus: res.success ? ('confirmed' as const) : ('cancelled' as const) }
            : m
        ),
        {
          id: `done_${Date.now()}`,
          role: 'assistant',
          employeeId: action.employeeId,
          text: res.summary,
          handoffLinks: res.handoffLinks.length > 0 ? res.handoffLinks : undefined,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `act_err_${Date.now()}`,
          role: 'assistant',
          employeeId: action.employeeId,
          text: err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelPendingAction = (msgId: string) => {
    setActiveDraft(null);
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, actionStatus: 'cancelled' } : m))
    );
  };

  if (!open) return null;

  const activeEmployeeCount =
    aiEmployees.length > 0 ? aiEmployees.filter((e) => e.enabled).length : 9;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex justify-end no-print">
      <div className="w-full sm:max-w-lg bg-[#0A1428] h-full flex flex-col border-r border-amber-400/20 shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-amber-400/20 flex items-center justify-between bg-[#081022]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F3DC93] to-[#C29422] text-[#060D1D] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-100 truncate">
                المدير التنفيذي «عقاراتي AI»
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                فريق من {activeEmployeeCount}/9 موظفاً مفعلين · تنفيذ مقيد بتأكيدك
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateTab('ai_workforce');
                }}
                className="h-8 px-2.5 rounded-lg border border-amber-400/30 bg-[#10203D] text-[11px] font-bold text-[#F3DC93] hover:bg-[#162C54] inline-flex items-center gap-1 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>الفريق</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Active Conversation Draft Context Bar */}
        {activeDraft && (
          <div className="px-4 py-2 bg-[#122444] border-b border-amber-400/25 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-amber-200 truncate">
              مسودة نشطة ({getEmployeeTitle(activeDraft.employeeId, lang)}) — أرسل التفاصيل أو «إلغاء»
            </span>
            <button
              type="button"
              onClick={() => setActiveDraft(null)}
              className="text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer shrink-0"
            >
              إنهاء المسودة
            </button>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#060D1D]">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.role === 'user' ? 'items-start' : 'items-end'}`}
            >
              {m.role === 'assistant' && m.employeeId && (
                <div className="mb-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#F3DC93]/90">
                  <Bot className="w-3 h-3 text-[#D4AF37]" />
                  <span>{getEmployeeTitle(m.employeeId, lang)}</span>
                </div>
              )}

              <div
                className={`max-w-[90%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed whitespace-pre-line ${
                  m.role === 'user'
                    ? 'bg-gradient-to-br from-[#E7C86E] to-[#C79B28] text-[#060D1D] font-semibold rounded-tr-xs'
                    : 'bg-[#0F1E38] border border-amber-400/20 text-slate-100 rounded-tl-xs'
                }`}
              >
                {m.text}
              </div>

              {/* Duplicate Warnings */}
              {m.duplicateWarnings && m.duplicateWarnings.length > 0 && (
                <div className="mt-1.5 max-w-[90%] rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
                  <span>{m.duplicateWarnings.join(' · ')}</span>
                </div>
              )}

              {/* Generated Excel / CSV / Printable PDF Artifact */}
              {m.generatedDocument && (
                <div className="mt-2 max-w-[92%] w-full rounded-2xl border border-emerald-400/35 bg-[#0E2434] p-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0 flex items-center gap-2">
                    <FileSpreadsheet className="w-5 h-5 text-emerald-300 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate" dir="ltr">
                        {m.generatedDocument.fileName}
                      </div>
                      <div className="text-[11px] text-emerald-200/80">
                        {m.generatedDocument.rowCount} سجل جاهز للتنزيل
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadArtifactBlob(m.generatedDocument!)}
                    className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تنزيل</span>
                  </button>
                </div>
              )}

              {/* WhatsApp / SMS Direct Handoff Links */}
              {m.handoffLinks && m.handoffLinks.length > 0 && (
                <div className="mt-2 max-w-[92%] w-full rounded-2xl border border-amber-400/30 bg-[#10203B] p-3 space-y-1.5">
                  <div className="text-[11px] font-bold text-[#F3DC93]">
                    روابط الإرسال المباشر الجاهزة (موثقة في السجل):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {m.handoffLinks.map((lnk, idx) => (
                      <a
                        key={`${lnk.url}_${idx}`}
                        href={lnk.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-8 px-2.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <span>{lnk.label}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Mandatory Confirmation Gate Card */}
              {m.pendingAction && m.actionStatus === 'pending' && (
                <div className="mt-2 max-w-[92%] w-full rounded-2xl border border-amber-400/40 bg-[#14233F] p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                    <ShieldAlert className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <span>بوابة تأكيد المالك قبل التعديل في قاعدة البيانات</span>
                  </div>
                  <div className="text-xs text-slate-200 font-medium">
                    {m.pendingAction.summaryArabic}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleConfirmPendingAction(m.id, m.pendingAction!)}
                      className="flex-1 h-9 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 cursor-pointer"
                    >
                      تأكيد التنفيذ
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleCancelPendingAction(m.id)}
                      className="h-9 px-3 rounded-xl border border-slate-700 bg-[#0A152B] text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}

              {m.actionStatus === 'confirmed' && (
                <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>تم التنفيذ والتوثيق في سجل العمليات</span>
                </div>
              )}
              {m.actionStatus === 'cancelled' && (
                <div className="mt-1 text-[11px] font-semibold text-slate-500">
                  تم إلغاء العملية أو إيقافها.
                </div>
              )}
            </div>
          ))}
          {loading && (
            <div className="text-xs text-amber-200/80 text-center py-2">
              جاري التحليل والتنفيذ عبر فريق عقاراتي AI...
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Quick Prompts */}
        <div className="px-4 py-2 border-t border-amber-400/15 bg-[#091326] flex items-center gap-1.5 overflow-x-auto">
          {SUGGESTED_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => dispatchCommand(q)}
              className="px-2.5 py-1.5 rounded-lg bg-[#101F3A] border border-amber-400/20 hover:border-amber-400/45 text-[11px] font-semibold text-amber-100 whitespace-nowrap cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Voice Status / Live Transcript / Errors */}
        {(isListening || interimTranscript || voiceError) && (
          <div className="px-4 py-2 bg-[#112242] border-t border-amber-400/20 text-[11px]">
            {isListening && (
              <div className="text-emerald-300 font-bold flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>
                  جاري الاستماع ({speechLang === 'ar-EG' ? 'العربية/المصرية' : 'English'})...
                  {interimTranscript ? ` «${interimTranscript}»` : ''}
                </span>
              </div>
            )}
            {voiceError && <div className="text-rose-300 font-semibold">{voiceError}</div>}
          </div>
        )}

        {/* Input Bar with Real Web Speech API Microphone */}
        <form
          onSubmit={handleSendText}
          className="p-3.5 border-t border-amber-400/20 bg-[#081022] flex items-center gap-2"
        >
          <button
            type="button"
            onClick={() => setSpeechLang((prev) => (prev === 'ar-EG' ? 'en-US' : 'ar-EG'))}
            title="لغة الإدخال الصوتي"
            className="h-11 px-2.5 rounded-xl border border-amber-400/25 bg-[#0F1D36] text-[11px] font-bold text-amber-200 hover:border-amber-300/60 shrink-0 cursor-pointer"
          >
            {speechLang === 'ar-EG' ? 'عربي' : 'EN'}
          </button>

          <button
            type="button"
            onClick={handleToggleVoice}
            title={isListening ? 'إيقاف الميكروفون' : 'إدخال صوتي مجاني (Web Speech)'}
            className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 border transition-colors cursor-pointer ${
              isListening
                ? 'border-rose-400 bg-rose-600 text-white animate-pulse'
                : 'border-amber-400/30 bg-[#0F1D36] text-[#F3DC93] hover:bg-[#172C52]'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="وجّه أمراً صوتياً أو نصياً (عربي / مصري / English)..."
            className="flex-1 h-11 px-3.5 rounded-xl aq-input text-sm"
          />

          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="h-11 px-4 rounded-xl aq-btn-gold disabled:opacity-50 flex items-center justify-center cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
