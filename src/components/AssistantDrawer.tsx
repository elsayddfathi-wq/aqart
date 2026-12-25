import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  Mic,
  MicOff,
  Radio,
  Send,
  ShieldAlert,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AiText } from './AiText';
import {
  AIEmployeeConfig,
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
import { aiChatStream, aiTranscribe, AI_BACKEND_URL, WireMessage } from '../services/aiBackend';
import {
  buildPortfolioContext,
  describeToolCall,
  executeTool,
  isWriteTool,
  PortfolioData,
  ToolRunResult,
} from '../services/aiTools';
import { AiToolCall } from '../services/aiBackend';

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

interface ToolChip {
  summary: string;
  ok: boolean;
}

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools?: ToolChip[];
  pendingCall?: AiToolCall | null;
  actionStatus?: 'pending' | 'confirmed' | 'cancelled';
  model?: string;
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
  'مين ما دفعش الإيجار الشهر ده؟',
  'ملخص المحفظة عندي',
  'الوحدات الشاغرة',
  'ضيف عمارة برج النيل في المعادي',
  'إضافة مستأجر على وحدة شاغرة',
];

function downloadDuesCsv(rows: Array<{ tenant: string; unit: string; month: string; remaining: number }>) {
  const header = ['المستأجر', 'الوحدة', 'الشهر', 'المتبقي'];
  const lines = [header.join(',')].concat(
    rows.map((r) => [r.tenant, r.unit, r.month, String(r.remaining)].map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
  );
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aqarati-dues-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function speakArabic(text: string, enabled: boolean) {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const clean = text
    .replace(/[*_#`>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
  if (!clean) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'ar-EG';
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  } catch {
    /* ignore */
  }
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
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'أهلاً يا فندم. أنا مساعد «عقاراتي» الذكي، متوصل بموديل حقيقي وببياناتك على الحساب.\nاسألني بالعربي أو بالصوت: «مين المتأخرين؟» · «ملخص الشهر» · «ضيف عمارة جديدة» · «إضافة مستأجر على وحدة فاضية».\nأي تعديل في البيانات لازم يتأكد منك الأول قبل التنفيذ.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [voiceOut, setVoiceOut] = useState(true);
  const [backendNote, setBackendNote] = useState('');

  const [speechLang, setSpeechLang] = useState<'ar-EG' | 'en-US'>('ar-EG');
  const [isListening, setIsListening] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState('');

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const wireRef = useRef<WireMessage[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const portfolio = useMemo<PortfolioData>(
    () => ({
      ownerId,
      ownerName: settings?.name || 'المالك',
      settings,
      buildings,
      units,
      tenants,
      invoices,
      meterReadings,
      maintenanceRequests,
      obligations,
      periodicTasks,
      marketingListings,
      messageLogs,
    }),
    [
      ownerId,
      settings,
      buildings,
      units,
      tenants,
      invoices,
      meterReadings,
      maintenanceRequests,
      obligations,
      periodicTasks,
      marketingListings,
      messageLogs,
    ]
  );

  const duesRows = useMemo(
    () =>
      invoices
        .filter((inv) => inv.amount - inv.paidAmount > 0)
        .map((inv) => ({
          tenant: inv.tenantName,
          unit: inv.unitLabel,
          month: inv.monthKey,
          remaining: Math.max(0, Math.round(inv.amount - inv.paidAmount)),
        }))
        .sort((a, b) => b.remaining - a.remaining),
    [invoices]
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
    if (!open) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        try {
          recorderRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      setIsListening(false);
      setIsRecording(false);
    }
  }, [open]);

  const patchMessage = (id: string, patch: Partial<ChatItem>) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const appendAssistant = (text: string, model?: string) => {
    setMessages((prev) => [
      ...prev,
      { id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, role: 'assistant', text, model },
    ]);
  };

  const addToolChip = (id: string, chip: ToolChip) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, tools: [...(m.tools || []), chip] } : m))
    );
  };

  /** Runs the model <-> tools loop streaming words progressively as they arrive. */
  const runModelLoop = async (messageId: string) => {
    for (let step = 0; step < 5; step += 1) {
      let streamed = '';
      let result;
      try {
        result = await aiChatStream({
          messages: wireRef.current,
          mode: 'assistant',
          context: buildPortfolioContext(portfolio),
          onDelta: (chunk) => {
            streamed += chunk;
            patchMessage(messageId, { text: streamed });
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر الوصول لخدمة الذكاء الاصطناعي.';
        setBackendNote(msg);
        patchMessage(messageId, {
          text:
            streamed.trim() ||
            'مش قادر أوصل لخدمة الذكاء الاصطناعي دلوقتي. اتأكد من الاتصال وحاول تاني، أو افتح صفحة الفريق لمتابعة الحالة.',
        });
        setLoading(false);
        return;
      }

      if (result.toolCalls.length > 0) {
        const writeCall = result.toolCalls.find((call) => isWriteTool(call.name));
        const readCalls = result.toolCalls.filter((call) => !isWriteTool(call.name));

        for (const call of readCalls) {
          const outcome: ToolRunResult = await executeTool(call, portfolio);
          wireRef.current.push({ role: 'tool', toolName: call.name, toolResult: outcome.result });
          addToolChip(messageId, { summary: outcome.summary, ok: outcome.ok });
        }

        if (writeCall) {
          patchMessage(messageId, {
            text: streamed.trim() || 'محتاج تأكيدك قبل تنفيذ العملية:',
            pendingCall: writeCall,
            actionStatus: 'pending',
            model: result.model,
          });
          setLoading(false);
          return;
        }
        continue;
      }

      const reply = (streamed || result.reply).trim() || 'تمام، خلصت.';
      wireRef.current.push({ role: 'assistant', text: reply });
      patchMessage(messageId, { text: reply, model: result.model });
      speakArabic(reply, voiceOut);
      setLoading(false);
      return;
    }

    patchMessage(messageId, {
      text: 'الطلب محتاج تفصيل أكتر. جرّب تصيغه أبسط أو على خطوة واحدة.',
    });
    setLoading(false);
  };

  const dispatchCommand = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || loading) return;

    const messageId = `a_${Date.now()}`;
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text: clean }]);
    setMessages((prev) => [...prev, { id: messageId, role: 'assistant', text: 'بفكر...' }]);
    wireRef.current.push({ role: 'user', text: clean });
    setLoading(true);
    setVoiceError('');
    setBackendNote('');
    await runModelLoop(messageId);
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;
    const text = input.trim();
    setInput('');
    await dispatchCommand(text);
  };

  const handleConfirmPendingAction = async (messageId: string, call: AiToolCall) => {
    setLoading(true);
    const outcome = await executeTool(call, portfolio);
    wireRef.current.push({ role: 'tool', toolName: call.name, toolResult: outcome.result });
    addToolChip(messageId, { summary: outcome.summary, ok: outcome.ok });
    patchMessage(messageId, { pendingCall: null, actionStatus: 'confirmed' });
    await runModelLoop(messageId);
  };

  const handleCancelPendingAction = (messageId: string) => {
    const message = messages.find((m) => m.id === messageId);
    const call = message?.pendingCall;
    if (call) {
      wireRef.current.push({
        role: 'tool',
        toolName: call.name,
        toolResult: { cancelled: true, note: 'المالك رفض تنفيذ الإجراء' },
      });
    }
    patchMessage(messageId, { pendingCall: null, actionStatus: 'cancelled' });
    appendAssistant('تمام، لغيت الإجراء. محصلش أي تغيير في البيانات.');
  };

  // ------------------------------------------------------------- voice input
  const stopRecognition = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    setIsListening(false);
  };

  const startServerRecording = async () => {
    setVoiceError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no_media');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recorderChunksRef.current = [];
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) recorderChunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setIsRecording(false);
        const blob = new Blob(recorderChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (!blob.size) {
          setVoiceError('التسجيل فاضي. جرّب تاني.');
          return;
        }
        setLoading(true);
        try {
          const transcript = await aiTranscribe(blob);
          if (transcript) {
            setInput(transcript);
            await dispatchCommand(transcript);
          } else {
            setVoiceError('مسمعتش كلام واضح في التسجيل.');
          }
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : 'تعذر تفريغ التسجيل.');
        } finally {
          setLoading(false);
        }
      };
      recorder.start();
      recorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      setVoiceError('الميكروفون غير متاح في هذا المتصفح. اكتب الطلب نصياً.');
      setIsRecording(false);
    }
  };

  const handleToggleVoice = () => {
    setVoiceError('');
    if (isRecording && recorderRef.current) {
      try {
        recorderRef.current.stop();
      } catch {
        /* ignore */
      }
      return;
    }
    if (isListening) {
      stopRecognition();
      return;
    }

    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRecCtor) {
      void startServerRecording();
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
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalCaptured += `${piece} `;
          else interim += piece;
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
          setVoiceError('تم رفض صلاحية الميكروفون. فعّل الإذن من إعدادات المتصفح أو استخدم التسجيل عبر الخادم.');
        } else if (ev?.error === 'network' || ev?.error === 'service-not-allowed') {
          setVoiceError('التعرف الصوتي في المتصفح غير متاح هنا. جرّب زرار «تسجيل عبر الخادم».');
        } else if (ev?.error !== 'aborted') {
          setVoiceError(`تعذر الالتقاط الصوتي (${ev?.error || 'خطأ غير متوقع'}).`);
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
      void startServerRecording();
    }
  };

  if (!open) return null;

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
              <h2 className="text-sm font-bold text-slate-100 truncate">مساعد عقاراتي الذكي</h2>
              <p className="text-[13px] text-slate-400 truncate">
                gemini-2.5-flash · بث فوري · بياناتك من حسابك
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setVoiceOut((prev) => !prev)}
              aria-label={voiceOut ? 'إيقاف الرد الصوتي' : 'تشغيل الرد الصوتي'}
              title={voiceOut ? 'إيقاف الرد الصوتي' : 'تشغيل الرد الصوتي'}
              className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-amber-400/30 bg-[#10203D] text-[13px] font-bold text-[#F3DC93] hover:bg-[#162C54] inline-flex items-center justify-center cursor-pointer"
            >
              {voiceOut ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => downloadDuesCsv(duesRows)}
              aria-label="تصدير المتأخرات CSV"
              title="تصدير المتأخرات CSV"
              className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-amber-400/30 bg-[#10203D] text-[13px] font-bold text-[#F3DC93] hover:bg-[#162C54] inline-flex items-center justify-center cursor-pointer"
            >
              <Download className="w-4 h-4" />
            </button>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateTab('ai_workforce');
                }}
                className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-amber-400/30 bg-[#10203D] text-[13px] font-bold text-[#F3DC93] hover:bg-[#162C54] inline-flex items-center gap-1 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>الفريق</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المساعد"
              className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {backendNote && (
          <div className="px-4 py-2 bg-rose-950/60 border-b border-rose-500/30 text-[11px] text-rose-200 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{backendNote}</span>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#060D1D]">
          {messages.map((m) => (
            <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-start' : 'items-end'}`}>
              {m.role === 'assistant' && (
                <div className="mb-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#F3DC93]/90">
                  <Bot className="w-3 h-3 text-[#D4AF37]" />
                  <span>مساعد عقاراتي</span>
                  {m.model ? <span className="text-slate-500 font-normal">· {m.model}</span> : null}
                </div>
              )}

              <div
                className={`max-w-[90%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed whitespace-pre-line ${
                  m.role === 'user'
                    ? 'bg-gradient-to-br from-[#E7C86E] to-[#C79B28] text-[#060D1D] font-semibold rounded-tr-xs'
                    : 'bg-[#0F1E38] border border-amber-400/20 text-slate-100 rounded-tl-xs'
                }`}
              >
                <AiText text={m.text} />
              </div>

              {m.tools && m.tools.length > 0 && (
                <div className="mt-1.5 max-w-[92%] w-full space-y-1">
                  {m.tools.map((tool, index) => (
                    <div
                      key={`${tool.summary}_${index}`}
                      className={`rounded-xl border px-3 py-1.5 text-[11px] flex items-start gap-1.5 ${
                        tool.ok
                          ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      }`}
                    >
                      {tool.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <span>{tool.summary}</span>
                    </div>
                  ))}
                </div>
              )}

              {m.pendingCall && m.actionStatus === 'pending' && (
                <div className="mt-2 max-w-[92%] w-full rounded-2xl border border-amber-400/40 bg-[#14233F] p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                    <ShieldAlert className="w-4 h-4 text-[#D4AF37] shrink-0" />
                    <span>تأكيد المالك قبل الكتابة في قاعدة البيانات</span>
                  </div>
                  <div className="text-xs text-slate-200 font-medium">{describeToolCall(m.pendingCall)}</div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleConfirmPendingAction(m.id, m.pendingCall as AiToolCall)}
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
                  <span>تم التنفيذ وكتابة السجل</span>
                </div>
              )}
              {m.actionStatus === 'cancelled' && (
                <div className="mt-1 text-[11px] font-semibold text-slate-500">تم إلغاء العملية.</div>
              )}
            </div>
          ))}
          {loading && (
            <div className="text-xs text-amber-200/80 text-center py-2">جاري التفكير والتنفيذ عبر الموديل...</div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Quick prompts */}
        <div className="px-4 py-2 border-t border-amber-400/15 bg-[#091326] flex items-center gap-1.5 overflow-x-auto">
          {SUGGESTED_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => void dispatchCommand(q)}
              className="px-2.5 py-1.5 rounded-lg bg-[#101F3A] border border-amber-400/20 hover:border-amber-400/45 text-[11px] font-semibold text-amber-100 whitespace-nowrap cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        {(isListening || isRecording || interimTranscript || voiceError) && (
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
            {isRecording && (
              <div className="text-emerald-300 font-bold flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                <span>جاري التسجيل عبر الخادم... اضغط الميكروفون تاني عشان توقف ويفرّغ.</span>
              </div>
            )}
            {voiceError && <div className="text-rose-300 font-semibold">{voiceError}</div>}
          </div>
        )}

        {/* Input bar */}
        <form onSubmit={handleSendText} className="p-3.5 border-t border-amber-400/20 bg-[#081022] flex items-center gap-2">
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
            aria-label={isListening || isRecording ? 'إيقاف الميكروفون' : 'إدخال صوتي'}
            title={isListening || isRecording ? 'إيقاف الميكروفون' : 'إدخال صوتي'}
            className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 border transition-colors cursor-pointer ${
              isListening || isRecording
                ? 'border-rose-400 bg-rose-600 text-white animate-pulse'
                : 'border-amber-400/30 bg-[#0F1D36] text-[#F3DC93] hover:bg-[#172C52]'
            }`}
          >
            {isListening || isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => void startServerRecording()}
            disabled={isRecording || loading}
            aria-label="تسجيل صوتي وتفريغه على الخادم"
            title="تسجيل صوتي وتفريغه على الخادم"
            className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0 border border-amber-400/30 bg-[#0F1D36] text-[#F3DC93] hover:bg-[#172C52] disabled:opacity-50 cursor-pointer"
          >
            <Radio className="w-4 h-4" />
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="اسأل أو اطلب أي إجراء (عربي / مصري / English)..."
            className="flex-1 h-11 px-3.5 rounded-xl aq-input text-sm"
          />

          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="إرسال الطلب"
            className="h-11 px-4 rounded-xl aq-btn-gold disabled:opacity-50 flex items-center justify-center cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>

        <div className="px-4 py-1.5 text-[10px] text-slate-500 bg-[#081022] border-t border-amber-400/10 flex items-center justify-between">
          <span dir="ltr">{AI_BACKEND_URL.replace('https://', '')}</span>
          <a
            className="inline-flex items-center gap-1 hover:text-amber-300"
            href="https://aqart.onrender.com"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </div>
  );
};
