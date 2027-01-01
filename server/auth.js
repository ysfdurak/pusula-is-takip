// Microsoft Entra ID ile giriş: OpenID Connect yetkilendirme kodu akışı + PKCE (gizli istemci).
import { createHash, randomBytes, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { epostaMi } from '../src/shared/eposta.js';

const b64url = (buf) => Buffer.from(buf).toString('base64url');
export const randomToken = () => b64url(randomBytes(32));
export const pkceChallenge = (verifier) => b64url(createHash('sha256').update(verifier).digest());

const MICROSOFT_JWKS = (tenantId) => `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/discovery/v2.0/keys`;
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

/**
 * Kimlik belirtecinin imzasını sağlayıcının yayımladığı anahtarlarla (JWKS) doğrular.
 * Belirteç TLS ile doğrudan token uç noktasından alındığı için OIDC Core 3.1.3.7/6 imzayı zorunlu tutmaz;
 * bu katman, TLS ara katmanı (kurumsal vekil, yanlış yapılandırma) ya da ileride belirtecin başka yoldan
 * gelmesi durumuna karşı ikinci savunma hattıdır.
 * - Yalnızca RS256 kabul edilir ("none", HS256 gibi algoritma karıştırma saldırıları reddedilir).
 * - Anahtarlar önbellekte tutulur; bilinmeyen kid gelirse (anahtar döndürme) liste bir kez yenilenir,
 *   aynı bilinmeyen kid için en fazla dakikada bir yenileme yapılır.
 */
export function createJwksVerifier({ jwksUri, fetchImpl = globalThis.fetch, ttlMs = 6 * 60 * 60 * 1000, now = () => Date.now() }) {
  let keys = new Map();
  let fetchedAt = 0;
  let lastMissRefresh = 0;

  async function refresh() {
    const res = await fetchImpl(jwksUri, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(data.keys)) throw new Error('Giriş sağlayıcısının imza anahtarları alınamadı.');
    const next = new Map();
    for (const jwk of data.keys) {
      if (jwk && jwk.kty === 'RSA' && jwk.kid && (!jwk.use || jwk.use === 'sig')) {
        try { next.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* bozuk anahtar atlanır */ }
      }
    }
    keys = next;
    fetchedAt = now();
  }

  async function keyFor(kid) {
    if (!fetchedAt || now() - fetchedAt > ttlMs) await refresh();
    if (!keys.has(kid) && now() - lastMissRefresh > 60_000) {
      lastMissRefresh = now();
      await refresh();
    }
    const key = keys.get(kid);
    if (!key) throw new Error('Kimlik belirtecinin imza anahtarı tanınmadı.');
    return key;
  }

  return async function verifySignature(idToken) {
    const parts = String(idToken).split('.');
    if (parts.length !== 3) throw new Error('Geçersiz kimlik belirteci.');
    let header;
    try { header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { throw new Error('Geçersiz kimlik belirteci.'); }
    if (header.alg !== 'RS256') throw new Error('Kimlik belirtecinin imza algoritması kabul edilmiyor.');
    if (!header.kid) throw new Error('Kimlik belirtecinde anahtar kimliği yok.');
    const key = await keyFor(header.kid);
    const ok = cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new Error('Kimlik belirtecinin imzası geçersiz.');
  };
}

function readClaims(idToken) {
  const parts = String(idToken).split('.');
  if (parts.length !== 3) throw new Error('Geçersiz kimlik belirteci.');
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new Error('Geçersiz kimlik belirteci.');
  }
}

/** Süre alanları: exp zorunlu; nbf ve iat varsa gelecekte olamaz (60 sn saat kayması payı). */
function checkTimes(claims) {
  const now = Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp < now - 60) throw new Error('Oturum belirtecinin süresi dolmuş.');
  if (claims.nbf && claims.nbf > now + 60) throw new Error('Oturum belirteci henüz geçerli değil.');
  if (claims.iat && claims.iat > now + 60) throw new Error('Oturum belirtecinin zamanı tutarsız.');
}

export function createEntraAuth({ tenantId, clientId, clientSecret, redirectUri, fetchImpl = globalThis.fetch, jwksFetchImpl = fetchImpl }) {
  for (const [k, v] of Object.entries({ tenantId, clientId, clientSecret, redirectUri })) {
    if (!v) throw new Error(`Microsoft girişi için ${k} eksik.`);
  }
  const authority = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0`;
  const verifySignature = createJwksVerifier({ jwksUri: MICROSOFT_JWKS(tenantId), fetchImpl: jwksFetchImpl });

  function authorizeUrl({ state, nonce, verifier }) {
    const url = new URL(`${authority}/authorize`);
    url.search = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      response_mode: 'query',
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  }

  async function redeem(code, verifier) {
    const res = await fetchImpl(`${authority}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        scope: 'openid profile email',
      }).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id_token) throw new Error(`Microsoft girişi tamamlanamadı: ${data.error_description || data.error || res.status}`);
    return data.id_token;
  }

  /**
   * Kimlik belirtecini doğrular: önce imza (JWKS, RS256), sonra kiracı, veren, hedef kitle, süre ve nonce.
   */
  async function verify(idToken, nonce) {
    await verifySignature(idToken);
    const claims = readClaims(idToken);
    if (claims.tid !== tenantId) throw new Error('Bu Microsoft hesabı şirket dizinine ait değil.');
    if (claims.iss !== `https://login.microsoftonline.com/${tenantId}/v2.0`) throw new Error('Belirteci veren tanınmadı.');
    if (claims.aud !== clientId) throw new Error('Belirteç bu uygulama için değil.');
    checkTimes(claims);
    if (!nonce || claims.nonce !== nonce) throw new Error('Giriş isteği eşleşmedi; yeniden dene.');
    const email = String(claims.email || claims.preferred_username || '').toLowerCase();
    if (!epostaMi(email)) throw new Error('Hesapta e-posta adresi bulunamadı.');
    if (!claims.oid) throw new Error('Hesap kimliği (oid) bulunamadı.');
    return { email, name: claims.name || email.split('@')[0], oid: claims.oid };
  }

  return { authorizeUrl, redeem, verify };
}

/**
 * Google ile giriş: OpenID Connect yetkilendirme kodu akışı + PKCE (gizli istemci).
 * Microsoft girişiyle aynı arayüzü sunar (authorizeUrl, redeem, verify); sunucunun geri kalanı hangisinin kullanıldığını bilmez.
 * @param {object} o
 * @param {string[]} [o.allowedDomains]  boş değilse yalnızca bu alan adlarındaki hesaplar (Google Workspace "hd" alanı ya da e-posta alan adı)
 */
export function createGoogleAuth({ clientId, clientSecret, redirectUri, allowedDomains = [], fetchImpl = globalThis.fetch, jwksFetchImpl = fetchImpl }) {
  for (const [k, v] of Object.entries({ clientId, clientSecret, redirectUri })) {
    if (!v) throw new Error(`Google girişi için ${k} eksik.`);
  }
  const verifySignature = createJwksVerifier({ jwksUri: GOOGLE_JWKS, fetchImpl: jwksFetchImpl });

  function authorizeUrl({ state, nonce, verifier }) {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
      ...(allowedDomains.length === 1 ? { hd: allowedDomains[0] } : {}),
    }).toString();
    return url.toString();
  }

  async function redeem(code, verifier) {
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }).toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id_token) throw new Error(`Google girişi tamamlanamadı: ${data.error_description || data.error || res.status}`);
    return data.id_token;
  }

  /** Microsoft'takiyle aynı sıra: imza (JWKS, RS256), sonra veren, hedef kitle, süre, nonce ve e-posta kuralları. */
  async function verify(idToken, nonce) {
    await verifySignature(idToken);
    const claims = readClaims(idToken);
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) throw new Error('Belirteci veren tanınmadı.');
    if (claims.aud !== clientId) throw new Error('Belirteç bu uygulama için değil.');
    checkTimes(claims);
    if (!nonce || claims.nonce !== nonce) throw new Error('Giriş isteği eşleşmedi; yeniden dene.');
    const email = String(claims.email || '').toLowerCase();
    if (!epostaMi(email)) throw new Error('Hesapta e-posta adresi bulunamadı.');
    // Doğrulanmamış e-posta adresi başkasının adresi olabilir: kabul edilmez.
    if (claims.email_verified !== true && claims.email_verified !== 'true') throw new Error('Google hesabının e-posta adresi doğrulanmamış.');
    if (allowedDomains.length && !allowedDomains.includes(String(claims.hd || email.split('@')[1]).toLowerCase())) {
      throw new Error('Bu Google hesabı izin verilen alan adlarından değil.');
    }
    if (!claims.sub) throw new Error('Hesap kimliği bulunamadı.');
    // Değişmeyen hesap kimliği; Microsoft'un oid'iyle karışmasın diye önekli.
    return { email, name: claims.name || email.split('@')[0], oid: 'google:' + claims.sub };
  }

  return { authorizeUrl, redeem, verify };
}
