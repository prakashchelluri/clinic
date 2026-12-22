// Settings › Printing: the prescription's paper and letterhead, and what the pharmacy bill carries in its header.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.PGLITE_DIR = './data/test-pglite-print';
process.env.UPLOAD_DIR = './data/test-uploads-print';
process.env.COOKIE_SECRET = 'test-secret';
rmSync(process.env.PGLITE_DIR, { recursive: true, force: true });
rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });

const { migrate, applyRls } = await import('../src/db/index.js');
const { seedIfEmpty } = await import('../src/db/seed.js');
const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;
async function as(email: string) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'demo1234', tenant: 'sahitya' } });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = r.cookies.find((c) => c.name === 'cc_session')!.value;
  return (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => app.inject({ method, url: '/api' + url, payload: payload as any, cookies: { cc_session: cookie } }).then((res) => ({ status: res.statusCode, body: res.json() as any }));
}

before(async () => { await migrate(); await applyRls(); await seedIfEmpty(); app = await buildApp(); });
after(async () => { await app.close(); });

const rx = { size: 'A4', head: 'image', margins: { top: 42, bottom: 28, left: 12, right: 12 }, show: { doctor: true, signature: true, contact: true, address: false } };

test('the paper is checked, saved beside the other print settings, and the letterhead only comes by upload', async () => {
  const owner = await as('owner@demo.clinic'); const reception = await as('reception@demo.clinic');
  const before = (await owner('GET', '/config')).body.tenant.settings.print;
  const save = (v: unknown) => owner('PATCH', '/admin/clinic', { settings: { print: { paper: { rx: v } } } });
  assert.equal((await save(rx)).status, 200);
  assert.equal((await save({ ...rx, size: 'A3' })).status, 400);
  assert.equal((await save({ ...rx, margins: { ...rx.margins, left: 90 } })).status, 400);
  assert.equal((await save({ ...rx, imageUrl: 'https://elsewhere.example/x.png' })).status, 400);

  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.equal((await reception('POST', '/admin/clinic/letterhead/rx', { mime: 'image/png', dataBase64: png })).status, 403);
  const up = await owner('POST', '/admin/clinic/letterhead/rx', { mime: 'image/png', dataBase64: png });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const path = new URL(up.body.imageUrl).pathname;
  assert.equal((await app.inject({ url: path })).statusCode, 200);

  await save({ ...rx, head: 'preprinted' }); // saving the form keeps the picture
  const after = (await owner('GET', '/config')).body.tenant.settings.print;
  assert.equal(after.paper.rx.imageUrl, up.body.imageUrl); assert.equal(after.paper.rx.head, 'preprinted');
  assert.equal(after.address, before.address); assert.equal(after.footer, before.footer);

  await owner('DELETE', '/admin/clinic/letterhead/rx');
  assert.equal((await app.inject({ url: path })).statusCode, 404);
});


const { docPaper, pageHtml, headHtml } = await import('../web/src/paperHtml.js');

test('invoice and small bill formats: checked, saved apart from the prescription, each with its own letterhead', async () => {
  const owner = await as('owner@demo.clinic');
  const save = (paper: unknown) => owner('PATCH', '/admin/clinic', { settings: { print: { paper } } });
  const bill = { ...docPaper({}, 'bill'), size: '80mm' };
  assert.equal((await save({ bill })).status, 200);
  assert.equal((await save({ invoice: { ...docPaper({}, 'invoice'), size: '80mm' } })).status, 400);
  assert.equal((await save({ bill: { ...bill, head: 'preprinted' } })).status, 400, 'a roll has no letterhead');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const up = await owner('POST', '/admin/clinic/letterhead/invoice', { mime: 'image/png', dataBase64: png });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal((await app.inject({ url: new URL(up.body.imageUrl).pathname })).statusCode, 200);
  const paper = (await owner('GET', '/config')).body.tenant.settings.print.paper;
  assert.equal(paper.bill.size, '80mm'); assert.equal(paper.invoice.imageUrl, up.body.imageUrl); assert.ok(paper.rx, 'the prescription setup is kept');
});

test('the page frame: untouched clinics print as before, rolls get no page size, a letterhead keeps the legal numbers', () => {
  const print = { address: 'Main Road', logoUrl: '/x.png' };
  assert.ok(!pageHtml(docPaper({}, 'invoice'), 't', '', 'body').includes('@page'));
  const roll = pageHtml(docPaper({ paper: { bill: { size: '58mm' } } }, 'bill'), 't', '', 'body');
  assert.ok(roll.includes('width:48mm') && !roll.includes('@page{size'));
  const own = docPaper({ paper: { invoice: { size: 'A4', head: 'image', imageUrl: '/lh.png' } } }, 'invoice');
  const html = pageHtml(own, 't', '', 'body');
  assert.ok(html.includes('size:A4;margin:0') && html.includes('class="lh" src="/lh.png"') && html.includes('height:42mm'));
  const head = headHtml(own, 'Clinic', print, ['GSTIN X', 'DL Y']);
  assert.ok(head.includes('GSTIN X · DL Y') && !head.includes('Main Road') && !head.includes('<img'));
  assert.ok(headHtml(docPaper({}, 'bill'), 'Clinic', print).includes('Main Road'));
});
