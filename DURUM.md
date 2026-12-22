# Durum

Bu tablo projenin şu anki gerçek durumudur; ayrıntı `docs/` altındaki proje rehberindedir.
Her sürümde ya da doğrulamada güncellenir; `tools/durum-kontrol.mjs` CI'da tutarlılığını denetler (şablon: ysfdurak.com/sablonlar/durum).

| Alan | Değer |
|---|---|
| **Sürüm** | 0.8.3. 0.8.3: kurulum kılavuzunda yedek ve geri yükleme çalışırken güvenli yola geçti; tasarım demosu telefonda hızlı açılır. 0.8.2: MCP Apps 2.2, "Benim panom" sohbetsiz açılır (entrypoints), seçilen çalışma alanı host'ta saklanır; MCP SDK 2.6.0, node 2.1.3, ext-apps 2.2.0. 0.8.1: güvenlik, Docker imajı Node.js 26.15.1'e sabitlendi (CVE-2026-143945, JSON.parse; 26.15.0 ve öncesi etkilenir), uygulama kodu değişmedi. 0.8.0 |
| **Son doğrulama** | 2026-12-21 · 0.8.2 MCP SDK 2.6.0 / node 2.1.3 / ext-apps 2.2.0; "Benim panom" sohbetsiz açılabilir (entrypoints global ve thread), host `{}` ile çağırınca birden fazla çalışma alanında seçim düğmeleri, seçilen alan host'ta saklanıyor (ui/set-view-state); 196 test ve MCP App tarayıcı testi (deneme host'unda giriş noktası + yeniden açılış) geçti · önceki: 2026-12-21 · 0.8.1 Node.js 26.15.1 imajı: npm test 195/195; imaj etiketi Docker Hub'da var (amd64, arm64) · önceki: 2026-12-19 · kullanıcı kararları: başka ekipten takipçiyi yalnız işi yöneten ekler, alan yöneticisinin silmesi başlığıyla yetki geçmişinde, sorumlunun kendi doğrulaması işaretli, eş lideri yalnız alan yöneticisi atar (TR/EN, 1280 ve 390 px); 191 test geçti · önceki: 2026-12-19 · Tur 2 kötü niyet testi: koordinatör ve ekip değiştirerek yetki aşma ile API'den iz bırakmadan silme kapatıldı (yalnız alan yöneticisi siler); 185 test geçti · önceki: 2026-12-14 · ekip panosunda iş yükü medyanla okunuyor (yüklü kişi işaretli), geciken işler bağlamına göre ayrılıyor ve amire kontrol listesi çıkıyor (TR/EN, MCP `ekip_durumu` aynı hesap); 132 test ve duman testleri geçti · önceki: 2026-12-14 · oturumsuz ziyaretçinin açılışı konsolda 401 hatası üretmiyor (yeni `/api/session` 200 + session:false; korumalı API'ler 401 kalıyor); 128 test ve pilot tarayıcı testi (masaüstü + telefon konsol denetimi) geçti · önceki: 2026-12-10 · MCP bağlantısı seçilen çalışma alanlarıyla sınırlanabiliyor ve yalnız okuma olabiliyor (izin ekranı, Bağlı uygulamalar TR/EN); eski bağlantılar tam kapsamla çalışıyor, şema göçü açılışta; 126 test geçti (6 yeni) · önceki: 2026-12-08 · arayüz CSP'si satır içi betiği 'unsafe-inline' yerine açılışta hesaplanan SHA-256 özetiyle izinli (tarayıcıda konsol hatasız); herkese açık demoda giriş ekranı Pusula'nın ne yaptığını ve demo alanını anlatıyor (TR/EN), düğme 'Giriş yap ve demoyu aç'; 120 test, tarayıcı duman testi geçti |
| **Test** | `npm test` + statik denetim (JWKS imza doğrulama, yetki matrisi) |
| **Demo** | https://pusula.ysfdurak.com/ |
| **Yayın** | VPS, Docker Compose + Caddy (ters vekil); elle `docker compose up -d`; tanıtım GitHub Pages |
| **Bilinen sınır** | Gerçek ekiple pilot yok. |
| **Sonraki adım** | VPS’e son sürümü al. |

Commit bilgisi bilerek bu tabloda yok: belge kendi commit'ini yazamaz; doğrulanan commit, CI çalıştırmasının özetinde görünür.
