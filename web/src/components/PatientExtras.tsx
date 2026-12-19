import { GuardianPick } from '../flags';

/** The optional details of a patient, asked the same way when registering, at a new patient's check-in and when editing the profile. */
export type Extras = { notes: string; referralCard: boolean; referredBy: string; contactLabel: string; guardian: { id: string; fullName: string } | null};
export const NO_EXTRAS: Extras = { notes: '', referralCard: false, referredBy: '', contactLabel: '', guardian: null };
export const extrasOf = (p: any, guardian: any): Extras => ({ notes: p.notes ?? '', referralCard: !!p.referralCard, referredBy: p.referredBy ?? '', contactLabel: p.contactLabel ?? '', guardian: guardian ?? null });
/** What to send to the API. */
export const extrasBody = (x: Extras) => ({ notes: x.notes.trim() || null, referralCard: x.referralCard, referredBy: x.referralCard ? x.referredBy.trim() || null : null, contactLabel: x.contactLabel.trim() || null, guardianId: x.guardian?.id ?? null });

/** Notes, referral card, who answers the phone, guardian: all optional. */
export function ExtraDetails({ value, onChange, selfId = '', idPrefix = 'ex' }: { value: Extras; onChange: (patch: Partial<Extras>) => void; selfId?: string; idPrefix?: string }) {
  return (
    <div className="space-y-3">
      <div><label htmlFor={`${idPrefix}-notes`} className="label">Notes (optional)</label><input id={`${idPrefix}-notes`} className="input" maxLength={2000} value={value.notes} onChange={(e) => onChange({ notes: e.target.value })} /></div>
      <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-clay" checked={value.referralCard} onChange={(e) => onChange({ referralCard: e.target.checked })} /> Has an RMP/PMP referral card</label>
        {value.referralCard && <input className="input !w-auto min-w-[200px] flex-1" aria-label="Referred by" placeholder="Referred by (RMP/PMP name)" maxLength={100} value={value.referredBy} onChange={(e) => onChange({ referredBy: e.target.value })} />}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label htmlFor={`${idPrefix}-who`} className="label">Who answers this phone (optional)</label><input id={`${idPrefix}-who`} className="input" placeholder="mother, father…" maxLength={40} value={value.contactLabel} onChange={(e) => onChange({ contactLabel: e.target.value })} /></div>
        <div><span className="label">Guardian, for a minor (optional)</span><GuardianPick selfId={selfId} value={value.guardian} onChange={(guardian) => onChange({ guardian })} /></div>
      </div>
    </div>
  );
}
