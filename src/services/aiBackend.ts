import { auth } from '../firebase';

/**
 * Client for the AQART AI backend (server/ folder, deployed as its own
 * Render web service). The Gemini key lives only on that server; the browser
 * just sends the signed-in owner's Firebase ID token.
 */
export const AI_BACKEND_URL: string =
  String((import.meta.env.VITE_AI_BACKEND_URL as string | undefined) || '').replace(/\/+$/, '') ||
  'https://aqart-ai.onrender.com';

export type WireRole = 'user' | 'assistant' | 'tool';

export interface WireMessage {
  role: WireRole;
  text?: string;
  toolName?: string;
  toolResult?: unknown;
}

export interface AiToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface AiChatResult {
  reply: string;
  toolCalls: AiToolCall[];
  model: string;
}

export interface AiHealth {
  ok: boolean;
  model: string;
  geminiKeyConfigured: boolean;
  allowedOrigins?: string[];
}

async function idToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('لازم تسجل دخول الأول عشان تستخدم المساعد.');
  return user.getIdToken();
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string };
    if (data && typeof data.message === 'string' && data.message.trim()) return data.message;
  } catch {
    /* ignore */
  }
  if (res.status === 401) return 'انتهت الجلسة. سجّل دخول تاني.';
  if (res.status === 429) return 'عدد كبير من الطلبات. استنى دقيقة وحاول تاني.';
  return `تعذر الوصول لخدمة الذكاء الاصطناعي (${res.status}).`;
}

export async function aiHealth(): Promise<AiHealth> {
  const res = await fetch(`${AI_BACKEND_URL}/health`, { method: 'GET' });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as AiHealth;
}

export async function aiChat(params: {
  messages: WireMessage[];
  mode: 'assistant' | 'role';
  roleId?: string;
  context?: unknown;
  signal?: AbortSignal;
}): Promise<AiChatResult> {
  const token = await idToken();
  const res = await fetch(`${AI_BACKEND_URL}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      mode: params.mode,
      roleId: params.roleId,
      messages: params.messages,
      context: params.context,
    }),
    signal: params.signal,
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as {
    reply?: string;
    toolCalls?: AiToolCall[];
    model?: string;
  };
  return {
    reply: String(data.reply || ''),
    toolCalls: Array.isArray(data.toolCalls) ? data.toolCalls : [],
    model: String(data.model || ''),
  };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة التسجيل الصوتي.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

export async function aiTranscribe(blob: Blob): Promise<string> {
  const token = await idToken();
  const audio = await blobToBase64(blob);
  const res = await fetch(`${AI_BACKEND_URL}/api/voice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ audio, mimeType: blob.type || 'audio/webm' }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as { transcript?: string };
  return String(data.transcript || '').trim();
}
