// Sabit saat dilimi ya da saat farkı yazan kaynak satırları. Bilerek kalanlar: ortak dosyalar ve dilim adının metni.
const IZINLI = /^src\/shared\/(ortak-zaman|saat-dilimi)\.js:|=== 'Europe\/Istanbul' \? 'Türkiye saati'/;
export const withoutZone = (exec) =>
  exec('git', ['grep', '-nE', "Europe/Istanbul|\\+03:00|T20:59:59|3 \\* 36", '--', 'src', 'server', ':!*.json'], { encoding: 'utf8' })
    .trim().split('\n').filter((l) => l && !IZINLI.test(l));
