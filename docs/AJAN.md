# Kullanıcı gibi deneyen ajan

Birim testleri "bu fonksiyon doğru mu?" sorusunu sorar. Bu ajan başka bir soru sorar: **gerçek biri bu uygulamayı aceleyle, telefonda, kötü bağlantıyla ya da kötü niyetle kullanırsa ne olur?** Tarayıcıyı açar, tıklar, yazar, ağı keser, başkasının verisine uzanır, Claude bağlantısına (MCP) bozuk parametre yollar. Bulduğunu ekran görüntüsüyle raporlar.

- Kod: [`tests/ajan/ajan.mjs`](../tests/ajan/ajan.mjs)
- Çalıştırma: `npm run test:ajan`
- Çıktı: `tmp/ajan/rapor.json` ve `tmp/ajan/kanit/NN.png`
- Çıkış kodu: kritik ya da yüksek bulgu varsa `1`, yoksa `0` ; ajan yarıda çökerse `2` ve `AJAN ÇÖKTÜ: …` satırı (ÖZET yazılmaz)
- Nerede koşar: her PR'da kendi geçici sunucusuyla (`Tests and build` › "Kullanıcı gibi deneyen ajan (duman)", ~2 dk) ve gece yük testinde 1000 kişi yük altında. İkisi de `tools/yuk-testi/ajan-sinir.sh` ile biter: ÖZET satırı yoksa, bitiş kodu yazılmadıysa ya da kritik/yüksek bulgu varsa iş kırmızı.

> **Neden PR'da da (25 Aralık 2026)?** PUS-05 telefonda hızlı ekleme kutusunu "Hızlı iş ekle" düğmesinin arkasına aldı. Ajan oturum açarken kutunun görünmesini bekliyordu; telefon personasında 45 sn bekleyip çöktü. Gece yük testi yine yeşil kaldı, çünkü yük betiğinin alt kabuğu `set -e` ile node düşünce bitiş kodunu hiç yazmıyordu ve sınır adımı yalnız kod dosyası varsa bakıyordu. Özette tek satır "Ajan özeti yok" kaldı. Artık ajan telefonda kapalı kutuyu açar (`hizliKutu`), çöküş tek satırla yazılır ve özetsiz ajan işi kırmızı yapar.

## Nasıl çalışır?

```
npm run test:ajan
  │
  ├─ derler (build:pilot + build:mcp-app)
  ├─ kendi sunucusunu açar: geçici klasör, demo alanları, MCP açık, e-posta kapalı, rastgele port
  │     (canlı sunucuya ve gerçek veriye hiç dokunmaz)
  ├─ 6 persona, her biri ayrı tarayıcı oturumu ve ayrı demo alanı
  │     her koşu yeni test hesapları açar (e-posta + koşu kimliği): önceki koşunun verisi karışmaz
  ├─ her deneme: geçti / bulgu (önem + adımlar + beklenen + gerçek + ekran görüntüsü)
  └─ rapor.json → çıkış kodu
```

| Persona | Ne dener? |
| --- | --- |
| Acele eden çalışan | boş ve yalnız boşluklu başlık, çift Enter, 5000 karakter, `<img onerror>` (XSS), emoji + Türkçe büyük harf + sağdan sola yazı, "işçi" ile "İŞÇİ"yi bulma |
| Telefonda ilk kez gelen | 360×740 ekran, yazı %125: yatay taşma, 32 px'ten küçük dokunma alanı, menüye ulaşma |
| Zayıf bağlantı | ağ kapalıyken iş ekleme (uyarı Türkçe mi, taslak kalıyor mu?), 4 saniye gecikmede tekrar basma |
| İki sekmeli yönetici | aynı işi iki sekmede açıp farklı durum seçme (çakışma penceresi açılıyor mu?) |
| Kötü niyetli ziyaretçi | başka alanı okuma, başkasının isteğini tekrar gönderme, başka siteden istek (CSRF), bozuk JSON, demoya gerçek e-posta davet etme, çıkıştan sonra eski çerezle girme |
| Claude (MCP) kullanıcısı | 30 Şubat, 9999 yılı, boşluk başlık/gerekçe, olmayan ekip/kişi/iş, `../` kimlik, sınır değerler, yanlış anahtar |

## İlk tur (3 Aralık 2026): ne bulundu, ne düzeltildi?

31 denemenin 27'si ilk seferde geçti. 4 bulgu doğrulandı ve bu sürümde düzeltildi. Düzeltmelerden sonra ajan hem normal koşuda hem 300 kişilik yük altında 0 bulgu, 32 geçen deneme verdi.

### Bulgu 1: Bağlantı hatası ham İngilizce çıkıyordu (orta)

| Önce | Sonra |
| --- | --- |
| ![önce](img/ajan-baglanti-once.png) | ![sonra](img/ajan-baglanti-sonra.png) |

**İçeride ne oluyordu?** `fetch` bağlantı yokken bir `TypeError` fırlatır. Bu hatanın metni tarayıcıya göre değişir: Chrome'da "Failed to fetch", Safari'de "Load failed", Firefox'ta "NetworkError…". Kod bu metni `setError(err.message)` ile olduğu gibi ekrana yazıyordu. Sunucu kapalıyken de benzer bir durum vardı: ters vekil (Caddy) HTML hata sayfası döndürüyordu, `res.json()` da "Unexpected token <" diye düşüyordu.

**Çözüm:** Ortak sarmalayıcı [`src/lib/net.js`](../src/lib/net.js) (`apiFetch`). Ağ hatasında okuma ve yazma için ayrı Türkçe iletiler veriyor, JSON olmayan yanıtta da anlaşılır bir ileti gösteriyor. HTTP durumlarına (401, 409…) dokunmuyor, onlar eskisi gibi çağıran tarafta ele alınıyor. `App.jsx`'teki iki ana çağrı (`fetchWorkspace`, `postAction`) ve geri bildirim düğmesi buna geçti.

> **Neden ortak sarmalayıcı?** Bu hatayı her `catch` içinde ayrı ayrı düzeltmek mümkündü (App.jsx'te ~10 yer var). Ama yeni eklenen her ekran aynı hatayı yeniden yapardı. Kural tek yerde olunca yeni ekran onu kendiliğinden alır.

### Bulgu 2 ve 3: MCP'de 30 Şubat sessizce 2 Mart oluyordu, 9999 yılı kabul ediliyordu (orta / düşük)

**İçeride ne oluyordu?** `Date.parse('2027-02-30T23:59:59+03:00')` hata vermiyor, takvimde olmayan günü bir sonraki aya kaydırıyor. Claude kullanıcıya "termini 30 Şubat yaptım" derken iş 2 Mart'a kaydediliyordu.

**Çözüm:** [`src/shared/taskCommands.js`](../src/shared/taskCommands.js) içindeki `dueFromDay` artık günü, ayı ve yılı geri okuyup girilen tarihle karşılaştırıyor. Yıl için de sınır var: bugünden en çok 1 yıl geri, 10 yıl ileri (`DUE_YEARS_BACK`, `DUE_YEARS_AHEAD`). Web arayüzünde bu sorun yok, çünkü tarih kutusu takvimde olmayan günü zaten kabul etmiyor.

> **Dikkat:** Eski bir MCP testi, "hep gelecekte kalsın" diye 2099 yılını kullanıyordu ve bu sınıra takıldı. Test artık `bu yıl + 2` kullanıyor. Testte sabit bir uzak tarih, bugün geçen ama yarın kırılan bir test demektir.

### Bulgu 4: Telefonda üst çubuk simgeleri küçüktü (düşük)

![telefon üst çubuk](img/ajan-mobil-ust-cubuk.png)

Simgelerin basılabilir alanı 28–35 px'ti. Parmakla rahat basmak için önerilen ölçü 44 px.

**İlk deneme uygun değildi:** `min-width/min-height: 44px` verilince 360 px ekranda beş düğme sığmadı, simgeler ikinci satıra kaydı ve üst çubuk 66 px'ten 93 px'e çıktı. **Uygulanan yol:** Simgeler görünür boylarını koruyor, basılabilir alanı görünmez bir kenar büyütüyor (`::after { inset: -7px }`). Üst çubuk 66 px'te kaldı. Dokunma alanı, merkezin 20 px yukarısı ve aşağısı denenerek doğrulandı. Kod: `src/styles.css` sonundaki blok.

### Sağlam çıkanlar

Başka ziyaretçinin alanını okuma ve değiştirme, başka siteden istek, demoya gerçek kişi daveti, çıkıştan sonra eski çerezle girme: hepsi reddedildi. HTML başlık metin olarak gösteriliyor. Çift Enter ve yavaş ağda tekrar basma tek iş açıyor. İki sekmede aynı alan değişince ikinci sekmede **Değişiklikleri karşılaştır** penceresi açılıyor, kullanıcı hangi değerin kalacağını seçiyor:

![çakışma penceresi](img/ajan-cakisma-penceresi.png)

## Yanlış alarmlar ve ajanın bunlardan öğrendikleri

İlk koşularda ajan 4 yanlış alarm verdi. Her biri ajanın kendisinde düzeltildi. Kendi test aracını yazarken en sık yapılan hatalar bunlar:

| Yanlış alarm | Neden oldu? | Ajandaki düzeltme |
| --- | --- | --- |
| "Çift Enter iki iş açıyor" | İkinci koşu aynı test hesabını kullandı, ilk koşunun işi de sayıldı | Her koşuya benzersiz hesap. Sayım ekrandan değil API'den |
| "Telefonda menü yok" | Alt menü vardı, seçici yalnız kenar çubuğuna bakıyordu | Rol tabanlı arama (`getByRole('button', { name: /İş listesi/ })`) |
| "Bağlantısız iş kayboluyor" | İş kaydedilmemişti ama taslak kutuda duruyordu | Taslak da kontrol ediliyor |
| "İkinci sekme sunucudan farklı" | Uygulama çakışma penceresi açmıştı, ajan pencereyi tanımadı | "Değişiklikleri karşılaştır" penceresi tanınıyor |

**Yük altında iki yanlış alarm daha çıktı.** 300 eşzamanlı kullanıcıyla (p95 yanıt 2,4 sn) yapılan denemede ajan iki şey bildirdi: "emoji başlıklı iş yok" ve "ikinci sekme farklı". İkisinin de nedeni aynıydı: ajan sabit süre bekliyordu (700 ms, 2 sn), yük altında ise sunucu yanıtı daha geç geliyordu. Ekran görüntüsünde iş de çakışma penceresi de vardı. Düzeltme: ajan artık sabit süre beklemiyor, koşul bekliyor. Kayıttan sonra sunucu yanıtını (`waitForResponse`), metin ya da pencere için görünmesini (`waitFor`, en çok 10 sn) bekliyor. Aynı 300 kişilik yükle tekrar denendi: 0 bulgu, 32 geçen deneme.

> **Öğretici not:** Testte `waitForTimeout(…)` görürsen bu, "bilgisayarım hızlıyken çalışan test" demektir. Yük altında, yavaş CI makinesinde ya da telefonda yanlış alarm üretir. Ne olmasını beklediğini yaz (yanıt geldi, metin göründü, pencere açıldı) ve onu bekle.

**Kural:** Bir bulgu rapora girmeden önce ekran görüntüsüne bakılır ya da ayrı bir betikle en az bir kez daha üretilir. Tekrarlanamayan bulgu "bilgi" olarak kalır.

## Bilgi notları (bulgu sayılmadı)

- Türkçe harfsiz "ISCI" araması "İŞÇİ"yi bulmuyor. Klavyesi İngilizce olan kullanıcı için harf eşleme (ı→i, ş→s…) düşünülebilir.
- 4 saniyelik gecikmede "kaydediliyor" göstergesi görünmüyor. Arayüz iyimser çalışıyor: işi hemen listeye ekliyor, hata olursa uyarıyor. Saha ağında uzun bekleme sık oluyorsa küçük bir gösterge eklemek iyi olur.

## Kendin çalıştırmak

```bash
npm ci
npx playwright install chromium        # bir kez; sistemde Chrome varsa: CHROME_PATH=/usr/bin/google-chrome
npm run test:ajan
```

Başka bir yerel ya da deneme sunucusuna karşı çalıştırmak için (**canlı sunucuya değil**):

```bash
AJAN_MCP_ANAHTARI=<MCP_TOKENS içindeki anahtar> node tests/ajan/ajan.mjs http://localhost:8080
```

Süre: ~2 dakika (zayıf bağlantı personası otomatik yenilemeyi görmek için 25 saniye bekliyor).

## Gece koşusu: yük altında ajan

`yuk-testi` iş akışı ([`.github/workflows/yuk-testi.yml`](../.github/workflows/yuk-testi.yml)) her gece **00:43'te (Türkiye)** GitHub'ın makinesinde çalışıyor. Canlı sunucuya dokunmuyor:

```
1000 kişilik test verisi (19 alan, 27 bin açık iş, 3 aylık geçmiş)
  → test kabı (2 GB bellek, demo + MCP yalnız bu kapta açık)
  → k6: 1000 sanal kullanıcı (1 dk giriş + 5 dk yoğun + 2 dk çıkış)
  → giriş bitince +1 dk (yük tepede): ajan başlar, 6 persona, ~3 dk
  → özet: k6 tablosu + "Kullanıcı gibi deneyen ajan (1000 kişi yük altında)" bölümü
  → kritik/yüksek bulgu varsa iş akışında uyarı (::warning), sonuçlar sonuc/ajan/ (30 gün)
```

Ajanın MCP anahtarı her koşuda rastgele üretiliyor ve test verisindeki bir alan yöneticisine bağlanıyor. Elle çalıştırmak için: Actions → yuk-testi → Run workflow (`ajan` kutusu varsayılan olarak açık). Bilgisayarında ya da sunucuda: `AJAN=1 sudo bash tools/yuk-testi/sunucuda.sh` (önce `npm ci`).

Sorulan soru: **"1000 kişi aynı anda çalışırken gerçek bir kullanıcı ne yaşıyor?"** k6 süreleri ölçüyor, ajan da o anda hata iletisini, çakışmayı, kaybolan kaydı ve yetki kuralını kontrol ediyor.

## Sonraki adımlar

- **Gerileme kütüphanesi:** Düzeltilen her bulgu sabit bir test oldu (`tests/unit/net.test.js`, `taskCommands.test.js` termin testi). Ajan da her turda yeni şeyler aramaya devam ediyor.
- **Diğer projeler:** Aynı iskelet (personalar + `bulgu/gecti` + kanıt + çıkış kodu) İvme, Destek, Diyalog ve ortak gece yük testindeki projelere (Kalkan, Zimmet, Nabız, Emanet) taşınabilir. Ortak test ysfdurak.com deposunda olduğu için oraya bağlamak ayrı bir PR gerektiriyor.

## Mülakatta sorulabilecekler

- *"Uçtan uca testle bu ajan arasındaki fark ne?"* Uçtan uca test bilinen bir akışın çalıştığını kanıtlar. Ajan ise bilinmeyen kötü durumları arar: personalar, uç değerler, ağ kesintisi, yetki aşımı. İkisi birbirini tamamlar. Ajanın bulduğu her hata, düzeltildikten sonra sabit bir teste dönüşür.
- *"Yanlış alarmı nasıl önlediniz?"* Durumu ekrandan değil sunucudan okuyarak, her koşuda ayrı test verisi kullanarak ve her bulguyu ikinci kez üreterek.
- *"Neden canlıda çalıştırmıyorsunuz?"* Ajan veri yazar ve saldırı dener. Canlıda gerçek kullanıcıların verisini kirletir, güvenlik alarmlarını da tetikler. Bu yüzden canlının aynısı olan geçici bir kopyada çalışıyor.
