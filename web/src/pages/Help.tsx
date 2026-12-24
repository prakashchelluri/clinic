import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router';
import { can } from '../App';
import { Chip, Icon, PageHeader, Filter } from '../ui';

type Guide = 'reception' | 'doctor' | 'junior' | 'pharmacy' | 'owner';
const GUIDES: [Guide, string][] = [['reception', 'Reception'], ['doctor', 'Doctor'], ['junior', 'Junior doctor'], ['pharmacy', 'Pharmacy'], ['owner', 'Owner']];

/** Opening Help from a page lands on the part of the guide about that page. */
const CONTEXT: Record<string, { guide: Guide; anchor: string }> = {
  queue: { guide: 'reception', anchor: 'frontdesk' }, tests: { guide: 'reception', anchor: 'tests' }, patients: { guide: 'reception', anchor: 'patients' }, worklist: { guide: 'reception', anchor: 'procedures' },
  followups: { guide: 'reception', anchor: 'followups' }, reports: { guide: 'reception', anchor: 'endofday' }, calendar: { guide: 'reception', anchor: 'booking' }, bookings: { guide: 'reception', anchor: 'booking' },
  today: { guide: 'doctor', anchor: 'doctor-day' }, encounter: { guide: 'doctor', anchor: 'doctor-day' }, pharmacy: { guide: 'pharmacy', anchor: 'pharmacy-day' }, settings: { guide: 'owner', anchor: 'owner-settings' },
};
/** The Calendar is everyone's home page, so Help from there opens your own part. */
const HOME: Record<Guide, string> = { reception: 'frontdesk', doctor: 'doctor-day', junior: 'junior-day', pharmacy: 'pharmacy-day', owner: 'owner-reports' };

/* ---------- small building blocks ---------- */
const WHO = { reception: 'bg-clay-soft text-clay', junior: 'bg-sky-soft text-sky', doctor: 'bg-sage-soft text-sage', pharmacy: 'bg-amber-soft text-amber', patient: 'bg-ink/8 text-ink-2', owner: 'bg-ink text-white' } as const;
const WHO_NAME = { reception: 'Reception', junior: 'Junior doctor', doctor: 'Doctor', pharmacy: 'Pharmacy', patient: 'Patient', owner: 'Owner' } as const;
type Who = keyof typeof WHO;

function Step({ n, who, title, children }: { n?: number; who: Who; title: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 basis-[150px] flex-col gap-1.5 rounded-2xl border border-line bg-surface/80 p-3">
      <div className="flex items-center gap-2">{n !== undefined && <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-white">{n}</span>}<span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${WHO[who]}`}>{WHO_NAME[who]}</span></div>
      <div className="text-sm font-semibold leading-snug">{title}</div>
      {children && <div className="text-xs leading-relaxed text-ink-2">{children}</div>}
    </div>
  );
}
const Arrow = () => <span aria-hidden className="grid shrink-0 place-items-center text-lg text-muted md:px-0.5"><span className="md:hidden">↓</span><span className="hidden md:inline">→</span></span>;
/** A diagram: steps in a row on a wide screen, a column on a phone. */
function Flow({ label, children }: { label: string; children: ReactNode[] }) {
  return <figure className="my-4 rounded-3xl bg-surface/50 p-3 md:p-4" aria-label={label}><div className="flex flex-col items-stretch gap-1 md:flex-row md:flex-wrap md:items-stretch">{children.flatMap((c, i) => (i ? [<Arrow key={`a${i}`} />, c] : [c]))}</div><figcaption className="mt-2 text-xs text-muted">{label}</figcaption></figure>;
}
const H2 = ({ id, children }: { id: string; children: ReactNode }) => <h2 id={id} className="serif mt-10 scroll-mt-24 text-2xl first:mt-0">{children}</h2>;
const H3 = ({ children }: { children: ReactNode }) => <h3 className="mb-1.5 mt-6 text-md font-semibold">{children}</h3>;
const P = ({ children }: { children: ReactNode }) => <p className="my-2 text-base leading-relaxed text-ink-2">{children}</p>;
const Steps = ({ children }: { children: ReactNode[] }) => <ol className="my-3 space-y-2">{children.map((c, i) => <li key={i} className="flex gap-3 text-base leading-relaxed text-ink-2"><span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-white">{i + 1}</span><span className="min-w-0 flex-1">{c}</span></li>)}</ol>;
const Tip = ({ children }: { children: ReactNode }) => <div className="my-3 rounded-2xl bg-sage-soft px-4 py-3 text-sm leading-relaxed text-sage" role="note"><b>Good to know. </b>{children}</div>;
const Warn = ({ children }: { children: ReactNode }) => <div className="my-3 rounded-2xl bg-amber-soft px-4 py-3 text-sm leading-relaxed text-amber" role="note"><b>Careful. </b>{children}</div>;
const Btn = ({ children }: { children: ReactNode }) => <span className="whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 text-sm font-semibold text-ink">{children}</span>;
function Table({ head, rows }: { head: [string, string]; rows: [ReactNode, ReactNode][] }) {
  return <div className="my-3 overflow-hidden rounded-2xl border border-line bg-surface/70"><table className="w-full text-sm"><thead><tr className="bg-ink/5 text-left text-xs uppercase tracking-wider text-muted"><th className="w-[34%] px-3 py-2">{head[0]}</th><th className="px-3 py-2">{head[1]}</th></tr></thead><tbody>{rows.map(([a, b], i) => <tr key={i} className="border-t border-line/60 align-top"><td className="px-3 py-2 font-semibold">{a}</td><td className="px-3 py-2 leading-relaxed text-ink-2">{b}</td></tr>)}</tbody></table></div>;
}

/* ---------- the guides ---------- */
function Overview() {
  return (<>
    <H2 id="journey">A patient's day in one picture</H2>
    <P>Every patient follows the same road. Each box says who does that step. If you only read one thing, read this.</P>
    <Flow label="From the first call to the follow-up. Reception does steps 1, 2, 3 and 6.">
      <Step n={1} who="reception" title="Booking or walk-in">The patient is booked on the Calendar, or just walks in. A walk-in needs no booking.</Step>
      <Step n={2} who="reception" title="Check-in">Pick the visit type, note the complaints, take the consultation fee. The patient gets a token.</Step>
      <Step n={3} who="reception" title="Waiting">The patient waits. When the room is free, tap <b>Send in</b> beside the Calendar.</Step>
      <Step n={4} who="junior" title="Screening">Yes / No questions for the complaint, and the medical history.</Step>
      <Step n={5} who="doctor" title="Consultation">The doctor sees what was found, confirms, prescribes and plans.</Step>
      <Step n={6} who="reception" title="Post-consultation">Open the patient&rsquo;s name. Print the test slip, make the estimate, book the next visit, collect payment.</Step>
    </Flow>
    <P>After that the patient goes on to one or more of these:</P>
    <Flow label="What happens after the consultation.">
      <Step who="pharmacy" title="Pharmacy counter">The prescription is waiting. Medicines are paid for here.</Step>
      <Step who="reception" title="Tests">Reports come back later as photos. The doctor reviews, you tell the patient.</Step>
      <Step who="reception" title="Procedure">The patient agrees the estimate. Then you book sessions and collect payment.</Step>
      <Step who="reception" title="Follow-up">If the patient does not come back, you call from the Follow-ups page.</Step>
    </Flow>

    <H2 id="money">Where money is taken</H2>
    <P>Reception collects everything except medicines. <b>Collect payment</b> is at the bottom of every patient&rsquo;s drawer.</P>
    <div className="my-4 grid gap-3 md:grid-cols-3">
      <div className="rounded-2xl border border-line bg-surface/80 p-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Consultation fee</div><div className="font-semibold">At check-in</div><div className="mt-1 text-sm text-ink-2">Reception, on the Check-in screen. Cash, UPI or card. A free or waived visit takes nothing.</div></div>
      <div className="rounded-2xl border border-line bg-surface/80 p-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Medicines</div><div className="font-semibold">At the pharmacy counter</div><div className="mt-1 text-sm text-ink-2">The pharmacist bills the prescription and takes the money. Reception does not.</div></div>
      <div className="rounded-2xl border border-line bg-surface/80 p-4"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Procedures and tests</div><div className="font-semibold">From the patient&rsquo;s drawer</div><div className="mt-1 text-sm text-ink-2">A procedure is collected once the patient agrees the estimate: all of it, or a part now and the rest later. Tests done at the clinic are collected the same way.</div></div>
    </div>

    <H2 id="words">Words you will see</H2>
    <Table head={['Word', 'What it means']} rows={[
      ['Action bar', 'The column beside the Calendar: Send in, Post-consultation and Tasks.'],
      ['Drawer', 'The panel that opens on the right when you tap a patient. Everything you can do for them is there, in any order.'],
      ['Post-consultation', 'Patients the doctor has finished with, who still need something from reception.'],
      ['Estimate', 'The price of a procedure on paper or WhatsApp, for the patient to agree before any session is booked.'],
      ['Advised / Started / Paid', 'A procedure plan moves through these. Advised: the doctor suggested it. Started: invoiced or a session done. Paid: every session is paid for.'],
      ['Course', 'A procedure over several sessions, for example 6 chemical peels, at the standard price, a custom price the doctor sets on the Rx pad, or a clinic package price.'],
      ['Procedure form', 'What is recorded at each session of a procedure (Before, During, After) and the products it uses. The owner sets it up once under Settings › Procedures & packages › Form. The doctor fills it from Open form; fields marked * must be filled before Mark done.'],
      ['Procedure · No bill', 'A card on the pharmacy Counter: products a procedure session asked for. The pharmacist issues them from stock with no bill, because the procedure price covers them.'],
      ['Advance', 'The patient\'s money not yet used on an invoice: paid more than was due, or what came back when unused sessions were cancelled. It comes off the next invoice (Use advance is ticked), or Refund gives it back.'],
      ['Test order', 'The tests the doctor asked for in one visit. The doctor reviews the order once, when every report is in.'],
      ['Completed', 'The doctor has reviewed the results, in the consultation or from Test reports. The desk can still add a report to it afterwards.'],
      ['Needs extra care', 'A flag with a written reason, shown beside the patient’s name. Read the reason before you speak to them.'],
      ['Waive', 'Take no fee for a visit, with a reason. Only some people may do this.'],
      ['EMI awaiting settlement', 'The lender approved the payment, but its money has not reached the bank yet.'],
      ['Cash drawer', 'The cash box. At the end of the day the cash counted should match what the app expects.'],
    ]} />
  </>);
}

function Reception() {
  return (<>
    <H2 id="frontdesk">The Calendar</H2>
    <P>This is your home page. The Calendar shows the day hour by hour. The <b>action bar</b> on the right shows who needs you now. <b>Tap a name anywhere and the patient&rsquo;s drawer opens.</b></P>
    <Table head={['Action bar', 'What is in it']} rows={[
      ['Send in', <>The next patient for each doctor, and how long they have waited. Tap <Btn>Send in</Btn> when the room is free. If it says <b>Room full</b>, wait until someone comes out.</>],
      ['Queue', <>Everyone waiting, in order. From here you can send in someone else, tap <Btn>Make next</Btn>, or send a patient for screening.</>],
      ['Post-consultation', 'Patients the doctor has finished with, longest wait first. A name leaves the list when nothing is pending for them.'],
      ['Reports pending', 'Patients who went for tests. Tap the line to open the list and search by name or phone.'],
      ['Tasks', 'Anything else for today, with a short reason: a procedure due, a report that came in, a payment due, sessions to send for approval.'],
    ]} />
    <Tip>Sent in the wrong patient? Tap <b>Undo</b> in the message at the bottom of the screen.</Tip>

    <H2 id="drawer">The patient&rsquo;s drawer</H2>
    <P>Each line has its own button. Do them in any order; you never have to finish one before another. What you see depends on where the patient is:</P>
    <Table head={['Patient is', 'What you can do']} rows={[
      ['Booked', <>The large button checks them in and collects the fee. <Btn>More</Btn> has Send reminder, Move to another time, Mark no show and Cancel booking.</>],
      ['Waiting', <>Send in, change the doctor, or print the fee receipt. <Btn>More</Btn> sends them for screening, or marks <b>Left without consultation</b>.</>],
      ['With doctor', 'Nothing to do until the doctor finishes. You can still collect a payment.'],
      ['Seen', 'Procedures, tests, the review visit and the prescription. See Post-consultation below.'],
      ['Away for reports', <><Btn>Upload</Btn> each report when it arrives, <Btn>View</Btn> one already added, and <Btn>Check in</Btn> when the patient is back. Coming back with reports is free.</>],
    ]} />
    <P><Btn>Collect payment</Btn> and <Btn>Profile</Btn> are always at the bottom.</P>

    <H2 id="checkin">Check in a patient</H2>
    <Steps>{[
      <>Tap <Btn>Check in</Btn> at the top left, or press F2. For someone who was booked, tap their name on the Calendar, then the large check-in button.</>,
      <>Find the patient by phone, name or ID. For someone new, type the name, a 10-digit phone, age and sex. Families often share a phone, so check the name and age.</>,
      <>Pick the <b>visit type</b>. The app suggests the right one. For example General / New, Renewal (free within 15 days of a paid visit), Free (procedure follow-up), Emergency, RMP/PMP card, Online.</>,
      <>Tap the patient&rsquo;s <b>complaints</b> (Rashes, Itching, Hair fall and so on). This sets up the questions the junior doctor will ask. Enter weight and the other readings if the screen asks.</>,
      <>Choose how they pay: Cash, UPI or Card. The amount is filled in. Tap <Btn>Check in · collect ₹&hellip;</Btn>. Give the patient their token number.</>,
    ]}</Steps>
    <Tip>If the fee is ₹0 (a free review), the screen says &ldquo;Nothing to collect&rdquo;. Only people with permission can waive a fee, and they must type a reason.</Tip>
    <Warn>A free review is allowed <b>once</b> after a paid consultation. If a second one is refused, the screen says so. Choose the paid consultation, or ask the owner to allow one more (the owner types a reason).</Warn>
    <Warn>If you see an amber <b>Needs extra care</b> chip next to a name, read the reason under it before you talk to the patient or their family.</Warn>

    <H2 id="checkout">Post-consultation: after the doctor</H2>
    <P>When the doctor finishes, the patient&rsquo;s name appears under <b>Post-consultation</b>. Tap it. The drawer shows only what this patient needs, in any order.</P>
    <Table head={['Line', 'What to do']} rows={[
      ['Procedure, no estimate yet', <>Tap <Btn>Make estimate</Btn>, then print it or send it on WhatsApp.</>],
      ['Procedure, estimate given', <>Tap <Btn>Patient agreed</Btn>, or <Btn>Declined</Btn> with a reason.</>],
      ['Procedure, agreed', <>Tap <Btn>Book session 1</Btn> to pick the day, and <Btn>Collect &#8377;&hellip;</Btn> to take the money. Either can come first.</>],
      ['Tests advised', <>Tap <Btn>Print slip</Btn> and explain the tests. This marks them explained, and the patient moves to Reports pending. To charge for tests, use <Btn>Collect payment</Btn>.</>],
      ['Review', <>Tap <Btn>Book visit</Btn>. The doctor&rsquo;s date is filled in.</>],
      ['Prescription', <>Already sent to the pharmacy. <Btn>Print</Btn> gives a paper copy.</>],
    ]} />
    <P>If the patient will not do something today, open the <Btn>&hellip;</Btn> menu on that line. <b>Not today</b> puts them on Follow-ups to be called in 3 days, a week or a month. <b>Patient declined</b> takes it off the list and stays in their record.</P>
    <Tip>The visit closes by itself: once every line is done, booked, declined or set for later, the name leaves the list. If a patient left early, the owner can use <b>Close visit with a reason</b> in the drawer.</Tip>

    <H2 id="tests">Test reports</H2>
    <P>Tests are ordered together as one <b>order</b>. The doctor reviews the order once, when <b>every</b> report is in. A slow test, like a biopsy, is kept as its own order so it does not hold the others back.</P>
    <Flow label="Life of a test order. The patient never needs a login: you add the photo.">
      <Step n={1} who="doctor" title="Doctor orders tests">They appear in the patient&rsquo;s drawer as Tests advised.</Step>
      <Step n={2} who="reception" title="Print slip">Explain the tests. The patient goes to the lab and moves to Reports pending.</Step>
      <Step n={3} who="reception" title="Upload each report">In the patient&rsquo;s drawer or on Test reports, add a photo, a file or the values. Send to the doctor.</Step>
      <Step n={4} who="doctor" title="Doctor reviews">When all results are in, or earlier if the desk sends the received ones.</Step>
      <Step n={5} who="doctor" title="Review in the consultation">Keep open for the rest, or Complete, is the review. Nothing more for the desk.</Step>
    </Flow>
    <Steps>{[
      <>Open <b>Test reports</b>. One list shows every order; the chips above it filter by status: <Btn>Awaiting results</Btn>, <Btn>Awaiting review</Btn> and <Btn>Completed</Btn> (the last 30 days).</>,
      <>Tap a row: the order opens on the right. Under each test, tap <Btn>Add result</Btn>. Take a clear photo of each page, choose a file, or type the values. Then <Btn>Save and send to the doctor</Btn>.</>,
      <>If the lab has not sent a report and you phoned them, tap <Btn>Called the lab</Btn> so the next person knows.</>,
      <>Once the doctor has reviewed, the order is <b>Completed</b>. If the patient brings a report later (the doctor may have seen the paper copy), open the order and tap <Btn>Add result</Btn> or <Btn>Add file</Btn> under the test.</>,
    ]}</Steps>
    <Warn>You cannot mark a result as told before the doctor has reviewed it. If the doctor chose &ldquo;I will call&rdquo;, only the doctor can close it.</Warn>

    <H2 id="procedures">Procedures: price, advance, sessions</H2>
    <Flow label="A procedure course from advice to the last session.">
      <Step n={1} who="doctor" title="Advised">The doctor suggests the procedure.</Step>
      <Step n={2} who="reception" title="Estimate">Print it or send it on WhatsApp. It is valid for 7, 15 or 30 days. The patient agrees or declines.</Step>
      <Step n={3} who="reception" title="Payment">Collect bills the whole treatment once, for example 6 sessions in one line. The patient pays any part now and the rest over the months.</Step>
      <Step n={4} who="reception" title="Sessions">Sessions only use up the treatment: nothing more is billed. A treatment not paid for yet is invoiced whole when its first session is marked done.</Step>
    </Flow>
    <Steps>{[
      <>Tap <Btn>Make estimate</Btn> in the patient&rsquo;s drawer, or open the procedure from the Treatment plans list. The price comes from the price list; nobody types a price. If the clinic has a <b>package</b> (a fixed price for a number of sessions), tap it.</>,
      <>Choose how long it is valid and tap <Btn>Generate estimate</Btn> to print it, or <Btn>Send on WhatsApp</Btn>. It never shows consultation or medicine prices. An estimate for a package keeps that price when the patient pays.</>,
      <>When the patient says yes, tap <Btn>Patient agreed</Btn>, choose how they agreed, and confirm the price. Now you can book sessions and collect.</>,
      <>Tap <Btn>Collect &#8377;&hellip;</Btn>, on the treatment, on the session, or on Bills &amp; payments. The invoice is made for you, with the treatment as one line for all its sessions. Take what the patient pays now; the rest stays due on the patient.</>,
      <>A discount is given on that screen, never on the price (see Taking a payment).</>,
    ]}</Steps>
    <Tip>If the patient stops, <b>Cancel</b> the procedure on the patient&rsquo;s Procedures. The sessions not done come off the bill, and money paid for them is kept as the patient&rsquo;s advance. <Btn>Refund</Btn> on Bills &amp; payments gives it back.</Tip>
    <P>The <b>Procedures</b> page has two tabs. <b>Sessions</b> shows a day by the hour; switch to <b>Week</b> to see a week, with the status of every session. Hours with no doctor show as a break or as <b>Unavailable</b>. <b>Treatment plans</b> lists every plan and where it stands.</P>
    <P>Every session has a doctor, and the doctor approves every session. A session the doctor books for themselves is approved at once. Any other booking is <b>Not sent</b>. The Procedures menu, the <b>Week</b> button and the desk&rsquo;s action bar show how many are waiting. Each week, open <b>Sessions</b>, switch to <b>Week</b>, check the week and press <Btn>Send for doctor approval</Btn>. This holds for the current week too: a booking in it waits as <b>Not sent</b> until the week is sent. Each doctor sees only their own sessions under <b>Needs your attention</b> and can approve, move or send them back with a note. The patient gets the reminder only after approval. Once a week has been sent, a new booking in it still waits as <b>Not sent</b> and the button shows again to send it; moving a session or changing its doctor goes to the doctor straight away.</P>
    <P>To put a second doctor on a session as supervisor, open the session in the week and use <Btn>Change doctor</Btn> then <b>Supervised by</b>.</P>

    <H2 id="payments">Bills &amp; payments</H2>
    <P>Payments belong to the patient, not to a procedure. The patient&rsquo;s Bills &amp; payments tab shows Billed, Discount, Refunded, Paid and Due; tap one to see only those invoices. Treatments not invoiced yet come next, then the invoices. Every row adds up: billed, less discount and refunds, is what was paid and what is due. Money held as advance and money given back are listed below. The buttons:</P>
    <Table head={['Button', 'What it does']} rows={[
      ['Collect', 'Takes the money for that treatment or invoice. The invoice is made in the same step.'],
      ['Record payment', 'One invoice for everything ticked: treatments the doctor advised (each once, as a whole), items from the price list, and invoices still due. Take a payment now, part, or nothing.'],
      ['Pay what is due or keep on account', 'A link inside Record payment, for money that is not for one item. It clears the oldest dues first; whatever is left becomes the advance.'],
      ['Refund advance', 'Shown when the patient has an advance. Gives money back from the patient\'s advance, with a reason. Owner or admin only (or someone the owner allowed).'],
    ]} />
    <Steps>{[
      <>Open <b>Patients</b>, find the patient, and tap <Btn>Record payment</Btn>. Everything due is listed and ticked; the doctor&rsquo;s treatments not invoiced yet are listed unticked.</>,
      <>To bill something new, pick it from <b>+ Add an item from the price list</b>.</>,
      <>A <b>discount</b> goes on a line or on the whole bill (Extra discount). Each has a <b>%</b> / <b>₹</b> switch. Say why. Consultation fees take no discount.</>,
      <>Within the clinic&rsquo;s discount limit it applies at once. Above it (or if you may not give discounts) the button says <Btn>Send discount for approval</Btn>: you can take the discounted amount now, and the rest waits. The owner sees it on Today under Needs your attention; if the owner says no, the difference becomes due.</>,
      <>Each payment is one line: a method and an amount. To <b>split</b> (say cash and UPI), tap <b>Split: add another method</b>. Less than the bill leaves a balance due; tap <b>Patient pays later</b> to only save the bill.</>,
      <>For <b>EMI</b> type the lender and the approval code. EMI counts as paid at once, but it is listed under &ldquo;EMI awaiting settlement&rdquo; (Reports page) until the bank credit arrives. Then tap <Btn>Bank credit arrived</Btn> and enter the fee the lender kept.</>,
      <>Under <b>Invoices</b>, the &hellip; menu on a paid row has <Btn>Print receipt</Btn>.</>,
    ]}</Steps>
    <Warn>A payment cannot be edited. A mistake is put right by a <b>refund</b>, which only the owner or admin can do (or someone the owner has allowed). The same menu has Cancel invoice (unpaid only) and Leave out of tax reports. Each asks for a reason and is logged.</Warn>

    <H2 id="followups">Follow-ups: who to call</H2>
    <P>Open <b>Follow-ups</b> each morning. It has four lists. Every row shows how many calls have been made and what happened last.</P>
    <Table head={['List', 'Who is in it']} rows={[
      ['Reviews due', 'The doctor asked to see them again.'],
      ['No-show', 'Booked and did not come, for a visit or a procedure session. A booking whose day has passed with no check-in is marked "No-show" by itself the next day.'],
      ['Procedures to schedule', 'Sessions are paid for, but none is booked.'],
      ['Advised, not started', 'The doctor advised a procedure and nothing is paid or booked yet.'],
    ]} />
    <Steps>{[
      <>Tap <Btn>Call</Btn> to dial from a phone, or phone from your desk.</>,
      <>Tap <Btn>Call outcome</Btn> on the row (rows start as <b>Not called yet</b>) and choose what happened: <b>Will visit</b> (then <Btn>Book appointment</Btn>), <b>Mark as no answer</b>, <b>Call later</b> (choose a date), or <b>Close with a reason</b> (Declined, Treated elsewhere, Moved away, Wrong number). Rows past their due date show <b>N days overdue</b>. Patients can be set to <b>Don&rsquo;t send WhatsApp messages</b>, and each has a <b>Preferred message language</b>. A session's confirm call also has <b>Confirmed</b>, <b>Wants another day</b> and <b>Not coming</b>.</>,
      <>On <b>Mark as no answer</b> you can tick &ldquo;Send a short message with the clinic number&rdquo;. A Sunday date asks you to confirm.</>,
    ]}</Steps>
    <Tip>Booking and closing with a reason take the patient off the list; the reason stays in the patient's history. Call later puts them at the bottom until that day.</Tip>

    <H2 id="patients">Patients and their profile</H2>
    <P>Search by name, phone or patient ID. Each result shows age, last visit and the main problem, so two people with the same name can be told apart. Families may share one phone number: pick the right person.</P>
    <Table head={['On the profile', 'What it is for']} rows={[
      ['Chips beside the name', 'VIP, Family and friends, and amber Needs extra care. Hover (or read the banner) for the reason.'],
      ['Filter tabs', 'All, Visits, Procedures, Payments, Reports and Missed. Missed lists missed visits and sessions with every call made, in case the patient later says nobody told them.'],
      ['Treatment plans and Bills', 'Each treatment plan, what is paid ahead, and every bill with its totals.'],
    ]} />
    <P>Only the doctor or owner can set a flag. You can see all flags. Put anything else about the patient, such as whose phone it is, in Notes.</P>

    <H2 id="booking">Calendar and bookings</H2>
    <P>The <b>Calendar</b> shows each doctor&rsquo;s day hour by hour. Tap a free space, such as <b>+ 5 free</b>, then find or register the patient. Each doctor has their own colour. The key at the bottom shows what each icon means; tap one to see only those patients. To move or cancel a booking, tap the name and open <Btn>More</Btn>.</P>

    <H2 id="endofday">End of day</H2>
    <P>On <b>Reports</b>, switch to <Btn>End of day</Btn>. It is one page to read against the doctor&rsquo;s paper diary.</P>
    <Steps>{[
      <>Look at the money table: cash, UPI, card and EMI, split by consultation, procedure, pharmacy and other.</>,
      <>Count the cash drawer and type the amount. If it does not match, a box asks <b>why</b>.</>,
      <>Type the diary&rsquo;s count for each kind of visit. If one differs from the app, explain why.</>,
      <>Owner or admin taps <Btn>Close the day</Btn>. The day is then locked: no new payments can be added to it.</>,
    ]}</Steps>
  </>);
}

function Doctor() {
  return (<>
    <H2 id="doctor-day">The doctor&rsquo;s day: about six minutes a patient</H2>
    <P>Typing is done at the desk and by the junior doctor. You confirm.</P>
    <Steps>{[
      <>Open the <b>Calendar</b>. Patients waiting are listed. Open the next one.</>,
      <>The <b>screening card</b> (top left) lists only what was found: the Yes answers and the history. Everything answered No is one grey line.</>,
      <>Under <b>Suggested</b>, tap the sets for the complaint, one tap each: medicines, advice, findings, tests. Nothing is added twice. A set marked &ldquo;auto&rdquo; is added for you.</>,
      <>Choose the <b>diagnosis</b>. Each section has its own <b>Templates</b> and <b>Load previous</b>; a template adds only what is missing and leaves your choices alone.</>,
      <>Add tests as chips. A slow test (like a biopsy) goes into its own order, or tap the order icon to split one.</>,
      <>Plan the procedure or the review date, then <b>Complete</b>. The patient goes back to reception, under Post-consultation.</>,
    ]}</Steps>
    <Tip>Saved your own set? Use &ldquo;Save only the medicines / advice / tests&rdquo; at the bottom. It waits as a draft until the owner approves it.</Tip>
    <H3>Reviewing test results</H3>
    <P>On the <b>Calendar</b>, <b>Review</b> beside a result opens that consultation at Lab investigations, where the values and reports are. Change what the results call for, then <b>Keep open for the rest</b> (more reports to come) or <b>Complete</b>: that is the review. Complete with a result not added means you saw it another way, such as the paper report; the desk can add it later.</P>
  </>);
}

function Junior() {
  return (<>
    <H2 id="junior-day">The junior doctor: screening</H2>
    <Steps>{[
      <>Open the <b>Calendar</b>. Open the patient who is waiting.</>,
      <>For each complaint the patient gave at check-in, tap <b>Yes</b> or <b>No</b> on each question. A Yes may ask for one detail, such as how long.</>,
      <>Ask the <b>medical history</b> (diabetes, thyroid, blood pressure, allergy). This is asked once and kept on the patient; at later visits you only confirm it.</>,
      <>Your answers appear for the doctor as the screening card. You do not see prices anywhere.</>,
    ]}</Steps>
  </>);
}

function Pharmacy() {
  return (<>
    <H2 id="pharmacy-day">The pharmacy counter</H2>
    <P>The pharmacist takes the money for medicines. Reception does not.</P>
    <Steps>{[
      <>Open <b>Pharmacy</b>. Prescriptions that the doctor wrote today are waiting at the counter.</>,
      <>Open the prescription, check the items against what the patient wants, and bill it. Batches are chosen oldest-expiry first.</>,
      <>Take the payment. It can be split across cash, UPI and card.</>,
      <>For someone with no prescription, tap <Btn>Walk-in sale</Btn>.</>,
      <>If the patient brings something back, use returns on the bill. The refund is shown on the bill and in today&rsquo;s refunds.</>,
    ]}</Steps>
  </>);
}

function Owner() {
  return (<>
    <H2 id="owner-settings">Owner: Settings</H2>
    <Table head={['Settings tab', 'What it does']} rows={[
      ['Roles and access', 'Tick what each role can do. This is where you decide who may refund, give discounts, close the day, or see fees. Also set the one discount limit for the whole clinic: anything above it waits for your approval on Today.'],
      ['Templates', 'The ready-made sets doctors tap in the consultation: checklists, medicines, advice, findings, tests, procedures. Approve the drafts that doctors save.'],
      ['Procedures', 'Prices and sessions, and Packages: a procedure with sessions and one price, so reception can pick it instead of typing.'],
      ['Booking rules', 'Booking windows. Also the calendar text size for the whole clinic.'],
      ['Privacy & access', 'Where staff can work from, hidden phone numbers, how soon a quiet screen signs out.'],
    ]} />
    <Warn>Settings has a <b>Clear everything and load test data</b> button at the bottom of Settings, Clinic details. It deletes every patient, visit, bill and message in the clinic and loads sample data. Use it only on a test clinic. You must type RESET.</Warn>
    <H2 id="owner-reports">Owner: reports</H2>
    <P><b>Reports</b> shows a period you pick (today, last 7 or 30 days, a month, or your own dates) against the period before it. <b>Overview</b>: patients, new and returning, collected, still due, sessions done, waiting time and no-shows, visits per day and each doctor. <b>Visits</b>: visit types, booked against walk-in, busiest day and hour. <b>Patients</b>: men and women, age, area, how often they came. <b>Clinical</b>: top diagnoses, medicines, tests and procedures. Pick a doctor at the top to see only theirs; a doctor sees only their own. <b>Day</b> has the daily report and End of day. Each tab downloads as a CSV file. <b>Audit log</b> lists every change with who made it.</P>
  </>);
}

const TOC: Record<Guide, [string, string][]> = {
  reception: [['frontdesk', 'Calendar'], ['drawer', 'Patient drawer'], ['checkin', 'Check in'], ['checkout', 'Post-consultation'], ['tests', 'Test reports'], ['procedures', 'Procedures'], ['payments', 'Payments'], ['followups', 'Follow-ups'], ['patients', 'Patients'], ['booking', 'Booking'], ['endofday', 'End of day']],
  doctor: [['doctor-day', 'The consultation']], junior: [['junior-day', 'Screening']], pharmacy: [['pharmacy-day', 'Pharmacy counter']], owner: [['owner-settings', 'Settings'], ['owner-reports', 'Reports']],
};

const FAQ: [string, string][] = [
  ['A patient stays under Post-consultation', 'Something is still pending for them. Tap the name and look for a line with a button. If they will not do it today, use the … menu on that line: Not today, or Patient declined.'],
  ['Send in is grey', 'The doctor’s room is full. Send the next patient in when someone comes out.'],
  ['I cannot take a payment: the day is closed', 'The owner already closed today. Ask the owner. A mistake after closing is fixed by a refund.'],
  ['The screen refuses a second free review', 'One free review is allowed after a paid consultation. Choose the paid consultation, or ask the owner to allow one more.'],
  ['I cannot see prices', 'Your role does not have “See fees and payments”. This is on purpose for junior doctors. Ask the owner if you need it.'],
  ['I cannot find a patient', 'Try the phone digits. Families share phones, so you may see several people. Check the age. If they are truly new, register them.'],
  ['The patient says nobody called', 'Open the patient, then the Missed tab. Every call you or a colleague logged is listed with the date and result.'],
  ['I do not see a button the guide mentions', 'Buttons only show to roles that may use them. Ask the owner to check your role under Settings, Roles and access.'],
];

/** Plain-words guide to how the clinic runs, one place, reachable from any page in the menu under your name. */
export function Help() {
  const { perms } = useOutletContext<any>(); const nav = useNavigate(); const [sp] = useSearchParams();
  const from = (sp.get('from') ?? '').split('/')[0];
  const mine: Guide = perms.includes('*') || (can(perms, 'config.write') && !can(perms, 'visit.write')) ? 'owner' : can(perms, 'encounter.complete') ? 'doctor' : can(perms, 'visit.write') ? 'reception' : can(perms, 'encounter.intake') ? 'junior' : can(perms, 'pharmacy.read') ? 'pharmacy' : 'reception';
  const ctx = from === 'dashboard' ? { guide: mine, anchor: HOME[mine] } : CONTEXT[from];
  const [guide, setGuide] = useState<Guide>(ctx?.guide ?? mine);
  useEffect(() => { if (ctx?.anchor) setTimeout(() => document.getElementById(ctx.anchor)?.scrollIntoView({ block: 'start' }), 120); }, [ctx?.anchor, guide]);
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="max-w-4xl">
      <PageHeader title="How the clinic runs" subtitle="A simple guide. Read the picture first, then your own part.">
        <Filter<Guide> icon="user" label="Guide for" value={guide} onChange={setGuide} options={GUIDES.map(([v, l]) => ({ value: v, label: l }))} />
        <button className="btn no-print" onClick={() => window.print()}><Icon name="print" className="h-4 w-4" />Print</button>
      </PageHeader>
      <div className="no-print mb-6 flex flex-wrap items-center gap-1.5"><span className="mr-1 text-xs font-semibold uppercase tracking-wider text-muted">Jump to</span>
        {[['journey', 'The day in one picture'], ['money', 'Where money is taken'], ...TOC[guide], ['words', 'Words'], ['faq', 'If something looks wrong']].map(([id, l]) => <button key={id} className="toggle-opt !py-1 text-sm" onClick={() => go(id)}>{l}</button>)}</div>
      <article>
        <Overview />
        {guide === 'reception' && <Reception />}{guide === 'doctor' && <Doctor />}{guide === 'junior' && <Junior />}{guide === 'pharmacy' && <Pharmacy />}{guide === 'owner' && <Owner />}
        <H2 id="faq">If something looks wrong</H2>
        <div className="my-3 space-y-2">{FAQ.map(([q, a]) => <details key={q} className="rounded-2xl border border-line bg-surface/70 px-4 py-3"><summary className="cursor-pointer text-sm font-semibold">{q}</summary><p className="mt-2 text-sm leading-relaxed text-ink-2">{a}</p></details>)}</div>
        <div className="mt-8 text-xs text-muted">Still stuck? Tell the owner exactly what you tapped and what the screen said. <Chip>Tip</Chip> Open the menu under your name, top right on any page, and tap Help to come back here.</div>
      </article>
    </div>
  );
}
