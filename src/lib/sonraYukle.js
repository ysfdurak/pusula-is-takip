// Açılışta gerekmeyen ekran ve pencereler ayrı parça olarak sonradan yüklenir (web demosu; tek dosya derlemelerinde
// parça yoktur, içe aktarım aynı dosyadan gelir). İlk ekran gelir gelmez App hepsini önden ister (onYukleHepsi), böylece
// kullanıcı bir ekrana geçtiğinde bileşen çoğunlukla hazırdır ve askıya alınmadan (Suspense) doğrudan çizilir.
// Hazır değilse kısa bir an boş kalır, parça inince çizilir. Neden: telefonda ilk ekran 0,5 MB betiğin tamamını
// bekliyordu (Aralık 2026, tests/ekran kayma).
import { Suspense, createElement, lazy, useState } from 'react';

const hepsi = [];

/** yukle: () => import('./X.jsx'), ad: dışa aktarılan bileşenin adı */
export function sonraYukle(yukle, ad) {
  let hazir = null;
  let soz = null;
  const getir = () =>
    (soz ||= yukle().then(
      (m) => (hazir = m[ad]),
      (hata) => {
        soz = null; // ağ hatasında bir sonraki denemede yeniden istensin
        throw hata;
      },
    ));
  const Tembel = lazy(() => getir().then((bilesen) => ({ default: bilesen })));
  function SonraYuklenen(props) {
    // Örnek ilk çizildiği anda hazır olanı tutar: sonradan türü değişip yeniden kurulmasın (durum kaybolmasın)
    const [ilk] = useState(() => hazir);
    return ilk ? createElement(ilk, props) : createElement(Suspense, { fallback: null }, createElement(Tembel, props));
  }
  SonraYuklenen.displayName = ad;
  SonraYuklenen.onYukle = getir;
  hepsi.push(getir);
  return SonraYuklenen;
}

/** Bütün sonradan yüklenen parçaları ister; hata sessizce yutulur (bileşen çizilirken yeniden denenir) */
export const onYukleHepsi = () => Promise.all(hepsi.map((getir) => getir().catch(() => null)));
