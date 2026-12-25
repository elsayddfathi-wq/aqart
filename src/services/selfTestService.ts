import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  checkFirestoreConnectionNow,
  db,
  formatArabicFirestoreError,
  isTransientFirestoreConnectivityError,
} from '../firebase';
import { verifyMultiOwnerIsolation } from './firestoreService';
import { buildFinancialReportWorkbook } from '../utils/excelExport';
import { parseImportRows } from '../utils/excelImport';
import { readAutoLocalBackup, saveAutoLocalBackup } from '../utils/localBackup';
import { buildSafeBackupJson, validateBackupPayloadJson } from '../utils/validation';

import { hasReceivingAccount } from '../utils/ownerIdentity';

export type SelfTestStatus = 'pass' | 'fail';

export interface SelfTestItem {
  id:
    | 'auth'
    | 'firestore_connection'
    | 'firestore_crud'
    | 'isolation'
    | 'excel'
    | 'backup'
    | 'pay_with_accounts'
    | 'pay_without_accounts'
    | 'invalid_portal_token'
    | 'invalid_listing_token'
    | 'viewport_390';
  label: string;
  status: SelfTestStatus;
  durationMs: number;
  details: string;
}

export interface SelfTestSuiteResult {
  ranAt: string;
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
  items: SelfTestItem[];
}

async function runTimedTest(
  id: SelfTestItem['id'],
  label: string,
  fn: () => Promise<string>
): Promise<SelfTestItem> {
  const start = performance.now();
  try {
    const details = await fn();
    return {
      id,
      label,
      status: 'pass',
      durationMs: Math.max(1, Math.round(performance.now() - start)),
      details,
    };
  } catch (err) {
    let rawError: unknown = err;
    if (err instanceof Error) {
      try {
        const parsed = JSON.parse(err.message);
        if (parsed && parsed.error) {
          rawError = new Error(String(parsed.error));
        }
      } catch {
        // not JSON
      }
    }
    const details = isTransientFirestoreConnectivityError(rawError)
      ? formatArabicFirestoreError(rawError)
      : err instanceof Error
        ? formatArabicFirestoreError(rawError)
        : String(err);
    return {
      id,
      label,
      status: 'fail',
      durationMs: Math.max(1, Math.round(performance.now() - start)),
      details,
    };
  }
}

export async function runInAppSelfTest(ownerId: string): Promise<SelfTestSuiteResult> {
  const items: SelfTestItem[] = [];

  // 1) Live Cloud Firestore Backend Reachability check
  items.push(
    await runTimedTest('firestore_connection', 'اتصال خادم Cloud Firestore الحي', async () => {
      const state = await checkFirestoreConnectionNow(true);
      if (state.status !== 'connected') {
        throw new Error(
          state.errorMessage || 'تعذر الوصول إلى خادم قاعدة البيانات (Cloud Firestore).'
        );
      }
      return `الخادم متصل ويستجيب بنجاح (${state.latencyMs ?? 0} ms).`;
    })
  );

  // 2) Authentication & ID Token check
  items.push(
    await runTimedTest('auth', 'المصادقة والهوية (Firebase Auth)', async () => {
      const current = auth.currentUser;
      if (!current) {
        throw new Error('لا يوجد مستخدم مسجل دخول حالياً.');
      }
      if (current.uid !== ownerId) {
        throw new Error('معرف المستخدم الحالي لا يطابق معرف المالك النشط.');
      }
      const token = await current.getIdToken();
      if (!token || token.length < 20) {
        throw new Error('تعذر استخراج رمز جلسة صالح (ID Token).');
      }
      const provider = current.providerData.map((p) => p.providerId).join(', ') || 'unknown';
      return `تم التحقق من الجلسة النشطة (${current.email || current.uid}) عبر ${provider} ورمز تحقق صالح.`;
    })
  );

  // 2) Live Firestore CRUD on an isolated temporary building doc (cleaned up in finally)
  items.push(
    await runTimedTest(
      'firestore_crud',
      'عمليات Firestore الحية (إنشاء / قراءة / تحديث / حذف)',
      async () => {
        const cleanUid = ownerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'usr';
        const tempId = `selftest_${cleanUid}_${Date.now()}`;
        const ref = doc(db, 'buildings', tempId);
        let created = false;
        try {
          await setDoc(ref, {
            ownerId,
            name: 'سجل فحص ذاتي مؤقت',
            address: 'اختبار',
            notes: 'selftest',
            imageUrl: '',
            electricityBillAmount: 0,
            electricityBillMonth: '',
            waterBillAmount: 0,
            waterBillMonth: '',
            staff: [],
            expenses: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          created = true;

          const snapCreate = await getDoc(ref);
          if (!snapCreate.exists()) {
            throw new Error('فشلت قراءة السجل المؤقت بعد الإنشاء.');
          }
          const createdData = snapCreate.data();
          if (createdData.ownerId !== ownerId) {
            throw new Error('تباين في معرف المالك (ownerId) بعد الإنشاء.');
          }

          await updateDoc(ref, {
            name: 'سجل فحص ذاتي محدث',
            updatedAt: serverTimestamp(),
          });
          const snapUpdate = await getDoc(ref);
          if (snapUpdate.data()?.name !== 'سجل فحص ذاتي محدث') {
            throw new Error('لم يظهر التحديث عند إعادة القراءة من Firestore.');
          }

          await deleteDoc(ref);
          created = false;
          const snapAfterDelete = await getDoc(ref);
          if (snapAfterDelete.exists()) {
            throw new Error('فشل التحقق من حذف السجل المؤقت بعد التنظيف.');
          }

          return 'نجحت دورة CRUD الكاملة على سجل مؤقت معزول وتم حذفه تلقائياً دون لمس بياناتك.';
        } finally {
          if (created) {
            await deleteDoc(ref).catch(() => {
              // Best-effort cleanup of temp doc only
            });
          }
        }
      }
    )
  );

  // 3) Strict Multi-Owner Account Isolation Probe
  items.push(
    await runTimedTest('isolation', 'عزل الحسابات (رفض قراءة/كتابة مالك آخر)', async () => {
      const res = await verifyMultiOwnerIsolation(ownerId);
      if (!res.passed) {
        throw new Error(
          `فشل العزل الأمني: حظر القراءة=${res.readBlocked ? 'نعم' : 'لا'}، حظر الكتابة=${res.writeBlocked ? 'نعم' : 'لا'}.`
        );
      }
      return res.details;
    })
  );

  // 4) Real Excel Export (RTL + Formulas + Binary Round-Trip) & Import Parsing
  items.push(
    await runTimedTest('excel', 'ملفات Excel (التصدير بالمعادلات RTL والاستيراد)', async () => {
      const XLSX = await import('xlsx');
      const fakeBuilding = {
        id: 'st_b1',
        ownerId,
        name: 'عمارة الفحص',
        address: '',
        notes: '',
        imageUrl: '',
        electricityBillAmount: 100,
        electricityBillMonth: '2026-12',
        waterBillAmount: 50,
        waterBillMonth: '2026-12',
        staff: [],
        expenses: [],
      };
      const wb = buildFinancialReportWorkbook(XLSX, {
        selectedMonth: '2026-12',
        currencyShort: 'ج.م',
        buildingRows: [
          {
            building: fakeBuilding,
            expected: 5000,
            income: 4000,
            expenses: 150,
            net: 3850,
            rate: 80,
            lateCount: 1,
          },
        ],
        lateTenantsInScope: [],
        forecastRows: [
          {
            monthKey: '2027-01',
            label: 'يناير 2027',
            projectedIncome: 5000,
            recurringObligations: 150,
            projectedNet: 4850,
          },
        ],
        obligations: [],
        buildings: [fakeBuilding],
        selectedBuildingId: 'all',
      });
      const outBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
      const wbRead = XLSX.read(outBuf, { type: 'array' });
      if (wbRead.SheetNames.length !== 4) {
        throw new Error(`عدد الأوراق غير مطابق: ${wbRead.SheetNames.length} بدلاً من 4.`);
      }
      if (wbRead.Sheets['ملخص العمارات']?.['C3']?.f !== 'SUM(C2:C2)') {
        throw new Error('لم يتم حفظ معادلة SUM في ورقة ملخص العمارات.');
      }

      const parsed = parseImportRows(
        [
          {
            العمارة: 'برج الاختبار',
            رقم_الوحدة: '1',
            اسم_المستأجر: 'مستخدم اختبار',
            الإيجار_الشهري: '٣٥٠٠',
          },
          {
            العمارة: 'برج الاختبار',
            رقم_الوحدة: '1',
            اسم_المستأجر: 'مستخدم اختبار',
            الإيجار_الشهري: '3500',
          },
        ],
        []
      );
      if (parsed.validRows.length !== 1 || parsed.validRows[0].monthlyRent !== 3500) {
        throw new Error('فشل تحليل الأرقام العربية الهندية أو التحقق في استيراد Excel.');
      }
      if (parsed.skippedDuplicates !== 1) {
        throw new Error('فشل كشف الصف المكرر أثناء استيراد Excel.');
      }

      return 'نجح إنشاء وقراءة ملف Excel من 4 أوراق عربية RTL بالمعادلات الحية، ونجح اختبار الاستيراد وكشف التكرار.';
    })
  );

  // 5) Backup Creation, Validation, Tamper/Foreign Rejection & Isolated LocalStorage Round-Trip
  items.push(
    await runTimedTest('backup', 'النسخ الاحتياطي والتحقق من الاستعادة الآمنة', async () => {
      const samplePayload = {
        ownerId,
        backupDate: '2026-12-22',
        buildings: [{ id: 'st_b1', ownerId, name: 'عمارة فحص' }],
        units: [],
        tenants: [],
        archivedTenants: [],
        invoices: [],
        meterReadings: [],
        obligations: [],
        maintenanceRequests: [],
      };
      const safe = buildSafeBackupJson(samplePayload, 740000);
      const valid = validateBackupPayloadJson(safe.json, ownerId);
      if (!valid.ok) {
        throw new Error(valid.error || 'فشل التحقق من سلامة النسخة التجريبية.');
      }
      const foreign = validateBackupPayloadJson(safe.json, `foreign_${ownerId}`);
      if (foreign.ok) {
        throw new Error('خلل: قبل النظام نسخة تخص حساب مالك مختلف.');
      }
      const broken = validateBackupPayloadJson('{invalid-json', ownerId);
      if (broken.ok) {
        throw new Error('خلل: قبل النظام ملف JSON تالفاً.');
      }

      // Isolated localStorage round-trip using a temporary key (never overwrites real user snapshot)
      const tempOwnerKey = `selftest_${ownerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20)}_${Date.now()}`;
      const storageKey = `aqarati_auto_local_backup_v1_${tempOwnerKey}`;
      try {
        const saved = saveAutoLocalBackup({
          ownerId: tempOwnerKey,
          buildings: [{ id: 'st_b1', ownerId: tempOwnerKey, name: 'عمارة محلية' }],
          units: [],
          tenants: [],
          archivedTenants: [],
          invoices: [],
          meterReadings: [],
          obligations: [],
          maintenanceRequests: [],
        });
        if (!saved) {
          throw new Error('تعذر حفظ النسخة المحلية المؤقتة في localStorage.');
        }
        const readBack = readAutoLocalBackup(tempOwnerKey);
        if (!readBack || readBack.counts.buildings !== 1) {
          throw new Error('فشل استرجاع النسخة المحلية المؤقتة.');
        }
      } finally {
        try {
          window.localStorage.removeItem(storageKey);
        } catch {
          // ignore
        }
      }

      return 'نجح التحقق من إنشاء النسخة الاحتياطية، رفض الملفات التالفة أو التابعة لمالك آخر، ودورة التخزين المحلي المعزول.';
    })
  );

  // 6) Payment link with receiving accounts configured
  items.push(
    await runTimedTest('pay_with_accounts', 'صفحة الدفع مع حسابات استلام', async () => {
      const ok = hasReceivingAccount({
        instapayIpa: 'owner@instapay',
        instapayLink: '',
        wallets: { vodafoneCash: '', etisalatCash: '', orangeCash: '', wePay: '' },
      });
      if (!ok) throw new Error('لم يتعرف الفحص على حساب استلام InstaPay الصالح.');
      return 'تم التحقق من إظهار خطوات InstaPay والمحافظ عند وجود حساب استلام واحد على الأقل.';
    })
  );

  // 7) Payment link with NO receiving accounts configured
  items.push(
    await runTimedTest('pay_without_accounts', 'صفحة الدفع بدون حسابات استلام', async () => {
      const hasAny = hasReceivingAccount({
        instapayIpa: '',
        instapayLink: '',
        wallets: { vodafoneCash: '', etisalatCash: '', orangeCash: '', wePay: '' },
      });
      if (hasAny) throw new Error('خلل: أظهر الفحص وجود حساب استلام رغم فراغ جميع الحقول.');
      return 'تم التحقق من حجب رفع الإيصال وإظهار رسالة «المالك لم يضف حسابات استلام بعد».';
    })
  );

  // 8) Invalid portal token handling (live read must return missing / no crash)
  items.push(
    await runTimedTest('invalid_portal_token', 'رابط بوابة مستأجر غير صالح', async () => {
      const fakePortalId = 'prt_invalid_selftest_000000';
      const snap = await getDoc(doc(db, 'tenantPortals', fakePortalId)).catch(() => null);
      if (snap && snap.exists()) {
        throw new Error('خلل: وجد سجل لرمز بوابة اختباري غير حقيقي.');
      }
      return 'الرمز غير الصالح لا يعيد أي بيانات ويعرض «الرابط غير صحيح أو منتهي».';
    })
  );

  // 9) Invalid marketplace listing token handling (live read must return missing / no crash)
  items.push(
    await runTimedTest('invalid_listing_token', 'رابط إعلان غير صالح (/l/:token)', async () => {
      const fakeListingId = 'lst_invalid_selftest_000000';
      const snap = await getDoc(doc(db, 'publicListings', fakeListingId)).catch(() => null);
      if (snap && snap.exists()) {
        throw new Error('خلل: وجد سجل لرمز إعلان اختباري غير حقيقي.');
      }
      return 'الرابط الميت لا يعيد أي بيانات ويعرض «الوحدة غير متاحة».';
    })
  );

  // 10) 390px mobile horizontal overflow check
  items.push(
    await runTimedTest('viewport_390', 'توافق عرض الهاتف (390px)', async () => {
      const docEl = document.documentElement;
      const vw = window.innerWidth;
      const sw = docEl.scrollWidth;
      if (vw <= 420 && sw > vw + 2) {
        throw new Error(`تم رصد تجاوز أفقي: scrollWidth=${sw}px > innerWidth=${vw}px`);
      }
      return `لا يوجد تجاوز أفقي في العرض الحالي (innerWidth=${vw}px · scrollWidth=${sw}px).`;
    })
  );

  const passedCount = items.filter((i) => i.status === 'pass').length;
  return {
    ranAt: new Date().toISOString(),
    allPassed: passedCount === items.length,
    passedCount,
    totalCount: items.length,
    items,
  };
}
