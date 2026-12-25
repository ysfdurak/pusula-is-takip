# Pusula · Kararlar

Tarihli karar kaydı: ne kararlaştırıldı, neden, hangi seçenekler neden seçilmedi, sonucu ne oldu. En yeni üstte.

## 2026-12-26 · Kör testlerden sonraki yön: mailden iş, sahiplik ve dönem özeti

**Durum:** Yön kaydı. Kod yazılmadı; kör testler bitmeden yeni özellik eklenmiyor. Aşağıda kullanıcının söyledikleri ile
Claude'un önerileri ayrı tutuldu; öneriler işe başlarken yeniden konuşulur.

**Kullanıcının söyledikleri (26 Aralık 2026):**
- Pusula kendi şirketinde açık olsa depo tarafında hem üst ekip hem alttaki ekip kullanırdı. Asıl değer **kurumsal
  hafıza**: geriye dönüp "ne yapmıştık, ne sorunlarımız vardı" sorusunun ölçülebilmesi. Bugün "sorun çoktu", "iş çoktu"
  demenin bir karşılığı yok.
- İlk kullanım yeri **ekiplere e-postayla giden ve atlanabilen işler**; ilk kullanıcı yönetici ve üstü.
- İş iki nedenle atlanıyor: **kimse sahiplenmiyor** ya da **sahiplenen unutuyor**.
- İşi veren de ekibin lideri.
- Farklılaştırıcı özellik seçme ölçütü: **işi yapan kişi programı kullanan kişi olsaydı kullanır mıydı.**

**Bundan çıkan konum:** Pusula genel iş takip aracı olarak Planner, Trello ve Jira ile aynı rafa giriyor. Vardiyalı saha
ve yönetimi birlikte tutan, biten işi unutmayan araç olarak rakibi e-posta ve WhatsApp oluyor.

**Öneriler (Claude; karar değil):**
1. **Mailden iş.** Her ekibin bir Pusula adresi; lider ekibe yazarken Bilgi (CC) satırına ekler ya da maili iletir. Konu
   iş adı, gövde açıklama, gönderen işi açan. Aynı yazışmanın yanıtları o işin yorumu olur.
2. **Havuzda kalan iş uyarısı.** Mailden gelen iş havuza (sorumlusuz) düşer. Süre içinde kimse üstlenmezse lidere haber
   gider ve haberin içinden tek dokunuşla atanır.
3. **Üstlenirken termin.** Üstlenen kişiye tek dokunuşla "ne zamana?" sorulur (bugün, yarın, bu hafta). Maillerde tarih
   çoğu zaman yok; termin olmayınca unutulan iş hiç "gecikmiş" görünmez.
4. **Hatırlatma ve hareketsiz iş.** Termin geçince ya da iş günlerce hareketsiz kalınca önce sorumlusuna, sonra lidere.
5. **Dönem özeti.** Ay, çeyrek, yıl sonunda kendiliğinden: kapanan iş, sorun sayısı, en çok tekrar eden sorunlar, havuzda
   bir günden uzun kalan ve terminini kaçıran iş sayısı, önceki dönemle karşılaştırma. Bunun için iş ile sorunun kayıt
   açılırken ayrılması ve aynı sorunun tekrarının tanınması gerekir.

**Uyarı kuralı (öneri):** uyarı her zaman **ekibin liderine**, işi verene yalnız durum bilgisi (üstlenildi mi, ne
zamana). İkisi aynı kişiyse birleşir. Liderin üstü tek tek işleri değil dönem özetindeki sayıları görür.

**Baştan bilinen riskler:**
- *Girilmeyen iş yok sayılır:* sözle çözülen iş kayda girmezse özet yükü olduğundan hafif gösterir.
- *Adet emek değildir:* sayının yanında en azından açık kalma süresi olmalı.
- *Uyarı yorgunluğu:* iş başına bildirim yerine sabah tek özet; liderin üstüne yükseltme bir kez.
- *Sahte gönderen ve çift kayıt:* yalnız kayıtlı ve doğrulanmış gönderen; aynı mail için mailin kendi kimliğine bakılır.
- *Gürültü:* her mailde CC alışkanlığı panoyu doldurur; "bilgi için" ile "iş" ayrımı gerekir.
- *Kurum:* gelen mail kurumda bir posta kutusunun okunmasını ister (BT işi). MCP'deki ilke geçerli: tek paket, ayarla
  açılır, kurumda varsayılan kapalı.

**Sonraya bırakılanlar:** WhatsApp'tan iş açma (mevcut ekip grubuna resmî yoldan bot eklenemiyor; gerçekçi yol telefonun
Paylaş menüsü, sahaya inildiğinde), Outlook içi düğme (kurumda eklenti dağıtımı ayrı onay ister).

**Açık sorular:** havuzda kalma süresinin eşiği; demo tarafında gelen mailin hangi altyapıyla alınacağı (doğrulanmadı);
iş ile sorun ayrımının kayıt ekranındaki yeri.

## 2026-12-24 · İşin içeriğini kim değiştirir

**Karar (kullanıcı, portföy denetimi formu):** işin adını, terminini, önceliğini, açıklamasını ve kontrol adımlarını
yalnız **sorumlusu ve işi yöneten** değiştirir; ekip arkadaşı görür ve yorum yazar. Havuzdaki (sorumlusuz) işi açan kişi
de düzenler. Zorunlu doğrulamayı ve kabul ölçütünü, bir kez zorunlu yapıldıysa, yalnız işi yöneten değiştirir.

**Neden:** ekip arkadaşı geciken işin terminini 30 gün ileri alabiliyordu, iş sorumlusu bilmeden "zamanında"
görünüyordu (PUS-02). İşi yapan da "doğrulama zorunlu" kutusunu kaldırıp ikinci gözü atlıyordu (PUS-01): kuralı kapatan
alan da kuralın kendisi kadar yetkiye bağlı olmalı. Kural `canEditTask` ile tek yerde; web, API ve MCP aynı koddan geçer.
Yeni eklenen iş alanı kendiliğinden korunur, serbest kalacaksa `OWN_RULE_FIELDS`'e yazılır.

**Seçilmeyen:** termini herkes değiştirsin, sorumluya bildirim gitsin (değişiklik fark edilene kadar pano yanlış görünür).

## 2026-12-19 · Takipçi, silme izi, kendi doğrulama ve eş lider (Tur 2 soruları)

**Karar (kullanıcı, 19 Aralık 2026):**
- **Takipçi (B):** başka ekipten takipçiyi yalnız işi yöneten (ekip lideri, koordinatör, alan yöneticisi; kişisel işte
  açan) ekler. Yönetmeyen kişi işin ekiplerinden, kendisinin de bulunduğu ekipten birini ya da kendini ekler. Yeni işte
  kişinin kendini koordinatör yazması onu bu kural için yönetici yapmaz.
- **Silme (A):** yalnız alan yöneticisi siler; her silinen iş, proje, karar, engel ve şablon başlığıyla yetki geçmişine
  yazılır (arşive taşınan iş silme sayılmaz). Tarayıcı demosunda yetki geçmişi olmadığı için iz de yok.
- **Kendi doğrulama (C):** sorumlu aynı zamanda işi yönetiyorsa kendi işini doğrulayabilir; kayıtta `selfVerified`
  işaretlenir, iş ayrıntısında "sorumlu kendi doğruladı (ikinci göz yok)" yazar, MCP `is_detayi` `kendiDogruladi` döner.
  Doğrulayan (`verifiedBy`) sunucuda yazılır, istemcinin gönderdiği değer yok sayılır.
- **Eş lider (B):** ekip liderini yalnız alan yöneticisi atar ya da çıkarır; lider üye ekler ve çıkarır (lider olan
  kişiyi üyelikten çıkarmak da liderliği değiştirdiği için kapalı).
- **Kalan:** üye kendi açtığı ekip işini başka ekibe taşıyamaz; taşımayı lider yapar (Tur 2'deki kural kalsın dendi).

**Neden:** Görünürlük ve yetki veren her alan (takipçi, liderlik) yetki kuralında yazılı olmalı; izsiz silme denetimde
sorun çıkarır; küçük ekipte liderin kendi işini doğrulaması gerçek, ama dört göz eksikliği görünür olmalı.

**Seçilmeyenler:** takipçi serbest (A) ya da yalnız işin ekiplerinden (C); kimse silemesin (B); sorumlu hiç doğrulayamasın
(B); lider eş lider ekleyip yöneticiye bildirim (C).

## 2026-12-18 · Yetki tablosu ve yetki geçmişi

**Karar:** Ekip panosu ortak kalır: ekip üyesi ekibinin bütün işlerini görür, görüntüleyici üyesi olduğu ekipleri okur.
Ekibi seçilmemiş iş kişiye özeldir (açan, koordinatör, sorumlular, izleyiciler, alan yöneticisi). Ayarlar'a yalnız alan
yöneticisinin gördüğü yetki geçmişi eklendi.

**Neden:** Portföy genelindeki "kim neyi görür" kuralı (çalışan kendi + atanan, lider ekibi, yönetici hepsi). İş takibinde
ekip içi görünürlük işin kendisi (kim neyle meşgul, kimin işi tıkalı); çağrı sisteminden farklı olarak burada herkes aynı
ekipte. Ekipsiz işin herkese açık olması "kendime not" niyetiyle açılan işi alana yayıyordu.

**Seçilmeyenler:** "Üye yalnız kendi işini görür" (ekip panosu boşalır, devralma görünmez); ekip başına ayar (karmaşıklık,
şimdilik gerek yok).

## 2026-12-14 · Girişsiz demo ve demo/kurum ayrımı

**Karar:** Portföy sunucusunda giriş ekranındaki birinci düğme **Örnek veriyle dene** oldu (portföy sözlüğündeki kanon ad).
Hesap istemeden kişiye özel, örnek verili bir alan açar; alan 24 saat yaşar. Google ile giriş ikinci seçenek olarak kalır:
7 gün kalan alan açar ve Claude bağlantısını (MCP) açar. Demo ile kurum kurulumu ayrı paket değil; tek paket, ayarla ayrılır.

**Neden:** Pusula portföyde en çok emek verilen proje ama neredeyse hiç ziyaretçisi yoktu. Demodan önce gelen Google girişi
ilk dakikada ziyaretçinin çoğunu kaçırıyordu. Portföydeki diğer demoların hiçbiri hesap istemiyordu.

**Sınırlar ve önlemler:**
- Aynı anda en fazla 200 misafir alanı (`DEMO_GUEST_MAX`); kalan yer Google ile girenlere.
- Bir IP adresi günde en fazla 5 alan açar (`DEMO_GUEST_PER_IP`). IP kaydedilmez, bellekte özetle tutulur.
- Misafir Claude'a bağlanamaz (kimliği doğrulanmamış biri adına uzun ömürlü anahtar verilmez) ve e-posta almaz.
- Misafir adresi (`@misafir.example.test`) başka alana üye eklenemez.
- Alan açma ve silme yalnız o alanı yazar (`store.dropSpaces`). Önceden bütün alanlar baştan yazılıyordu; 200 kişilik
  veride açma 94 ms'den 1,6 ms'ye indi.

**Değerlendirilen ve seçilmeyenler:**
- *Herkesin girdiği tek ortak demo alanı:* Bir ziyaretçinin silip bozduğunu sonraki görür; seçilmedi.
- *Demoyu yalnız Google girişiyle tutmak:* Ziyaretçi kaybı sürerdi.
- *Demo ve kurum için ayrı paket:* İki paketi güncel tutmak bakım yükü; MCP'de seçilen "tek paket, ayarla aç" ilkesiyle
  çelişir.

**Kurumda varsayılanlar:** Demo, girişsiz demo, MCP ve ölçüm panelinin okuması kapalı. Testle korunuyor
(`tests/server/demo.test.js`).

**Sonuç:** pusula #68 ve ysfdurak.com #317 ile 15 Aralık 2026'da canlıya çıktı. Yük testi 1000 kişide hatasız geçti
(misafir senaryosu dahil). İş sırasında bulunan iki hata hata defterinde: demo alanının tam yazımı ve sayfa içi CSP'nin
form gönderimini engellemesi.

## 2026-12-15 · Çok gözlü tarama soruları

- **Misafir verisi (M14):** Girişsiz misafir kurgusal depo ekibini görür. Portföy verisi silinmedi; `DEMO_DATASET=portfoy` yalnız Google ile giren ziyaretçiye uygulanır. Neden: ürünü tanımayan biri kişisel proje geçmişiyle başlamamalı.
- **Arşiv (M7):** Proje sayıları arşivi de sayar; iş arşive gidince yüzde düşmez. Kişi yalnız görebildiği işleri sayar. Arşivin tamamı yalnız arşiv değişince okunur, erişim alanları aynı işler toplanarak bellekte tutulur. Excel'de ayrı sayfa: kişi, ekip, proje ve arama filtresi uygulanır; durum ve tarih filtreleri uygulanmaz.
- **Fikir ve bekleme (M18):** Projeye isteğe bağlı `stage` alanı. Geciken iş sayısı gizlenmez, yalnız proje müdahale sayısından çıkar. Seçilmeyen: aşamayı işlerden tahmin etmek (yanlış tahmin gerçek gecikmeyi gizler).
- **Projesiz (M61):** "Günlük operasyon" gerçek bir proje değildi; boş seçim adıyla söylenir.
- **İş adı (M68):** En fazla 200 karakter. Kural şemada değil kayıtta: eski uzun adlı iş düzenlenebilir, adı kısaltılmaz.
- **Yetki (M64):** Üye ekleme ve yetki seçimi yalnız alan yöneticisinde. Formdan ikinci bir alan yöneticisi atanamaz: bu rol `PUSULA_ADMINS` ile verilir ve listede olmayan yönetici her açılışta üyeye düşürülür. Tek ekibi yönetecek kişi için "Ekip yöneticisi" var.
- **JSON dışa aktarımı:** Üyeler, yorumlar ve geçmiş eklendi; 1000'erlik sayfalarla okunur, kişinin göremediği işlerin kayıtları verilmez.

## 2026-12-15 · Geri bildirim haberi

- **Haber ortak servisten:** Pusula kendi e-posta/ntfy ayarını tutmaz, ortak ölçüm servisine iç ağdan haber verir. Neden: kanal, günlük sınır ve metin biçimi bütün projelerde tek yerde. Seçilmeyen: Pusula'dan doğrudan ntfy (ikinci ayar, ikinci sınır) ve servisin Pusula'yı düzenli yoklaması (gecikme, son okunanı saklama).
- **Haberde metin yok:** ntfy dış servis; kişi görüşünü oraya göndermeye izin vermedi. Puan, ekran ve "cevap bekliyor" yeter.
- **Misafirden adres yalnız cevap isterse:** kutu işaretlenmeden e-posta alanı görünmez.
