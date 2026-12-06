import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeBase64Url,
  matchMember,
  minutesDescription,
  parseMinutes,
  stashMinutesFromLocation,
  takePendingMinutes,
} from '../../src/lib/minutesImport.js';

const yuk = (o) => encodeBase64Url(JSON.stringify(o));
const ornek = {
  ad: 'Haftalık depo toplantısı',
  tarih: '2026-12-07',
  aksiyonlar: [
    { is: 'C koridorunu yeniden say', sorumlu: 'Can Öz', termin: '2026-12-11', durum: 'Açık' },
    { is: 'Rampa servis tarihini kesinleştir', sorumlu: 'Murat', termin: '2026-02-30', durum: 'Tamam' },
    { is: '', sorumlu: 'Boş' },
  ],
};

test('Türkçe karakterli tutanak çözülür, boş aksiyon ve geçersiz tarih ayıklanır', () => {
  const m = parseMinutes(yuk(ornek));
  assert.equal(m.meeting, 'Haftalık depo toplantısı');
  assert.equal(m.items.length, 2);
  assert.equal(m.items[0].owner, 'Can Öz');
  assert.equal(m.items[0].date, '2026-12-11');
  assert.equal(m.items[1].date, '');
  assert.equal(m.items[1].done, true);
});

test('bozuk, boş ya da aşırı uzun yük reddedilir', () => {
  assert.equal(parseMinutes(''), null);
  assert.equal(parseMinutes('%%%'), null);
  assert.equal(parseMinutes(yuk({ aksiyonlar: [] })), null);
  assert.equal(parseMinutes(yuk({ ad: 'x' })), null);
  assert.equal(parseMinutes('a'.repeat(20001)), null);
});

test('alanlar kırpılır, en fazla 30 aksiyon alınır, kontrol karakterleri silinir', () => {
  const m = parseMinutes(yuk({ aksiyonlar: Array.from({ length: 40 }, (_, i) => ({ is: 'İş\u0007 ' + i + 'x'.repeat(300) })) }));
  assert.equal(m.items.length, 30);
  assert.equal(m.items[0].title.length, 200);
  assert.ok(!m.items[0].title.includes('\u0007'));
});

test('sorumlu adı üyeyle eşleşir: tam ad, parantez, tek ilk ad; belirsizse boş', () => {
  const uyeler = [
    { name: 'Can Öz', email: 'can@x' },
    { name: 'Murat Demir', email: 'murat@x' },
    { name: 'Selin Aydın', email: 'selin@x' },
    { name: 'Selin Kara', email: 'selin.k@x' },
  ];
  assert.equal(matchMember('can öz', uyeler), 'can@x');
  assert.equal(matchMember('Murat Demir (A vardiya)', uyeler), 'murat@x');
  assert.equal(matchMember('Murat', uyeler), 'murat@x');
  assert.equal(matchMember('Selin', uyeler), '');
  assert.equal(matchMember('Ayşe', uyeler), '');
  assert.equal(matchMember('', uyeler), '');
});

test('iş tarifinde toplantı ve tutanaktaki sorumlu yazılır', () => {
  const t = minutesDescription({ meeting: 'Toplantı', meetingDate: '2026-12-07' }, { owner: 'Can Öz' });
  assert.match(t, /Toplantı, 07\.12\.2026/);
  assert.match(t, /Tutanaktaki sorumlu: Can Öz/);
});

test('adres # kısmı oturuma alınır, adresten silinir ve bir kez okunur', () => {
  const depo = new Map();
  const storage = { setItem: (k, v) => depo.set(k, v), getItem: (k) => depo.get(k) ?? null, removeItem: (k) => depo.delete(k) };
  let yeniAdres = null;
  const ok = stashMinutesFromLocation(
    { hash: '#tutanak=' + yuk(ornek), pathname: '/pusula-is-takip/', search: '?lang=tr' },
    storage,
    { replaceState: (_a, _b, u) => (yeniAdres = u) },
  );
  assert.equal(ok, true);
  assert.equal(yeniAdres, '/pusula-is-takip/?lang=tr');
  assert.equal(takePendingMinutes(storage).items.length, 2);
  assert.equal(takePendingMinutes(storage), null);
  assert.equal(stashMinutesFromLocation({ hash: '#baska', pathname: '/', search: '' }, storage, { replaceState() {} }), false);
});
