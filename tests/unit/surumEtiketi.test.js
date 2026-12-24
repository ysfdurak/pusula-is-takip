// Docker imaj etiketi ve belgeler sürümden geri kalmasın (PUS-06: compose 0.6.0'da kalmıştı, uygulama 0.8.3'tü).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const oku = (yol) => readFileSync(new URL('../../' + yol, import.meta.url), 'utf8');

test('docker-compose.yml ve Dockerfile imaj etiketi package.json sürümüyle aynı', () => {
  const { version } = JSON.parse(oku('package.json'));
  for (const dosya of ['docker-compose.yml', 'Dockerfile']) {
    const etiketler = [...oku(dosya).matchAll(/pusula:(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
    assert.ok(etiketler.length, dosya);
    assert.deepEqual([...new Set(etiketler)], [version], dosya);
  }
});

test('kurulum belgesindeki Node sürümü imajdakiyle aynı', () => {
  const node = oku('Dockerfile').match(/^FROM node:(\d+)/m)[1];
  assert.match(oku('docs/PILOT_KURULUM.md'), new RegExp(`Docker imajı Node\\.js ${node} `));
});
