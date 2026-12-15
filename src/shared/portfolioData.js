// Portföy veri seti: Yusuf Durak'ın gerçek proje geçmişi (GitHub birleştirmeleri ve proje kararları, gerçek tarihlerle).
// Kaynak: portfolio.json. Elle düzenlenebilir; tarihler UTC.
//
// Kullananlar:
//   - Ziyaretçi demosu, DEMO_DATASET=portfoy iken (server/demo.js). Varsayılan demo (örnek depo ekibi) değişmez.
//   - Kendi hesabına ayrı çalışma alanı yükleyen betik (server/portfoy-yukle.js).
import { DEFAULT_NOTIFY_POLICY, normalizeState, validateStructure } from './workspaceModel.js';
import { DEMO_USERS } from './sampleData.js';
import PORTFOLIO from './portfolio.json' with { type: 'json' };

export const PORTFOLIO_OWNER = { email: 'yusuf@example.test', name: 'Yusuf Durak', department: 'Operasyon', role: 'editor' };

/**
 * Pusula çalışma alanı durumu (state). `owner`: işlerin sorumlusu; `viewer`: alanın yöneticisi (demoda ziyaretçi).
 * @param {{ owner?: string, manager?: string }} [o]
 */
export function portfolioState({ owner = PORTFOLIO_OWNER.email, manager = DEMO_USERS[0].email } = {}) {
  const people = [...new Set([manager, owner])];
  const state = normalizeState({
    teams: PORTFOLIO.teams.map((team) => ({ ...team, members: people, leads: [owner], active: true, workTypes: [] })),
    projects: PORTFOLIO.projects,
    tasks: PORTFOLIO.tasks.map((task) => ({
      ...task,
      assignees: [owner],
      createdBy: owner,
      originalDueAt: task.dueAt || '',
      requireApproval: false,
      checklist: (task.checklist || []).map((step) => ({ ...step, doneBy: step.done ? owner : '' })),
    })),
    decisions: PORTFOLIO.decisions,
    blockers: PORTFOLIO.blockers,
  });
  const error = validateStructure(state);
  if (error) throw new Error(`Portföy veri seti geçersiz: ${error}`);
  return state;
}

// Veri 16 Kasım 2026 akşamı kaydedildi. Demoda bütün tarihler aynı gün sayısı kadar kaydırılır, böylece ziyaretçinin
// "bugün"ü verinin 19 Kasım'ı olur: birkaç iş gecikmiş, birkaçı bugün ve bu hafta teslim, son 7 günde tamamlananlar var.
// Sabit tarihlerle açılınca açık işlerin %86'sı gecikmiş görünüyordu (çok gözlü tarama M13). Kendi hesaba yükleme
// (server/portfoy-yukle.js) gerçek tarihleri kullanır, kaydırma yalnız demoda.
export const PORTFOLIO_TODAY = '2026-11-19';
const DAY = 864e5;
/** Türkiye saatine göre gün (YYYY-MM-DD) */
const trDay = (ms) => new Date(ms + 3 * 36e5).toISOString().slice(0, 10);

/** Durumdaki bütün tarihleri `days` gün kaydırır (saat aynı kalır; Türkiye'de yaz saati yok). */
export function shiftStateDates(state, days) {
  if (!days) return state;
  const iso = /^\d{4}-\d{2}-\d{2}T/;
  const shiftIso = (v) => new Date(Date.parse(v) + days * DAY).toISOString().replace('.000Z', 'Z');
  const shiftDay = (v) => new Date(Date.parse(v + 'T12:00:00Z') + days * DAY).toISOString().slice(0, 10);
  const shift = (obj) => {
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value !== 'string' || !value) continue;
      if (iso.test(value)) obj[key] = shiftIso(value);
      else if (key === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) obj[key] = shiftDay(value);
    }
    return obj;
  };
  const copy = structuredClone(state);
  for (const task of copy.tasks) {
    shift(task);
    task.checklist.forEach(shift);
  }
  copy.decisions.forEach(shift);
  copy.projects.forEach(shift);
  return copy;
}

// Veri setindeki yazım notları ("Tarih yaklaşıktır: …", "Termin geriye dönük verildi: …") kaynağın kaydı içindir;
// tarihleri kaydırılan demoda ziyaretçiye iç not gibi görünüyordu (çok gözlü tarama M15). Kendi hesaba yüklemede kalır.
const AUTHORING_NOTE = /(?:^|\n\n)(?:Gerçek tarihi kayıtlı değil; t|T)arih yaklaşıktır:[^\n]*|(?:^|\n\n)Termin geriye dönük verildi:[^\n]*/g;
/** Açıklamadan yazım notlarını çıkarır */
export const withoutAuthoringNotes = (text) => String(text || '').replace(AUTHORING_NOTE, '').trim();

// Demoda ziyaretçiye (alanın yöneticisi) atanan işler: Benim panom boş açılmasın (çok gözlü tarama M12).
// Kaydırılmış tarihlerle: p59 gecikmiş, p10 ve p13 (devam ediyor) bugün teslim, p12'de açık engel var, p60 ileride.
export const PORTFOLIO_GUEST_TASKS = ['p59', 'p10', 'p13', 'p12', 'p60'];

/** createSampleData ile aynı biçim: tek çalışma alanı ('design'). Demo yöneticisi (DEMO_USERS[0]) ziyaretçiye dönüşür. */
export function createPortfolioData(now = Date.now()) {
  const manager = DEMO_USERS[0];
  const days = Math.round((Date.parse(trDay(now)) - Date.parse(PORTFOLIO_TODAY)) / DAY);
  return {
    actor: manager.email,
    workspaces: [{ id: 'design', name: PORTFOLIO.name }],
    members: {
      design: [manager, PORTFOLIO_OWNER].map((m) => ({ ...m, active: 1, mail_enabled: 0, notify_self: 0 })),
    },
    states: { design: guestTasks(cleanNotes(shiftStateDates(portfolioState(), days)), manager.email) },
    revisions: { design: 1 },
    policies: { design: DEFAULT_NOTIFY_POLICY },
    notifications: [],
    comments: [],
    activities: [],
    times: [],
  };
}

function cleanNotes(state) {
  for (const task of state.tasks) task.description = withoutAuthoringNotes(task.description);
  return state;
}

function guestTasks(state, email) {
  const ids = new Set(PORTFOLIO_GUEST_TASKS);
  for (const task of state.tasks) if (ids.has(task.id)) Object.assign(task, { assignees: [email], assignee: email });
  return state;
}

export const PORTFOLIO_NAME = PORTFOLIO.name;
