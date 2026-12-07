// "Benim panom" MCP App'inin görünüm mantığı (src/mcp-app/panom.js): veriden bölümleri ve her kartta hangi düğmelerin
// olacağını hesaplar. DOM'a dokunmaz; sunucu da (metin özeti) kullanır. Node'da test edilir (tests/unit/mcpBoard.test.js).

// Metinler iki dilde: veri `dil: 'en'` taşıyorsa pano ve özet İngilizce yazılır (MCP aracındaki `dil` girdisi).
const TEXT = {
  tr: {
    sections: [
      ['geciken', 'Geciken', 'late', 'Geciken işin yok.'],
      ['bugun', 'Bugün', 'today', 'Bugün termini olan işin yok.'],
      ['buHafta', 'Bu hafta', 'week', 'Bu hafta termini olan işin yok.'],
      ['sorumluBekleyenEkipIsleri', 'Ekibinde sorumlu bekleyen', 'pool', ''],
    ],
    priority: { urgent: 'Acil', high: 'Yüksek', normal: '', low: 'Düşük' },
    months: ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'],
    claim: 'Üstlen', start: 'Başla', done: 'Tamamla', noDue: 'Terminsiz', postponed: (n) => `${n}× ertelendi`,
    summary: (c) => [`${c.geciken} geciken`, `${c.bugun} bugün`, `${c.buHafta} bu hafta`, c.pool ? `${c.pool} ekipte sorumlu bekleyen` : ''],
    board: 'Pano', noDueLower: 'terminsiz',
  },
  en: {
    sections: [
      ['geciken', 'Overdue', 'late', 'Nothing overdue.'],
      ['bugun', 'Today', 'today', 'Nothing due today.'],
      ['buHafta', 'This week', 'week', 'Nothing due this week.'],
      ['sorumluBekleyenEkipIsleri', 'Team tasks without an assignee', 'pool', ''],
    ],
    priority: { urgent: 'Urgent', high: 'High', normal: '', low: 'Low' },
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    claim: 'Take it', start: 'Start', done: 'Complete', noDue: 'No due date', postponed: (n) => `postponed ${n}×`,
    summary: (c) => [`${c.geciken} overdue`, `${c.bugun} today`, `${c.buHafta} this week`, c.pool ? `${c.pool} team tasks without an assignee` : ''],
    board: 'Board', noDueLower: 'no due date',
  },
};
const T = (lang) => TEXT[lang === 'en' ? 'en' : 'tr'];

export const sectionList = (lang) => T(lang).sections.map(([key, title, tone, empty]) => ({ key, title, tone, empty }));
export const SECTIONS = sectionList('tr');
export const PRIORITY = TEXT.tr.priority;

/** "2026-11-20" → "20 Kas" (en: "20 Nov") */
export function shortDay(day, lang = 'tr') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  return m ? `${Number(m[3])} ${T(lang).months[Number(m[2]) - 1]}` : '';
}

/** Bir kartta gösterilecek düğmeler. Sahipsiz ekip işi için durum düğmesi yok, "Üstlen" var. */
export function actionsFor(task, sectionKey, me, lang = 'tr') {
  const t = T(lang);
  const dil = lang === 'en' ? { dil: 'en' } : {};
  if (sectionKey === 'sorumluBekleyenEkipIsleri') {
    return [{ label: t.claim, tool: 'sorumlu_ata', args: { isId: task.id, sorumlular: [me], ...dil } }];
  }
  const actions = [];
  if (task.durum === 'todo') actions.push({ label: t.start, tool: 'durum_degistir', args: { isId: task.id, durum: 'doing', ...dil } });
  actions.push({ label: t.done, tool: 'durum_degistir', args: { isId: task.id, durum: 'done', ...dil }, primary: true });
  return actions;
}

/** Araç sonucundan ekranda gösterilecek bölümler; boş "sorumlu bekleyen" bölümü gizlenir. */
export function sectionsFor(data) {
  const lang = data?.dil;
  const t = T(lang);
  return sectionList(lang).map((section) => ({
    ...section,
    items: (data?.[section.key] || []).map((task) => ({
      ...task,
      meta: [task.termin ? shortDay(task.termin, lang) : t.noDue, t.priority[task.oncelik], task.ekip, task.terminRevizyonu ? t.postponed(task.terminRevizyonu) : '']
        .filter(Boolean)
        .join(' · '),
      actions: actionsFor(task, section.key, data?.kullanici, lang),
    })),
  })).filter((section) => section.items.length || section.empty);
}

/** Model için kısa özet: arayüzü olmayan istemcilerde de anlamlı metin. */
export function summaryText(data) {
  const lang = data?.dil;
  const t = T(lang);
  const n = (key) => (data?.[key] || []).length;
  const parts = t.summary({ geciken: n('geciken'), bugun: n('bugun'), buHafta: n('buHafta'), pool: n('sorumluBekleyenEkipIsleri') }).filter(Boolean);
  const lines = sectionList(lang).flatMap((s) => (data?.[s.key] || []).map((x) => `- [${s.title}] ${x.baslik} (${x.termin || t.noDueLower}, id: ${x.id})`));
  return `${t.board}: ${parts.join(', ')}.` + (lines.length ? '\n' + lines.join('\n') : '');
}
