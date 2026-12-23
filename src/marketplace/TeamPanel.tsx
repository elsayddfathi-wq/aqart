import React, { useEffect, useState } from 'react';
import { Copy, Loader2, Mail, Plus, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { ORG_TYPE_LABELS, ROLE_LABELS } from './config';
import {
  claimInvite,
  createOrg,
  fetchMyInvites,
  fetchOrgMembers,
  inviteMember,
} from './marketplaceService';
import { Org, OrgInvite, OrgMember, OrgRole, OrgType } from './types';
import { Field, Pill, copyText, inputClass, primaryButton } from './ui';

export const TeamPanel: React.FC<{
  user: { uid: string; name: string; email: string };
  orgs: Org[];
  onOrgsChanged: () => void;
}> = ({ user, orgs, onOrgsChanged }) => {
  const [selected, setSelected] = useState('');
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<OrgType>('broker');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<OrgRole>('broker');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!selected && orgs.length) setSelected(orgs[0].id);
  }, [orgs, selected]);

  useEffect(() => {
    if (!selected) {
      setMembers([]);
      return;
    }
    fetchOrgMembers(selected)
      .then(setMembers)
      .catch(() => setMembers([]));
  }, [selected]);

  useEffect(() => {
    fetchMyInvites(user.email)
      .then(setInvites)
      .catch(() => setInvites([]));
  }, [user.email]);

  const currentOrg = orgs.find((o) => o.id === selected);

  const handleCreate = async () => {
    if (!newName.trim()) {
      setError('اكتب اسم المكتب أو الشركة.');
      return;
    }
    setBusy('create');
    setError('');
    try {
      const org = await createOrg(user.uid, newName, newType, user.name);
      setSelected(org.id);
      setNewName('');
      setMessage(`اتعمل «${org.name}». تقدر تنشر باسمه وتضيف فريق.`);
      onOrgsChanged();
    } catch {
      setError('مش قادرين نعمل الحساب دلوقتي.');
    } finally {
      setBusy('');
    }
  };

  const handleInvite = async () => {
    if (!currentOrg) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(inviteEmail.trim())) {
      setError('اكتب إيميل صحيح.');
      return;
    }
    setBusy('invite');
    setError('');
    try {
      const invite = await inviteMember({
        orgId: currentOrg.id,
        orgName: currentOrg.name,
        email: inviteEmail,
        role: inviteRole,
        createdBy: user.uid,
      });
      setMessage(
        `اتبعتت دعوة لـ ${invite.email}. كود الدعوة: ${invite.code} — ابعتله الكود، هيدخله من «عندي كود دعوة».`,
      );
      setInviteEmail('');
    } catch {
      setError('مش قادرين نبعت الدعوة دلوقتي.');
    } finally {
      setBusy('');
    }
  };

  const handleClaim = async () => {
    if (!joinCode.trim()) return;
    setBusy('claim');
    setError('');
    try {
      const invite = await claimInvite(joinCode.trim(), user);
      setMessage(`انضميت لـ «${invite.orgName}» بصفة ${ROLE_LABELS[invite.role]}.`);
      setJoinCode('');
      onOrgsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'الكود مش صح.');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
        <p className="mb-3 flex items-center gap-2 text-[14px] font-bold text-slate-100">
          <Users className="h-4 w-4 text-amber-400" /> حساباتك
        </p>
        <div className="flex flex-wrap gap-1.5">
          {orgs.map((org) => (
            <button
              key={org.id}
              type="button"
              onClick={() => setSelected(org.id)}
              className={`rounded-xl border px-3 py-2 text-[12.5px] font-semibold ${
                selected === org.id
                  ? 'border-amber-400/60 bg-amber-400/10 text-amber-200'
                  : 'border-white/12 bg-white/[0.03] text-slate-300'
              }`}
            >
              {org.name}
              <span className="mr-1.5 text-[10px] text-slate-400">{ORG_TYPE_LABELS[org.type]}</span>
            </button>
          ))}
          {!orgs.length ? <p className="text-[12px] text-slate-400">مفيش حسابات لسه.</p> : null}
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
        <p className="mb-3 flex items-center gap-2 text-[14px] font-bold text-slate-100">
          <Plus className="h-4 w-4 text-amber-400" /> افتح حساب وساطة أو شركة
        </p>
        <div className="grid gap-2 sm:grid-cols-[1fr_160px_auto]">
          <Field label="الاسم">
            <input className={inputClass} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="مكتب النخبة العقاري" />
          </Field>
          <Field label="النوع">
            <select className={inputClass} value={newType} onChange={(e) => setNewType(e.target.value as OrgType)}>
              <option value="broker">{ORG_TYPE_LABELS.broker}</option>
              <option value="company">{ORG_TYPE_LABELS.company}</option>
              <option value="owner">{ORG_TYPE_LABELS.owner}</option>
            </select>
          </Field>
          <div className="flex items-end">
            <button type="button" onClick={handleCreate} disabled={busy === 'create'} className={`${primaryButton} w-auto px-4`}>
              {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'افتح'}
            </button>
          </div>
        </div>
      </div>

      {currentOrg ? (
        <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
          <p className="mb-1 flex items-center gap-2 text-[14px] font-bold text-slate-100">
            <ShieldCheck className="h-4 w-4 text-amber-400" /> فريق {currentOrg.name}
          </p>
          <div className="divide-y divide-white/5">
            {members.map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2">
                <div>
                  <p className="text-[13px] font-semibold text-slate-100">{m.name || m.email || m.uid.slice(0, 8)}</p>
                  <p className="text-[11px] text-slate-400">{m.email || 'بدون إيميل'}</p>
                </div>
                <Pill tone={m.role === 'owner' ? 'gold' : 'muted'}>{ROLE_LABELS[m.role]}</Pill>
              </div>
            ))}
            {!members.length ? <p className="py-2 text-[12px] text-slate-400">لسه مفيش أعضاء.</p> : null}
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_130px_auto]">
            <Field label="إيميل العضو">
              <input className={inputClass} value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@example.com" />
            </Field>
            <Field label="الدور">
              <select className={inputClass} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as OrgRole)}>
                <option value="manager">{ROLE_LABELS.manager}</option>
                <option value="broker">{ROLE_LABELS.broker}</option>
              </select>
            </Field>
            <div className="flex items-end">
              <button type="button" onClick={handleInvite} disabled={busy === 'invite'} className={`${primaryButton} w-auto px-4`}>
                {busy === 'invite' ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                دعوة
              </button>
            </div>
          </div>
          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
            <Mail className="h-3 w-3" /> الدعوة بتطلع كود، والزميل يدخله من تحت عشان ينضم.
          </p>
        </div>
      ) : null}

      <div className="rounded-2xl border border-white/10 bg-[#0d1930] p-4">
        <p className="mb-2 text-[14px] font-bold text-slate-100">عندي كود دعوة</p>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="كود الدعوة">
              <input className={inputClass} value={joinCode} onChange={(e) => setJoinCode(e.target.value)} placeholder="inv_…" />
            </Field>
          </div>
          <button type="button" onClick={handleClaim} disabled={busy === 'claim'} className={`${primaryButton} w-auto px-5`}>
            {busy === 'claim' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'انضم'}
          </button>
        </div>
        {invites.length ? (
          <div className="mt-2 space-y-1.5">
            {invites.map((inv) => (
              <div key={inv.code} className="flex items-center justify-between rounded-lg border border-amber-400/25 bg-amber-400/5 px-2.5 py-2">
                <span className="text-[12px] text-amber-100">
                  {inv.orgName} — {ROLE_LABELS[inv.role]}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyText(inv.code);
                    if (ok) {
                      setCopied(inv.code);
                      setTimeout(() => setCopied(''), 2000);
                    }
                  }}
                  className="flex items-center gap-1 text-[11px] font-semibold text-amber-300"
                >
                  <Copy className="h-3 w-3" /> {copied === inv.code ? 'اتنسخ' : inv.code}
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {message ? (
        <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5 text-[12.5px] leading-6 text-emerald-200">{message}</p>
      ) : null}
      {error ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/5 px-3 py-2.5 text-[12.5px] text-red-200">{error}</p>
      ) : null}
    </div>
  );
};
