// Düzenleme penceresi açılırken gördüğü kaydı da saklar; kaydederken karşılaştırma ona göre yapılır.
// Neden: pencere kaydın kopyasıyla açılıyor, kaydederken "değişmeden önceki hâl" olarak o anki güncel kayıt gidiyordu. Ötekinin
// değişikliği ekrana çizilirken ya da kişinin kendi işlemi yoldayken açılan pencere, eski kopyayı güncel kaydın üzerine
// uyarısız yazıyordu (2 Ocak 2027). Artık sunucu farkı görür: ayrı alanlar birleşir, aynı alan sorulur.

const BOLUM = {
  task: 'tasks', waiting: 'tasks', people: 'tasks', reschedule: 'tasks', complete: 'tasks',
  group: 'teams', project: 'projects', decision: 'decisions', blocker: 'blockers',
};

// Kaydın tamamını değil yalnız bu alanları yazan pencereler. Ötekiler güncel kayıttan gider, temelde de güncel kalır: eski hâlleri
// temele girerse kişinin hiç dokunmadığı alan "sen değiştirdin" diye sorulurdu.
const ALANLAR = {
  waiting: ['waitingReason', 'waitingNote'],
  people: ['assignees'],
  reschedule: ['dueAt', 'date'],
  complete: ['status', 'checklist', 'verified', 'waitingReason', 'waitingNote'],
};

/** Pencere açıkken iş ekrandaki listeden düştü: yazılacak kayıt yok. Kaydedilirse fark "işi sil" olarak giderdi. */
export const isDustu = (workspace, tur, kimlik) => !!ALANLAR[tur] && !workspace.tasks.some((x) => x.id === kimlik);

/** Pencere açılırken ekrandaki kayıt; yeni kayıtta ya da kaydı olmayan pencerede null. */
export function gorulenKayit(workspace, tur, kimlik) {
  const bolum = BOLUM[tur];
  const kayit = bolum && kimlik && workspace[bolum].find((x) => x.id === kimlik);
  return kayit ? { tur, bolum, kayit: structuredClone(kayit) } : null;
}

/** Kaydın karşılaştırılacağı temel: güncel alan, yalnız pencerenin yazdığı görüldüğü hâliyle. */
export function pencereTemeli(workspace, gorulen) {
  if (!gorulen) return workspace;
  const { tur, bolum, kayit: acilistaki } = gorulen;
  const liste = workspace[bolum];
  const simdiki = liste.find((x) => x.id === acilistaki.id);
  const kayit = simdiki && ALANLAR[tur] ? { ...simdiki, ...Object.fromEntries(ALANLAR[tur].map((a) => [a, acilistaki[a]])) } : acilistaki;
  return { ...workspace, [bolum]: simdiki ? liste.map((x) => (x.id === kayit.id ? kayit : x)) : [...liste, kayit] };
}
