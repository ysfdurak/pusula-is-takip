import fs from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { ceviri } from './ceviri/vite-ceviri.js';

const sozluk = new URL('./src/shared/i18n/en.json', import.meta.url).pathname;
const runtime = '/src/i18n.js';

// Derleme çıktıları:
//   npm run build        → dist/                  tasarım demosu, web için parçalı (index.html + assets/; GitHub Pages kökü)
//                          dist-tek-dosya/index.html  aynı demo tek HTML dosyası: internetsiz, çift tıklamayla açılır
//                          (npm run build ikisini de üretir; Pages'te /pusula-internetsiz.html olarak indirilir)
//   npm run build:preview→ dist-preview/index.html (pilot önizlemesi: boş başlar, veriler tarayıcıda; tek dosya)
//   npm run build:pilot  → dist-pilot/index.html  (sunucu modu, aynı alan adındaki /api/workspace; tek dosya, sunucu
//                          bellekte br/gzip ile sıkıştırıp sunar)
// Neden demo parçalı: tek dosyada tarayıcı 930 KB'nin tamamı inmeden betiği başlatmıyordu; telefonda (1,6 Mbit/s,
// sıkıştırmasız) ilk ekran 5 sn'de geliyordu (Aralık 2026, tests/ekran kayma). Parçalı derlemede İngilizce sözlük yalnız
// İngilizce açılışta iner, demo şeridi HTML'de hazır gelir, açılışta gerekmeyen ekran ve pencereler sonradan yüklenir.
// Güvenlik politikası (CSP) yalnızca derlemede eklenir; geliştirme sunucusunu engellememesi için.
// Sunucu modunda form yalnız aynı siteye gönderilebilir (giriş ekranındaki "Örnek veriyle dene" bir POST formu);
// tarayıcı içi demolarda form hiç gönderilmez. Sayfadaki meta etiketi ile sunucunun CSP başlığı birlikte uygulanır,
// ikisinin de izin vermesi gerekir (Aralık 2026: meta etiketi 'none' kaldığı için düğme sessizce çalışmadı).
// Parçalı demo yalnız kendi kökünden betik, stil ve yazı tipi alır ('self'); ağ isteği (connect-src) yine yok.
const csp = (connect, form, self = '') =>
  `default-src 'none'; script-src ${self}'unsafe-inline'; style-src ${self}'unsafe-inline'; img-src data:; connect-src ${connect}; font-src ${self}data:; base-uri 'none'; form-action ${form}`;

export default defineConfig(({ mode }) => {
  const pilot = mode === 'pilot';
  const preview = mode === 'preview';
  const tekDosya = mode === 'tek-dosya';
  const parcali = !pilot && !preview && !tekDosya;
  return {
    // Parçalı demo GitHub Pages'te alt klasörde (/pusula-is-takip/) yayınlanır: adresler göreli
    base: parcali ? './' : '/',
    plugins: [
      // Türkçe arayüz metinlerini dile göre seçilen çağrılara çevirir (İngilizce: ?lang=en)
      ceviri({ sozluk, runtime }),
      react(),
      ...(parcali ? [acilis()] : [viteSingleFile()]),
      {
        name: 'pusula-csp',
        apply: 'build',
        transformIndexHtml(html) {
          const meta = `<meta http-equiv="Content-Security-Policy" content="${csp(pilot ? "'self'" : "'none'", pilot ? "'self'" : "'none'", parcali ? "'self' " : '')}" />`;
          // Kaynaktaki geliştirme CSP'si derlemede çıkarılır: sayfada iki farklı CSP etiketi kalıyordu (M63).
          // Derleme etiketi her yönergede ondan sıkı olduğu için etkili politika değişmez.
          return html
            .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, '')
            .replace('<title>', `${meta}\n    <title>`)
            .replace('İnternetsiz Tasarım Demosu', pilot ? 'Pilot' : preview ? 'Pilot Önizlemesi' : 'İnternetsiz Tasarım Demosu');
        },
      },
    ],
    build: {
      outDir: pilot ? 'dist-pilot' : preview ? 'dist-preview' : tekDosya ? 'dist-tek-dosya' : 'dist',
      ...(parcali && { rolldownOptions: { output: { codeSplitting: { groups: [{ name: acilisParcasi() }] } } } }),
    },
  };
});

// Açılışta (main.jsx'ten durağan içe aktarımla) gereken her şey tek parçada ("uygulama") toplanır. Toplanmazsa paketleyici
// sonradan yüklenen ekranlarla ortak modülleri onlarca küçük parçaya böler; her biri ayrı istek olur ve açılış CSS'iyle
// yarışır. Ayrı kalanlar: yalnız sonradan yüklenen ekran/pencerelerin kendi modülleri (src/lib/sonraYukle.js) ve sözlük.
function acilisParcasi() {
  const giris = new URL('./src/main.jsx', import.meta.url).pathname;
  let ulasilan = null;
  return (id, ctx) => {
    if (!ulasilan) {
      ulasilan = new Set();
      const sira = [giris];
      while (sira.length) {
        const m = ctx.getModuleInfo(sira.pop());
        if (!m || ulasilan.has(m.id)) continue;
        ulasilan.add(m.id);
        sira.push(...m.importedIds);
      }
      if (ulasilan.size < 50) throw new Error(`Açılış parçası: main.jsx'ten yalnız ${ulasilan.size} modüle ulaşıldı`);
    }
    return id !== giris && ulasilan.has(id) && /\.(m?jsx?|cjs|json)$|^\0/.test(id) ? 'uygulama' : null;
  };
}

// Parçalı demonun açılışı (tests/ekran kayma: telefonda 1,6 Mbit/s, sıkıştırmasız):
// 1) İngilizce açılışta sözlük parçası giriş betiğiyle birlikte istenir (src/i18n.js onu ancak giriş betiği inip
//    çalışınca isterdi). Dil seçimi src/i18n.js pick() ile aynı: ?lang=, yoksa pusula_dil çerezi.
// 2) Veriden bağımsız ilk ekran (demo şeridi: ne olduğu ve gerçek veri girilmemesi uyarısı) HTML'de hazır gelir; CSS
//    inince çizilir, betiği (~0,5 MB) beklemez. React ilk çiziminde #root'u temizleyip aynı şeridi kendisi çizer.
//    Metinler App.jsx'teki şeritle aynı olmalı: tests/e2e/smoke.mjs denetler.
// 3) Açılışta kullanılan yazı tipleri CSS'in içinden keşfedilmeyi beklemeden önden istenir.
const ISKELET_METIN = ['Tasarım demosu', 'Örnek veriler · Gerçek şirket verisi girmeyin · Ortak canlı kullanım değildir',
  'Boş pilot önizlemesine geç', 'Denediğin rol', 'Örnek kullanıcı / rol', 'Örnek verileri sıfırla'];
const SVG = (d, boy = 18) => `<svg xmlns="http://www.w3.org/2000/svg" width="${boy}" height="${boy}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
function acilis() {
  return {
    name: 'pusula-acilis',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const dosyalar = Object.values(ctx.bundle || {});
        const sozlukParca = dosyalar.find((c) => c.type === 'chunk' && c.facadeModuleId?.endsWith('/src/shared/i18n/en.json'));
        if (!sozlukParca) throw new Error('İngilizce sözlük ayrı parça olarak bulunamadı (src/i18n.js dinamik içe aktarım)');
        const giris = dosyalar.find((c) => c.type === 'chunk' && c.isEntry);
        const girisEtiketi = new RegExp(`<script type="module" crossorigin src="\\./${giris.fileName.replace(/[.]/g, '\\.')}"></script>\\s*`);
        if (!girisEtiketi.test(html)) throw new Error('Giriş betiği etiketi bulunamadı: ' + giris.fileName);
        html = html.replace(girisEtiketi, '');
        // Vite'ın başa koyduğu modulepreload bağlantıları da yükleyiciye taşınır (CSS'ten sonra istensin)
        const onYuklenecek = [];
        html = html.replace(/<link rel="modulepreload" crossorigin href="\.\/([^"]+)">\s*/g, (_, h) => (onYuklenecek.push(h), ''));
        const en = JSON.parse(fs.readFileSync(sozluk, 'utf8'));
        const ceviriler = Object.fromEntries(ISKELET_METIN.map((m) => {
          if (!en[m]) throw new Error(`Açılış iskeleti metni sözlükte yok: ${m}`);
          return [m, en[m]];
        }));
        // Şerit HTML'de Türkçe durur, İngilizceye aşağıdaki betik çevirir. Tarayıcı bazen betikten önce çiziyordu: ekranda önce
        // Türkçe görünüyor, LCP de React'in çizdiği İngilizce şeride (4,5 sn) kayıyordu. Çevrilene kadar gizli kalır.
        const dil = `<script>try{var q=new URLSearchParams(location.search).get('lang'),c=document.cookie.match(/(?:^|;\\s*)pusula_dil=(tr|en)/);if(q==='en'||(q!=='tr'&&c&&c[1]==='en'))document.documentElement.lang='en'}catch(e){}</script><style>html[lang=en]:not([data-hazir]) #root{visibility:hidden}</style>`;
        // Şerit metni DM Sans (latin + Türkçe harfler için latin-ext, ~55 KB). Önden istenmezse şerit önce yedek yazı tipiyle
        // çizilip yazı tipi gelince büyüyor, LCP o ikinci çizime kayıyordu. Manrope (başlıklar) açılış şeridinde yok.
        const yaziTipleri = dosyalar.filter((a) => a.type === 'asset' && /^assets\/dm-sans-latin(-ext)?-wght-normal-.*\.woff2$/.test(a.fileName))
          .map((a) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="./${a.fileName}" />`).join('\n    ');
        const t = (m) => m.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        const iskelet = `<div class="shell" aria-busy="true"><aside class="sidebar"><span class="brand"><span class="brand-mark">${SVG('<circle cx="12" cy="12" r="10"></circle><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"></path>', 24)}</span>pusula<span>.</span></span></aside><div class="main-shell"><section class="design-banner"><div>${SVG('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"></path><path d="m9 12 2 2 4-4"></path>')}<span><strong data-m="0">${t(ISKELET_METIN[0])}</strong><small><span data-m="1">${t(ISKELET_METIN[1])}</span> · <a class="banner-switch" href="pilot-onizleme/" data-m="2">${t(ISKELET_METIN[2])}</a></small></span></div><div><label><span data-m="3">${t(ISKELET_METIN[3])}</span><select aria-label="${t(ISKELET_METIN[4])}" style="min-width:200px" disabled></select></label><button class="icon-button" aria-label="${t(ISKELET_METIN[5])}" disabled>${SVG('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path>', 16)}</button></div></section></div></div>`
          + `<script>(function(){var en=document.documentElement.lang==='en';if(en){var e=${JSON.stringify(ISKELET_METIN.map((m) => ceviriler[m]))};document.querySelectorAll('#root [data-m]').forEach(function(n){n.textContent=e[n.getAttribute('data-m')]});document.querySelector('#root select').setAttribute('aria-label',e[4]);document.querySelector('#root .icon-button').setAttribute('aria-label',e[5]);document.documentElement.setAttribute('data-hazir','')}`
          // Betik ve sözlük CSS'ten sonra istenir: bu satır içi betik bekleyen stil dosyası inmeden çalışmaz. Bant genişliği
          // önce şeridin gereksindiği CSS ve yazı tipine gider; toplam bayt aynı olduğundan betiğin bitişi gecikmez.
          + `var y=function(t,h){var n=document.createElement(t==='s'?'script':'link');if(t==='s'){n.type='module';n.crossOrigin='';n.src=h}else{n.rel='modulepreload';n.href=h}document.head.appendChild(n)};if(en)y('l','./${sozlukParca.fileName}');${onYuklenecek.map((h) => `y('l','./${h}');`).join('')}y('s','./${giris.fileName}')})()</script>`;
        if (!html.includes('<div id="root"></div>')) throw new Error('index.html: <div id="root"></div> bulunamadı');
        return html
          .replace('<title>', `${dil}\n    ${yaziTipleri}\n    <title>`)
          .replace('<div id="root"></div>', `<div id="root">${iskelet}</div>`);
      },
    },
  };
}
