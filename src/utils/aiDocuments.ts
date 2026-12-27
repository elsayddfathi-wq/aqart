import type * as XLSXTypes from 'xlsx';
import {
  Building,
  Invoice,
  MaintenanceRequest,
  OwnerObligation,
  Tenant,
  Unit,
} from '../types';
import { formatCairoMonthYear, getCairoDateParts, isInvoiceOverdue } from './cairoTime';

export type AIReportTopic = 'overdue' | 'properties' | 'tenants' | 'financial' | 'all_summary';
export type AIReportFormat = 'xlsx' | 'csv' | 'pdf';

export interface GeneratedReportArtifact {
  fileName: string;
  mimeType: string;
  topic: AIReportTopic;
  format: AIReportFormat;
  rowCount: number;
  summaryText: string;
  blob: Blob;
  csvText?: string;
}

export interface AIReportDataset {
  ownerName: string;
  currencyShort: string;
  buildings: Building[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  obligations: OwnerObligation[];
  maintenanceRequests: MaintenanceRequest[];
}

function setFormulaCell(
  ws: XLSXTypes.WorkSheet,
  addr: string,
  formula: string,
  fallbackValue: number,
  numFmt = '#,##0.00'
) {
  ws[addr] = { t: 'n', f: formula, v: fallbackValue, z: numFmt };
}

function applyRtlAndBounds(
  ws: XLSXTypes.WorkSheet,
  colWidths: number[],
  lastColLetter: string,
  lastDataRow: number
) {
  ws['!views'] = [{ rightToLeft: true }];
  ws['!cols'] = colWidths.map((wch) => ({ wch }));
  if (lastDataRow >= 2) {
    ws['!autofilter'] = { ref: `A1:${lastColLetter}${lastDataRow}` };
  }
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowsToCsv(rows: Array<Array<string | number>>): string {
  const body = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
  return `\uFEFF${body}`;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPrintableHtmlDocument(params: {
  title: string;
  ownerName: string;
  isoDate: string;
  currencyShort: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  totalsNote?: string;
}): string {
  const thead = params.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const tbody =
    params.rows.length === 0
      ? `<tr><td colspan="${params.headers.length}" style="text-align:center;color:#64748b;">لا توجد سجلات مطابقة</td></tr>`
      : params.rows
          .map(
            (r) =>
              `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`
          )
          .join('');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(params.title)} — عقاراتي</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    body { font-family: "Cairo", "Segoe UI", Tahoma, Arial, sans-serif; background:#ffffff; color:#0f172a; margin:0; padding:24px; }
    .hdr { border-bottom: 2px solid #b48a1e; padding-bottom:12px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:flex-end; }
    .hdr h1 { margin:0; font-size:20px; color:#0a1428; }
    .meta { font-size:12px; color:#475569; margin-top:4px; }
    table { width:100%; border-collapse:collapse; font-size:12px; }
    th { background:#0a1428; color:#f3dc93; padding:8px 10px; text-align:right; border:1px solid #cbd5e1; }
    td { padding:7px 10px; border:1px solid #cbd5e1; }
    tr:nth-child(even) td { background:#f8fafc; }
    .note { margin-top:14px; font-size:12px; font-weight:700; color:#0f172a; background:#fef9c3; padding:10px 12px; border:1px solid #fde047; border-radius:8px; }
    @media print { .print-hint { display:none; } body { padding:0; } }
    .print-hint { margin-bottom:14px; padding:10px 12px; background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px; font-size:12px; }
  </style>
</head>
<body>
  <div class="print-hint">ملف تقرير رسمي جاهز للطباعة أو الحفظ كـ PDF (اضغط Ctrl+P ثم Save as PDF).</div>
  <div class="hdr">
    <div>
      <h1>عقاراتي — ${escapeHtml(params.title)}</h1>
      <div class="meta">المالك: ${escapeHtml(params.ownerName)} | العملة: ${escapeHtml(params.currencyShort)} | التاريخ: ${escapeHtml(params.isoDate)}</div>
    </div>
    <button onclick="window.print()" class="print-hint" style="cursor:pointer;font-weight:700;">طباعة / حفظ PDF</button>
  </div>
  <table>
    <thead><tr>${thead}</tr></thead>
    <tbody>${tbody}</tbody>
  </table>
  ${params.totalsNote ? `<div class="note">${escapeHtml(params.totalsNote)}</div>` : ''}
</body>
</html>`;
}

export async function generateAIDocumentReport(params: {
  topic: AIReportTopic;
  format: AIReportFormat;
  dataset: AIReportDataset;
}): Promise<GeneratedReportArtifact> {
  const { topic, format, dataset } = params;
  const { isoDate, monthKey } = getCairoDateParts();
  const XLSX = await import('xlsx');

  const activeTenants = dataset.tenants.filter((t) => t.status === 'active');
  const openInvoices = dataset.invoices.filter((i) => i.status !== 'paid');
  const overdueInvoices = openInvoices.filter((i) => isInvoiceOverdue(i.dueDate, i.status, isoDate, i.graceDays));

  let titleAr = 'تقرير محفظة عقاراتي';
  let sheetName = 'التقرير';
  let headers: string[] = [];
  let rows: Array<Array<string | number>> = [];
  let colWidths: number[] = [];
  let lastCol = 'F';
  let totalsNote = '';

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  if (topic === 'overdue') {
    titleAr = 'تقرير المستأجرين المتأخرين والمستحقات المفتوحة';
    sheetName = 'المتأخرون';
    headers = ['المستأجر', 'الهاتف', 'الوحدة', 'الشهر', 'الاستحقاق', 'المبلغ', 'المدفوع', 'المتبقي', 'الحالة'];
    const targetList = overdueInvoices.length > 0 ? overdueInvoices : openInvoices;
    rows = targetList.map((inv) => {
      const ten = dataset.tenants.find((t) => t.id === inv.tenantId);
      const rem = Math.max(0, inv.amount - inv.paidAmount);
      const statusLbl = inv.remindersStopped
        ? 'موقوف التذكير'
        : isInvoiceOverdue(inv.dueDate, inv.status, isoDate, inv.graceDays)
          ? 'متأخر'
          : inv.status === 'partial'
            ? 'سداد جزئي'
            : 'مفتوح';
      return [
        inv.tenantName,
        ten?.phone || '—',
        inv.unitLabel,
        inv.monthKey,
        inv.dueDate,
        Number(inv.amount) || 0,
        Number(inv.paidAmount) || 0,
        rem,
        statusLbl,
      ];
    });
    colWidths = [22, 16, 22, 12, 14, 14, 14, 14, 16];
    lastCol = 'I';

    const totAmt = targetList.reduce((s, i) => s + i.amount, 0);
    const totPaid = targetList.reduce((s, i) => s + i.paidAmount, 0);
    const totRem = targetList.reduce((s, i) => s + Math.max(0, i.amount - i.paidAmount), 0);
    totalsNote = `إجمالي المستحقات المفتوحة: ${totAmt} ${dataset.currencyShort} | المحصل: ${totPaid} | المتبقي: ${totRem} ${dataset.currencyShort}`;

    const aoa: Array<Array<string | number>> = [headers, ...rows];
    const lastDataRow = aoa.length;
    if (rows.length > 0) {
      aoa.push(['الإجمالي', '', '', '', '', totAmt, totPaid, totRem, '']);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    rows.forEach((r, i) => {
      const rn = i + 2;
      setFormulaCell(ws, `H${rn}`, `MAX(0,F${rn}-G${rn})`, Number(r[7]) || 0);
    });
    if (rows.length > 0) {
      const tr = lastDataRow + 1;
      setFormulaCell(ws, `F${tr}`, `SUM(F2:F${lastDataRow})`, totAmt);
      setFormulaCell(ws, `G${tr}`, `SUM(G2:G${lastDataRow})`, totPaid);
      setFormulaCell(ws, `H${tr}`, `SUM(H2:H${lastDataRow})`, totRem);
    }
    applyRtlAndBounds(ws, colWidths, lastCol, lastDataRow);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  } else if (topic === 'properties') {
    titleAr = 'تقرير العقارات والوحدات وحالة الإشغال';
    sheetName = 'العقارات والوحدات';
    headers = ['العمارة', 'العنوان', 'رقم الوحدة', 'الدور', 'الحالة', 'عداد الكهرباء', 'عداد المياه'];
    rows = dataset.units.map((u) => {
      const b = dataset.buildings.find((bld) => bld.id === u.buildingId);
      return [
        u.buildingName || b?.name || '—',
        b?.address || '—',
        u.unitNumber,
        u.floor || '—',
        u.status === 'occupied' ? 'مؤجرة' : 'شاغرة',
        u.electricityMeterNumber || '—',
        u.waterMeterNumber || '—',
      ];
    });
    if (rows.length === 0 && dataset.buildings.length > 0) {
      rows = dataset.buildings.map((b) => [b.name, b.address || '—', '—', '—', 'عمارة بدون وحدات', '—', '—']);
    }
    colWidths = [22, 26, 14, 10, 14, 18, 18];
    lastCol = 'G';
    const vacant = dataset.units.filter((u) => u.status === 'vacant').length;
    totalsNote = `إجمالي العمارات: ${dataset.buildings.length} | الوحدات: ${dataset.units.length} | الشاغرة: ${vacant}`;
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    applyRtlAndBounds(ws, colWidths, lastCol, rows.length + 1);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  } else if (topic === 'tenants') {
    titleAr = 'تقرير المستأجرين النشطين والعقود';
    sheetName = 'المستأجرون';
    headers = ['الاسم', 'الهاتف', 'الوحدة', 'الإيجار الشهري', 'بداية العقد', 'نهاية العقد', 'كود المرجع'];
    rows = activeTenants.map((t) => [
      t.fullName,
      t.phone || '—',
      t.unitLabel,
      Number(t.monthlyRent) || 0,
      t.contractStart || '—',
      t.contractEnd || '—',
      t.paymentRefCode,
    ]);
    colWidths = [22, 16, 22, 15, 14, 14, 16];
    lastCol = 'G';
    const totalMonthlyRent = activeTenants.reduce((s, t) => s + (t.monthlyRent || 0), 0);
    totalsNote = `المستأجرون النشطون: ${activeTenants.length} | إجمالي الإيجارات الشهرية: ${totalMonthlyRent} ${dataset.currencyShort}`;
    const aoa: Array<Array<string | number>> = [headers, ...rows];
    const lastDataRow = aoa.length;
    if (rows.length > 0) {
      aoa.push(['الإجمالي', '', '', totalMonthlyRent, '', '', '']);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (rows.length > 0) {
      setFormulaCell(ws, `D${lastDataRow + 1}`, `SUM(D2:D${lastDataRow})`, totalMonthlyRent);
    }
    applyRtlAndBounds(ws, colWidths, lastCol, lastDataRow);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  } else {
    // 'financial' or 'all_summary'
    titleAr =
      topic === 'financial'
        ? `التقرير المالي الشهري (${formatCairoMonthYear(monthKey)})`
        : 'التقرير الشامل لمحفظة عقاراتي';
    sheetName = 'الملخص المالي';
    headers = ['العمارة', 'العملة', 'المتوقع للشهر', 'المحصل الفعلي', 'المصروفات والالتزامات', 'الصافي'];

    rows = dataset.buildings.map((b) => {
      const mInvs = dataset.invoices.filter((i) => i.buildingId === b.id && i.monthKey === monthKey);
      const expected = mInvs.reduce((s, i) => s + i.amount, 0);
      const income = mInvs.reduce((s, i) => s + i.paidAmount, 0);
      const bExp = (b.expenses || [])
        .filter((e) => e.date.startsWith(monthKey))
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const staffExp = (b.staff || []).reduce((s, st) => s + (Number(st.monthlySalary) || 0), 0);
      const obExp = dataset.obligations
        .filter((o) => o.buildingId === b.id && o.dueDate.startsWith(monthKey))
        .reduce((s, o) => s + (Number(o.amount) || 0), 0);
      const maintExp = dataset.maintenanceRequests
        .filter((m) => m.buildingId === b.id)
        .reduce((s, m) => s + (Number(m.cost) || 0), 0);
      const expenses = bExp + staffExp + obExp + maintExp;
      return [b.name, dataset.currencyShort, expected, income, expenses, income - expenses];
    });

    const totExp = rows.reduce((s, r) => s + Number(r[2]), 0);
    const totInc = rows.reduce((s, r) => s + Number(r[3]), 0);
    const totCosts = rows.reduce((s, r) => s + Number(r[4]), 0);
    const totNet = totInc - totCosts;
    colWidths = [24, 10, 16, 16, 20, 16];
    lastCol = 'F';
    totalsNote = `المتوقع: ${totExp} | المحصل: ${totInc} | المصروفات: ${totCosts} | الصافي: ${totNet} ${dataset.currencyShort}`;

    const aoa: Array<Array<string | number>> = [headers, ...rows];
    const lastDataRow = aoa.length;
    if (rows.length > 0) {
      aoa.push(['الإجمالي', dataset.currencyShort, totExp, totInc, totCosts, totNet]);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    rows.forEach((r, idx) => {
      const rn = idx + 2;
      setFormulaCell(ws, `F${rn}`, `D${rn}-E${rn}`, Number(r[5]) || 0);
    });
    if (rows.length > 0) {
      const tr = lastDataRow + 1;
      setFormulaCell(ws, `C${tr}`, `SUM(C2:C${lastDataRow})`, totExp);
      setFormulaCell(ws, `D${tr}`, `SUM(D2:D${lastDataRow})`, totInc);
      setFormulaCell(ws, `E${tr}`, `SUM(E2:E${lastDataRow})`, totCosts);
      setFormulaCell(ws, `F${tr}`, `D${tr}-E${tr}`, totNet);
    }
    applyRtlAndBounds(ws, colWidths, lastCol, lastDataRow);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    if (topic === 'all_summary') {
      const lateAoa: Array<Array<string | number>> = [
        ['المستأجر', 'الوحدة', 'الشهر', 'المتبقي'],
        ...overdueInvoices.map((inv) => [
          inv.tenantName,
          inv.unitLabel,
          inv.monthKey,
          Math.max(0, inv.amount - inv.paidAmount),
        ]),
      ];
      const lateWs = XLSX.utils.aoa_to_sheet(lateAoa);
      applyRtlAndBounds(lateWs, [22, 22, 12, 16], 'D', lateAoa.length);
      XLSX.utils.book_append_sheet(wb, lateWs, 'المتأخرون');
    }
  }

  const baseName = `aqarati-${topic}-${isoDate}`;

  if (format === 'csv') {
    const csvText = rowsToCsv([headers, ...rows]);
    return {
      fileName: `${baseName}.csv`,
      mimeType: 'text/csv;charset=utf-8',
      topic,
      format,
      rowCount: rows.length,
      summaryText: `${titleAr} (${rows.length} صف — ملف CSV متوافق مع العربية)`,
      blob: new Blob([csvText], { type: 'text/csv;charset=utf-8' }),
      csvText,
    };
  }

  if (format === 'pdf') {
    const html = buildPrintableHtmlDocument({
      title: titleAr,
      ownerName: dataset.ownerName,
      isoDate,
      currencyShort: dataset.currencyShort,
      headers,
      rows,
      totalsNote,
    });
    return {
      fileName: `${baseName}-print.html`,
      mimeType: 'text/html;charset=utf-8',
      topic,
      format,
      rowCount: rows.length,
      summaryText: `${titleAr} (${rows.length} صف — جاهز للطباعة / Save as PDF)`,
      blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
    };
  }

  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return {
    fileName: `${baseName}.xlsx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    topic,
    format: 'xlsx',
    rowCount: rows.length,
    summaryText: `${titleAr} (${rows.length} صف — Excel RTL مع معادلات)`,
    blob: new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  };
}
