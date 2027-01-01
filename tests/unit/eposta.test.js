// E-posta biçim denetimi (1 Ocak 2027)
import test from 'node:test';
import assert from 'node:assert/strict';
import { epostaMi } from '../../src/shared/eposta.js';
import { normalizeState } from '../../src/shared/workspaceModel.js';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';

const ADMIN = 'deniz@x.test';
function kur() {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId: () => 'id' + ++n });
  const { id } = service.post(ADMIN, { action: 'create', name: 'Depo' });
  const uye = (email, ek = {}) => service.post(ADMIN, { action: 'member', id, email, name: 'Ali Kaya', department: '', role: 'editor', active: true, ...ek });
  return { data, id, uye };
}

test('geçerli ve geçersiz adresler', () => {
  for (const e of ['a@b.co', 'ali.kaya@depo.ornek.test', 'a+b@x-y.test', 'ş@ö.test', 'a@b..c', 'a@.b.c', 'x'.repeat(244) + '@depo.test']) assert.equal(epostaMi(e), true, e);
  for (const e of ['', null, undefined, 5, 'a', 'a@b', '@b.co', 'a@.co', 'a@b.', 'a b@c.co', 'a@b@c.co', 'x'.repeat(245) + '@depo.test']) assert.equal(epostaMi(e), false, String(e));
});

test('e-posta süresi', () => {
  const { uye } = kur();
  const uzun = '@.'.repeat(1500) + ' x';
  const bas = performance.now();
  assert.throws(() => uye(uzun), /geçerli e-posta/);
  assert.throws(() => normalizeState({ tasks: [{ assignee: uzun }] }));
  const ms = performance.now() - bas;
  assert.ok(ms < 300, `${Math.round(ms)} ms`);
});

test('adresi uzun kayıtlı üye düzenlenir ve pasife alınır; yenisi eklenemez', () => {
  const { data, id, uye } = kur();
  const eski = 'x'.repeat(260) + '@depo.test';
  data.members[id].push({ email: eski, name: 'Ali', department: '', role: 'editor', active: 1, mail_enabled: 1, notify_self: 0 });
  uye(eski, { originalEmail: eski, department: 'Sevkiyat', active: false });
  const k = data.members[id].find((m) => m.email === eski);
  assert.deepEqual([k.name, k.department, k.active], ['Ali Kaya', 'Sevkiyat', 0]);
  assert.throws(() => uye('y'.repeat(260) + '@depo.test'), /geçerli e-posta/);
});
