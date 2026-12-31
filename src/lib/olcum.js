// Ortak ölçüm (olcum.ysfdurak.com; kaynak: ysfdurak.com → sunucu/olcum). 31 Aralık 2026'ya kadar Pusula web kullanımını
// kendi sunucusunda sayıyordu: demo isteği sunucuya ulaşınca kişi yazılıyor, sayfayı hiç kullanmayan robot da ziyaretçi görünüyordu.
//
// Yalnız herkese açık demoda çalışır: adresi sunucu <meta name="olcum"> ile yazar (server/config.js, olcumAdresi).
// Etiket yoksa (şirket kurulumu, yerel kopya, tarayıcı içi demolar) hiçbir istek gitmez.
// Gönderilen: ekran ve işlem adı, aktif süre, cihaz türü, dil. İş adı, yorum, kişi ve e-posta gönderilmez.
let acik = false;

/** Ölçümü başlatır (ilk çağrıda betiği yükler). Yalnız giriş ekranı ve ziyaretçinin demo alanı çağırır; yönetici alanı ölçülmez. */
export function olcumBaslat() {
  if (acik || typeof document === 'undefined') return;
  const etiket = document.querySelector('meta[name="olcum"]');
  if (!etiket?.content) return;
  acik = true;
  const betik = document.createElement('script');
  betik.src = etiket.content + '/olcum.js';
  betik.defer = true;
  betik.dataset.proje = etiket.dataset.proje;
  betik.dataset.dugme = 'yok';   // geri bildirim düğmesi Pusula'nın kendisi (şirket kurulumunda da çalışır)
  document.head.appendChild(betik);
}

/** olc('ekran', 'mine') · olc('olay', 'is:created'). Ölçüm başlamadıysa hiçbir şey yapmaz; betik gelmeden önceki çağrı kuyrukta bekler. */
export function olc(tur, ad) {
  if (!acik) return;
  if (window.olcum?.[tur]) window.olcum[tur](ad);
  else (window.olcumKuyruk ||= []).push([tur, ad]);
}
