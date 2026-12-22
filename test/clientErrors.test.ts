import test from 'node:test';
import assert from 'node:assert/strict';
import { scrub, scrubPage } from '../src/lib/scrub.js';

test('an error report carries no patient: quoted text, ids, phones, emails and query strings go', () => {
  const s = scrub(`Unexpected token "Ravi Kumar" at /api/patients/0b1c2d3e-1111-4222-8333-444455556666?q=Ravi for 9876543210 ravi@mail.com`);
  for (const bad of ['Ravi', '0b1c2d3e', '9876543210', 'mail.com']) assert.ok(!s.includes(bad), `${bad} in: ${s}`);
  assert.match(scrub("Cannot read properties of undefined (reading 'name')"), /reading 'name'/);
  assert.match(scrub('at Foo (http://localhost:3000/assets/index-abc.js:12:3456)'), /index-abc\.js:12:3456/);
  assert.equal(scrubPage('/patients/0b1c2d3e-1111-4222-8333-444455556666/visits?q=Ravi'), '/patients/:id/visits');
  assert.equal(scrubPage('/a/clinic/tok3n9'), '/a/clinic/:id');
});
