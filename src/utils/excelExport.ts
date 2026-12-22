import type * as XLSXTypes from 'xlsx';
import { Building, Invoice, OwnerObligation } from '../types';

export interface FinancialReportBuildingRow {
  building: Building;
  expected: number;
  income: number;
  expenses: number;
  net: number;
  rate: number;
  lateCount: number;
}

export interface FinancialReportForecastRow {
  monthKey: string;
  label: string;
  projectedIncome: number;
  recurringObligations: number;
  projectedNet: number;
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

export function buildFinancialReportWorkbook(
  XLSX: typeof XLSXTypes,
  params: {
    selectedMonth: string;
    currencyShort: string;
    buildingRows: FinancialReportBuildingRow[];
    lateTenantsInScope: Invoice[];
    forecastRows: FinancialReportForecastRow[];
    obligations: OwnerObligation[];
    buildings: Building[];
    selectedBuildingId: string;
  }
): XLSXTypes.WorkBook {
  const {
    selectedMonth,
    currencyShort,
    buildingRows,
    lateTenantsInScope,
    forecastRows,
    obligations,
    buildings,
    selectedBuildingId,
  } = params;

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  // 1) Building Summary Sheet (with live formulas, net profit, collection %, and TOTAL row)
  const summaryAoa: Array<Array<string | number>> = [
    [
      'العمارة',
      'العملة',
      'الإيجار المتوقع',
      'المحصل الفعلي',
      'المصروفات',
      'صافي الربح',
      'نسبة التحصيل %',
      'حالات التأخير',
    ],
    ...buildingRows.map((r) => [
      r.building.name,
      currencyShort,
      Number(r.expected) || 0,
      Number(r.income) || 0,
      Number(r.expenses) || 0,
      Number(r.net) || 0,
      Number(r.rate) || 0,
      Number(r.lateCount) || 0,
    ]),
  ];
  const sumLastDataRow = summaryAoa.length;
  const totalExpected = buildingRows.reduce((s, r) => s + r.expected, 0);
  const totalIncome = buildingRows.reduce((s, r) => s + r.income, 0);
  const totalExpenses = buildingRows.reduce((s, r) => s + r.expenses, 0);
  const totalNet = totalIncome - totalExpenses;
  const totalRate = totalExpected > 0 ? Math.round((totalIncome / totalExpected) * 1000) / 10 : 0;
  const totalLate = buildingRows.reduce((s, r) => s + r.lateCount, 0);

  if (buildingRows.length > 0) {
    summaryAoa.push([
      'الإجمالي',
      currencyShort,
      totalExpected,
      totalIncome,
      totalExpenses,
      totalNet,
      totalRate,
      totalLate,
    ]);
  }

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryAoa);
  buildingRows.forEach((r, idx) => {
    const rowNum = idx + 2;
    if (summarySheet[`C${rowNum}`]) summarySheet[`C${rowNum}`].z = '#,##0.00';
    if (summarySheet[`D${rowNum}`]) summarySheet[`D${rowNum}`].z = '#,##0.00';
    if (summarySheet[`E${rowNum}`]) summarySheet[`E${rowNum}`].z = '#,##0.00';
    setFormulaCell(summarySheet, `F${rowNum}`, `D${rowNum}-E${rowNum}`, r.net);
    setFormulaCell(
      summarySheet,
      `G${rowNum}`,
      `IF(C${rowNum}>0,ROUND(D${rowNum}/C${rowNum}*100,1),0)`,
      r.rate,
      '0.0'
    );
  });
  if (buildingRows.length > 0) {
    const totRow = sumLastDataRow + 1;
    setFormulaCell(summarySheet, `C${totRow}`, `SUM(C2:C${sumLastDataRow})`, totalExpected);
    setFormulaCell(summarySheet, `D${totRow}`, `SUM(D2:D${sumLastDataRow})`, totalIncome);
    setFormulaCell(summarySheet, `E${totRow}`, `SUM(E2:E${sumLastDataRow})`, totalExpenses);
    setFormulaCell(summarySheet, `F${totRow}`, `D${totRow}-E${totRow}`, totalNet);
    setFormulaCell(
      summarySheet,
      `G${totRow}`,
      `IF(C${totRow}>0,ROUND(D${totRow}/C${totRow}*100,1),0)`,
      totalRate,
      '0.0'
    );
    setFormulaCell(summarySheet, `H${totRow}`, `SUM(H2:H${sumLastDataRow})`, totalLate, '0');
  }
  applyRtlAndBounds(summarySheet, [24, 10, 16, 16, 16, 16, 16, 14], 'H', sumLastDataRow);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'ملخص العمارات');

  // 2) Late / Overdue Tenants Sheet
  const lateAoa: Array<Array<string | number>> = [
    ['المستأجر', 'الوحدة', 'تاريخ الاستحقاق', 'العملة', 'الإيجار', 'المدفوع', 'المتبقي'],
    ...lateTenantsInScope.map((inv) => [
      inv.tenantName,
      inv.unitLabel,
      inv.dueDate,
      currencyShort,
      Number(inv.amount) || 0,
      Number(inv.paidAmount) || 0,
      Math.max(0, (Number(inv.amount) || 0) - (Number(inv.paidAmount) || 0)),
    ]),
  ];
  const lateLastDataRow = lateAoa.length;
  const lateTotalAmt = lateTenantsInScope.reduce((s, i) => s + i.amount, 0);
  const lateTotalPaid = lateTenantsInScope.reduce((s, i) => s + i.paidAmount, 0);
  const lateTotalRem = lateTenantsInScope.reduce((s, i) => s + Math.max(0, i.amount - i.paidAmount), 0);

  if (lateTenantsInScope.length > 0) {
    lateAoa.push(['الإجمالي', '', '', currencyShort, lateTotalAmt, lateTotalPaid, lateTotalRem]);
  }
  const lateSheet = XLSX.utils.aoa_to_sheet(lateAoa);
  lateTenantsInScope.forEach((inv, idx) => {
    const rowNum = idx + 2;
    if (lateSheet[`E${rowNum}`]) lateSheet[`E${rowNum}`].z = '#,##0.00';
    if (lateSheet[`F${rowNum}`]) lateSheet[`F${rowNum}`].z = '#,##0.00';
    setFormulaCell(
      lateSheet,
      `G${rowNum}`,
      `MAX(0,E${rowNum}-F${rowNum})`,
      Math.max(0, inv.amount - inv.paidAmount)
    );
  });
  if (lateTenantsInScope.length > 0) {
    const totRow = lateLastDataRow + 1;
    setFormulaCell(lateSheet, `E${totRow}`, `SUM(E2:E${lateLastDataRow})`, lateTotalAmt);
    setFormulaCell(lateSheet, `F${totRow}`, `SUM(F2:F${lateLastDataRow})`, lateTotalPaid);
    setFormulaCell(lateSheet, `G${totRow}`, `SUM(G2:G${lateLastDataRow})`, lateTotalRem);
  }
  applyRtlAndBounds(lateSheet, [24, 22, 16, 10, 15, 15, 15], 'G', lateLastDataRow);
  XLSX.utils.book_append_sheet(wb, lateSheet, 'المتأخرون');

  // 3) Expenses & Obligations Sheet for the selected month
  const scopedBuildings =
    selectedBuildingId === 'all'
      ? buildings
      : buildings.filter((b) => b.id === selectedBuildingId);

  const expenseRows: Array<[string, string, string, string, number, string]> = [];
  for (const b of scopedBuildings) {
    for (const ex of b.expenses || []) {
      if (ex.date.startsWith(selectedMonth)) {
        expenseRows.push([b.name, ex.title, ex.category || 'مصروف', ex.date, Number(ex.amount) || 0, 'مسجل']);
      }
    }
    if (b.electricityBillMonth === selectedMonth && (b.electricityBillAmount || 0) > 0) {
      expenseRows.push([b.name, 'فاتورة كهرباء العمارة', 'electricity_bill', selectedMonth, Number(b.electricityBillAmount) || 0, 'فاتورة']);
    }
    if (b.waterBillMonth === selectedMonth && (b.waterBillAmount || 0) > 0) {
      expenseRows.push([b.name, 'فاتورة مياه العمارة', 'water_bill', selectedMonth, Number(b.waterBillAmount) || 0, 'فاتورة']);
    }
    for (const st of b.staff || []) {
      if ((st.monthlySalary || 0) > 0) {
        expenseRows.push([b.name, `راتب: ${st.name} (${st.role})`, 'staff', selectedMonth, Number(st.monthlySalary) || 0, 'ثابت شهري']);
      }
    }
  }
  for (const ob of obligations) {
    if (!ob.dueDate.startsWith(selectedMonth)) continue;
    if (selectedBuildingId !== 'all' && ob.buildingId !== selectedBuildingId) continue;
    expenseRows.push([
      ob.buildingName || 'عام',
      ob.title,
      ob.category,
      ob.dueDate,
      Number(ob.amount) || 0,
      ob.status === 'paid' ? 'مدفوع' : 'غير مدفوع',
    ]);
  }

  const expAoa: Array<Array<string | number>> = [
    ['العمارة', 'البند', 'التصنيف', 'التاريخ', 'العملة', 'المبلغ', 'الحالة'],
    ...expenseRows.map((r) => [r[0], r[1], r[2], r[3], currencyShort, r[4], r[5]]),
  ];
  const expLastDataRow = expAoa.length;
  const expTotal = expenseRows.reduce((s, r) => s + r[4], 0);
  if (expenseRows.length > 0) {
    expAoa.push(['الإجمالي', '', '', '', currencyShort, expTotal, '']);
  }
  const expSheet = XLSX.utils.aoa_to_sheet(expAoa);
  expenseRows.forEach((_, idx) => {
    const rowNum = idx + 2;
    if (expSheet[`F${rowNum}`]) expSheet[`F${rowNum}`].z = '#,##0.00';
  });
  if (expenseRows.length > 0) {
    const totRow = expLastDataRow + 1;
    setFormulaCell(expSheet, `F${totRow}`, `SUM(F2:F${expLastDataRow})`, expTotal);
  }
  applyRtlAndBounds(expSheet, [22, 26, 18, 14, 10, 15, 14], 'G', expLastDataRow);
  XLSX.utils.book_append_sheet(wb, expSheet, 'المصروفات والالتزامات');

  // 4) 6-Month Forecast Sheet
  const forecastAoa: Array<Array<string | number>> = [
    ['الشهر', 'العملة', 'الدخل المتوقع', 'الالتزامات الدورية', 'الصافي المتوقع'],
    ...forecastRows.map((f) => [
      f.label,
      currencyShort,
      Number(f.projectedIncome) || 0,
      Number(f.recurringObligations) || 0,
      Number(f.projectedNet) || 0,
    ]),
  ];
  const fcLastDataRow = forecastAoa.length;
  const fcIncome = forecastRows.reduce((s, f) => s + f.projectedIncome, 0);
  const fcObs = forecastRows.reduce((s, f) => s + f.recurringObligations, 0);
  const fcNet = fcIncome - fcObs;
  if (forecastRows.length > 0) {
    forecastAoa.push(['إجمالي 6 شهور', currencyShort, fcIncome, fcObs, fcNet]);
  }
  const forecastSheet = XLSX.utils.aoa_to_sheet(forecastAoa);
  forecastRows.forEach((f, idx) => {
    const rowNum = idx + 2;
    if (forecastSheet[`C${rowNum}`]) forecastSheet[`C${rowNum}`].z = '#,##0.00';
    if (forecastSheet[`D${rowNum}`]) forecastSheet[`D${rowNum}`].z = '#,##0.00';
    setFormulaCell(forecastSheet, `E${rowNum}`, `C${rowNum}-D${rowNum}`, f.projectedNet);
  });
  if (forecastRows.length > 0) {
    const totRow = fcLastDataRow + 1;
    setFormulaCell(forecastSheet, `C${totRow}`, `SUM(C2:C${fcLastDataRow})`, fcIncome);
    setFormulaCell(forecastSheet, `D${totRow}`, `SUM(D2:D${fcLastDataRow})`, fcObs);
    setFormulaCell(forecastSheet, `E${totRow}`, `C${totRow}-D${totRow}`, fcNet);
  }
  applyRtlAndBounds(forecastSheet, [20, 10, 16, 18, 16], 'E', fcLastDataRow);
  XLSX.utils.book_append_sheet(wb, forecastSheet, 'توقعات 6 شهور');

  return wb;
}
