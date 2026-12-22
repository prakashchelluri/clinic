/** The one thing to do next for a procedure on the patient record. First match wins; pure, so it has a test (test/procStep.test.ts). */
export type StepKind = 'cancelled' | 'completed' | 'expired' | 'inProgress' | 'today' | 'missed' | 'price' | 'book' | 'change' | 'approve' | 'unconfirmed' | 'booked';
export type StepSession = { id: string; sittingNo: number; state: string; day: string; startTime?: string | null; endTime?: string | null; approval?: string | null; practitionerId?: string | null; patientConfirmedAt?: string | null; stateReason?: string | null };

/** `sessions`: the plan's sessions that are not cancelled. `priceAgreed` is null for someone who cannot see fees. */
export function nextStep(p: { cancelled: boolean; completed: boolean; expired: boolean; priceAgreed: boolean | null; sessions: StepSession[]; today: string; now: string; myId?: string | null }): { kind: StepKind; k: number; session?: StepSession } {
  const has = new Set(p.sessions.map((s) => s.sittingNo));
  let free = 1; while (has.has(free)) free++;
  // the session in hand: the lowest numbered one that is not done
  const s = p.sessions.filter((x) => x.state !== 'completed').sort((a, b) => a.sittingNo - b.sittingNo)[0];
  const at = (kind: StepKind) => ({ kind, k: s?.sittingNo ?? free, session: s });
  if (p.cancelled) return at('cancelled');
  if (p.completed) return at('completed');
  if (p.expired) return at('expired');
  if (s?.state === 'in_progress') return at('inProgress');
  if (s && (s.state === 'missed' || s.state === 'postponed' || s.day < p.today || (s.day === p.today && !!s.endTime && s.endTime <= p.now))) return at('missed');
  if (s && s.day === p.today) return at('today');
  if (p.priceAgreed === false) return at('price');
  if (!s) return at('book');
  if (s.approval === 'change') return at('change');
  if (s.approval === 'sent' && !!p.myId && s.practitionerId === p.myId) return at('approve');
  return at(s.patientConfirmedAt ? 'booked' : 'unconfirmed');
}
