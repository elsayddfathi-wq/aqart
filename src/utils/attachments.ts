import { addDoc, collection, deleteDoc, doc, getDoc, serverTimestamp } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from '../firebase';
import { compressImageToBase64 } from './validation';

/**
 * تخزين مرفقات المستأجرين (صورة البطاقة وعقد الإيجار) في Firebase Storage.
 * يُحفظ رابط التنزيل المباشر (https://...) داخل مستند المستأجر أو tenantFiles،
 * مع دعم قراءة المراجع القديمة (tf:<id>) لضمان عدم فقدان أي مرفق سابق.
 */

export type AttachmentKind = 'id_photo' | 'contract';

export const ATTACHMENT_REF_PREFIX = 'tf:';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_LEGACY_PDF_BYTES = 650000;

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

function sanitizeStorageFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'file';
}

function dataUrlToBlob(dataUrl: string, fallbackType: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = header?.match(/data:([^;]+);base64/);
  const mime = mimeMatch?.[1] || fallbackType || 'image/jpeg';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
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
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('حجم الملف يتجاوز 5 ميجابايت. يرجى ضغط الملف ثم إعادة الرفع.');
  }

  let uploadBlob: Blob = file;
  let mimeType = file.type || 'application/octet-stream';

  if (file.type.startsWith('image/')) {
    const compressed = await compressImageToBase64(file, 1400, 0.8);
    mimeType = compressed.mimeType;
    uploadBlob = dataUrlToBlob(compressed.dataUrl, mimeType);
  } else if (file.size > MAX_LEGACY_PDF_BYTES && file.type !== 'application/pdf') {
    throw new Error('صيغة الملف غير مدعومة. ارفع صورة (JPG/PNG) أو ملف PDF بحد أقصى 5 ميجابايت.');
  }

  const safeName = sanitizeStorageFileName(file.name);
  const storagePath = `owners/${ownerId}/tenants/${tenantId || 'general'}/${kind}_${Date.now()}_${safeName}`;
  const fileRef = ref(storage, storagePath);

  await uploadBytes(fileRef, uploadBlob, { contentType: mimeType });
  const downloadUrl = await getDownloadURL(fileRef);

  // Record metadata reference in tenantFiles without stuffing base64 inside Firestore.
  const docRef = await addDoc(collection(db, 'tenantFiles'), {
    ownerId,
    tenantId: tenantId || 'general',
    kind,
    fileName: file.name.slice(0, 200),
    mimeType: mimeType.slice(0, 80),
    dataUrl: downloadUrl,
    sizeBytes: uploadBlob.size,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return {
    ref: downloadUrl || `${ATTACHMENT_REF_PREFIX}${docRef.id}`,
    dataUrl: downloadUrl,
    fileName: file.name,
    mimeType,
  };
}

export async function loadAttachment(refOrUrl: string): Promise<StoredAttachment | null> {
  if (!refOrUrl) return null;
  if (refOrUrl.startsWith('https://')) {
    return {
      id: refOrUrl,
      kind: 'id_photo',
      fileName: 'مرفق',
      mimeType: 'image/jpeg',
      dataUrl: refOrUrl,
      sizeBytes: 0,
    };
  }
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
  if (!refOrUrl) return;
  if (refOrUrl.startsWith('https://') && refOrUrl.includes('firebasestorage')) {
    await deleteObject(ref(storage, refOrUrl));
    return;
  }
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
  if (
    code.includes('storage/unauthorized') ||
    code.includes('permission-denied') ||
    message.toLowerCase().includes('permission')
  ) {
    return 'تخزين المرفقات يحتاج نشر قواعد Firebase Storage وFirestore (storage.rules و firestore.rules).';
  }
  if (code.includes('storage/bucket-not-found')) {
    return 'مخزن Firebase Storage غير مفعّل بعد في المشروع. فعّله من Firebase Console -> Storage.';
  }
  return null;
}
