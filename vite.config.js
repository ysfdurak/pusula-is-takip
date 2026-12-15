import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { ceviri } from './ceviri/vite-ceviri.js';

const sozluk = new URL('./src/shared/i18n/en.json', import.meta.url).pathname;
const runtime = '/src/i18n.js';

// Derleme çıktısı tek bir HTML dosyasıdır; internetsiz açılabilir.
//   npm run build        → dist/index.html        (tasarım demosu, tarayıcı içi örnek sunucu)
//   npm run build:preview→ dist-preview/index.html (pilot önizlemesi: boş başlar, veriler tarayıcıda)
//   npm run build:pilot  → dist-pilot/index.html  (sunucu modu, aynı alan adındaki /api/workspace)
// Güvenlik politikası (CSP) yalnızca derlemede eklenir; geliştirme sunucusunu engellememesi için.
// Sunucu modunda form yalnız aynı siteye gönderilebilir (giriş ekranındaki "Örnek veriyle dene" bir POST formu);
// tarayıcı içi demolarda form hiç gönderilmez. Sayfadaki meta etiketi ile sunucunun CSP başlığı birlikte uygulanır,
// ikisinin de izin vermesi gerekir (Aralık 2026: meta etiketi 'none' kaldığı için düğme sessizce çalışmadı).
const csp = (connect, form) =>
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src ${connect}; font-src data:; base-uri 'none'; form-action ${form}`;

export default defineConfig(({ mode }) => {
  const pilot = mode === 'pilot';
  const preview = mode === 'preview';
  return {
    plugins: [
      // Türkçe arayüz metinlerini dile göre seçilen çağrılara çevirir (İngilizce: ?lang=en)
      ceviri({ sozluk, runtime }),
      react(),
      viteSingleFile(),
      {
        name: 'pusula-csp',
        apply: 'build',
        transformIndexHtml(html) {
          const meta = `<meta http-equiv="Content-Security-Policy" content="${csp(pilot ? "'self'" : "'none'", pilot ? "'self'" : "'none'")}" />`;
          // Kaynaktaki geliştirme CSP'si derlemede çıkarılır: sayfada iki farklı CSP etiketi kalıyordu (M63).
          // Derleme etiketi her yönergede ondan sıkı olduğu için etkili politika değişmez.
          return html
            .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, '')
            .replace('<title>', `${meta}\n    <title>`)
            .replace('İnternetsiz Tasarım Demosu', pilot ? 'Pilot' : preview ? 'Pilot Önizlemesi' : 'İnternetsiz Tasarım Demosu');
        },
      },
    ],
    build: { outDir: pilot ? 'dist-pilot' : preview ? 'dist-preview' : 'dist' },
  };
});
