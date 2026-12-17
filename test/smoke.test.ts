// End-to-end slice on embedded Postgres: login → book → check in → encounter → Rx → worklist → payment → daily report.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;
const jar: Record<string, string> = {};
async function as(email: string) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } });
  assert.equal(r.statusCode, 200, r.body);
  jar[email] = r.cookies.find((c) => c.name === 'cc_session')!.value;
  return (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    app.inject({ method, url: '/api' + url, payload: payload as any, cookies: { cc_session: jar[email] } }).then((res) => ({ status: res.statusCode, body: res.json() }));
}

before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

test('full OP slice', async () => {
  const reception = await as('reception@demo.clinic');
  const doctor = await as('owner@demo.clinic');

  // 1. windows for today exist with capacity
  const sessions = await reception('GET', '/sessions');
  assert.ok(sessions.body.length >= 5);
  // book into an hour that is still to come whatever the clock says: a window over the whole day
  const first = sessions.body[0];
  const win = (await reception('POST', '/sessions', { branchId: first.branchId, practitionerId: first.practitionerId, day: first.day, startTime: '00:00', endTime: '23:59', capacity: first.capacity })).body;

  // 2. phone booking creates a minimal patient; same idempotency key does not double-book
  const book = await reception('POST', '/appointments', { sessionId: win.id, newPatient: { fullName: 'Lakshmi Devi', phone: '9876543210' }, idempotencyKey: 'k1' });
  assert.equal(book.status, 200, JSON.stringify(book.body));
  const again = await reception('POST', '/appointments', { sessionId: win.id, newPatient: { fullName: 'Lakshmi Devi', phone: '9876543210' }, idempotencyKey: 'k1' });
  assert.equal(again.body.id, book.body.id);

  // 3. capacity enforced: fill the window, next booking gets 409 with alternatives
  for (let i = 0; i < win.capacity - 1; i++) {
    const r = await reception('POST', '/appointments', { sessionId: win.id, newPatient: { fullName: `P${i}`, phone: '9000000000' } });
    assert.equal(r.status, 200);
  }
  const full = await reception('POST', '/appointments', { sessionId: win.id, newPatient: { fullName: 'Late Caller', phone: '9000010012' } });
  assert.equal(full.status, 409); assert.equal(full.body.code, 'WINDOW_FULL'); assert.ok(full.body.alternatives.length > 0);

  // 4. family members share a phone and stay separate
  const search = await reception('GET', '/patients?q=9000000000');
  assert.ok(search.body.length >= 2);

  // 5. check-in: category suggested GEN for a new patient, ₹300 cash recorded, OP number allocated per category
  const sug = await reception('GET', `/patients/${book.body.patientId}/suggest-category`);
  assert.equal(sug.body.suggested.code, 'GEN');
  const checkin = await reception('POST', '/visits', { patientId: book.body.patientId, appointmentId: book.body.id, feeCategoryCode: 'GEN',
    details: { weight_kg: 62, locality: 'Danavaipeta', complaint: 'acne' }, payment: { method: 'cash', amountPaise: 30000 }, idempotencyKey: 'v1' });
  assert.equal(checkin.status, 200, JSON.stringify(checkin.body));
  assert.equal(checkin.body.opNumber, 'GEN-1'); assert.equal(checkin.body.charge.status, 'paid');

  // receptionist cannot complete an encounter
  const open = await doctor('POST', `/visits/${checkin.body.id}/encounter`);
  assert.equal(open.status, 200);
  const forbidden = await reception('PATCH', `/encounters/${open.body.id}`, { complete: true });
  assert.equal(forbidden.status, 403);

  // autosave: a draft reloaded from the database has blank fields as null, and sending them back must not be refused
  const draft = await doctor('PATCH', `/encounters/${open.body.id}`, { data: {}, prescription: [{ name: 'Adapalene 0.1% gel' }], recommendations: [{ kind: 'investigation', notes: 'CBC' }] });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  const loaded = await doctor('GET', `/encounters/${open.body.id}`);
  const resave = await doctor('PATCH', `/encounters/${open.body.id}`, { data: {}, prescription: loaded.body.prescription, recommendations: loaded.body.recommendations.map((r: any) => ({ kind: r.kind, procedureId: r.procedureId, dueOn: r.dueOn, sittings: r.sittings, notes: r.notes })) });
  assert.equal(resave.status, 200, JSON.stringify(resave.body));
  // several tests at once: each is its own item on the Tests list so every result can be recorded
  const multi = await doctor('PATCH', `/encounters/${open.body.id}`, { data: {}, recommendations: ['CBC', 'LFT', 'TSH'].map((notes) => ({ kind: 'investigation', notes })) });
  assert.equal(multi.status, 200, JSON.stringify(multi.body));
  assert.deepEqual((await reception('GET', '/worklist?kind=investigation')).body.map((r: any) => r.notes).sort(), ['CBC', 'LFT', 'TSH']);
  // one report for two of the tests: both close, the file shows under both, the doctor sees it until opened
  const tests = (await reception('GET', '/worklist?kind=investigation')).body;
  const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
  const up = await reception('POST', '/documents', { patientId: book.body.patientId, recommendationIds: [tests[0].id, tests[1].id], kind: 'report', title: 'CBC and LFT.pdf', mime: 'application/pdf', dataBase64: pdf, note: 'Hb 11.2' });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual((await reception('GET', '/worklist?kind=investigation')).body.map((r: any) => r.id), [tests[2].id], 'the two tests with a result are done');
  const res = (await doctor('GET', '/results')).body;
  assert.equal(res.length, 2); assert.ok(res.every((r: any) => r.documents.length === 1 && r.documents[0].reviewedAt === null && r.patient.id === book.body.patientId));
  assert.equal((await doctor('POST', '/documents/review', { ids: [up.body.id] })).status, 200);
  assert.ok((await doctor('GET', '/results')).body.every((r: any) => r.documents[0].reviewedAt), 'opened by the doctor');
  assert.equal((await reception('POST', '/documents', { patientId: book.body.patientId, recommendationIds: [tests[2].id, '00000000-0000-4000-8000-000000000000'], title: 'x.pdf', mime: 'application/pdf', dataBase64: pdf })).status, 400, 'a test of another patient is refused');
  await doctor('PATCH', `/encounters/${open.body.id}`, { data: {}, recommendations: ['CBC'].map((notes) => ({ kind: 'investigation', notes })) });

  // 6. doctor: required field enforced (the clinic ticks Diagnosis as required in Settings › Rx pad), then completes with Rx + follow-up + procedure recommendation
  const pad = (await doctor('GET', '/admin/pad')).body;
  assert.equal((await doctor('PUT' as any, '/admin/pad', { sections: pad.sections.map((s: any) => (s.key === 'diagnosis' ? { ...s, required: true } : s)) })).status, 200);
  const invalid = await doctor('PATCH', `/encounters/${open.body.id}`, { data: { complaint: { chief_complaint: 'acne' } }, complete: true });
  assert.equal(invalid.status, 422);
  const done = await doctor('PATCH', `/encounters/${open.body.id}`, {
    data: { complaint: { chief_complaint: 'acne', site: ['Face'] }, assessment: { diagnosis: 'Acne vulgaris grade 2', severity: 'Moderate' } },
    prescription: [{ name: 'Adapalene 0.1% gel', route: 'topical', frequency: 'at night', durationDays: 56 }, { name: 'Doxycycline 100 mg', dose: '1 cap', frequency: 'once daily', durationDays: 28 }],
    recommendations: [{ kind: 'followup', intervalDays: 14 }, { kind: 'procedure', sittings: 6, notes: 'peel after 4 weeks' }],
    complete: true,
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'completed'); assert.equal(done.body.prescription.length, 2);

  // 7. queue shows the visit as done; worklists received both recommendations without re-entry
  const queue = await reception('GET', '/queue');
  assert.equal(queue.body.find((q: any) => q.id === checkin.body.id).status, 'done');
  const fu = await reception('GET', '/worklist?kind=followup'); assert.equal(fu.body.length, 1);
  const pr = await reception('GET', '/worklist?kind=procedure'); assert.equal(pr.body.length, 1);
  // the coordinator's badge: both plans the doctor made today are new; acting on one lowers it
  assert.equal((await reception('GET', '/bookings/counts')).body.plans, 2);
  await reception('PATCH', `/worklist/${fu.body[0].id}`, { status: 'scheduled' });
  assert.equal((await reception('GET', '/bookings/counts')).body.plans, 1);
  const contact = await reception('PATCH', `/worklist/${pr.body[0].id}`, { status: 'contacted', contact: { outcome: 'will come', note: 'next Monday' } });
  assert.equal(contact.body.contactLog.length, 1);

  // 8. renewal rule: second visit within 15 days suggests REN (₹0); FREE wins because an open procedure course exists
  const sug2 = await reception('GET', `/patients/${book.body.patientId}/suggest-category`);
  assert.equal(sug2.body.facts.days_since_last_paid_consult, 0);
  assert.ok(['REN', 'FREE'].includes(sug2.body.suggested.code));

  // 9. print payload and timeline
  const print = await doctor('GET', `/encounters/${open.body.id}/print`);
  assert.equal(print.body.clinic.name, 'Sahitya Dermatology Hospital');
  const tl = await doctor('GET', `/patients/${book.body.patientId}/timeline`);
  assert.equal(tl.body.encounters.length, 1); assert.equal(tl.body.outstandingPaise, 0);

  // 10. daily report reconciles: ₹300 cash, 1 GEN visit, one expense
  await reception('POST', '/expenses', { description: 'Water cans', amountPaise: 12000 });
  const rep = await reception('GET', '/reports/daily');
  assert.equal(rep.body.totals.collectedPaise, 30000); assert.equal(rep.body.totals.expensesPaise, 12000); assert.equal(rep.body.totals.visits, 1);
  assert.equal(rep.body.byMethod[0].method, 'cash');
});

test('tenant isolation: a second tenant sees nothing of the first', async () => {
  const { seedDemo } = await import('../src/db/seed.js');
  await seedDemo('other');
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { tenant: 'other', email: 'reception@demo.clinic', password: 'demo1234' } });
  const cookie = r.cookies.find((c) => c.name === 'cc_session')!.value;
  const q = await app.inject({ method: 'GET', url: '/api/patients', cookies: { cc_session: cookie } });
  assert.equal(q.json().length, 0);
  const w = await app.inject({ method: 'GET', url: '/api/worklist?kind=procedure', cookies: { cc_session: cookie } });
  assert.equal(w.json().length, 0);
});

test('sample data loads once and populates today', async () => {
  const owner = await as('owner@demo.clinic');
  const r = await owner('POST', '/dev/sample-data');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.patients >= 25 && r.body.encounters >= 15);
  const again = await owner('POST', '/dev/sample-data');
  assert.equal(again.status, 409);
  const queue = await owner('GET', '/queue');
  assert.ok(queue.body.filter((q: any) => q.status === 'waiting').length >= 4);
  const wl = await owner('GET', '/worklist?kind=procedure');
  assert.ok(wl.body.length >= 3);
  const rep = await owner('GET', '/reports/daily');
  assert.ok(rep.body.totals.collectedPaise > 0 && rep.body.expenses.length >= 2);
});
