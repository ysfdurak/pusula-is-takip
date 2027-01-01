# Pusula — proje dokümanı (hâkimiyet rehberi)

Projenin merkez belgesi. Ayrıntılı belgeler `docs/` altında; burada tekrar edilmez, bağlantı verilir: [MIMARI_VE_SINIRLAR.md](MIMARI_VE_SINIRLAR.md) (bileşenler ve API sözleşmesi), [MCP.md](MCP.md), [YUK_TESTI.md](YUK_TESTI.md), [CEVIRI.md](CEVIRI.md), [AJAN.md](AJAN.md), [SUNUCU_KURULUMU.md](SUNUCU_KURULUMU.md), [MULAKAT.md](MULAKAT.md).

## 0. Nasıl okunur

| Katman | Süre | Ne okunur |
|---|---|---|
| Özet | 15 dk | 1, 2, 9 |
| Tur | 1 saat | 1–4, 5.1–5.2, 7 |
| Derin | birkaç oturum | 5'in tamamı, YUK_TESTI.md, MCP.md, 11a |

| Bölüm | Okudum | Kendi cümlemle anlattım | Bozup düzelttim |
|---|---|---|---|
| 2. Sorun ve kararlar | | | — |
| 5.1 Tek çekirdek, iki kapı | | | |
| 5.2 İş bazlı kayıt ve çakışma | | | |
| 5.3 Claude bağlantısı: OAuth + PKCE | | | |
| 5.4 Yük testi ve satır düzeni | | | |
| 5.5 İki dil: derleme eklentisi ve MCP `dil` | | | |
| 5.6 Bağlantının kapsamı: alan ve yalnız okuma | | | |
| 5.8 Erişim kapanınca ne kapanır | | | |
| 7. Testler | | | |

## 1. Bir bakışta

| | |
|---|---|
| **Ne** | Operasyon ekiplerinin işlerini, sorumlularını, terminlerini ve işi durduran engelleri izleyen Türkçe iş ve ekip takip uygulaması; web arayüzünden ve Claude sohbetinin içinden (MCP) kullanılır |
| **Kimin için** | Vardiyalı depo ekipleri: saha çalışanı (vardiya başı/sonu 3–5 iş), saha yöneticisi, beyaz yaka |
| **Teknoloji** | React (Vite, tek dosya derleme), Node.js sunucu, SQLite, zod; VPS'te Docker Compose + Caddy; MCP SDK 2 + MCP App |
| **Canlı** | https://pusula.ysfdurak.com/ ("Örnek veriyle dene" ile girişsiz 24 saatlik demo alanı ya da Google ile giriş; İngilizce: `?lang=en`) |
| **Depo** | https://github.com/ysfdurak/pusula-is-takip |
| **Sürüm** | 0.9.0 (0.8.0: MCP, ölçek ve bağlantı kapsamı; 0.8.1: Node.js 26.15.1 güvenlik imajı; 0.8.2: MCP App giriş noktası ve görünüm durumu; 0.8.3: kurulum kılavuzunda güvenli yedek; 0.9.0: iş içeriği ve doğrulamada yetki, kapanan erişimde oturum; bkz. CHANGELOG) |
| **Boyut** | ~17.500 satır (arayüz, sunucu, ortak çekirdek; `src/fonts` ve testler hariç); 20 bileşen, 9 ekran; 213 birim ve sunucu testi + tarayıcı testleri |
| **Durum** | Portföyde canlı; 1000 eş zamanlı kişi yük testinden hatasız geçti; gerçek ekiple pilot yok |

## 2. Sorun ve senin kararların

**Sahadaki sorun.** Depoda işler e-posta, WhatsApp ve Excel'e dağılır. Termin ötelenince ilk termin kaybolur, "zamanında" oranı yanıltır; işi durduran engelin kimde olduğu belli değildir. Jira gibi araçlar mavi yaka için ağır, Türkçe değil ve vardiya mantığını bilmez.

**Kullanıcının (senin) kararları:**

1. Eski derlenmiş sürümün bütün özellikleri tek React kaynağına taşınsın; eski veri yapısı ve tasarım korunsun; eski sürüm ancak eşitlik doğrulanınca kaldırılsın.
2. Şirket Outlook kullanıyor → Jira benzeri e-posta bildirimleri (atama, durum, yorum).
3. Şirkette birkaç kişiyle iç pilot; demo dışında boş bir pilot önizlemesi.
4. Kasım 2026: Pusula **web + MCP ikili yapının** ilk projesi; MCP araç listesini sen onayladın.
5. Hem Microsoft hem Google girişi; önce Google. Kendi VPS'inde, `pusula.ysfdurak.com`.
6. Portföy ziyaretçisi örnek veriyle deneyebilsin; kullanım ölçümü ve uygulama içi geri bildirim.
7. Aralık 2026 yük testi gerçek kullanıcı gibi: ekip başına ayrı alan, saha vardiya başı/sonu, ~1000 kişi stres düzeyi (senin verdiğin kullanım deseni).
8. Kapanan işler silinmesin, arşivlensin (aranabilir, raporda, yeniden açılabilir); alan başına 7/30/90 gün, varsayılan 30. Kök çözüm olarak iş başına satır düzeni (SQLite'ta kalarak).
9. MCP'li projelerde kurum kurulumu tek paket; MCP bir ayarla açılır, kurumda varsayılan kapalı.
10. İşin adını, terminini, önceliğini, açıklamasını ve kontrol adımlarını yalnız sorumlusu ve işi yöneten değiştirir; ekip arkadaşı görür ve yorum yazar (24 Aralık 2026, [kararlar.md](kararlar.md)). Silmeyi yalnız alan yöneticisi yapar, silinen kayıt başlığıyla yetki geçmişinde kalır (19 Aralık 2026).
11. Pusula en çok emek verdiğin ve en değer verdiğin proje; ziyaretçi çekme yolları aranıyor.

**Benzerlerinden farkı:**

| Benzer | Farkı |
|---|---|
| Jira / Asana / Trello | Vardiya ekibi için sade; ilk termin ve her termin değişikliğinin gerekçesi saklanır; engel, çözüm sorumlusuyla işin üstünde; Türkçe; kendi sunucunda |
| Excel takip listesi | Yetki, geçmiş, bildirim, çakışma koruması, Claude bağlantısı |
| Microsoft Planner | Engel/ön koşul, kabul ölçütü ve "neden tamamlanamaz" kuralı yok; MCP yok |

## 3. Mimari ve veri akışı

```mermaid
flowchart LR
  B[Tarayıcı: React] -->|oturum çerezi| W["/api/workspace"]
  C[Claude] -->|OAuth erişim anahtarı| M["/mcp"]
  M --> TC[taskCommands: tek iş, tek değişiklik]
  W --> S[workspaceService: kurallar, yetki, bildirim]
  TC --> S
  S --> DB[(SQLite: tasks, archive, history, documents)]
  S --> N[Bildirim → Outlook / sabah özeti]
  M --> APP[MCP App: Benim panom, Claude içinde iframe]
  subgraph VPS
    CAD[Caddy: HTTPS, ters vekil] --> W
    CAD --> M
  end
```

**Ana fikir:** İş kuralları yalnız çekirdekte (`src/shared/workspaceService.js`, `workspaceModel.js`, `taskRules.js`). Web ve MCP kapıları yalnız kimliği belirleyip çekirdeğe iletir. Bu yüzden ekip panosundaki sayı ile Claude'un söylediği sayı aynıdır.

### 3a. Veri modeli dersi

| Tablo / belge | Ne tutar | Neden ayrı |
|---|---|---|
| `tasks` | Her aktif iş bir satır | Kayıt yalnız değişen satırı yazar |
| `archive` | Arşivdeki her iş bir satır | Bellekte yalnız son 45 günün özeti |
| `history` | Yorum ve iş geçmişi (yalnız eklenir) | Belleğe yüklenmez; iş açılınca sorgulanır |
| `documents` | Alan başına küçük belgeler: ekipler, projeler, ayarlar, üyeler, sürüm sayaçları | Seyrek değişir |

İşte saklanan önemli alanlar: sorumlular, ekip, proje, **ilk termin** ve termin revizyonları (gerekçeli), engel ve çözüm sorumlusu, ön koşullar (`depends`), kontrol listesi, kabul ölçütü. Depo benzetmesi: her iş bir palet etiketi; rafa (tasks) konur, sevk edilince (kapanınca) arşiv deposuna gider ama kaydı silinmez, hareket defteri (history) ayrı tutulur.

## 4. Teknoloji seçimleri

| Karar | Seçilen | Elenenler ve neden |
|---|---|---|
| Arayüz | React + Vite, tek dosya | Sunucu tarafı şablon: etkileşimli pano zor; tek dosya hem demo (sunucusuz) hem pilot için aynı paket |
| Sunucu | Node.js | Python: arayüzle aynı kural kodunu paylaşamazdı; çekirdek JS'te bir kez yazılıp hem tarayıcıda (demo) hem sunucuda çalışıyor |
| Veritabanı | SQLite (satır düzeni) | PostgreSQL: ortak VPS'te var ama tek dosya yedeklemesi ve kurum kurulumu sadeliği SQLite'ta; 1000 kişi testinde yetti |
| Şema doğrulama | zod | Elle kontrol: unutulan alan; JSON Schema: JS ile kural yazmak zahmetli |
| Giriş | Google/Microsoft OIDC + PKCE | Kendi parola sistemi: parola tutmak risk ve iş |
| Claude bağlantısı | MCP + OAuth 2.1 | Kişisel API anahtarı: kullanıcının kopyala-yapıştır yapması, kaldırması zor (yalnız deneme için kaldı) |
| Barındırma | Kendi VPS'i, Docker + Caddy | Cloudflare Workers: kalıcı SQLite ve uzun süreli sunucu yok; yönetilen PaaS: maliyet |

## 5. Kod turu (ders biçiminde)

### 5.1 Tek çekirdek, iki kapı

1. **Neden var:** Claude'a ayrı bir "iş oluştur" kodu yazılsaydı, yetki veya termin gerekçesi kuralı bir yerde unutulur, Claude'dan açılan iş kurala uymazdı.
2. **Kavram:** Kurallar tek yerde; web ve MCP yalnız "kapı". Depo benzetmesi: rampaya kamyon da gelse forklift de gelse mal kabul aynı masadan geçer.
3. **İçeride ne oluyor:** Claude "Rampa 3 sayımını Ece'ye ata" der → `POST /mcp` (`server/mcp.js`) → `sorumlu_ata` aracı → `src/shared/taskCommands.js` (kural yazmaz) → `workspaceService` `save` (yetki, bildirim, geçmiş) → SQLite. Web'de aynı değişiklik `/api/workspace` `patch` ile aynı `workspaceService`'e gider. Arada başka biri kaydederse komut güncel veriyle bir kez yeniden dener.
4. **Karar ve sonucu:** Üye/rol yönetimi, çalışma kuralları, iş silme ve ek dosya bilerek MCP'ye açılmadı: yanlış anlaşılmanın bedeli yüksek. Her yazma `mcp:<araç>` adıyla denetim kaydına düşer.
5. **Yanlış / doğru:**

```js
// Yanlış: MCP aracında doğrudan veritabanına yazmak
db.run('UPDATE tasks SET owners=? WHERE id=?', [owners, id]);   // yetki, bildirim, geçmiş atlanır
// Doğru: komut katmanı → çekirdeğin save yolu
await taskCommands.assign(ctx, { task: id, owners });
```

6. **Kendin dene:** `npm run start:mcp-dev` + `npm run mcp-host` → tarayıcıda "Benim panom"; bir işi Tamamla. Kontrol listesi bitmemişse sunucunun hatası kartın altında görünür (kural çekirdekte).
7. **Kontrol:** Görüntüleyici rolündeki biri Claude'dan iş açabilir mi? <details><summary>Cevap</summary>Hayır; MCP kullanıcının kendi yetkisiyle çalışır, çekirdek reddeder.</details>

### 5.2 İş bazlı kayıt ve çakışma (iyimser kilit)

1. **Neden var:** Eski yapıda alan düzeyinde tek sürüm numarası vardı; biri kaydedince o anda kaydeden herkes "Kayıt değişti" aldı (100 kişide 236 kez) ve her kayıt bütün alanı gönderiyordu.
2. **Kavram:** İyimser kilit (optimistic locking): kilit almadan çalış, kaydederken "ben değiştirmeye başladığımda bu kayıt neydi?" (`base`) bilgisini gönder; sunucuda hâlâ öyleyse uygula, değilse çakışma. Kilit **iş düzeyine** indirildi.
3. **İçeride ne oluyor:** `src/shared/statePatch.js`

```js
export function makePatch(base, next) {          // tarayıcıda: yalnız değişen işler
  const baseById = new Map(base.tasks.map((t) => [t.id, t]));
  for (const task of next.tasks) {
    const before = baseById.get(task.id);
    if (!before || JSON.stringify(before) !== JSON.stringify(task))
      tasks.push({ id: task.id, base: before ?? null, next: task });
  }
  ...
}
export function applyPatch(current, patch) {      // sunucuda: base hâlâ güncel mi?
  for (const change of patch?.tasks || []) {
    if (!sameValue(now, change.base)) { /* bu iş başkası tarafından da değişti → 409 */ }
  }
}
```

   - Değişiklik yoksa yenileme ~40 bayt (`unchanged: true`); varsa yalnız fark (`stateDelta`).
   - Farklı işlerle uğraşan iki kişi birbirini engellemez; aynı işi ikisi değiştirirse arayüz farkı gösterip onaylatır.
4. **Karar ve sonucu:** Trafik ve çakışma kişi sayısıyla büyümeyi bıraktı. Bedeli: istemci ve sunucuda fark hesaplama kodu; fark güvenle çıkarılamazsa (üyelik değişti, çok eski sürüm) tam durum döner.
5. **Yanlış / doğru:** "Tüm durumu gönder + alan sürüm numarası" küçük ekipte basit ve güvenlidir ama ölçeklenmez. Ölçeklenen düzen: *değişiklik var mı diye sor → yalnız farkı al → yalnız değiştirdiğini gönder → çakışmayı iş düzeyinde yakala.*
6. **Kendin dene:** İki tarayıcı sekmesinde aynı demo alanı; birinde A işini, diğerinde B işini değiştir: çakışma yok. Sonra ikisinde de A'yı değiştir: ikinci kayıtta çakışma penceresi.
7. **Kontrol:** Mobil veri neden 370 KB'den 43 bayta indi? <details><summary>Cevap</summary>Açık sekme 20 sn'de bir soruyor; değişiklik yoksa yalnız "değişmedi" yanıtı geliyor.</details>

### 5.3 Claude bağlantısı: OAuth 2.1 + PKCE

1. **Neden var:** Claude kullanıcının adına iş yapacak; parolayı Claude'a vermek ya da kalıcı bir anahtarı kopyalatmak güvensiz.
2. **Kavram:** OAuth: kullanıcı Pusula'ya kendi girişiyle girer, "Claude şu işleri yapabilsin mi?" ekranında izin verir; Claude kısa ömürlü erişim anahtarı alır. PKCE: Claude akışın başında gizli bir doğrulayıcı üretir, yalnız özetini gönderir; tek kullanımlık kod çalınsa bile doğrulayıcı olmadan anahtara çevrilemez. Depo benzetmesi: forklift anahtarı yerine o vardiyaya özel, iptal edilebilir yetki kartı.
3. **İçeride ne oluyor:** `server/oauth.js`: keşif üst verileri (RFC 9728, 8414) → istemci kaydı (RFC 7591) → izin ekranı → `/oauth/token` kodu PKCE (yalnız `S256`) doğrulayıcısıyla anahtara çevirir → anahtarlar özetle saklanır → **Bağlı uygulamalar** sayfasından kaldırılınca erişim ve yenileme anahtarı geçersiz.
4. **Karar ve sonucu:** `/oauth/register` herkese açık olmak zorunda; 500 kayıt sınırı hiç silinmeyen kayıtlarla doldurulup yeni bağlantılar kalıcı kapatılabilirdi. Artık hiç kullanılmamış, bir saatten eski kayıtlar silinir: kötü niyetli biri en fazla bir saatliğine engelleyebilir.
5. **Yanlış / doğru:** Yanlış: yalnız okuma çağrısıyla "kaldırılan bağlantı çalışmıyor" demek. Doğru: kaldırılan bağlantıyla **yazma** (`is_olustur`) 401 almalı, denetim kaydına yeni satır düşmemeli, yenileme anahtarı `invalid_grant` vermeli (uçtan uca test).
6. **Kendin dene:** `curl -s https://pusula.ysfdurak.com/.well-known/oauth-protected-resource` → JSON; `curl -s -o /dev/null -w "%{http_code}" -X POST https://pusula.ysfdurak.com/mcp` → **401** (anahtarsız istek reddedilir, doğru davranış).
7. **Kontrol:** Kimlik belirtecinin imzası neden ayrıca doğrulanıyor? <details><summary>Cevap</summary>İkinci savunma hattı: sağlayıcının JWKS anahtarlarıyla RS256; `alg=none` ya da değiştirilmiş belirteç reddedilir.</details>

### 5.4 Yük testi ve satır düzeni

1. **Neden var:** Hedef 1000 eş zamanlı gerçekçi kullanıcı. Eski yapı 250 kişide sınırı aştı, 500'de çöktü; 80 kişilik ekip alan başına 2000 iş sınırına bir haftada ulaşıp alan açılamaz oluyordu.
2. **Kavram:** Gerçek kullanıcı gibi test: rol karışımı (%55 saha, %15 saha yöneticisi, %20 beyaz yaka, %10 görüntüleyici), tıklamalar arası 5–20 sn düşünme süresi, açık sekmenin 20 sn'lik yenilemesi, vardiya başı yük profili. Beklemesiz test 1000 kişiyi 10.000 gibi gösterir.
3. **İçeride ne oluyor:** k6 (`tools/yuk-testi/senaryo.js`), veri üretici (`tohum.mjs`, 3 ayda 234 bin iş). Darboğaz profille (`node --cpu-prof`) bulundu: kaydın %55'i yazma, kalanı her kayıtta *bütün* işlerin yeniden doğrulanması.
4. **Karar ve sonucu** (GitHub Actions, 4 çekirdek, 3 aylık veri, [YUK_TESTI.md](YUK_TESTI.md)):

| Aşama | 1000 kişi açılış %95 | Kaydetme %95 | Hata | Bellek |
|---|---|---|---|---|
| Eski yapı (1 haftalık veri, 2 çekirdek) | 28,7 sn | 30 sn | isteklerin yarısı | — |
| Fark eşitleme + iş bazlı kayıt + arşiv | 394 ms | 636 ms | ~%1,3 | 1,3 GB |
| Faz 1: satır düzeni | 55 ms | 195 ms | 0 | 1,03 GB |
| Faz 2–3: geçmiş ve eski arşiv bellekten çıktı | 26 ms | 55 ms | 0 | 0,69 GB |

   Tarayıcıda 1500 işlik alanda yönetici panosu 12 sn → 1 sn, İş listesi 42 sn → 0,5 sn.
5. **Yanlış / doğru:** "Bütün belgeyi oku-değiştir-yaz" küçük ölçekte basittir; ölçekte her işlemin maliyeti veri büyüdükçe büyür. Satır düzeninde maliyet değişen veriyle orantılıdır. "Her şeyi bellekte tut" hızlı başlar ama bellek geçmişle büyür; sık okunan bellekte, seyrek okunan tabloda.
6. **Kendin dene:** `node tools/yuk-testi/tohum.mjs ./tmp/yuk-3ay 1000 90 4` ve `bash tools/yuk-testi/kademeli.sh tmp/yuk-3ay tmp/sonuc "100 250 500 1000" 2m 8m` (k6 gerekir). Her gece 00:43'te Actions 1000 kişi kademesini kullanıcı gibi deneyen ajanla birlikte koşar.
7. **Kontrol:** Node'un bellek dersi neydi? <details><summary>Cevap</summary>Node varsayılan olarak kabın belleğinin yarısını yığın kullanır; 3 aylık veride test sunucusu açılırken çöktü. `--max-old-space-size` kabın %75'ine ayarlandı.</details>

### 5.5 İki dil: derleme eklentisi ve MCP `dil`

1. **Neden var:** Web arayüzü ~1.400 Türkçe metin; kaynağı Türkçe bırakıp İngilizce eklemek istendi. Claude bağlayıcı dizini incelemesi de İngilizce yapılıyor.
2. **Kavram:** Web'de çeviri **derleme anında**: Vite eklentisi (`ceviri/vite-ceviri.js`) sözlükte karşılığı olan her Türkçe metni dile göre seçen çağrıya çevirir (`"Yeni iş"` → `__t("Yeni iş")`, `` `${n} iş seçildi` `` → `__tt("{0} iş seçildi", n)`). Sözlük: `src/shared/i18n/en.json`. MCP'de her araca isteğe bağlı `dil` (`tr`/`en`) girdisi; varsayılan bağlantı adresindeki `?lang=en`, yoksa demo alanının dili.
3. **İçeride ne oluyor:** Dil sırası: adres `?lang=` → `pusula_dil` çerezi → Türkçe. Sunucu aynı sözlükle giriş/hata sayfalarını çevirir. İngilizcede "1 tasks" olmasın diye `PLURAL` tablosu ve `__tn`.
4. **Karar ve sonucu:** Araç ve alan **adları** değişmedi (mevcut bağlantılar bozulmasın); İngilizce `title` ve açıklamalar eklendi. Kişi adları ve kullanıcı içeriği çevrilmez.
5. **Yanlış / doğru:** Yanlış: `err.message.includes('Kayıt değişti')` (İngilizcede çalışmaz, dizgi de çevrilir). Doğru: durum kodu ya da iki dili tanıyan ifade.
6. **Kendin dene:** `node ceviri/cikar.js --dosyali` sözlükte karşılığı olmayan metinleri listeler. `npm run mcp-host` sonra `?lang=en`: Benim panom İngilizce.
7. **Kontrol:** Sözlüğe eklenmeyen metin ne olur? <details><summary>Cevap</summary>İngilizce arayüzde Türkçe görünür; bir şey bozulmaz.</details>

### 5.6 Bağlantının kapsamı: çalışma alanı ve yalnız okuma

1. **Neden var:** BT itirazı: "yapay zekâ bütün işlere yazabiliyor". OAuth izni kullanıcının bütün yetkisini Claude'a veriyordu; kullanıcı "yalnız Kuzey Depo" ya da "yalnız oku" diyemiyordu. Linear 3 Aralık 2026'da aynı şeyi takım düzeyinde getirdi.
2. **Kavram:** *En az yetki* (least privilege): bir anahtar işi için gereken kadar yetki taşır. Kapsam (scope) yetkinin üstüne konan ikinci süzgeçtir: kullanıcı neyi görebiliyorsa onun **alt kümesi**. Depo benzetmesi: forklift kartı yalnız Rampa 3'ü açar ve yalnız sayım modunda çalışır.
3. **İçeride ne oluyor:** İzin ekranı seçimi koda (`oauth_codes.scope`), kod anahtara çevrilirken izin kaydına (`oauth_grants`) yazılır; yenileme aynı `grant_id`'yi taşır. `/mcp` her istekte anahtarı izin kaydıyla birleştirip (`LEFT JOIN`) kapsamı bulur. Araçlar veriye `scopedService` üzerinden ulaşır: alan listesi süzülür, kapsam dışı alana her okuma/yazma reddedilir, yalnız okumada her yazma reddedilir. Yazma araçları yalnız okumada listede de yok.
4. **Karar ve sonucu:** Kapsam, her araca ayrı ayrı değil **tek noktaya** (servis sarmalayıcısı) kondu: 13 araç + pano + gelecekte eklenecek araç kendiliğinden uyar (hata defteri: "koruma eklenince aynı veriye giden bütün yolları tek fonksiyondan geçir"). Eski bağlantılar için "kayıt yok = tam kapsam" seçildi; bu yüzden temizlik anahtarı olan iznin kaydını asla silmez (silinirse bağlantı sessizce genişlerdi).
5. **Yanlış / doğru:** Yanlış: yalnız araç listesinden yazma araçlarını gizlemek (istemci listede olmayan aracı yine çağırabilir) ya da kapsam dışı alan için "alan bulunamadı" demek (alanın var olduğunu sızdırır). Doğru: listede gizle **ve** sunucuda reddet; var olan ve olmayan alan aynı iletiyi alsın.
6. **Kendin dene:** `npm run start:mcp-dev` → Inspector'da OAuth akışı → izin ekranında bir alanın işaretini kaldır, "Yalnız okuma"yı işaretle → `calisma_alanlarim` tek alan döner, `durum_degistir` listede yok. `http://localhost:8080/oauth/baglantilar` sayfasında "Kapsam:" satırı.
7. **Kontrol:** Hepsi işaretli bırakılırsa kapsam neden dizi değil `NULL` yazılıyor? <details><summary>Cevap</summary>"Hepsi" eski davranıştır: sonradan katılınan alanlar da dahil olsun. Dizi yazılsaydı kullanıcı yeni alana katıldığında Claude onu sessizce görmezdi.</details>

### 5.7 Yetki tablosu: kim neyi görür, kim neyi değiştirdi

1. **Neden var:** Portföy genelinde yetki çalışması (18 Aralık 2026). Emanet'te çağrı açan çalışan bütün kuyruğu görüyordu; aynı soru her projeye soruldu: "çalışan yalnız kendi açtığını ve kendine atananı görür, ekip lideri ekibininkini, yönetici hepsini". Pusula'nın kuralı zaten bu çizgideydi, iki eksik çıktı: ekibi seçilmemiş iş alandaki herkese açıktı, yetki değişiklikleri kayda yazılıyor ama ekranda görünmüyordu.
2. **Kavram:** *Yetki tablosu*: satırda kayıt türü, sütunda rol, hücrede "görür / yazar". Koddan önce yazılır; testler bu tablonun satırlarıdır. *Yan kapı*: aynı veriye ekran dışından giden yol (e-posta özeti, dışa aktarma, bildirim, MCP). Kural yalnız ekrana konursa yan kapı açık kalır.
3. **İçeride ne oluyor:** Görünürlüğün tek kaynağı `canAccessTask` (`src/shared/workspaceModel.js`). Ekran (`visibleStateFor`), arşiv, dışa aktarma, sabah özeti (`digest.js`), bildirimler ve MCP (`scopedService`) hepsi bu fonksiyondan geçer. Bu yüzden ekipsiz iş kuralı tek satır silinerek değişti ve yan kapıların hepsine kendiliğinden uydu. Yetki geçmişi: sunucu `audit` tablosuna zaten yazıyordu; üye kaydına eski rol eklendi (`auditDetail`, servis üyeyi yerinde güncellediği için eski değer **kopyalanarak** okunur), `store.permissionLog` alanın kayıtlarını süzer, Ayarlar kartı yalnız alan yöneticisine görünür.
4. **Karar ve sonucu:** Ekip panosu ortak kaldı (iş takibinde kim neyle meşgul görünmeli; çağrı sisteminden farkı bu). Görüntüleyici üyesi olduğu ekipleri okur. Ekipsiz iş kişiye özel oldu, arayüzde "Kişisel işler". Ekipsiz şablon ortak kütüphane olarak kaldı (şablon kişisel veri taşımaz). KVKK (saklama süresi, çalışanı bilgilendirme) kurumun kararı; Pusula kural koymaz.
   24 Aralık 2026'da bir satır daha eklendi: *görmek* ile *değiştirmek* ayrıldı. `canEditTask` işin içeriğini sorumlusuna ve işi yönetene bırakır; önceden ekip arkadaşı geciken işin terminini ileri alıp işi "zamanında" gösterebiliyordu (PUS-02).
5. **Yanlış / doğru:** Yanlış: `const before = list.find(...)` alıp servisi çağırdıktan sonra `before.role` okumak (servis aynı nesneyi değiştirdi, geçmişte "viewer → viewer" yazdı; test yakaladı). Doğru: değişiklikten önce `{ role, active }` kopyası.
6. **Kendin dene:** `npm run start:dev` → Ekipler'den bir üye ekle, rolünü Görüntüleyici yap ve pasifleştir → Ayarlar → Yetki geçmişi: "Ekip üyesi → Görüntüleyici (pasif)". Üye olarak gir, ekip seçmeden iş aç; başka üye o işi görmez.
7. **Kontrol:** Ekipsiz iş kuralını değiştirince e-posta özetini ayrıca düzeltmek gerekti mi? <details><summary>Cevap</summary>Hayır. Özet de `canAccessTask` kullanıyor; kural tek yerde olduğu için bütün yollar birlikte değişti.</details>

### 5.8 Erişim kapanınca ne kapanır: oturum ve Claude bağlantısı

1. **Neden var:** Yönetici bir kişiyi pasife aldığında "artık giremez" sanır. 24 Aralık 2026'ya kadar bu yarı doğruydu: açık oturum, ancak kişi *pasifken* bir istek yaparsa siliniyordu. Kaybolan telefon kapalıysa hiç istek gelmez; kişi yeniden etkinleştirilince telefondaki eski çerez yeniden çalışıyordu.
2. **Kavram:** *Tembel iptal* (ilk istekte denetle, geçersizse sil) ile *anında iptal* (karar verildiği an sil). Depo benzetmesi: işten ayrılanın kartını "bir daha turnikeye gelirse alırız" demek yerine kartı o gün sistemden kapatmak.
3. **İçeride ne oluyor:** `server/app.js`, üye kaydından önce ve sonra kişinin erişimi var mı diye bakar; cevap değiştiyse eski oturumları ve Claude izinlerini siler:

```js
const target = body.action === 'member' ? String(body.email || '').trim().toLowerCase() : '';
const hadAccess = target && hasAccess(target);
const result = service.post(email, body);
if (target && hadAccess !== hasAccess(target)) closeAccess(target);
```

   `closeAccess` iki yere gider: `store.sessions.deleteForEmail` (tarayıcı oturumları) ve `oauth.revokeForEmail` (`server/oauth.js`: bekleyen izin ekranı, tek kullanımlık kod, erişim ve yenileme anahtarları, izin kaydı). Kapanan Claude bağlantısı denetim kaydına `oauth_revoke` olarak düşer.
4. **Karar ve sonucu:** Ölçü "bu alanda pasif mi" değil "hiçbir yerde erişimi kaldı mı". İki alanda üye olan kişi birinden çıkarılınca oturumu sürer; zaten çıkarıldığı alanı göremez. Bedeli: yalnız bir alandan çıkarılan kişinin kayıp telefonu bu yolla kapanmaz, kişinin kendisi oturumunu kapatmalıdır.
5. **Yanlış / doğru:** Yanlış: yalnız "pasifken 401 dönüyor mu" diye test etmek (eski kod bunu geçiyordu). Doğru: arada hiç istek yapmadan pasif → etkin yapıp eski çerezi denemek (`tests/server/server.test.js`, `tests/server/oauth.test.js`, "PUS-03").
6. **Kendin dene:** `node --disable-warning=ExperimentalWarning --test tests/server/server.test.js`. `closeAccess` çağrısını silersen PUS-03 testleri "expected 401, actual 200" ile düşer.
7. **Kontrol:** Kişinin yalnız adı ya da rolü değişince oturumu kapanır mı? <details><summary>Cevap</summary>Hayır. Erişim durumu değişmediği için `closeAccess` çağrılmaz; yeni rol zaten sonraki istekte geçerlidir.</details>

### 5a. "Şunu değiştirmek istersem" haritası

| Değişiklik | Dokunulacak yerler |
|---|---|
| İşe yeni alan (ör. "lokasyon") | `workspaceModel.js` (zod şeması) → `workspaceService.js` kural → arayüz bileşeni → `en.json` → MCP gerekiyorsa `taskCommands.js` + `server/mcp.js` → test |
| Yeni MCP aracı | `taskCommands.js` (komut) → `server/mcp.js` (araç, `title`, ek açıklamalar, `dil`) → `tests/server/mcp.test.js` → MCP.md tablosu |
| Yeni ekran | `src/components/` → `App.jsx` → `en.json` → kullanıcı gözüyle inceleme (390/1350 px) → duman testi |
| Bildirim kuralı | `notificationRules.js` → test |
| "Bugün" boşken gösterilen sıradaki iş | `src/lib/taskViews.js` (`nextOpenTask`) → `src/components/FocusQueue.jsx` → `en.json` → `tests/unit/isFormu.test.js`, `tests/e2e/pilot.mjs` |
| Sürüm artışı | `package.json`, `package-lock.json`, `server.json`, `docker-compose.yml` ve `Dockerfile` etiketi (`tests/unit/surumEtiketi.test.js` ayrışmayı yakalar), `DURUM.md`, `CHANGELOG.md` |

## 6. Sunucu ve yayın

| Ne | Nasıl |
|---|---|
| Barındırma | Ortak VPS'te Docker Compose; önünde Caddy (otomatik HTTPS, ters vekil); `mem_limit: 1g`, `NODE_OPTIONS=--max-old-space-size=768` |
| Güncelleme | Sunucuda `git pull` → `docker compose ... up -d --build` (komutlar: [SUNUCU_KURULUMU.md §7](SUNUCU_KURULUMU.md)) |
| Yedek | Açılışta + günlük, 14 adet, aynı sunucuda; ayda bir sunucu dışına indir. Satır düzenine geçişte taşıma öncesi yedek ayrıca saklanır |
| Sağlık | `https://pusula.ysfdurak.com/healthz` → 200; `/mcp` anahtarsız istek → 401 (doğru) |
| Sayfa | Tek dosyalık arayüz (~830 KB) açılışta bir kez br/gzip sıkıştırılıp bellekte tutulur; ETag ile 304 |
| Tanıtım | GitHub Pages (tarayıcı demosu, pilot önizlemesi) |

Gizli değerler (OAuth istemci sırrı, oturum anahtarı) `.env`'de, depoda yok.

## 7. Testler ve kontroller

| Katman | Komut |
|---|---|
| Birim + sunucu | `npm test` (24 Aralık 2026'da 214 test: kurallar, yetki matrisi, MCP, OAuth, demo, ölçüm, sayfa, SEO) |
| Statik | `python tests/check_static.py` (JWKS imza doğrulama, yetki matrisi) |
| Tarayıcı | `tests/e2e/` duman, pilot, önizleme, MCP App |
| Kullanıcı gibi ajan | `npm run test:ajan` (6 persona; kritik/yüksek bulguda 1 ile çıkar) |
| Yük | `.github/workflows/yuk-testi.yml` (gece 00:43, 1000 kişi + ajan) |
| Erişilebilirlik | axe: demo alanında 10 ekran masaüstü + telefon 0 ihlal |

**Örneklem testi (7 Aralık 2026):**

| Adım | Beklenen | Gözlenen | Durum |
|---|---|---|---|
| Ana sayfa HEAD | 200 | 200 (önceden 404) | ✓ |
| MCP İngilizce (`dil: en`) | Okuma araçlarında Türkçe yok | Örnek veriyle İngilizce alanda Türkçe karakter kalmadı | ✓ |
| MCP host `?lang=en` | Benim panom İngilizce | İngilizce (ekran görüntüsü sitede) | ✓ |
| `/mcp` anahtarsız | 401 | 401 | ✓ |

### 7a. Ölçülmüş sayılar

Yük testi tablosu 5.4'te. Diğerleri: tek kaydın maliyeti 104 ms → 12 ms; açık sekmenin değişiklik yokken yenilemesi 43 bayt; yığın bellek 1,3 GB → 189 MB (3 aylık veri). **Canlı VPS'te tek seferlik doğrulama [doğrulanacak]** (sonuçlar GitHub makinesinde).

### 7b. Sorun giderme kitabı

| Belirti | Olası neden | Bakılacak yer |
|---|---|---|
| "Bağlantı güvenli değil" | DNS yayılmadı ya da Cloudflare turuncu bulutta | `docker compose logs caddy` |
| Google `redirect_uri_mismatch` | Google'daki URI `APP_URL` + `auth/callback` ile birebir değil (sondaki `/`) | Google Cloud Console |
| "Pusula erişimin yok" | Adres üye değil, `PUSULA_ADMINS`'te değil | Ayarlar → Üyeler |
| Claude "bağlanamadı" | `/.well-known/oauth-protected-resource` açılmıyor ya da `MCP_ENABLED` kapalı | curl, `.env` |
| Claude bağlandı ama araç yok | Sohbette bağlayıcı kapalı | Claude araç simgesi |
| "Kayıt değişti" penceresi | Aynı işi başkası da değiştirdi | Pencerede farkı onayla |
| Sunucu açılmıyor, taşıma hatası | Satır düzenine taşımada sayılar tutmadı | Hata iletisindeki yedek yolu ([MIMARI_VE_SINIRLAR.md](MIMARI_VE_SINIRLAR.md) geri dönüş adımları) |

### 7c. "Ya şöyle olsaydı"

- **1000 eş zamanlı kullanıcı?** Ölçüldü: hata 0, %95 yanıt 55 ms altı (test makinesi). Ortak VPS'teki diğer projelerle birlikte yavaşlama: gece yük testi ortak senaryo listesiyle izlenir.
- **10.000 kullanıcı?** Node tek çekirdek; birden çok süreç ve alanlara göre bölme (sharding) ya da PostgreSQL gerekir. Arşiv aramasını SQL'e taşımak sıradaki adım.
- **Sunucu çökerse?** Docker yeniden başlatır; veri birimde. Sunucu kaybolursa yedek sunucu dışına alınmış olmalı (aylık indirme).
- **Kurum kurulumu?** Tek paket; MCP `MCP_ENABLED` ile, kurumda varsayılan kapalı; Microsoft girişi + Outlook bildirimleri ([PILOT_KURULUM.md](PILOT_KURULUM.md)).
- **Google girişi kapanırsa?** Microsoft girişi hazır; sunucunun geri kalanı hangi girişin kullanıldığını bilmez.

## 8. Bilinen sınırlar ve sonraki adımlar

- Gerçek ekiple pilot yok; yük testi canlı VPS'te tek seferlik doğrulanmadı.
- `App.jsx` en büyük dosya; ekranlara bölünmesi sonraki adım.
- @bahsetme yok; eklerde virüs taraması yok.
- E-postalar Türkçe (İngilizce yalnız web ve MCP).
- ⚠️ **Şöyle daha iyi olur:** Ziyaretçi az; Claude bağlayıcı dizinine başvuru ve sitedeki rehberlerden (ör. toplantı tutanağı → "Tutanaktan iş aç") Pusula'ya yönlendirme sürdürülmeli.
- 🧪 **Burada bir test daha yapalım:** VPS'e son sürümü alıp gerçek sunucuda tek seferlik yük testi (`sudo bash tools/yuk-testi/sunucuda.sh`, gece).

## 9. Mülakat soruları

Kısa kart: [MULAKAT.md](MULAKAT.md). Ek olarak:

1. **Yük testinde gerçek kullanıcıyı nasıl taklit ettin?** Rol karışımı, düşünme süreleri, 20 sn'lik yenileme, vardiya başı profili; senaryoyu saha bilgimle kurdum.
2. **Darboğazı nasıl buldun?** Kademeli testte işlemcinin dolduğu noktayı gördüm, sonra yük altında profilledim; girişte tüm verinin yeniden yazıldığı ancak profille ortaya çıktı.
3. **İyimser kilit neden yetmedi?** Alan düzeyindeydi; ilgisiz değişiklikler de çakışıyordu. İş düzeyine indirdim.
4. **MCP neden kurumda kapalı?** Şirket verisinin yapay zekâya bağlanması kurumun kararı; tek paket, bir ayarla açılır.

**Zor sorular:**

- *"Kodu yapay zekâ yazdıysa sen ne yaptın?"* — Ürünü ve kuralları (ilk termin, engel sorumlusu, vardiya kullanım deseni, arşiv süresi) ben koydum; yük senaryosunu saha bilgimle kurdum; MCP araç listesini ve neyin MCP'ye açılmayacağını onayladım. Ölçüm sonuçlarını ve kararların bedelini anlatabilirim.
- *"SQLite 1000 kişiyi gerçekten kaldırır mı?"* — Ölçtüm: satır düzeniyle hata 0. Sınır yazma eş zamanlılığı; tek yazar ve küçük kayıtlarla yetiyor. 10 katında PostgreSQL'e geçerim.
- *"Bugün baştan yapsan?"* — Satır düzeni ve fark eşitlemeyi baştan kurardım; MCP ve e-postaları baştan iki dilli yapardım.
- *"Güvenlik açığı buldun mu?"* — Evet: herkese açık istemci kaydı kalıcı doldurulabiliyordu; kullanılmamış kayıtları bir saatte silerek kapattım. Yetki matrisi testi 403 yerine 400 dönen iletileri yakaladı.

## 10. Kendini test et

1. `revision` ile `version` farkı? <details><summary>Cevap</summary>`revision` durum (işler, bölümler) değişince; `version` alandaki her değişiklikte (yorum, bildirim, üye, ayar dahil) artar.</details>
2. Bir işin bağlı olduğu kapanmış iş arşive taşınır mı? <details><summary>Cevap</summary>Bağlı iş listede durdukça hayır; ikisi birlikte taşınır. Eskiden yalnız açık işin ön koşulu korunuyordu: bağlı iş de bitince ön koşul tek başına gidiyor, kayıt denetimi onu bulamayıp alandaki herkesi kilitliyordu.</details>
3. MCP App sayfası sunucuya doğrudan istek atar mı? <details><summary>Cevap</summary>Hayır; her işlem Claude üzerinden bir MCP aracı çağrısıdır.</details>
4. Demo ölçümü kişisel veri tutar mı? <details><summary>Cevap</summary>İçerik ve e-posta yok; yalnız demo ziyaretçileri; şirket kurulumunda ölçüm yok. Web kullanımını ortak servis sayar (sayfayla etkileşen kişi), Claude kullanımını Pusula takma kimlikle (HMAC) tutar, çünkü o tarayıcıdan geçmez.</details>
5. 30 Şubat termini MCP'den gelirse? <details><summary>Cevap</summary>Reddedilir (önceden 2 Mart'a kayıyordu; ajan buldu).</details>

## 11. Elle yapılacak alıştırma

**Küçük değişiklik:** Arşiv süresi seçeneklerine 180 günü ekle: `workspaceService.js` doğrulaması, ayar ekranı, `en.json`, test. `npm test` ile doğrula.

**5 dakikalık demo akışı:**
1. https://pusula.ysfdurak.com/ → Örnek veriyle dene → demo alanı (sorun: işler dağınık). Claude adımı için Google ile gir.
2. Bugün sekmesi: geciken ve bugünkü işler.
3. Bir işin terminini değiştir: gerekçe istenir, ilk termin saklanır.
4. Engel bildir: çözüm sorumlusu.
5. Claude'da Pusula bağlayıcısı: "Bu hafta geciken işlerim ne?" ve "Benim panom".

### 11a. Bozarak öğren laboratuvarı (yerel kopyada)

| Boz | Beklenen belirti | Düzelt |
|---|---|---|
| `applyPatch`'te `base` karşılaştırmasını kaldır | Çakışma testi düşer: başkasının değişikliği ezilir | Geri koy |
| `server/mcp.js`'te bir aracı `taskCommands` yerine doğrudan yazdır | Yetki matrisi / MCP testi düşer | Komut katmanına döndür |
| OAuth'ta `S256` dışını kabul et | OAuth testi (yanlış PKCE) düşer | Geri al |
| `en.json`'dan bir karşılığı boşalt | `tests/unit/i18n.test.js` boş karşılık bulur | Doldur |
| `tests/bozma.json`'daki bir kuralı kodda boz (ör. `src/shared/dashboardStats.js` içinde `counts.length >= 3` → `>= 2`) | `tests/unit/kuralSinirlari.test.js` ya da ilgili birim testi kırmızı olur; haftalık bozma testi 37 kuralın hepsini böyle dener | Geri al |

### 11b. Kendi cümlenle anlat

(1) Tek çekirdek iki kapı; (2) iyimser kilidin iş düzeyine inmesi; (3) OAuth + PKCE'yi bir depo benzetmesiyle; (4) yük testinde ne değişti, hangi sayılarla; (5) neyi bilerek MCP'ye açmadın.

## 12. Kavram sözlüğü

| Terim | Sade anlamı | Depo benzetmesi |
|---|---|---|
| MCP | Yapay zekâ istemcisinin bir uygulamanın araçlarını çağırma standardı | Telsiz kanalı: forklift ile kule arasında ortak dil |
| MCP App | MCP aracının sonucunu sohbet içinde etkileşimli ekranla göstermesi | Kuledeki canlı pano |
| OAuth / PKCE | Parola vermeden izinli erişim / çalınan kodun işe yaramaması | Vardiyaya özel yetki kartı / kartın yanında istenen gizli kod |
| İyimser kilit | Kilitlemeden çalışıp kayıtta çakışma kontrolü | Sayımı yap, rafa yazarken etiketin değişmediğini kontrol et |
| Fark eşitleme | Yalnız değişeni gönderme | Yalnız hareket gören paletleri raporlamak |
| k6 | Yük testi aracı | Tatbikat: sanal personelle vardiya başı |
| Ters vekil (Caddy) | Önde durup HTTPS'i ve yönlendirmeyi yapan sunucu | Ana giriş kapısındaki güvenlik |
| zod | Veri şeması doğrulama kütüphanesi | Mal kabul kontrol listesi |

## 13. Soru bankası

| Soru | Cevap |
|---|---|
| Claude'u yalnız bir alanla ya da yalnız okumayla sınırlayabilir miyim? | Evet (10 Aralık 2026): izin ekranında alan seçimi ve "Yalnız okuma"; kapsam Bağlı uygulamalar sayfasında görünür. Değiştirmek için bağlantıyı kaldırıp yeniden kur. |
| MCP yanıtları İngilizce olabiliyor mu? | Evet (7 Aralık 2026): `dil: en`, bağlantı adresinde `?lang=en` ya da demo alanının dili. |
| `/mcp` 401 dönüyor, sorun mu? | Hayır; anahtarsız istek reddedilir, doğru davranış. Sağlık adresi `/healthz`. |
| Pasife aldığım kişinin telefonundaki oturum ne olur? | Kişinin hiçbir alanda erişimi kalmadıysa o anda silinir, Claude bağlantısı da kapanır; yeniden etkinleştirince yeniden giriş yapması gerekir (5.8). |
| Bugün ekranım boş, işim yok mu? | Boş ekran "Sıradaki: …" satırında en yakın terminli açık işini gösterir; satır yoksa açık işin yoktur. |
| Kapanan işler siliniyor mu? | Hayır, arşivlenir; aranır, raporda sayılır, yeniden açılır. |

## 14. Değişiklik günlüğü

| Tarih | Değişiklik |
|---|---|
| 2027-01-01 | Sekme, sayfayı açan hesabı her istekte taşır (`X-Pusula-Hesap`, `src/lib/net.js`). Başka sekmede başka hesapla girildiyse sunucu 409 + `hesapDegisti` döner, kayıt yazılmaz, sekme yenilemeyi ister. Başlığı göndermeyen eski istemci çalışmayı sürdürür. |
| 2026-12-24 (2) | Telefonda ilk iş kaydırmadan görünür: hızlı ekleme ve ekip kapsamı düğme arkasında (PUS-05). 1.600 açık işte yöneticiye uyarı ve "eski açık işler" süzgeci; sınır `src/shared/workspaceModel.js` › `MAX_ACTIVE_TASKS`, `WARN_OPEN_TASKS` (PUS-07). |
| 2026-12-24 | 5.8 eklendi: erişim kapanınca oturum ve Claude bağlantısı anında kapanır (PUS-03). Boş "Bugün" ekranı sıradaki işi söyler (PUS-04). Girişsiz demo sınırı ortak gerçek IP kuralını ve IPv6 /64 bloğunu kullanır (`server/gercek-ip.js`). README'deki MCP dili ve imaj etiketi düzeltildi (PUS-06). Test, satır ve metin sayıları yeniden sayıldı. |
| 2026-12-22 | Ortak çatının tarih, arama, arayüz ve MCP parçaları bağlandı. Günlük olay bütçesi artık Türkiye gününe göre sıfırlanır (önce UTC'ye göre 03.00'te sıfırlanıyordu); ekip araması ve tutanak ad eşleştirmesi I/ı farkına takılmaz. |
| 2026-12-18 | 5.7 eklendi: yetki tablosu (ekipsiz iş kişiye özel) ve yetki geçmişi ekranı. |
| 2026-12-10 | 5.6 eklendi: MCP bağlantısının kapsamı (çalışma alanı, yalnız okuma); sürüm 0.8.0. |
| 2026-12-07 | Doküman oluşturuldu (MCP İngilizce yanıtlar, MCP host İngilizce pano, yük testi sonuçları, satır düzeni). MULAKAT.md ve CEVIRI.md'deki "MCP şimdilik Türkçe" ifadeleri güncellendi. |
