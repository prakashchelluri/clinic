// Prescribing safety: allergy (by name, generic and drug group), the same medicine twice, pregnancy, interactions.
// Shared by the pad (web/src/rxSafety.ts re-exports it) and the server, which will not finish a pad with a serious warning and no reason.
// No imports: it runs in the browser and in Node.
// ponytail: hand-kept word lists matched at the start of each word of the medicine name, its generic and its allergy class (both from
// the medicine list in Settings), plus a short table of common Indian brands; a proper drug database is the upgrade path. Stems are long enough not to catch minoxidil, doxylamine
// or levocetirizine. A cream is matched like a tablet (ketoconazole cream counts as an azole): the doctor gives a reason and goes on.
export const ALLERGY_CLASSES: Record<string, string[]> = {
  sulfa: ['sulfa', 'sulpha', 'cotrimoxazole', 'trimox', 'septran', 'bactrim', 'dapsone', 'sulfasalazine'],
  penicillin: ['penicillin', 'amox', 'augmentin', 'moxclav', 'clavam', 'ampi', 'cloxa', 'flucloxa', 'piperacil'],
  cephalosporin: ['cephalosporin', 'ceph', 'cef'],
  tetracycline: ['tetracycl', 'doxycyc', 'minocyc', 'lymecyc'],
  retinoid: ['retinoid', 'isotret', 'isotroin', 'acitret', 'alitret', 'tretin', 'adapal', 'tazarot'],
  'local anaesthetic': ['anaesthe', 'anesthe', 'lidocaine', 'lignocaine', 'prilocaine', 'benzocaine', 'emla'],
  macrolide: ['macrolide', 'azithro', 'clarithro', 'erythro', 'roxithro'],
  quinolone: ['quinolone', 'fluoroquin', 'cipro', 'levoflox', 'oflox', 'moxiflox', 'norflox', 'nadiflox', 'gatiflox', 'sparflox'],
  nsaid: ['nsaid', 'ibuprofen', 'diclofenac', 'aceclofenac', 'aspirin', 'naproxen', 'mefenamic', 'nimesulide', 'etoricoxib', 'ketorolac', 'piroxicam', 'meloxicam', 'celecoxib', 'indomet', 'ketoprofen', 'etodolac', 'flurbiprofen'],
  azole: ['azole', 'itracon', 'ketocon', 'flucon', 'voricon', 'posacon', 'clotrimazole', 'miconazole', 'luliconazole', 'sertaconazole', 'eberconazole'],
};
const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
/** Common Indian brands and what is in them, every ingredient. Whole words only (so "mox" is not Moxicip); a two-word key wins over its first
 *  word ("zerodol sp" over "zerodol"). Add a brand only when its content is certain. */
const BRANDS: Record<string, string> = {};
for (const [generic, names] of [
  ['amoxicillin', 'mox,novamox,almox,blumox,wymox,moxikind'],
  ['amoxicillin + clavulanate', 'mox cv,novamox cv,almox cv,moxikind cv,advent,augmentin,clavam,moxclav'],
  ['ampicillin + cloxacillin', 'megapen'], ['benzylpenicillin', 'pentids'], ['benzathine penicillin', 'penidure'], ['piperacillin + tazobactam', 'tazact'],
  ['cefixime', 'taxim o,zifi,mahacef'], ['cefotaxime', 'taxim'], ['ceftriaxone', 'monocef'], ['cephalexin', 'sporidex,phexin'], ['cefadroxil', 'odoxil,droxyl'], ['cefpodoxime', 'cepodem,gudcef'],
  ['cotrimoxazole', 'ciplin,oriprim,septran,bactrim'], ['silver sulfadiazine', 'silverex'],
  ['ibuprofen', 'brufen,ibugesic'], ['ibuprofen + paracetamol', 'combiflam,flexon'],
  ['aceclofenac', 'zerodol,hifenac,aceclo'], ['aceclofenac + paracetamol', 'zerodol p'], ['aceclofenac + paracetamol + serratiopeptidase', 'zerodol sp'], ['aceclofenac + thiocolchicoside', 'zerodol th'],
  ['diclofenac', 'voveran,voltaren,volini,dynapar'], ['aspirin', 'ecosprin,disprin'], ['naproxen', 'naprosyn'], ['mefenamic acid', 'meftal,ponstan'], ['mefenamic acid + dicyclomine', 'meftal spas'],
  ['nimesulide', 'nise,nicip'], ['etoricoxib', 'nucoxia,etoshine'], ['ketorolac', 'ketorol'], ['piroxicam', 'dolonex'],
  ['azithromycin', 'azee,azithral,zithrox'], ['erythromycin', 'althrocin'], ['clarithromycin', 'claribid,crixan'], ['roxithromycin', 'roxid'],
  ['ciprofloxacin', 'ciplox,cifran'], ['ofloxacin', 'zanocin,zenflox,oflomac'], ['levofloxacin', 'loxof,levomac'], ['moxifloxacin', 'moxicip,moxigram'], ['nadifloxacin', 'nadoxin'],
  ['doxycycline', 'doxy,doxt,microdox'], ['minocycline', 'minoz'], ['lymecycline', 'tetralysal'],
  ['isotretinoin', 'sotret,tretiva,acutret,isotroin'], ['adapalene', 'adaferin,deriva'], ['tretinoin', 'retino'],
  ['fluconazole', 'forcan,zocon,syscan'], ['itraconazole', 'canditral,candiforce'], ['ketoconazole', 'nizral'], ['clotrimazole', 'candid'],
  ['lidocaine', 'xylocaine,lox'], ['lidocaine + prilocaine', 'prilox'],
  ['methotrexate', 'folitrax,imutrex'], ['ciclosporin', 'panimun,sandimmun'], ['atorvastatin', 'atorva,storvas'], ['warfarin', 'warf'], ['azathioprine', 'azoran'],
  ['allopurinol', 'zyloric'], ['spironolactone', 'aldactone'], ['finasteride', 'finpecia,finax'],
]) for (const n of names.split(',')) BRANDS[n] = generic;
/** What a brand name in the text is made of ("Moxikind CV 625" → "amoxicillin + clavulanate"), or ''. */
export function brandGeneric(text: string): string {
  const w = words(text);
  return [...new Set(w.map((x, k) => BRANDS[`${x} ${w[k + 1]}`] ?? BRANDS[x]).filter(Boolean))].join(' + ');
}
const starts = (text: string, stems: string[]) => words(`${text} ${brandGeneric(text)}`).some((w) => stems.some((x) => w.startsWith(x)));
const FILLER = new Set(['drug', 'drugs', 'allergy', 'allergic', 'local', 'tablets', 'medicine', 'medicines', 'hair', 'food', 'other']);
/** The allergy a medicine clashes with ("penicillin" for Amoxyclav), or null. med is the name, plus the generic and class when known. */
export function allergyHit(allergies: string | null | undefined, med: string): string | null {
  if (!allergies || !med) return null;
  for (const word of words(allergies).filter((w) => w.length >= 4 && !FILLER.has(w))) {
    const said = [word, ...words(BRANDS[word] ?? '')]; // "allergic to Brufen" is an allergy to ibuprofen
    const cls = Object.entries(ALLERGY_CLASSES).find(([, v]) => said.some((s) => v.some((x) => s.startsWith(x) || (x.length >= 5 && x.startsWith(s)))));
    if (cls ? starts(med, cls[1]) : starts(med, [word])) return cls ? cls[0] : word;
  }
  return null;
}
const ORAL_RETINOID = ['isotret', 'isotroin', 'acitret', 'alitret'];
const MTX = ['methotrex'];
const TRIMETHOPRIM = ['trimetho', 'cotrimox', 'trimox', 'septran', 'bactrim'];
const CICLOSPORIN = ['ciclospor', 'cyclospor'];
/** Azoles that act through the whole body; a clotrimazole or luliconazole cream does not raise a statin. */
const SYSTEMIC_AZOLE = ['azole', 'itracon', 'ketocon', 'flucon', 'voricon', 'posacon'];
/** Not azithromycin, which does not block the liver enzyme. */
const RAISING_MACROLIDE = ['clarithro', 'erythro'];
const STATIN = ['atorvast', 'simvast', 'lovast'];
/** Unsafe in pregnancy or breastfeeding. */
export const PREGNANCY_AVOID = [...ALLERGY_CLASSES.retinoid, ...MTX, 'finaster', 'dutaster', 'spironol', 'thalidom', 'leflunom', 'mycophen', 'warfar', 'valpro', 'ribavir', ...ALLERGY_CLASSES.tetracycline];
/** Pairs that must not go together on one prescription, and why, in words the doctor reads in a second. */
export const INTERACTIONS: [string[], string[], string][] = [
  [ORAL_RETINOID, ALLERGY_CLASSES.tetracycline, 'both raise the pressure inside the head; do not give together'],
  [MTX, ALLERGY_CLASSES.nsaid, 'the painkiller raises methotrexate to toxic levels'],
  [MTX, TRIMETHOPRIM, 'together they can stop the bone marrow'],
  [MTX, ORAL_RETINOID, 'together they can damage the liver'],
  [MTX, ['dapsone'], 'together they can stop the bone marrow'],
  [CICLOSPORIN, ALLERGY_CLASSES.nsaid, 'together they can damage the kidneys'],
  [CICLOSPORIN, SYSTEMIC_AZOLE, 'the azole raises ciclosporin levels'],
  [CICLOSPORIN, RAISING_MACROLIDE, 'the antibiotic raises ciclosporin levels'],
  [CICLOSPORIN, STATIN, 'together they can damage muscle'],
  [SYSTEMIC_AZOLE, STATIN, 'the azole raises the statin: risk of muscle damage'],
  [RAISING_MACROLIDE, STATIN, 'the antibiotic raises the statin: risk of muscle damage'],
  [[...SYSTEMIC_AZOLE, ...RAISING_MACROLIDE], ['colchic'], 'raises colchicine to toxic levels'],
  [[...SYSTEMIC_AZOLE, ...RAISING_MACROLIDE], ['domperid'], 'risk of a dangerous heart rhythm'],
  [MTX, ['leflunom'], 'together they can damage the liver and bone marrow'],
  [['spironol'], TRIMETHOPRIM, 'risk of dangerously high potassium'],
  [['azathiop'], ['allopur', 'febuxo'], 'together they can stop the bone marrow'],
  [['dapsone'], TRIMETHOPRIM, 'raises dapsone: risk of blue lips (methaemoglobin)'],
  [['warfar'], [...SYSTEMIC_AZOLE, ...RAISING_MACROLIDE, 'metronid', ...TRIMETHOPRIM], 'raises warfarin: risk of bleeding'],
  [['warfar'], ALLERGY_CLASSES.nsaid, 'together they raise the risk of bleeding'],
];
export type Med = { name: string; generic?: string | null; allergyClass?: string | null; noAllergyGroup?: boolean | null };
export type Patient = { name: string; allergies?: string | null; pregnant?: string | null };
/** One warning: serious ones (allergy, pregnancy, interaction) stop Finish until the doctor gives a reason. */
export type Problem = { text: string; serious: boolean };
const medText = (m: Med) => `${m.name} ${m.generic ?? ''} ${m.allergyClass ?? ''}`;
/** What one line is, to spot the same medicine written twice: its generic, else its brand's, else the first word of its name. */
const molecule = (m: Med) => (m.generic?.trim().toLowerCase() || brandGeneric(m.name) || words(m.name).find((w) => w.length >= 4) || m.name.toLowerCase());
const KNOWN = [...Object.values(ALLERGY_CLASSES).flat(), ...PREGNANCY_AVOID, ...INTERACTIONS.flatMap(([a, b]) => [...a, ...b])];
/** Common medicines written by their own name: nothing in them for the lists above, so typing one by hand is not "not checked". */
const PLAIN = ['cetirizin', 'levocetirizin', 'fexofenadin', 'loratadin', 'desloratadin', 'bilastin', 'hydroxyzin', 'paracetamol', 'ivermectin', 'permethrin', 'minoxidil', 'prednisolon', 'methylprednisolon', 'betamethason', 'clobetasol', 'mometason', 'hydrocortison', 'tacrolimus', 'mupirocin', 'benzoyl', 'salicylic', 'terbinafin', 'pantoprazol', 'omeprazol'];
/** Whether the check knows what is in a line: a generic, a drug group, "no drug to check", or a name it recognises. */
export const canCheck = (m: Med) => !!(m.generic?.trim() || m.allergyClass?.trim() || m.noAllergyGroup || brandGeneric(m.name) || starts(m.name, KNOWN) || starts(m.name, PLAIN));
/** Allergies no medicine can clash with. Food stays in: egg, milk, soya and nut oils are in some medicines. */
const NOT_A_DRUG = /^(house ?)?(dust|dust mites?|mites?|pollens?|pets?|cats?|dogs?|animal|dander|smoke|cold|sunlight|perfumes?)( mites?| allergy| dander| hair)?$/i;
/** An allergy is written down that a medicine could matter to: not "None", "NKDA", "No known allergies", nor dust and pollen alone. */
export const hasAllergy = (allergies: string | null | undefined) => String(allergies ?? '').split(/[,;]/).some((x) => !/^\W*(none|nil|no|na|n\/a|nkd?a|no known( drug)? allerg(y|ies))?\W*$/i.test(x.trim()) && !NOT_A_DRUG.test(x.trim()));
/** The prescription as the check reads it, the same on the pad and on the server: each line with what the medicine list says of it, and
 *  the generic kept on the saved line when the list has none now. */
export const rxMeds = (lines: { name: string; medicineId?: string | null }[], catalog: any[], saved: any[] = []): Med[] => lines.map((i) => {
  const m = catalog.find((x) => i.medicineId && x.id === i.medicineId);
  const kept = saved.find((x) => x.generic && x.name === i.name && (x.medicineId ?? null) === (i.medicineId ?? null));
  return { name: i.name, generic: m?.generic || kept?.generic, allergyClass: m?.allergyClass, noAllergyGroup: m?.noAllergyGroup };
});
/** Every warning on the prescription, as sentences: allergy clashes, the same medicine twice, unsafe in pregnancy or breastfeeding, interactions. */
export function rxProblems(meds: Med[], p: Patient): Problem[] {
  const out: Problem[] = [];
  for (const m of meds) {
    const a = allergyHit(p.allergies, medText(m));
    if (a) out.push({ text: `${p.name} is allergic to ${a}: ${m.name}.`, serious: true });
    else if (hasAllergy(p.allergies) && !canCheck(m)) out.push({ text: `Allergy not checked for ${m.name}: no generic name or drug group is recorded.`, serious: true });
  }
  meds.forEach((m, k) => { const twin = meds.slice(0, k).find((x) => molecule(x) === molecule(m)); if (twin) out.push({ text: `${twin.name} and ${m.name} are the same medicine (${molecule(m)}).`, serious: false }); });
  if (p.pregnant) for (const m of meds) if (starts(medText(m), PREGNANCY_AVOID)) out.push({ text: `${p.name} is ${p.pregnant.toLowerCase()}: ${m.name} can harm the baby.`, serious: true });
  for (const [a, b, why] of INTERACTIONS) {
    const x = meds.find((m) => starts(medText(m), a)); const y = meds.find((m) => m !== x && starts(medText(m), b));
    if (x && y) out.push({ text: `${x.name} with ${y.name}: ${why}.`, serious: true });
  }
  return out.filter((x, k) => out.findIndex((y) => y.text === x.text) === k); // the same line twice is asked about once
}
export const rxWarnings = (meds: Med[], p: Patient): string[] => rxProblems(meds, p).map((x) => x.text);
/** A reason the doctor gave to prescribe despite warnings; kept in the consultation's data.overrides, never printed. */
export type Override = { at: string; warnings: string[]; reason: string };
/** The serious warnings that still have no reason given. */
export const needsReason = (problems: Problem[], overrides: unknown): string[] => {
  const given = (Array.isArray(overrides) ? overrides : []).filter((o: any) => Array.isArray(o?.warnings) && String(o?.reason ?? '').trim());
  return problems.filter((x) => x.serious && !given.some((o: any) => o.warnings.includes(x.text))).map((x) => x.text);
};
/** "Pregnant" or "Breastfeeding" when the patient's history chips say so. */
export const pregnancyFlag = (history: any): string | null => (history?.conditions ?? []).map((x: any) => x?.name).find((n: any) => /pregnan|breastfeed|lactat/i.test(String(n))) ?? null;
/** The name the warnings use: the patient's first name. */
export const firstName = (fullName: unknown) => String(fullName ?? '').split(' ')[0];
