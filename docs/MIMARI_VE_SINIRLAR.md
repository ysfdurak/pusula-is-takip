# Mimari, API sözleşmesi ve sınırlar

## Bileşenler

| Parça | Ne | Not |
|---|---|---|
| `src/App.jsx` | Uygulama kabuğu ve ekran durumları | En büyük dosya; ekranlara bölünmesi sonraki adım |
| `src/components/` | 17 arayüz bileşeni | Statü panosu, hızlı iş, arama, ekipler, portföy, çakışma penceresi… |
| `src/shared/workspaceModel.js` | Veri şeması (zod) ve iş kuralları | Pilot sunucusu bu kuralları aynen uygulamalı |
| `src/shared/workspaceService.js` | `/api/workspace` sözleşmesinin uygulaması | Depolamadan ve kullanıcıdan bağımsız; demo ve pilot sunucusu ortak kullanır |
| `src/demo/demoServer.js` | Tarayıcı içi örnek sunucu | Örnek veri + localStorage + örnek kullanıcı seçimi |
| `server/` | Pilot sunucusu | Microsoft (Entra ID) ya da Google girişi (OIDC + PKCE), oturum, SQLite, yedek, güvenlik başlıkları |
| `server/oauth.js` | MCP için OAuth yetkilendirme sunucusu | Claude kullanıcının normal girişiyle izin alır; [MCP.md](MCP.md) |
| `server/demo.js`, `src/shared/sampleData.js` | Ziyaretçi demo alanları ve örnek veri | `DEMO_MODE=true`; tarayıcı demosu da aynı örnek veriyi kullanır |
| `src/shared/portfolio.json`, `portfolioData.js`, `server/portfoy-yukle.js` | Gerçek proje geçmişi: isteğe bağlı demo verisi ve kendi hesaba yükleme | `DEMO_DATASET=portfoy`; [SUNUCU_KURULUMU.md](SUNUCU_KURULUMU.md) |
| `server/analytics.js`, `src/components/FeedbackButton.jsx` | Claude'dan kullanım, geri bildirim, yönetici özeti (`/yonetim/istatistik`) | Yalnızca demo ziyaretçileri, takma kimlik, içerik yok |
| `src/lib/olcum.js` | Web kullanımını ortak servise bildirir (olcum.ysfdurak.com) | Yalnız resmî demo adresinde; şirket kurulumunda istek de güvenlik izni de yok |
| `deploy/` | VPS kurulumu: Docker Compose + Caddy (otomatik HTTPS) | [SUNUCU_KURULUMU.md](SUNUCU_KURULUMU.md) |
| `src/shared/taskCommands.js` | İnce servis katmanı: tek iş, tek değişiklik komutları | Kural yazmaz; `save` üzerinden kaydeder. MCP kapısı bunu kullanır |
| `src/shared/taskRules.js`, `dashboardStats.js`, `projectStats.js` | Tamamlama kuralları, ekip panosu ve proje sağlığı hesapları | Saf fonksiyonlar; arayüz ve MCP aynı hesabı kullanır |
| `server/mcp.js` | MCP kapısı (`/mcp`) | Varsayılan kapalı; ayrıntı [MCP.md](MCP.md) |
| `src/mcp-app/`, `src/shared/board.js` | MCP App: Claude içinde açılan "Benim panom" | `npm run build:mcp-app` → `dist-mcp-app/panom.html` |
| `tools/mcp-host/` | MCP App deneme host'u | Yalnızca geliştirme ve tarayıcı testi |
| `src/lib/` | Çakışma raporu, biçimlendirme, arayüze özel görünümler | Taşınan hesaplar için eski yollar yeniden dışa aktarır |
| `src/styles.css` | Tüm stiller | |
| `vite.config.js` | Derleme, mod ve güvenlik politikası (CSP); demo web için parçalı ve açılış iskeletli, öteki modlar tek dosya | `--mode pilot` sunucu modu, `--mode tek-dosya` internetsiz demo |
| `src/shared/notificationRules.js` | Bildirim alıcıları ve e-posta durumu | Jira benzeri kurallar |
| `server/mail/` | Outlook göndericisi (Graph), şablon, gönderim kuyruğu | Yalnızca sunucuda çalışır; tarayıcı paketine girmez |
| `tools/dev-api-server.mjs` | Pilot derlemesini yerelde örnek API ile çalıştırır | Yalnızca geliştirme; giriş ve yetki yok |
| `tests/` | Birim testleri ve tarayıcı duman testi | CI'da ve yayından önce çalışır |

## İkili yapı: tek çekirdek, iki kapı

```
                 ┌─ web kapısı  /api/workspace  (oturum çerezi)  → React arayüzü
çekirdek ────────┤
(workspaceService,└─ MCP kapısı  /mcp            (OAuth anahtarı)  → Claude ve diğer MCP istemcileri
 kurallar, veri)      └─ ince servis katmanı (taskCommands) → aynı `save`
```

İş kuralları yalnızca çekirdekte yaşar. Kapılar kimliği belirler ve isteği çekirdeğe iletir; kural kopyalamaz. Bu yüzden ekip panosunda görünen sayı ile Claude'un söylediği sayı aynıdır.

## Çalışma modları

Arayüz kök bileşene verilen `demo` ve `preview` bayraklarıyla üç modda çalışır; bayraklar derleme modundan gelir (`src/main.jsx`):

- **Tasarım demosu (`demo: true`, varsayılan):** Tarayıcının içinde sahte bir sunucu çalışır, veriler `localStorage` içinde (`pusula-offline-design-v5`) tutulur. CSP `connect-src 'none'` olduğu için sayfa hiçbir ağ isteği atamaz.
- **Pilot önizlemesi (`preview: true`, `npm run build:preview` → `dist-preview/index.html`, Pages'te `/pilot-onizleme/`):** Tasarım demosuyla aynı tarayıcı içi sunucu, ama örnek veri yok. İlk ekranda yönetici ve çalışma alanı adı girilir. Veriler ayrı anahtarda (`pusula-pilot-onizleme-v1`) tutulur; rol menüsü yerine çalışma alanının kendi üyeleri listelenir.
- **Sunucu modu (`demo: false`, `npm run build:pilot` → `dist-pilot/index.html`):** Arayüz aynı alan adındaki `/api/workspace` uç noktasıyla konuşur, CSP `connect-src 'self'` olur. Açılışta önce `GET /api/session` sorulur: oturumsuz ziyaretçiye 401 yerine `200 { session: false, demo }` döner (tarayıcı konsolunda hata görünmesin) ve giriş ekranı açılır; oturum varsa yanıt alan listesini de taşır. Sonraki isteklerde 401 (oturum düştü) yine giriş ekranını açar ve giriş düğmesi `/auth/login?return_to=/` adresine gider. Sunucu: `server/` ([PILOT_KURULUM.md](PILOT_KURULUM.md)).

## `/api/workspace` sözleşmesi

Sözleşmenin başvuru uygulaması `src/demo/demoServer.js` içindeki `demoGet` ve `demoPost` fonksiyonlarıdır; iş kuralları `src/shared/workspaceModel.js` içindedir ve birim testleriyle korunur (`tests/unit/`). Pilot sunucusu bu davranışı referans almalıdır.

### GET

| İstek | Yanıt |
|---|---|
| `GET /api/session` | Açılış. Oturum yoksa ya da erişim kaldırıldıysa `200 { session: false, demo }` (401 değil: oturumsuz ziyaretçi hata değildir); varsa `{ session: true, workspaces, user, mcpEnabled }`. Yalnız GET |
| `GET /api/workspace` | `{ workspaces: [{id, name, role}], user }`: kullanıcının üyesi olduğu çalışma alanları |
| `GET /api/workspace?id=<alan>` | `{ state, revision, version, role, members, times, notifications, policy, archiveDays, mailConfigured, fileCounts, maxFileBytes }`; `state.archivedRecent`: son 31 günde kapanıp arşive taşınmış işlerin özetleri (rapor için) |
| `GET /api/workspace?id=<alan>&since=<revision>&v=<version>` | Yenileme. Hiçbir şey değişmediyse `{ unchanged: true, revision, version }` (≈40 bayt). Değiştiyse `state` yerine `stateDelta: { tasks, removed, sections, archived }`: yalnız değişen görünür işler, kaldırılan iş kimlikleri, değişen bölümler, arşive yeni taşınanların özetleri. Fark güvenle çıkarılamıyorsa (ekip tanımı ya da üyelik değişti, çok eski sürüm) tam `state` döner |
| `GET /api/workspace?id=<alan>&task=<iş>&detail=1` | Yalnız `{ comments, activities, files, fileCounts }` (o işin yorumları, geçmişi ve ekleri). `detail` olmadan eski davranış: tam yanıta ek olarak bu alanlar |
| `GET /api/workspace?id=<alan>&archive=1&q=&offset=&limit=` | `{ archive: { total, offset, items, days } }`: arşivdeki görünür işler, en yeni kapanan önce (en fazla 200) |
| `GET /api/workspace?id=<alan>&archived=<iş>` | `{ archivedTask, comments, activities, files }`: arşivdeki işin ayrıntısı (salt okunur) |
| `GET /api/workspace?id=<alan>&file=<ek>` | `{ file: {id, task, name, type, size, author, created}, data }`: ekin içeriği (base64). İşi göremeyen ekini de alamaz |

`state` çalışma alanının aktif kısmıdır: `tasks`, `teams`, `projects`, `decisions`, `blockers`, `templates`, `workRules`. Kullanıcıya yalnızca görmeye yetkili olduğu işler döndürülür. Arayüz 20 saniyede bir `since`/`v` ile yeniden sorgular ve gelen farkı kendi durumuna uygular (`src/shared/statePatch.js` → `applyDelta`).

`revision` durum (işler, bölümler) her değiştiğinde, `version` alandaki her değişiklikte (yorum, bildirim, üye, ayar dahil) artar.

### POST `{ action, id, ... }`

| action | Gövde | Kural |
|---|---|---|
| `patch` | `patch: { tasks: [{id, base, next}], sections: {ad: {base, next}} }`, `revision`, `since`, `v`, `reason` | **Arayüzün kullandığı kayıt.** Yalnız değişen işler, değişmeden önceki hâlleriyle (`base`) gelir. Sunucu her değişikliği güncel kayda uygular: işin güncel hâli `base` ile aynıysa uygulanır; başkası da aynı işi (ya da bölümü) değiştirdiyse **409** ve `conflicts: [iş kimlikleri]`. Farklı işlerle uğraşan kişiler artık birbirini engellemez. Sonrası `save` ile aynı doğrulamadan geçer; yanıt `stateDelta` (since'ten bu yana fark) |
| `save` | `state`, `revision`, `reason` | Tüm durumu gönderen eski kayıt (MCP komutları ve çakışma ekranı kullanır). `revision` sunucudakiyle aynı değilse **409** ("Kayıt değişti"); arayüz farkları gösterip kullanıcıya yeniden onaylatır. Sunucu durumu doğrular, rol yetkisini uygular, değişen olaylar için bildirim üretir, `revision` artırır. Tekrarlanan bir iş tamamlanınca sıradaki tekrarı sunucu açar; silinen işlerin ekleri silinir |
| `restore` | `task` | Arşivdeki işi "yapılacak" olarak panoya geri alır (ekip üyesi ve yönetici) |
| `archive_days` | `days` (7, 30, 90) | Kapanan işlerin kaç gün sonra arşive taşınacağı. Yalnızca `owner`; yeni süre hemen uygulanır |
| `comment` | `task`, `body`, `requestId` | `requestId` ile tekrar gönderime karşı korumalı |
| `timer_start` / `timer_stop` / `manual_time` | `task`, (`minutes`, `note`) | Kişi başına tek çalışan sayaç; iş "devam ediyor" olmalı |
| `member` | `email`, `name`, `department`, `role`, `originalEmail` | Yalnızca `owner` |
| `policy` | `policy` | Yalnızca `owner` |
| `preferences` | `mailEnabled`, `notifySelf`, `digest` | Kişinin kendi tercihi (`digest`: sabah özeti) |
| `attach` | `task`, `name`, `data` (base64) | Ekip üyesi ve yönetici. Tür dosya uzantısından belirlenir (resim, PDF, Office, metin, CSV); boyut sınırı sunucuda |
| `detach` | `task`, `file` | Ekleyen kişi ya da yönetici |
| `read` | `notification` | Bildirimi okundu işaretler |
| `flush` | — | Bekleyen e-postaları gönderir; `{ configured, accepted }` |
| `create` | `name` | Yeni çalışma alanı; oluşturan `owner` olur |

Roller: `owner` (arayüzde "Alan yöneticisi"), `editor` ("Ekip üyesi"), `viewer` ("Görüntüleyici"; hiçbir değişiklik yapamaz). Görünürlük tek fonksiyondadır (`canAccessTask`, `src/shared/workspaceModel.js`): yönetici her işi; diğerleri açtığı, koordinatörü, sorumlusu ya da izleyicisi olduğu işi ve üyesi ya da lideri olduğu ekiplerin işlerini görür. Ekibi seçilmemiş iş kişiye özeldir (18 Aralık 2026'dan önce alandaki herkes görüyordu); ekipsiz şablon ise ortak kütüphane olarak herkese görünür. `GET /api/workspace?id=…&audit=1` alan yöneticisine yetki geçmişini döner (`store.permissionLog`; üye/rol, kural, arşiv süresi, `owner_removed`, alan üyelerinin giriş kayıtları; 50'şer, `offset` ile). Hata yanıtları `{ error: "Türkçe mesaj" }` biçimindedir ve arayüzde aynen gösterilir.

## Arşiv ve ölçek

Yük testi (Aralık 2026, `docs/YUK_TESTI.md`) eski yapının 250 eşzamanlı kişide sınırı aştığını, 500'de çöktüğünü ve kalabalık bir ekibin alan başına 2000 iş sınırına yaklaşık bir haftada ulaşıp alanın açılamaz hâle geldiğini gösterdi. Bunun üzerine:

- **Arşiv:** Kapanan (tamamlanan ya da iptal edilen) işler alanın ayarındaki süre (7/30/90 gün, varsayılan 30) sonunda `archives` koleksiyonuna taşınır. Aktif iş sayısı 1500'ü aşarsa en eski kapanmışlar süre dolmadan da taşınır. Açık bir işin bağlı olduğu (`depends`) kapanmış iş taşınmaz. Taşıma kayıtta, açılışta ve saatlik taramada (`service.sweep`) yapılır. Arşiv silinmez: Arşiv ekranında aranır, ayrıntısı açılır, yeniden açılabilir; son 31 günde kapananlar raporlarda sayılır; dışa aktarmaya eklenir. Bildirimler: okunmuşlar 30, tümü 90 gün tutulur (iş geçmişi `activities`te kalır).
- **Fark eşitleme:** Yenileme değişiklik yoksa ~40 bayt, varsa yalnız değişen işler. Her iş ve bölüm için sunucu son değiştiği `revision`ı tutar (`taskRevs`, `sectionRevs`), silinen/arşivlenen işler için `tombstones`.
- **İş bazlı kayıt:** `patch` (yukarıda).
- **Okumada doğrulama yok:** Durum kaydedilirken doğrulanır; okumada yeniden doğrulanmaz.
- **Depolama (satır satır):** Her aktif iş `tasks` tablosunda bir satır; arşivdeki her iş `archive` tablosunda bir satır (bellekte yalnız son 45 günün rapor/erişim özeti, tam kayıt tabloda — Faz 3); yorumlar ve iş geçmişi `history` tablosunda (yalnız eklenir; belleğe yüklenmez, iş açıldığında sorgulanır — Faz 2). Ekipler, projeler, ayarlar, üyeler ve sürüm sayaçları alan başına küçük belgeler (`documents`: `states:<alan>` işler hariç, `members:<alan>` ...). Bir kayıt yalnız değişen iş satırını, yeni geçmiş kayıtlarını ve değişen küçük belgeleri yazar (1000 kişilik veride ~2 ms).
- **İş bazlı doğrulama:** `patch` kaydında yalnız değişen işler şemadan geçer (`normalizeTask`) ve yalnız onların yetkisi denetlenir; alan bütünlüğü kuralları (bağımlılık döngüsü, ekip, proje) yine bütün alan üzerinde çalışır.

### Veri taşıma ve geri dönüş

Eski düzendeki (tek belge ya da alan/ay belgeleri) bir veritabanı ilk açılışta kendiliğinden yeni tablolara taşınır:
1. Önce yedek: `<veri klasörü>/backups/tasima-oncesi-pusula-<tarih>.db` (günlük yedek döngüsü bu dosyayı silmez).
2. Taşıma tek işlemde yapılır; ardından iş, arşiv ve geçmiş sayıları karşılaştırılır. Tutmazsa sunucu açılmaz ve hata mesajı yedeğin yerini söyler; veritabanı taşıma öncesindeki hâlinde kalır.
3. Eski sürüme dönmek gerekirse: kabı durdur, `pusula.db`'yi taşıma öncesi yedekle değiştir, eski imajı çalıştır:
   ```bash
   sudo docker compose -f docker-compose.ortak.yml stop pusula
   sudo docker run --rm -v deploy_pusula-data:/data alpine sh -c 'cp /data/backups/tasima-oncesi-pusula-*.db /data/pusula.db && rm -f /data/pusula.db-wal /data/pusula.db-shm'
   git checkout <eski sürüm> && sudo docker compose -f docker-compose.ortak.yml up -d --build
   ```

## Sınırlar

- Tasarım demosunda veriler tek tarayıcıdadır; kullanıcılar arasında paylaşım yoktur. Rol menüsü kimlik doğrulama değildir.
- E-posta gönderimi sunucu modunda Outlook ile yapılır (`docs/OUTLOOK_BILDIRIMLERI.md`); tasarım demosunda yalnızca uygulama içi bildirim vardır.
- @bahsetme yoktur. Ekler pilot sunucusunda veritabanında tutulur; virüs taraması yapılmaz. Tarayıcı sürümlerinde (demo, önizleme) ek sınırı 1 MB, tarayıcı depolama kotası birkaç MB'tır.
- CSS `DM Sans` ve `Manrope` yazı tiplerini ister ama CSP font yüklemeyi kapattığı için sistem yazı tipi kullanılır.
- Duman testi temel akışları doğrular; erişilebilirlik ve güvenlik testinin yerine geçmez.
- Bellekte yalnız aktif işler ve son 45 günün arşiv özetleri; yorum, iş geçmişi ve tam arşiv kayıtları veritabanında. 1000 kişi ve 3 aylık geçmişte yığın ~0,2 GB.
- Arşiv ekranı alanın tüm arşivini tablodan okuyup süzer (en büyük alanda 18 bin kayıt ~0,2 sn). Arşiv çok büyürse arama ve sayfalama SQL'e taşınmalı.
- Sunucu tek Node sürecidir (tek çekirdek). Ölçüm sonuçları ve sınırlar: `docs/YUK_TESTI.md`.
