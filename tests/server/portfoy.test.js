// Portföy veri seti: geçerlilik, ziyaretçi demosunda isteğe bağlı kullanım, kendi hesaba yükleme.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.js';
import { openStore } from '../../server/store.js';
import { createDemoSandboxes } from '../../server/demo.js';
import { loadPortfolio } from '../../server/portfoy-yukle.js';
import { PORTFOLIO_NAME, PORTFOLIO_OWNER, portfolioState } from '../../src/shared/portfolioData.js';

const store = () => openStore(join(mkdtempSync(join(tmpdir(), 'pusula-portfoy-')), 'pusula.db'));

test('veri seti şemaya ve yapı kurallarına uyar; tarihler geçerli UTC', () => {
  const s = portfolioState();
  assert.ok(s.projects.length >= 30 && s.tasks.length >= 100);
  for (const t of s.tasks) {
    assert.deepEqual(t.assignees, [PORTFOLIO_OWNER.email]);
    if (t.status === 'done' && t.createdAt) assert.ok(t.completedAt >= t.createdAt, `${t.id} tamamlanma oluşturmadan önce`);
    for (const step of t.checklist) assert.ok(!step.done || step.doneAt, `${t.id} adım tarihi eksik`);
  }
  assert.ok(s.decisions.length > 10);
});

test('veri seti tutarlı: her işin sabit oluşturma tarihi, tamamlananın tamamlanma tarihi var (M47)', () => {
  // Eksik createdAt açılışta "şimdi" ile doluyor, tamamlanan iş tarihsiz kalıyordu (Excel "Tamamlanma" boş)
  for (const t of portfolioState().tasks) {
    assert.ok(t.createdAt, `${t.id} oluşturma tarihi yok`);
    if (t.status === 'done') assert.ok(t.completedAt && t.completedAt >= t.createdAt, `${t.id} tamamlanma tarihi yok ya da oluşturmadan önce`);
    if (t.startedAt) assert.ok(t.startedAt >= t.createdAt, `${t.id} başlangıç oluşturmadan önce`);
  }
});

test('varsayılan demo verisi değişmez; DEMO_DATASET=portfoy açıkça seçilmeli', () => {
  assert.equal(loadConfig({ AUTH_MODE: 'dev' }).demoDataset, 'ornek');
  assert.equal(loadConfig({ AUTH_MODE: 'dev', DEMO_DATASET: 'portfoy' }).demoDataset, 'portfoy');
  const st = store();
  const ornek = createDemoSandboxes({ store: st }).create({ email: 'a@gmail.test', name: 'A' });
  assert.match(st.load().workspaces.find((w) => w.id === ornek).name, /^Demo · /);
  assert.ok(!st.load().states[ornek].projects.some((p) => p.id === 'site'));
  st.close();
});

test('portföy demosu: ziyaretçi yönetici, işler Yusuf Durak\'ta', () => {
  const st = store();
  const id = createDemoSandboxes({ store: st, dataset: 'portfoy' }).create({ email: 'b@gmail.test', name: 'B' });
  const data = st.load();
  assert.equal(data.workspaces.find((w) => w.id === id).name, PORTFOLIO_NAME);
  const members = data.members[id];
  assert.equal(members.find((m) => m.email === 'b@gmail.test').role, 'owner');
  assert.ok(members.some((m) => m.email === PORTFOLIO_OWNER.email));
  assert.ok(data.states[id].projects.some((p) => p.id === 'pusula'));
  st.close();
});

test('kendi hesaba yükleme: tek üye, tekrar çalıştırınca dokunmaz, --yenile ile yeniler', () => {
  const st = store();
  const r1 = loadPortfolio(st, 'Yusuf@Ornek.test', 'Yusuf Durak');
  assert.equal(r1.created, true);
  const data = st.load();
  assert.deepEqual(data.members[r1.id].map((m) => [m.email, m.role]), [['yusuf@ornek.test', 'owner']]);
  assert.ok(data.states[r1.id].tasks.every((t) => t.assignees[0] === 'yusuf@ornek.test'));
  data.states[r1.id].tasks = [];
  const r2 = loadPortfolio(st, 'yusuf@ornek.test');
  assert.deepEqual([r2.id, r2.created, r2.refreshed], [r1.id, false, false]);
  assert.equal(st.load().states[r1.id].tasks.length, 0);
  const r3 = loadPortfolio(st, 'yusuf@ornek.test', '', { refresh: true });
  assert.equal(r3.refreshed, true);
  assert.ok(st.load().states[r1.id].tasks.length >= 100);
  assert.throws(() => loadPortfolio(st, 'gecersiz'), /e-posta/);
  st.close();
});

test('Fikir havuzu: terminsiz fikirler gecikmiş sayılmaz, proje "Gecikme var" değil (M18)', async () => {
  // Sırası gelmemiş fikirlere sahte termin (24 Kasım) verilmişti: 8 iş "Geciken", proje "müdahale gerekiyor"daydı
  const { projectSummaries } = await import('../../src/shared/projectStats.js');
  const s = portfolioState();
  const ideas = s.tasks.filter((t) => t.project === 'havuz' && !['done', 'cancelled'].includes(t.status));
  assert.ok(ideas.length >= 5);
  for (const t of ideas) assert.equal(t.dueAt, '', `${t.id} fikrin termini olmamalı`);
  const havuz = projectSummaries(s, Date.parse('2026-12-15T12:00:00Z')).find((p) => p.id === 'havuz');
  assert.equal(havuz.late, 0);
  assert.notEqual(havuz.health, 'late');
});

test('portföy demosu: tarihler açılış gününe göre; birkaç geciken, bugün teslim ve son 7 günde tamamlanan var (M13)', () => {
  // Sabit tarihlerle açılınca 49 açık işin 42'si gecikmişti, bugün teslim 0, "Tamamlanan · Son 7 günde" 0
  const trDay = (ms) => new Date(ms + 3 * 36e5).toISOString().slice(0, 10);
  for (const now of [Date.parse('2026-12-15T09:00:00Z'), Date.parse('2027-03-02T16:30:00Z')]) {
    const st = store();
    const id = createDemoSandboxes({ store: st, dataset: 'portfoy' }).create({ email: 'c@gmail.test', name: 'C' }, now);
    const tasks = st.load().states[id].tasks;
    const open = tasks.filter((t) => !['done', 'cancelled'].includes(t.status));
    const late = open.filter((t) => t.dueAt && Date.parse(t.dueAt) < now);
    const today = open.filter((t) => t.dueAt && trDay(Date.parse(t.dueAt)) === trDay(now));
    const recent = tasks.filter((t) => t.status === 'done' && Date.parse(t.completedAt) >= now - 7 * 864e5 && Date.parse(t.completedAt) <= now);
    const label = new Date(now).toISOString();
    assert.ok(late.length >= 1 && late.length <= 8, `${label}: geciken ${late.length}/${open.length}`);
    assert.ok(late.length / open.length <= 0.2, `${label}: gecikme oranı gerçekçi değil`);
    assert.ok(today.length >= 1, `${label}: bugün teslim iş yok`);
    assert.ok(recent.length >= 1, `${label}: son 7 günde tamamlanan yok`);
    assert.ok(tasks.every((t) => !t.completedAt || Date.parse(t.completedAt) <= now), `${label}: gelecekte tamamlanmış iş`);
    for (const t of tasks) if (t.status === 'done') assert.ok(t.completedAt >= t.createdAt, `${t.id} kaydırmada sıra bozuldu`);
    st.close();
  }
  // Kendi hesaba yükleme gerçek tarihleri korur
  assert.equal(portfolioState().tasks.find((t) => t.id === 'p1').completedAt, '2026-11-12T11:40:51Z');
});

test('demo alanı açılırken arşiv kuralı o alan ve açılış anıyla çağrılır (M7)', () => {
  const st = store();
  const calls = [];
  const now = Date.parse('2026-12-15T09:00:00Z');
  const id = createDemoSandboxes({ store: st, dataset: 'portfoy', archive: (...a) => calls.push(a) }).create({ email: 'd@gmail.test', name: 'D' }, now);
  assert.deepEqual(calls, [[id, now]]);
  st.close();
});

test('portföy demosu: Benim panom dolu açılır; ziyaretçide gecikmiş, bugün teslim ve engelli iş var (M12)', () => {
  // Önceden 49 açık işin hepsi Yusuf Durak'taydı: "Benim panom 0", KPI'lar 0/0/0/0
  const now = Date.parse('2026-12-15T09:00:00Z');
  const trDay = (ms) => new Date(ms + 3 * 36e5).toISOString().slice(0, 10);
  const st = store();
  const id = createDemoSandboxes({ store: st, dataset: 'portfoy' }).create({ email: 'e@gmail.test', name: 'E' }, now);
  const state = st.load().states[id];
  const mine = state.tasks.filter((t) => t.assignees.includes('e@gmail.test') && !['done', 'cancelled'].includes(t.status));
  assert.ok(mine.length >= 4 && mine.length <= 6, `ziyaretçinin ${mine.length} açık işi var`);
  assert.ok(mine.some((t) => Date.parse(t.dueAt) < now), 'gecikmiş iş yok');
  assert.ok(mine.some((t) => trDay(Date.parse(t.dueAt)) === trDay(now)), 'bugün teslim iş yok');
  assert.ok(mine.some((t) => state.blockers.some((b) => b.task === t.id && !b.resolved)), 'engelli iş yok');
  assert.ok(state.tasks.filter((t) => t.assignees.includes(PORTFOLIO_OWNER.email)).length > 50, 'işlerin çoğu Yusuf Durak\'ta kalır');
  st.close();
});

test('portföy demosu: açıklamalarda yazım notu ("Tarih yaklaşıktır", "Termin geriye dönük verildi") yok; kaynakta durur (M15)', async () => {
  const { createPortfolioData, portfolioState } = await import('../../src/shared/portfolioData.js');
  const demoTasks = createPortfolioData(Date.parse('2026-12-15T09:00:00+03:00')).states.design.tasks;
  const notes = /Tarih yaklaşıktır|tarih yaklaşıktır|Termin geriye dönük verildi/;
  assert.deepEqual(demoTasks.filter((t) => notes.test(t.description)).map((t) => t.id), []);
  assert.ok(demoTasks.every((t) => t.description === t.description.trim()));
  assert.ok(portfolioState().tasks.some((t) => notes.test(t.description)), 'kendi hesaba yükleme notları korur');
});
