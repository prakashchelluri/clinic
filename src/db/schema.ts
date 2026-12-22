import {
  pgTable, uuid, text, integer, boolean, timestamp, date, jsonb, numeric, bigint, real, index, uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const id = () => uuid('id').primaryKey().defaultRandom();

export const tenant = pgTable('tenant', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  kind: text('kind').notNull().default('clinic'), // clinic | platform
  settings: jsonb('settings').$type<Record<string, any>>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// every tenant-scoped table starts with these
const tenantCols = {
  id: id(),
  tenantId: uuid('tenant_id').notNull().references(() => tenant.id),
  createdAt: ts('created_at').notNull().defaultNow(),
};

export const branch = pgTable('branch', { ...tenantCols, name: text('name').notNull(), address: text('address') });

export const appUser = pgTable('app_user', {
  ...tenantCols,
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull(), // primary role, kept for display
  roles: text('roles').array().notNull().default([]), // all roles; permissions are the union
  practitionerId: uuid('practitioner_id'),
  active: boolean('active').notNull().default(true),
  mustChangePassword: boolean('must_change_password').notNull().default(false), // a first or reset password: the person picks their own at next sign-in
}, (t) => [uniqueIndex('user_email').on(t.tenantId, t.email)]);

export const specialty = pgTable('specialty', { ...tenantCols, key: text('key').notNull(), name: text('name').notNull(), sourcePack: text('source_pack') });

export const practitioner = pgTable('practitioner', {
  ...tenantCols,
  name: text('name').notNull(),
  regNo: text('reg_no'),
  qualification: text('qualification'),
  specialtyId: uuid('specialty_id').references(() => specialty.id),
  // Weekly routine, set once: { days: { "1": [["10:00","12:00"],["15:00","19:00"]], ... }, capacity: 7, windowMinutes: 60 }. OP windows are generated from it on demand.
  routine: jsonb('routine').$type<Routine | null>(),
  kind: text('kind').notNull().default('doctor'), // doctor | technician (does procedures: no OP windows, no sign-in needed)
  skills: jsonb('skills').$type<string[]>().notNull().default([]), // technician: the procedure ids they can do
  active: boolean('active').notNull().default(true),
});
export type Routine = { days: Record<string, [string, string][]>; capacity: number; windowMinutes: number };

export const formDefinition = pgTable('form_definition', {
  ...tenantCols,
  key: text('key').notNull(),          // 'encounter' | 'intake'
  specialtyId: uuid('specialty_id').references(() => specialty.id),
  version: integer('version').notNull().default(1),
  schema: jsonb('schema').$type<FormSchema>().notNull(),
  active: boolean('active').notNull().default(true),
});

export const feeCategory = pgTable('fee_category', {
  ...tenantCols,
  code: text('code').notNull(),
  name: text('name').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  taxRateBp: integer('tax_rate_bp').notNull().default(0),
  priority: integer('priority').notNull().default(0),
  affectsCapacity: boolean('affects_capacity').notNull().default(true),
  eligibility: jsonb('eligibility').$type<Record<string, any> | null>(), // JSONLogic
  eligibilityNote: text('eligibility_note'),
  active: boolean('active').notNull().default(true),
}, (t) => [uniqueIndex('fee_code').on(t.tenantId, t.code)]);

export const medicine = pgTable('medicine', {
  ...tenantCols,
  name: text('name').notNull(),
  form: text('form'),            // tab | cap | cream | gel | lotion | syrup | inj
  strength: text('strength'),
  scheduleClass: text('schedule_class'), // H | H1 | X | OTC
  mrpPaise: integer('mrp_paise').notNull().default(0), // price per unit, GST included
  gstBp: integer('gst_bp').notNull().default(1200),   // 1200 = 12%
  hsn: text('hsn'),
  defaults: jsonb('defaults').$type<{ dose?: string; route?: string; frequency?: string; durationDays?: number; instructions?: string; bottleMl?: number; dosing?: { mg: number; per?: number; mgPerKg: number; basis: 'dose' | 'day'; maxMg?: number } | null }>(),
  packSize: integer('pack_size').notNull().default(1),         // tablets in the strip the MRP is for; 1 for a tube or bottle
  reorderLevel: integer('reorder_level').notNull().default(0), // low stock below this many packs
  leafletUrl: text('leaflet_url'),   // "how to apply" sheet sent on WhatsApp with the prescription
  active: boolean('active').notNull().default(true), // an inactive medicine is not offered on new prescriptions
  generic: text('generic'),          // the molecule (amoxicillin + clavulanate for Augmentin): safety checks match it, not only the brand
  barcode: text('barcode'),          // the number under the pack's barcode: scanned at the counter to find the medicine
  noAllergyGroup: boolean('no_allergy_group').notNull().default(false), // someone confirmed there is no drug in it to check (sunscreen, soap)
  allergyClass: text('allergy_class'), // penicillin, tetracycline, sulfa, retinoid…: an allergy to the class catches every brand in it
});

/** One measured value from a lab report, typed in when the report arrives. Text results (Negative) keep flag 'normal' or 'abnormal'. */
export const labResult = pgTable('lab_result', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  encounterId: uuid('encounter_id'),
  recommendationId: uuid('recommendation_id'),
  documentId: uuid('document_id'),
  test: text('test').notNull(),
  value: text('value').notNull(),
  num: real('num'),
  unit: text('unit'),
  low: real('low'), high: real('high'),
  flag: text('flag'),                // low | normal | high | abnormal | null
  takenOn: date('taken_on').notNull(),
  note: text('note'),
  createdBy: text('created_by'),
}, (t) => [index('lab_patient').on(t.tenantId, t.patientId, t.test)]);

export const procedureCatalog = pgTable('procedure_catalog', {
  ...tenantCols,
  specialtyId: uuid('specialty_id').references(() => specialty.id),
  name: text('name').notNull(),
  typicalMinutes: integer('typical_minutes').notNull().default(30),
  requiresMainDoctor: boolean('requires_main_doctor').notNull().default(false),
  requiresReview: boolean('requires_review').notNull().default(false),
  pricePaise: integer('price_paise'),
  taxRateBp: integer('tax_rate_bp').notNull().default(0),
  typicalSittings: integer('typical_sittings').notNull().default(1),
  requiredCapability: text('required_capability'), // e.g. 'laser': only rooms tagged with it qualify
  performer: text('performer').notNull().default('doctor'), // who usually does it: doctor | technician
  bufferMinutes: integer('buffer_minutes').notNull().default(0),
  // every session of the procedure, set up once: its name, minutes, days after the session before, a note. typicalSittings/typicalMinutes follow it.
  sessions: jsonb('sessions').$type<SessionDef[]>().notNull().default([]),
  pricing: text('pricing').notNull().default('per_session'), // upfront (the whole total before the first session) | per_session (each on its day)
  totalPaise: integer('total_paise'),                        // upfront: the total for all its sessions (pricePaise is then its share per session)
  practitionerId: uuid('practitioner_id'),                   // the doctor who conducts it; booking picks them first
  validFor: integer('valid_for'), validUnit: text('valid_unit'), // a course of it is valid for N days | months from the day it is agreed; empty = no expiry
  consentText: text('consent_text'),                          // what the patient signs before the first session; empty = the standard text
  consentMonths: integer('consent_months').default(12),       // the signed consent is asked again after this many months; empty = never
  active: boolean('active').notNull().default(true),
});
export type SessionDef = { name: string; minutes: number; gapDays: number; note?: string; doctorMinutes?: number };

export type PatientFlags = { vip?: boolean; family?: boolean; careful?: { note: string; by: string; at: string } };
export const patient = pgTable('patient', {
  ...tenantCols,
  patientNo: text('patient_no').notNull(),
  fullName: text('full_name').notNull(),
  sex: text('sex'),
  ageYears: integer('age_years'),
  dob: date('dob'),
  phone: text('phone'),              // shared by families; never unique
  locality: text('locality'),
  referralCard: boolean('referral_card').notNull().default(false),
  allergies: text('allergies'),
  history: jsonb('history').$type<Record<string, { yes: boolean; note?: string }>>().notNull().default({}), // diabetes, thyroid, bp, other: asked once, confirmed at each visit
  flags: jsonb('flags').$type<PatientFlags>().notNull().default({}),   // VIP, Family and friends, Handle carefully (with a reason)
  notes: text('notes'),
  legacyId: text('legacy_id'),
  consents: jsonb('consents').$type<Record<string, { grantedAt: string; by: string; how?: string; documentId?: string }>>().notNull().default({}), // photos, and 'procedure:<id>' per procedure type
  noWhatsapp: boolean('no_whatsapp').notNull().default(false), // asked for no WhatsApp: reminders and messages to many skip them
  referredBy: text('referred_by'),           // the RMP/PMP who referred the patient
  language: text('language'),               // preferred language for messages: en | te | hi
  mergedInto: uuid('merged_into'),           // set on a duplicate merged into another record; hidden from lists
}, (t) => [uniqueIndex('patient_no').on(t.tenantId, t.patientNo), index('patient_phone').on(t.tenantId, t.phone)]);

// OP availability block: doctor × day × time window × practical capacity
export const session = pgTable('session', {
  ...tenantCols,
  branchId: uuid('branch_id').notNull().references(() => branch.id),
  practitionerId: uuid('practitioner_id').references(() => practitioner.id),
  day: date('day').notNull(),
  startTime: text('start_time').notNull(), // 'HH:MM' local
  endTime: text('end_time').notNull(),
  capacity: integer('capacity').notNull(),
  note: text('note'),
  source: text('source').notNull().default('manual'), // manual | routine | extra (one-off hours a routine change keeps)
}, (t) => [index('session_day').on(t.tenantId, t.day)]);

export const appointment = pgTable('appointment', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  sessionId: uuid('session_id').notNull().references(() => session.id),
  status: text('status').notNull().default('booked'), // booked | confirmed | arrived | cancelled | no_show
  source: text('source').notNull().default('phone'), // phone | walk_in | online | repeat
  note: text('note'),
  overbooked: boolean('overbooked').notNull().default(false),
  idempotencyKey: text('idempotency_key'),
  serviceId: uuid('service_id'),
  seriesId: uuid('series_id'),          // repeat bookings share one id
  publicToken: text('public_token'),    // the patient's confirm / cancel / reschedule link
  confirmedAt: ts('confirmed_at'),
  cancelReason: text('cancel_reason'),
}, (t) => [uniqueIndex('appt_idem').on(t.tenantId, t.idempotencyKey), uniqueIndex('appt_token').on(t.publicToken), index('appt_series').on(t.tenantId, t.seriesId)]);

/** Statuses that hold a place in a window, and the ones still ahead of arrival (movable, cancellable). */
export const HOLDS_PLACE = ['booked', 'confirmed', 'arrived'] as const;
export const OPEN_STATUSES = ['booked', 'confirmed'] as const;

/** What patients book ("visit types"). Clinic-defined; colour shows on the calendar. */
export const service = pgTable('service', {
  ...tenantCols,
  name: text('name').notNull(),
  description: text('description'),
  minutes: integer('minutes').notNull().default(60),
  pricePaise: integer('price_paise'),
  feeCategoryId: uuid('fee_category_id'),   // suggested at check-in
  color: text('color').notNull().default('#3A5A78'),
  bufferMinutes: integer('buffer_minutes').notNull().default(0),
  places: integer('places').notNull().default(1), // OP places one booking uses
  practitionerIds: uuid('practitioner_ids').array().notNull().default([]), // empty = every doctor
  onlineBookable: boolean('online_bookable').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

/** Outbox: every patient message, rendered when queued, sent by the dispatcher. */
export const message = pgTable('message', {
  ...tenantCols,
  patientId: uuid('patient_id'),
  appointmentId: uuid('appointment_id'),
  kind: text('kind').notNull(),        // confirmation | reminder | cancelled | moved | late | reschedule
  channel: text('channel').notNull(),  // whatsapp | sms | none
  toPhone: text('to_phone'),
  body: text('body').notNull(),
  params: jsonb('params').$type<Record<string, string>>().notNull().default({}),
  status: text('status').notNull().default('pending'), // pending | sent | logged | failed | skipped
  sendAfter: ts('send_after').notNull().defaultNow(),
  sentAt: ts('sent_at'),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  providerRef: text('provider_ref'),
  broadcastId: uuid('broadcast_id'),   // set when the message belongs to a bulk send
  procedureSessionId: uuid('procedure_session_id'), // the sitting a day-before reminder is for
}, (t) => [index('msg_due').on(t.status, t.sendAfter), index('msg_appt').on(t.tenantId, t.appointmentId), index('msg_sitting').on(t.tenantId, t.procedureSessionId)]);

// One WhatsApp conversation per phone number. The assistant answers until it hands over; then staff reply from the Inbox.
export const chat = pgTable('chat', {
  ...tenantCols,
  phone: text('phone').notNull(),                       // 10-digit mobile
  status: text('status').notNull().default('assistant'), // assistant | staff | closed
  reason: text('reason'),                               // why the front desk is needed
  lastAt: ts('last_at').notNull().defaultNow(),
  unread: integer('unread').notNull().default(0),       // patient lines since staff last opened it
  usage: jsonb('usage'),                                // AI tokens so far: { replies, calls, input, output, cacheRead, cacheWrite }
  flow: jsonb('flow'),                                  // where the patient is in the tap-to-book menu (see lib/chatMenu.ts)
}, (t) => [uniqueIndex('chat_phone').on(t.tenantId, t.phone), index('chat_last').on(t.tenantId, t.lastAt)]);
export const chatMessage = pgTable('chat_message', {
  ...tenantCols,
  chatId: uuid('chat_id').notNull().references(() => chat.id),
  direction: text('direction').notNull(), // in | out | event (what the assistant did: booked, moved…)
  by: text('by').notNull(),               // patient | assistant | the staff member's name
  body: text('body').notNull(),
  providerRef: text('provider_ref'),      // WhatsApp's id for an incoming line: Meta resends, we keep one
  options: jsonb('options'),              // buttons or a list sent with this line: { kind, button?, options: [{ id, title, description? }] }
}, (t) => [index('chatmsg_chat').on(t.chatId, t.createdAt), uniqueIndex('chatmsg_ref').on(t.tenantId, t.providerRef)]);

// A bulk message to many patients: what was said, to whom (as messages), by whom. Demo until WhatsApp is connected.
export const broadcast = pgTable('broadcast', {
  ...tenantCols,
  title: text('title').notNull(),
  body: text('body').notNull(),
  audience: text('audience').notNull(),            // all | recent | lapsed | followup | course | pick
  audienceLabel: text('audience_label').notNull(),
  recipients: integer('recipients').notNull(),
  skipped: integer('skipped').notNull().default(0), // matched but had no valid mobile number
  mode: text('mode').notNull().default('demo'),     // demo: recorded, not sent
  createdBy: uuid('created_by').notNull(),
}, (t) => [index('broadcast_at').on(t.tenantId, t.createdAt)]);

export const visit = pgTable('visit', {
  ...tenantCols,
  branchId: uuid('branch_id').notNull().references(() => branch.id),
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  appointmentId: uuid('appointment_id').references(() => appointment.id),
  practitionerId: uuid('practitioner_id').references(() => practitioner.id),
  feeCategoryId: uuid('fee_category_id').notNull().references(() => feeCategory.id),
  day: date('day').notNull(),
  opNumber: text('op_number').notNull(),
  arrivedAt: ts('arrived_at').notNull().defaultNow(),
  details: jsonb('details').$type<Record<string, any>>().notNull().default({}), // weight, locality, complaint
  status: text('status').notNull().default('waiting'), // waiting | intake | in_consult | done | left
  queuePosition: numeric('queue_position').notNull(),  // fractional inserts, no renumbering
  priority: integer('priority').notNull().default(0),
  idempotencyKey: text('idempotency_key'),
}, (t) => [index('visit_day').on(t.tenantId, t.day), uniqueIndex('visit_idem').on(t.tenantId, t.idempotencyKey)]);

export const encounter = pgTable('encounter', {
  ...tenantCols,
  visitId: uuid('visit_id').notNull().references(() => visit.id),
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  practitionerId: uuid('practitioner_id').references(() => practitioner.id),
  formDefinitionId: uuid('form_definition_id').notNull().references(() => formDefinition.id),
  data: jsonb('data').$type<Record<string, any>>().notNull().default({}),
  status: text('status').notNull().default('draft'), // draft | completed
  completedAt: ts('completed_at'),
  provenance: jsonb('provenance').$type<Record<string, any>>().notNull().default({ source: 'typed' }),
  signedAt: ts('signed_at'),         // the doctor signed the prescription (Finish → Sign & print / Sign & WhatsApp)
  amendments: jsonb('amendments').$type<{ at: string; by: string; reason: string }[]>().notNull().default([]), // changes after signing, each with its reason
}, (t) => [index('enc_patient').on(t.tenantId, t.patientId)]);

export const prescriptionItem = pgTable('prescription_item', {
  ...tenantCols,
  encounterId: uuid('encounter_id').notNull().references(() => encounter.id),
  medicineId: uuid('medicine_id').references(() => medicine.id),
  name: text('name').notNull(),
  generic: text('generic'),          // the medicine's generic when it was prescribed (set by a trigger)
  dose: text('dose'), route: text('route'), frequency: text('frequency'),
  durationDays: integer('duration_days'), instructions: text('instructions'),
  durationNote: text('duration_note'), // Stat | To be continued | Till required, when there is no number of days
  timing: text('timing'),            // before food | after food | empty stomach | at bedtime
  qty: integer('qty'),               // units to dispense, worked out from dose × frequency × days, editable
  sortOrder: integer('sort_order').notNull().default(0),
  dispensed: boolean('dispensed').notNull().default(false), // something was issued at the counter
  issuedQty: integer('issued_qty').notNull().default(0),   // packs issued so far, across bills
  notIssuedReason: text('not_issued_reason'),              // why the rest was not issued (optional)
});

export const room = pgTable('room', {
  ...tenantCols,
  branchId: uuid('branch_id').notNull().references(() => branch.id),
  name: text('name').notNull(),
  capabilities: text('capabilities').array().notNull().default([]), // e.g. ['laser', 'minor_ot']
  active: boolean('active').notNull().default(true),
});

// Time the doctor is NOT available for OP: breaks, leave, procedures. Reduces window capacity proportionally.
export const calendarBlock = pgTable('calendar_block', {
  ...tenantCols,
  practitionerId: uuid('practitioner_id').references(() => practitioner.id),
  roomId: uuid('room_id').references(() => room.id),
  day: date('day').notNull(),
  startTime: text('start_time').notNull(), // HH:MM local
  endTime: text('end_time').notNull(),
  kind: text('kind').notNull(), // break | leave | procedure | other | late (zero length: running late, no places lost) | stop (no new bookings)
  note: text('note'),
  procedureSessionId: uuid('procedure_session_id'),
  /** a room booking (no doctor): what the room is booked for — Consultation, Counselling, Meeting, Cleaning, Maintenance, Other */
  purpose: text('purpose'),
  patientId: uuid('patient_id'),
}, (t) => [index('block_day').on(t.tenantId, t.day)]);

/** One ask to the pharmacy from a procedure session. Issued items come off stock as 'procedure', with no bill (the procedure price covers them). */
export type SupplyAsk = { id: string; at: string; by: string; lines: { medicineId: string; name: string; qty: number }[];
  status: 'asked' | 'issued' | 'none'; doneAt?: string; doneBy?: string; note?: string;
  issued?: { medicineId: string; name: string; batchId: string; batchNo: string; expiry: string; qty: number }[] };
// One sitting of a procedure course, scheduled against a room and a practitioner.
export const procedureSession = pgTable('procedure_session', {
  ...tenantCols,
  recommendationId: uuid('recommendation_id').notNull(),
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  procedureId: uuid('procedure_id').references(() => procedureCatalog.id),
  practitionerId: uuid('practitioner_id').references(() => practitioner.id),
  roomId: uuid('room_id').references(() => room.id),
  supervisorId: uuid('supervisor_id'),   // a second doctor who supervises the sitting; does not block their OP time
  sittingNo: integer('sitting_no').notNull().default(1),
  day: date('day').notNull(),
  startTime: text('start_time').notNull(),
  endTime: text('end_time').notNull(),
  doctorMinutes: integer('doctor_minutes'), // the doctor is needed this long from the start; empty = the whole sitting
  state: text('state').notNull().default('confirmed'), // confirmed | in_progress | completed | missed | cancelled | postponed
  stateReason: text('state_reason'),
  notes: text('notes'),
  outcome: jsonb('outcome').$type<Record<string, any>>(),
  patientConfirmedAt: ts('patient_confirmed_at'), // the coordinator spoke to the patient; cleared when the sitting moves
  weekConfirmedAt: ts('week_confirmed_at'),       // confirmed on the call a week before (or booked within the week); cleared when the sitting moves
  // the doctor's say on the coordinator's week plan: draft (not sent) | sent (with the doctor) | approved | change (sent back with a note)
  approval: text('approval').notNull().default('approved'),
  approvalNote: text('approval_note'),
  approvedBy: text('approved_by'),
  approvedAt: ts('approved_at'),
  changed: boolean('changed').notNull().default(false), // moved or added after its week was sent
  bookedBy: uuid('booked_by'),                          // the user who booked or last moved it
  autoBooked: boolean('auto_booked').notNull().default(false), // booked by the plan when the sitting before was done; cleared when someone moves it
  formDefinitionId: uuid('form_definition_id'), // the procedure form version this session was filled with (values in outcome)
  supplies: jsonb('supplies').$type<SupplyAsk[]>().notNull().default([]), // what the session asked the pharmacy for; issued with no bill
}, (t) => [index('psession_day').on(t.tenantId, t.day)]);

// doctor's plan → worklists. One table serves both follow-up and procedure recommendations.
/** A week of procedure sittings the coordinator has sent to the doctors (once; later changes go to the doctor straight away). */
export const procedureWeek = pgTable('procedure_week', {
  ...tenantCols,
  weekStart: date('week_start').notNull(), // the Monday
  sentBy: text('sent_by'),
}, (t) => [uniqueIndex('proc_week_start').on(t.tenantId, t.weekStart)]);

/** A plan that came from a package: which package, the one pad group it was added in, and the package as it was then. */
export type PlanPackage = { id: string; name: string; group: string; pricePaise: number; listPaise: number; validMonths: number };
export const recommendation = pgTable('recommendation', {
  ...tenantCols,
  encounterId: uuid('encounter_id').notNull().references(() => encounter.id),
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  kind: text('kind').notNull(),            // followup | procedure
  procedureId: uuid('procedure_id').references(() => procedureCatalog.id),
  dueOn: date('due_on'),
  sittings: integer('sittings'),
  gapDays: integer('gap_days'),            // procedures: days between sittings; the next falls due this long after the last one done
  minutes: integer('minutes'),             // procedures: patient time per session, when the doctor changed it from Settings
  doctorMinutes: integer('doctor_minutes'), // procedures: how long the doctor is needed in each session (from the start); empty = the whole session
  amountPaise: integer('amount_paise'),     // procedures: the doctor's own price, total for all sittings; null = the clinic's standard price
  package: jsonb('package').$type<PlanPackage>(), // procedures: the package this plan is part of (its share of the package price is amountPaise)
  testId: uuid('test_id'),                   // tests: the lab_test it is; empty for wording that matches none
  priceAskedAt: ts('price_asked_at'),        // tests: the desk asked for a price
  priceAskedBy: text('price_asked_by'),
  procedureName: text('procedure_name'),     // the name when it was ordered (set by a trigger), so a rename leaves past visits alone
  practitionerId: uuid('practitioner_id'),   // procedures added from the patient record: the doctor who conducts them (else the consultation's doctor)
  validUntil: date('valid_until'),           // procedures: valid till this day (a package fills it from its months when empty)
  noExpiry: boolean('no_expiry').notNull().default(false),
  notes: text('notes'),
  status: text('status').notNull().default('open'), // open | contacted | scheduled | done | cancelled (for a test: open = pending, done = report received)
  contactLog: jsonb('contact_log').$type<{ at: string; by: string; outcome: string; note?: string }[]>().notNull().default([]),
  // Tests only. Tests ordered together share an order number; the doctor reviews an order once, when every test in it is received.
  orderNo: integer('order_no').notNull().default(1),
  expectedOn: date('expected_on'),
  receivedAt: ts('received_at'),
  reviewedAt: ts('reviewed_at'),
  reviewOutcome: text('review_outcome'), // normal | change_medicines | needs_visit | will_call
  reviewNote: text('review_note'),
  reviewedBy: text('reviewed_by'),
  informedAt: ts('informed_at'),
  informedHow: text('informed_how'),     // in_person | phone | whatsapp
  informedBy: text('informed_by'),
}, (t) => [index('rec_status').on(t.tenantId, t.kind, t.status)]);

// A procedure course: list price × sittings, or a clinic package price. Sittings are paid from the advance, then on the day.
export const course = pgTable('course', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  recommendationId: uuid('recommendation_id').notNull(),
  procedureId: uuid('procedure_id').references(() => procedureCatalog.id),
  sittings: integer('sittings').notNull(),
  listPaise: integer('list_paise').notNull(),
  totalPaise: integer('total_paise').notNull(),
  lockedAt: ts('locked_at'),
  agreedBy: text('agreed_by'),                 // who recorded that the patient agreed the price (the agreement date is createdAt)
  priceSource: text('price_source').notNull().default('standard'), // doctor | package | standard: where the price came from, for the accounts
  standardPaise: integer('standard_paise'),    // the standard price for the same sittings, to compare a doctor's or package price with
  priceBy: text('price_by'),                   // the doctor who set their own price
  packageName: text('package_name'),           // a package's procedures: the package name and the group its courses share
  packageGroup: text('package_group'),
  validUntil: date('valid_until'),             // a package: sittings not done by then are expired (still refundable)
  creditPaise: integer('credit_paise').notNull().default(0), // an approved discount on sittings paid ahead: pays for sittings like the advance, but is not money in
}, (t) => [uniqueIndex('course_rec').on(t.tenantId, t.recommendationId), index('course_patient').on(t.tenantId, t.patientId)]);

// A discount above the clinic limit, or from someone without the discount permission, waiting for an approver.
// Each line is what it comes off: an invoice (chargeId) or sittings paid ahead on a course (courseId).
export const discountAsk = pgTable('discount_ask', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  lines: jsonb('lines').$type<{ chargeId?: string; courseId?: string; what: string; listPaise: number; offPaise: number }[]>().notNull(),
  listPaise: integer('list_paise').notNull(),
  offPaise: integer('off_paise').notNull(),
  reason: text('reason').notNull(),
  askedBy: text('asked_by').notNull(),
  paidPaise: integer('paid_paise').notNull().default(0), // taken on the same bill while it waits
  status: text('status').notNull().default('pending'),   // pending | approved | rejected
  decidedBy: text('decided_by'),
  decidedAt: ts('decided_at'),
}, (t) => [index('discount_ask_status').on(t.tenantId, t.status)]);

// A call or message to bring a patient back: one row per attempt, for every kind of follow-up.
export const callback = pgTable('callback', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  kind: text('kind').notNull(),        // review | missed_visit | missed_sitting | schedule | advised | report | confirm_week | confirm_day
  refId: uuid('ref_id'),               // the recommendation, appointment or sitting this call is about
  outcome: text('outcome').notNull(),  // booked | call_later | no_answer | not_interested | confirmed
  note: text('note'),
  callbackOn: date('callback_on'),
  agreedOn: date('agreed_on'),         // the date the patient named; the call for the time is two days before
  byName: text('by_name').notNull(),
}, (t) => [index('callback_ref').on(t.tenantId, t.kind, t.refId)]);

// What the patient was told for a procedure plan, and until when the price holds.
export const quote = pgTable('quote', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  recommendationId: uuid('recommendation_id').notNull(),
  number: text('number').notNull(),
  totalPaise: integer('total_paise').notNull(),
  sittings: integer('sittings').notNull(),
  validUntil: date('valid_until').notNull(),
  extras: jsonb('extras').$type<{ name: string; pricePaise: number }[]>().notNull().default([]),
  sentVia: text('sent_via'),           // whatsapp | print
  sentAt: ts('sent_at'),
  status: text('status').notNull().default('open'), // open | agreed | declined | replaced
  discountPaise: integer('discount_paise').notNull().default(0), // given on the estimate; totalPaise is after it
  terms: text('terms'),                // the clinic's terms as they were when this was made
  version: integer('version').notNull().default(1),
  acceptedAt: ts('accepted_at'),
  acceptedBy: text('accepted_by'),     // who recorded it
  acceptedHow: text('accepted_how'),   // signed | in_person | phone | whatsapp
  acceptedDocumentId: uuid('accepted_document_id'), // a photo of the signed paper
  byName: text('by_name').notNull(),
}, (t) => [index('quote_rec').on(t.tenantId, t.recommendationId)]);

// The end of a day, once the head receptionist has read it against the paper diary. A closed day does not change.
export const dayClose = pgTable('day_close', {
  ...tenantCols,
  day: date('day').notNull(),
  closedBy: text('closed_by').notNull(),
  cashCountedPaise: integer('cash_counted_paise'),
  counts: jsonb('counts').$type<Record<string, number>>().notNull().default({}),   // General, Review, Procedure, Relatives and friends
  diary: jsonb('diary').$type<Record<string, number>>().notNull().default({}),     // what the paper diary said
  notes: jsonb('notes').$type<Record<string, string>>().notNull().default({}),     // a reason for every difference
  totals: jsonb('totals').$type<Record<string, any>>().notNull().default({}),
}, (t) => [uniqueIndex('day_close_day').on(t.tenantId, t.day)]);

export const charge = pgTable('charge', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  visitId: uuid('visit_id').references(() => visit.id),
  description: text('description').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  taxRateBp: integer('tax_rate_bp').notNull().default(0),
  status: text('status').notNull().default('due'), // due | paid | waived | refunded | cancelled
  adjustmentReason: text('adjustment_reason'),
  adjustedBy: uuid('adjusted_by'),
  discountPaise: integer('discount_paise').notNull().default(0), // already taken off amountPaise
  discountReason: text('discount_reason'),
  excludedAt: ts('excluded_at'),         // left out of the tax reports; the row is never deleted
  excludedReason: text('excluded_reason'),
  courseId: uuid('course_id'),            // a sitting of a procedure course
  sessionId: uuid('session_id'),          // the sitting this invoice came from (one invoice per sitting)
  procedureId: uuid('procedure_id'),      // a procedure's charge (price list, treatment or session): counted under Procedures
  originalPaise: integer('original_paise'), // the line's price before it was first lowered (cancelled sessions, a refund): what the invoice prints
  prepaid: boolean('prepaid').notNull().default(false), // paid from the course's advance
  billId: uuid('bill_id'),                 // the invoice this line is on; a trigger makes a new numbered bill when none is given
  lineNo: integer('line_no'),              // its place on the invoice (set by a trigger): print order and payment order
  sessions: integer('sessions'),           // a treatment line: how many sessions it bills
  testId: uuid('test_id'),                 // a lab test's invoice
  recommendationId: uuid('recommendation_id'), // the order it bills: one live invoice each
});

// An invoice: one number, one or more lines (charges). Paid, due and refunded come from its lines' payments and its refunds.
export const bill = pgTable('bill', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  invoiceNo: text('invoice_no').notNull(),
  taxGstin: text('tax_gstin'),              // the clinic's GSTIN when this invoice was issued (null = a Bill of Supply): it prints as issued forever
}, (t) => [uniqueIndex('bill_no').on(t.tenantId, t.invoiceNo), index('bill_patient').on(t.tenantId, t.patientId)]);

// A credit note: an issued invoice never changes; what comes off it (a session not given, a cancelled treatment, an approved discount,
// money given back for something not done) is a numbered credit note against it. Money paid above what is then owed moves to the advance.
export const creditNote = pgTable('credit_note', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  billId: uuid('bill_id').notNull(),
  creditNo: text('credit_no').notNull(),
  reason: text('reason').notNull(),
  totalPaise: integer('total_paise').notNull(),
  createdBy: uuid('created_by'),
  refundNo: text('refund_no'),             // the refund voucher that paid it out, when one did
}, (t) => [uniqueIndex('credit_no').on(t.tenantId, t.creditNo), index('credit_bill').on(t.tenantId, t.billId)]);
export const creditLine = pgTable('credit_line', {
  ...tenantCols,
  creditNoteId: uuid('credit_note_id').notNull().references(() => creditNote.id),
  chargeId: uuid('charge_id').notNull().references(() => charge.id),
  amountPaise: integer('amount_paise').notNull(),
  what: text('what').notNull(),            // what it is for, as printed ("1 session not given")
  sessions: integer('sessions').notNull().default(0), // sessions it takes back (a treatment made shorter); they can be billed again if added back
  listPaise: integer('list_paise').notNull().default(0), // those sessions' share of the list price
}, (t) => [index('credit_line_charge').on(t.chargeId)]);

export const payment = pgTable('payment', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  chargeId: uuid('charge_id').references(() => charge.id), // ponytail: direct link; payment_allocation table when packages/partials arrive
  amountPaise: integer('amount_paise').notNull(),
  method: text('method').notNull(), // cash | upi | card | bank | emi
  reference: text('reference'),
  lender: text('lender'),                // EMI: who finances it; the approval code is the reference
  receiptNo: text('receipt_no'),
  courseId: uuid('course_id'),           // an advance for a procedure course (negative = refund of unused sittings)         // one number for everything taken in one go
  settledAt: ts('settled_at'),           // EMI: when the lender's money reached the bank; null = awaiting settlement
  feePaise: integer('fee_paise'),        // EMI: what the lender kept
  advance: boolean('advance').notNull().default(false), // the patient's advance: + money in, − used on a bill (method 'advance') or given back
  billId: uuid('bill_id'),               // a refund of this invoice (negative, no charge), so the lines' dues never grow back

  receivedBy: uuid('received_by').notNull(),
  receivedAt: ts('received_at').notNull().defaultNow(),
  idempotencyKey: text('idempotency_key'),
}, (t) => [uniqueIndex('pay_idem').on(t.tenantId, t.idempotencyKey), index('pay_at').on(t.tenantId, t.receivedAt)]);

// A pharmacy counter sale: prices come from the medicine catalogue, GST is inside the price, one invoice number per sale.
export const pharmacySale = pgTable('pharmacy_sale', {
  ...tenantCols,
  invoiceNo: text('invoice_no').notNull(),
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  chargeId: uuid('charge_id').references(() => charge.id),
  items: jsonb('items').$type<SaleLine[]>().notNull(),
  grossPaise: integer('gross_paise').notNull(),      // sum of lines at MRP
  discountPaise: integer('discount_paise').notNull().default(0),
  gstPaise: integer('gst_paise').notNull(),          // GST contained in the total
  totalPaise: integer('total_paise').notNull(),
  method: text('method').notNull(),                  // cash | upi | card | split
  reference: text('reference'),
  receivedPaise: integer('received_paise'),          // cash handed over, for change
  createdBy: uuid('created_by').notNull(),
  encounterId: uuid('encounter_id'),                 // the prescription this bill issued against
  payments: jsonb('payments').$type<{ method: string; amountPaise: number; reference: string | null }[]>().notNull().default([]),
  returns: jsonb('returns').$type<SaleReturn[]>().notNull().default([]),
  idempotencyKey: text('idempotency_key'),           // one per bill from the counter: a retry returns the same sale
  buyerName: text('buyer_name'),                     // walk-in with no record: optional name and phone kept on the sale only
  buyerPhone: text('buyer_phone'),
}, (t) => [uniqueIndex('pharmacy_invoice').on(t.tenantId, t.invoiceNo), index('pharmacy_sale_at').on(t.tenantId, t.createdAt), uniqueIndex('pharmacy_sale_idem').on(t.tenantId, t.idempotencyKey)]);

export type SaleLine = { medicineId: string; name: string; hsn: string | null; qty: number; mrpPaise: number; gstBp: number; amountPaise: number;
  batchId?: string | null; batchNo?: string | null; expiry?: string | null; prescriptionItemId?: string | null; overReason?: string | null;
  /** sold on a prescription from a doctor outside the clinic (Schedule H / H1 / X) */
  outsideRx?: { doctor: string; regNo: string; date: string } };
export type SaleReturn = { creditNoteNo: string; at: string; by: string; reason: string; method: string; reference: string | null; refundPaise: number; lines: { line: number; qty: number; amountPaise: number; restock?: boolean }[] };

// --- pharmacy stock ---
// Who the clinic buys from.
export const vendor = pgTable('vendor', {
  ...tenantCols,
  name: text('name').notNull(),
  phone: text('phone'),
  gstin: text('gstin'),
  address: text('address'),
  note: text('note'),
  active: boolean('active').notNull().default(true),
});

/**
 * One stock document: a purchase order (the vendor's promise), a receipt (what the bill and the box say), a return to
 * the vendor, or a stock count. Lines are kept on the document; stock itself lives in stock_batch and stock_move.
 */
export const stockDoc = pgTable('stock_doc', {
  ...tenantCols,
  kind: text('kind').notNull(),        // order | receipt | return | count
  docNo: text('doc_no').notNull(),     // PO-0001 · GRN-0001 · RT-0001 · CNT-0001
  vendorId: uuid('vendor_id').references(() => vendor.id),
  orderId: uuid('order_id'),           // receipt against this order
  status: text('status').notNull(),    // order: open|part|closed|cancelled · receipt: ok|review|settled · return: done · count: open|review|closed
  billNo: text('bill_no'),
  billDate: date('bill_date', { mode: 'string' }),
  billTotalPaise: integer('bill_total_paise'),
  billPhotoKey: text('bill_photo_key'),
  dueDate: date('due_date', { mode: 'string' }),
  vendorRef: text('vendor_ref'),
  note: text('note'),
  lines: jsonb('lines').$type<any[]>().notNull().default([]),
  decision: jsonb('decision').$type<{ choice: string; reason: string | null; by: string; at: string; debitPaise?: number } | null>(),
  createdBy: uuid('created_by').notNull(),
  createdByName: text('created_by_name').notNull(),
}, (t) => [uniqueIndex('stock_doc_no').on(t.tenantId, t.kind, t.docNo), index('stock_doc_at').on(t.tenantId, t.kind, t.createdAt)]);

// A batch on the shelf. Paid and free units sit together; cost is the real cost per pack with free units counted in.
export const stockBatch = pgTable('stock_batch', {
  ...tenantCols,
  medicineId: uuid('medicine_id').notNull().references(() => medicine.id),
  batchNo: text('batch_no').notNull(),
  expiry: date('expiry', { mode: 'string' }).notNull(), // last day of the expiry month
  qty: integer('qty').notNull().default(0),
  paidQty: integer('paid_qty').notNull().default(0),
  freeQty: integer('free_qty').notNull().default(0),
  costPaise: integer('cost_paise').notNull().default(0),
  mrpPaise: integer('mrp_paise').notNull().default(0),
  vendorId: uuid('vendor_id'),
  receiptId: uuid('receipt_id'),
  receiptNo: text('receipt_no'),
}, (t) => [uniqueIndex('stock_batch_no').on(t.tenantId, t.medicineId, t.batchNo), index('stock_batch_med').on(t.tenantId, t.medicineId)]);

// Every change to stock, never edited or deleted. balance = the medicine's total on hand after this change.
export const stockMove = pgTable('stock_move', {
  ...tenantCols,
  batchId: uuid('batch_id').notNull().references(() => stockBatch.id),
  medicineId: uuid('medicine_id').notNull(),
  change: integer('change').notNull(),
  balance: integer('balance').notNull(),
  kind: text('kind').notNull(),        // receive | sale | patient_return | vendor_return | count | adjust
  docId: uuid('doc_id'),
  docNo: text('doc_no'),
  note: text('note'),
  by: uuid('by').notNull(),
  byName: text('by_name').notNull(),
}, (t) => [index('stock_move_med').on(t.tenantId, t.medicineId, t.createdAt), index('stock_move_batch').on(t.tenantId, t.batchId)]);

// Free units a vendor promised but did not deliver; closed when they arrive later or the owner writes them off.
export const vendorOwed = pgTable('vendor_owed', {
  ...tenantCols,
  vendorId: uuid('vendor_id').notNull().references(() => vendor.id),
  medicineId: uuid('medicine_id').notNull(),
  name: text('name').notNull(),
  qty: integer('qty').notNull(),
  fromDocId: uuid('from_doc_id').notNull(),
  fromDocNo: text('from_doc_no').notNull(),
  status: text('status').notNull().default('owed'), // owed | received | written_off
  settledNote: text('settled_note'),
  decidedBy: text('decided_by').notNull(),
}, (t) => [index('vendor_owed_v').on(t.tenantId, t.vendorId, t.status)]);

// A doctor's saved starting point for a consultation: every row of the note, the medicines and the plan.
export const rxTemplate = pgTable('rx_template', {
  ...tenantCols,
  practitionerId: uuid('practitioner_id'),
  name: text('name').notNull(),
  data: jsonb('data').$type<Record<string, any>>().notNull().default({}),
  prescription: jsonb('prescription').$type<any[]>().notNull().default([]),
  recommendations: jsonb('recommendations').$type<any[]>().notNull().default([]),
  uses: integer('uses').notNull().default(0),
  linked: jsonb('linked').$type<{ complaints?: string[]; diagnoses?: string[] }>().notNull().default({}), // complaints and diagnoses this protocol is suggested for
}, (t) => [index('rx_template_t').on(t.tenantId, t.practitionerId)]);

// Small reusable sets for one section of the note: medicines, a complaint's checklist, findings, advice, tests, a procedure package.
// Suggested by the complaint or diagnosis they are linked to; they stack, so adding one never repeats what is already there.
export type TemplateKind = 'medicine' | 'complaint' | 'finding' | 'advice' | 'tests' | 'procedure';
export const tmpl = pgTable('tmpl', {
  ...tenantCols,
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  linked: jsonb('linked').$type<{ complaints?: string[]; diagnoses?: string[] }>().notNull().default({}),
  mode: text('mode').notNull().default('chip'),   // chip: shown as a suggestion · auto: added for the doctor when the complaint or diagnosis is picked
  payload: jsonb('payload').$type<Record<string, any>>().notNull().default({}),
  uses: integer('uses').notNull().default(0),
  active: boolean('active').notNull().default(true),
  draft: boolean('draft').notNull().default(false), // saved from a visit by a doctor, waiting for the owner
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [index('tmpl_t').on(t.tenantId, t.kind)]);

// Custom modules on the Rx pad: a small table (name + 1–4 columns) any doctor can add to their pad. Locked once used on a pad.
export const padModule = pgTable('pad_module', {
  ...tenantCols,
  name: text('name').notNull(),
  columns: text('columns').array().notNull(),
  createdBy: uuid('created_by'),
  onPad: uuid('on_pad').array().notNull().default([]), // the users who keep it on their pad
  used: boolean('used').notNull().default(false),
}, (t) => [index('pad_module_t').on(t.tenantId)]);

// Patients who want an earlier place; offered one when a place opens.
export const waitlist = pgTable('waitlist', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  practitionerId: uuid('practitioner_id'),
  note: text('note'),
  untilDay: date('until_day'),
  status: text('status').notNull().default('waiting'), // waiting | offered | booked | removed
  offeredAt: ts('offered_at'),
}, (t) => [index('waitlist_t').on(t.tenantId, t.status)]);

/** A doctor's late / leave-early / not-coming request. The doctor only starts it; the front desk decides what happens to each affected patient and confirms. */
export const dayChangeRequest = pgTable('day_change_request', {
  ...tenantCols,
  practitionerId: uuid('practitioner_id').notNull().references(() => practitioner.id),
  day: date('day').notNull(),
  kind: text('kind').notNull(), // late | early | away
  fromTime: text('from_time').notNull(), // HH:MM: patients booked at or after this (late: still to be seen from now) are affected
  minutes: integer('minutes'),
  reason: text('reason'),
  blockId: uuid('block_id'),
  requestedBy: text('requested_by'),
  status: text('status').notNull().default('open'), // open | done | cancelled
  handled: jsonb('handled').$type<Record<string, string>>().notNull().default({}), // appointment id -> what the desk did
  doneAt: ts('done_at'),
}, (t) => [index('dcr_t').on(t.tenantId, t.status, t.day)]);

export const expense = pgTable('expense', {
  ...tenantCols,
  day: date('day').notNull(),
  description: text('description').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  method: text('method').notNull().default('cash'),
  category: text('category').notNull().default('Other'),
  note: text('note'),
  enteredBy: uuid('entered_by').notNull(),
  voidedAt: ts('voided_at'),
  voidedReason: text('voided_reason'),
});

// Uploaded files: lab reports, clinical photos, consent scans. Bytes live in object storage (R2/S3) or on local disk; see lib/storage.ts.
export const document = pgTable('document', {
  ...tenantCols,
  patientId: uuid('patient_id').notNull().references(() => patient.id),
  encounterId: uuid('encounter_id').references(() => encounter.id),
  recommendationId: uuid('recommendation_id').references(() => recommendation.id),
  recommendationIds: uuid('recommendation_ids').array().notNull().default([]), // every test this file is the result of (recommendationId is the first)
  reviewedAt: ts('reviewed_at'),                                              // the doctor has opened this result
  kind: text('kind').notNull().default('report'), // report | photo | prescription | consent | canvas | other
  title: text('title').notNull(),
  mime: text('mime').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  sha256: text('sha256'),                     // fingerprint of the file as saved; a later check spots a changed file
  note: text('note'),
  uploadedBy: uuid('uploaded_by').notNull(),
  // clinical photos: where on the body, which angle, and the procedure sitting they were taken at
  area: text('area'),
  view: text('view'),                         // front | left | right | back | closeup
  procedureSessionId: uuid('procedure_session_id'),
  takenAt: ts('taken_at').notNull().defaultNow(),
}, (t) => [index('doc_patient').on(t.tenantId, t.patientId), index('doc_photo_area').on(t.tenantId, t.patientId, t.area)]);

export const numberingSequence = pgTable('numbering_sequence', {
  tenantId: uuid('tenant_id').notNull(),
  key: text('key').notNull(),
  scope: text('scope').notNull(),
  nextValue: bigint('next_value', { mode: 'number' }).notNull().default(1),
}, (t) => [uniqueIndex('numseq_pk').on(t.tenantId, t.key, t.scope)]);

// Audit log: every action by every user, written by the server and never changed (a trigger refuses updates and deletes).
export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  at: ts('at').notNull().defaultNow(),
  userId: uuid('user_id'),
  userName: text('user_name'),
  role: text('role'),
  ip: text('ip'),
  kind: text('kind').notNull(),     // money | change | cancel | view | print | signin | settings
  action: text('action').notNull(), // e.g. POST /appointments, patient.viewed, signin.stopped
  summary: text('summary').notNull(),
  entity: text('entity'),
  entityId: text('entity_id'),
  patientId: uuid('patient_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  unusual: boolean('unusual').notNull().default(false),
}, (t) => [index('audit_t_at').on(t.tenantId, t.at), index('audit_t_patient').on(t.tenantId, t.patientId)]);

export const domainEvent = pgTable('domain_event', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id').notNull(),
  type: text('type').notNull(),
  aggregate: text('aggregate').notNull(),
  aggregateId: uuid('aggregate_id').notNull(),
  payload: jsonb('payload').notNull(),
  actor: jsonb('actor').notNull(),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
  publishedAt: ts('published_at'),
});

/** The clinic's lab tests: what the pad offers and what the desk charges. */
export const labTest = pgTable('lab_test', {
  ...tenantCols,
  name: text('name').notNull(),
  aliases: text('aliases').array().notNull().default([]), // other wordings of the same test
  pricePaise: integer('price_paise'),
  billedHere: boolean('billed_here').notNull().default(true), // false: an outside lab does it and bills it
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const TENANT_TABLES = [
  'lab_test', 'branch', 'app_user', 'specialty', 'practitioner', 'form_definition', 'fee_category', 'medicine', 'procedure_catalog',
  'patient', 'session', 'appointment', 'visit', 'encounter', 'prescription_item', 'recommendation', 'course', 'discount_ask', 'bill', 'credit_note', 'credit_line', 'callback', 'quote', 'day_close', 'charge', 'payment',
  'expense', 'pharmacy_sale', 'rx_template', 'tmpl', 'waitlist', 'audit_log', 'vendor', 'stock_doc', 'stock_batch', 'stock_move', 'vendor_owed', 'broadcast', 'document', 'room', 'calendar_block', 'day_change_request', 'procedure_session', 'procedure_week', 'numbering_sequence', 'domain_event', 'service', 'message', 'lab_result', 'chat', 'chat_message',
];

export type FormField = {
  key: string; label: string; type: 'text' | 'textarea' | 'number' | 'select' | 'multiselect' | 'tags' | 'diagnoses' | 'duration' | 'date' | 'checkbox' | 'chips';
  required?: boolean; options?: string[]; unit?: string; placeholder?: string;
  help?: string; width?: 1 | 2 | 3 | 4; carry?: boolean; // procedure forms: help under the field, quarters of the row, start with last session's value
};
/** products: a procedure form's usual pharmacy items, asked for when a session starts. */
export type FormSchema = { sections: { key: string; title: string; fields: FormField[] }[]; products?: { medicineId: string; name: string; qty: number }[] };

/** A screen that broke, or was very slow, in someone's browser: what and where. Never patient details: ids are stripped before it is sent. */
export const clientError = pgTable('client_error', {
  ...tenantCols,
  page: text('page').notNull(), kind: text('kind').notNull(), // crash | request | slow
  message: text('message').notNull(), stack: text('stack'), role: text('role'), browser: text('browser'), ms: integer('ms'),
}, (t) => [index('client_error_t').on(t.tenantId, t.createdAt)]);
