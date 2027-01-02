import { kurulumGunu } from './saat-dilimi.js';
import { terminIso } from './termin.js';
import { z } from 'zod';
import { foldSearch } from './search.js';
import { epostaMi } from './eposta.js';

const longText = z.string().max(4e3);

/** Bir alandaki en çok aktif iş. Açık iş uyarı sayısına gelince yöneticiye söylenir (PUS-07): sınırda kimse yeni iş açamaz. */
export const MAX_ACTIVE_TASKS = 2000;
export const WARN_OPEN_TASKS = 1600;

/**
 * İş adının üst sınırı. Şemada değil kayıt kuralında denetlenir (titleError): sınırdan önce yazılmış uzun adlar
 * kısaltılmaz ve işin diğer alanları kaydedilmeye devam eder.
 */
export const MAX_TITLE = 200;
/** Alanın `maxLength` değeri: yeni adda sınır, sınırı zaten aşan eski adda kendi uzunluğu */
export const titleLimit = (title = '') => Math.max(MAX_TITLE, title.length);
/**
 * Ekranda gerçekten görünen metin: sıfır genişlikli boşluk gibi görünmeyen karakterler (U+200B, U+FEFF …) sayılmaz.
 * Yalnız "boş mu" denetiminde kullanılır, saklanan metin değişmez (emoji birleştirenler bozulmasın). trim() bunları atmaz.
 */
export const gorunen = (value) => (typeof value === 'string' ? value.replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, '').trim() : '');
/** Yeni ya da adı değişmiş işlerde adı görünmeyen ya da sınırı aşan varsa ileti, yoksa '' */
export function titleError(tasks, previousById) {
  if (tasks.some((t) => !gorunen(t.title) && previousById.get(t.id)?.title !== t.title)) return 'İşin adını yaz.';
  const long = tasks.find((t) => t.title.length > MAX_TITLE && previousById.get(t.id)?.title !== t.title);
  return long ? `İş adı en fazla ${MAX_TITLE} karakter olabilir; ayrıntıyı iş tarifine yaz.` : '';
}

/** Projenin aşaması: boşsa sürüyor. Fikir ve beklemedeki proje "müdahale gerekiyor" sayısına girmez. */
export const PROJECT_STAGES = ['idea', 'waiting'];

const idString = z.string().min(1).max(100);

const utcTimestamp = z
  .string()
  .max(40)
  .refine((e) => !e || (!Number.isNaN(Date.parse(e)) && /Z$/.test(e)), 'Geçerli UTC zamanı gerekli.');

/** Planlanan toplam emek üst sınırı (kişi-dakika, 100 gün); form ve şema aynı sınırı kullanır. */
export const MAX_ESTIMATED_MINUTES = 144e3;

export const taskSchema = z.object({
  id: idString,
  teamId: z.string().max(100).default(''),
  relatedTeamIds: z.array(idString).max(50).default([]),
  coordinator: z.string().max(254).default(''),
  workType: z.string().max(120).default(''),
  waitingReason: z.enum(['', 'information', 'dependency', 'resource']).default(''),
  waitingNote: z.string().max(1e3).default(''),
  project: z.string().max(100).default(''),
  title: longText.trim().min(1),
  description: longText.default(''),
  assignee: longText.default(''),
  assignees: z.array(z.string().email().max(254)).max(200).default([]),
  watchers: z.array(z.string().email().max(254)).max(200).default([]),
  kind: z.enum(['individual', 'shared']).default('individual'),
  date: longText.default(''),
  plannedStart: utcTimestamp.default(''),
  dueAt: utcTimestamp.default(''),
  phase: longText.default('Operasyon'),
  estimatedMinutes: z.number().int().min(0).max(MAX_ESTIMATED_MINUTES).default(0),
  checklist: z
    .array(
      z.object({
        id: idString,
        text: z.string().trim().min(1).max(500),
        done: z.boolean(),
        doneBy: z.string().max(254).default(''),
        doneAt: utcTimestamp.default(''),
      }),
    )
    .max(100)
    .default([]),
  checklistRequired: z.boolean().default(false),
  status: z.preprocess(
    (e) => (e === 'waiting' ? 'todo' : e === 'review' ? 'doing' : e),
    z.enum(['todo', 'doing', 'done', 'cancelled']),
  ),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  revisionCount: z.number().int().min(0).default(0),
  dueRevisionCount: z.number().int().min(0).default(0),
  originalDueAt: utcTimestamp.default(''),
  criteria: longText.default(''),
  verified: z.boolean().default(false),
  // Kimin doğruladığı sunucuda yazılır (stampTaskMetadata); istemcinin gönderdiği değer yok sayılır.
  // selfVerified: doğrulayan aynı zamanda işin sorumlusu (dört göz yok; 19 Aralık 2026 kararı C)
  verifiedBy: z.string().max(254).default(''),
  selfVerified: z.boolean().default(false),
  requireApproval: z.boolean().default(false),
  depends: z.array(idString).max(100).default([]),
  closedAt: utcTimestamp.default(''),
  trackTime: z.boolean().default(false),
  notifyEmail: z.boolean().default(true),
  createdBy: z.string().max(254).default(''),
  createdAt: utcTimestamp.default(''),
  // MCP/entegrasyonun tekrar anahtarı (is_olustur tekrarAnahtari): aynı istek tekrar gelirse yeni iş açılmaz.
  createKey: z.string().max(100).default(''),
  startedAt: utcTimestamp.default(''),
  completedAt: utcTimestamp.default(''),
  recurrence: z.enum(['', 'daily', 'weekdays', 'weekly', 'monthly']).default(''),
  recurrenceOf: z.string().max(100).default(''),
  // Aylık tekrarın ayın kaçında olduğu (1-31; 0 = ilk terminin günü). Kısa ayda son güne çekilen kopya bu günü
  // taşır; yoksa 31 Ocak → 28 Şubat → 28 Mart diye kalıcı kayardı (18 Aralık 2026, ön test).
  recurrenceDay: z.number().int().min(0).max(31).default(0),
});

const templateSchema = z.object({
  id: idString,
  name: z.string().trim().min(1).max(120),
  task: taskSchema,
});

const workspaceStateSchema = z.object({
  teams: z
    .array(
      z.object({
        id: idString,
        name: z.string().trim().min(1).max(120),
        members: z.array(z.string().email()).max(200),
        leads: z.array(z.string().email()).max(50),
        active: z.boolean().default(true),
        workTypes: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
      }),
    )
    .max(100)
    .default([]),
  workRules: z
    .object({
      maxDurationDays: z.number().int().min(0).max(3650).default(0),
      dueRequired: z.boolean().default(false),
    })
    .default({
      maxDurationDays: 0,
      dueRequired: false,
    }),
  templates: z.array(templateSchema).max(50).default([]),
  projects: z
    .array(
      z.object({
        id: idString,
        name: longText.min(1),
        goal: longText,
        scope: longText,
        excluded: longText,
        date: longText,
        // Varsayılan yazılmaz: eski projeler değişmiş görünmesin
        stage: z.enum(PROJECT_STAGES).optional(),
      }),
    )
    .max(100),
  tasks: z.array(taskSchema).max(MAX_ACTIVE_TASKS),
  decisions: z
    .array(
      z.object({
        id: idString,
        project: idString,
        title: longText.min(1),
        reason: longText,
        impact: longText,
        date: longText,
      }),
    )
    .max(1e3),
  blockers: z
    .array(
      z.object({
        id: idString,
        project: z.string().max(100),
        task: longText,
        title: longText.min(1),
        owner: longText,
        resolved: z.boolean(),
      }),
    )
    .max(1e3),
});

export const EMPTY_STATE = {
  teams: [],
  workRules: {
    maxDurationDays: 0,
    dueRequired: false,
  },
  templates: [],
  projects: [],
  tasks: [],
  decisions: [],
  blockers: [],
};

const taskDefaults = (task) => ({
  ...task,
  requireApproval: task.requireApproval ?? true,
  assignees: task.assignees || (epostaMi(task.assignee || '') ? [task.assignee.toLowerCase()] : []),
});

export function normalizeState(state) {
  return workspaceStateSchema.parse({
    ...EMPTY_STATE,
    ...state,
    tasks: (state.tasks || []).map(taskDefaults),
  });
}

/** Tek bir işi doğrular (normalizeState'in iş başına yaptığının aynısı) */
export function normalizeTask(task) {
  return taskSchema.parse(taskDefaults(task));
}

/**
 * @param {object} state  denetlenecek durum
 * @param {object} [o]
 * @param {object} [o.current]  kayıtlı durum: ondaki değişmemiş engel ve ön koşul yeniden denetlenmez (bağlı işi sonradan
 *   arşive gitmiş eski bir engel ya da ön koşul, başka bir kaydı kilitlememeli)
 * @param {object[]} [o.archivedTasks]  arşivdeki işler (en az id ve project): engel arşivdeki işe bağlı olabilir
 */
export function validateStructure(state, { current = null, archivedTasks = [] } = {}) {
  if (new Set(state.teams.map((team) => team.id)).size !== state.teams.length) {
    return 'Ekip kimliği tekrarlanamaz.';
  }
  let teamIds = new Set(state.teams.map((team) => team.id));
  let workTypes = new Set();
  for (let team of state.teams) {
    if (
      new Set(team.members).size !== team.members.length ||
      new Set(team.leads).size !== team.leads.length ||
      team.leads.some((email) => !team.members.includes(email))
    ) {
      return 'Ekip yöneticileri ekip üyesi olmalı; üyeler tekrarlanamaz.';
    }
    for (let workType of team.workTypes) {
      if (workTypes.has(workType.toLocaleLowerCase('tr'))) {
        return 'Bir iş türü yalnızca bir varsayılan ekibe yönlendirilebilir.';
      }
      workTypes.add(workType.toLocaleLowerCase('tr'));
    }
  }
  for (let item of [...state.tasks, ...state.templates.map((template) => template.task)]) {
    if (
      (item.teamId && !teamIds.has(item.teamId)) ||
      item.relatedTeamIds.some((teamId) => !teamIds.has(teamId))
    ) {
      return 'Geçerli ekip seçin.';
    }
    if (
      new Set(item.relatedTeamIds).size !== item.relatedTeamIds.length ||
      item.relatedTeamIds.includes(item.teamId)
    ) {
      return 'İlgili ekipler tekrarlanamaz.';
    }
    if (item.relatedTeamIds.length && !item.teamId) {
      return 'Ortak iş için ana ekip seçin.';
    }
  }
  if (new Set(state.templates.map((template) => template.id)).size !== state.templates.length) {
    return 'Şablon kimliği tekrarlanamaz.';
  }
  let projectIds = new Set(state.projects.map((project) => project.id));
  let taskById = new Map(state.tasks.map((task) => [task.id, task]));
  let savedTaskById = new Map((current?.tasks || []).map((task) => [task.id, task]));
  // Kayıtta zaten bulunan, işi listede olmayan ön koşul (eskiden arşive gitmiş). Bu kayıtta silinen iş buna girmez.
  let archivedEarlier = (task, dependencyId) => {
    let saved = savedTaskById.get(task.id);
    return !savedTaskById.has(dependencyId) && saved?.project === task.project && saved.depends.includes(dependencyId);
  };
  if (projectIds.size !== state.projects.length || taskById.size !== state.tasks.length) {
    return 'Kayıt kimliği tekrarlanamaz.';
  }
  for (let record of [...state.tasks, ...state.decisions, ...state.blockers])
    if (record.project && !projectIds.has(record.project)) {
      return 'Geçersiz proje.';
    }
  for (let task of state.tasks) {
    if (new Set(task.checklist.map((step) => step.id)).size !== task.checklist.length) {
      return 'Adım kimliği tekrarlanamaz.';
    }
    if (task.status === 'done' && task.checklistRequired && task.checklist.some((step) => !step.done)) {
      return 'İşi tamamlamak için kontrol listesindeki tüm adımları bitirin.';
    }
    if (task.kind === 'individual' && task.assignees.length > 1) {
      return 'Bireysel işe yalnızca bir sorumlu atanabilir.';
    }
    if (new Set(task.assignees).size !== task.assignees.length) {
      return 'Sorumlular tekrarlanamaz.';
    }
    if (task.recurrence && !task.dueAt) {
      return 'Tekrarlanan iş için termin tarihi seçin.';
    }
    if (task.plannedStart && task.dueAt && task.plannedStart > task.dueAt) {
      return 'Termin başlangıçtan önce olamaz.';
    }
    if (
      task.depends.some((dependencyId) =>
        taskById.has(dependencyId)
          ? taskById.get(dependencyId).project !== task.project
          : !archivedEarlier(task, dependencyId),
      )
    ) {
      return 'Bağımlılık aynı projede / iş grubunda olmalı.';
    }
  }
  for (let task of state.tasks) {
    if (task.waitingReason && !task.waitingNote.trim()) {
      return 'Bekleme nedeni için kısa açıklama yazın.';
    }
    if (task.status === 'done' && task.waitingReason) {
      return 'İşi tamamlamadan önce bekleme bilgisini kaldırın.';
    }
    let visited = new Set();
    let reaches = (e) =>
      e === task.id ? true : visited.has(e) ? false : (visited.add(e), (taskById.get(e)?.depends || []).some(reaches));
    if (task.depends.some(reaches)) {
      return 'Döngüsel görev bağımlılığı kurulamaz.';
    }
    if (
      ['doing', 'review', 'done'].includes(task.status) &&
      task.depends.some((dependencyId) => taskById.has(dependencyId) && taskById.get(dependencyId).status !== 'done')
    ) {
      return 'Önce bağımlı olunan görevleri tamamlayın.';
    }
    if (task.status === 'done' && task.requireApproval && (!task.criteria.trim() || !task.verified)) {
      return 'Tamamlamak için kabul ölçütü yazın ve doğrulayın.';
    }
    let openBlocker =
      task.status === 'done' && state.blockers.find((blocker) => blocker.task === task.id && !blocker.resolved);
    if (openBlocker) {
      // Yeni ya da değişen engel tamamlanmış işe bağlanıyorsa sorun engelde, işte değil (M11)
      let before = current?.blockers?.find((blocker) => blocker.id === openBlocker.id);
      let blockerChanged = current && JSON.stringify(before) !== JSON.stringify(openBlocker);
      let wasDone = current?.tasks?.find((previous) => previous.id === task.id)?.status === 'done';
      return blockerChanged && wasDone
        ? 'Tamamlanmış işe açık engel bağlanamaz.'
        : 'Göreve bağlı açık engeli önce çözün.';
    }
  }
  let archivedById = new Map(archivedTasks.map((task) => [task.id, task]));
  let savedBlockers = new Map((current?.blockers || []).map((blocker) => [blocker.id, JSON.stringify(blocker)]));
  for (let blocker of state.blockers) {
    if (!blocker.task) continue;
    let linked = taskById.get(blocker.task) || archivedById.get(blocker.task);
    // Değişmemiş engelin bağlı işi bulunamıyorsa (eski kayıt) bu kayıt kilitlenmez; bulunuyorsa proje yine denetlenir
    if (!linked && savedBlockers.get(blocker.id) === JSON.stringify(blocker)) continue;
    if (!linked || linked.project !== blocker.project) {
      return 'Bağlı iş seçilen projede olmalı.';
    }
  }
  return null;
}

export function taskFromTemplate(template, id, createId, memberEmails) {
  let allowed = new Set(memberEmails);
  return taskSchema.parse({
    ...template.task,
    id,
    assignees: template.task.assignees.filter((email) => allowed.has(email)),
    watchers: template.task.watchers.filter((email) => allowed.has(email)),
    status: 'todo',
    revisionCount: 0,
    dueRevisionCount: 0,
    originalDueAt: '',
    plannedStart: '',
    dueAt: '',
    date: '',
    createdAt: '',
    createdBy: '',
    startedAt: '',
    completedAt: '',
    closedAt: '',
    verified: false,
    waitingReason: '',
    waitingNote: '',
    coordinator: memberEmails.includes(template.task.coordinator) ? template.task.coordinator : '',
    depends: [],
    checklist: template.task.checklist.map((step) => ({
      ...step,
      id: createId(),
      done: false,
      doneBy: '',
      doneAt: '',
    })),
  });
}

export function validateSchedule(next, current) {
  let currentById = new Map(current.tasks.map((e) => [e.id, e]));
  for (let task of next.tasks) {
    let previous = currentById.get(task.id);
    if (
      previous &&
      task.plannedStart === previous.plannedStart &&
      task.dueAt === previous.dueAt &&
      task.date === previous.date
    ) {
      continue;
    }
    if (next.workRules.dueRequired && !task.dueAt && !task.date) {
      return 'Bu ekipte termin tarihi zorunlu.';
    }
    let due = terminIso(task);
    if (!due) {
      continue;
    }
    let start = task.plannedStart || task.createdAt || new Date().toISOString();
    if (Number.isNaN(Date.parse(due))) {
      return 'Geçerli bir termin tarihi girin.';
    }
    let dayOf = (e) => kurulumGunu(Date.parse(e));
    let durationDays =
      (Date.parse(dayOf(due) + 'T00:00:00Z') - Date.parse(dayOf(start) + 'T00:00:00Z')) / 864e5;
    if (durationDays < 0) {
      return 'Termin başlangıçtan önce olamaz.';
    }
    if (next.workRules.maxDurationDays && durationDays > next.workRules.maxDurationDays) {
      return (
        'Termin başlangıçtan en fazla ' + next.workRules.maxDurationDays + ' takvim günü sonra olabilir.'
      );
    }
  }
  return null;
}

export const WAITING_REASON_LABELS = {
  information: 'Bilgi bekleniyor',
  dependency: 'Başka iş bekleniyor',
  resource: 'Kaynak bekleniyor',
};

export const taskTeamIds = (task) => [task.teamId, ...task.relatedTeamIds].filter(Boolean);

export const teamName = (teamId, state) =>
  state.teams.find((team) => team.id === teamId)?.name || 'Kişisel işler';

/**
 * Yetki tablosu (18 Aralık 2026, kullanıcı kararı):
 * - Alan yöneticisi (owner) her işi görür.
 * - Ekibe bağlı işi o ekibin üyeleri ve liderleri görür (ekip panosu ortaktır; görüntüleyici yalnız okur).
 * - Ekibi seçilmemiş iş kişiye özeldir: yalnız açan, koordinatör, sorumlular ve izleyiciler görür
 *   (önceden alandaki herkes görüyordu).
 * Şablonlar ayrıdır: ekipsiz şablon ortak kütüphanedir, herkes görür (visibleStateFor).
 */
export function canAccessTask(task, merged, actor, role) {
  return (
    role === 'owner' ||
    task.createdBy === actor ||
    task.coordinator === actor ||
    task.assignees.includes(actor) ||
    task.watchers.includes(actor) ||
    merged.teams.some(
      (team) =>
        team.active &&
        taskTeamIds(task).includes(team.id) &&
        (team.members.includes(actor) || team.leads.includes(actor)),
    )
  );
}

export const STATUS_DENIED = 'Bu işin durumunu yalnız sorumlusu, koordinatörü, ekip lideri ya da alan yöneticisi değiştirebilir. Yorum yazabilirsin.';

/**
 * İşin durumunu (başladı, tamamlandı, iptal…) kim değiştirir (18 Aralık 2026 kullanıcı kararı): sorumlu, koordinatör,
 * işin ekibinin lideri ve alan yöneticisi. Ekipteki diğer üyeler işi görür ve yorum yazar; başkasına atanmış bir
 * kontrolü "tamamlandı" yapamaz. Sorumlusu olmayan iş, kendini sorumlu yazan kişi tarafından üstlenilebilir.
 * @param {object} previous işin kayıtlı hâli
 * @param {object} [next] önerilen hâli (üstlenmeyi görmek için)
 */
export function canChangeStatus(previous, state, actor, role, next = previous) {
  return (
    role === 'owner' ||
    previous.assignees.includes(actor) ||
    previous.coordinator === actor ||
    (!previous.assignees.length && next.assignees.includes(actor)) ||
    state.teams.some((team) => team.active && taskTeamIds(previous).includes(team.id) && team.leads.includes(actor))
  );
}

export const ASSIGN_DENIED = 'Sorumluyu yalnız ekip lideri, koordinatör ya da alan yöneticisi değiştirebilir. Sorumlusu olmayan işi "Üzerime al" ile üstlenebilirsin.';
export const VERIFY_DENIED = 'Kabul ölçütünü ekip lideri, koordinatör ya da alan yöneticisi doğrular; işi yapan kendi işini onaylamaz.';
export const ROUTE_DENIED = 'İşin ekibini ve koordinatörünü yalnız işi yöneten değiştirebilir (ekip lideri, koordinatör ya da alan yöneticisi).';
export const WATCH_DENIED =
  'Başka ekipten takipçiyi yalnız işi yöneten ekleyebilir (ekip lideri, koordinatör ya da alan yöneticisi). Kendi ekibinden birini ekleyebilirsin.';
export const LEAD_DENIED = 'Ekip liderini yalnız alan yöneticisi atar ya da çıkarır. Ekibe üye ekleyebilirsin.';
export const DELETE_DENIED = 'Kayıtları yalnız alan yöneticisi silebilir. İşi kapatmak için durumunu "İptal" yap.';

/**
 * İşi yöneten: sorumluyu değiştirir ve kabul ölçütünü doğrular (18 Aralık 2026 kullanıcı kararı). Alan yöneticisi,
 * işin koordinatörü, işin ekibinin lideri; ekipsiz (kişisel) işte açan kişi.
 */
export function canManageTask(task, state, actor, role) {
  return (
    role === 'owner' ||
    task.coordinator === actor ||
    (!taskTeamIds(task).length && task.createdBy === actor) ||
    state.teams.some((team) => team.active && taskTeamIds(task).includes(team.id) && team.leads.includes(actor))
  );
}

export const CONTENT_DENIED = 'Bu işin içeriğini (ad, termin, öncelik, adımlar…) yalnız sorumlusu ve işi yöneten değiştirebilir. Yorum yazabilirsin.';
export const APPROVAL_DENIED = 'Doğrulama zorunluluğunu ve kabul ölçütünü yalnız işi yöneten değiştirebilir (ekip lideri, koordinatör ya da alan yöneticisi).';

/**
 * İşin içeriğini (ad, termin, öncelik, açıklama, kontrol adımları…) kim değiştirir (24 Aralık 2026 kullanıcı kararı):
 * sorumlusu ve işi yöneten. Ekip arkadaşı işi görür ve yorum yazar; geciken işin terminini sorumlusundan habersiz
 * ileri alamaz. Sorumlusu olmayan (havuzdaki) işi açan kişi de düzenler; üstlenen kişi aynı kayıtta düzenleyebilir.
 */
export function canEditTask(previous, state, actor, role, next = previous) {
  return (
    previous.assignees.includes(actor) ||
    (!previous.assignees.length && (previous.createdBy === actor || next.assignees.includes(actor))) ||
    canManageTask(previous, state, actor, role)
  );
}

// İçerik sayılmayanlar: kendi yetki kuralı olan alanlar ve sunucunun yazdığı damgalar. Yeni eklenen alan
// kendiliğinden korunur; serbest kalması isteniyorsa buraya yazılır.
const OWN_RULE_FIELDS = new Set([
  'status', 'assignees', 'assignee', 'kind', 'verified', 'verifiedBy', 'selfVerified', 'coordinator', 'teamId', 'relatedTeamIds', 'watchers',
  'waitingReason', 'waitingNote', 'closedAt', 'startedAt', 'completedAt', 'revisionCount', 'dueRevisionCount', 'originalDueAt',
  'createdBy', 'createdAt', 'createKey', 'recurrenceOf', 'recurrenceDay',
]);
const contentChanged = (previous, task) =>
  Object.keys(task).some((key) => !OWN_RULE_FIELDS.has(key) && JSON.stringify(previous[key]) !== JSON.stringify(task[key]));

/**
 * Kimi takipçi (izleyici) ekleyebilir (19 Aralık 2026 kullanıcı kararı B): işi yöneten herkesi ekler; yönetmeyen
 * yalnız işin ekiplerinden, kendisinin de bulunduğu ekipten birini (ve kendini) ekler. Takipçi işi görür, yani
 * ekip dışına açma kararı yönetene kalır. Yeni işte kişinin kendini koordinatör yazması yönetici yapmaz.
 * @returns {Set<string>|null} null: herkes eklenebilir
 */
export function watcherScope(task, previous, state, actor, role) {
  const manages = previous
    ? canManageTask(previous, state, actor, role)
    : canManageTask({ ...task, coordinator: '', createdBy: actor }, state, actor, role);
  if (manages) return null;
  const ids = taskTeamIds(previous || task);
  const allowed = new Set([actor]);
  for (const team of state.teams) {
    if (!team.active || !ids.includes(team.id)) continue;
    if (!team.members.includes(actor) && !team.leads.includes(actor)) continue;
    for (const email of [...team.members, ...team.leads]) allowed.add(email);
  }
  return allowed;
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Kişi bazlı iş yükünü (kişi başına açık iş, kalan emek, "yüklü" işareti) kimin göreceği. Kişiyi değerlendiren
 * görünümdür: alan yöneticisi herkesi, ekip lideri yönettiği ekiplerin üyelerini görür; üye ve görüntüleyici görmez,
 * kendi işi Benim panom'dadır (18 Aralık 2026 kullanıcı kararı). İşlerin kendisi ekipte ortak kalır (canAccessTask).
 * @returns {Set<string>|null} null: herkes; boş küme: kimse
 */
export function workloadPeople(state, actor, role) {
  if (role === 'owner') return null;
  let people = new Set();
  for (let team of state.teams)
    if (team.active && team.leads.includes(actor)) for (let email of [...team.members, ...team.leads]) people.add(email);
  return people;
}

/**
 * @param {object[]} [archivedTasks]  arşivdeki işler (erişim alanlarıyla): bağlı işi arşive giden engel, o işi
 *   görebilen kişiye görünmeye devam eder (engel çözülmeden listeden düşmez)
 */
export function visibleStateFor(merged, actor, role, archivedTasks = []) {
  let matchingTasks = merged.tasks.filter((task) => canAccessTask(task, merged, actor, role));
  let taskIds = new Set(matchingTasks.map((task) => task.id));
  for (let task of archivedTasks) if (canAccessTask(task, merged, actor, role)) taskIds.add(task.id);
  return {
    ...merged,
    tasks: matchingTasks,
    templates: merged.templates.filter(
      (template) => !taskTeamIds(template.task).length || canAccessTask(template.task, merged, actor, role),
    ),
    blockers: merged.blockers.filter((blocker) => !blocker.task || taskIds.has(blocker.task)),
  };
}

/**
 * @param {Set<string>|null} [only] verilirse yalnız bu işlerin yetkisi denetlenir (diğerleri değişmemiş, kayıtlı işlerdir)
 * @param {object[]} [archivedTasks] engellerin bağlı olduğu arşivdeki işler (görünürlük visibleStateFor ile aynı)
 */
export function assertPermittedChanges(current, proposed, actor, role, only = null, archivedTasks = []) {
  if (role !== 'owner') {
    for (let teamId of new Set([
      ...current.teams.map((team) => team.id),
      ...proposed.teams.map((team) => team.id),
    ])) {
      let currentTeam = current.teams.find((team) => team.id === teamId);
      let proposedTeam = proposed.teams.find((team) => team.id === teamId);
      if (
        JSON.stringify(currentTeam) !== JSON.stringify(proposedTeam) &&
        (!currentTeam || !proposedTeam || !currentTeam.leads.includes(actor))
      ) {
        throw Error('Yalnızca yöneticisi olduğunuz ekibin tanımını değiştirebilirsiniz.');
      }
      // Eş lider yalnız alan yöneticisinden (19 Aralık 2026 kararı B): lider başka ekipten birini lider yapıp
      // ekibin işlerini ona yönettiriyordu. Lider üye ekler/çıkarır; liderlik değişmez.
      if (currentTeam && proposedTeam && !sameSet(currentTeam.leads, proposedTeam.leads)) throw Error(LEAD_DENIED);
    }
  }
  // Önerilen durum zaten yeni nesnelerden oluşur (doğrulama çıktısı); derin kopya gerekmez
  let merged = { ...proposed, tasks: [...proposed.tasks], templates: [...proposed.templates], blockers: [...proposed.blockers] };
  // Silme yalnız alan yöneticisine (Tur 2, 19 Aralık 2026): arayüzde silme yok, iş "İptal" ile kapanır. API'den gelen
  // silme isteği ekip üyesine başkasının işini, projeyi, kararı ve engeli iz bırakmadan sildiriyordu.
  if (role !== 'owner') {
    for (let collection of ['projects', 'decisions']) {
      let kept = new Set(proposed[collection].map((e) => e.id));
      if (current[collection].some((e) => !kept.has(e.id))) throw Error(DELETE_DENIED);
    }
  }
  for (let collection of ['tasks', 'templates', 'blockers']) {
    let visible = visibleStateFor(current, actor, role, archivedTasks)[collection];
    let visibleIds = new Set(visible.map((e) => e.id));
    if (role !== 'owner') {
      let kept = new Set(proposed[collection].map((e) => e.id));
      if (visible.some((e) => !kept.has(e.id))) throw Error(DELETE_DENIED);
    }
    let hidden = current[collection].filter((e) => !visibleIds.has(e.id));
    let hiddenIds = new Set(hidden.map((e) => e.id));
    if (merged[collection].some((e) => hiddenIds.has(e.id))) {
      throw Error('Bu kaydı değiştirme yetkiniz yok.');
    }
    merged[collection] = [...merged[collection], ...hidden];
  }
  let currentById = new Map(current.tasks.map((e) => [e.id, e]));
  for (let task of merged.tasks) {
    if (only && !only.has(task.id) && currentById.get(task.id) === task) continue;
    let previous = currentById.get(task.id);
    if (previous && previous.status !== task.status && !canChangeStatus(previous, current, actor, role, task)) {
      throw Error(STATUS_DENIED);
    }
    if (previous && !sameSet(previous.assignees, task.assignees) && !canManageTask(previous, current, actor, role)) {
      // Havuzdaki (sorumlusuz) işi kendine almak serbest; başkasının işini devralmak ya da devretmek lidere kalır
      if (!(previous.assignees.length === 0 && sameSet(task.assignees, [actor]))) throw Error(ASSIGN_DENIED);
    }
    if (previous && previous.verified !== task.verified && !canManageTask(previous, current, actor, role)) {
      throw Error(VERIFY_DENIED);
    }
    if (previous && previous !== task) {
      if (!canEditTask(previous, current, actor, role, task) && contentChanged(previous, task)) throw Error(CONTENT_DENIED);
      // Doğrulama kuralını kaldırmak da doğrulamaktır: işi yapan kutuyu kapatıp ikinci gözü atlayamaz (24 Aralık 2026)
      if (
        previous.requireApproval &&
        (previous.requireApproval !== task.requireApproval || previous.criteria !== task.criteria) &&
        !canManageTask(previous, current, actor, role)
      ) {
        throw Error(APPROVAL_DENIED);
      }
    }
    // Ekip ve koordinatör de yönetimdir (Tur 2): üye kendini koordinatör yapıp sorumluyu değiştiriyor, ya da ekibi
    // kaldırıp işi lidere görünmez yapıyordu. İlgili ekip eklemek (üyesi olduğu ekip) serbest kalır, çıkarmak değil.
    if (
      previous &&
      !canManageTask(previous, current, actor, role) &&
      (previous.coordinator !== task.coordinator ||
        previous.teamId !== task.teamId ||
        previous.relatedTeamIds.some((teamId) => !task.relatedTeamIds.includes(teamId)))
    ) {
      throw Error(ROUTE_DENIED);
    }
    // Takipçi işi görür: başka ekipten takipçiyi yalnız yöneten ekler (19 Aralık 2026 kararı B)
    const addedWatchers = task.watchers.filter((email) => !(previous?.watchers || []).includes(email));
    if (addedWatchers.length && role !== 'owner') {
      const scope = watcherScope(task, previous, current, actor, role);
      if (scope && addedWatchers.some((email) => !scope.has(email))) throw Error(WATCH_DENIED);
    }
    if (!(previous && !canAccessTask(previous, current, actor, role))) {
      if (!canAccessTask(task, merged, actor, role)) {
        throw Error('Yalnızca üyesi olduğunuz veya sorumlusu olduğunuz ekibe iş oluşturabilirsiniz.');
      }
      if (
        role !== 'owner' &&
        taskTeamIds(task).some(
          (e) =>
            !(previous ? taskTeamIds(previous) : []).includes(e) &&
            !merged.teams.some((team) => team.id === e && team.active && team.members.includes(actor)),
        )
      ) {
        throw Error('Yeni ilgili ekip eklemek için o ekibe üyelik veya yönetici yetkisi gerekir.');
      }
      if (
        taskTeamIds(task).some(
          (e) =>
            !merged.teams.some((team) => team.id === e && team.active) &&
            !taskTeamIds(
              previous || {
                ...task,
                teamId: '',
                relatedTeamIds: [],
              },
            ).includes(e),
        )
      ) {
        throw Error('Pasif ekibe yeni iş yönlendirilemez.');
      }
    }
  }
  return merged;
}

export function validateMembership(next, current, members) {
  let activeEmails = new Set(members.filter((member) => member.active === 1).map((member) => member.email));
  let editorEmails = new Set(
    members.filter((member) => member.active === 1 && member.role !== 'viewer').map((member) => member.email),
  );
  for (let team of next.teams) {
    let previousTeam = current.teams.find((e) => e.id === team.id);
    if (team.members.some((member) => !activeEmails.has(member) && !previousTeam?.members.includes(member))) {
      return 'Ekibe yalnızca aktif kişiler eklenebilir.';
    }
    if (team.leads.some((email) => !editorEmails.has(email) && !previousTeam?.leads.includes(email))) {
      return 'Ekip yöneticisi aktif ve düzenleme yetkili olmalı.';
    }
  }
  let currentById = new Map(current.tasks.map((e) => [e.id, e]));
  for (let task of next.tasks) {
    let previousTask = currentById.get(task.id);
    if (
      task.coordinator &&
      !editorEmails.has(task.coordinator) &&
      task.coordinator !== previousTask?.coordinator
    ) {
      return 'Koordinatör aktif ve düzenleme yetkili olmalı.';
    }
  }
  return null;
}

export function poolTasks(workspace, user, role, teamScope = 'all') {
  return workspace.tasks.filter(
    (task) =>
      task.teamId &&
      !task.assignees.length &&
      !['done', 'cancelled'].includes(task.status) &&
      canAccessTask(task, workspace, user, role) &&
      (teamScope === 'all' || taskTeamIds(task).includes(teamScope)),
  );
}

export const FIELD_LABELS = {
  teamId: 'Ana ekip',
  relatedTeamIds: 'İlgili ekipler',
  coordinator: 'Koordinatör',
  workType: 'İş kategorisi',
  waitingReason: 'Bekleme nedeni',
  waitingNote: 'Bekleme açıklaması',
  title: 'İş başlığı',
  description: 'İş tarifi',
  assignees: 'Sorumlular',
  watchers: 'Takipçiler',
  kind: 'Atama biçimi',
  plannedStart: 'Başlangıç tarihi',
  dueAt: 'Termin tarihi',
  date: 'Hedef gün',
  status: 'Statü',
  priority: 'Öncelik',
  phase: 'Operasyon',
  project: 'Proje',
  checklist: 'Kontrol adımları',
  checklistRequired: 'Kontrol zorunluluğu',
  estimatedMinutes: 'Tahmini emek',
  criteria: 'Kabul ölçütü',
  verified: 'Doğrulama',
  requireApproval: 'Kabul zorunluluğu',
  depends: 'Ön koşullar',
  recurrence: 'Tekrar',
  trackTime: 'Süre takibi',
  notifyEmail: 'E-posta tercihi',
};

export function stampTaskMetadata(task, previous, actor, now) {
  let timestamp = new Date(now).toISOString();
  task.createdBy = previous?.createdBy || actor;
  task.createdAt = previous?.createdAt || timestamp;
  if (!previous && !task.plannedStart) {
    task.plannedStart = timestamp;
  }
  task.startedAt = previous?.startedAt || (task.status === 'doing' ? timestamp : '');
  task.completedAt =
    task.status === 'done' ? (previous?.status === 'done' ? previous.completedAt : timestamp) : '';
  task.closedAt = ['done', 'cancelled'].includes(task.status)
    ? previous && previous.status === task.status
      ? previous.closedAt || previous.completedAt || ''
      : timestamp
    : '';
  task.assignee = task.assignees[0] || '';
  // Doğrulayanı sunucu yazar; sorumlu kendi işini doğruladıysa kayıt "kendi doğruladı" diye işaretlenir (kararı C)
  if (!task.verified) {
    task.verifiedBy = '';
    task.selfVerified = false;
  } else if (previous?.verified) {
    task.verifiedBy = previous.verifiedBy || '';
    task.selfVerified = !!previous.selfVerified;
  } else {
    task.verifiedBy = actor;
    task.selfVerified = task.assignees.includes(actor) || !!previous?.assignees.includes(actor);
  }
  for (let step of task.checklist) {
    let previousStep = previous?.checklist.find((e) => e.id === step.id);
    step.doneBy = step.done ? (previousStep?.done ? previousStep.doneBy : actor) : '';
    step.doneAt = step.done ? (previousStep?.done ? previousStep.doneAt : timestamp) : '';
  }
  let changes = previous
    ? Object.entries(FIELD_LABELS)
        .filter(([key]) => !(key === 'date' && (task.dueAt || previous.dueAt)))
        .filter(([key]) => JSON.stringify(previous[key]) !== JSON.stringify(task[key]))
        .map(([key, value]) => ({
          field: key,
          label: value,
          before: previous[key],
          after: task[key],
        }))
    : [];
  let dueChanged = !!(previous && (previous.dueAt !== task.dueAt || previous.date !== task.date));
  task.revisionCount = (previous?.revisionCount || 0) + +!!changes.length;
  task.dueRevisionCount = (previous?.dueRevisionCount || 0) + +!!dueChanged;
  task.originalDueAt = previous
    ? previous.originalDueAt || terminIso(previous) || terminIso(task)
    : terminIso(task);
  return {
    changes,
    dueChanged,
  };
}

export const DEFAULT_NOTIFY_POLICY = {
  assigned: true,
  status: true,
  comment: true,
  completed: true,
  managers: true,
};

/**
 * Aynı adlı (büyük/küçük harf ve Türkçe harf farkı gözetmeden) başka bir ekip; yoksa undefined.
 * "Öğrenme" adıyla ikinci ekip sessizce kaydediliyordu (çok gözlü tarama M29).
 */
export function teamNameClash(teams, team) {
  const name = foldSearch(team.name.trim());
  return teams.find((other) => other.id !== team.id && foldSearch(other.name.trim()) === name);
}
