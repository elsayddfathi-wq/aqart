import { OwnerSettings } from '../types';

const BLOCKED_PLACEHOLDER_NAMES = new Set([
  'real estate',
  'realestate',
  'owner',
  'user',
  'مالك',
  'مالك عقار',
  'مستخدم',
]);

/**
 * Never leak Google display name placeholders like "Real Estate" into the UI.
 */
export function sanitizeOwnerName(raw?: string | null, fallback = 'المالك'): string {
  const clean = String(raw || '').trim();
  if (!clean) return fallback;
  if (BLOCKED_PLACEHOLDER_NAMES.has(clean.toLowerCase())) return fallback;
  return clean;
}

export function hasReceivingAccount(settings?: Partial<OwnerSettings> | null): boolean {
  if (!settings) return false;
  if (String(settings.instapayIpa || '').trim()) return true;
  if (String(settings.instapayLink || '').trim()) return true;
  const w = settings.wallets;
  if (!w) return false;
  return Boolean(
    String(w.vodafoneCash || '').trim() ||
      String(w.etisalatCash || '').trim() ||
      String(w.orangeCash || '').trim() ||
      String(w.wePay || '').trim()
  );
}

export function needsFirstRunSetup(settings?: Partial<OwnerSettings> | null): boolean {
  if (!settings) return true;
  const validName = sanitizeOwnerName(settings.name, '') !== '';
  const validPhone = String(settings.phone || '').replace(/[^\d]/g, '').length >= 8;
  return !validName || !validPhone || !hasReceivingAccount(settings);
}
