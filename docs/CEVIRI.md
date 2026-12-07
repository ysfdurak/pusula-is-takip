# İngilizce arayüz nasıl çalışıyor?

Pusula Türkçe yazılır ve Türkçe kalır. İngilizce, kaynağa dokunmadan **tek bir sözlükle** eklenir:
`src/shared/i18n/en.json` (Türkçe metin → İngilizce metin).

## Dil nasıl seçilir?

1. Adreste `?lang=en` ya da `?lang=tr` varsa o dil (portföy sitesinin “Dene” bağlantısı bunu kullanır).
2. Yoksa `pusula_dil` çerezi (dil seçilince bir yıllığına yazılır).
3. Hiçbiri yoksa Türkçe.

Kenar çubuğunda ve giriş ekranında **English / Türkçe** düğmesi var; basınca çerez değişir, sayfa yeniden yüklenir.

## Üç parça

| Parça | Dosya | Ne yapar |
| --- | --- | --- |
| Derleme eklentisi | `ceviri/vite-ceviri.js` | Derlemede `src/` altındaki kodu okur. Sözlükte karşılığı olan her Türkçe metni dile göre seçilen bir çağrıya çevirir: `"Yeni iş"` → `__t("Yeni iş")`, `` `${n} iş seçildi` `` → `__tt("{0} iş seçildi", n)`, `'tr-TR'` → `__L()` (tarih biçimi). Sözlükte olmayan metne dokunmaz. |
| Çalışma anı | `src/i18n.js` | Dili belirler, `__t`, `__tt`, `__L` ve `tMessage` (sunucudan gelen hazır iletiyi çevirir) fonksiyonlarını verir. |
| Sunucu | `server/i18n.js` | Aynı sözlükle giriş, hata ve izin sayfalarını, JSON hata iletilerini çevirir; ziyaretçi demosunu seçilen dilde açar (örnek işler İngilizce gelir). |

`src/shared/i18n/translate.js` iki tarafın ortak çeviricisidir: önce birebir arar, sonra `{0}` kalıplarıyla
(ör. `"İş atandı: {0}"` → `"Task assigned: {0}"`, sunucunun ürettiği bildirim başlıkları için).

## Yeni metin eklediğimde ne yapmalıyım?

1. Kodu her zamanki gibi Türkçe yaz.
2. `node ceviri/cikar.js --dosyali` sözlükte karşılığı olmayan metinleri dosyalarıyla listeler.
3. Her birinin İngilizcesini `src/shared/i18n/en.json`'a ekle (anahtar Türkçe metnin **tam** hâli; şablonlarda `{0}`, `{1}`).
4. CSS sınıfı gibi metin olmayan dizgiler listede çıkabilir; onları sözlüğe ekleme.

Sözlüğe eklenmeyen metin İngilizce arayüzde Türkçe görünür; bir şey bozulmaz.

## Dikkat edilecekler

- **Metne göre karar veren kod yazma.** Örn. `err.message.includes('Kayıt değişti')` İngilizcede çalışmaz, çünkü o dizgi de çevrilir. Durum kodu, kimlik ya da iki dili de tanıyan bir düzenli ifade kullan (`/Kayıt değişti|The record changed/`).
- Sözlükteki metin bir `aria-label` ise, onu arayan `querySelector` dizgisinin de çevirisi olmalı (ör. `[aria-label="Hızlı iş adı"]`).
- Kişi adları ve kullanıcının yazdığı içerik çevrilmez.
- MCP araçlarının yanıtları ve Claude içindeki pano (MCP App) 7 Aralık 2026'dan beri `dil` girdisiyle (ya da bağlantı adresindeki `?lang=en` ile) İngilizce de olabilir; ayrıntı [CHANGELOG.md](../CHANGELOG.md). E-postalar Türkçe.

## Test

`tests/unit/i18n.test.js`: sözlükte boş karşılık olmaması, kalıplı çeviri, sunucu sayfası çevirisi, dil seçimi ve İngilizce örnek veri (kimlik ve durum kodları değişmeden).

## Sayı ve çoğul (İngilizce)

Türkçede sayıdan sonra isim tekil kalır ("1 görev", "3 görev"); İngilizcede ise "1 task", "3 tasks" olur. Sözlükte karşılıklar çoğul yazılır ("{0} tasks"); sayı 1 olduğunda çoğul isim çalışma anında tekile çevrilir.

- `translate` dosyasındaki `PLURAL` tablosu çoğul → tekil eşleşmesidir (`tasks: 'task'`, `people: 'person'`). Yeni bir isim "1 …s" diye görünürse buraya eklenir.
- `fill(biçim, değerler)`: `{0} tasks` gibi kalıpları doldurur; değeri 1 olan yer tutucudan sonraki ilk üç kelimedeki çoğul ismi tekile çevirir. `__tt` ve sunucu iletileri bunu kullanır.
- `__tn(sayı, metin)`: derleme, sayının hemen ardından gelen metni bu çağrıya çevirir. Tanınan biçimler: `{n} görev`, `{n}{' görev'}`, `{n}<em>görev</em>`, `<strong>{n}</strong><small>açık görev</small>` ve `n + ' görev'`. Sayı ifadesi iki kez yazıldığı için yalnızca yan etkisiz ifadeler (değişken, `x.length`, `a || 0`, `Math.ceil(...)`) kabul edilir; başka bir ifadede metin `__t` ile çevrilir ve çoğul kalır.
