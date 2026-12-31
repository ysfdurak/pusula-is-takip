// Pilot sunucusu ayarları (ortam değişkenleri). Örnek: .env.example
import { saatDilimiKur } from '../src/shared/saat-dilimi.js';
import { join, resolve } from 'node:path';

const list = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export function loadConfig(env = process.env) {
  const errors = [];
  const port = Number(env.PORT || 8080);
  const appUrl = env.APP_URL || `http://localhost:${port}/`;
  let parsed;
  try {
    parsed = new URL(appUrl);
  } catch {
    errors.push('APP_URL geçerli bir adres değil.');
  }
  if (parsed && parsed.pathname !== '/') errors.push('APP_URL alan adının kökü olmalı (örn. https://pusula.sirket.com.tr/); alt klasör desteklenmez.');

  if (!saatDilimiKur(env.PUSULA_SAAT_DILIMI)) errors.push(`PUSULA_SAAT_DILIMI tanınmadı: ${env.PUSULA_SAAT_DILIMI}. Kıta/Şehir biçiminde yaz, ör. Europe/London.`);

  const production = env.NODE_ENV === 'production';
  const authMode = env.AUTH_MODE || 'entra';
  if (!['entra', 'google', 'dev'].includes(authMode)) errors.push('AUTH_MODE "entra", "google" ya da "dev" olmalı.');
  const local = parsed && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (authMode === 'dev' && production) errors.push('AUTH_MODE=dev üretimde (NODE_ENV=production) kullanılamaz.');
  if (authMode === 'dev' && parsed && !local) errors.push('AUTH_MODE=dev yalnızca APP_URL localhost iken kullanılabilir.');
  if (parsed && !local && parsed.protocol !== 'https:') errors.push('APP_URL https:// ile başlamalı (yalnızca localhost için http kabul edilir).');

  const entra = {
    tenantId: env.ENTRA_TENANT_ID,
    clientId: env.ENTRA_CLIENT_ID,
    clientSecret: env.ENTRA_CLIENT_SECRET,
    redirectUri: new URL('auth/callback', appUrl).toString(),
  };
  if (authMode === 'entra') for (const k of ['ENTRA_TENANT_ID', 'ENTRA_CLIENT_ID', 'ENTRA_CLIENT_SECRET']) if (!env[k]) errors.push(`${k} eksik.`);

  // Google ile giriş (AUTH_MODE=google): Google Cloud Console → OAuth istemci kimliği (Web uygulaması)
  const google = {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: new URL('auth/callback', appUrl).toString(),
    allowedDomains: list(env.GOOGLE_ALLOWED_DOMAINS),
  };
  if (authMode === 'google') for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) if (!env[k]) errors.push(`${k} eksik.`);

  const mailMode = env.MAIL_MODE || 'off';
  if (!['off', 'outlook'].includes(mailMode)) errors.push('MAIL_MODE "off" ya da "outlook" olmalı.');
  const graph = {
    tenantId: env.GRAPH_TENANT_ID || env.ENTRA_TENANT_ID,
    clientId: env.GRAPH_CLIENT_ID || env.ENTRA_CLIENT_ID,
    clientSecret: env.GRAPH_CLIENT_SECRET || env.ENTRA_CLIENT_SECRET,
    sender: env.MAIL_SENDER,
  };
  if (mailMode === 'outlook' && !graph.sender) errors.push('MAIL_SENDER eksik.');

  // MCP kapısı (/mcp): varsayılan KAPALI. Şirket verisinin yapay zekâ araçlarına bağlanmaması gereken
  // kurulumlarda kapalı bırakılır. Claude gibi istemciler OAuth ile bağlanır (server/oauth.js; kullanıcı normal
  // girişiyle izin verir). İsteğe bağlı olarak geliştirme ve MCP Inspector için kişisel erişim anahtarları:
  // MCP_TOKENS="eposta:anahtar,eposta2:anahtar2" (anahtar en az 32 karakter; üretmek için: openssl rand -hex 32)
  const mcpEnabled = env.MCP_ENABLED === 'true';
  const mcpTokens = new Map();
  for (const pair of String(env.MCP_TOKENS || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const at = pair.lastIndexOf(':');
    const email = pair.slice(0, at).trim().toLowerCase();
    const token = pair.slice(at + 1).trim();
    if (at < 1 || !email.includes('@')) errors.push('MCP_TOKENS biçimi "eposta:anahtar" olmalı.');
    else if (token.length < 32) errors.push(`MCP_TOKENS: ${email} için anahtar en az 32 karakter olmalı.`);
    else if ([...mcpTokens.values()].includes(email) || mcpTokens.has(token)) errors.push('MCP_TOKENS: her kişi ve anahtar bir kez yazılmalı.');
    else mcpTokens.set(token, email);
  }

  // Ziyaretçi demo alanları: Pusula'ya üye olmayan biri girince kendine ait, örnek verili, süreli bir alan açılır.
  // Şirket kurulumunda KAPALI kalmalı (varsayılan). Portföy sunucusu için: DEMO_MODE=true
  const demoMode = env.DEMO_MODE === 'true';
  if (demoMode && authMode === 'entra') errors.push('DEMO_MODE şirket girişiyle (AUTH_MODE=entra) birlikte kullanılamaz.');

  if (env.GERI_BILDIRIM_HABER_URL?.trim() && !/^https?:\/\/[^\s]+$/.test(env.GERI_BILDIRIM_HABER_URL.trim())) errors.push('GERI_BILDIRIM_HABER_URL http:// ya da https:// ile başlamalı.');

  const admins = list(env.PUSULA_ADMINS);
  const dataDir = resolve(env.DATA_DIR || './data');
  return {
    errors,
    production,
    host: env.HOST || '0.0.0.0',
    port,
    appUrl: parsed ? parsed.toString() : appUrl,
    authMode,
    entra,
    google,
    mailMode,
    graph,
    mailAllowedDomains: list(env.MAIL_ALLOWED_DOMAINS),
    admins,
    mcpEnabled,
    mcpTokens,
    demoMode,
    // Demo verisi: ornek (kurgusal depo ekibi, varsayılan) · portfoy (gerçek proje geçmişi)
    demoDataset: env.DEMO_DATASET === 'portfoy' ? 'portfoy' : 'ornek',
    demoTtlDays: Math.min(Math.max(Number(env.DEMO_TTL_DAYS) || 7, 1), 30),
    // Claude'dan kullanım kaydı yalnızca demo ziyaretçileri için; kayıtlar bu kadar gün tutulur
    analyticsRetentionDays: Math.min(Math.max(Number(env.ANALYTICS_RETENTION_DAYS) || 180, 7), 730),
    // Web kullanımını ölçen ortak servis: yalnız resmî demo adresinde açıktır, kendi sunucusuna kurulan kopya ölçülmez.
    // OLCUM_ADRESI yalnız test içindir. Boşsa sayfaya etiket yazılmaz ve güvenlik politikası dışarıya hiç izin vermez.
    olcumAdresi: !demoMode || !parsed ? '' : parsed.origin === 'https://pusula.ysfdurak.com' ? 'https://olcum.ysfdurak.com' : local ? String(env.OLCUM_ADRESI || '').trim() : '',
    olcumProje: 'pusula',
    // Ortak ölçüm panelinin (olcum.ysfdurak.com) iç ağdan özet okuma anahtarı; boşsa /ic/istatistik.json kapalı
    statsReadKey: String(env.ISTATISTIK_OKUMA_ANAHTARI || '').trim(),
    // Yeni geri bildirim haberi: ortak ölçüm servisinin iç ağ adresi (statsReadKey ile). Boşsa (şirket kurulumu) haber gitmez.
    feedbackNotifyUrl: String(env.GERI_BILDIRIM_HABER_URL || '').trim(),
    demoMax: Math.min(Math.max(Number(env.DEMO_MAX_SANDBOXES) || 300, 1), 5000),
    // Girişsiz (misafir) demo: giriş ekranındaki "Örnek veriyle dene" düğmesi hesap istemeden kısa ömürlü bir alan açar.
    // Yalnız DEMO_MODE açıkken çalışır; DEMO_GUEST=false kapatır. Misafir alanı DEMO_GUEST_HOURS saat yaşar, en fazla
    // DEMO_GUEST_MAX tane olur (kalanı Google ile girenlere kalır) ve bir IP adresi günde en fazla DEMO_GUEST_PER_IP açar.
    // Misafir Claude'a (MCP) bağlanamaz ve e-posta almaz; bunlar için Google ile girmesi gerekir.
    demoGuest: demoMode && env.DEMO_GUEST !== 'false',
    demoGuestHours: Math.min(Math.max(Number(env.DEMO_GUEST_HOURS) || 24, 1), 72),
    demoGuestMax: Math.min(Math.max(Number(env.DEMO_GUEST_MAX) || 200, 1), 5000),
    demoGuestPerIp: Math.min(Math.max(Number(env.DEMO_GUEST_PER_IP) || 5, 1), 100),
    workspaceName: env.PUSULA_WORKSPACE_NAME || 'Pusula',
    dataDir,
    dbFile: join(dataDir, 'pusula.db'),
    backupDir: resolve(env.BACKUP_DIR || join(dataDir, 'backups')),
    backupKeep: Number(env.BACKUP_KEEP || 14),
    sessionHours: Number(env.SESSION_HOURS || 10),
    sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES || 120),
    // Sabah özeti saati (kurulumun saati, 5–11); DIGEST_HOUR=off kapatır
    digestHour: env.DIGEST_HOUR === 'off' ? null : Math.min(Math.max(Number(env.DIGEST_HOUR) || 8, 5), 11),
    maxFileMb: Math.min(Math.max(Number(env.MAX_FILE_MB || 5), 1), 5),
    boardHtmlFile: resolve(env.PUSULA_BOARD_HTML || new URL('../dist-mcp-app/panom.html', import.meta.url).pathname),
    htmlFile: resolve(env.PUSULA_HTML || new URL('../dist-pilot/index.html', import.meta.url).pathname),
  };
}
