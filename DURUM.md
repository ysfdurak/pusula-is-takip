# Durum

Bu tablo projenin şu anki gerçek durumudur; ayrıntı `docs/` altındaki proje rehberindedir.
Her sürümde ya da doğrulamada güncellenir; `tools/durum-kontrol.mjs` CI'da tutarlılığını denetler (şablon: ysfdurak.com/sablonlar/durum).

| Alan | Değer |
|---|---|
| **Sürüm** | 0.7.1 |
| **Son doğrulama** | 2026-12-06 · Tutanaktan iş aç (`#tutanak=`): 118 test geçti (6 yeni), demo derlemesinde tarayıcı testi (390/1350 px) temiz |
| **Test** | `npm test` + statik denetim (JWKS imza doğrulama, yetki matrisi) |
| **Demo** | https://pusula.ysfdurak.com/ |
| **Yayın** | VPS, Docker Compose + Caddy (ters vekil); elle `docker compose up -d`; tanıtım GitHub Pages |
| **Bilinen sınır** | Gerçek ekiple pilot yok. |
| **Sonraki adım** | VPS’e son sürümü al. |

Commit bilgisi bilerek bu tabloda yok: belge kendi commit'ini yazamaz; doğrulanan commit, CI çalıştırmasının özetinde görünür.
