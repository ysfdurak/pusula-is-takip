# Pusula: kurumda kurulum (Docker)

Pusula kurumun kendi sunucusunda Docker ile çalışır; veri kurum ağında, `/data` biriminde kalır. Ekip ve iş takibi: çalışma alanları, panolar, kontrol listeleri, termin.

> **Kısaca:** [Sürümler](https://github.com/ysfdurak/pusula-is-takip/releases) sayfasından `pusula-is-takip-<sürüm>-kurulum-kiti.zip`
> indirin → `.env.ornek`'i `.env` olarak kopyalayıp doldurun → `docker compose up -d` → önüne HTTPS veren ters vekil koyun.

## 1. Gerekenler

| Gereken | Not |
|---|---|
| Linux sunucu (ya da Windows Server + Docker) | 1 çekirdek, 1 GB bellek (1000 kişi ve 3 aylık geçmişte 0,69 GB ölçüldü; küçük ekipte 512 MB yeter, o zaman `compose.yml`’de `mem_limit: 512m` ve `NODE_OPTIONS: --max-old-space-size=384`) |
| Docker Engine 24+ ve Compose | `docker compose version` |
| HTTPS veren ters vekil | Caddy, nginx ya da IIS (ARR). Uygulama yalnız `127.0.0.1:8080` dinler. |
| İnternet | **Gerekmez.** İnternetsiz sunucuda imaj arşivi kullanılır (aşağıda). |

## 2. Paketi indirip doğrulayın

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
unzip pusula-is-takip-<sürüm>-kurulum-kiti.zip && cd pusula-is-takip-<sürüm>-kurulum-kiti
```

**İnternetsiz sunucu:** imajı arşivden yükleyin; compose aynı adı bulur ve dışarıdan çekmez.

```bash
gunzip -c pusula-is-takip-<sürüm>-docker-imaji.tar.gz | docker load
```

## 3. Ayarlar ve çalıştırma

```bash
cp .env.ornek .env
nano .env        # aşağıdaki tablodaki zorunlu alanlar
docker compose up -d
docker compose ps            # "healthy" görünmeli
curl -s http://127.0.0.1:8080/healthz
```

| Ayar | Ne yazılır |
|---|---|
| `APP_URL` | HTTPS adres |
| `PUSULA_SAAT_DILIMI` | Kurumun saat dilimi, ör. `Europe/London` (boşsa Türkiye). Termin, gecikme, sabah özeti ve Excel buna göredir; yaz saati kendiliğinden işler. Dil ya da kişinin cihaz saati değiştirmez / Time zone of the organisation (default Turkey) |
| `PUSULA_ADMINS` | İlk yöneticilerin e-postaları (virgülle); ilk açılışta çalışma alanı onlar için açılır |
| `AUTH_MODE` | `entra` (Microsoft kurum hesabı); `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` |
| `DEMO_MODE` | `false` (girişsiz demo ve ziyaretçi alanları da kapanır) |

**İlk yönetici:** `PUSULA_ADMINS`'teki kişi kurum hesabıyla girer; diğerlerini uygulamadan davet eder.

## 4. HTTPS (ters vekil)

```caddy
# Caddyfile örneği
pusula.kurum.local {
    reverse_proxy 127.0.0.1:8080
}
```

nginx'te `proxy_pass http://127.0.0.1:8080;` ile `proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto https;
proxy_set_header X-Forwarded-For $remote_addr;` satırları yeter; sonuncusu olmazsa bütün çalışanlar tek adres görünür. `APP_URL` bu adresle aynı olmalı (çerezler buna göre `Secure` olur).

## 5. BT için: veri nerede, dışarıya ne gider?

| Soru | Cevap |
|---|---|
| Veri nerede? | `/data` Docker biriminde (pusula.db ve açılış yedekleri). |
| Yedek | `docker compose exec pusula node server/backup.js` (çalışırken alınır, son 14 yedek kalır), sonra sunucu dışına: `docker compose cp pusula:/data/backups ./yedek`. Çalışan veritabanının dosyasını doğrudan kopyalamayın (`tar`, `cp`): kopya bozuk çıkabilir. |
| Geri yükleme | `docker compose stop pusula` → `docker compose run --rm pusula sh -c "rm -f /data/pusula.db-wal /data/pusula.db-shm && mv /data/pusula.db /data/pusula.db.eski && cp /data/backups/<dosya> /data/pusula.db"` → `docker compose start pusula`. |
| Dışarıya ne gider? | Yalnız giriş için Microsoft kimlik servisi (Entra ID). Başka hiçbir yere. |
| Kap güvenliği | Kök dosya sistemi salt okunur, Linux yetkileri kapalı, yetki yükseltme yok, bellek ve süreç sınırlı (`compose.yml`). |
| Güncelleme | `.env`'de `SURUM`'u yeni sürüme yazın → `docker compose pull && docker compose up -d` (internetsiz: yeni imaj arşivini `docker load`). Veri birimi korunur. |
| Claude bağlantısı (MCP) | Varsayılan **kapalı** (`MCP_ENABLED=false`). Açılırsa erişim anahtarla; ayrıntı depodaki `docs/MCP.md`. |
| Portföy demosundan farkı | Aynı paket, ayarla ayrılır. Kurumda varsayılanlar: demo ve girişsiz demo kapalı, örnek veri yok (alan `PUSULA_ADMINS` için boş açılır), kullanım ölçümü yok (yalnız demo ziyaretçisi ölçülür), ortak ölçüm paneline okuma kapalı (`ISTATISTIK_OKUMA_ANAHTARI` boş), MCP kapalı. Bu varsayılanlar testle korunur (`tests/server/demo.test.js`). |

Ayrıntılı sunucu notları ve kurum hesabıyla giriş (OIDC): depodaki [docs/SUNUCU_KURULUMU.md](https://github.com/ysfdurak/pusula-is-takip/blob/main/docs/SUNUCU_KURULUMU.md).

## 6. Kullanıyorsanız haber verin (isteğe bağlı)

Uygulama kendiliğinden bildirim göndermez. Kurumunuzda kullanıyorsanız [bir e-posta](mailto:iletisim@ysfdurak.com?subject=Pusula%20kurumda%20kullan%C4%B1l%C4%B1yor)
bizi sevindirir ve güvenlik güncellemelerinden haberdar olmanızı sağlar.

## 7. Lisans

PolyForm Shield 1.0.0: kişisel, okul ve kurum içi kullanım ücretsizdir ve izin gerektirmez; satış ve rakip ürün yazılı
izne bağlıdır (`LICENSE.md`).

---

## English summary

Pusula runs on your own server with Docker; data stays in the `/data` volume on your network. Download the install kit
from [Releases](https://github.com/ysfdurak/pusula-is-takip/releases), copy `.env.ornek` to `.env` and fill in the required
settings, then `docker compose up -d` and put an HTTPS reverse proxy in front (the app listens on `127.0.0.1:8080`).
No internet needed: load the image archive with `docker load`. Each release is smoke-tested in CI in a container with
no network, a read-only root and no Linux capabilities. MCP (Claude connection) is off by default. Nothing is sent out
unless you configure it. Licence: PolyForm Shield 1.0.0 (free for personal, school and internal use).
