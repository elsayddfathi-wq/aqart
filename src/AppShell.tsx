import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  Building2,
  CalendarDays,
  CheckCheck,
  Crown,
  DoorOpen,
  FileText,
  Gauge,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Search,
  Settings,
  Sparkles,
  Store,
  Table2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  isTransientFirestoreConnectivityError,
  markFirestoreConnected,
  OperationType,
  reportFirestoreNetworkError,
  subscribeFirestoreConnection,
} from './firebase';
import {
  buildEmergencyBackupJson,
  ensureAIEmployeesInitialized,
  ensureCurrentMonthInvoices,
  ensureOwnerSettings,
  resetAIEmployeeInitCache,
  saveDailyBackupForOwner,
  syncSubmittedPaymentLinksToInvoices,
} from './services/firestoreService';
import {
  AIEmployeeConfig,
  AIExecutionLog,
  AppTab,
  ArchivedTenant,
  AuditLog,
  Building,
  DailyBackup,
  Invoice,
  MaintenanceRequest,
  MarketingLead,
  MarketingListing,
  MessageLog,
  MeterReading,
  OwnerObligation,
  OwnerSettings,
  PaymentLink,
  PeriodicTask,
  SmsEvent,
  Tenant,
  Unit,
} from './types';
import {
  daysDiffCairo,
  formatEGP,
  getCairoDateParts,
  isInvoiceOverdue,
  setActiveMarketCurrency,
  isInvoiceUpcoming,
} from './utils/cairoTime';
import { I18nProvider, TranslationKeys, useI18n } from './utils/i18n';
import { saveAutoLocalBackup } from './utils/localBackup';
import { showCairoNotification, subscribeForegroundFcmMessages } from './utils/pwa';
import { sanitizeOwnerName, needsFirstRunSetup } from './utils/ownerIdentity';
import { useOnlineStatus } from './utils/pwa';
import { AIWorkforceView } from './components/AIWorkforceView';
import { AqaratiLogo } from './components/AqaratiLogo';
import { AssistantDrawer } from './components/AssistantDrawer';
import { BuildingsView } from './components/BuildingsView';
import { CalendarView } from './components/CalendarView';
import { CollectionGridView } from './components/CollectionGridView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirstRunSetup } from './components/FirstRunSetup';
import { LoginScreen } from './components/LoginScreen';
import { MaintenanceView } from './components/MaintenanceView';
import { MarketingView } from './components/MarketingView';
import { MetersView } from './components/MetersView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { PublicPaymentPage } from './components/PublicPaymentPage';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TenantPortalPage } from './components/TenantPortalPage';
import { TenantProfileView } from './components/TenantProfileView';
import { TenantsView } from './components/TenantsView';
import { UnitsView } from './components/UnitsView';

const NAV_ITEMS: {
  id: AppTab;
  labelKey: TranslationKeys;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', labelKey: 'dashboard', Icon: LayoutDashboard },
  { id: 'ai_workforce', labelKey: 'aiWorkforce', Icon: Bot },
  { id: 'buildings', labelKey: 'buildings', Icon: Building2 },
  { id: 'units', labelKey: 'units', Icon: DoorOpen },
  { id: 'tenants', labelKey: 'tenants', Icon: Users },
  { id: 'ledger', labelKey: 'ledger', Icon: Table2 },
  { id: 'marketing', labelKey: 'marketing', Icon: Megaphone },
  { id: 'meters', labelKey: 'meters', Icon: Gauge },
  { id: 'calendar', labelKey: 'calendar', Icon: CalendarDays },
  { id: 'maintenance', labelKey: 'maintenance', Icon: Wrench },
  { id: 'reports', labelKey: 'reports', Icon: BarChart3 },
  { id: 'settings', labelKey: 'settings', Icon: Settings },
];

const MOBILE_PRIMARY_TABS: {
  id: AppTab;
  labelKey: TranslationKeys;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', labelKey: 'dashboard', Icon: LayoutDashboard },
  { id: 'tenants', labelKey: 'tenants', Icon: Users },
  { id: 'ledger', labelKey: 'ledger', Icon: Table2 },
  { id: 'reports', labelKey: 'reports', Icon: BarChart3 },
];

const MOBILE_MORE_TABS: {
  id: AppTab;
  labelKey: TranslationKeys;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'ai_workforce', labelKey: 'aiWorkforce', Icon: Bot },
  { id: 'marketing', labelKey: 'marketing', Icon: Megaphone },
  { id: 'buildings', labelKey: 'buildings', Icon: Building2 },
  { id: 'units', labelKey: 'units', Icon: DoorOpen },
  { id: 'meters', labelKey: 'meters', Icon: Gauge },
  { id: 'calendar', labelKey: 'calendar', Icon: CalendarDays },
  { id: 'maintenance', labelKey: 'maintenance', Icon: Wrench },
  { id: 'settings', labelKey: 'settings', Icon: Settings },
];

interface LiveNotifItem {
  id: string;
  title: string;
  subtitle: string;
  severity: 'danger' | 'warn' | 'info';
  targetTab?: AppTab;
  tenantId?: string;
}

function AppContent() {
  // Public Tokenized Payment Page Route (/pay/{token}) — no login required
  const publicPayMatch =
    typeof window !== 'undefined'
      ? window.location.pathname.match(/^\/pay\/(pay_[a-zA-Z0-9_-]+)/)
      : null;

  if (publicPayMatch && publicPayMatch[1]) {
    return (
      <>
        <PublicPaymentPage paymentToken={publicPayMatch[1]} />
        <OfflineIndicator />
      </>
    );
  }

  // Public Tokenized Tenant Portal Route (/portal/{portalToken}) — no login required
  const publicPortalMatch =
    typeof window !== 'undefined'
      ? window.location.pathname.match(/^\/portal\/(prt_[a-zA-Z0-9_-]+)/)
      : null;

  if (publicPortalMatch && publicPortalMatch[1]) {
    return (
      <>
        <TenantPortalPage portalToken={publicPortalMatch[1]} />
        <OfflineIndicator />
      </>
    );
  }

  return <AuthenticatedOwnerApp />;
}

function AuthenticatedOwnerApp() {
  const { lang, isRtl, t } = useI18n();
  const isOnline = useOnlineStatus();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [unitBuildingFilter, setUnitBuildingFilter] = useState<string>('');
  const [preselectedUnitForTenant, setPreselectedUnitForTenant] = useState<Unit | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [prefilledAssistantCmd, setPrefilledAssistantCmd] = useState('');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [globalQuery, setGlobalQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [readNotifs, setReadNotifs] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const notifBoxRef = useRef<HTMLDivElement | null>(null);

  const [settings, setSettings] = useState<OwnerSettings | null>(null);
  const [buildings, setBuildings] = useState<Building[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [archivedTenants, setArchivedTenants] = useState<ArchivedTenant[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [paymentLinks, setPaymentLinks] = useState<PaymentLink[]>([]);
  const [messageLogs, setMessageLogs] = useState<MessageLog[]>([]);
  const [smsEvents, setSmsEvents] = useState<SmsEvent[]>([]);
  const [meterReadings, setMeterReadings] = useState<MeterReading[]>([]);
  const [obligations, setObligations] = useState<OwnerObligation[]>([]);
  const [periodicTasks, setPeriodicTasks] = useState<PeriodicTask[]>([]);
  const [maintenanceRequests, setMaintenanceRequests] = useState<MaintenanceRequest[]>([]);
  const [marketingListings, setMarketingListings] = useState<MarketingListing[]>([]);
  const [marketingLeads, setMarketingLeads] = useState<MarketingLead[]>([]);
  const [aiEmployees, setAiEmployees] = useState<AIEmployeeConfig[]>([]);
  const [aiExecutionLogs, setAiExecutionLogs] = useState<AIExecutionLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [dailyBackups, setDailyBackups] = useState<DailyBackup[]>([]);
  const [backupsLoaded, setBackupsLoaded] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string>('');
  const [dataLoading, setDataLoading] = useState(true);
  const [reconnectSeq, setReconnectSeq] = useState(0);
  const prevConnStatusRef = useRef<string>('checking');
  const lastReconnectAtRef = useRef<number>(0);
  const reportedListenerErrorsRef = useRef<Set<string>>(new Set());
  const autoBackupAttemptedDateRef = useRef<string>('');
  const autoInvoicesAttemptedMonthRef = useRef<string>('');

  // Load persisted read notification IDs for signed-in user
  useEffect(() => {
    if (!user) {
      setReadNotifs({});
      return;
    }
    try {
      const raw = window.localStorage.getItem(`aqarati_read_notifs_v1_${user.uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setReadNotifs(parsed as Record<string, boolean>);
        }
      }
      const syncStamp = window.localStorage.getItem(`aqarati_last_sync_v1_${user.uid}`);
      if (syncStamp) setLastSyncAt(syncStamp);
    } catch {
      setReadNotifs({});
    }
  }, [user]);

  const persistReadNotifs = useCallback(
    (next: Record<string, boolean>) => {
      setReadNotifs(next);
      if (!user) return;
      try {
        window.localStorage.setItem(`aqarati_read_notifs_v1_${user.uid}`, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
    },
    [user]
  );

  // Ctrl+K / Cmd+K Global Search shortcut & click-outside dismiss
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setNotifOpen(false);
        setSearchOpen(true);
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchBoxRef.current && !searchBoxRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (notifBoxRef.current && !notifBoxRef.current.contains(target)) {
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, []);

  useEffect(() => {
    return subscribeFirestoreConnection((state) => {
      const prev = prevConnStatusRef.current;
      prevConnStatusRef.current = state.status;
      if (state.status === 'connected' && (prev === 'offline' || prev === 'error')) {
        const now = Date.now();
        if (now - lastReconnectAtRef.current >= 10_000) {
          lastReconnectAtRef.current = now;
          setReconnectSeq((s) => s + 1);
        }
      }
    });
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        reportedListenerErrorsRef.current.clear();
        let ownerReady = false;
        try {
          await ensureOwnerSettings(nextUser.uid, nextUser.email || '', nextUser.displayName);
          markFirestoreConnected();
          ownerReady = true;
        } catch (err) {
          if (isTransientFirestoreConnectivityError(err)) {
            reportFirestoreNetworkError(err);
          }
          console.warn('Owner settings check deferred:', err instanceof Error ? err.message : 'offline');
        }
        if (ownerReady) {
          void ensureAIEmployeesInitialized(nextUser.uid).catch((err) => {
            if (isTransientFirestoreConnectivityError(err)) {
              reportFirestoreNetworkError(err);
              return;
            }
            console.warn('AI employees init deferred:', err instanceof Error ? err.message : String(err));
          });
        }
      } else {
        resetAIEmployeeInitCache();
        reportedListenerErrorsRef.current.clear();
        setSettings(null);
        setBuildings([]);
        setUnits([]);
        setTenants([]);
        setArchivedTenants([]);
        setInvoices([]);
        setPaymentLinks([]);
        setMessageLogs([]);
        setSmsEvents([]);
        setMeterReadings([]);
        setObligations([]);
        setPeriodicTasks([]);
        setMaintenanceRequests([]);
        setMarketingListings([]);
        setMarketingLeads([]);
        setAiEmployees([]);
        setAiExecutionLogs([]);
        setAuditLogs([]);
        setDailyBackups([]);
        setBackupsLoaded(false);
        setSettingsLoaded(false);
        setLastSyncAt('');
        setSelectedTenantId(null);
        setAssistantOpen(false);
        setPrefilledAssistantCmd('');
        setMobileMoreOpen(false);
        setDataLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // Foreground FCM Web Push listener
  useEffect(() => {
    if (!authReady || !user) return;
    let active = true;
    let unsubMsg: (() => void) | null = null;
    subscribeForegroundFcmMessages()
      .then((fn) => {
        if (active) {
          unsubMsg = fn;
        } else {
          fn();
        }
      })
      .catch(() => {
        // Ignore unsupported browser environments
      });
    return () => {
      active = false;
      if (unsubMsg) unsubMsg();
    };
  }, [authReady, user]);

  // Retry deferred owner initialization when Firestore connectivity recovers
  useEffect(() => {
    if (!authReady || !user || reconnectSeq === 0) return;
    let cancelled = false;
    ensureOwnerSettings(user.uid, user.email || '', user.displayName)
      .then(() => {
        if (!cancelled) {
          void ensureAIEmployeesInitialized(user.uid).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authReady, user, reconnectSeq]);

  // Strict Multi-Owner Scoped Listeners (Every query filters by ownerId == user.uid)
  useEffect(() => {
    if (!authReady || !user) return;
    setDataLoading(true);
    setBackupsLoaded(false);
    const uid = user.uid;

    const handleListenerError = (err: unknown, op: OperationType, path: string) => {
      if (isTransientFirestoreConnectivityError(err)) {
        reportFirestoreNetworkError(err);
        setDataLoading(false);
        return;
      }
      const key = `${op}:${path}`;
      if (reportedListenerErrorsRef.current.has(key)) {
        setDataLoading(false);
        return;
      }
      reportedListenerErrorsRef.current.add(key);
      setDataLoading(false);
      reportFirestoreNetworkError(err);
      try {
        handleFirestoreError(err, op, path);
      } catch {
        // Already logged with full context via handleFirestoreError; avoid crashing snapshot loop
      }
    };

    const unsubSettings = onSnapshot(
      doc(db, 'owners', uid),
      (snap) => {
        if (!snap.metadata.fromCache) {
          markFirestoreConnected();
        }
        if (snap.exists()) {
          setSettings(snap.data() as OwnerSettings);
        } else {
          setSettings(null);
        }
        setSettingsLoaded(true);
      },
      (err) => {
        setSettingsLoaded(true);
        handleListenerError(err, OperationType.GET, `owners/${uid}`);
      }
    );

    const unsubBuildings = onSnapshot(
      query(collection(db, 'buildings'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        setBuildings(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Building, 'id'>) })));
        setDataLoading(false);
        if (!snap.metadata.fromCache) {
          markFirestoreConnected();
          const ts = new Date().toISOString();
          setLastSyncAt(ts);
          try {
            window.localStorage.setItem(`aqarati_last_sync_v1_${uid}`, ts);
          } catch {
            // ignore storage quota errors
          }
        }
      },
      (err) => handleListenerError(err, OperationType.LIST, 'buildings')
    );

    const unsubUnits = onSnapshot(
      query(collection(db, 'units'), where('ownerId', '==', uid), limit(500)),
      (snap) => {
        setUnits(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Unit, 'id'>) })));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'units')
    );

    const unsubTenants = onSnapshot(
      query(collection(db, 'tenants'), where('ownerId', '==', uid), limit(500)),
      (snap) => {
        setTenants(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tenant, 'id'>) })));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'tenants')
    );

    const unsubArchived = onSnapshot(
      query(collection(db, 'archivedTenants'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        setArchivedTenants(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ArchivedTenant, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'archivedTenants')
    );

    const unsubInvoices = onSnapshot(
      query(collection(db, 'invoices'), where('ownerId', '==', uid), limit(1000)),
      (snap) => {
        setInvoices(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Invoice, 'id'>) })));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'invoices')
    );

    const unsubPaymentLinks = onSnapshot(
      query(collection(db, 'paymentLinks'), where('ownerId', '==', uid), limit(500)),
      (snap) => {
        setPaymentLinks(snap.docs.map((d) => d.data() as PaymentLink));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'paymentLinks')
    );

    const unsubMessageLogs = onSnapshot(
      query(collection(db, 'messageLogs'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        setMessageLogs(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MessageLog, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'messageLogs')
    );

    const unsubSmsEvents = onSnapshot(
      query(collection(db, 'smsEvents'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        setSmsEvents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SmsEvent, 'id'>) })));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'smsEvents')
    );

    const unsubMeters = onSnapshot(
      query(collection(db, 'meterReadings'), where('ownerId', '==', uid), limit(500)),
      (snap) => {
        setMeterReadings(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MeterReading, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'meterReadings')
    );

    const unsubObligations = onSnapshot(
      query(collection(db, 'ownerObligations'), where('ownerId', '==', uid), limit(300)),
      (snap) => {
        setObligations(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OwnerObligation, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'ownerObligations')
    );

    const unsubPeriodic = onSnapshot(
      query(collection(db, 'periodicTasks'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        setPeriodicTasks(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PeriodicTask, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'periodicTasks')
    );

    const unsubMaintenance = onSnapshot(
      query(collection(db, 'maintenanceRequests'), where('ownerId', '==', uid), limit(300)),
      (snap) => {
        setMaintenanceRequests(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MaintenanceRequest, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'maintenanceRequests')
    );

    const unsubMarketingListings = onSnapshot(
      query(collection(db, 'marketingListings'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        setMarketingListings(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MarketingListing, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'marketingListings')
    );

    const unsubMarketingLeads = onSnapshot(
      query(collection(db, 'marketingLeads'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        setMarketingLeads(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MarketingLead, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'marketingLeads')
    );

    const unsubAuditLogs = onSnapshot(
      query(collection(db, 'auditLogs'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return tB - tA;
        });
        setAuditLogs(list.slice(0, 100));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'auditLogs')
    );

    const unsubBackups = onSnapshot(
      query(collection(db, 'dailyBackups'), where('ownerId', '==', uid), limit(30)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DailyBackup, 'id'>) }));
        list.sort((a, b) => b.backupDate.localeCompare(a.backupDate));
        setDailyBackups(list);
        setBackupsLoaded(true);
      },
      (err) => handleListenerError(err, OperationType.LIST, 'dailyBackups')
    );

    const unsubAiEmployees = onSnapshot(
      query(collection(db, 'aiEmployees'), where('ownerId', '==', uid), limit(20)),
      (snap) => {
        setAiEmployees(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AIEmployeeConfig, 'id'>) }))
        );
      },
      (err) => handleListenerError(err, OperationType.LIST, 'aiEmployees')
    );

    const unsubAiExecutionLogs = onSnapshot(
      query(collection(db, 'aiExecutionLogs'), where('ownerId', '==', uid), limit(120)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AIExecutionLog, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return tB - tA;
        });
        setAiExecutionLogs(list.slice(0, 120));
      },
      (err) => handleListenerError(err, OperationType.LIST, 'aiExecutionLogs')
    );

    return () => {
      unsubSettings();
      unsubBuildings();
      unsubUnits();
      unsubTenants();
      unsubArchived();
      unsubInvoices();
      unsubPaymentLinks();
      unsubMessageLogs();
      unsubSmsEvents();
      unsubMeters();
      unsubObligations();
      unsubPeriodic();
      unsubMaintenance();
      unsubMarketingListings();
      unsubMarketingLeads();
      unsubAuditLogs();
      unsubBackups();
      unsubAiEmployees();
      unsubAiExecutionLogs();
    };
  }, [authReady, user, reconnectSeq]);

  // Automatic Daily Snapshot Backup (once per Cairo date while owner is active)
  const triggerBackupNow = useCallback(async () => {
    if (!user) return;
    saveAutoLocalBackup({
      ownerId: user.uid,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      obligations,
      maintenanceRequests,
    });
    await saveDailyBackupForOwner({
      ownerId: user.uid,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      obligations,
      maintenanceRequests,
    });
  }, [
    user,
    buildings,
    units,
    tenants,
    archivedTenants,
    invoices,
    meterReadings,
    obligations,
    maintenanceRequests,
  ]);

  const handleDownloadEmergencyBackup = useCallback(() => {
    if (!user) return;
    const { fileName, json } = buildEmergencyBackupJson({
      ownerId: user.uid,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      obligations,
      maintenanceRequests,
      marketingListings,
      marketingLeads,
    });
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [
    user,
    buildings,
    units,
    tenants,
    archivedTenants,
    invoices,
    meterReadings,
    obligations,
    maintenanceRequests,
    marketingListings,
    marketingLeads,
  ]);

  useEffect(() => {
    if (!user || dataLoading || !backupsLoaded || buildings.length === 0) return;
    const { isoDate } = getCairoDateParts();
    saveAutoLocalBackup({
      ownerId: user.uid,
      buildings,
      units,
      tenants,
      archivedTenants,
      invoices,
      meterReadings,
      obligations,
      maintenanceRequests,
    });
    if (autoBackupAttemptedDateRef.current === isoDate) return;
    const alreadyExists = dailyBackups.some((b) => b.backupDate === isoDate);
    if (alreadyExists) {
      autoBackupAttemptedDateRef.current = isoDate;
      return;
    }
    autoBackupAttemptedDateRef.current = isoDate;
    triggerBackupNow().catch((err) => {
      console.warn('Auto backup skipped:', err instanceof Error ? err.message : 'unknown error');
    });
  }, [
    user,
    dataLoading,
    backupsLoaded,
    buildings,
    units,
    tenants,
    archivedTenants,
    invoices,
    meterReadings,
    obligations,
    maintenanceRequests,
    dailyBackups,
    triggerBackupNow,
  ]);

  // Sync owner's configured currency globally across all views (defaults to EGP / ar-EG)
  useEffect(() => {
    setActiveMarketCurrency(settings?.currencyCode, settings?.locale);
  }, [settings?.currencyCode, settings?.locale]);

  // Free local daily browser reminder summary (fires at most once per Cairo day when granted)
  useEffect(() => {
    if (!user || dataLoading || !settings?.reminderSettings?.enabled) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const { isoDate } = getCairoDateParts();
    const key = `aqarati_daily_notif_${user.uid}_${isoDate}`;
    try {
      if (window.localStorage.getItem(key)) return;
    } catch {
      return;
    }

    const daysBefore = settings.reminderSettings.daysBeforeDue ?? 5;
    const overdueCount = invoices.filter((i) => isInvoiceOverdue(i.dueDate, i.status, isoDate, i.graceDays)).length;
    const upcomingCount = invoices.filter((i) =>
      isInvoiceUpcoming(i.dueDate, i.status, daysBefore, isoDate)
    ).length;
    const expiringCount = tenants.filter((t) => {
      if (t.status !== 'active' || !t.contractEnd) return false;
      const diff = daysDiffCairo(isoDate, t.contractEnd);
      return diff >= 0 && diff <= 30;
    }).length;

    if (overdueCount === 0 && upcomingCount === 0 && expiringCount === 0) return;

    const parts: string[] = [];
    if (overdueCount > 0) parts.push(`${overdueCount} إيجار متأخر`);
    if (upcomingCount > 0) parts.push(`${upcomingCount} مستحق قريباً`);
    if (expiringCount > 0) parts.push(`${expiringCount} عقد يقترب انتهاؤه`);

    void showCairoNotification('تذكيرات عقاراتي اليومية', parts.join(' · ')).then((shown) => {
      if (shown) {
        try {
          window.localStorage.setItem(key, '1');
        } catch {
          // ignore
        }
      }
    });
  }, [user, dataLoading, settings, invoices, tenants]);

  // Reconcile submitted public /pay/{token} screenshots into owner invoices
  useEffect(() => {
    if (!user || paymentLinks.length === 0 || invoices.length === 0) return;
    syncSubmittedPaymentLinksToInvoices({ paymentLinks, invoices, tenants }).catch((err) => {
      console.warn(
        'Payment link sync failed:',
        err instanceof Error ? err.message : 'unknown error'
      );
    });
  }, [user, paymentLinks, invoices, tenants]);

  // Client-side automatic monthly invoice creation + annual rent increase (no Cloud Scheduler required)
  useEffect(() => {
    if (!user || dataLoading) return;
    const activeTenants = tenants.filter((t) => t.status === 'active');
    if (activeTenants.length === 0) return;
    const { monthKey } = getCairoDateParts();
    const guardKey = `${user.uid}_${monthKey}`;
    if (autoInvoicesAttemptedMonthRef.current === guardKey) return;
    autoInvoicesAttemptedMonthRef.current = guardKey;
    ensureCurrentMonthInvoices(user.uid, activeTenants, invoices, settings).catch((err) => {
      console.warn(
        'Auto monthly invoices failed:',
        err instanceof Error ? err.message : 'unknown error'
      );
    });
  }, [user, dataLoading, tenants, invoices, settings]);

  const selectedTenant = useMemo(
    () => tenants.find((t) => t.id === selectedTenantId) || null,
    [tenants, selectedTenantId]
  );

  // Real Live Notifications Feed from Owner's Firestore Records
  const liveNotifications = useMemo<LiveNotifItem[]>(() => {
    const { isoDate } = getCairoDateParts();
    const items: LiveNotifItem[] = [];

    invoices
      .filter((i) => i.status === 'pending_review')
      .forEach((i) => {
        items.push({
          id: `rev_${i.id}`,
          title:
            lang === 'en'
              ? `Payment proof pending review: ${i.tenantName}`
              : `إيصال تحويل بانتظار المراجعة: ${i.tenantName}`,
          subtitle: `${i.unitLabel} · ${formatEGP(Math.max(0, i.amount - i.paidAmount))}`,
          severity: 'info',
          targetTab: 'dashboard',
        });
      });

    invoices
      .filter((i) => isInvoiceOverdue(i.dueDate, i.status, isoDate, i.graceDays))
      .slice(0, 6)
      .forEach((i) => {
        const rem = Math.max(0, i.amount - i.paidAmount);
        items.push({
          id: `ov_${i.id}`,
          title:
            lang === 'en' ? `Overdue rent: ${i.tenantName}` : `إيجار متأخر: ${i.tenantName}`,
          subtitle: `${i.unitLabel} · ${formatEGP(rem)} (${i.dueDate})`,
          severity: 'danger',
          tenantId: i.tenantId,
        });
      });

    tenants
      .filter((tn) => {
        if (tn.status !== 'active' || !tn.contractEnd) return false;
        const diff = daysDiffCairo(isoDate, tn.contractEnd);
        return diff >= 0 && diff <= 30;
      })
      .slice(0, 4)
      .forEach((tn) => {
        const diff = daysDiffCairo(isoDate, tn.contractEnd);
        items.push({
          id: `exp_${tn.id}_${tn.contractEnd}`,
          title:
            lang === 'en' ? `Lease expiring soon: ${tn.fullName}` : `عقد يقترب انتهاؤه: ${tn.fullName}`,
          subtitle:
            lang === 'en' ? `${tn.unitLabel} · ${diff} days left` : `${tn.unitLabel} · باقي ${diff} يوم`,
          severity: 'warn',
          tenantId: tn.id,
        });
      });

    meterReadings
      .filter((m) => m.anomalyFlag)
      .slice(0, 3)
      .forEach((m) => {
        items.push({
          id: `mtr_${m.id}`,
          title:
            lang === 'en'
              ? `Meter anomaly (+${m.anomalyPercent}%): ${m.unitLabel}`
              : `قفزة استهلاك عداد (+${m.anomalyPercent}%): ${m.unitLabel}`,
          subtitle: m.monthKey,
          severity: 'danger',
          targetTab: 'meters',
        });
      });

    obligations
      .filter((o) => o.status === 'unpaid' && daysDiffCairo(isoDate, o.dueDate) <= 7)
      .slice(0, 3)
      .forEach((o) => {
        items.push({
          id: `obl_${o.id}`,
          title: lang === 'en' ? `Upcoming obligation: ${o.title}` : `التزام مستحق قريباً: ${o.title}`,
          subtitle: `${o.buildingName} · ${formatEGP(o.amount)} (${o.dueDate})`,
          severity: 'warn',
          targetTab: 'calendar',
        });
      });

    marketingLeads
      .filter((l) => l.status !== 'closed' && l.followUpDate && l.followUpDate <= isoDate)
      .slice(0, 3)
      .forEach((l) => {
        items.push({
          id: `lead_${l.id}_${l.followUpDate}`,
          title:
            lang === 'en' ? `Client follow-up due: ${l.clientName}` : `متابعة عميل تسويق: ${l.clientName}`,
          subtitle: l.listingTitle || l.phone,
          severity: 'info',
          targetTab: 'marketing',
        });
      });

    return items;
  }, [invoices, tenants, meterReadings, obligations, marketingLeads, lang]);

  const unreadNotifCount = useMemo(
    () => liveNotifications.filter((n) => !readNotifs[n.id]).length,
    [liveNotifications, readNotifs]
  );

  // Mirror the unread count on the installed app icon (Android / desktop PWA).
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (typeof nav.setAppBadge !== 'function') return;
    if (unreadNotifCount > 0) {
      void nav.setAppBadge(unreadNotifCount).catch(() => undefined);
    } else if (typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => undefined);
    }
  }, [unreadNotifCount]);

  // Global Quick Search across real portfolio records
  const globalSearchResults = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      id: string;
      kind: string;
      title: string;
      subtitle: string;
      onSelect: () => void;
    }> = [];

    buildings.forEach((b) => {
      if (b.name.toLowerCase().includes(q) || b.address.toLowerCase().includes(q)) {
        results.push({
          id: `b_${b.id}`,
          kind: lang === 'en' ? 'Property' : 'عقار',
          title: b.name,
          subtitle: b.address || '—',
          onSelect: () => {
            setUnitBuildingFilter(b.id);
            setSelectedTenantId(null);
            setActiveTab('buildings');
          },
        });
      }
    });

    tenants.forEach((tn) => {
      if (
        tn.fullName.toLowerCase().includes(q) ||
        tn.phone.toLowerCase().includes(q) ||
        tn.unitLabel.toLowerCase().includes(q) ||
        tn.paymentRefCode.toLowerCase().includes(q)
      ) {
        results.push({
          id: `t_${tn.id}`,
          kind: lang === 'en' ? 'Tenant' : 'مستأجر',
          title: tn.fullName,
          subtitle: `${tn.unitLabel} · ${tn.phone}`,
          onSelect: () => setSelectedTenantId(tn.id),
        });
      }
    });

    units.forEach((u) => {
      if (
        u.unitNumber.toLowerCase().includes(q) ||
        u.buildingName.toLowerCase().includes(q)
      ) {
        results.push({
          id: `u_${u.id}`,
          kind: lang === 'en' ? 'Unit' : 'وحدة',
          title: `${u.buildingName} · ${u.unitNumber}`,
          subtitle:
            u.status === 'vacant'
              ? lang === 'en'
                ? 'Vacant'
                : 'شاغرة'
              : lang === 'en'
                ? 'Occupied'
                : 'مؤجرة',
          onSelect: () => {
            setUnitBuildingFilter(u.buildingId);
            setSelectedTenantId(null);
            setActiveTab('units');
          },
        });
      }
    });

    invoices.forEach((inv) => {
      if (
        inv.tenantName.toLowerCase().includes(q) ||
        inv.monthKey.toLowerCase().includes(q) ||
        inv.unitLabel.toLowerCase().includes(q)
      ) {
        results.push({
          id: `i_${inv.id}`,
          kind: lang === 'en' ? 'Invoice' : 'فاتورة',
          title: `${inv.tenantName} (${inv.monthKey})`,
          subtitle: `${inv.unitLabel} · ${formatEGP(inv.amount)}`,
          onSelect: () => setSelectedTenantId(inv.tenantId),
        });
      }
    });

    marketingListings.forEach((ml) => {
      if (
        ml.title.toLowerCase().includes(q) ||
        ml.governorate.toLowerCase().includes(q) ||
        ml.district.toLowerCase().includes(q)
      ) {
        results.push({
          id: `ml_${ml.id}`,
          kind: lang === 'en' ? 'Listing' : 'عرض تسويقي',
          title: ml.title,
          subtitle: `${ml.governorate} · ${formatEGP(ml.price)}`,
          onSelect: () => {
            setSelectedTenantId(null);
            setActiveTab('marketing');
          },
        });
      }
    });

    marketingLeads.forEach((ld) => {
      if (ld.clientName.toLowerCase().includes(q) || ld.phone.toLowerCase().includes(q)) {
        results.push({
          id: `ld_${ld.id}`,
          kind: lang === 'en' ? 'Lead' : 'عميل محتمل',
          title: ld.clientName,
          subtitle: `${ld.phone} · ${ld.listingTitle || ''}`,
          onSelect: () => {
            setSelectedTenantId(null);
            setActiveTab('marketing');
          },
        });
      }
    });

    return results.slice(0, 12);
  }, [globalQuery, buildings, tenants, units, invoices, marketingListings, marketingLeads, lang]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#060D1D] flex flex-col items-center justify-center gap-4">
        <AqaratiLogo size="lg" showWordmark lang={lang} />
        <div className="text-xs font-semibold text-amber-200/80">
          {lang === 'en' ? 'Loading Aqarati workspace...' : 'جاري تحميل مساحة عمل عقاراتي...'}
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginScreen />
        <OfflineIndicator />
      </>
    );
  }

  // Block dashboard until first-run setup (real owner name, phone, >=1 receiving account) is saved
  if (settingsLoaded && isOnline && needsFirstRunSetup(settings)) {
    return (
      <>
        <FirstRunSetup
          ownerId={user.uid}
          ownerEmail={user.email || ''}
          initialSettings={settings}
          onComplete={() => {}}
        />
        <OfflineIndicator />
      </>
    );
  }

  const handleOpenTenant = (tenantId: string) => {
    setSelectedTenantId(tenantId);
  };

  const handleAssignTenantToUnit = (unit: Unit) => {
    setSelectedTenantId(null);
    setPreselectedUnitForTenant(unit);
    setActiveTab('tenants');
  };

  const handleSwitchTab = (tab: AppTab) => {
    setSelectedTenantId(null);
    setMobileMoreOpen(false);
    setActiveTab(tab);
  };

  const isMoreTabActive = MOBILE_MORE_TABS.some((tab) => tab.id === activeTab) && !selectedTenantId;
  const ownerDisplayName = sanitizeOwnerName(settings?.name || user.displayName, 'المالك');

  return (
    <div
      className="min-h-screen bg-[#060D1D] text-slate-100 flex flex-col lg:flex-row"
      dir={isRtl ? 'rtl' : 'ltr'}
    >
      {/* Desktop Sidebar (Start edge: Right in RTL, Left in LTR) */}
      <aside
        className={`no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:start-0 bg-[#081124] ${
          isRtl ? 'border-l' : 'border-r'
        } border-amber-400/20 z-30 shadow-2xl`}
      >
        <div className="h-[72px] px-4 border-b border-amber-400/15 flex items-center">
          <AqaratiLogo size="md" showWordmark subtitle={t('brandTagline')} lang={lang} />
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map(({ id, labelKey, Icon }) => {
            const isActive = activeTab === id && !selectedTenantId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSwitchTab(id)}
                className={`w-full h-10 px-3.5 rounded-xl flex items-center gap-3 text-[13px] transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-l from-[#E8C975] to-[#D4AF37] text-[#071124] font-bold shadow-[0_6px_18px_-6px_rgba(212,175,55,0.65)]'
                    : 'text-slate-300 font-medium hover:bg-[#101F3A] hover:text-amber-100'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#071124]' : 'text-amber-300/75'}`}
                />
                <span className="truncate">{t(labelKey)}</span>
              </button>
            );
          })}

          <div className="pt-3 mt-3 border-t border-amber-400/15">
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="w-full h-11 px-3.5 rounded-xl bg-[#0F203E] border border-amber-400/35 text-amber-100 hover:bg-[#152B52] flex items-center gap-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <span>{t('assistant')}</span>
            </button>
          </div>
        </nav>

        <div className="p-3.5 border-t border-amber-400/15 space-y-3">
          {/* Honest Free Spark Plan & Account Isolation Card */}
          <div className="rounded-xl border border-amber-400/35 bg-gradient-to-br from-[#16274A] to-[#0B172E] p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#F3DC93]">
              <Crown className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
              <span className="truncate">{t('planTitle')}</span>
            </div>
            <p className="text-[10px] text-slate-300 leading-relaxed">{t('planSubtitle')}</p>
          </div>

          <PWAInstallButton variant="full" />

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleSwitchTab('settings')}
              className="min-w-0 text-start hover:opacity-90 cursor-pointer"
            >
              <div className="text-xs font-bold text-slate-100 truncate">{ownerDisplayName}</div>
              <div className="text-[11px] text-slate-400 truncate" dir="ltr">
                {user.email}
              </div>
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              aria-label={t('signOut')}
              title={t('signOut')}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-red-500/15 hover:text-red-300 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:ps-64 flex flex-col min-h-screen">
        {/* Single-Row Desktop Top Bar */}
        <header className="no-print hidden lg:flex sticky top-0 z-20 h-16 px-6 bg-[#071124]/90 backdrop-blur-md border-b border-amber-400/15 items-center justify-between gap-4">
          {/* Global Live Search (Ctrl + K) */}
          <div ref={searchBoxRef} className="relative flex-1 max-w-md">
            <Search
              className={`w-4 h-4 text-amber-300/70 absolute ${
                isRtl ? 'right-3.5' : 'left-3.5'
              } top-1/2 -translate-y-1/2 pointer-events-none`}
            />
            <input
              ref={searchInputRef}
              type="search"
              value={globalQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder={t('searchPlaceholder')}
              className={`w-full h-10 ${
                isRtl ? 'pr-10 pl-16' : 'pl-10 pr-16'
              } rounded-xl aq-input text-xs sm:text-sm`}
            />
            <span
              className={`absolute ${
                isRtl ? 'left-2.5' : 'right-2.5'
              } top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-md border border-amber-400/25 bg-[#0D1A33] text-[10px] font-mono text-amber-200/80 pointer-events-none`}
              dir="ltr"
            >
              Ctrl + K
            </span>

            {searchOpen && globalQuery.trim().length > 0 && (
              <div className="absolute top-12 inset-x-0 rounded-2xl bg-[#0B172F] border border-amber-400/30 shadow-2xl overflow-hidden z-40">
                {globalSearchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">{t('allResultsEmpty')}</div>
                ) : (
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-800">
                    {globalSearchResults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          item.onSelect();
                          setSearchOpen(false);
                          setGlobalQuery('');
                        }}
                        className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-[#132547] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-100 truncate">{item.title}</div>
                          <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                        </div>
                        <span className="text-[10px] font-semibold text-[#F3DC93] bg-amber-400/10 border border-amber-400/25 px-2 py-0.5 rounded-md shrink-0">
                          {item.kind}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Action Cluster */}
          <div className="flex items-center gap-2.5 shrink-0">

            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="h-9 px-3.5 rounded-xl border border-amber-400/35 bg-[#10203D] text-xs font-bold text-[#F3DC93] hover:bg-[#162C54] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{t('assistant')}</span>
            </button>

            {/* Real Live Notification Bell */}
            <div ref={notifBoxRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((p) => !p)}
                aria-label={t('notificationsTitle')}
                className="relative h-9 w-9 rounded-xl border border-amber-400/25 bg-[#0D1A33] flex items-center justify-center text-amber-100 hover:border-amber-300/60 cursor-pointer"
              >
                <Bell className="w-4 h-4 text-[#D4AF37]" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow">
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  className={`absolute top-11 ${
                    isRtl ? 'left-0' : 'right-0'
                  } w-80 sm:w-96 rounded-2xl bg-[#0B172F] border border-amber-400/30 shadow-2xl overflow-hidden z-40`}
                >
                  <div className="px-4 py-3 border-b border-amber-400/15 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-100">
                      {t('notificationsTitle')} ({liveNotifications.length})
                    </span>
                    {unreadNotifCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const allRead: Record<string, boolean> = { ...readNotifs };
                          liveNotifications.forEach((n) => {
                            allRead[n.id] = true;
                          });
                          persistReadNotifs(allRead);
                        }}
                        className="text-[11px] font-semibold text-[#F3DC93] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>{t('markAllRead')}</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-800">
                    {liveNotifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">
                        {t('noNotifications')}
                      </div>
                    ) : (
                      liveNotifications.map((item) => {
                        const isRead = Boolean(readNotifs[item.id]);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              persistReadNotifs({ ...readNotifs, [item.id]: true });
                              setNotifOpen(false);
                              if (item.tenantId) {
                                setSelectedTenantId(item.tenantId);
                              } else if (item.targetTab) {
                                handleSwitchTab(item.targetTab);
                              }
                            }}
                            className={`w-full px-4 py-3 flex items-start gap-2.5 text-start hover:bg-[#132547] transition-colors cursor-pointer ${
                              isRead ? 'opacity-65' : 'bg-[#0F203E]/60'
                            }`}
                          >
                            <span
                              className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                                item.severity === 'danger'
                                  ? 'bg-rose-400'
                                  : item.severity === 'warn'
                                    ? 'bg-amber-400'
                                    : 'bg-sky-400'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-slate-100 truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate mt-0.5">
                                {item.subtitle}
                              </div>
                            </div>
                            {item.severity === 'danger' ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-amber-300/70 shrink-0 mt-0.5" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <a
              href="/search"
              title={lang === 'en' ? 'Marketplace' : 'السوق — تصفح الوحدات المعروضة'}
              className="h-9 px-3 rounded-xl border border-amber-400/50 bg-gradient-to-b from-[#F3DC93] to-[#D4AF37] text-[#0b1526] text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Store className="w-4 h-4" />
              <span>{lang === 'en' ? 'Market' : 'السوق'}</span>
            </a>
            <button
              type="button"
              onClick={() => handleSwitchTab('settings')}
              className="h-9 px-3 rounded-xl border border-amber-400/25 bg-[#0D1A33] hover:border-amber-300/60 flex items-center gap-2 cursor-pointer"
            >
              <span className="w-6 h-6 rounded-lg bg-gradient-to-br from-[#F3DC93] to-[#D4AF37] text-[#071124] text-xs font-extrabold flex items-center justify-center shrink-0">
                {ownerDisplayName.slice(0, 1)}
              </span>
              <span className="text-xs font-bold text-slate-100 max-w-[120px] truncate">
                {ownerDisplayName}
              </span>
            </button>
          </div>
        </header>

        {/* Mobile Compact Sticky Top Bar (52px) */}
        <header className="no-print lg:hidden sticky top-0 z-30 h-[52px] bg-[#081124]/95 backdrop-blur-md border-b border-amber-400/20 px-3.5 flex items-center justify-between gap-2">
          <AqaratiLogo size="sm" showWordmark lang={lang} />

          <a
            href="/search"
            className="h-8 px-2.5 rounded-lg bg-gradient-to-b from-[#F3DC93] to-[#D4AF37] text-[#0b1526] text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0"
          >
            <Store className="w-3.5 h-3.5" />
            <span>{lang === 'en' ? 'Market' : 'السوق'}</span>
          </a>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              aria-label="فتح المساعد الذكي"
              className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl border border-amber-400/35 bg-[#10203D] text-[#F3DC93] text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-[#D4AF37]" />
              <span className="hidden min-[380px]:inline">المساعد</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('settings')}
              aria-label="الإعدادات والحساب"
              className="min-h-[44px] min-w-[44px] text-xs font-semibold text-amber-100 px-1.5 rounded-xl border border-amber-400/25 bg-[#0D1A33] truncate max-w-[96px] cursor-pointer shrink-0 flex items-center justify-center"
            >
              <span className="hidden sm:inline">{ownerDisplayName}</span>
              <span className="sm:hidden w-6 h-6 rounded-md bg-gradient-to-br from-[#F3DC93] to-[#D4AF37] text-[#071124] text-xs font-extrabold inline-flex items-center justify-center">
                {ownerDisplayName.slice(0, 1)}
              </span>
            </button>
          </div>
        </header>

        {/* Prominent Phone PWA Install Strip (when installable) */}
        <div className="no-print lg:hidden px-3.5 pt-2.5">
          <PWAInstallButton variant="full" />
        </div>

        {/* Offline Cache Stamp Banner */}
        {!isOnline && (
          <div className="no-print mx-3.5 sm:mx-6 lg:mx-7 mt-3 rounded-xl border border-amber-400/40 bg-amber-500/12 px-4 py-2.5 text-[13px] font-semibold text-amber-100 flex items-center justify-between gap-2">
            <span>أنت الآن غير متصل بالإنترنت — تُعرض آخر بيانات محفوظة</span>
            {lastSyncAt && (
              <span className="text-xs text-amber-200 font-mono tabular-nums whitespace-nowrap" dir="ltr">
                آخر تحديث:{' '}
                {new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
                  numberingSystem: 'latn',
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(new Date(lastSyncAt))}
              </span>
            )}
          </div>
        )}

        {/* Viewport Container */}
        <main className="flex-1 max-w-[1400px] w-full mx-auto px-3.5 sm:px-6 lg:px-7 py-5 sm:py-6 pb-28 lg:pb-12">
          {dataLoading && buildings.length === 0 ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-28 rounded-2xl aq-card opacity-60" />
              ))}
            </div>
          ) : selectedTenant ? (
            <TenantProfileView
              ownerId={user.uid}
              tenant={selectedTenant}
              invoices={invoices}
              paymentLinks={paymentLinks}
              messageLogs={messageLogs}
              maintenanceRequests={maintenanceRequests}
              settings={settings}
              onBack={() => setSelectedTenantId(null)}
            />
          ) : activeTab === 'dashboard' ? (
            <DashboardView
              ownerId={user.uid}
              ownerEmail={user.email || ''}
              settings={settings}
              buildings={buildings}
              units={units}
              tenants={tenants}
              invoices={invoices}
              paymentLinks={paymentLinks}
              smsEvents={smsEvents}
              meterReadings={meterReadings}
              obligations={obligations}
              periodicTasks={periodicTasks}
              marketingListings={marketingListings}
              onOpenTenant={handleOpenTenant}
              onAssignTenantToUnit={handleAssignTenantToUnit}
              onNavigateTab={(tab) => handleSwitchTab(tab)}
              onOpenAssistant={() => setAssistantOpen(true)}
            />
          ) : activeTab === 'buildings' ? (
            <BuildingsView
              ownerId={user.uid}
              settings={settings}
              buildings={buildings}
              units={units}
              tenants={tenants}
              onFilterUnitsByBuilding={(bId) => {
                setUnitBuildingFilter(bId);
                handleSwitchTab('units');
              }}
            />
          ) : activeTab === 'units' ? (
            <UnitsView
              ownerId={user.uid}
              buildings={buildings}
              units={units}
              tenants={tenants}
              initialBuildingFilter={unitBuildingFilter}
              onClearBuildingFilter={() => setUnitBuildingFilter('')}
              onAssignTenantToUnit={handleAssignTenantToUnit}
              onOpenTenant={handleOpenTenant}
            />
          ) : activeTab === 'tenants' ? (
            <TenantsView
              ownerId={user.uid}
              settings={settings}
              buildings={buildings}
              units={units}
              tenants={tenants}
              archivedTenants={archivedTenants}
              invoices={invoices}
              preselectedUnit={preselectedUnitForTenant}
              onClearPreselectedUnit={() => setPreselectedUnitForTenant(null)}
              onOpenTenantProfile={handleOpenTenant}
            />
          ) : activeTab === 'ledger' ? (
            <CollectionGridView
              ownerId={user.uid}
              settings={settings}
              buildings={buildings}
              units={units}
              tenants={tenants}
              invoices={invoices}
              onOpenTenant={handleOpenTenant}
            />
          ) : activeTab === 'marketing' ? (
            <MarketingView
              ownerId={user.uid}
              buildings={buildings}
              units={units}
              listings={marketingListings}
              leads={marketingLeads}
            />
          ) : activeTab === 'meters' ? (
            <MetersView
              ownerId={user.uid}
              buildings={buildings}
              units={units}
              meterReadings={meterReadings}
            />
          ) : activeTab === 'calendar' ? (
            <CalendarView
              ownerId={user.uid}
              buildings={buildings}
              invoices={invoices}
              obligations={obligations}
            />
          ) : activeTab === 'maintenance' ? (
            <MaintenanceView
              ownerId={user.uid}
              buildings={buildings}
              units={units}
              tenants={tenants}
              maintenanceRequests={maintenanceRequests}
              periodicTasks={periodicTasks}
            />
          ) : activeTab === 'ai_workforce' ? (
            <AIWorkforceView
              ownerId={user.uid}
              ownerName={ownerDisplayName}
              settings={settings}
              buildings={buildings}
              units={units}
              tenants={tenants}
              archivedTenants={archivedTenants}
              invoices={invoices}
              meterReadings={meterReadings}
              maintenanceRequests={maintenanceRequests}
              obligations={obligations}
              periodicTasks={periodicTasks}
              marketingListings={marketingListings}
              marketingLeads={marketingLeads}
              messageLogs={messageLogs}
              aiEmployees={aiEmployees}
              aiExecutionLogs={aiExecutionLogs}
              onRunCommandInDrawer={(cmdText) => {
                if (cmdText) setPrefilledAssistantCmd(cmdText);
                setAssistantOpen(true);
              }}
            />
          ) : activeTab === 'reports' ? (
            <ReportsView
              ownerName={ownerDisplayName}
              currencyCode={settings?.currencyCode}
              locale={settings?.locale}
              buildings={buildings}
              units={units}
              tenants={tenants}
              invoices={invoices}
              obligations={obligations}
              maintenanceRequests={maintenanceRequests}
              onOpenTenant={handleOpenTenant}
            />
          ) : (
            <SettingsView
              ownerId={user.uid}
              ownerEmail={user.email || ''}
              settings={settings}
              auditLogs={auditLogs}
              dailyBackups={dailyBackups}
              onCreateBackupNow={triggerBackupNow}
              onDownloadEmergencyBackup={handleDownloadEmergencyBackup}
            />
          )}

          {/* Subtle Egyptian Lotus / Pharaonic Geometric Border Accent */}
          <div className="no-print mt-8 pt-4 border-t border-amber-400/15 pointer-events-none select-none overflow-hidden">
            <svg
              viewBox="0 0 1200 28"
              className="w-full h-5 text-[#D4AF37]/30"
              preserveAspectRatio="xMidYMid slice"
              aria-hidden="true"
            >
              <defs>
                <pattern id="egyptianLotusFrieze" width="60" height="28" patternUnits="userSpaceOnUse">
                  <path
                    d="M30 4 C35 12 41 16 48 16 C41 20 35 23 30 26 C25 23 19 20 12 16 C19 16 25 12 30 4 Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                  <circle cx="30" cy="16" r="2" fill="currentColor" />
                  <path d="M0 16 H10 M50 16 H60" stroke="currentColor" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="1200" height="28" fill="url(#egyptianLotusFrieze)" />
            </svg>
          </div>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (5 slots + safe area) */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#081124]/95 backdrop-blur-md border-t border-amber-400/20 pb-safe">
        <div className="grid grid-cols-5 h-14 items-center">
          {MOBILE_PRIMARY_TABS.map(({ id, labelKey, Icon }) => {
            const isActive = activeTab === id && !selectedTenantId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSwitchTab(id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  isActive ? 'text-[#F3DC93] font-bold' : 'text-slate-400 font-medium'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] leading-tight whitespace-nowrap">{t(labelKey)}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMoreOpen(true)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              isMoreTabActive ? 'text-[#F3DC93] font-bold' : 'text-slate-400 font-medium'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[10px] leading-tight whitespace-nowrap">{t('more')}</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Drawer Sheet */}
      {mobileMoreOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full bg-[#0B172F] rounded-t-3xl border-t border-amber-400/30 p-5 pb-safe space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-amber-400/15 pb-3">
              <span className="text-sm font-bold text-[#F3DC93]">{t('moreSections')}</span>
              <button
                type="button"
                aria-label="إغلاق القائمة"
                onClick={() => setMobileMoreOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-[#132547]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {MOBILE_MORE_TABS.map(({ id, labelKey, Icon }) => {
                const isActive = activeTab === id && !selectedTenantId;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSwitchTab(id)}
                    className={`h-12 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-2.5 text-start cursor-pointer ${
                      isActive
                        ? 'border-amber-400 bg-amber-400/15 text-[#F3DC93]'
                        : 'border-slate-700/80 bg-[#0F1E3A] text-slate-200 hover:border-amber-400/40'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#D4AF37]' : 'text-amber-300/70'
                      }`}
                    />
                    <span className="truncate">{t(labelKey)}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setAssistantOpen(true);
                }}
                className="h-12 px-3.5 rounded-xl border border-amber-400/35 bg-[#12264A] text-[#F3DC93] text-xs font-bold flex items-center gap-2.5 text-start cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#D4AF37] shrink-0" />
                <span>{t('assistant')}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full h-11 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs font-bold flex items-center justify-center gap-2 hover:bg-rose-500/20 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('signOut')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Scoped Real-Data Owner Assistant Drawer */}
      <AssistantDrawer
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        ownerId={user.uid}
        settings={settings}
        buildings={buildings}
        units={units}
        tenants={tenants}
        archivedTenants={archivedTenants}
        invoices={invoices}
        meterReadings={meterReadings}
        maintenanceRequests={maintenanceRequests}
        obligations={obligations}
        periodicTasks={periodicTasks}
        marketingListings={marketingListings}
        marketingLeads={marketingLeads}
        messageLogs={messageLogs}
        aiEmployees={aiEmployees}
        aiExecutionLogs={aiExecutionLogs}
        prefilledCommand={prefilledAssistantCmd}
        onConsumePrefilledCommand={() => setPrefilledAssistantCmd('')}
        onNavigateTab={(tab) => handleSwitchTab(tab)}
      />

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <AppContent />
      </I18nProvider>
    </ErrorBoundary>
  );
}
