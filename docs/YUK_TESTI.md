# Yük testi (Aralık 2026)

Bu belge Pusula'nın kaç kişiyi taşıdığını nasıl ölçtüğümüzü, neyin tıkandığını, ne değiştirdiğimizi ve
değişiklikten sonra ne ölçtüğümüzü anlatır. Testi tekrar koşmak için gereken her şey `tools/yuk-testi/` içindedir.

## 1. Senaryo: gerçek kullanıcı gibi

Senaryo saha bilgisiyle kuruldu (alan uzmanı: depo operasyonları):

| Konu | Varsayım | Neden |
|---|---|---|
| Yapı | Tek dev alan değil; ekip başına ayrı çalışma alanı (10–80 kişi) | Sahada ekipler ayrı alanlarda çalışır |
| Saha (mavi yaka), %55 | Vardiya başında ve sonunda toplu girer, 1–3 iş günceller, kısa süre açık bırakır | Kişi başı günde 3–5 iş |
| Saha yöneticisi, %15 | Daha uzun kalır, birkaç iş açar, günceller, bildirim okur | Yönetici tarafı daha yoğun |
| Beyaz yaka, %20 | Gün boyu dağınık, birkaç dakikada bir işlem | Zamana göre değişir |
| Görüntüleyici, %10 | Yalnız bakar | |
| Düşünme süresi | Tıklamalar arası 5–20 sn, yorum yazarken 20–60 sn | Beklemesiz test 1000 kişiyi 10.000 gibi gösterir |
| Açık sekme | Arayüz gibi 20 sn'de bir yeniler | Kimse tıklamasa da en büyük yük budur |
| Yük profili | Herkes 2 dk içinde girer, 8 dk yoğun kullanım, 2 dk azalma | Vardiya başı |
| Veri | 1000 kişi, 19–25 alan, kişi başı günde 4 iş; "1 hafta" ve "3 ay" geçmiş | 3 ay: 234 bin iş |

Sanal kullanıcılar [k6](https://k6.io) ile koşar (`tools/yuk-testi/senaryo.js`). Veri `tools/yuk-testi/tohum.mjs` ile üretilir.

**Başarı ölçütü:** 500 kişide yanıtların %95'i 500 ms altı, 1000 kişide 1 sn altı; hata %0,1 altı.

**Test ortamının sınırı:** Sunucu ve sanal kullanıcılar aynı 2 çekirdekli, 8 GB'lık makinede koştu. Yük üreteci de işlemci ve
bellek kullandığı için sonuçlar gerçek bir sunucudan biraz kötüdür. Gerçek sunucuda tek seferlik doğrulama ayrıca yapılacak.

## 2. Önce: eski yapı (1 haftalık veriyle)

| Kişi | Açılış %95 | Yenileme %95 | Kaydetme %95 | Hata | Sunucu işlemci |
|---|---|---|---|---|---|
| 100 | 147 ms | 328 ms | 493 ms | 0 | %37 |
| 250 | 1,85 sn | 4,58 sn | 2,51 sn | 4 | %74 |
| 500 | 20,8 sn | 27,9 sn | 28,2 sn | 331 | %85 |
| 1000 | 28,7 sn | 30 sn (zaman aşımı) | 30 sn | 10.390 (isteklerin yarısı) | %93 |

Ayrıca:
- **2000 iş sınırı, arşiv yok:** 80 kişilik ekip sınıra yaklaşık 1 haftada ulaşıyor; aşılınca alan hiç açılmıyor. Bu yüzden eski yapı 3 aylık veriyle test bile edilemedi.
- **Tarayıcı:** 1500 işlik alanda yöneticinin panosu 12 sn'de açılıyor, İş listesine geçiş 42 sn sürüyordu.

### Neden tıkanıyordu (içeride gerçekte olan)

1. **Her yenileme her şeyi getiriyordu.** Açık her sekme 20 sn'de bir alanın tamamını (kişi başı ~370 KB) çekiyor, sunucu her seferinde tüm işleri baştan doğruluyordu (~18 ms işlemci). 1000 kişide saniyede 50 istek tek çekirdeği doldurur. Sahada açık bir sekme saatte ~65 MB mobil veri harcıyordu.
2. **Kaydetme tüm sunucuyu durduruyordu.** Bir iş değişince tarayıcı alanın tamamını gönderiyor; sunucu *bütün alanların* verisini (~108 MB) yeniden yazıyordu (~2 sn). Bu sırada başka hiçbir istek cevap alamaz: Node tek iş parçacıklıdır.
3. **Farklı işler çakışıyordu.** Alan düzeyinde tek sürüm numarası vardı: biri kaydedince o anda kaydeden herkes "Kayıt değişti" aldı (100 kişide 236 kez).
4. **Girişte tüm veri yazılıyordu.** Her giriş, kişinin adını güncellemek için bütün veriyi yeniden yazıyordu (3 ayda saniyeler).
5. **Tarayıcıda tarih biçimlendirici her çağrıda yeniden kuruluyordu.** `new Intl.DateTimeFormat(...)` pahalıdır; iş başına birkaç kez çağrılınca 1500 işte saniyeler eder.

## 3. Ne değişti

| Sorun | Çözüm | Dosya |
|---|---|---|
| Yenileme her şeyi getiriyor | `since`/`v` ile sorulur: değişmediyse ~40 bayt, değiştiyse yalnız fark | `workspaceService.js` (`stateDelta`), `App.jsx`, `statePatch.js` (`applyDelta`) |
| Okumada doğrulama | Durum kaydedilirken doğrulanır, okumada bir daha doğrulanmaz | `workspaceService.js` (`stateOf`) |
| Tüm alan gönderiliyor, farklı işler çakışıyor | **İş bazlı kayıt (`patch`)**: yalnız değişen iş, değişmeden önceki hâliyle gider; çakışma yalnız aynı iş başkası tarafından da değiştirildiyse | `statePatch.js` (`makePatch`, `applyPatch`) |
| Kayıt tüm veriyi yazıyor | Her alan ayrı satırda; yorum/geçmiş ve arşiv ay başına satırda; kayıt yalnız o alanı ve bu ayı yazar | `server/store.js` |
| Yazılan verinin bir kopyası bellekte | Karşılaştırma için JSON yerine özet (sha1) tutulur: bellek 1,3 GB → 0,57 GB | `server/store.js` |
| 2000 iş sınırı | **Arşiv**: 7/30/90 gün (varsayılan 30); aktif iş 1500'ü aşarsa en eski kapanmışlar erken; eski aylar diskte | `workspaceService.js` (`archiveFrom`, `sweep`), `ArchivePage.jsx` |
| Kayıtta iç içe arama | Önceki işler kimliğe göre bir kez dizinlenir (`find` döngü içinde O(n²) idi) | `workspaceService.js`, `workspaceModel.js` |
| Girişte tam yazma | Yalnız değişen alan yazılır | `server/app.js` (`bindAccount`) |
| Tarih biçimlendirici | Aynı ayarlar için tek nesne | `src/shared/dtf.js` |

**Bu yapı neden uygun değildi, nasıl uygulanır (ders):** "Tüm durumu gönder, sürüm numarasıyla çakışmayı yakala" küçük ekipte
basit ve güvenlidir; ama kişi sayısı arttıkça hem trafik hem çakışma kişi sayısıyla birlikte büyür. Ölçeklenen düzen:
*değişiklik var mı diye sor → yalnız farkı al → yalnız değiştirdiğini gönder → çakışmayı kayıt (iş) düzeyinde yakala.*

![Arşiv ekranı](img/arsiv-ekrani.png)

## 4. Sonra: yeni yapı (3 aylık veriyle, eskisinden 12 kat fazla iş)

| Kişi | Açılış %95 | Yenileme %95 | Kaydetme %95 | Hata | Sunucu işlemci | Bellek |
|---|---|---|---|---|---|---|
| 100 | 28 ms | 29 ms | 139 ms | 0 | %13 | 1,5 GB |
| 250 | 27 ms | 86 ms | 186 ms | 0 | %26 | 1,7 GB |
| 500 | 139 ms | 258 ms | 370 ms | 2* | %53 | 1,9 GB |
| 1000 | 3,98 sn | 4,71 sn | 4,75 sn | 596 (%1,6) | %84 | 2,3 GB |

\* Açık bağlantının yeniden kullanıldığı anda kapanması ("connection reset"); canlıda önündeki ters vekil (Caddy) bunu karşılar.

- **500 kişi hedefi karşılandı:** her işlemde %95 yanıt 400 ms'nin altında, hata yok denecek kadar az. Eskiden 500 kişide sistem çöküyordu.
- **1000 kişide sınır:** Sunucu tek çekirdeği dolduruyor (test makinesinde ikinci çekirdeği yük üreteci kullanıyor). Gecikme 4–5 sn, isteklerin %1,6'sı zaman aşımı. 1000 kişi için sıradaki adımlar aşağıda.
- **Tarayıcı:** 1500 işlik alanda yönetici panosu 12 sn → 1 sn, İş listesi 42 sn → 0,5 sn.
- **Mobil veri:** Değişiklik yokken yenileme 370 KB → 43 bayt.

### Sunucu ölçülerinde (GitHub Actions, 3 Aralık 2026)

Canlı sunucuya dokunmadan, GitHub'ın makinesinde (4 çekirdek) yük üreteci ile sunucu ayrı çekirdeklerde koştu. Test kabına
2 GB bellek verildi (VPS: 6 çekirdek, 11 GB; ~9 GB boş). Node tek çekirdek kullandığı için VPS'in çekirdek sayısı sonucu değiştirmez.
İş akışı: `.github/workflows/yuk-testi.yml` (Actions sekmesinden elle başlatılır).

| Kişi | Açılış %95 | Yenileme %95 | Kaydetme %95 | Hata | Sunucu işlemci | Bellek |
|---|---|---|---|---|---|---|
| 100 | 16 ms | 7 ms | 91 ms | 0 | %8 | 0,8 GB |
| 250 | 17 ms | 46 ms | 125 ms | 0 | %17 | 0,8 GB |
| 500 | 31 ms | 73 ms | 159 ms | 0 | %30 | 1,0 GB |
| 1000 | 394 ms | 444 ms | 636 ms | 353 (~%1,3) | %66 | 1,3 GB |

- 500 kişi rahat: tüm işlemlerde %95 yanıt 160 ms'nin altında, hata yok.
- 1000 kişi kabul edilebilir: %95 yanıt 650 ms'nin altında; hata oranı hedefin (%0,1) üstünde, sıradaki iyileştirmenin konusu.
- **Bellek dersi:** İlk denemede test sunucusu açılırken çöktü: Node, kabın belleğinin yalnız yarısını yığın olarak kullanır (2 GB kapta ~1 GB) ve 3 aylık veriyi yüklerken bunu aştı. Çözüm: `NODE_OPTIONS=--max-old-space-size` ile yığını kabın %75'ine ayarlamak ve bellekte arşivin yalnız son iki ayını tutmak. Canlı kurulumda `deploy/docker-compose.ortak.yml` bu yüzden `mem_limit: 1g` ve `NODE_OPTIONS=--max-old-space-size=768` (Aralık 2026; önce 512m).

### Faz 1 sonrası: satır satır depolama (aynı koşullar, 3 Aralık 2026)

| Kişi | Açılış %95 | Yenileme %95 | Kaydetme %95 | Hata | Sunucu işlemci | Bellek |
|---|---|---|---|---|---|---|
| 100 | 14 ms | 4 ms | 41 ms | 0 | %5 | 0,75 GB |
| 250 | 16 ms | 11 ms | 68 ms | 0 | %10 | 0,81 GB |
| 500 | 17 ms | 14 ms | 42 ms | 0 | %19 | 0,91 GB |
| 1000 | 55 ms | 189 ms | 195 ms | **0** | %36 | 1,03 GB |

**1000 kişi hedefi karşılandı:** hata sıfır, tüm işlemlerde %95 yanıt 200 ms'nin altında, sunucu işlemcisinin üçte biri boşta değil
kullanılıyor (%36). Tek kaydın maliyeti 104 ms → 12 ms.

**Ne değişti, neden işe yaradı (ders):** Kaydın %55'i yazmaya, kalanı her kayıtta *bütün* işlerin yeniden doğrulanmasına
gidiyordu. Profil (`node --cpu-prof`) bunu sayıyla gösterdi. Çözüm: veritabanında her iş bir satır (yalnız değişen satır yazılır)
ve iş bazlı kayıtta yalnız değişen işin doğrulanması. "Bütün belgeyi oku-değiştir-yaz" küçük ölçekte basittir; ölçekte her işlemin
maliyeti veri büyüdükçe büyür. Satır düzeninde maliyet değişen veriyle orantılıdır.

### Faz 2 ve 3 sonrası: geçmiş ve arşiv bellekten çıktı (aynı koşullar, 3 Aralık 2026)

| Kişi | Açılış %95 | Yenileme %95 | Kaydetme %95 | Hata | Sunucu işlemci | Bellek |
|---|---|---|---|---|---|---|
| 100 | 16 ms | 5 ms | 79 ms | 0 | %4 | 0,42 GB |
| 250 | 14 ms | 14 ms | 85 ms | 0 | %7 | 0,44 GB |
| 500 | 21 ms | 95 ms | 144 ms | 0 | %14 | 0,55 GB |
| 1000 | 26 ms | 22 ms | 55 ms | **0** | %30 | 0,69 GB |

Bellek 1,03 GB → 0,69 GB (%33 az), işlemci %36 → %30. Küçük kademelerdeki ±50 ms oynamalar test makinesinin gürültüsü;
hepsi hedefin çok altında. **Ders:** "her şeyi bellekte tut" hızlı başlar ama bellek veriyle birlikte büyür; yalnız sık okunan
(aktif işler, son 45 günün özeti) bellekte, seyrek okunan (geçmiş, eski arşiv) tabloda kalınca bellek kullanıcı sayısıyla büyür, geçmişle değil.

## 5. Sıradaki adımlar

1. **Gerçek sunucuda doğrulama** (gece, tek sefer): bu sonuçlar test makinesinde.
2. ~~1000 kişi için kayıt maliyeti~~ → Faz 1 ile çözüldü (yukarıda).
3. ~~Faz 2 — bellek~~ → yorum ve iş geçmişi artık belleğe yüklenmiyor, iş açıldığında sorgulanıyor (~2 ms). 3 aylık veride yığın 567 MB → 386 MB; geçmiş büyüdükçe bellek artık büyümez.
4. ~~Faz 3 — arşiv belleği~~ → bellekte yalnız son 45 günün özetleri; tam arşiv kayıtları tabloda. Yığın 386 MB → 189 MB (ilk ölçümde 1,3 GB idi).
5. Arşiv ekranında arama ve sayfalamayı SQL'e taşımak (arşiv yıllar içinde çok büyürse).
4. **Testi tekrarla:** her büyük sürümde ve ortak sunucuya yeni proje eklendiğinde.

## 6. Testi koşmak

```bash
# k6 kurulumu: https://grafana.com/docs/k6/latest/set-up/install-k6/
node tools/yuk-testi/tohum.mjs ./tmp/yuk-3ay 1000 90 4          # 1000 kişi, 90 gün geçmiş, kişi başı 4 iş/gün
bash tools/yuk-testi/kademeli.sh tmp/yuk-3ay tmp/sonuc "100 250 500 1000" 2m 8m
```

### Gerçek sunucuda (VPS)

```bash
cd ~/pusula-is-takip && git pull
sudo bash tools/yuk-testi/sunucuda.sh          # ~40 dk; gece önerilir
```

Canlı Pusula'ya ve verisine dokunmaz: ayrı bir test kabı yalnız `127.0.0.1:18080`'de kendi geçici verisiyle açılır, sanal
kullanıcılar (k6) aynı sunucuda Docker kabında koşar, bitince test kabı ve veri silinir. Sonuçlar `~/pusula-yuk-sonuc-<tarih>/`
klasöründe (`ozet.md`). Yaklaşık 1,5 GB geçici disk kullanır. Ayarlar: `KADEMELER="100 250 500" ARTIS=1m SURE=5m BELLEK=2g`.

Test sunucusu `AUTH_MODE=dev` ile çalışır (yalnız yerel adreslerde açılır, üretimde kapalıdır). Her kademede veri tazelenir,
sunucu yeniden başlatılır ve sunucunun işlemci/bellek kullanımı 5 sn'de bir kaydedilir (`kaynak-<kişi>.txt`).

### Mülakatta sorulabilecekler

- *"Yük testinde gerçek kullanıcıyı nasıl taklit ettin?"* Rol karışımı, düşünme süreleri, açık sekmenin 20 sn'lik yenilemesi ve vardiya başı yük profili. Beklemesiz test sonucu abartır.
- *"Darboğazı nasıl buldun?"* Kademeli testte işlemcinin dolduğu noktayı gördüm, sonra sunucuyu yük altında profilleyip (`--cpu-prof`) en çok zaman alan fonksiyonlara baktım. Örneğin girişlerin tüm veriyi yeniden yazdığı ancak profille ortaya çıktı.
- *"İyimser kilitleme (optimistic locking) neden yetmedi?"* Kilit alan düzeyindeydi; ilgisiz değişiklikler de çakışıyordu. Kilidi iş düzeyine indirdim.

## Yük altında kullanıcı gibi deneyen ajan (3 Aralık 2026)

`AJAN=1` ile son kademede, yük tepedeyken [kullanıcı gibi deneyen ajan](AJAN.md) da koşar: süreler k6'dan, "kullanıcı ne yaşıyor" (hata iletisi, çakışma penceresi, kayıp kayıt, yetki) ajandan gelir. GitHub iş akışı her gece 00:43'te (Türkiye) yalnız 1000 kişi kademesini ajanla birlikte koşar (~12 dk); başlatan sunucudaki tetikçidir (ysfdurak.com `sunucu/tetik/takvim.txt`, `kademeler=1000`), GitHub'ın kendi zamanlayıcısı saatlerce geciktiği için yalnız yedektir; elle çalıştırmada `ajan` kutusu varsayılan olarak açık. Sonuç: `sonuc/ozet.md` sonundaki ajan bölümü, `sonuc/ajan/rapor.json` ve ekran görüntüleri.

