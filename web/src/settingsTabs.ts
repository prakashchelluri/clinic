export type Tab = 'clinic' | 'billing' | 'desk' | 'people' | 'roles' | 'types' | 'procedures' | 'rooms' | 'photos' | 'rules' | 'messages' | 'pad' | 'printing' | 'templates' | 'vitals' | 'labtests' | 'privacy' | 'testdata' | 'hours';
/** key, name, what it is for (one plain sentence), extra words the search finds it by */
export type TabDef = [Tab, string, string, string];
/** The left menu: six groups, one screen per topic. */
export const GROUPS: [string, TabDef[]][] = [
  ['Clinic', [
    ['clinic', 'Clinic profile', 'Printed at the top of every prescription and bill, and shown on the patient link.', 'name address phone footer language telugu hindi print'],
    ['printing', 'Printing', 'The paper each printout goes on: letterhead, size and what it shows.', 'print letterhead paper size margin a4 a5 preprinted prescription header invoice bill receipt thermal roll 80mm 58mm footer terms'],
    ['billing', 'Billing & payments', 'Tax on bills, the payment QR at the counter, and what expenses are for.', 'gst gstin upi qr tax invoice bill of supply expense category'],
    ['desk', 'Front desk & queue', 'Token numbers, junior screening, free return with reports, missed visits, the waiting-room screen.', 'token number screening junior free reports no-show missed waiting room tv display'],
  ]],
  ['Team', [
    ['people', 'Staff & doctors', 'Everyone who works here: who signs in, who consults, and each doctor’s hours.', 'staff user password login account doctor registration hours routine availability'],
    ['roles', 'Roles & permissions', 'What reception, doctors, pharmacy and others can see and do, and the discount limit.', 'role permission access discount limit approval'],
  ]],
  ['Services', [
    ['types', 'Consultation types', 'What a patient comes in for: its fee, how it is booked, its colour on the calendar.', 'fee fees consultation visit type review renewal free price code token'],
    ['procedures', 'Procedures & packages', 'Procedures with their price, time and room, and the packages sold as a course.', 'procedure package laser peel price sessions gst'],
    ['rooms', 'Rooms', 'Procedure rooms and what each one has.', 'room laser equipment'],
    ['photos', 'Photo areas', 'Body areas for before and after photos.', 'photo picture area body'],
  ]],
  ['Appointments', [
    ['rules', 'Booking rules', 'How early to arrive, places per hour, and how the calendar looks.', 'booking arrive places hour calendar text size'],
    ['messages', 'Patient messages', 'Confirmations, reminders and other WhatsApp messages sent to patients.', 'whatsapp message reminder confirmation sms template'],
  ]],
  ['Clinical', [
    ['pad', 'Rx pad', 'What the doctor fills in, which parts are required, and what prints.', 'pad print rx prescription sections required'],
    ['templates', 'Templates', 'Ready sets of medicines, complaints, advice and tests, added in one tap.', 'template set medicines advice protocol'],
    ['vitals', 'Vitals', 'The vitals taken at check-in and shown on the pad.', 'vitals bp weight height pulse temperature'],
    ['labtests', 'Lab tests', 'The tests a doctor picks from on the pad.', 'lab test investigation cbc blood'],
  ]],
  ['Security', [
    ['privacy', 'Privacy & audit log', 'Work only from the clinic, idle sign-out, phone numbers and who changed what.', 'ip internet address lock audit log phone export privacy'],
    ['testdata', 'Test data', 'Wipe everything this clinic has done and load a week of sample data.', 'test data reset sample'],
  ]],
];
export const HOURS: TabDef = ['hours', 'Doctors’ hours', 'When each doctor sits for OP. The calendar fills from this every week.', 'hours availability routine'];
export const OWNER_ONLY = new Set<Tab>(['privacy', 'testdata']);
export const TABS: TabDef[] = [...GROUPS.flatMap((g) => g[1]), HOURS];
/** Old links (?tab=fees, ?tab=day…) still land on the right screen. */
export const ALIAS: Record<string, Tab> = { prices: 'types', fees: 'types', services: 'types', day: 'desk', forms: 'vitals', availability: 'people' };
/** The topic's name for the breadcrumb: Settings › Consultation types. */
export const settingsTopic = (k: string | null) => { const t = ALIAS[k ?? ''] ?? k; return TABS.find((x) => x[0] === t)?.[1] ?? null; };
