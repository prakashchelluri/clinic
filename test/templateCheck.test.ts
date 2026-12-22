import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { templateProblems } from '../web/src/templateCheck.js';
import { LAB_PARAMS } from '../src/lib/labs.js';

const test = (id: string, name: string, active = true, aliases: string[] = []) => ({ id, name, active, aliases, billedHere: true, pricePaise: null });
const catalog = { medicines: [{ id: 'a', name: 'Doxy', active: false }, { id: 'b', name: 'Cetirizine', active: true }], tests: [test('1', 'CBC'), test('2', 'LFT', false), test('3', 'Beta hCG', true, ['UPT'])], procedures: [{ id: 'p' }] };

describe('what a template holds against today’s lists', () => {
  it('flags inactive and removed medicines, not hand-typed ones', () => {
    const t = { kind: 'medicine', payload: { items: [{ name: 'Doxy', medicineId: 'a' }, { name: 'Gone', medicineId: 'z' }, { name: 'doxy' }, { name: 'My own syrup' }, { name: 'Cetirizine', medicineId: 'b' }] } };
    assert.deepEqual(templateProblems(t, catalog).map((p) => p.name + ':' + p.why), ['Doxy:inactive', 'Gone:removed', 'doxy:inactive']);
  });
  it('flags inactive and unlisted tests, and takes another name of a test', () => {
    const t = { kind: 'tests', payload: { tests: [{ name: 'cbc' }, { name: 'UPT' }, { name: 'LFT' }, { name: 'USG' }] } };
    assert.deepEqual(templateProblems(t, catalog).map((p) => p.name + ':' + p.why), ['LFT:inactive', 'USG:unlisted']);
  });
  it('covers a whole-pad template, procedures too, and judges nothing before the lists load', () => {
    const t = { prescription: [{ name: 'Doxy', medicineId: 'a' }], recommendations: [{ kind: 'investigation', notes: 'LFT' }, { kind: 'procedure', procedureId: 'x' }, { kind: 'followup' }] };
    assert.deepEqual(templateProblems(t, catalog).map((p) => p.type), ['medicine', 'test', 'procedure']);
    assert.deepEqual(templateProblems(t, {}), []);
  });
  it('starter templates only name tests a clinic is set up with', () => {
    const src = readFileSync(new URL('../src/db/demoPack.ts', import.meta.url), 'utf8') + readFileSync(new URL('../src/db/seed.ts', import.meta.url), 'utf8');
    const names = [...src.matchAll(/tests: \[(\{[^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/name: '([^']+)'/g)].map((x) => x[1]));
    const known = new Set([...LAB_PARAMS.map((p) => p.name), 'CBC', 'LFT', 'Lipid profile']);
    assert.ok(names.length > 8);
    assert.deepEqual(names.filter((n) => !known.has(n)), []);
  });
});
