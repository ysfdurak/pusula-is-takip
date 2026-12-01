// Google ile giriş: yetkilendirme adresi ve kimlik belirteci kuralları (server/auth.js → createGoogleAuth)
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createGoogleAuth, createEntraAuth, createJwksVerifier } from '../../server/auth.js';
import { loadConfig } from '../../server/config.js';

const CLIENT = '123.apps.googleusercontent.com';
// Sağlayıcıyı taklit eden anahtar çifti: belirteçler gerçekten RS256 ile imzalanır, JWKS sahte fetch ile sunulur.
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const K1 = pair();
const K2 = pair();
const jwk = (k, kid) => ({ ...k.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const signed = (claims, { key = K1, kid = 'k1', alg = 'RS256' } = {}) => {
  const head = b64({ alg, kid, typ: 'JWT' }) + '.' + b64(claims);
  return head + '.' + sign('RSA-SHA256', Buffer.from(head), key.privateKey).toString('base64url');
};
const jwt = (claims) => signed(claims);
const jwksFetch = (list, counter = { n: 0 }) => async () => (counter.n++, { ok: true, json: async () => ({ keys: list() }) });
const googleAuth = (opts = {}) => createGoogleAuth({ clientId: CLIENT, clientSecret: 's', redirectUri: 'https://p.example/auth/callback', jwksFetchImpl: jwksFetch(() => [jwk(K1, 'k1')]), ...opts });
const good = (over = {}) => ({ iss: 'https://accounts.google.com', aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 600, nonce: 'n1', sub: '1089', email: 'Ece@Gmail.com', email_verified: true, name: 'Ece Kaya', ...over });

test('yetkilendirme adresi: PKCE, nonce, hesap seçimi; tek alan adı varsa hd', () => {
  const auth = createGoogleAuth({ clientId: CLIENT, clientSecret: 's', redirectUri: 'https://p.example/auth/callback', allowedDomains: ['sirket.com.tr'] });
  const url = new URL(auth.authorizeUrl({ state: 'st', nonce: 'n1', verifier: 'v'.repeat(43) }));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('nonce'), 'n1');
  assert.equal(url.searchParams.get('prompt'), 'select_account');
  assert.equal(url.searchParams.get('hd'), 'sirket.com.tr');
});

test('kimlik belirteci: geçerli hesap; doğrulanmamış e-posta, yanlış hedef, nonce ve alan adı reddedilir', async () => {
  const auth = googleAuth();
  assert.deepEqual(await auth.verify(jwt(good()), 'n1'), { email: 'ece@gmail.com', name: 'Ece Kaya', oid: 'google:1089' });
  await assert.rejects(auth.verify(jwt(good({ email_verified: false })), 'n1'), /doğrulanmamış/);
  await assert.rejects(auth.verify(jwt(good({ aud: 'baska' })), 'n1'), /bu uygulama için değil/);
  await assert.rejects(auth.verify(jwt(good({ iss: 'https://kotu.example' })), 'n1'), /tanınmadı/);
  await assert.rejects(auth.verify(jwt(good()), 'n2'), /eşleşmedi/);
  await assert.rejects(auth.verify(jwt(good({ exp: 1 })), 'n1'), /süresi dolmuş/);
  await assert.rejects(auth.verify(jwt(good({ nbf: Math.floor(Date.now() / 1000) + 3600 })), 'n1'), /henüz geçerli değil/);
  const company = googleAuth({ redirectUri: 'x', allowedDomains: ['sirket.com.tr'] });
  await assert.rejects(company.verify(jwt(good()), 'n1'), /izin verilen alan/);
  assert.equal((await company.verify(jwt(good({ email: 'ece@sirket.com.tr', hd: 'sirket.com.tr' })), 'n1')).email, 'ece@sirket.com.tr');
});

test('imza (GH-001): değiştirilmiş içerik, başka anahtar, alg=none/HS256 ve imzasız belirteç reddedilir', async () => {
  const auth = googleAuth();
  const ok = jwt(good());
  const [h, , sig] = ok.split('.');
  await assert.rejects(auth.verify(`${h}.${b64(good({ email: 'saldirgan@gmail.com' }))}.${sig}`, 'n1'), /imzası geçersiz/);
  await assert.rejects(auth.verify(signed(good(), { key: K2 }), 'n1'), /imzası geçersiz/);
  await assert.rejects(auth.verify(`${b64({ alg: 'none', kid: 'k1' })}.${b64(good())}.`, 'n1'), /algoritması kabul edilmiyor/);
  await assert.rejects(auth.verify(`${b64({ alg: 'HS256', kid: 'k1' })}.${b64(good())}.eA`, 'n1'), /algoritması kabul edilmiyor/);
  await assert.rejects(auth.verify(['{"alg":"RS256"}', JSON.stringify(good()), 'imza'].map((p, i) => (i < 2 ? Buffer.from(p).toString('base64url') : p)).join('.'), 'n1'), /anahtar kimliği yok/);
  await assert.rejects(auth.verify(signed(good(), { kid: 'bilinmeyen' }), 'n1'), /anahtarı tanınmadı/);
});

test('anahtar döndürme: bilinmeyen kid gelince JWKS bir kez yenilenir, yeni anahtarla imzalı belirteç kabul edilir', async () => {
  let list = [jwk(K1, 'k1')];
  const counter = { n: 0 };
  let t = 1_000_000;
  const verifySig = createJwksVerifier({ jwksUri: 'https://x/keys', fetchImpl: jwksFetch(() => list, counter), now: () => t });
  await verifySig(signed(good()));
  assert.equal(counter.n, 1);
  await verifySig(signed(good()));
  assert.equal(counter.n, 1, 'bilinen anahtar için yeniden indirme yapılmaz');
  list = [jwk(K2, 'k2')]; // sağlayıcı anahtarı döndürdü
  t += 120_000;
  await verifySig(signed(good(), { key: K2, kid: 'k2' }));
  assert.equal(counter.n, 2);
  await assert.rejects(verifySig(signed(good(), { kid: 'k1' })), /tanınmadı/, 'eski anahtar listeden çıktıysa reddedilir');
  assert.equal(counter.n, 2, 'aynı dakika içinde tekrar tekrar indirme yapılmaz');
});

test('Microsoft: imzalı belirteç kabul, başka kiracı ve imzasız belirteç reddedilir', async () => {
  const tenant = '11111111-2222-3333-4444-555555555555';
  let asked;
  const auth = createEntraAuth({ tenantId: tenant, clientId: 'app', clientSecret: 's', redirectUri: 'https://p.example/auth/callback',
    jwksFetchImpl: async (url) => ((asked = url), { ok: true, json: async () => ({ keys: [jwk(K1, 'k1')] }) }) });
  const claims = (over = {}) => ({ tid: tenant, iss: `https://login.microsoftonline.com/${tenant}/v2.0`, aud: 'app', exp: Math.floor(Date.now() / 1000) + 600, nonce: 'n1', oid: 'o1', preferred_username: 'Ali@Sirket.com', name: 'Ali', ...over });
  assert.deepEqual(await auth.verify(signed(claims()), 'n1'), { email: 'ali@sirket.com', name: 'Ali', oid: 'o1' });
  assert.equal(asked, `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`);
  await assert.rejects(auth.verify(signed(claims({ tid: 'baska' })), 'n1'), /şirket dizinine ait değil/);
  await assert.rejects(auth.verify(signed(claims(), { key: K2 }), 'n1'), /imzası geçersiz/);
});

test('kod takası: Google token uç noktası, PKCE doğrulayıcısı gönderilir', async () => {
  let sent;
  const auth = createGoogleAuth({ clientId: CLIENT, clientSecret: 's', redirectUri: 'https://p.example/auth/callback',
    fetchImpl: async (url, init) => ((sent = { url, body: new URLSearchParams(init.body) }), { ok: true, json: async () => ({ id_token: 'tok' }) }) });
  assert.equal(await auth.redeem('kod', 'dogrulayici'), 'tok');
  assert.equal(sent.url, 'https://oauth2.googleapis.com/token');
  assert.equal(sent.body.get('code_verifier'), 'dogrulayici');
});

test('ayarlar: AUTH_MODE=google için istemci bilgileri zorunlu', () => {
  const base = { APP_URL: 'https://pusula.example/', AUTH_MODE: 'google', PUSULA_ADMINS: 'a@x.test' };
  assert.match(loadConfig(base).errors.join(), /GOOGLE_CLIENT_ID eksik/);
  const ok = loadConfig({ ...base, GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: 's', GOOGLE_ALLOWED_DOMAINS: 'Sirket.com.tr' });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.google.redirectUri, 'https://pusula.example/auth/callback');
  assert.deepEqual(ok.google.allowedDomains, ['sirket.com.tr']);
});
