/** Marketplace domain types — phase 1 of the public real-estate platform. */

export type ListingPurpose = 'rent' | 'sale';

export type ListingKind =
  | 'apartment'
  | 'studio'
  | 'villa'
  | 'chalet'
  | 'office'
  | 'shop'
  | 'warehouse'
  | 'land';

export type PublisherKind = 'owner' | 'broker' | 'company';

export type OrgType = 'owner' | 'broker' | 'company';

export type OrgRole = 'owner' | 'manager' | 'broker';

export type OrgMemberStatus = 'active' | 'invited';

export type ListingStatus = 'published' | 'paused' | 'deleted';

/** Global-where-cheap fields kept on every listing so a new country is data, not a migration. */
export interface ListingLocale {
  country: string;
  countryCode: string;
  currency: string;
  areaUnit: string;
  language: string;
  timezone: string;
  phoneFormat: string;
}

export interface ListingPlace {
  governorate: string;
  city: string;
  district: string;
  addressLine: string;
}

export interface ListingPromotion {
  packageId: string;
  label: string;
  startsAt: unknown;
  endsAt: unknown;
}

export interface PublicListing extends ListingLocale, ListingPlace {
  token: string;
  /** Derived, not stored: absolute link to the public page. */
  url?: string;
  ownerId: string;
  orgId: string;
  publisherKind: PublisherKind;
  publisherName: string;
  publisherPhone: string;
  purpose: ListingPurpose;
  kind: ListingKind;
  title: string;
  description: string;
  price: number;
  pricePeriod: 'month' | 'total';
  area: number;
  rooms: number;
  bathrooms: number;
  floor: number;
  furnished: boolean;
  photos: string[];
  status: ListingStatus;
  verified: boolean;
  views: number;
  promotion: ListingPromotion | null;
  createdAt: unknown;
  updatedAt: unknown;
}

/** The compact shape the post-a-unit form produces. */
export interface ListingDraft {
  purpose: ListingPurpose;
  kind: ListingKind;
  governorate: string;
  district: string;
  price: number;
  area: number;
  rooms: number;
  title: string;
  description: string;
  photos: string[];
  publisherKind: PublisherKind;
  publisherName: string;
  publisherPhone: string;
  orgId: string;
  bathrooms: number;
  floor: number;
  furnished: boolean;
}

export interface AdPackage {
  id: string;
  label: string;
  days: number;
  price: number;
  reach: string;
  perks: string[];
}

export type WalletEntryKind = 'topup' | 'spend' | 'refund' | 'bonus';

export interface WalletEntry {
  id: string;
  kind: WalletEntryKind;
  amount: number;
  note: string;
  listingToken: string;
  createdAt: unknown;
}

export interface AdWallet {
  uid: string;
  balance: number;
  currency: string;
  ledger: WalletEntry[];
  updatedAt: unknown;
}

export interface Org extends ListingLocale {
  id: string;
  name: string;
  type: OrgType;
  ownerId: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface OrgMember {
  id: string;
  orgId: string;
  uid: string;
  role: OrgRole;
  name: string;
  email: string;
  status: OrgMemberStatus;
  inviteCode: string;
  joinedAt: unknown;
}

export interface OrgInvite {
  code: string;
  orgId: string;
  orgName: string;
  email: string;
  role: OrgRole;
  createdBy: string;
  status: 'pending' | 'claimed' | 'revoked';
  createdAt: unknown;
}

export interface ListingSearchFilters {
  purpose: ListingPurpose | 'all';
  kind: ListingKind | 'all';
  governorate: string;
  minPrice: string;
  maxPrice: string;
  minArea: string;
  rooms: string;
  sort: 'newest' | 'priceAsc' | 'priceDesc';
}
