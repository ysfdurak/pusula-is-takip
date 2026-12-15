// "Üye ekle" var olan üyeyi ezmez (çok gözlü tarama M3, 15 Aralık 2026): "YUSUF@example.test" girilince e-posta
// küçük harfe çevrilip var olan üye bulunuyor, adı ve bölümü sessizce değiştiriliyordu ("Ekip üyesi kaydedildi").
import test from 'node:test';
import assert from 'node:assert/strict';
import { demoGet, demoPost, resetDemoData, setDemoActor } from '../../src/demo/demoServer.js';

const add = (email, name, department = '') =>
  demoPost({ action: 'member', id: 'design', email, name, department, role: 'editor', active: true, originalEmail: '' });
const ece = () => demoGet('design').members.find((m) => m.email === 'ece@example.test');

test('üye ekle: var olan e-posta (harf büyüklüğü farklı olsa da) reddedilir, üye ezilmez', () => {
  resetDemoData();
  setDemoActor('deniz@example.test');
  const before = structuredClone(ece());
  const count = demoGet('design').members.length;
  for (const email of ['ECE@example.test', ' Ece@Example.Test ', 'ece@example.test']) {
    assert.throws(() => add(email, 'Ayşe Yılmaz', 'Sevkiyat'), (err) => /zaten/.test(err.message) && err.message.includes(before.name), email);
  }
  assert.deepEqual(ece(), before);
  assert.equal(demoGet('design').members.length, count);
  // Yeni adres eklenir, küçük harfle saklanır
  add('Yeni.Kisi@Example.test', 'Yeni Kişi');
  assert.ok(demoGet('design').members.some((m) => m.email === 'yeni.kisi@example.test'));
  // Düzenleme (originalEmail dolu) eskisi gibi çalışır
  demoPost({ action: 'member', id: 'design', email: 'ece@example.test', name: before.name, department: 'Depo', role: 'editor', active: true, originalEmail: 'ece@example.test' });
  assert.equal(ece().department, 'Depo');
});
