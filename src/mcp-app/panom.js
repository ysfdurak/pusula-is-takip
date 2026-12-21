// "Benim panom" MCP App'i: Claude'un içinde açılan etkileşimli pano.
//
// Akış:
//   1) Claude `panom` aracını çağırır → host bu sayfayı yalıtılmış bir iframe'de açar.
//   2) Aracın sonucu (structuredContent) `ontoolresult` ile gelir → pano çizilir.
//   3) Kullanıcı "Tamamla"ya basar → sayfa sunucuya DOĞRUDAN gitmez; host üzerinden
//      `durum_degistir` aracını çağırır (app.callServerTool). Yetki ve kurallar sunucuda uygulanır.
//   4) Başarılıysa pano yenilenir ve Claude'a ne olduğu bildirilir (updateModelContext).
//   5) Pano sohbetsiz de açılabilir (ext-apps 2.2 entrypoints): host aracı `{}` ile çağırır. Birden fazla çalışma alanı
//      varsa araç seçim listesi (`secim`) döndürür; seçilen alan host'ta saklanır (ui/set-view-state) ve pano bir
//      dahaki açılışta doğrudan o alanla gelir. Saklanan durum ne modele ne sunucuya gider.
//
// Güvenlik: iş adları kullanıcı girdisidir; DOM'a yalnızca textContent ile yazılır (innerHTML yok).
import { App, PostMessageTransport, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { sectionsFor } from '../shared/board.js';

const app = new App({ name: 'Pusula · Benim panom', version: '1.0.0' }, {});
const $board = document.getElementById('board');
const $status = document.getElementById('status');
const $who = document.getElementById('who');
let current = null;
// Dil: aracın sonucu `dil: 'en'` taşıyorsa İngilizce; sonuç gelmeden önce host'un diline bakılır.
let lang = 'tr';
const UI = {
  tr: { title: 'Benim panom', loading: 'Yükleniyor…', refresh: '↻ Yenile', detail: 'Ayrıntı', refreshing: 'Yenileniyor…', failed: 'İşlem yapılamadı.',
    boardFailed: 'Pano yüklenemedi.', boardFailedErr: 'Pano yüklenemedi: ', connErr: 'Bağlantı hatası: ', hostErr: 'Claude ile bağlantı kurulamadı: ',
    choose: 'Çalışma alanını seç', ask: (t) => `Pusula'daki "${t.baslik}" işinin ayrıntısını göster (id: ${t.id}).`,
    did: (t, a) => `Kullanıcı panodan "${t.baslik}" işi için "${a.label}" işlemini yaptı.` },
  en: { title: 'My board', loading: 'Loading…', refresh: '↻ Refresh', detail: 'Details', refreshing: 'Refreshing…', failed: 'The action could not be completed.',
    boardFailed: 'The board could not be loaded.', boardFailedErr: 'The board could not be loaded: ', connErr: 'Connection error: ', hostErr: 'Could not connect to Claude: ',
    choose: 'Choose a workspace', ask: (t) => `Show the details of the Pusula task "${t.baslik}" (id: ${t.id}).`,
    did: (t, a) => `From the board, the user did "${a.label}" on the task "${t.baslik}".` },
};
const t = () => UI[lang];
function setLang(next) {
  lang = next === 'en' ? 'en' : 'tr';
  document.documentElement.lang = lang;
  document.getElementById('title').textContent = t().title;
  document.getElementById('refresh').textContent = t().refresh;
}

function setStatus(text, isError = false) {
  $status.textContent = text;
  $status.className = isError ? 'error' : '';
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else if (k === 'className') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function render(data) {
  current = data;
  setLang(data.dil);
  $who.textContent = data.kullanici || '';
  $board.replaceChildren(
    ...sectionsFor(data).map((section) =>
      el('section', {}, [
        el('h2', {}, [
          el('span', { className: 'dot ' + section.tone }),
          el('span', { text: section.title }),
          el('span', { className: 'count', text: String(section.items.length) }),
        ]),
        ...(section.items.length
          ? section.items.map((task) => card(task))
          : [el('p', { className: 'empty', text: section.empty })]),
      ]),
    ),
  );
  setStatus('');
}

function card(task) {
  const msg = el('div', { className: 'msg' });
  const buttons = task.actions.map((action) => {
    const button = el('button', { type: 'button', className: action.primary ? 'primary' : '', text: action.label });
    button.addEventListener('click', () => run(action, task, button, msg));
    return button;
  });
  const detail = el('button', { type: 'button', className: 'link', text: t().detail });
  // Ayrıntıyı sohbete sor: Claude is_detayi aracıyla cevaplar (kullanıcı adına mesaj gönderilir)
  detail.addEventListener('click', () =>
    app.sendMessage({ role: 'user', content: [{ type: 'text', text: t().ask(task) }] }),
  );
  return el('div', { className: 'card' }, [
    el('div', { className: 'title', text: task.baslik }),
    el('div', { className: 'meta', text: task.meta }),
    el('div', { className: 'row' }, [...buttons, detail]),
    msg,
  ]);
}

async function run(action, task, button, msg) {
  const all = [...$board.querySelectorAll('button')];
  all.forEach((b) => (b.disabled = true));
  msg.textContent = '';
  try {
    const result = await app.callServerTool({ name: action.tool, arguments: { calismaAlani: current.calismaAlani, ...action.args } });
    if (result.isError) {
      // İş kuralı hatası (ör. "Zorunlu kontrol adımlarını tamamla") kartın altında gösterilir
      msg.textContent = result.content?.[0]?.text || t().failed;
      return;
    }
    await app.updateModelContext({
      content: [{ type: 'text', text: t().did(task, action) }],
    });
    await refresh();
  } catch (err) {
    msg.textContent = t().connErr + (err?.message || err);
  } finally {
    all.forEach((b) => (b.disabled = false));
  }
}

/** Araç çalışma alanı verilmeden çağrıldı ve birden fazla alan var: saklanan seçim varsa onu aç, yoksa düğmeleri göster. */
function choose(data) {
  setLang(data.dil);
  $who.textContent = data.kullanici || '';
  const saved = app.getHostContext()?.viewState;
  const hit = saved?.surum === 1 && data.secim.find((w) => w.id === saved.calismaAlani);
  if (hit) return open(hit.id, false);
  $board.replaceChildren(
    el('section', {}, [
      el('h2', { text: t().choose }),
      el('div', { className: 'row' }, data.secim.map((w) => {
        const button = el('button', { type: 'button', text: w.ad });
        button.addEventListener('click', () => open(w.id, true));
        return button;
      })),
    ]),
  );
  setStatus('');
}

async function open(calismaAlani, save) {
  current = { calismaAlani };
  await refresh();
  if (save) saveView({ surum: 1, calismaAlani });
}

/** Ekran durumunu host'ta sakla (ext-apps 2.2). Host desteklemiyorsa ya da salt okunursa (paylaşılan sohbet) sessizce geçer. */
async function saveView(state) {
  const caps = app.getHostCapabilities()?.viewState;
  if (!caps || caps.readOnly) return;
  try {
    await app.setViewState(state);
  } catch (err) {
    console.warn('Pano durumu saklanamadı:', err?.message || err);
  }
}

async function refresh() {
  setStatus(t().refreshing);
  try {
    const result = await app.callServerTool({ name: 'panom', arguments: { calismaAlani: current?.calismaAlani, ...(lang === 'en' ? { dil: 'en' } : {}) } });
    if (result.isError) return setStatus(result.content?.[0]?.text || t().boardFailed, true);
    if (result.structuredContent?.secim) return choose(result.structuredContent);
    render(result.structuredContent);
  } catch (err) {
    setStatus(t().boardFailedErr + (err?.message || err), true);
  }
}

function applyHost(context) {
  if (!current && /^en/i.test(context?.locale || '')) {
    setLang('en');
    setStatus(t().loading);
  }
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
}

// Olay dinleyicileri bağlanmadan ÖNCE kurulmalı; aksi halde ilk sonuç kaçabilir.
app.ontoolresult = (result) => {
  if (result.isError) return setStatus(result.content?.[0]?.text || t().boardFailed, true);
  const data = result.structuredContent;
  if (data?.secim) return choose(data);
  if (data) render(data);
};
app.onhostcontextchanged = applyHost;
document.getElementById('refresh').addEventListener('click', refresh);

app
  .connect(new PostMessageTransport(window.parent, window.parent))
  .then(() => applyHost(app.getHostContext()))
  .catch((err) => setStatus(t().hostErr + (err?.message || err), true));
