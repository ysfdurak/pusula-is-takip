# Pusula · Kararlar

Tarihli karar kaydı: ne kararlaştırıldı, neden, hangi seçenekler neden seçilmedi, sonucu ne oldu. En yeni üstte.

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
