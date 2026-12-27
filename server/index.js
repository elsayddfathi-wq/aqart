/**
 * AQART AI backend
 * -------------------------------------------------------------
 * A small, dependency-free Node service that puts a real model
 * behind the app's assistant and AI roles.
 *
 *  - holds GEMINI_API_KEY server-side (never shipped to the browser)
 *  - verifies the Firebase ID token itself (RS256 + Google certs),
 *    so it does not depend on any Firebase web key being unrestricted
 *  - CORS-locked to the app's own origins
 *  - per-user rate limits
 *  - POST /api/chat   : chat + function calling (assistant)
 *  - POST /api/voice  : audio in -> Arabic transcript out
 *  - GET  /health     : liveness + model status
 *
 * Tools are declared here, but they are EXECUTED in the browser with the
 * signed-in owner's Firestore session, so the app's per-owner security
 * rules stay in force for every write.
 */

import { createServer } from 'node:http';
import { createVerify, createPublicKey } from 'node:crypto';

const PORT = Number(process.env.PORT || 10000);
const APP_URL = 'https://aqart.onrender.com';
const GEMINI_KEY = String(process.env.GEMINI_API_KEY || '').trim();
const PROJECT_ID = String(process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0992894186').trim();
const MODEL_OVERRIDE = String(process.env.GEMINI_MODEL || '').trim();
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_ORIGINS = [
  'https://aqart.onrender.com',
  'https://aqart-ai.onrender.com',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
];
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = new Set(ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : DEFAULT_ORIGINS);

// ---------------------------------------------------------------- utilities
function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function fail(res, status, code, message) {
  json(res, status, { ok: false, code, message });
}

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(Object.assign(new Error('body_too_large'), { code: 'body_too_large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function b64urlToBuffer(input) {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

// ------------------------------------------------------- Firebase ID token
// Google publishes the public certs used to sign Firebase ID tokens.
let certCache = { at: 0, certs: {} };

async function getFirebaseCerts() {
  const now = Date.now();
  if (now - certCache.at < 6 * 60 * 60 * 1000 && Object.keys(certCache.certs).length > 0) {
    return certCache.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) throw new Error('certs_unavailable');
  const certs = await res.json();
  certCache = { at: now, certs };
  return certs;
}

async function verifyIdToken(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw Object.assign(new Error('bad_token'), { code: 'unauthenticated' });
  const [rawHeader, rawPayload, rawSig] = parts;
  const header = JSON.parse(b64urlToBuffer(rawHeader).toString('utf8'));
  const payload = JSON.parse(b64urlToBuffer(rawPayload).toString('utf8'));

  if (header.alg !== 'RS256') throw Object.assign(new Error('bad_alg'), { code: 'unauthenticated' });
  const certs = await getFirebaseCerts();
  const pem = certs[header.kid];
  if (!pem) throw Object.assign(new Error('bad_kid'), { code: 'unauthenticated' });

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${rawHeader}.${rawPayload}`);
  verifier.end();
  const ok = verifier.verify(createPublicKey(pem), b64urlToBuffer(rawSig));
  if (!ok) throw Object.assign(new Error('bad_signature'), { code: 'unauthenticated' });

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec - 30) {
    throw Object.assign(new Error('expired'), { code: 'unauthenticated' });
  }
  if (payload.aud !== PROJECT_ID) throw Object.assign(new Error('bad_aud'), { code: 'unauthenticated' });
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) {
    throw Object.assign(new Error('bad_iss'), { code: 'unauthenticated' });
  }
  if (!payload.sub) throw Object.assign(new Error('no_sub'), { code: 'unauthenticated' });
  return { uid: String(payload.sub), email: payload.email ? String(payload.email) : '' };
}

// ------------------------------------------------------------ rate limiting
const buckets = new Map(); // uid -> { chat: [timestamps], voice: [timestamps] }

function takeToken(uid, kind) {
  const limits = { chat: { max: 40, windowMs: 10 * 60 * 1000 }, voice: { max: 20, windowMs: 10 * 60 * 1000 } };
  const limit = limits[kind];
  const now = Date.now();
  const entry = buckets.get(uid) || { chat: [], voice: [] };
  entry[kind] = entry[kind].filter((t) => now - t < limit.windowMs);
  if (entry[kind].length >= limit.max) {
    buckets.set(uid, entry);
    return false;
  }
  entry[kind].push(now);
  buckets.set(uid, entry);
  if (buckets.size > 5000) {
    for (const [key, value] of buckets) {
      if (!value.chat.length && !value.voice.length) buckets.delete(key);
      if (buckets.size <= 4000) break;
    }
  }
  return true;
}

// --------------------------------------------------------------- the model
const FIRESTORE_DB_ID = String(
  process.env.FIRESTORE_DATABASE_ID || 'ai-studio-a8b566f2-3ea6-4818-9255-204dd762dfdf'
).trim();
const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;
const OWNER_COLLECTIONS = new Set([
  'buildings',
  'units',
  'tenants',
  'invoices',
  'payments',
  'meters',
  'meterReadings',
  'maintenance',
  'expenses',
  'listings',
  'settings',
  'paymentLinks',
  'messageLogs',
  'tenantFiles',
]);

let modelCache = { at: 0, name: '' };

async function resolveModel() {
  if (MODEL_OVERRIDE) return MODEL_OVERRIDE;
  if (modelCache.name && Date.now() - modelCache.at < 30 * 60 * 1000) return modelCache.name;
  try {
    const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, {
      headers: { 'x-goog-api-key': GEMINI_KEY },
    });
    if (!res.ok) throw new Error(`list_models_${res.status}`);
    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models : [];
    const usable = models
      .map((m) => ({
        id: String(m.name || '').replace(/^models\//, ''),
        methods: Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [],
      }))
      .filter((m) => m.id && m.methods.includes('generateContent'));
    const prefer = [
      (m) => /^gemini-2\.5-flash$/.test(m.id),
      (m) => /^gemini-2\.5-flash-/.test(m.id) && !/lite|image|tts|live|audio/.test(m.id),
      (m) => /^gemini-flash-latest$/.test(m.id),
      (m) => /flash/.test(m.id) && !/image|tts|live|audio/.test(m.id),
      (m) => /gemini/.test(m.id) && !/embedding|image|tts|live/.test(m.id),
    ];
    for (const rule of prefer) {
      const hit = usable.find(rule);
      if (hit) {
        modelCache = { at: Date.now(), name: hit.id };
        return hit.id;
      }
    }
  } catch (err) {
    console.warn('[aqart-ai] resolveModel fallback to gemini-2.5-flash:', String(err?.message || err));
  }
  return 'gemini-2.5-flash';
}

async function callGemini(model, body, timeoutMs = 45000) {
  const send = () =>
    fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

  let res = await send();
  if (res.status === 429 || res.status === 503) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    res = await send();
  }

  const text = await res.text();
  if (!res.ok) {
    let message = text.slice(0, 400);
    try {
      const parsed = JSON.parse(text);
      message = parsed?.error?.message || message;
    } catch {
      /* keep raw */
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return JSON.parse(text);
}

async function openGeminiStream(models, body, timeoutMs = 45000) {
  const chain = models.filter((m, i) => Boolean(m) && models.indexOf(m) === i);
  let lastError = null;
  for (const model of chain) {
    try {
      const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        let message = text.slice(0, 400);
        try {
          const parsed = JSON.parse(text);
          message = parsed?.error?.message || message;
        } catch {
          /* keep raw */
        }
        const err = new Error(message);
        err.status = res.status;
        throw err;
      }
      return { res, model };
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      if (status === 400 || status === 401 || status === 403) break;
    }
  }
  throw lastError || new Error('all_models_failed');
}

/**
 * Tries each model in order until one answers. Covers retired models, 503
 * demand spikes and models that do not accept audio, so a single bad model
 * can never hang or fail a whole turn.
 */
async function generateWithFallback(models, body, timeoutMs = 45000) {
  const chain = models.filter((m, i) => Boolean(m) && models.indexOf(m) === i);
  let lastError = null;
  for (const model of chain) {
    try {
      const data = await callGemini(model, body, timeoutMs);
      return { data, model };
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      // A caller-side error (bad request / auth) will not improve on another model.
      if (status === 400 || status === 401 || status === 403) break;
    }
  }
  throw lastError || new Error('all_models_failed');
}

function chatModelChain() {
  const preferred = String(process.env.GEMINI_MODEL || '').trim();
  return [preferred, 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean);
}

function voiceModelChain() {
  const preferred = String(process.env.GEMINI_VOICE_MODEL || '').trim();
  return [preferred, 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean);
}

function visionModelChain() {
  const preferred = String(process.env.GEMINI_VISION_MODEL || '').trim();
  return [preferred, 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean);
}

function partsToText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

// ------------------------------------------------------------------- tools
const FUNCTION_DECLARATIONS = [
  {
    name: 'get_portfolio_summary',
    description:
      'ملخص محفظة المالك: عدد العمارات والوحدات والمستأجرين، الوحدات الشاغرة، إجمالي الإيجار الشهري المتوقع، المحصل والمتأخر للشهر الحالي.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'list_tenants',
    description: 'عرض قائمة المستأجرين النشطين مع الوحدة والإيجار. استخدمها عند السؤال عن مستأجر أو وحدة.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'نص للبحث في الاسم أو رقم الوحدة أو اسم العمارة (اختياري)' },
      },
    },
  },
  {
    name: 'get_dues',
    description: 'المتأخرات: فواتير غير مدفوعة أو مدفوعة جزئياً مع المتبقي لكل مستأجر.',
    parameters: {
      type: 'OBJECT',
      properties: {
        monthKey: { type: 'STRING', description: 'الشهر بصيغة YYYY-MM (اختياري، افتراضي الشهر الحالي)' },
      },
    },
  },
  {
    name: 'list_vacant_units',
    description: 'الوحدات الشاغرة المتاحة للتأجير.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'create_building',
    description: 'إنشاء عمارة جديدة في حساب المالك. استخدمها فقط عندما يطلب المالك إضافة عمارة.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'اسم العمارة' },
        address: { type: 'STRING', description: 'العنوان أو المنطقة' },
        notes: { type: 'STRING', description: 'ملاحظات إضافية' },
      },
      required: ['name'],
    },
  },
  {
    name: 'create_unit',
    description: 'إنشاء وحدة داخل عمارة موجودة.',
    parameters: {
      type: 'OBJECT',
      properties: {
        building: { type: 'STRING', description: 'اسم العمارة (أو معرفها)' },
        unitNumber: { type: 'STRING', description: 'رقم الوحدة مثل 12 أو A3' },
        floor: { type: 'STRING', description: 'الدور' },
        status: { type: 'STRING', description: 'vacant أو occupied (افتراضي vacant)' },
      },
      required: ['building', 'unitNumber'],
    },
  },
  {
    name: 'add_tenant',
    description: 'إضافة مستأجر على وحدة شاغرة: ينشئ العقد وفاتورة الشهر الحالي ويحدّث حالة الوحدة.',
    parameters: {
      type: 'OBJECT',
      properties: {
        building: { type: 'STRING', description: 'اسم العمارة' },
        unitNumber: { type: 'STRING', description: 'رقم الوحدة' },
        fullName: { type: 'STRING', description: 'اسم المستأجر' },
        phone: { type: 'STRING', description: 'رقم الموبايل' },
        monthlyRent: { type: 'NUMBER', description: 'قيمة الإيجار الشهري بالجنيه' },
        rentDueDay: { type: 'NUMBER', description: 'يوم الاستحقاق في الشهر من 1 إلى 28' },
        contractStart: { type: 'STRING', description: 'تاريخ بداية العقد YYYY-MM-DD' },
        contractEnd: { type: 'STRING', description: 'تاريخ نهاية العقد YYYY-MM-DD' },
        deposit: { type: 'NUMBER', description: 'مبلغ التأمين' },
      },
      required: ['building', 'unitNumber', 'fullName', 'phone', 'monthlyRent'],
    },
  },
];

const ASSISTANT_SYSTEM = `أنت «عقاراتي AI»، المساعد التنفيذي داخل تطبيق إدارة العقارات «عقاراتي».
تتكلم بالعربية المصرية المبسطة، وبإيجاز (سطر إلى أربعة أسطر) إلا لو طلب المالك تفصيلاً.
لديك أدوات حقيقية تقرأ وتكتب في حساب المالك على Firestore. قواعد صارمة:
1) لا تخترع أي رقم أو اسم. أي معلومة عن العقارات أو الوحدات أو المستأجرين أو المبالغ لازم تجيبها من الأدوات.
2) لو السؤال عن بيانات (متأخرات، وحدات شاغرة، ملخص) استدعِ الأداة المناسبة أولاً ثم أجب من نتيجتها.
3) لو طلب المالك إنشاء عمارة أو وحدة أو إضافة مستأجر، استدعِ أداة الإنشاء المناسبة. لا تقل «تم» قبل أن ترجع لك نتيجة الأداة.
4) لو البيانات ناقصة (اسم، رقم وحدة، إيجار) اسأل سؤالاً واحداً قصيراً قبل التنفيذ.
5) لا تدّعي إرسال واتساب أو SMS أو إشعارات — التطبيق لا يملك حساب إرسال مربوط بعد؛ قل بوضوح إن ده يحتاج ربط حساب.
6) لو المالك طلب شيئاً خارج أدواتك، اشرح باختصار أقرب طريق داخل التطبيق.
7) لا تذكر أسماء أدوات أو تفاصيل تقنية داخلية للمالك.`;

const ROLE_SYSTEM = {
  operations_manager: `أنت «المدير التنفيذي» في فريق عقاراتي AI. اقرأ بيانات المحفظة المرفقة واكتب ملخصاً تنفيذياً: أهم 3 أرقام، أكبر خطر، و3 خطوات مقترحة هذا الأسبوع. عربي مصري موجز، نقاط قصيرة، بلا حشو.`,
  financial_manager: `أنت «المحاسب» في فريق عقاراتي AI. حلّل التحصيل من البيانات المرفقة: المتوقع، المحصل، نسبة التحصيل، المتأخر، وأكبر 5 مديونيات. اذكر الأرقام كما هي، ونبّه لأي نقص في التحصيل، واقترح إجراءين محاسبيين. عربي مصري، نقاط قصيرة.`,
  collection_manager: `أنت «مسؤول التحصيل» في فريق عقاراتي AI. من البيانات المرفقة اخرج بقائمة المتأخرين مرتبة بالأولوية (الأكبر مبلغاً ثم الأقدم)، ولكل مستأجر: الاسم، الوحدة، المبلغ، ورسالة تذكير قصيرة جاهزة للنسخ على واتساب بالعامية المصرية. لا تدّعي أنك أرسلت شيئاً.`,
  maintenance_manager: `أنت «مدير الصيانة» في فريق عقاراتي AI. من طلبات الصيانة المرفقة رتّبها بالأولوية (خطورة ثم قدم)، قدّر تكلفة تقريبية بالجنيه لكل طلب، واقترح إجراءً فورياً. لو لا توجد طلبات قل ذلك بصراحة. عربي مصري موجز.`,
  property_manager: `أنت «مسؤول التأجير» في فريق عقاراتي AI. راجع الوحدات الشاغرة ومدة الشغور واقترح خطة تأجير عملية (تسعير، صور، أين تُنشر) في نقاط قصيرة. لا تخترع مساحات أو مميزات غير موجودة في البيانات.`,
  contract_manager: `أنت «مدير العقود» في فريق عقاراتي AI. راجع تواريخ نهاية العقود في البيانات المرفقة، واذكر العقود المنتهية أو التي تنتهي خلال 60 يوماً مع اسم المستأجر والوحدة والتاريخ، واقترح إجراء التجديد. لو مفيش، قل ذلك بصراحة. عربي مصري موجز.`,
  communication_manager: `أنت «مسؤول التواصل» في فريق عقاراتي AI. جهّز رسائل واتساب قصيرة جاهزة للنسخ: تذكير للمتأخرين، ورسالة ترحيب لكل مستأجر جديد إن وجد. لا تدّعي أنك أرسلت أي رسالة، واذكر بوضوح أن الإرسال يحتاج فتح رابط واتساب أو ربط حساب.`,
};

function buildSystemInstruction(mode, roleId) {
  if (mode === 'role') {
    return ROLE_SYSTEM[String(roleId || '')] || ROLE_SYSTEM.operations_manager;
  }
  return ASSISTANT_SYSTEM;
}

function contextBlock(context) {
  if (!context || typeof context !== 'object') return '';
  let serialized = '';
  try {
    serialized = JSON.stringify(context);
  } catch {
    return '';
  }
  if (serialized.length > 24000) serialized = serialized.slice(0, 24000);
  return `\n\nبيانات المالك الحالية (JSON من قاعدة البيانات، استخدمها كمصدر وحيد للحقائق):\n${serialized}`;
}

function toContents(messages) {
  const contents = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    const role = message?.role === 'assistant' || message?.role === 'model' ? 'model' : 'user';
    if (message?.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: String(message.toolName || 'tool'),
              response: { result: message.toolResult ?? null },
            },
          },
        ],
      });
      continue;
    }
    const text = String(message?.text || '').trim();
    if (!text) continue;
    contents.push({ role, parts: [{ text }] });
  }
  return contents;
}

function sseWrite(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

// ------------------------------------------------------------ Firestore REST
function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { doubleValue: 0 };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFirestoreDoc(docObj) {
  if (!docObj || typeof docObj !== 'object') return null;
  const name = String(docObj.name || '');
  const id = name.split('/').pop() || '';
  const data = {};
  for (const [k, v] of Object.entries(docObj.fields || {})) {
    data[k] = fromFirestoreValue(v);
  }
  return { id, ...data };
}

async function handleDataRequest(req, res, url, user, idToken) {
  const parts = url.pathname.replace(/^\/api\/data\/?/, '').split('/').filter(Boolean);
  const collectionName = parts[0] || '';
  const docId = parts[1] || '';

  if (!OWNER_COLLECTIONS.has(collectionName)) {
    return fail(res, 404, 'collection_not_allowed', 'المجموعة المطلوبة غير متاحة.');
  }
  if (docId && !/^[a-zA-Z0-9_-]{1,128}$/.test(docId)) {
    return fail(res, 400, 'invalid_doc_id', 'معرّف السجل غير صالح.');
  }

  const headers = {
    authorization: `Bearer ${idToken}`,
    'content-type': 'application/json',
  };

  if (req.method === 'GET' && !docId) {
    const queryBody = {
      structuredQuery: {
        from: [{ collectionId: collectionName }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerId' },
            op: 'EQUAL',
            value: { stringValue: user.uid },
          },
        },
        limit: 500,
      },
    };
    const fsRes = await fetch(`${FIRESTORE_REST_BASE}:runQuery`, {
      method: 'POST',
      headers,
      body: JSON.stringify(queryBody),
      signal: AbortSignal.timeout(15000),
    });
    const text = await fsRes.text();
    if (!fsRes.ok) {
      return fail(res, fsRes.status, 'firestore_read_failed', `تعذر قراءة ${collectionName} من قاعدة البيانات (${fsRes.status}).`);
    }
    let rows = [];
    try {
      const parsed = JSON.parse(text);
      rows = Array.isArray(parsed)
        ? parsed.filter((item) => item?.document).map((item) => decodeFirestoreDoc(item.document))
        : [];
    } catch {
      return fail(res, 502, 'bad_firestore_response', 'استجابة غير صالحة من قاعدة البيانات.');
    }
    return json(res, 200, { ok: true, collection: collectionName, items: rows });
  }

  if (req.method === 'GET' && docId) {
    const fsRes = await fetch(`${FIRESTORE_REST_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (fsRes.status === 404) return fail(res, 404, 'not_found', 'السجل غير موجود.');
    const text = await fsRes.text();
    if (!fsRes.ok) {
      return fail(res, fsRes.status, 'firestore_read_failed', `تعذر قراءة السجل (${fsRes.status}).`);
    }
    const decoded = decodeFirestoreDoc(JSON.parse(text));
    if (decoded && decoded.ownerId && decoded.ownerId !== user.uid) {
      return fail(res, 403, 'forbidden', 'غير مصرح بالوصول إلى سجل مالك آخر.');
    }
    return json(res, 200, { ok: true, item: decoded });
  }

  if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
    const raw = await readBody(req, 1024 * 1024);
    let payload;
    try {
      payload = JSON.parse(raw || '{}');
    } catch {
      return fail(res, 400, 'bad_json', 'صيغة البيانات غير صحيحة.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return fail(res, 400, 'invalid_payload', 'البيانات المرسلة يجب أن تكون كائناً صالحاً.');
    }
    // Always enforce owner scope server-side.
    const scoped = {
      ...payload,
      ownerId: user.uid,
      updatedAt: new Date().toISOString(),
    };
    if (req.method === 'POST' && !docId && !scoped.createdAt) {
      scoped.createdAt = new Date().toISOString();
    }
    const fields = {};
    for (const [k, v] of Object.entries(scoped)) {
      if (v === undefined || k === 'id') continue;
      fields[k] = toFirestoreValue(v);
    }

    const targetUrl = docId
      ? `${FIRESTORE_REST_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${
          req.method === 'PATCH'
            ? `?${Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&')}`
            : ''
        }`
      : `${FIRESTORE_REST_BASE}/${encodeURIComponent(collectionName)}`;

    const fsRes = await fetch(targetUrl, {
      method: docId ? 'PATCH' : 'POST',
      headers,
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await fsRes.text();
    if (!fsRes.ok) {
      return fail(res, fsRes.status, 'firestore_write_failed', `تعذر حفظ البيانات في ${collectionName} (${fsRes.status}).`);
    }
    const decoded = decodeFirestoreDoc(JSON.parse(text));
    return json(res, req.method === 'POST' ? 201 : 200, { ok: true, item: decoded });
  }

  if (req.method === 'DELETE' && docId) {
    // Verify ownership before deletion.
    const checkRes = await fetch(`${FIRESTORE_REST_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (checkRes.status === 404) return fail(res, 404, 'not_found', 'السجل غير موجود.');
    if (!checkRes.ok) return fail(res, checkRes.status, 'firestore_read_failed', 'تعذر التحقق من ملكية السجل.');
    const existing = decodeFirestoreDoc(JSON.parse(await checkRes.text()));
    if (existing?.ownerId && existing.ownerId !== user.uid) {
      return fail(res, 403, 'forbidden', 'غير مصرح بحذف سجل مالك آخر.');
    }
    const delRes = await fetch(`${FIRESTORE_REST_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!delRes.ok) {
      return fail(res, delRes.status, 'firestore_delete_failed', `تعذر حذف السجل (${delRes.status}).`);
    }
    return json(res, 200, { ok: true, id: docId });
  }

  return fail(res, 405, 'method_not_allowed', 'طريقة الطلب غير مدعومة.');
}

// ------------------------------------------------------------------ handlers
async function handleChat(req, res, uid) {
  if (!takeToken(uid, 'chat')) {
    return fail(res, 429, 'rate_limited', 'عدد كبير من الطلبات. استنى دقيقة وحاول تاني.');
  }
  const raw = await readBody(req, 1024 * 1024);
  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    return fail(res, 400, 'bad_json', 'صيغة الطلب غير صحيحة.');
  }
  const mode = body.mode === 'role' ? 'role' : 'assistant';
  const wantStream = body.stream === true;
  const contents = toContents(body.messages);
  if (!contents.length) return fail(res, 400, 'empty', 'لا توجد رسائل.');

  const payload = {
    systemInstruction: {
      parts: [{ text: buildSystemInstruction(mode, body.roleId) + contextBlock(body.context) }],
    },
    contents,
    generationConfig: { temperature: 0.45, maxOutputTokens: 1400 },
  };
  if (mode === 'assistant') payload.tools = [{ functionDeclarations: FUNCTION_DECLARATIONS }];

  if (wantStream) {
    const { res: streamRes, model } = await openGeminiStream(chatModelChain(), payload, 45000);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    });

    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const toolCalls = [];

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonText = line.slice(5).trim();
          if (!jsonText || jsonText === '[DONE]') continue;
          let chunk;
          try {
            chunk = JSON.parse(jsonText);
          } catch {
            continue;
          }
          const parts = chunk?.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if (typeof part?.text === 'string' && part.text) {
              sseWrite(res, { type: 'delta', text: part.text });
            }
            if (part?.functionCall) {
              toolCalls.push({
                name: String(part.functionCall.name || ''),
                args: part.functionCall.args || {},
              });
            }
          }
        }
      }
      if (toolCalls.length > 0) {
        sseWrite(res, { type: 'toolCalls', toolCalls });
      }
      sseWrite(res, { type: 'done', model });
      res.end();
    } catch (err) {
      sseWrite(res, {
        type: 'error',
        message: 'انقطع الاتصال أثناء بث الرد. حاول تاني.',
      });
      console.error('[aqart-ai] stream interrupted:', String(err?.message || err));
      res.end();
    }
    return;
  }

  const { data, model } = await generateWithFallback(chatModelChain(), payload, 45000);
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const toolCalls = parts
    .filter((p) => p?.functionCall)
    .map((p) => ({ name: String(p.functionCall.name || ''), args: p.functionCall.args || {} }));

  return json(res, 200, {
    ok: true,
    model,
    reply: partsToText(parts),
    toolCalls,
    finishReason: candidate?.finishReason || '',
  });
}

async function handleVoice(req, res, uid) {
  if (!takeToken(uid, 'voice')) {
    return fail(res, 429, 'rate_limited', 'عدد كبير من الطلبات الصوتية. استنى دقيقة وحاول تاني.');
  }
  const raw = await readBody(req, 8 * 1024 * 1024);
  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    return fail(res, 400, 'bad_json', 'صيغة الطلب غير صحيحة.');
  }
  const audio = String(body.audio || '');
  const mimeType = String(body.mimeType || 'audio/webm');
  if (!audio || audio.length < 100) return fail(res, 400, 'empty_audio', 'لم يصل صوت.');

  const { data, model } = await generateWithFallback(
    voiceModelChain(),
    {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: audio } },
            {
              text: 'فرّغ هذا التسجيل الصوتي إلى نص عربي مكتوب كما قيل (فصحى أو عامية مصرية). اكتب النص فقط بدون أي شرح أو علامات إضافية.',
            },
          ],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: 400 },
    },
    30000
  );

  const candidate = data?.candidates?.[0];
  return json(res, 200, {
    ok: true,
    model,
    transcript: partsToText(candidate?.content?.parts || []).replace(/^["'«»\s]+|["'«»\s]+$/g, ''),
  });
}

async function handleMeterRead(req, res, uid) {
  if (!takeToken(uid, 'chat')) {
    return fail(res, 429, 'rate_limited', 'عدد كبير من الطلبات. استنى دقيقة وحاول تاني.');
  }
  const raw = await readBody(req, 6 * 1024 * 1024);
  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    return fail(res, 400, 'bad_json', 'صيغة الطلب غير صحيحة.');
  }
  const imageDataUrl = String(body.imageDataUrl || '');
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    return fail(res, 400, 'invalid_image', 'صيغة صورة العداد غير صالحة.');
  }
  const [, mimeType, base64Data] = match;
  const meterTypeAr =
    body.meterType === 'water' ? 'مياه' : body.meterType === 'gas' ? 'غاز' : 'كهرباء';

  const { data, model } = await generateWithFallback(
    visionModelChain(),
    {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            {
              text: `اقرأ رقم عداد ${meterTypeAr} الظاهر في الصورة وأعد النتيجة بصيغة JSON فقط بهذا الشكل:
{"reading": number|null, "confidence": "high"|"medium"|"low", "meterNumber": string, "notesArabic": string}
إذا لم تكن الأرقام واضحة فاجعل reading = null واشرح السبب باختصار في notesArabic. استخدم الأرقام الإنجليزية (0-9).`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 250,
        responseMimeType: 'application/json',
      },
    },
    30000
  );

  const rawText = partsToText(data?.candidates?.[0]?.content?.parts || []);
  let parsed = {};
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return fail(res, 502, 'vision_parse_error', 'لم نتمكن من استخراج قراءة صالحة من الصورة. أدخل الرقم يدوياً.');
  }
  const reading = typeof parsed.reading === 'number' && Number.isFinite(parsed.reading) ? parsed.reading : null;
  const confidence =
    parsed.confidence === 'high' || parsed.confidence === 'medium' || parsed.confidence === 'low'
      ? parsed.confidence
      : 'low';
  return json(res, 200, {
    ok: true,
    model,
    reading,
    confidence,
    meterNumber: String(parsed.meterNumber || ''),
    notesArabic: String(parsed.notesArabic || ''),
  });
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const originAllowed = origin && allowedOrigins.has(origin);
  if (originAllowed) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'origin');
    res.setHeader('access-control-allow-headers', 'authorization, content-type');
    res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('access-control-max-age', '600');
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(originAllowed ? 204 : 403);
    res.end();
    return;
  }

  // أي زيارة عادية للموقع (متصفح) تُحوَّل إلى التطبيق نفسه بدل JSON خام.
  // /health و /api/* تبقى كما هي للخدمة والمراقبة.
  if (
    req.method === 'GET' &&
    url.pathname !== '/health' &&
    !url.pathname.startsWith('/api/')
  ) {
    res.writeHead(302, {
      location: APP_URL,
      'cache-control': 'no-store',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    const model = GEMINI_KEY ? await resolveModel() : '';
    json(res, 200, {
      ok: true,
      service: 'aqart-ai',
      geminiKeyConfigured: Boolean(GEMINI_KEY),
      model,
      project: PROJECT_ID,
      databaseId: FIRESTORE_DB_ID,
      allowedOrigins: [...allowedOrigins],
      time: new Date().toISOString(),
    });
    return;
  }

  const isDataApi = url.pathname.startsWith('/api/data/');
  const isAiPost =
    req.method === 'POST' &&
    (url.pathname === '/api/chat' || url.pathname === '/api/voice' || url.pathname === '/api/meter-read');

  if (!isDataApi && !isAiPost) {
    return fail(res, 404, 'not_found', 'المسار غير موجود.');
  }

  if (origin && !originAllowed) {
    return fail(res, 403, 'origin_not_allowed', 'هذا الأصل غير مسموح له باستخدام الخدمة.');
  }
  if (isAiPost && !GEMINI_KEY) {
    return fail(res, 503, 'no_key', 'مفتاح الموديل غير مضبوط على الخادم.');
  }

  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  let user;
  try {
    user = await verifyIdToken(idToken);
  } catch {
    return fail(res, 401, 'unauthenticated', 'لازم تسجل دخول أولاً.');
  }

  try {
    if (isDataApi) await handleDataRequest(req, res, url, user, idToken);
    else if (url.pathname === '/api/chat') await handleChat(req, res, user.uid);
    else if (url.pathname === '/api/meter-read') await handleMeterRead(req, res, user.uid);
    else await handleVoice(req, res, user.uid);
  } catch (error) {
    const status = Number(error?.status || 502);
    const message =
      status === 429
        ? 'الموديل مشغول حالياً. حاول بعد لحظات.'
        : status === 400
          ? 'الطلب غير صالح عند الموديل.'
          : 'تعذر الوصول للخدمة الآن. حاول تاني.';
    console.error('[aqart-ai] request failed', status, String(error?.message || error).slice(0, 300));
    if (!res.headersSent) fail(res, status >= 500 ? 502 : status, 'server_error', message);
  }
});

server.listen(PORT, () => {
  console.log(`[aqart-ai] listening on ${PORT} · project ${PROJECT_ID} · db ${FIRESTORE_DB_ID} · key ${GEMINI_KEY ? 'set' : 'MISSING'}`);
});
