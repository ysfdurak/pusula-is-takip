// Arayüz CSP'si: satır içi betik 'unsafe-inline' ile değil SHA-256 özetiyle izinli (Aralık 2026 portföy taraması).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { satirIciBetikOzetleri } from '../../server/app.js';

const oz = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

test('satır içi betiklerin özeti çıkar, src ve JSON-LD atlanır', () => {
  const html = '<script type="module">a()</script><script src="/x.js"></script><script type="application/ld+json">{"a":1}</script><script>b()</script><script>b()</script>';
  assert.equal(satirIciBetikOzetleri(html), `${oz('a()')} ${oz('b()')}`);
});
