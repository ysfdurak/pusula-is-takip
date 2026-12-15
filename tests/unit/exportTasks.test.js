// Excel dışa aktarımı (çok gözlü tarama M23, 15 Aralık 2026): "Bekleme / engel notu" açık engeli olan işte de boştu;
// "Gecikti" yalnız "Evet" ya da boştu, "Hayır" hiç yazılmıyordu. Sütun kuralları src/shared/exportRules.js'te,
// Excel dosyası (src/lib/exportTasks.js) onları kullanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lateLabel, waitingAndBlockers } from '../../src/shared/exportRules.js';
import { normalizeState } from '../../src/shared/workspaceModel.js';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const isOpen = (t) => !['done', 'cancelled'].includes(t.status);
const isLate = (t) => isOpen(t) && !!t.dueAt && Date.parse(t.dueAt) < NOW;
const workspace = normalizeState({
  projects: [],
  tasks: [
    { id: 'engelli', title: 'Vaka notlarını tamamla', status: 'todo', dueAt: '2026-12-01T20:59:59Z' },
    { id: 'bekleyen', title: 'Bekleyen', status: 'todo', waitingReason: 'information', waitingNote: 'Fiyat teklifi' },
    { id: 'gec-biten', title: 'Geç biten', status: 'done', dueAt: '2026-12-01T20:59:59Z', completedAt: '2026-12-03T10:00:00Z' },
    { id: 'zamaninda', title: 'Zamanında', status: 'done', dueAt: '2026-12-05T20:59:59Z', completedAt: '2026-12-03T10:00:00Z' },
  ],
  decisions: [],
  blockers: [
    { id: 'b1', project: '', task: 'engelli', title: 'Müşteri onayı bekleniyor (Ahmet Bey)', owner: 'Ece Kaya', resolved: false },
    { id: 'b2', project: '', task: 'engelli', title: 'Eski, çözülmüş engel', owner: '', resolved: true },
  ],
});
const task = (id) => workspace.tasks.find((t) => t.id === id);

test('Excel: açık engel ve bekleme notu "Bekleme / engel notu" sütununda', () => {
  assert.equal(waitingAndBlockers(task('engelli'), workspace), 'Engel: Müşteri onayı bekleniyor (Ahmet Bey) (Çözüm sorumlusu: Ece Kaya)');
  assert.equal(waitingAndBlockers(task('bekleyen'), workspace), 'Bilgi bekleniyor: Fiyat teklifi');
  assert.equal(waitingAndBlockers(task('zamaninda'), workspace), '');
});

test('Excel: "Gecikti" her satırda Evet ya da Hayır', () => {
  assert.deepEqual(workspace.tasks.map((t) => lateLabel(t, isLate)), ['Evet', 'Hayır', 'Evet', 'Hayır']);
});
