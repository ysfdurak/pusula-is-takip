// MCP App deneme host'u (yalnızca geliştirme): Claude'un bir MCP App'i nasıl açtığını taklit eder.
//   1) MCP sunucusuna bağlan (Pusula /mcp, erişim anahtarıyla)
//   2) `panom` aracının işaret ettiği ui:// kaynağını oku → HTML
//   3) HTML'i yalıtılmış iframe'de aç (sandbox="allow-scripts": sayfa host'un çerezlerine ve DOM'una erişemez)
//   4) AppBridge: iframe ile postMessage üzerinden konuşur; iframe'in araç çağrılarını sunucuya iletir
//   5) Aracı çağır ve sonucunu iframe'e gönder → pano çizilir
//   ?giris=global: kullanıcı panoyu sohbet açmadan host menüsünden açmış gibi (ext-apps 2.2 entrypoints): araç `{}` ile
//   çağrılır. Görünüm durumu (ui/set-view-state) bu sayfanın localStorage'ında saklanır ve yeniden açılışta geri verilir.
// ext-apps 2'nin AppBridge'i MCP SDK 2 istemcisiyle çalışır (@modelcontextprotocol/client).
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AppBridge, PostMessageTransport, getToolEntrypoints, getToolUiResourceUri } from '@modelcontextprotocol/ext-apps/app-bridge';

const $log = document.getElementById('log');
const log = (text) => $log.prepend(Object.assign(document.createElement('div'), { textContent: text }));

// ?lang=en: Claude İngilizce açılmış gibi (yerel ayar en-US ve araç çağrısında dil: 'en').
const LANG = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'tr';
const GLOBAL = new URLSearchParams(location.search).get('giris') === 'global';
const VIEW_STATE_KEY = 'pusula-deneme-host.viewState';
function savedViewState() {
  try {
    return JSON.parse(localStorage.getItem(VIEW_STATE_KEY) || 'null');
  } catch {
    return null;
  }
}

async function main() {
  const token = document.getElementById('token').value.trim();
  const client = new Client({ name: 'pusula-deneme-host', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', location.origin), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );

  const { tools } = await client.listTools();
  const tool = tools.find((t) => t.name === 'panom');
  if (GLOBAL && !getToolEntrypoints(tool).some((e) => e.type === 'global')) throw Error('panom aracı giriş noktası (global) bildirmiyor');
  const uri = getToolUiResourceUri(tool);
  const resource = await client.readResource({ uri });
  const html = resource.contents[0].text;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.setAttribute('title', 'Benim panom');
  iframe.style.height = '420px';
  document.getElementById('frame').append(iframe);

  const bridge = new AppBridge(
    client,
    { name: 'pusula-deneme-host', version: '1.0.0' },
    { serverTools: {}, updateModelContext: { text: {} }, message: { text: {} }, viewState: { maxBytes: 4096 } },
    { hostContext: { theme: 'light', locale: LANG === 'en' ? 'en-US' : 'tr-TR', timeZone: 'Europe/Istanbul', platform: 'web', viewState: savedViewState() } },
  );
  bridge.onsetviewstate = async ({ state }) => {
    localStorage.setItem(VIEW_STATE_KEY, JSON.stringify(state));
    log('Görünüm durumu saklandı → ' + JSON.stringify(state));
    return {};
  };
  bridge.onmessage = async ({ content }) => {
    log('Arayüz sohbete mesaj gönderdi → ' + content.map((c) => c.text).join(' '));
    return {};
  };
  bridge.onupdatemodelcontext = async ({ content }) => {
    log('Arayüz Claude\'a bilgi verdi → ' + (content || []).map((c) => c.text).join(' '));
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height) iframe.style.height = Math.min(height, 900) + 'px';
  };
  bridge.oninitialized = async () => {
    // Giriş noktasından açılan araç her zaman `{}` ile çağrılır (ext-apps 2.2)
    const args = GLOBAL ? {} : LANG === 'en' ? { dil: 'en' } : {};
    const result = await client.callTool({ name: 'panom', arguments: args });
    await bridge.sendToolInput({ arguments: args });
    await bridge.sendToolResult(result);
    log('panom aracı çağrıldı → ' + (result.content?.[0]?.text || '').split('\n')[0]);
  };

  await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
  iframe.srcdoc = html;
}

main().catch((err) => log('Hata: ' + (err?.message || err)));
