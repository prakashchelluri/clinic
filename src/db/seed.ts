import { and, eq, desc, sql } from 'drizzle-orm';
import { db } from './index.js';
import { tenant, branch, appUser, specialty, practitioner, formDefinition, feeCategory, medicine, procedureCatalog, session, room, service, rxTemplate, tmpl, TENANT_TABLES, type FormSchema } from './schema.js';
import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword } from '../lib/auth.js';
import { todayIn, addDays } from '../lib/core.js';
import { ensureDemoPack } from './demoPack.js';

/* ---------------- Dermatology specialty pack (data, editable per clinic in Settings → Forms) ---------------- */
export const DERM_ENCOUNTER_VERSION = 3;
export const DERM_ENCOUNTER: FormSchema = {
  sections: [
    { key: 'complaint', title: 'Complaint', fields: [
      { key: 'chief_complaint', label: 'Complaints', type: 'tags', required: true, placeholder: 'Type a complaint, press Enter for the next', options: ['Pimples', 'Itching', 'Rash', 'Hair fall', 'Dark patches', 'White patches', 'Dandruff', 'Warts', 'Dry skin', 'Nail changes', 'Burning sensation', 'Scars', 'Unwanted hair'] },
      { key: 'duration', label: 'Duration', type: 'text', placeholder: 'e.g. 3 months' },
      { key: 'site', label: 'Site', type: 'multiselect', options: ['Face', 'Scalp', 'Neck', 'Trunk', 'Back', 'Arms', 'Hands', 'Legs', 'Feet', 'Nails', 'Genitals', 'Generalised'] },
      { key: 'history', label: 'History / triggers', type: 'textarea' },
    ] },
    { key: 'exam', title: 'Examination', fields: [
      { key: 'morphology', label: 'Morphology', type: 'multiselect', options: ['Macule', 'Papule', 'Pustule', 'Nodule', 'Plaque', 'Vesicle', 'Comedone', 'Scale', 'Erosion', 'Ulcer', 'Scar', 'Hypopigmentation', 'Hyperpigmentation'] },
      { key: 'distribution', label: 'Distribution', type: 'select', options: ['Localised', 'Symmetrical', 'Unilateral', 'Dermatomal', 'Photo-exposed', 'Flexural', 'Extensor'] },
      { key: 'findings', label: 'Findings', type: 'textarea' },
    ] },
    { key: 'assessment', title: 'Assessment', fields: [
      { key: 'diagnosis', label: 'Diagnoses (each with severity)', type: 'diagnoses', required: true, placeholder: 'Type a diagnosis, press Enter for the next', options: ['Acne vulgaris', 'Melasma', 'Tinea corporis', 'Tinea cruris', 'Psoriasis vulgaris', 'Alopecia areata', 'Androgenetic alopecia', 'Verruca vulgaris', 'Atopic dermatitis', 'Seborrheic dermatitis', 'Contact dermatitis', 'Acute urticaria', 'Chronic urticaria', 'Vitiligo', 'Post-inflammatory hyperpigmentation', 'Scabies', 'Pityriasis versicolor', 'Lichen planus', 'Rosacea', 'Molluscum contagiosum', 'Impetigo', 'Herpes zoster'] },
    ] },
    { key: 'plan', title: 'Plan', fields: [
      { key: 'advice', label: 'Advice', type: 'textarea', placeholder: 'sun protection, moisturiser…' },
    ] },
  ],
};
export const DERM_INTAKE: FormSchema = {
  sections: [{ key: 'intake', title: 'Intake', fields: [
    { key: 'weight_kg', label: 'Weight (kg)', type: 'number', unit: 'kg' },
    { key: 'complaint', label: 'Main complaint', type: 'text', required: true },
    { key: 'since', label: 'Since when', type: 'text' },
    { key: 'prior_treatment', label: 'Treatments tried', type: 'textarea' },
    { key: 'allergies', label: 'Known allergies', type: 'text' },
  ] }],
};
const DERM_MEDICINES = [
  { name: 'Adapalene 0.1% gel', generic: 'adapalene', allergyClass: 'retinoid', mrpPaise: 21000, gstBp: 1200, form: 'gel', scheduleClass: 'H', defaults: { route: 'topical', frequency: 'at night', durationDays: 56, instructions: 'thin layer on affected area' } },
  { name: 'Clindamycin 1% gel', generic: 'clindamycin', mrpPaise: 14500, gstBp: 1200, form: 'gel', scheduleClass: 'H', defaults: { route: 'topical', frequency: 'morning', durationDays: 28 } },
  { name: 'Doxycycline 100 mg', generic: 'doxycycline', allergyClass: 'tetracycline', mrpPaise: 9500, gstBp: 1200, form: 'cap', scheduleClass: 'H', defaults: { dose: '1 cap', route: 'oral', frequency: 'once daily after food', durationDays: 28 } },
  { name: 'Isotretinoin 20 mg', generic: 'isotretinoin', allergyClass: 'retinoid', mrpPaise: 32000, gstBp: 1200, form: 'cap', scheduleClass: 'H', defaults: { dose: '1 cap', route: 'oral', frequency: 'once daily with food', durationDays: 30, instructions: 'avoid pregnancy; lipid/LFT monitoring' } },
  { name: 'Cetirizine 10 mg', generic: 'cetirizine', mrpPaise: 3000, gstBp: 1200, form: 'tab', scheduleClass: 'OTC', defaults: { dose: '1 tab', route: 'oral', frequency: 'at night', durationDays: 7 } },
  { name: 'Mometasone 0.1% cream', generic: 'mometasone', mrpPaise: 11000, gstBp: 1200, form: 'cream', scheduleClass: 'H', defaults: { route: 'topical', frequency: 'once daily', durationDays: 14 } },
  { name: 'Ketoconazole 2% cream', generic: 'ketoconazole', mrpPaise: 12500, gstBp: 1200, form: 'cream', scheduleClass: 'H', defaults: { route: 'topical', frequency: 'twice daily', durationDays: 21 } },
  { name: 'Terbinafine 250 mg', generic: 'terbinafine', mrpPaise: 16500, gstBp: 1200, form: 'tab', scheduleClass: 'H', defaults: { dose: '1 tab', route: 'oral', frequency: 'once daily', durationDays: 14 } },
  { name: 'Sunscreen SPF 50', noAllergyGroup: true, mrpPaise: 45000, gstBp: 1800, form: 'lotion', scheduleClass: 'OTC', defaults: { route: 'topical', frequency: 'morning, reapply 3-hourly', durationDays: 90 } },
  { name: 'Moisturiser (ceramide)', noAllergyGroup: true, mrpPaise: 38000, gstBp: 1800, form: 'cream', scheduleClass: 'OTC', defaults: { route: 'topical', frequency: 'twice daily', durationDays: 90 } },
];
const DERM_PROCEDURES = [
  { name: 'Chemical peel', typicalMinutes: 30, pricePaise: 250000, typicalSittings: 6, requiredCapability: 'procedure' },
  { name: 'Hydrafacial', typicalMinutes: 45, pricePaise: 350000, typicalSittings: 1, requiredCapability: 'procedure' },
  { name: 'Laser hair reduction', typicalMinutes: 60, pricePaise: 400000, typicalSittings: 8, taxRateBp: 1800, requiredCapability: 'laser' },
  { name: 'Fractional CO2 laser (acne scars)', typicalMinutes: 90, requiresMainDoctor: true, requiresReview: true, pricePaise: 800000, typicalSittings: 4, taxRateBp: 1800, requiredCapability: 'laser', bufferMinutes: 15 },
  { name: 'Intralesional steroid injection', typicalMinutes: 15, requiresMainDoctor: true, pricePaise: 100000, requiredCapability: 'procedure' },
  { name: 'Cryotherapy (warts)', typicalMinutes: 15, pricePaise: 150000, typicalSittings: 3, requiredCapability: 'cryo' },
  { name: 'PRP (hair)', typicalMinutes: 60, pricePaise: 600000, typicalSittings: 6, requiredCapability: 'procedure' },
  { name: 'Excision biopsy', typicalMinutes: 45, requiresMainDoctor: true, requiresReview: true, pricePaise: 300000, requiredCapability: 'minor_ot', bufferMinutes: 15 },
];
const DERM_ROOMS = [
  { name: 'Procedure Room 1', capabilities: ['procedure', 'cryo'] },
  { name: 'Procedure Room 2 (Laser)', capabilities: ['procedure', 'laser'] },
  { name: 'Minor OT', capabilities: ['procedure', 'minor_ot', 'cryo'] },
];

const DEFAULT_SERVICES = [
  { name: 'New consultation', description: 'First visit, or a new problem', minutes: 60, color: '#D4421A', onlineBookable: true, fee: 'GEN' },
  { name: 'Review', description: 'Follow-up with the same doctor', minutes: 60, color: '#3A5A78', onlineBookable: true, fee: 'REN' },
  { name: 'Procedure follow-up', description: 'Check after a procedure sitting', minutes: 30, color: '#2F5D4B', onlineBookable: false, fee: 'FREE' },
];

/** Starter consultation templates shared by the clinic's doctors; each doctor's own "Save as template" adds to them. Lines whose medicine is missing are left out. */
async function insertStarterTemplates(db: any, tid: string) {
  const meds = await db.select().from(medicine).where(eq(medicine.tenantId, tid));
  const rx = (name: string, frequency: string, durationDays: number, instructions?: string) => { const m = meds.find((x: any) => x.name === name); return m && { name, medicineId: m.id, dose: m.defaults?.dose, route: m.defaults?.route, frequency, durationDays, instructions }; };
  await db.insert(rxTemplate).values([
    { tenantId: tid, name: 'Tinea corporis', data: { complaint: { chief_complaint: ['Itching', 'Rash'] }, exam: { morphology: ['Plaque', 'Scale'] }, assessment: { diagnosis: [{ name: 'Tinea corporis', severity: 'Moderate' }] }, plan: { advice: "Keep the area dry\nDon't share towels\nWash clothes in hot water\nNo steroid creams" } },
      prescription: [rx('Terbinafine 250 mg', '1-0-0', 14, 'after food'), rx('Ketoconazole 2% cream', '1-0-1', 28, '2 cm beyond the edge'), rx('Cetirizine 10 mg', '0-0-1', 10, 'for itching')].filter(Boolean), recommendations: [{ kind: 'followup', intervalDays: 14 }] },
    { tenantId: tid, name: 'Acne · moderate', data: { complaint: { chief_complaint: ['Pimples'], site: ['Face'] }, exam: { morphology: ['Papule', 'Pustule', 'Comedone'] }, assessment: { diagnosis: [{ name: 'Acne vulgaris', severity: 'Moderate' }] }, plan: { advice: 'Mild soap only\nAvoid scrubbing\nSunscreen every 3 hours' } },
      prescription: [rx('Adapalene 0.1% gel', 'at night', 30), rx('Clindamycin 1% gel', 'morning', 30), rx('Doxycycline 100 mg', '1-0-0', 30, 'after food'), rx('Sunscreen SPF 50', 'morning', 30)].filter(Boolean), recommendations: [{ kind: 'followup', intervalDays: 30 }] },
    { tenantId: tid, name: 'Melasma', data: { complaint: { chief_complaint: ['Dark patches'], site: ['Face'] }, exam: { morphology: ['Hyperpigmentation'], distribution: 'Photo-exposed' }, assessment: { diagnosis: [{ name: 'Melasma' }] }, plan: { advice: 'Sunscreen every 3 hours\nAvoid scrubbing' } },
      prescription: [rx('Sunscreen SPF 50', 'morning', 60, 'every 3 hours outdoors'), rx('Moisturiser (ceramide)', 'twice daily', 60)].filter(Boolean), recommendations: [{ kind: 'followup', intervalDays: 30 }] },
    { tenantId: tid, name: 'Urticaria', data: { complaint: { chief_complaint: ['Itching'] }, assessment: { diagnosis: [{ name: 'Urticaria' }] }, plan: { advice: 'Loose cotton clothes' } },
      prescription: [rx('Cetirizine 10 mg', '0-0-1', 14)].filter(Boolean), recommendations: [{ kind: 'followup', intervalDays: 14 }] },
  ]);
}

/** Starter sets: each complaint's checklist for the junior doctor, plus small medicine, finding, advice, test and procedure sets that the complaint or diagnosis suggests. The doctor edits them in Settings → Templates. */
const CHECKLISTS: Record<string, { links: string[]; qs: ([string] | [string, string])[] }> = {
  Rashes: { links: ['Rash', 'Rashes'], qs: [['Itching worse at night?'], ['Anyone at home itching too?', 'Who, and since when'], ['Applied any cream already?', 'Which cream, how long'], ['New soap, detergent or cosmetic?'], ['Fever in the last month?'], ['Pets or animal contact?'], ['Any new medicine in the last 2 months?', 'Which'], ['Hostel, gym or shared bedding?']] },
  Itching: { links: ['Itching', 'Itchy'], qs: [['Worse at night?'], ['Rash visible?'], ['Anyone at home itching too?', 'Who'], ['Very dry skin?'], ['Any new medicine in the last 2 months?', 'Which']] },
  'Hair fall': { links: ['Hair fall'], qs: [['Fever or illness in the last 3 months?'], ['Stomach problem or thyroid?'], ['Any new medicine?', 'Which'], ['Crash diet or weight loss?'], ['Hair fall in the family?'], ['Delivery or surgery in the last year?'], ['Stress or poor sleep?']] },
  Acne: { links: ['Acne', 'Pimples'], qs: [['Worse before periods?'], ['Using any steroid or face cream?', 'Which'], ['Gym supplements or protein?'], ['Pregnancy planned?'], ['Oily or sweet diet?'], ['Scarring?']] },
  Pigmentation: { links: ['Pigmentation', 'Dark patches'], qs: [['Long hours in the sun?'], ['Any cream applied?', 'Which'], ['Pregnancy, pills or hormones?'], ['Thyroid problem?'], ['Same in the family?']] },
  Urticaria: { links: ['Urticaria', 'Hives'], qs: [['Stomach ache?'], ['Swelling of lips or face?'], ['Breathing trouble?'], ['New food or medicine?', 'Which'], ['Fever?'], ['How long does each patch last?', 'Hours']] },
  Warts: { links: ['Warts'], qs: [['How many, and since when?', 'Number and duration'], ['Anyone at home with warts?'], ['Treated before?', 'How']] },
  'Nail problem': { links: ['Nail problem', 'Nail changes'], qs: [['Pain or pus?'], ['Diabetes?'], ['Swimming or wet work?']] },
  Dandruff: { links: ['Dandruff'], qs: [['Itching of the scalp?'], ['Hair fall with it?'], ['Using any medicated shampoo?', 'Which']] },
  'Dry skin': { links: ['Dry skin'], qs: [['Hot baths or harsh soap?'], ['Thyroid problem?'], ['Winter only, or all year?']] },
};
async function insertStarterSets(db: any, tid: string) {
  const meds = await db.select().from(medicine).where(eq(medicine.tenantId, tid));
  const procs = await db.select().from(procedureCatalog).where(eq(procedureCatalog.tenantId, tid));
  const m = (name: string, frequency: string, durationDays: number, instructions?: string) => { const x = meds.find((y: any) => y.name === name); return x && { name, medicineId: x.id, dose: x.defaults?.dose ?? null, route: x.defaults?.route ?? null, frequency, durationDays, instructions: instructions ?? null }; };
  const rows: any[] = [];
  Object.entries(CHECKLISTS).forEach(([name, c]) => rows.push({ kind: 'complaint', name, linked: { complaints: c.links }, payload: { questions: c.qs.map(([q, detail]) => ({ q, ...(detail ? { detail } : {}) })) } }));
  const add = (kind: string, name: string, payload: any, linked: any, mode = 'chip') => rows.push({ kind, name, payload, linked, mode });
  const med = (name: string, items: any[], linked: any) => { const ok = items.filter(Boolean); if (ok.length) add('medicine', name, { items: ok }, linked); };
  med('Rashes · itch relief', [m('Cetirizine 10 mg', '0-0-1', 7, 'for itching'), m('Moisturiser (ceramide)', 'twice daily', 30)], { complaints: ['Rash', 'Rashes', 'Itching'], diagnoses: ['Atopic dermatitis', 'Contact dermatitis'] });
  med('Fungal infection', [m('Terbinafine 250 mg', '1-0-0', 14, 'after food'), m('Ketoconazole 2% cream', '1-0-1', 28, '2 cm beyond the edge'), m('Cetirizine 10 mg', '0-0-1', 10, 'for itching')], { diagnoses: ['Tinea corporis', 'Tinea cruris', 'Pityriasis versicolor'] });
  med('Acne · moderate', [m('Adapalene 0.1% gel', 'at night', 30), m('Clindamycin 1% gel', 'morning', 30), m('Doxycycline 100 mg', '1-0-0', 30, 'after food'), m('Sunscreen SPF 50', 'morning', 30)], { complaints: ['Acne', 'Pimples'], diagnoses: ['Acne vulgaris'] });
  med('Pigmentation care', [m('Sunscreen SPF 50', 'morning', 60, 'every 3 hours outdoors'), m('Moisturiser (ceramide)', 'twice daily', 60)], { complaints: ['Pigmentation', 'Dark patches'], diagnoses: ['Melasma', 'Post-inflammatory hyperpigmentation'] });
  med('Dry skin care', [m('Moisturiser (ceramide)', 'twice daily', 60)], { complaints: ['Dry skin'] });
  add('advice', 'Itch advice', { lines: ['Loose cotton clothes', 'Moisturise twice daily', 'Avoid scrubbing'] }, { complaints: ['Rash', 'Rashes', 'Itching'] }, 'auto');
  add('advice', 'Fungal infection advice', { lines: ['Keep the area dry', "Don't share towels", 'Wash clothes in hot water', 'No steroid creams'] }, { diagnoses: ['Tinea corporis', 'Tinea cruris', 'Pityriasis versicolor'] });
  add('advice', 'Scabies family care', { lines: ['Treat everyone at home on the same night', 'Hot-wash clothes and bedding', 'Cut nails short'] }, { diagnoses: ['Scabies'] });
  add('advice', 'Acne advice', { lines: ['Mild soap only', 'Avoid scrubbing', 'Sunscreen every 3 hours'] }, { complaints: ['Acne', 'Pimples'], diagnoses: ['Acne vulgaris'] });
  add('finding', 'Rash findings', { chips: ['Plaque', 'Scale', 'Papule', 'Vesicle', 'Erosion'] }, { complaints: ['Rash', 'Rashes', 'Itching'] });
  add('finding', 'Acne findings', { chips: ['Comedone', 'Papule', 'Pustule', 'Nodule', 'Scar'] }, { complaints: ['Acne', 'Pimples'], diagnoses: ['Acne vulgaris'] });
  add('finding', 'Pigment findings', { chips: ['Hyperpigmentation', 'Macule'] }, { complaints: ['Pigmentation', 'Dark patches'], diagnoses: ['Melasma'] });
  add('tests', 'Acne work-up', { tests: [{ name: 'CBC' }, { name: 'LFT' }, { name: 'Lipid profile' }] }, { diagnoses: ['Acne vulgaris'] });
  add('tests', 'Hair fall panel', { tests: [{ name: 'CBC' }, { name: 'TSH' }, { name: 'Vitamin D' }, { name: 'Serum ferritin' }] }, { complaints: ['Hair fall'] });
  add('tests', 'Fungal scraping', { tests: [{ name: 'KOH mount' }] }, { diagnoses: ['Tinea corporis', 'Tinea cruris', 'Pityriasis versicolor'] });
  add('tests', 'Skin biopsy', { tests: [{ name: 'Skin biopsy', days: 7 }] }, {});
  await db.insert(tmpl).values(rows.map((r, i) => ({ ...r, sortOrder: i, tenantId: tid })));
  // whole-note protocols are suggested by diagnosis too
  const link = (name: string, linked: any) => db.update(rxTemplate).set({ linked }).where(and(eq(rxTemplate.tenantId, tid), eq(rxTemplate.name, name)));
  await link('Tinea corporis', { diagnoses: ['Tinea corporis', 'Tinea cruris'], complaints: ['Rash', 'Rashes', 'Itching'] });
  await link('Acne · moderate', { diagnoses: ['Acne vulgaris'], complaints: ['Acne', 'Pimples'] });
  await link('Melasma', { diagnoses: ['Melasma'], complaints: ['Pigmentation', 'Dark patches'] });
  await link('Urticaria', { diagnoses: ['Acute urticaria', 'Chronic urticaria'], complaints: ['Urticaria'] });
}

async function insertDefaultServices(db: any, tid: string) {
  const fees = await db.select().from(feeCategory).where(eq(feeCategory.tenantId, tid));
  const fee = (code: string) => fees.find((f: any) => f.code === code);
  await db.insert(service).values(DEFAULT_SERVICES.map(({ fee: code, ...s }, i) => ({ ...s, tenantId: tid, sortOrder: i, feeCategoryId: fee(code)?.id ?? null, pricePaise: fee(code)?.amountPaise ?? null })));
}

export type NewClinic = { name: string; slug: string; timezone?: string; address?: string; phone?: string; owner: { name: string; email: string; password: string; regNo?: string; qualification?: string; isDoctor?: boolean; mustChangePassword?: boolean }; pack?: 'dermatology' };

/** Onboard a clinic: tenant, branch, owner (also a doctor unless told otherwise), specialty pack, default fees, rooms. */
export async function createClinic(input: NewClinic) {
  const slug = input.slug.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (await db.select().from(tenant).where(eq(tenant.slug, slug)).then((r) => r.length)) throw new Error('SLUG_TAKEN');
  const newId = randomUUID();
  return (db as any).transaction(async (db: any) => {
  await db.execute(sql`select set_config('app.tenant_id', ${newId}, true)`);
  const [t] = await db.insert(tenant).values({ id: newId, slug, name: input.name, timezone: input.timezone ?? 'Asia/Kolkata', kind: 'clinic', settings: {
    scheduling: { windowMinutes: 60, arriveEarlyMinutes: 35, defaultCapacity: 7 }, numbering: { opNumberScope: 'day+category' },
    print: { address: input.address ?? '', phone: input.phone ?? '', footer: 'Get well soon' }, languages: ['en'] } }).returning();
  const tid = t.id;
  const [b] = await db.insert(branch).values({ tenantId: tid, name: 'Main', address: input.address ?? null }).returning();
  const [derm] = await db.insert(specialty).values({ tenantId: tid, key: 'dermatology', name: 'Dermatology', sourcePack: `dermatology@${DERM_ENCOUNTER_VERSION}` }).returning();
  // Default routine Mon–Sat 10–13 and 16–20; the owner changes it once in their profile.
  const routine = { days: Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [String(d), [['10:00', '13:00'], ['16:00', '20:00']] as [string, string][]])), capacity: 7, windowMinutes: 60 };
  let ownerPrac: any = null;
  if (input.owner.isDoctor !== false) [ownerPrac] = await db.insert(practitioner).values({ tenantId: tid, name: input.owner.name, regNo: input.owner.regNo ?? null, qualification: input.owner.qualification ?? null, specialtyId: derm.id, routine }).returning();
  const roles = input.owner.isDoctor !== false ? ['owner', 'doctor'] : ['owner'];
  await db.insert(appUser).values({ tenantId: tid, email: input.owner.email.toLowerCase(), name: input.owner.name, passwordHash: hashPassword(input.owner.password), mustChangePassword: !!input.owner.mustChangePassword, role: 'owner', roles, practitionerId: ownerPrac?.id ?? null });
  await db.insert(formDefinition).values([
    { tenantId: tid, key: 'encounter', specialtyId: derm.id, version: DERM_ENCOUNTER_VERSION, schema: DERM_ENCOUNTER },
    { tenantId: tid, key: 'intake', specialtyId: derm.id, version: 1, schema: DERM_INTAKE },
  ]);
  await db.insert(feeCategory).values([
    { tenantId: tid, code: 'GEN', name: 'General / New', amountPaise: 30000 },
    { tenantId: tid, code: 'REN', name: 'Renewal (within 15 days)', amountPaise: 0, eligibility: { '<=': [{ var: 'days_since_last_paid_consult' }, 14] }, eligibilityNote: 'Payment day counts as day 1; day 15 is the last free day' },
    { tenantId: tid, code: 'FREE', name: 'Free (procedure follow-up)', amountPaise: 0, affectsCapacity: false, eligibility: { '==': [{ var: 'has_open_procedure_course' }, true] } },
    { tenantId: tid, code: 'NGT', name: 'Emergency / Nightly', amountPaise: 50000, priority: 10 },
    { tenantId: tid, code: 'SPL', name: 'RMP/PMP Special Card', amountPaise: 20000, eligibility: { '==': [{ var: 'patient.referralCard' }, true] } },
    { tenantId: tid, code: 'ONL', name: 'Online consultation', amountPaise: 50000, affectsCapacity: false },
  ]);
  await db.insert(medicine).values(DERM_MEDICINES.map((m) => ({ ...m, packSize: ['tab', 'cap'].includes(m.form) ? 10 : 1, reorderLevel: 5, tenantId: tid })));
  await insertStarterTemplates(db, tid);
  await db.insert(procedureCatalog).values(DERM_PROCEDURES.map((p) => ({ ...p, tenantId: tid, specialtyId: derm.id })));
  await insertStarterSets(db, tid);
  await db.insert(room).values(DERM_ROOMS.map((r) => ({ ...r, tenantId: tid, branchId: b.id })));
  await insertDefaultServices(db, tid);
  return { tenantId: tid, branchId: b.id, practitionerId: ownerPrac?.id ?? null, specialtyId: derm.id, slug };
  });
}

/** Forms are versioned: encounters pin the version they were written with. New versions are added, never edited in place. */
export async function ensureFormsCurrent() {
  for (const t of await db.select().from(tenant).where(eq(tenant.kind, 'clinic'))) {
    await (db as any).transaction(async (db: any) => {
      await db.execute(sql`select set_config('app.tenant_id', ${t.id}, true)`);
    // Data upgrades for clinics created by earlier builds
    await db.execute(sql`update app_user set roles = array_append(roles, 'doctor') where 'owner' = any(roles) and practitioner_id is not null and not ('doctor' = any(roles))`);
    await db.execute(sql`update practitioner set routine = '{"days":{"1":[["10:00","13:00"],["16:00","20:00"]],"2":[["10:00","13:00"],["16:00","20:00"]],"3":[["10:00","13:00"],["16:00","20:00"]],"4":[["10:00","13:00"],["16:00","20:00"]],"5":[["10:00","13:00"],["16:00","20:00"]],"6":[["10:00","13:00"],["16:00","20:00"]]},"capacity":7,"windowMinutes":60}'::jsonb where routine is null and active`);
    for (const p of DERM_PROCEDURES) await db.execute(sql`update procedure_catalog set required_capability = ${p.requiredCapability}, buffer_minutes = ${(p as any).bufferMinutes ?? 0} where name = ${p.name} and required_capability is null`);
    // Visit types arrived with online booking: give every clinic a sensible starting set once.
    if (!(await db.select({ id: service.id }).from(service).where(eq(service.tenantId, t.id)).limit(1)).length) await insertDefaultServices(db, t.id);
    if (!(await db.select({ id: rxTemplate.id }).from(rxTemplate).where(eq(rxTemplate.tenantId, t.id)).limit(1)).length) await insertStarterTemplates(db, t.id);
    // Section templates arrived with Wave 1: give every clinic its starter sets once.
    if (!(await db.select({ id: tmpl.id }).from(tmpl).where(eq(tmpl.tenantId, t.id)).limit(1)).length) await insertStarterSets(db, t.id);
    // Starter templates, procedure forms, more medicines and opening stock: only what is missing, and only in the demo clinic.
    // A real clinic's stock is what it received; a medicine or template it deleted stays deleted.
    const demo = (t.settings as any)?.demo === true || (await db.select({ id: appUser.id }).from(appUser).where(and(eq(appUser.tenantId, t.id), eq(appUser.email, 'owner@demo.clinic'))).limit(1)).length > 0;
    if (demo) await ensureDemoPack(db, t.id, todayIn(t.timezone ?? 'Asia/Kolkata'));

    const cur = await db.select().from(formDefinition).where(and(eq(formDefinition.tenantId, t.id), eq(formDefinition.key, 'encounter'))).orderBy(desc(formDefinition.version)).then((r: any) => r[0]);
    // Only auto-upgrade clinics still on the stock pack (no owner-edited versions beyond it).
    if (cur && cur.version >= DERM_ENCOUNTER_VERSION) return;
    if (cur) await db.update(formDefinition).set({ active: false }).where(and(eq(formDefinition.tenantId, t.id), eq(formDefinition.key, 'encounter')));
    await db.insert(formDefinition).values({ tenantId: t.id, key: 'encounter', specialtyId: cur?.specialtyId ?? null, version: DERM_ENCOUNTER_VERSION, schema: DERM_ENCOUNTER });
    const rooms = await db.select().from(room).where(eq(room.tenantId, t.id));
    if (!rooms.length) { const b = (await db.select().from(branch).where(eq(branch.tenantId, t.id)))[0]; if (b) await db.insert(room).values(DERM_ROOMS.map((r) => ({ ...r, tenantId: t.id, branchId: b.id }))); }


    });
  }
}

const production = () => process.env.NODE_ENV === 'production';

/** The platform tenant hosts CUBOTT staff who onboard clinics. Created once.
 *  Its admin's password is SUPERADMIN_PASSWORD, set again on every start. In production without it the account is switched off,
 *  so the development password (demo1234) can never sign in to a public server. */
export async function ensurePlatform() {
  const pw = process.env.SUPERADMIN_PASSWORD || (production() ? null : 'demo1234');
  const pid = (await db.select().from(tenant).where(eq(tenant.kind, 'platform')).then((r) => r[0]))?.id ?? randomUUID();
  await (db as any).transaction(async (db: any) => {
    await db.execute(sql`select set_config('app.tenant_id', ${pid}, true)`);
    if (!(await db.select().from(tenant).where(eq(tenant.id, pid))).length) await db.insert(tenant).values({ id: pid, slug: 'cubott', name: 'CUBOTT Platform', kind: 'platform', settings: {} });
    const u = (await db.select().from(appUser).where(and(eq(appUser.tenantId, pid), eq(appUser.email, 'superadmin@cubott.in'))))[0];
    if (!u) { await db.insert(appUser).values({ tenantId: pid, email: 'superadmin@cubott.in', name: 'CUBOTT Admin', passwordHash: hashPassword(pw ?? randomUUID()), role: 'superadmin', roles: ['superadmin'], active: !!pw }); return; }
    if (!pw) { if (u.active) { await db.update(appUser).set({ active: false }).where(eq(appUser.id, u.id)); console.warn('superadmin@cubott.in switched off: set SUPERADMIN_PASSWORD to use it'); } return; }
    if (!u.active || !verifyPassword(pw, u.passwordHash)) await db.update(appUser).set({ passwordHash: hashPassword(pw), active: true }).where(eq(appUser.id, u.id));
  });
}

/** The demo clinic (six known demo1234 accounts) is made only for development and tests, or when SEED_DEMO=1 (the public demo). */
export async function seedIfEmpty() {
  if (production() && process.env.SEED_DEMO !== '1') return;
  if (await db.select().from(tenant).where(eq(tenant.kind, 'clinic')).limit(1).then((r) => r.length)) return;
  await seedDemo();
}

/** Demo clinic from discovery: Sahitya Dermatology Hospital with its staff and a typical OP day. */
export async function seedDemo(slug = 'sahitya') {
  const c = await createClinic({ name: 'Sahitya Dermatology Hospital', slug, address: 'Rajahmundry, Andhra Pradesh', owner: { name: 'Dr. Main Doctor', email: 'owner@demo.clinic', password: 'demo1234', regNo: 'APMC/00000', qualification: 'MD (DVL)' } });
  const tid = c.tenantId;
  return (db as any).transaction(async (db: any) => {
  await db.execute(sql`select set_config('app.tenant_id', ${tid}, true)`);
  await db.update(tenant).set({ settings: { demo: true, scheduling: { windowMinutes: 60, arriveEarlyMinutes: 35, defaultCapacity: 7 }, numbering: { opNumberScope: 'day+category' }, print: { address: 'Rajahmundry, Andhra Pradesh', phone: '', footer: 'Get well soon · ఆరోగ్యంగా ఉండండి' }, languages: ['te', 'en'] } }).where(eq(tenant.id, tid));
  const [drB] = await db.insert(practitioner).values({ tenantId: tid, name: 'Dr. Second Doctor', regNo: 'APMC/00001', qualification: 'MBBS, DDVL', specialtyId: c.specialtyId,
    routine: { days: Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [String(d), [['10:00', '14:00']] as [string, string][]])), capacity: 6, windowMinutes: 60 } }).returning();
  const pw = hashPassword('demo1234');
  await db.insert(appUser).values([
    { tenantId: tid, email: 'doctor2@demo.clinic', name: 'Dr. Second Doctor', passwordHash: pw, role: 'doctor', roles: ['doctor'], practitionerId: drB.id },
    { tenantId: tid, email: 'reception@demo.clinic', name: 'Lakshmi (OP Reception)', passwordHash: pw, role: 'receptionist', roles: ['receptionist'] },
    { tenantId: tid, email: 'procedures@demo.clinic', name: 'Sunita (Procedures)', passwordHash: pw, role: 'coordinator', roles: ['coordinator'] },
    { tenantId: tid, email: 'assistant@demo.clinic', name: 'Ravi (Assistant)', passwordHash: pw, role: 'assistant', roles: ['assistant'] },
    { tenantId: tid, email: 'pharmacy@demo.clinic', name: 'Pharmacy', passwordHash: pw, role: 'pharmacist', roles: ['pharmacist'] },
  ]);
  const today = todayIn('Asia/Kolkata');
  const windows = [['10:00', '11:00', 7], ['11:00', '12:00', 7], ['12:00', '13:00', 6], ['14:00', '15:00', 7], ['15:00', '16:00', 7], ['16:00', '17:00', 5], ['19:00', '20:00', 6]] as const;
  for (const day of [today, addDays(today, 1)]) {
    await db.insert(session).values(windows.map(([s, e, cap]) => ({ tenantId: tid, branchId: c.branchId, practitionerId: c.practitionerId!, day, startTime: s, endTime: e, capacity: cap })));
  }
  return { tenantId: tid, branchId: c.branchId };
  });
}

if (process.argv[1]?.endsWith('seed.ts')) {
  const { migrate, applyRls } = await import('./index.js');
  await migrate(); await applyRls(); await ensurePlatform(); await seedIfEmpty(); await ensureFormsCurrent();
  console.log('seeded'); process.exit(0);
}

/** A seed that died half way (before it ran in one scoped transaction) can leave a tenant with no users, which blocks re-seeding. Remove only those. */
export async function healEmptyTenants() {
  for (const t of await db.select().from(tenant)) {
    try {
      await (db as any).transaction(async (db: any) => {
        await db.execute(sql`select set_config('app.tenant_id', ${t.id}, true)`);
        const [{ n }] = (await db.execute(sql`select count(*)::int as n from app_user where tenant_id = ${t.id}`)).rows ?? (await db.execute(sql`select count(*)::int as n from app_user where tenant_id = ${t.id}`));
        if (Number(n) === 0) {
          await db.execute(sql`select set_config('app.audit_purge', 'on', true)`); // removing a whole tenant may clear its audit log
          for (const tbl of [...TENANT_TABLES].reverse()) await db.execute(sql.raw(`delete from "${tbl}" where tenant_id = '${t.id}'`));
          await db.execute(sql`delete from tenant where id = ${t.id}`); console.log('removed empty tenant', t.slug);
        }
      });
    } catch (e) { console.warn('could not heal tenant', t.slug, (e as Error).message); }
  }
}
