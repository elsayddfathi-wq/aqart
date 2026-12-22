import { getCairoDateParts } from './cairoTime';
import { buildSafeBackupJson, validateBackupPayloadJson } from './validation';

const KEY_PREFIX = 'aqarati_auto_local_backup_v1_';

export interface LocalBackupMeta {
  ownerId: string;
  backupDate: string;
  savedAt: string;
  strippedPhotos: boolean;
  counts: {
    buildings: number;
    units: number;
    tenants: number;
    invoices: number;
    meterReadings: number;
    obligations: number;
    maintenance: number;
  };
  json: string;
}

function getStorageKey(ownerId: string): string {
  const safe = String(ownerId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return `${KEY_PREFIX}${safe}`;
}

export function saveAutoLocalBackup(params: {
  ownerId: string;
  buildings: unknown[];
  units: unknown[];
  tenants: unknown[];
  archivedTenants: unknown[];
  invoices: unknown[];
  meterReadings: unknown[];
  obligations: unknown[];
  maintenanceRequests: unknown[];
}): LocalBackupMeta | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  if (!params.ownerId) return null;

  const { isoDate } = getCairoDateParts();
  const payload: Record<string, unknown> = {
    ownerId: params.ownerId,
    backupDate: isoDate,
    exportedAt: new Date().toISOString(),
    buildings: params.buildings,
    units: params.units,
    tenants: params.tenants,
    archivedTenants: params.archivedTenants,
    invoices: params.invoices,
    meterReadings: params.meterReadings,
    obligations: params.obligations,
    maintenanceRequests: params.maintenanceRequests,
  };

  try {
    const { json, strippedPhotos } = buildSafeBackupJson(payload, 450000);
    const check = validateBackupPayloadJson(json, params.ownerId);
    if (!check.ok || !check.counts) return null;

    const record: LocalBackupMeta = {
      ownerId: params.ownerId,
      backupDate: isoDate,
      savedAt: new Date().toISOString(),
      strippedPhotos,
      counts: check.counts,
      json,
    };
    window.localStorage.setItem(getStorageKey(params.ownerId), JSON.stringify(record));
    return record;
  } catch {
    // Quota full or unavailable localStorage — fail gracefully without breaking app flow
    return null;
  }
}

export function readAutoLocalBackup(ownerId: string): LocalBackupMeta | null {
  if (typeof window === 'undefined' || !window.localStorage || !ownerId) return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(ownerId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalBackupMeta>;
    if (!parsed || typeof parsed.json !== 'string') return null;
    const check = validateBackupPayloadJson(parsed.json, ownerId);
    if (!check.ok || !check.counts) return null;
    return {
      ownerId,
      backupDate: parsed.backupDate || check.backupDate || '',
      savedAt: parsed.savedAt || '',
      strippedPhotos: Boolean(parsed.strippedPhotos ?? check.strippedPhotos),
      counts: check.counts,
      json: parsed.json,
    };
  } catch {
    return null;
  }
}
