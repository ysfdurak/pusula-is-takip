// Örnek veri ortak Yıldız Ev & Yaşam evreniyle tutarlı (kaynak ysfdurak.com/sablonlar/evren; kopya src/shared/evren/evren.json).
// Tarayıcı paketine 300 KB'lık evren girmesin diye adlar örnek veride yazılıdır; bu test evrendeki kişiyle aynı mı diye bakar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { DEMO_USERS, createSampleData } from '../../src/shared/sampleData.js';

const evren = JSON.parse(readFileSync(new URL('../../src/shared/evren/evren.json', import.meta.url), 'utf8'));
const KOD = { 'nihat@example.test': 'K-NBOZKURT', 'halil@example.test': 'K-HEKINCI', 'sevgi@example.test': 'K-SKARA', 'ozan@example.test': 'K-OKILINC' };

test('örnek ekip evrenin Gebze kişileri', () => {
  for (const u of DEMO_USERS) {
    const k = evren.kisiler.find((x) => x.kod === KOD[u.email]);
    assert.ok(k, u.email + ' evrende');
    assert.equal(u.name, k.ad);
    assert.equal(k.depo, 'GBZ');
  }
  const ornek = createSampleData(Date.parse('2026-12-18T09:00:00Z'));
  assert.equal(ornek.workspaces[0].name, evren.depolar.find((d) => d.kod === 'GBZ').ad);
});

// İngilizce örnek alanda kişi adları da İngilizcedir (kullanıcı kararı, 23 Aralık 2026).
test('İngilizce örnek veride Türkçe kişi adı kalmaz', async () => {
  const { translateSample } = await import('../../server/i18n.js');
  const { createSampleData, DEMO_USERS: kisiler } = await import('../../src/shared/sampleData.js');
  const { default: e } = await import('../../src/shared/evren/evren.json', { with: { type: 'json' } });
  const metin = JSON.stringify(translateSample('en', createSampleData()));
  assert.deepEqual(e.kisiler.map((k) => k.ad).filter((ad) => metin.includes(ad)), []);
  for (const k of kisiler) assert.ok(metin.includes(e.kisiler.find((x) => x.ad === k.name).ad_en), k.name);
});
