// İnce servis katmanı: "tek iş, tek değişiklik" komutları.
//
// Neden var? Web arayüzü değişiklikleri `save` ile tüm çalışma alanını göndererek kaydeder.
// Bu arayüz için uygun, ama MCP gibi dış istemciler için riskli: tek bir işin durumunu
// değiştirmek için bütün verinin gönderilmesi gerekir.
//
// Bu katman kural YAZMAZ. Her komut:
//   1) güncel durumu kullanıcının gözünden okur (service.get),
//   2) yalnızca hedef işi değiştirir,
//   3) sonucu yine `save` üzerinden kaydeder.
// Böylece yetki, termin, bildirim ve geçmiş kuralları tek yerde (workspaceService) kalır.
//
// MCP araçları ve ileride başka kapılar (ör. REST API) bu komutları çağırır.
import { terminAni } from './termin.js';
import { completionIssues, taskObstacles } from './taskRules.js';
import { agendaFor } from './digest.js';
import { buildDashboardStats } from './dashboardStats.js';
import { gorunen, workloadPeople } from './workspaceModel.js';
import { projectSummaries, wholePercent } from './projectStats.js';
import { adAnahtari, adBul } from './ortak-metin.js';
import { gunSonu, kurulumGunu } from './saat-dilimi.js';

const STATUSES = ['todo', 'doing', 'done', 'cancelled'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const STATUS_LABELS = { todo: 'Yapılacak', doing: 'Devam ediyor', done: 'Tamamlandı', cancelled: 'İptal' };
export const PRIORITY_LABELS = { low: 'Düşük', normal: 'Normal', high: 'Yüksek', urgent: 'Acil' };

/**
 * Ekip ya da projeyi kimliğiyle ya da adıyla bulur. Ad ortak anahtarla karşılaştırılır: büyük/küçük harf, boşluk ve Unicode
 * yazımı (telefonda "ü" iki karakter gelebilir) farkı başka ad sayılmaz. Birebir aynı yazılan önce gelir; kalan birden çoksa seçilmez.
 */
const adlaBul = (liste, aranan) => {
  const ayni = liste.filter((x) => adAnahtari(x.name) === adAnahtari(aranan));
  return liste.find((x) => x.id === aranan) || ayni.find((x) => x.name === aranan) || (ayni.length === 1 ? ayni[0] : undefined);
};

const isOpen = (task) => !['done', 'cancelled'].includes(task.status);
const dueTime = terminAni;

/** Terminin kabul edildiği aralık: bugünden en çok bu kadar yıl ileri / geri. */
export const DUE_YEARS_AHEAD = 10;
export const DUE_YEARS_BACK = 1;

/**
 * "2026-11-20" → gün sonu (kurulumun saatiyle) UTC zamanı; uygulamanın hızlı ekleme davranışıyla aynı.
 * Date.parse takvimde olmayan günü sessizce kaydırır ("2027-02-30" → 2 Mart): Claude kullanıcıya yanlış
 * günü söylemesin diye gün, ay, yıl geri okunup karşılaştırılır. Uzak yıllar (9999) yazım hatasıdır.
 * (Kullanıcı gibi deneyen ajanın ilk turunda bulundu: docs/AJAN.md, bulgu 2 ve 3.)
 */
export function dueFromDay(day, now = Date.now()) {
  const text = String(day || '');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) {
    throw Error('Termin YYYY-AA-GG biçiminde olmalı (ör. 2026-11-20).');
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw Error(`Takvimde olmayan bir gün: ${text}. Ayın gün sayısını kontrol et.`);
  }
  const thisYear = new Date(now).getUTCFullYear();
  if (y > thisYear + DUE_YEARS_AHEAD || y < thisYear - DUE_YEARS_BACK) {
    throw Error(`Termin yılı ${thisYear - DUE_YEARS_BACK} ile ${thisYear + DUE_YEARS_AHEAD} arasında olmalı (yazılan: ${y}).`);
  }
  const ms = gunSonu(text);
  if (Number.isNaN(ms)) throw Error('Geçerli bir termin tarihi girin.');
  return new Date(ms).toISOString();
}

/** Dış istemcilere dönen sade iş özeti: ham veri yerine okunması kolay alanlar. */
export function summarizeTask(task, state, now = Date.now()) {
  const due = dueTime(task);
  return {
    id: task.id,
    baslik: task.title,
    durum: task.status,
    durumEtiketi: STATUS_LABELS[task.status],
    oncelik: task.priority,
    sorumlular: task.assignees,
    ekip: state.teams.find((team) => team.id === task.teamId)?.name || '',
    proje: state.projects.find((project) => project.id === task.project)?.name || '',
    termin: due === null ? '' : kurulumGunu(due),
    ilkTermin: task.originalDueAt ? kurulumGunu(Date.parse(task.originalDueAt)) : '',
    terminRevizyonu: task.dueRevisionCount,
    geciken: isOpen(task) && due !== null && due < now,
  };
}

/**
 * @param {ReturnType<import('./workspaceService.js').createWorkspaceService>} service
 * @param {{ newId: () => string, now?: () => number }} options
 */
const TEKRAR_PENCERESI_MS = 10 * 60 * 1000;
/** Ad karşılaştırması: büyük/küçük harf ve I/ı/İ/i farkı yok sayılır ("ISG" = "isg" = "İSG"). */
const katla = adAnahtari;

export function createTaskCommands(service, { newId, now = () => Date.now() }) {
  /** Çalışma alanı belirtilmemişse ve kullanıcının tek alanı varsa onu seçer. */
  function resolveWorkspace(actor, workspaceId) {
    const { workspaces } = service.get(actor, '');
    if (workspaceId) {
      // MCP turu (19 Aralık 2026): model kimlik yerine adı da verebilir (ad, büyük/küçük harf duyarsız).
      const key = katla(workspaceId);
      const hit = workspaces.find((w) => w.id === workspaceId || katla(w.name) === key);
      if (hit) return hit.id;
      // Bulunamayan değer olduğu gibi geçer: servis kapsam/erişim iletisini verir (kapsamlı bağlantı kendi iletisini korur).
      return workspaceId;
    }
    if (workspaces.length === 1) return workspaces[0].id;
    if (!workspaces.length) throw Error('Üyesi olduğun bir çalışma alanı yok.');
    throw Error(
      'Birden fazla çalışma alanın var, birini seç: ' + workspaces.map((w) => `${w.name} (${w.id})`).join(', '),
    );
  }

  function snapshot(actor, workspaceId, taskId = '') {
    const id = resolveWorkspace(actor, workspaceId);
    return { id, ...service.get(actor, id, taskId) };
  }

  /**
   * Tek bir işi değiştirip `save` ile kaydeder. Bu arada başka biri kaydettiyse
   * (revizyon çakışması) güncel veriyle bir kez daha dener: değişiklik her seferinde
   * yeniden hesaplandığı için başkasının değişikliği ezilmez.
   */
  function mutateTask(actor, workspaceId, taskId, change, reason = '') {
    for (let attempt = 0; ; attempt++) {
      const snap = snapshot(actor, workspaceId);
      const index = snap.state.tasks.findIndex((task) => task.id === taskId);
      if (index < 0) throw Error('İş bulunamadı ya da erişimin yok.');
      const next = structuredClone(snap.state);
      next.tasks[index] = change(structuredClone(next.tasks[index]), next, snap);
      try {
        const result = service.post(actor, { action: 'save', id: snap.id, revision: snap.revision, state: next, reason });
        const saved = result.state.tasks.find((task) => task.id === taskId);
        // Değişiklik sonrası iş artık görünmüyorsa (ör. başka ekibe atandı) yalnızca onay döner.
        return saved ? summarizeTask(saved, result.state, now()) : { id: taskId, kaydedildi: true };
      } catch (error) {
        if (attempt === 0 && /Kayıt değişti/.test(error.message)) continue;
        throw error;
      }
    }
  }

  const editors = (snap) => snap.members.filter((m) => m.active && m.role !== 'viewer').map((m) => m.email);

  function normalizeAssignees(list, snap, actor) {
    const emails = [...new Set((list || []).map((e) => (e === 'ben' ? actor : String(e).trim().toLowerCase())))];
    const allowed = editors(snap);
    const unknown = emails.filter((e) => !allowed.includes(e));
    if (unknown.length) throw Error('Aktif ekip üyesi seçin: ' + unknown.join(', '));
    return emails;
  }

  return {
    resolveWorkspace,

    /** Filtreli iş listesi. `sorumlu: 'ben'` kullanıcının kendisi demektir. */
    listTasks(actor, { calismaAlani, durum, sorumlu, ekip, proje, geciken, limit = 50 } = {}) {
      const snap = snapshot(actor, calismaAlani);
      const t = now();
      const who = sorumlu === 'ben' ? actor : sorumlu?.toLowerCase();
      // Bilinmeyen ekip/proje/kişi sessizce boş liste döndürmez: model "hiç iş yok" diye yanlış cevap verirdi (MCP turu, 19 Aralık 2026).
      const tanidik = (list, value, bulunamadi) => {
        const key = katla(value);
        if (list.some((x) => x.id === value || katla(x.name) === key)) return;
        const yakin = adBul(value, list.map((x) => x.name)), adlar = list.map((x) => x.name);
        // Yalnız harfi farklı yazılan ad ("siparis" → "Sipariş") da öneri olur: süzgeç adı birebir arar
        const oneriler = yakin.indeks >= 0 ? [adlar[yakin.indeks]] : yakin.oneriler;
        // Her parça kendi satırında: İngilizcede satır satır çevrilir, yazılan ad olduğu gibi kalır.
        throw Error(bulunamadi + value + '\n' + (oneriler.length ? 'Bunu mu demek istediniz: ' + oneriler.join(', ') : 'Seçenekler: ' + adlar.join(', ')));
      };
      if (ekip) tanidik(snap.state.teams, ekip, 'Ekip bulunamadı: ');
      if (proje) tanidik(snap.state.projects, proje, 'Proje bulunamadı: ');
      if (who && !snap.members.some((m) => m.email === who)) throw Error('Kişi bu çalışma alanında üye değil: ' + sorumlu + '\n' + 'Kendin için "ben" yaz.');
      const ad = katla;
      let tasks = snap.state.tasks.filter((task) => {
        if (durum === 'acik' ? !isOpen(task) : durum && task.status !== durum) return false;
        if (who && !task.assignees.includes(who)) return false;
        if (ekip && task.teamId !== ekip && ad(snap.state.teams.find((x) => x.id === task.teamId)?.name || '') !== ad(ekip)) return false;
        if (proje && task.project !== proje && ad(snap.state.projects.find((x) => x.id === task.project)?.name || '') !== ad(proje)) return false;
        return true;
      });
      let summaries = tasks.map((task) => summarizeTask(task, snap.state, t));
      if (geciken) summaries = summaries.filter((s) => s.geciken);
      summaries.sort((a, b) => (a.termin || '9999').localeCompare(b.termin || '9999'));
      return { toplam: summaries.length, isler: summaries.slice(0, Math.min(Math.max(1, limit), 200)) };
    },

    /** Kişinin gündemi: sabah özeti e-postasıyla aynı hesap (agendaFor). */
    myAgenda(actor, { calismaAlani } = {}) {
      const snap = snapshot(actor, calismaAlani);
      const agenda = agendaFor(snap.state, { email: actor, role: snap.role }, now());
      const list = (tasks) => tasks.map((task) => summarizeTask(task, snap.state, now()));
      return {
        geciken: list(agenda.overdue),
        bugun: list(agenda.today),
        buHafta: list(agenda.week),
        sorumluBekleyenEkipIsleri: list(agenda.pool),
      };
    },

    /** Ekip panosundaki sayılar: arayüzle aynı hesap (buildDashboardStats). Ekip verilmezse tüm görünen işler. */
    teamStatus(actor, { calismaAlani, ekip } = {}) {
      const snap = snapshot(actor, calismaAlani);
      let state = snap.state;
      if (ekip) {
        const team = adlaBul(state.teams, ekip);
        if (!team) throw Error('Ekip bulunamadı: ' + ekip);
        state = { ...state, tasks: state.tasks.filter((task) => task.teamId === team.id || task.relatedTeamIds.includes(team.id)) };
      }
      const t = now();
      const people = workloadPeople(snap.state, actor, snap.role);
      const stats = buildDashboardStats(state, snap.members, snap.times, t, 7, snap.state.tasks, people);
      const top = (tasks) => tasks.slice(0, 10).map((task) => summarizeTask(task, snap.state, t));
      const rate = (part, all) => (all.length ? wholePercent(part.length, all.length) : null);
      return {
        acik: stats.open.length,
        geciken: top(stats.late),
        gecikenSayisi: stats.late.length,
        sorumluBekleyen: top(stats.unassigned),
        engelli: top(stats.blocked),
        onayBekleyen: top(stats.review),
        terminsiz: stats.undated.length,
        son7GundeTamamlanan: stats.completed.length,
        zamanindaOrani: rate(stats.onTime, stats.datedCompleted),
        ilkTermineGoreZamanindaOrani: rate(stats.originalOnTime, stats.originalDated),
        ...(stats.workloadHidden
          ? { isYuku: 'Kişi bazlı iş yükünü alan yöneticisi ve ekip lideri (kendi ekibi) görür; kendi işlerin için gundemim.' }
          : {
            isYuku: stats.workload.map((m) => ({
              kisi: m.name || m.email,
              eposta: m.email,
              acikIs: m.count,
              geciken: m.late,
              yuklu: m.overloaded,
            })),
            isYukuDengesi: {
              medyanAcikIs: stats.balance.median,
              enFazla: stats.balance.max,
              enAz: stats.balance.min,
              yukluKisiSayisi: stats.balance.overloaded.length,
              kural: 'Yüklü: açık işi medyanın 1,5 katını ve medyan + 2 işi aşan kişi (en az 3 kişilik ekipte).',
            },
          }),
        gecikmeBaglami: {
          engelliYaDaBagimli: stats.lateContext.blocked,
          sorumluYok: stats.lateContext.unassigned,
          sorumlusuYuklu: stats.lateContext.overloaded,
          gorunurNedenYok: stats.lateContext.unexplained,
          not: 'Gecikmeyi kişiyle konuşmadan önce iş yükü, engel/ekipman ve eğitim ihtiyacı kontrol edilir.',
        },
        onumuzdeki7Gun: stats.upcoming.map((day) => ({ gun: day.date, isSayisi: day.tasks.length })),
      };
    },

    /** Açık engeller ve bitmemiş ön koşullar yüzünden duran işler. */
    listBlockers(actor, { calismaAlani } = {}) {
      const snap = snapshot(actor, calismaAlani);
      const t = now();
      return snap.state.tasks
        .filter((task) => isOpen(task) && taskObstacles(task, snap.state).length)
        .map((task) => ({
          ...summarizeTask(task, snap.state, t),
          engeller: taskObstacles(task, snap.state),
          cozumSorumlulari: snap.state.blockers
            .filter((b) => b.task === task.id && !b.resolved)
            .map((b) => b.owner || 'Belirlenmedi'),
        }));
    },

    /** Proje sağlığı: Projeler ekranıyla aynı hesap (projectSummaries). */
    projectStatus(actor, { calismaAlani } = {}) {
      const snap = snapshot(actor, calismaAlani);
      return projectSummaries(snap.state, now()).map((p) => ({
        id: p.id,
        ad: p.name,
        hedefTarih: p.date,
        durum: p.health,
        ilerleme: p.progress,
        acik: p.open,
        geciken: p.late,
        engelli: p.blocked,
        acikEngel: p.openBlockers,
      }));
    },

    /** İşin ayrıntısı, son yorumları ve tamamlanmak için eksik kalanlar. */
    taskDetail(actor, { calismaAlani, isId }) {
      const snap = snapshot(actor, calismaAlani, isId);
      const task = snap.state.tasks.find((x) => x.id === isId);
      if (!task) throw Error('İş bulunamadı ya da erişimin yok.');
      return {
        ...summarizeTask(task, snap.state, now()),
        aciklama: task.description,
        kabulOlcutu: task.criteria,
        // Kabul doğrulaması: sorumlu kendi işini doğruladıysa işaretli (19 Aralık 2026 kararı C)
        ...(task.requireApproval ? { dogrulandi: task.verified, kendiDogruladi: task.verified && task.selfVerified } : {}),
        kontrolListesi: task.checklist.map((s) => ({ id: s.id, metin: s.text, tamam: s.done })),
        tamamlamakIcinEksikler: isOpen(task) ? completionIssues(task, snap.state) : [],
        sonYorumlar: snap.comments.slice(0, 10).map((c) => ({ yazan: c.author, metin: c.body, zaman: new Date(c.created).toISOString() })),
      };
    },

    /** Kullanıcının çalışma alanları; her birinin ekip ve proje adlarıyla (iş açarken gerekir). */
    listWorkspaces(actor) {
      return service.get(actor, '').workspaces.map((w) => {
        const { state } = service.get(actor, w.id);
        return {
          id: w.id,
          ad: w.name,
          rol: w.role,
          ekipler: state.teams.filter((t) => t.active).map((t) => ({ id: t.id, ad: t.name })),
          projeler: state.projects.map((p) => ({ id: p.id, ad: p.name })),
        };
      });
    },

    /** `ekip` ve `proje` adı ya da kimliği olabilir. */
    createTask(actor, { calismaAlani, baslik, aciklama = '', ekip = '', sorumlular = [], termin = '', oncelik = 'normal', proje = '', tekrarAnahtari = '', yineDeAc = false }) {
      const snap = snapshot(actor, calismaAlani);
      if (!gorunen(String(baslik || ''))) throw Error('İşin adını yaz.');
      // Çift kayıt koruması (MCP turu, 19 Aralık 2026): bağlantı kopunca model isteği yeniden gönderebilir.
      // 1) Tekrar anahtarı aynıysa mevcut iş döner. 2) Anahtar yoksa da aynı kişinin aynı başlıkla son 10 dakikada
      // açtığı iş döner (modelin işbirliğine dayanmaz); kullanıcı gerçekten ikinci işi isterse yineDeAc.
      const ayniBaslik = katla;
      const onceki = snap.state.tasks.find((task) => task.createdBy === actor && (
        (tekrarAnahtari && task.createKey === tekrarAnahtari)
        || (!yineDeAc && ayniBaslik(task.title) === ayniBaslik(baslik) && now() - (Date.parse(task.createdAt) || 0) < TEKRAR_PENCERESI_MS)));
      if (onceki) {
        return { ...summarizeTask(onceki, snap.state, now()), tekrar: true, not: 'Bu iş az önce açılmıştı; yeni iş açılmadı.' };
      }
      if (!PRIORITIES.includes(oncelik)) throw Error('Öncelik şunlardan biri olmalı: ' + PRIORITIES.join(', '));
      const ekipId = ekip ? adlaBul(snap.state.teams, ekip)?.id : '';
      if (ekip && !ekipId) throw Error('Ekip bulunamadı: ' + ekip);
      const projeId = proje ? adlaBul(snap.state.projects, proje)?.id : '';
      if (proje && !projeId) throw Error('Proje bulunamadı: ' + proje);
      const assignees = normalizeAssignees(sorumlular, snap, actor);
      const id = newId();
      const next = structuredClone(snap.state);
      next.tasks.push({
        id,
        title: String(baslik).trim(),
        description: aciklama,
        status: 'todo',
        priority: oncelik,
        teamId: ekipId,
        project: projeId,
        assignees,
        kind: assignees.length > 1 ? 'shared' : 'individual',
        plannedStart: new Date(now()).toISOString(),
        dueAt: termin ? dueFromDay(termin, now()) : '',
        date: termin || '',
        requireApproval: false,
        createKey: String(tekrarAnahtari || ''),
      });
      const result = service.post(actor, { action: 'save', id: snap.id, revision: snap.revision, state: next, reason: '' });
      const saved = result.state.tasks.find((task) => task.id === id);
      return saved ? summarizeTask(saved, result.state, now()) : { id, kaydedildi: true };
    },

    /** Durum değişikliği. "Tamamlandı" için arayüzdeki kurallar burada da uygulanır. */
    changeStatus(actor, { calismaAlani, isId, durum }) {
      if (!STATUSES.includes(durum)) throw Error('Durum şunlardan biri olmalı: ' + STATUSES.join(', '));
      return mutateTask(actor, calismaAlani, isId, (task, state) => {
        if (durum === 'done') {
          const issues = completionIssues(task, state);
          if (issues.length) throw Error(['Bu iş henüz tamamlanamaz:', ...issues].join('\n'));
        }
        task.status = durum;
        return task;
      });
    },

    assignTask(actor, { calismaAlani, isId, sorumlular }) {
      return mutateTask(actor, calismaAlani, isId, (task, state, snap) => {
        task.assignees = normalizeAssignees(sorumlular, snap, actor);
        task.kind = task.assignees.length > 1 ? 'shared' : task.kind;
        return task;
      });
    },

    /** Termin değişikliği: gerekçe zorunlu, ilk termin ve revizyon sayısı korunur (stampTaskMetadata). */
    changeDue(actor, { calismaAlani, isId, termin, gerekce }) {
      if (!gorunen(String(gerekce || ''))) throw Error('Termin değişikliği için kısa bir gerekçe yazın.');
      const dueAt = dueFromDay(termin, now());
      return mutateTask(
        actor,
        calismaAlani,
        isId,
        (task) => {
          task.dueAt = dueAt;
          task.date = termin;
          return task;
        },
        gerekce,
      );
    },

    toggleChecklistItem(actor, { calismaAlani, isId, maddeId, tamam = true }) {
      return mutateTask(actor, calismaAlani, isId, (task) => {
        const step = task.checklist.find((s) => s.id === maddeId);
        if (!step) throw Error('Kontrol maddesi bulunamadı.');
        step.done = !!tamam;
        return task;
      });
    },

    addComment(actor, { calismaAlani, isId, metin }) {
      const id = resolveWorkspace(actor, calismaAlani);
      service.post(actor, { action: 'comment', id, task: isId, body: metin, requestId: newId() });
      return { ok: true };
    },
  };
}
