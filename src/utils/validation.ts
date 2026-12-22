export function makeSafeId(prefix = 'doc'): string {
  const rand = randomTokenChars(8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function randomTokenChars(length: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  }
  let fallback = '';
  while (fallback.length < length) {
    fallback += Math.random().toString(36).slice(2);
  }
  return fallback.slice(0, length);
}

export function clampText(val: string | undefined | null, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

export function clampMoney(val: number | string | undefined | null): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(100000000, Math.round(num * 100) / 100);
}

export function clampInt(val: number | string | undefined | null, min: number, max: number): number {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

export function generatePaymentRefCode(unitNumber: string): string {
  const cleanUnit = unitNumber.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'U';
  const rand = randomTokenChars(4).toUpperCase();
  return `AQR-${cleanUnit}-${rand}`.slice(0, 40);
}

export function generatePaymentToken(seed = 'inv'): string {
  const clean = seed.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'inv';
  const r = randomTokenChars(24);
  const ts = Date.now().toString(36);
  // Rule requires: length >= 20 && <= 80 && ^pay_[a-zA-Z0-9_-]+$
  return `pay_${clean}_${ts}_${r}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 72);
}

export function generatePortalToken(seed = 'ten'): string {
  const clean = seed.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'ten';
  const r = randomTokenChars(26);
  const ts = Date.now().toString(36);
  // Rule requires: length >= 24 && <= 80 && ^prt_[a-zA-Z0-9_-]+$
  return `prt_${clean}_${ts}_${r}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 72);
}

export function generateWebhookSecret(): string {
  return `aqsec_${randomTokenChars(32)}`.slice(0, 64);
}

export function buildTxKey(ownerId: string, transactionId: string): string {
  const norm = String(transactionId || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const cleanOwner = String(ownerId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
  return `${cleanOwner}_${norm}`.slice(0, 120);
}

export function normalizeEgyptWhatsApp(phone: string): string {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('01') && digits.length === 11) {
    return `2${digits}`;
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `20${digits}`;
  }
  if (digits.startsWith('20')) return digits;
  return digits;
}

export function buildWhatsAppDirectUrl(phone: string, text: string): string {
  const waPhone = normalizeEgyptWhatsApp(phone);
  if (!waPhone) return '';
  return `https://wa.me/${waPhone}?text=${encodeURIComponent(text)}`;
}

export function buildPublicPaymentUrl(paymentToken: string): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/pay/${paymentToken}`;
  }
  return `/pay/${paymentToken}`;
}

export function buildTenantPortalUrl(portalToken: string): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/portal/${portalToken}`;
  }
  return `/portal/${portalToken}`;
}

export function sanitizeSafeHttpsUrl(raw?: string | null): string {
  const val = String(raw ?? '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') return '';
    return val.slice(0, 300);
  } catch {
    return '';
  }
}

export function isSafeImageSrc(raw?: string | null): boolean {
  const val = String(raw ?? '').trim();
  if (!val) return false;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) {
    return true;
  }
  return Boolean(sanitizeSafeHttpsUrl(val));
}

export function buildSafeBackupJson(
  payload: Record<string, unknown>,
  maxChars = 740000
): { json: string; strippedPhotos: boolean; originalChars: number } {
  const fullWithMeta = {
    ...payload,
    meta: { backupVersion: 2, strippedPhotos: false },
  };
  const fullJson = JSON.stringify(fullWithMeta);
  if (fullJson.length <= maxChars) {
    JSON.parse(fullJson);
    return { json: fullJson, strippedPhotos: false, originalChars: fullJson.length };
  }

  const stripImageFields = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stripImageFields);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (
          typeof v === 'string' &&
          v.startsWith('data:image/') &&
          (k === 'screenshotUrl' || k === 'photoUrl' || k === 'receiptUrl' || k === 'imageUrl')
        ) {
          out[k] = '';
        } else {
          out[k] = stripImageFields(v);
        }
      }
      return out;
    }
    return value;
  };

  const compactPayload = {
    ...(stripImageFields(payload) as Record<string, unknown>),
    meta: {
      backupVersion: 2,
      strippedPhotos: true,
      originalChars: fullJson.length,
    },
  };
  const compactJson = JSON.stringify(compactPayload);
  if (compactJson.length <= maxChars) {
    JSON.parse(compactJson);
    return { json: compactJson, strippedPhotos: true, originalChars: fullJson.length };
  }

  throw new Error(
    `حجم البيانات (${compactJson.length} حرف) يتجاوز الحد الأقصى لنسخة Firestore الواحدة (${maxChars} حرف). يرجى تصدير البيانات كملف Excel/JSON من التقارير لتجنب تلف النسخة.`
  );
}

export interface BackupValidationResult {
  ok: boolean;
  error?: string;
  ownerId?: string;
  backupDate?: string;
  strippedPhotos?: boolean;
  counts?: {
    buildings: number;
    units: number;
    tenants: number;
    invoices: number;
    meterReadings: number;
    obligations: number;
    maintenance: number;
  };
  payload?: Record<string, unknown>;
}

export function validateBackupPayloadJson(
  rawJson: string,
  expectedOwnerId?: string
): BackupValidationResult {
  if (typeof rawJson !== 'string' || rawJson.trim().length < 2) {
    return { ok: false, error: 'ملف النسخة الاحتياطية فارغ.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'ملف النسخة الاحتياطية تالف (صيغة JSON غير صالحة).' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'بنية النسخة الاحتياطية غير صالحة.' };
  }
  const obj = parsed as Record<string, unknown>;
  const ownerId = typeof obj.ownerId === 'string' ? obj.ownerId.trim() : '';
  if (!ownerId) {
    return { ok: false, error: 'النسخة الاحتياطية تفتقد معرف المالك (ownerId).' };
  }
  if (expectedOwnerId && ownerId !== expectedOwnerId) {
    return {
      ok: false,
      error: 'تم رفض النسخة الاحتياطية لأنها تخص حساب مالك مختلف (حماية عزل البيانات).',
    };
  }
  const arrayLen = (k: string) => (Array.isArray(obj[k]) ? (obj[k] as unknown[]).length : 0);
  const meta = obj.meta as { strippedPhotos?: boolean } | undefined;
  return {
    ok: true,
    ownerId,
    backupDate: typeof obj.backupDate === 'string' ? obj.backupDate : '',
    strippedPhotos: Boolean(meta?.strippedPhotos),
    counts: {
      buildings: arrayLen('buildings'),
      units: arrayLen('units'),
      tenants: arrayLen('tenants'),
      invoices: arrayLen('invoices'),
      meterReadings: arrayLen('meterReadings'),
      obligations: arrayLen('obligations'),
      maintenance: arrayLen('maintenanceRequests'),
    },
    payload: obj,
  };
}

export async function compressImageToBase64(
  file: File,
  maxDim = 960,
  quality = 0.72
): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح.'));
      img.onload = () => {
        const baseMax = Math.max(img.width, img.height, 1);
        let scale = Math.min(1, maxDim / baseMax);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر ضغط الصورة.'));
          return;
        }

        // Iteratively lower JPEG quality and then shrink dimensions so we NEVER corrupt JPEG by slicing.
        for (let attempt = 0; attempt < 6; attempt++) {
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          canvas.width = width;
          canvas.height = height;
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          let q = attempt === 0 ? quality : 0.65;
          let dataUrl = canvas.toDataURL('image/jpeg', q);
          while (dataUrl.length > 94000 && q > 0.35) {
            q -= 0.1;
            dataUrl = canvas.toDataURL('image/jpeg', q);
          }
          if (dataUrl.length <= 98000) {
            resolve({ dataUrl, mimeType: 'image/jpeg' });
            return;
          }
          scale *= 0.75;
        }

        reject(new Error('حجم الصورة كبير جداً حتى بعد الضغط. يرجى اختيار صورة أصغر أو أوضح.'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
