/** The optional details of a patient, asked the same way when registering, at a new patient's check-in and when editing the profile. */
export type Extras = { notes: string; referralCard: boolean; referredBy: string};
export const NO_EXTRAS: Extras = { notes: '', referralCard: false, referredBy: '' };
export const extrasOf = (p: any): Extras => ({ notes: p.notes ?? '', referralCard: !!p.referralCard, referredBy: p.referredBy ?? '' });
/** What to send to the API. */
export const extrasBody = (x: Extras) => ({ notes: x.notes.trim() || null, referralCard: x.referralCard, referredBy: x.referralCard ? x.referredBy.trim() || null : null });

/** Notes, referral card, all optional. */
export function ExtraDetails({ value, onChange, idPrefix = 'ex' }: { value: Extras; onChange: (patch: Partial<Extras>) => void; idPrefix?: string }) {
  return (
    <div className="space-y-3">
      <div><label htmlFor={`${idPrefix}-notes`} className="label">Notes (optional)</label><input id={`${idPrefix}-notes`} className="input" maxLength={2000} value={value.notes} onChange={(e) => onChange({ notes: e.target.value })} /></div>
      <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-clay" checked={value.referralCard} onChange={(e) => onChange({ referralCard: e.target.checked })} /> Has an RMP/PMP referral card</label>
        {value.referralCard && <input className="input !w-auto min-w-[200px] flex-1" aria-label="Referred by" placeholder="Referred by (RMP/PMP name)" maxLength={100} value={value.referredBy} onChange={(e) => onChange({ referredBy: e.target.value })} />}</div>
    </div>
  );
}
