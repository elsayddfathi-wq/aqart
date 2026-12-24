import React, { useMemo, useState } from 'react';
import { Camera, Check, ImagePlus, Loader2, Sparkles, X } from 'lucide-react';
import {
  GOVERNORATES,
  KIND_LABELS,
  ORG_TYPE_LABELS,
  PUBLISHER_LABELS,
  PURPOSE_LABELS,
} from './config';
import { publishListing } from './marketplaceService';
import { ListingKind, ListingPurpose, Org, PublicListing, PublisherKind } from './types';
import { Field, compressImage, inputClass, primaryButton } from './ui';

const MAX_PHOTO_BYTES = 190000;
const MAX_PHOTOS = 3;

export const PostUnitForm: React.FC<{
  user: { uid: string; name: string; email: string };
  orgs: Org[];
  onPublished: (listing: PublicListing) => void;
}> = ({ user, orgs, onPublished }) => {
  const [purpose, setPurpose] = useState<ListingPurpose>('rent');
  const [kind, setKind] = useState<ListingKind>('apartment');
  const [governorate, setGovernorate] = useState('القاهرة');
  const [district, setDistrict] = useState('');
  const [price, setPrice] = useState('');
  const [area, setArea] = useState('');
  const [rooms, setRooms] = useState('2');
  const [bathrooms, setBathrooms] = useState('1');
  const [floor, setFloor] = useState('0');
  const [furnished, setFurnished] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [publisherKind, setPublisherKind] = useState<PublisherKind>('owner');
  const [orgId, setOrgId] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const suggestedTitle = useMemo(() => {
    const bits = [KIND_LABELS[kind]];
    if (rooms) bits.push(`${rooms} غرف`);
    if (district) bits.push(`في ${district}`);
    return bits.join(' ');
  }, [kind, rooms, district]);

  const activeOrg = orgs.find((o) => o.id === orgId);

  const addPhotos = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setError('');
    const room = MAX_PHOTOS - photos.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    const next: string[] = [];
    for (const file of picked) {
      try {
        const compressed = await compressImage(file);
        if (compressed.length > MAX_PHOTO_BYTES) {
          setError('صورة كبيرة أوي — جرّب صورة أصغر.');
          continue;
        }
        next.push(compressed);
      } catch {
        setError('مش قادرين نقرا الصورة دي.');
      }
    }
    if (next.length) setPhotos((prev) => [...prev, ...next].slice(0, MAX_PHOTOS));
  };

  const submit = async () => {
    setError('');
    const priceNum = Number(price);
    const areaNum = Number(area);
    const digits = phone.replace(/[^\d]/g, '');
    if (!district.trim()) return setError('اكتب المنطقة أو الحي.');
    if (!priceNum || priceNum <= 0) return setError('اكتب السعر.');
    if (!areaNum || areaNum <= 0) return setError('اكتب المساحة.');
    if (digits.length < 10) return setError('رقم التواصل ناقص — اكتبه بالكامل.');
    setBusy(true);
    try {
      const listing = await publishListing(
        {
          purpose,
          kind,
          governorate,
          district,
          price: priceNum,
          area: areaNum,
          rooms: Number(rooms) || 0,
          bathrooms: Number(bathrooms) || 0,
          floor: Number(floor) || 0,
          furnished,
          title: title.trim() || suggestedTitle,
          description,
          photos,
          publisherKind,
          publisherName: publisherKind === 'owner' ? user.name : activeOrg?.name || user.name,
          publisherPhone: phone,
          orgId,
        },
        { uid: user.uid, name: user.name },
      );
      onPublished(listing);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? `مش قادرين ننشر: ${err.message}`
          : 'مش قادرين ننشر الوحدة دلوقتي. جرّب تاني.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-400/25 bg-gradient-to-b from-[#132446] to-[#0d1930] p-4">
        <p className="flex items-center gap-2 text-[15px] font-bold text-slate-50">
          <Sparkles className="h-4 w-4 text-amber-300" /> انشر في دقيقتين
        </p>
        <p className="mt-1 text-[12px] leading-6 text-slate-400">
          ست خانات وبس. مفيش موافقة ولا عقد — الوحدة بتنزل لايف على طول وليها صفحة تبعتها على واتساب.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <span className="mb-1.5 block text-[13px] font-semibold text-slate-200">الغرض</span>
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#081224] p-1">
            {(['rent', 'sale'] as ListingPurpose[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPurpose(p)}
                className={`rounded-lg px-3 py-2.5 text-[14px] font-bold transition ${
                  purpose === p ? 'bg-amber-400 text-[#0b1526]' : 'text-slate-300'
                }`}
              >
                {PURPOSE_LABELS[p]}
              </button>
            ))}
          </div>
        </div>

        <Field label="نوع الوحدة">
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as ListingKind)}>
            {(Object.keys(KIND_LABELS) as ListingKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="المحافظة">
          <select className={inputClass} value={governorate} onChange={(e) => setGovernorate(e.target.value)}>
            {GOVERNORATES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </Field>

        <Field label="المنطقة أو الحي">
          <input
            className={inputClass}
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            placeholder="مثال: المعادي"
          />
        </Field>

        <Field label={purpose === 'rent' ? 'الإيجار الشهري (ج.م)' : 'السعر (ج.م)'}>
          <input
            className={inputClass}
            inputMode="numeric"
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ''))}
            placeholder="8000"
          />
        </Field>

        <Field label="المساحة (م²)">
          <input
            className={inputClass}
            inputMode="numeric"
            value={area}
            onChange={(e) => setArea(e.target.value.replace(/[^\d]/g, ''))}
            placeholder="120"
          />
        </Field>

        <Field label="عدد الغرف">
          <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-[#081224] p-1.5">
            {['1', '2', '3', '4', '5'].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRooms(n)}
                className={`flex-1 rounded-lg py-2 text-[13px] font-bold ${
                  rooms === n ? 'bg-amber-400 text-[#0b1526]' : 'text-slate-300'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </Field>

        <Field label="الحمامات">
          <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-[#081224] p-1.5">
            {['1', '2', '3'].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setBathrooms(n)}
                className={`flex-1 rounded-lg py-2 text-[13px] font-bold ${
                  bathrooms === n ? 'bg-amber-400 text-[#0b1526]' : 'text-slate-300'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </Field>

        <Field label="الدور" hint="0 = أرضي">
          <input
            className={inputClass}
            inputMode="numeric"
            value={floor}
            onChange={(e) => setFloor(e.target.value.replace(/[^\d-]/g, ''))}
          />
        </Field>

        <Field label="مفروشة؟">
          <button
            type="button"
            onClick={() => setFurnished((v) => !v)}
            className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-[14px] font-semibold ${
              furnished ? 'border-amber-400/60 bg-amber-400/10 text-amber-200' : 'border-white/12 bg-[#081224] text-slate-300'
            }`}
          >
            {furnished ? 'مفروشة' : 'غير مفروشة'}
            {furnished ? <Check className="h-4 w-4" /> : null}
          </button>
        </Field>

        <div className="sm:col-span-2">
          <Field label="عنوان الإعلان" hint={title ? undefined : `مقترح: ${suggestedTitle}`}>
            <input
              className={inputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={suggestedTitle}
              maxLength={120}
            />
          </Field>
        </div>

        <div className="sm:col-span-2">
          <Field label="وصف (اختياري)" hint="سطرين كفاية: التشطيب، الموقع، أي ميزة.">
            <textarea
              className={`${inputClass} min-h-[90px] resize-y`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1200}
            />
          </Field>
        </div>

        <div className="sm:col-span-2">
          <span className="mb-1.5 block text-[13px] font-semibold text-slate-200">
            صور ({photos.length}/{MAX_PHOTOS})
          </span>
          <div className="grid grid-cols-4 gap-2">
            {photos.map((p, i) => (
              <div key={p.slice(-20) + i} className="relative aspect-square overflow-hidden rounded-xl border border-white/10">
                <img src={p} alt="" className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setPhotos((prev) => prev.filter((_, idx) => idx !== i))}
                  className="absolute left-1 top-1 rounded-full bg-black/70 p-1"
                  aria-label="حذف الصورة"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {photos.length < MAX_PHOTOS ? (
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-amber-400/40 bg-amber-400/5 text-[10px] font-semibold text-amber-200">
                <ImagePlus className="h-5 w-5" />
                ضيف صورة
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  className="hidden"
                  onChange={(e) => addPhotos(e.target.files)}
                />
              </label>
            ) : null}
          </div>
          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
            <Camera className="h-3 w-3" /> أول صورة هي اللي هتظهر في الواتساب والبحث.
          </p>
        </div>

        <Field label="رقم التواصل (واتساب)">
          <input
            className={inputClass}
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="01012345678"
          />
        </Field>

        <Field label="أنا بنشر بصفتي">
          <select
            className={inputClass}
            value={publisherKind}
            onChange={(e) => setPublisherKind(e.target.value as PublisherKind)}
          >
            <option value="owner">{PUBLISHER_LABELS.owner}</option>
            <option value="broker">{PUBLISHER_LABELS.broker}</option>
            <option value="company">{PUBLISHER_LABELS.company}</option>
          </select>
        </Field>

        {publisherKind !== 'owner' ? (
          <div className="sm:col-span-2">
            <Field label="الحساب / المكتب" hint={orgs.length ? undefined : 'لسه مفيش حسابات — اعمل حساب من تبويب الفريق.'}>
              <select className={inputClass} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
                <option value="">— اختر —</option>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} — {ORG_TYPE_LABELS[o.type]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2.5 text-[12.5px] text-red-200">{error}</p>
      ) : null}

      <button type="button" onClick={submit} disabled={busy} className={primaryButton}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {busy ? 'بننشر…' : 'انشر الوحدة الآن'}
      </button>
      <p className="pb-2 text-center text-[11px] text-slate-500">
        النشر مجاني وبلا حد أقصى. الترويج المدفوع اختياري من تبويب المحفظة.
      </p>
    </div>
  );
};
