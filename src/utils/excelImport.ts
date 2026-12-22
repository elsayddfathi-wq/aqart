import { Building, OwnerSettings, Tenant, Unit } from '../types';
import { getCairoDateParts } from './cairoTime';
import { clampInt, clampMoney, clampText, generatePaymentRefCode } from './validation';

export interface ParsedExcelTenantRow {
  rowNumber: number;
  buildingName: string;
  unitNumber: string;
  floor: string;
  fullName: string;
  phone: string;
  nationalId: string;
  monthlyRent: number;
  rentDueDay: number;
  contractStart: string;
  contractEnd: string;
  securityDepositAmount: number;
  annualIncreasePercent: number;
}

export interface ExcelImportParseResult {
  validRows: ParsedExcelTenantRow[];
  errors: string[];
  skippedDuplicates: number;
}

function getField(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    if (key in row && row[key] !== undefined && row[key] !== null) {
      const val = String(row[key]).trim();
      if (val) return val;
    }
  }
  return '';
}

function normalizeDateCell(raw: string, fallback: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) {
    const [y, m, d] = s.split('/');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) {
    const [d, m, y] = s.split('/');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return fallback;
}

function parsePositiveNumber(raw: string): number {
  const normalized = raw.replace(/[,،\s]/g, '').replace(/[٠-٩]/g, (ch) =>
    String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch))
  );
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return NaN;
  return num;
}

export function parseImportRows(
  rawRows: Array<Record<string, unknown>>,
  existingTenants: Tenant[]
): ExcelImportParseResult {
  const validRows: ParsedExcelTenantRow[] = [];
  const errors: string[] = [];
  let skippedDuplicates = 0;
  const today = getCairoDateParts().isoDate;
  const nextYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;

  const existingKeys = new Set(
    existingTenants
      .filter((t) => t.status === 'active')
      .map((t) => `${t.fullName.trim().toLowerCase()}::${t.unitLabel.trim().toLowerCase()}`)
  );
  const seenInFile = new Set<string>();

  rawRows.forEach((row, idx) => {
    const rowNumber = idx + 2; // Excel row 1 is header
    const buildingName = clampText(
      getField(row, ['العمارة', 'اسم العمارة', 'اسم_العمارة', 'building', 'Building']),
      120
    );
    const unitNumber = clampText(
      getField(row, ['الوحدة', 'رقم الوحدة', 'رقم_الوحدة', 'unit', 'Unit']),
      40
    );
    const floor = clampText(getField(row, ['الدور', 'floor', 'Floor']), 20);
    const fullName = clampText(
      getField(row, ['المستأجر', 'اسم المستأجر', 'اسم_المستأجر', 'الاسم', 'tenant', 'name']),
      120
    );
    const phone = clampText(getField(row, ['الهاتف', 'الموبايل', 'phone', 'Phone']), 30);
    const nationalId = clampText(
      getField(row, ['الرقم القومي', 'الرقم_القومي', 'nationalId', 'NationalId']),
      20
    );
    const rentRaw = getField(row, [
      'الإيجار',
      'الإيجار الشهري',
      'الإيجار_الشهري',
      'الايجار',
      'rent',
      'monthlyRent',
    ]);
    const dueDayRaw = getField(row, [
      'يوم الاستحقاق',
      'يوم_الاستحقاق',
      'الاستحقاق',
      'dueDay',
      'rentDueDay',
    ]);
    const startRaw = getField(row, ['بداية العقد', 'بداية_العقد', 'contractStart']);
    const endRaw = getField(row, ['نهاية العقد', 'نهاية_العقد', 'contractEnd']);
    const depositRaw = getField(row, ['التأمين', 'مبلغ التأمين', 'deposit', 'securityDeposit']);
    const incRaw = getField(row, ['الزيادة السنوية', 'نسبة الزيادة', 'annualIncrease']);

    if (!buildingName && !unitNumber && !fullName) {
      return; // Skip blank line
    }
    if (!buildingName || !unitNumber || !fullName) {
      errors.push(`صف ${rowNumber}: يجب إدخال العمارة ورقم الوحدة واسم المستأجر.`);
      return;
    }

    const parsedRent = parsePositiveNumber(rentRaw);
    if (!Number.isFinite(parsedRent) || parsedRent <= 0) {
      errors.push(`صف ${rowNumber} (${fullName}): قيمة الإيجار غير صالحة.`);
      return;
    }

    const unitLabel = `${buildingName} · ${unitNumber}`;
    const dupKey = `${fullName.toLowerCase()}::${unitLabel.toLowerCase()}`;
    if (existingKeys.has(dupKey) || seenInFile.has(dupKey)) {
      skippedDuplicates += 1;
      return;
    }
    seenInFile.add(dupKey);

    const parsedDeposit = depositRaw ? parsePositiveNumber(depositRaw) : 0;
    const parsedInc = incRaw ? parsePositiveNumber(incRaw) : 10;

    validRows.push({
      rowNumber,
      buildingName,
      unitNumber,
      floor,
      fullName,
      phone,
      nationalId,
      monthlyRent: clampMoney(parsedRent),
      rentDueDay: clampInt(dueDayRaw ? Number(dueDayRaw) : 1, 1, 28),
      contractStart: normalizeDateCell(startRaw, today),
      contractEnd: normalizeDateCell(endRaw, nextYear),
      securityDepositAmount: Number.isFinite(parsedDeposit) ? clampMoney(parsedDeposit) : 0,
      annualIncreasePercent: Number.isFinite(parsedInc) ? clampMoney(Math.min(100, parsedInc)) : 10,
    });
  });

  return { validRows, errors, skippedDuplicates };
}

export async function parseExcelFile(
  file: File,
  existingTenants: Tenant[]
): Promise<ExcelImportParseResult> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    return { validRows: [], errors: ['الملف لا يحتوي على أي ورقة بيانات.'], skippedDuplicates: 0 };
  }
  const sheet = wb.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  return parseImportRows(rawRows, existingTenants);
}

export async function downloadExcelImportTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const today = getCairoDateParts().isoDate;
  const nextYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const ws = XLSX.utils.json_to_sheet([
    {
      العمارة: 'مثال: عمارة النور',
      رقم_الوحدة: '101',
      الدور: 'الأول',
      اسم_المستأجر: 'اسم المستأجر',
      الهاتف: '01000000000',
      الرقم_القومي: '',
      الإيجار_الشهري: 5000,
      يوم_الاستحقاق: 1,
      بداية_العقد: today,
      نهاية_العقد: nextYear,
      التأمين: 5000,
      الزيادة_السنوية: 10,
    },
  ]);
  ws['!views'] = [{ rightToLeft: true }];
  ws['!cols'] = [
    { wch: 22 },
    { wch: 14 },
    { wch: 12 },
    { wch: 22 },
    { wch: 16 },
    { wch: 18 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
  ];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'نموذج الاستيراد');
  XLSX.writeFile(wb, 'aqarati-import-template.xlsx');
}

export async function executeExcelImportToFirestore(params: {
  ownerId: string;
  rows: ParsedExcelTenantRow[];
  existingBuildings: Building[];
  existingUnits: Unit[];
  settings: OwnerSettings | null;
  saveBuildingFn: (
    ownerId: string,
    input: Omit<Building, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<string>;
  saveUnitFn: (
    ownerId: string,
    input: Omit<Unit, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<string>;
  saveTenantFn: (
    ownerId: string,
    input: Omit<
      Tenant,
      'id' | 'ownerId' | 'status' | 'archivedAt' | 'archiveReason' | 'createdAt' | 'updatedAt'
    >,
    existingId?: string,
    settings?: OwnerSettings | null
  ) => Promise<string>;
}): Promise<{ imported: number; createdBuildings: number; createdUnits: number; errors: string[] }> {
  const { ownerId, rows, settings, saveBuildingFn, saveUnitFn, saveTenantFn } = params;
  const buildingMap = new Map<string, { id: string; name: string }>();
  for (const b of params.existingBuildings) {
    buildingMap.set(b.name.trim().toLowerCase(), { id: b.id, name: b.name });
  }
  const unitMap = new Map<string, { id: string; buildingId: string; unitNumber: string }>();
  for (const u of params.existingUnits) {
    unitMap.set(`${u.buildingId}::${u.unitNumber.trim().toLowerCase()}`, {
      id: u.id,
      buildingId: u.buildingId,
      unitNumber: u.unitNumber,
    });
  }

  let imported = 0;
  let createdBuildings = 0;
  let createdUnits = 0;
  const errors: string[] = [];

  for (const row of rows) {
    try {
      const bKey = row.buildingName.trim().toLowerCase();
      let bEntry = buildingMap.get(bKey);
      if (!bEntry) {
        const bId = await saveBuildingFn(ownerId, {
          name: row.buildingName,
          address: '',
          notes: '',
          imageUrl: '',
          electricityBillAmount: 0,
          electricityBillMonth: '',
          waterBillAmount: 0,
          waterBillMonth: '',
          staff: [],
          expenses: [],
        });
        bEntry = { id: bId, name: row.buildingName };
        buildingMap.set(bKey, bEntry);
        createdBuildings += 1;
      }

      const uKey = `${bEntry.id}::${row.unitNumber.trim().toLowerCase()}`;
      let uEntry = unitMap.get(uKey);
      if (!uEntry) {
        const uId = await saveUnitFn(ownerId, {
          buildingId: bEntry.id,
          buildingName: bEntry.name,
          unitNumber: row.unitNumber,
          floor: row.floor,
          status: 'vacant',
          vacantSince: '',
          electricityMeterNumber: '',
          electricityMeterType: 'prepaid',
          waterMeterNumber: '',
          waterMeterType: 'prepaid',
        });
        uEntry = { id: uId, buildingId: bEntry.id, unitNumber: row.unitNumber };
        unitMap.set(uKey, uEntry);
        createdUnits += 1;
      }

      await saveTenantFn(
        ownerId,
        {
          buildingId: bEntry.id,
          unitId: uEntry.id,
          unitLabel: `${bEntry.name} · ${uEntry.unitNumber}`,
          fullName: row.fullName,
          phone: row.phone,
          nationalId: row.nationalId,
          idPhotoUrl: '',
          contractFileUrl: '',
          contractFileName: '',
          contractStart: row.contractStart,
          contractEnd: row.contractEnd,
          monthlyRent: row.monthlyRent,
          rentDueDay: row.rentDueDay,
          securityDepositAmount: row.securityDepositAmount,
          securityDepositReturned: false,
          annualIncreasePercent: row.annualIncreasePercent,
          annualIncreaseDate: row.contractEnd,
          prepaidUntilMonth: '',
          paymentRefCode: generatePaymentRefCode(uEntry.unitNumber),
          privateNote: '',
          rating: 'committed',
        },
        undefined,
        settings
      );
      imported += 1;
    } catch (err) {
      errors.push(
        `صف ${row.rowNumber} (${row.fullName}): ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
      );
    }
  }

  return { imported, createdBuildings, createdUnits, errors };
}
