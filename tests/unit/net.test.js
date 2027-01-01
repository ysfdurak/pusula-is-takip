// Ortak sunucu çağrısı: ham tarayıcı iletisi yerine Türkçe ve yol gösterici ileti (ajan bulgusu 1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, hesabiTasi, HESAP_DEGISTI, NETWORK_ERROR_READ, NETWORK_ERROR_WRITE, BAD_RESPONSE } from '../../src/lib/net.js';

const failing = (msg) => async () => { throw new TypeError(msg); };

test('ağ hatası: Chrome/Safari/Firefox iletileri Türkçe iletiye çevrilir', async () => {
  for (const raw of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
    await assert.rejects(apiFetch('/api/workspace', undefined, { fetchImpl: failing(raw) }), (e) => e.network && e.message === NETWORK_ERROR_READ);
    await assert.rejects(apiFetch('/api/workspace', { method: 'POST' }, { fetchImpl: failing(raw) }), (e) => e.network && e.message === NETWORK_ERROR_WRITE);
  }
  assert.match(NETWORK_ERROR_WRITE, /kaydedilmedi/);
});

test('JSON olmayan yanıt (ters vekil HTML hata sayfası) anlaşılır iletiye çevrilir', async () => {
  const html = async () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
  await assert.rejects(apiFetch('/x', undefined, { fetchImpl: html }), (e) => e.badResponse && e.status === 502 && e.message === BAD_RESPONSE);
});

test('JSON yanıt: durum ve gövde çağırana olduğu gibi döner (401/409 ayrıca ele alınır)', async () => {
  const j = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const ok = await apiFetch('/x', undefined, { fetchImpl: j(200, { a: 1 }) });
  assert.equal(ok.res.status, 200); assert.deepEqual(ok.body, { a: 1 });
  const unauth = await apiFetch('/x', undefined, { fetchImpl: j(401, { error: 'Oturum açman gerekiyor.' }) });
  assert.equal(unauth.res.status, 401); assert.equal(unauth.body.error, 'Oturum açman gerekiyor.');
});

test('istek sayfanın açıldığı hesabı taşır; hesap değiştiyse bildirir ve çakışma (409) gibi birleştirilmez', async () => {
  let gelen, bildirildi = [], yanit = [200, { ok: true }];
  const fetchImpl = async (_url, init) => { gelen = init?.headers || {}; return new Response(JSON.stringify(yanit[1]), { status: yanit[0] }); };
  await apiFetch('/x', undefined, { fetchImpl });
  assert.deepEqual(gelen, {}, 'hesap bilinmeden başlık eklenmez');
  hesabiTasi('şef@sirket.test', (d) => bildirildi.push(d));
  try {
    await apiFetch('/x', { method: 'POST', headers: { 'Content-Type': 'application/json' } }, { fetchImpl });
    assert.deepEqual(gelen, { 'Content-Type': 'application/json', 'X-Pusula-Hesap': encodeURIComponent('şef@sirket.test') });
    yanit = [409, { error: 'Kayıt değişti' }];
    assert.equal((await apiFetch('/x', undefined, { fetchImpl })).res.status, 409, 'kayıt çakışması eskisi gibi çağırana döner');
    assert.deepEqual(bildirildi, []);
    yanit = [409, { error: 'x', hesapDegisti: true }];
    await assert.rejects(apiFetch('/x', undefined, { fetchImpl }), (e) => e.hesapDegisti && e.status === undefined && e.message === HESAP_DEGISTI);
    await assert.rejects(apiFetch('/x', undefined, { fetchImpl }));
    assert.deepEqual(bildirildi, [true], 'her yenilemede yeniden bildirilmez');
    // Açılış ucu hesabı denetlemez; yeniden ilk hesapla girilince kayıt geçer ve uyarı kalkar
    yanit = [200, { ok: true }];
    await apiFetch('/api/session', undefined, { fetchImpl });
    assert.deepEqual(bildirildi, [true]);
    await apiFetch('/x', undefined, { fetchImpl });
    assert.deepEqual(bildirildi, [true, false]);
  } finally { hesabiTasi('', () => {}); }
});
