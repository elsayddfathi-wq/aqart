export type MeterType = 'prepaid' | 'postpaid';
export type UnitStatus = 'occupied' | 'vacant';
export type TenantRating = 'committed' | 'late' | 'problematic';
export type TenantStatus = 'active' | 'archived';
export type InvoiceStatus = 'unpaid' | 'partial' | 'paid' | 'pending_review';
export type PaymentMethod =
  | 'instapay'
  | 'vodafone_cash'
  | 'etisalat_cash'
  | 'orange_cash'
  | 'we_pay'
  | 'bank_transfer'
  | 'cash';

export type MessageChannel = 'whatsapp' | 'sms';
export type MessageType = 'welcome' | 'reminder' | 'escalation' | 'payment_link' | 'receipt' | 'broadcast';
export type MessageDeliveryStatus = 'sent' | 'delivered' | 'failed';
export type ScreenshotStatus =
  | 'none'
  | 'pending_review'
  | 'auto_matched'
  | 'rejected_duplicate'
  | 'rejected_by_owner';

export interface OwnerWallets {
  vodafoneCash: string;
  etisalatCash: string;
  orangeCash: string;
  wePay: string;
}

export interface ReminderChannels {
  whatsapp: boolean;
  sms: boolean;
}

export interface ReminderSettings {
  enabled: boolean;
  daysBeforeDue: number;
  reminderDaysOfMonth: number[];
  reminderHoursCairo: number[];
  channels: ReminderChannels;
  notifyOnOverdue: boolean;
  notifyOnPendingReview: boolean;
  pushEnabled: boolean;
  dailyRunHourCairo: number;
  messageTemplate: string;
}

export interface OwnerSettings {
  ownerId: string;
  name: string;
  phone: string;
  email: string;
  countryCode?: string;
  currencyCode?: string;
  locale?: string;
  timezone?: string;
  instapayLink: string;
  instapayIpa: string;
  smsWebhookSecret: string;
  wallets: OwnerWallets;
  reminderSettings: ReminderSettings;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BuildingStaffMember {
  id: string;
  name: string;
  role: string;
  phone: string;
  monthlySalary: number;
}

export interface BuildingExpense {
  id: string;
  title: string;
  category: string;
  amount: number;
  date: string;
  notes: string;
}

export interface Building {
  id: string;
  ownerId: string;
  name: string;
  address: string;
  notes: string;
  imageUrl: string;
  electricityBillAmount: number;
  electricityBillMonth: string;
  waterBillAmount: number;
  waterBillMonth: string;
  staff: BuildingStaffMember[];
  expenses: BuildingExpense[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Unit {
  id: string;
  ownerId: string;
  buildingId: string;
  buildingName: string;
  unitNumber: string;
  floor: string;
  status: UnitStatus;
  vacantSince: string;
  electricityMeterNumber: string;
  electricityMeterType: MeterType;
  waterMeterNumber: string;
  waterMeterType: MeterType;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Tenant {
  id: string;
  ownerId: string;
  buildingId: string;
  unitId: string;
  unitLabel: string;
  fullName: string;
  phone: string;
  nationalId: string;
  idPhotoUrl: string;
  contractFileUrl: string;
  contractFileName: string;
  contractStart: string;
  contractEnd: string;
  monthlyRent: number;
  rentDueDay: number;
  /** أيام مهلة السداد بعد يوم الاستحقاق (0 = لا مهلة) */
  graceDays?: number;
  securityDepositAmount: number;
  securityDepositReturned: boolean;
  annualIncreasePercent: number;
  annualIncreaseDate: string;
  prepaidUntilMonth: string;
  paymentRefCode: string;
  portalToken?: string;
  privateNote: string;
  rating: TenantRating;
  status: TenantStatus;
  archivedAt: string;
  archiveReason: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoicePayment {
  id: string;
  amount: number;
  date: string;
  method: PaymentMethod;
  reference: string;
  note: string;
}

export interface Invoice {
  id: string;
  ownerId: string;
  tenantId: string;
  tenantName: string;
  unitId: string;
  unitLabel: string;
  buildingId: string;
  monthKey: string; // YYYY-MM
  dueDate: string; // YYYY-MM-DD
  /** نسخة من مهلة السداد الخاصة بالمستأجر وقت إصدار الفاتورة */
  graceDays?: number;
  amount: number;
  paidAmount: number;
  status: InvoiceStatus;
  paymentToken: string;
  isPrepaid: boolean;
  remindersStopped: boolean;
  extractedTxId: string;
  screenshotUrl: string;
  payments: InvoicePayment[];
  suspensionReason?: string;
  suspendedBy?: string;
  suspendedAt?: string;
  suspendedRemainingBalance?: number;
  reminderStage?: number;
  lastReminderDate?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentLink {
  paymentToken: string;
  ownerId: string;
  invoiceId: string;
  tenantId: string;
  tenantName: string;
  unitLabel: string;
  monthKey: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  status: InvoiceStatus;
  paymentRefCode: string;
  ownerName: string;
  instapayLink: string;
  instapayIpa: string;
  wallets: OwnerWallets;
  screenshotUrl: string;
  screenshotStatus: ScreenshotStatus;
  screenshotReviewNote: string;
  extractedAmount: number;
  extractedDate: string;
  extractedRef: string;
  extractedTxId: string;
  extractedMethod: string;
  extractedConfidence: number;
  submittedAt: string;
  pushSubscription?: { endpoint: string; keys: { p256dh: string; auth: string } } | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UsedTransaction {
  txKey: string;
  ownerId: string;
  transactionId: string;
  invoiceId: string;
  source: 'screenshot' | 'sms' | 'manual';
  amount: number;
  createdAt?: unknown;
}

export interface MessageLog {
  id: string;
  ownerId: string;
  tenantId: string;
  tenantName: string;
  buildingId: string;
  phone: string;
  channel: MessageChannel;
  messageType: MessageType;
  body: string;
  status: MessageDeliveryStatus;
  providerMessageId: string;
  errorMessage: string;
  createdAt?: unknown;
}

export interface SmsEvent {
  id: string;
  ownerId: string;
  rawText: string;
  sender: string;
  amount: number;
  referenceCode: string;
  transactionId: string;
  method: string;
  matchedInvoiceId: string;
  matchStatus: 'matched_paid' | 'pending_review' | 'unmatched' | 'duplicate_tx';
  receivedAt: string;
  createdAt?: unknown;
}

export interface ArchivedInvoiceSummary {
  monthKey: string;
  amount: number;
  paidAmount: number;
  status: InvoiceStatus;
}

export interface ArchivedTenant {
  id: string;
  ownerId: string;
  originalTenantId: string;
  fullName: string;
  phone: string;
  nationalId: string;
  unitLabel: string;
  buildingName: string;
  contractStart: string;
  contractEnd: string;
  leftDate: string;
  archiveReason: string;
  monthlyRent: number;
  securityDepositAmount: number;
  securityDepositReturned: boolean;
  rating: TenantRating;
  privateNote: string;
  totalExpected: number;
  totalPaid: number;
  invoicesCount: number;
  invoicesSummary: ArchivedInvoiceSummary[];
  createdAt?: unknown;
}

// ---------------------------------------------------------------------------
// New Feature Modules: Meters, Calendar Obligations, Periodic Maintenance,
// Tenant Portal, Maintenance Requests, Audit Logs, Daily Backups
// ---------------------------------------------------------------------------
export type MeterKind = 'electricity' | 'water';

export interface MeterReading {
  id: string;
  ownerId: string;
  buildingId: string;
  unitId: string;
  unitLabel: string;
  meterType: MeterKind;
  monthKey: string; // YYYY-MM
  previousReading: number;
  currentReading: number;
  consumption: number;
  anomalyFlag: boolean;
  anomalyPercent: number;
  photoUrl: string;
  confirmedByOwner: boolean;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ObligationCategory =
  | 'property_tax'
  | 'electricity_bill'
  | 'water_bill'
  | 'staff'
  | 'maintenance'
  | 'other';

export type ObligationRecurrence = 'once' | 'monthly' | 'quarterly' | 'annual';
export type ObligationStatus = 'unpaid' | 'paid';

export interface OwnerObligation {
  id: string;
  ownerId: string;
  buildingId: string;
  buildingName: string;
  title: string;
  category: ObligationCategory;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  recurrence: ObligationRecurrence;
  status: ObligationStatus;
  paidDate: string;
  receiptUrl: string;
  reminderDaysBefore: number;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PeriodicTaskCategory =
  | 'elevator'
  | 'fire_extinguisher'
  | 'water_tank'
  | 'generator'
  | 'other';

export interface PeriodicTask {
  id: string;
  ownerId: string;
  buildingId: string;
  buildingName: string;
  title: string;
  category: PeriodicTaskCategory;
  intervalMonths: number;
  lastDoneDate: string;
  nextDueDate: string;
  reminderDaysBefore: number;
  estimatedCost: number;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MaintenanceStatus = 'new' | 'in_progress' | 'done';

export interface MaintenanceRequest {
  id: string;
  ownerId: string;
  buildingId: string;
  tenantId: string;
  tenantName: string;
  unitId: string;
  unitLabel: string;
  portalToken: string;
  title: string;
  description: string;
  photoUrl: string;
  status: MaintenanceStatus;
  cost: number;
  ownerNote: string;
  reportedBy: 'tenant' | 'owner';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortalInvoiceItem {
  monthKey: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: InvoiceStatus;
  paymentToken: string;
  lastPaymentDate: string;
}

export interface PortalMaintenanceItem {
  id: string;
  title: string;
  description: string;
  status: MaintenanceStatus;
  cost: number;
  ownerNote: string;
  photoUrl: string;
  createdDate: string;
}

export interface TenantPortal {
  portalToken: string;
  ownerId: string;
  tenantId: string;
  buildingId: string;
  unitId: string;
  tenantName: string;
  unitLabel: string;
  ownerName: string;
  paymentRefCode: string;
  monthlyRent: number;
  currentBalance: number;
  latestPayToken: string;
  invoicesSummary: PortalInvoiceItem[];
  maintenanceSummary: PortalMaintenanceItem[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  ownerId: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt?: unknown;
}

export interface DailyBackup {
  id: string;
  ownerId: string;
  backupDate: string; // YYYY-MM-DD
  summaryCounts: {
    buildings: number;
    units: number;
    tenants: number;
    invoices: number;
    meterReadings: number;
    obligations: number;
    maintenance: number;
  };
  payloadJson: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MarketingCategory =
  | 'apartment'
  | 'villa'
  | 'building'
  | 'commercial'
  | 'office'
  | 'land';

export type MarketingPurpose = 'rent' | 'sale';

export type MarketingListingStatus =
  | 'available'
  | 'reserved'
  | 'rented'
  | 'sold'
  | 'under_negotiation';

export type MarketingLeadStatus =
  | 'new'
  | 'contacted'
  | 'viewing'
  | 'negotiating'
  | 'closed';

export interface MarketingListing {
  id: string;
  ownerId: string;
  buildingId: string;
  unitId: string;
  title: string;
  category: MarketingCategory;
  purpose: MarketingPurpose;
  status: MarketingListingStatus;
  price: number;
  areaSqm: number;
  governorate: string;
  district: string;
  rooms: number;
  bathrooms: number;
  featured: boolean;
  imageUrl: string;
  description: string;
  contactPhone: string;
  viewsCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketingLead {
  id: string;
  ownerId: string;
  listingId: string;
  listingTitle: string;
  clientName: string;
  phone: string;
  interestType: MarketingPurpose;
  budget: number;
  status: MarketingLeadStatus;
  source: string;
  followUpDate: string;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OwnerTaskItem {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

export type AIEmployeeId =
  | 'property_manager'
  | 'customer_manager'
  | 'contract_manager'
  | 'collection_manager'
  | 'communication_manager'
  | 'financial_manager'
  | 'maintenance_manager'
  | 'reports_excel_manager'
  | 'operations_manager';

export interface AIEmployeePermissions {
  read: boolean;
  create: boolean;
  update: boolean;
  communicate: boolean;
  export: boolean;
  delete: boolean;
}

export interface AIEmployeeConfig {
  id: string;
  ownerId: string;
  employeeId: AIEmployeeId;
  titleAr: string;
  titleEn: string;
  roleDescAr: string;
  roleDescEn: string;
  enabled: boolean;
  permissions: AIEmployeePermissions;
  activeTasks: number;
  completedTasks: number;
  failedTasks: number;
  lastRunAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AIExecutionStatus = 'completed' | 'failed' | 'pending_approval' | 'cancelled';

export interface AIExecutionLog {
  id: string;
  ownerId: string;
  employeeId: AIEmployeeId;
  commandText: string;
  actionType: string;
  entityType: string;
  entityId: string;
  status: AIExecutionStatus;
  summary: string;
  errorMessage: string;
  approvalRequired: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AppTab =
  | 'dashboard'
  | 'ai_workforce'
  | 'buildings'
  | 'units'
  | 'tenants'
  | 'ledger'
  | 'meters'
  | 'calendar'
  | 'maintenance'
  | 'marketing'
  | 'reports'
  | 'settings';
