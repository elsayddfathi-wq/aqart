import { addDoc, collection, deleteDoc, doc, getDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { compressImageToBase64 } from './validation';

/**
 * تخزين مرفقات المستأجرين (صورة البطاقة وعقد الإيجار) في Firestore.
 *
 * سبب وجود هذا الملف: مستند المستأجر محدود الحجم في قواعد الأمان، لذلك
 * لا تُحفظ الصورة داخله. نحفظ الملف في مجموعة tenantFiles المستقلة ونضع
 * في مستند المستأجر مرجعاً قصيراً فقط (tf:<id>)، فلا يثقل تحميل قائمة
 * المستأجرين، ويُقرأ الملف عند الحاجة فقط.
 */

export type AttachmentKind = 'id_photo' | 'contract';

export const ATTACHMENT_REF_PREFIX = 'tf:';

const MAX_DATA_URL_CHARS = 900000;
const MAX_PDF_BYTES = 650000;

export interface StoredAttachment {
  id: string;
  kind: AttachmentKind;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export function isAttachmentRef(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith(ATTACHMENT_REF_PREFIX);
}

function refToDocId(value: string): string {
  return value.slice(ATTACHMENT_REF_PREFIX.length);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الملف.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

export interface StoredAttachmentResult {
  ref: string;
  dataUrl: string;
  fileName: string;
  mimeType: string;
}

export async function storeAttachment(params: {
  ownerId: string;
  tenantId: string;
  kind: AttachmentKind;
  file: File;
}): Promise<StoredAttachmentResult> {
  const { ownerId, tenantId, kind, file } = params;
  if (!ownerId) throw new Error('تعذر تحديد حساب المالك.');

  let dataUrl = '';
  let mimeType = file.type || 'application/octet-stream';

  if (file.type.startsWith('image/')) {
    const compressed = await compressImageToBase64(file, 1200, 0.78);
    dataUrl = compressed.dataUrl;
    mimeType = compressed.mimeType;
  } else {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error(
        'حجم الملف أكبر من ٦٥٠ كيلوبايت. صوّر العقد بالموبايل كصورة (JPG) أو اضغط ملف PDF ثم أعد الرفع.'
      );
    }
    dataUrl = await readAsDataUrl(file);
  }

  if (dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error('الملف كبير جداً بعد الضغط. جرّب صورة أصغر أو أوضح.');
  }

  const docRef = await addDoc(collection(db, 'tenantFiles'), {
    ownerId,
    tenantId,
    kind,
    fileName: file.name.slice(0, 200),
    mimeType: mimeType.slice(0, 80),
    dataUrl,
    sizeBytes: file.size,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return { ref: `${ATTACHMENT_REF_PREFIX}${docRef.id}`, dataUrl, fileName: file.name, mimeType };
}

export async function loadAttachment(refOrUrl: string): Promise<StoredAttachment | null> {
  if (!isAttachmentRef(refOrUrl)) return null;
  const id = refToDocId(refOrUrl);
  if (!id) return null;
  const snap = await getDoc(doc(db, 'tenantFiles', id));
  if (!snap.exists()) return null;
  const data = snap.data() as Record<string, unknown>;
  return {
    id,
    kind: (data.kind === 'contract' ? 'contract' : 'id_photo') as AttachmentKind,
    fileName: String(data.fileName || ''),
    mimeType: String(data.mimeType || 'application/octet-stream'),
    dataUrl: String(data.dataUrl || ''),
    sizeBytes: Number(data.sizeBytes || 0),
  };
}

export async function deleteAttachment(refOrUrl: string): Promise<void> {
  if (!isAttachmentRef(refOrUrl)) return;
  const id = refToDocId(refOrUrl);
  if (!id) return;
  await deleteDoc(doc(db, 'tenantFiles', id));
}

export function attachmentPermissionMessage(error: unknown): string | null {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const message = error instanceof Error ? error.message : String(error || '');
  if (code.includes('permission-denied') || message.toLowerCase().includes('permission')) {
    return 'تخزين المرفقات يحتاج تحديث قواعد أمان Firestore مرة واحدة (مجموعة tenantFiles). راجع الإعدادات ← قواعد الأمان.';
  }
  return null;
}
