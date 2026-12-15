// İş formu kuralları (çok gözlü tarama, 15 Aralık 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoStartFor } from '../../src/lib/taskViews.js';
import { normalizeState, validateStructure } from '../../src/shared/workspaceModel.js';

test('yeni iş: otomatik başlangıç geçmiş termine uyar, ileri termin başlangıcı değiştirmez (M21)', () => {
  const opened = '2026-12-15T09:00:00.000Z';
  assert.equal(autoStartFor(opened, '2026-12-10T07:00:00.000Z'), '2026-12-10T07:00:00.000Z');
  assert.equal(autoStartFor(opened, '2026-12-20T20:59:59.000Z'), opened);
  assert.equal(autoStartFor(opened, ''), opened);
});

test('başlangıç termin sonrasıysa ileti formdaki alan adlarını kullanır ("Bitiş zamanı" yok) (M21)', () => {
  const state = normalizeState({
    tasks: [{ id: 'a', title: 'İş', status: 'todo', plannedStart: '2026-12-15T09:00:00Z', dueAt: '2026-12-10T07:00:00Z' }],
  });
  assert.equal(validateStructure(state), 'Termin başlangıçtan önce olamaz.');
});
