import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { AD_PACKAGES, DEFAULT_LOCALE, PLATFORM_NAME } from './config';
import {
  AdPackage,
  AdWallet,
  ListingDraft,
  ListingSearchFilters,
  Org,
  OrgInvite,
  OrgMember,
  OrgRole,
  OrgType,
  PublicListing,
  WalletEntry,
  WalletEntryKind,
} from './types';

const LISTINGS = 'publicListings';
const ORGS = 'orgs';
const MEMBERS = 'orgMembers';
const INVITES = 'orgInvites';
const WALLETS = 'adWallets';

function randomId(prefix: string): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < bytes.length; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return `${prefix}_${out}`;
}

export function clampText(value: string, max: number): string {
  return (value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function normalizePhone(value: string): string {
  const digits = (value || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits.slice(0, 16);
  if (digits.startsWith('00')) return `+${digits.slice(2, 17)}`;
  if (digits.startsWith('0')) return `${DEFAULT_LOCALE.phonePrefix}${digits.slice(1, 15)}`;
  return `+${digits.slice(0, 16)}`;
}

export function listingShareText(listing: PublicListing): string {
  const price = `${listing.price.toLocaleString('en-US')} ${DEFAULT_LOCALE.currencyLabel}`;
  const period = listing.purpose === 'rent' ? ' / شهر' : '';
  const where = [listing.district, listing.governorate].filter(Boolean).join('، ');
  return [
    `${listing.title}`,
    `${price}${period} — ${listing.area} ${DEFAULT_LOCALE.areaUnitLabel} — ${where}`,
    listing.url ? `${listing.url}` : '',
    `من ${PLATFORM_NAME}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function listingUrl(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/l/${token}`;
}

function normalizePhotos(photos: string[]): string[] {
  return (photos || [])
    .filter((p) => typeof p === 'string' && (p.startsWith('https://') || p.startsWith('data:image/')))
    .slice(0, 4)
    .map((p) => p.slice(0, 220000));
}

export async function publishListing(
  draft: ListingDraft,
  actor: { uid: string; name: string },
): Promise<PublicListing> {
  const token = randomId('lst');
  const photos = normalizePhotos(draft.photos);
  const payload = {
    token,
    ownerId: actor.uid,
    orgId: draft.orgId || '',
    publisherKind: draft.publisherKind,
    publisherName: clampText(draft.publisherName || actor.name, 80),
    publisherPhone: normalizePhone(draft.publisherPhone),
    purpose: draft.purpose,
    kind: draft.kind,
    title: clampText(draft.title, 120),
    description: clampText(draft.description, 1200),
    price: Math.max(0, Math.round(draft.price)),
    pricePeriod: draft.purpose === 'rent' ? 'month' : 'total',
    area: Math.max(0, Math.round(draft.area)),
    rooms: Math.max(0, Math.min(20, Math.round(draft.rooms))),
    bathrooms: Math.max(0, Math.min(20, Math.round(draft.bathrooms))),
    floor: Math.max(-3, Math.min(60, Math.round(draft.floor))),
    furnished: Boolean(draft.furnished),
    photos,
    status: 'published',
    verified: false,
    views: 0,
    promotion: null,
    country: DEFAULT_LOCALE.country,
    countryCode: DEFAULT_LOCALE.countryCode,
    currency: DEFAULT_LOCALE.currency,
    areaUnit: DEFAULT_LOCALE.areaUnit,
    language: DEFAULT_LOCALE.language,
    timezone: DEFAULT_LOCALE.timezone,
    phoneFormat: DEFAULT_LOCALE.phoneFormat,
    governorate: clampText(draft.governorate, 40),
    // The post form collects one area field; writing it into city too made the
    // public page print the district twice.
    city: '',
    district: clampText(draft.district, 60),
    addressLine: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, LISTINGS, token), payload);
  return { ...payload, url: listingUrl(token) } as unknown as PublicListing;
}

export async function fetchListing(token: string): Promise<PublicListing | null> {
  const snap = await getDoc(doc(db, LISTINGS, token));
  if (!snap.exists()) return null;
  return { ...(snap.data() as PublicListing), url: listingUrl(token) };
}

export async function fetchPublishedListings(max = 120): Promise<PublicListing[]> {
  const q = query(collection(db, LISTINGS), where('status', '==', 'published'), limit(max));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ ...(d.data() as PublicListing), url: listingUrl(d.id) }));
}

export async function fetchMyListings(uid: string): Promise<PublicListing[]> {
  const q = query(collection(db, LISTINGS), where('ownerId', '==', uid), limit(80));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ ...(d.data() as PublicListing), url: listingUrl(d.id) }))
    .sort((a, b) => String(b.token).localeCompare(String(a.token)));
}

export async function setListingStatus(
  token: string,
  status: PublicListing['status'],
): Promise<void> {
  await updateDoc(doc(db, LISTINGS, token), { status, updatedAt: serverTimestamp() });
}

export async function removeListing(token: string): Promise<void> {
  await deleteDoc(doc(db, LISTINGS, token));
}

export function applyFilters(listings: PublicListing[], f: ListingSearchFilters): PublicListing[] {
  const min = Number(f.minPrice) || 0;
  const max = Number(f.maxPrice) || 0;
  const minArea = Number(f.minArea) || 0;
  const rooms = Number(f.rooms) || 0;
  const out = listings.filter((l) => {
    if (f.purpose !== 'all' && l.purpose !== f.purpose) return false;
    if (f.kind !== 'all' && l.kind !== f.kind) return false;
    if (f.governorate && l.governorate !== f.governorate) return false;
    if (min && l.price < min) return false;
    if (max && l.price > max) return false;
    if (minArea && l.area < minArea) return false;
    if (rooms && l.rooms < rooms) return false;
    return true;
  });
  const promoted = (l: PublicListing) => (l.promotion && l.promotion.endsAt ? 1 : 0);
  return out.sort((a, b) => {
    if (promoted(a) !== promoted(b)) return promoted(b) - promoted(a);
    if (f.sort === 'priceAsc') return a.price - b.price;
    if (f.sort === 'priceDesc') return b.price - a.price;
    return String(b.token).localeCompare(String(a.token));
  });
}

/* ------------------------------------------------------------------ wallet */

function emptyWallet(uid: string): AdWallet {
  return {
    uid,
    balance: 0,
    currency: DEFAULT_LOCALE.currency,
    ledger: [],
    updatedAt: serverTimestamp(),
  };
}

export async function fetchWallet(uid: string): Promise<AdWallet> {
  const ref = doc(db, WALLETS, uid);
  const snap = await getDoc(ref);
  if (snap.exists()) return snap.data() as AdWallet;
  const fresh = emptyWallet(uid);
  await setDoc(ref, fresh);
  return fresh;
}

function entry(kind: WalletEntryKind, amount: number, note: string, listingToken = ''): WalletEntry {
  return {
    id: randomId('wl'),
    kind,
    amount: Math.max(0, Math.round(amount)),
    note: clampText(note, 120),
    listingToken,
    createdAt: new Date().toISOString(),
  };
}

/** Payment step is disabled until the gateway exists: this records a pending manual top-up. */
export async function requestTopUp(uid: string, amount: number, note: string): Promise<AdWallet> {
  const ref = doc(db, WALLETS, uid);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const wallet = snap.exists() ? (snap.data() as AdWallet) : emptyWallet(uid);
    const ledger = [entry('topup', amount, note), ...(wallet.ledger || [])].slice(0, 80);
    tx.set(ref, { ...wallet, uid, ledger, updatedAt: serverTimestamp() }, { merge: true });
  });
  return fetchWallet(uid);
}

export async function promoteListing(
  uid: string,
  listing: PublicListing,
  pkg: AdPackage,
): Promise<AdWallet> {
  const ref = doc(db, WALLETS, uid);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const wallet = snap.exists() ? (snap.data() as AdWallet) : emptyWallet(uid);
    const balance = wallet.balance || 0;
    if (balance < pkg.price) {
      throw new Error('الرصيد مش كفاية — اشحن المحفظة الأول.');
    }
    const now = Date.now();
    const ledger = [
      entry('spend', pkg.price, `ترويج «${pkg.label}»`, listing.token),
      ...(wallet.ledger || []),
    ].slice(0, 80);
    tx.set(
      ref,
      { ...wallet, uid, balance: balance - pkg.price, ledger, updatedAt: serverTimestamp() },
      { merge: true },
    );
    tx.update(doc(db, LISTINGS, listing.token), {
      promotion: {
        packageId: pkg.id,
        label: pkg.label,
        startsAt: new Date(now).toISOString(),
        endsAt: new Date(now + pkg.days * 86400000).toISOString(),
      },
      updatedAt: serverTimestamp(),
    });
  });
  return fetchWallet(uid);
}

export function packageById(id: string): AdPackage | undefined {
  return AD_PACKAGES.find((p) => p.id === id);
}

/* -------------------------------------------------------------------- orgs */

export function personalOrgId(uid: string): string {
  return `org_${uid}`;
}

export async function ensurePersonalOrg(uid: string, name: string): Promise<Org> {
  const id = personalOrgId(uid);
  const ref = doc(db, ORGS, id);
  const snap = await getDoc(ref);
  if (snap.exists()) return snap.data() as Org;
  const org: Org = {
    id,
    name: clampText(name || 'حسابي', 80),
    type: 'owner',
    ownerId: uid,
    country: DEFAULT_LOCALE.country,
    countryCode: DEFAULT_LOCALE.countryCode,
    currency: DEFAULT_LOCALE.currency,
    areaUnit: DEFAULT_LOCALE.areaUnit,
    language: DEFAULT_LOCALE.language,
    timezone: DEFAULT_LOCALE.timezone,
    phoneFormat: DEFAULT_LOCALE.phoneFormat,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(ref, org);
  await setDoc(doc(db, MEMBERS, `${id}__${uid}`), {
    orgId: id,
    uid,
    role: 'owner' as OrgRole,
    name: clampText(name || 'المالك', 80),
    email: '',
    status: 'active',
    inviteCode: '',
    joinedAt: serverTimestamp(),
  });
  return org;
}

export async function createOrg(
  uid: string,
  name: string,
  type: OrgType,
  ownerName: string,
): Promise<Org> {
  const id = randomId('org');
  const org: Org = {
    id,
    name: clampText(name, 80),
    type,
    ownerId: uid,
    country: DEFAULT_LOCALE.country,
    countryCode: DEFAULT_LOCALE.countryCode,
    currency: DEFAULT_LOCALE.currency,
    areaUnit: DEFAULT_LOCALE.areaUnit,
    language: DEFAULT_LOCALE.language,
    timezone: DEFAULT_LOCALE.timezone,
    phoneFormat: DEFAULT_LOCALE.phoneFormat,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, ORGS, id), org);
  await setDoc(doc(db, MEMBERS, `${id}__${uid}`), {
    orgId: id,
    uid,
    role: 'owner' as OrgRole,
    name: clampText(ownerName, 80),
    email: '',
    status: 'active',
    inviteCode: '',
    joinedAt: serverTimestamp(),
  });
  return org;
}

export async function fetchOrg(orgId: string): Promise<Org | null> {
  const snap = await getDoc(doc(db, ORGS, orgId));
  return snap.exists() ? (snap.data() as Org) : null;
}

export async function fetchMyOrgs(uid: string): Promise<Org[]> {
  const owned = await getDocs(query(collection(db, ORGS), where('ownerId', '==', uid), limit(20)));
  const orgs = new Map<string, Org>();
  owned.docs.forEach((d) => orgs.set(d.id, d.data() as Org));
  const memberships = await getDocs(
    query(collection(db, MEMBERS), where('uid', '==', uid), limit(20)),
  );
  const missing = memberships.docs
    .map((d) => d.data() as OrgMember)
    .filter((m) => m.status === 'active' && !orgs.has(m.orgId))
    .map((m) => m.orgId);
  for (const orgId of missing) {
    const org = await fetchOrg(orgId);
    if (org) orgs.set(orgId, org);
  }
  return Array.from(orgs.values());
}

export async function fetchOrgMembers(orgId: string): Promise<OrgMember[]> {
  const snap = await getDocs(
    query(collection(db, MEMBERS), where('orgId', '==', orgId), limit(50)),
  );
  return snap.docs.map((d) => d.data() as OrgMember);
}

export async function inviteMember(params: {
  orgId: string;
  orgName: string;
  email: string;
  role: OrgRole;
  createdBy: string;
}): Promise<OrgInvite> {
  const code = randomId('inv');
  const invite: OrgInvite = {
    code,
    orgId: params.orgId,
    orgName: clampText(params.orgName, 80),
    email: clampText(params.email, 120).toLowerCase(),
    role: params.role,
    createdBy: params.createdBy,
    status: 'pending',
    createdAt: serverTimestamp(),
  };
  await setDoc(doc(db, INVITES, code), invite);
  return invite;
}

export async function fetchMyInvites(email: string): Promise<OrgInvite[]> {
  if (!email) return [];
  // Single equality filter only: a second equality would need a composite index.
  const snap = await getDocs(
    query(collection(db, INVITES), where('email', '==', email.toLowerCase()), limit(10)),
  );
  return snap.docs
    .map((d) => d.data() as OrgInvite)
    .filter((invite) => invite.status === 'pending');
}

export async function claimInvite(
  code: string,
  actor: { uid: string; name: string; email: string },
): Promise<OrgInvite> {
  const inviteRef = doc(db, INVITES, code);
  const snap = await getDoc(inviteRef);
  if (!snap.exists()) throw new Error('الدعوة مش موجودة.');
  const invite = snap.data() as OrgInvite;
  if (invite.status !== 'pending') throw new Error('الدعوة اتستخدمت قبل كده.');
  if (invite.email && invite.email !== actor.email.toLowerCase()) {
    throw new Error('الدعوة اتبعتت لإيميل تاني.');
  }
  await setDoc(doc(db, MEMBERS, `${invite.orgId}__${actor.uid}`), {
    orgId: invite.orgId,
    uid: actor.uid,
    role: invite.role,
    name: clampText(actor.name, 80),
    email: actor.email.toLowerCase(),
    status: 'active',
    inviteCode: code,
    joinedAt: serverTimestamp(),
  });
  await updateDoc(inviteRef, { status: 'claimed' });
  return invite;
}
