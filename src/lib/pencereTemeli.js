// Düzenleme penceresi açılırken gördüğü kaydı da saklar; kaydederken karşılaştırma ona göre yapılır.
// Neden: pencere kaydın kopyasıyla açılıyor, kaydederken "değişmeden önceki hâl" olarak o anki güncel kayıt gidiyordu. Ötekinin
// değişikliği ekrana çizilirken ya da kişinin kendi işlemi yoldayken açılan pencere, eski kopyayı güncel kaydın üzerine
// uyarısız yazıyordu (2 Ocak 2027). Artık sunucu farkı görür: ayrı alanlar birleşir, aynı alan sorulur.

const BOLUM = {
  task: 'tasks', waiting: 'tasks', people: 'tasks', reschedule: 'tasks', complete: 'tasks',
  group: 'teams', project: 'projects', decision: 'decisions', blocker: 'blockers',
};

/** Pencere açılırken ekrandaki kayıt; yeni kayıtta ya da kaydı olmayan pencerede null. */
export function gorulenKayit(workspace, tur, kimlik) {
  const bolum = BOLUM[tur];
  const kayit = bolum && kimlik && workspace[bolum].find((x) => x.id === kimlik);
  return kayit ? { bolum, kayit: structuredClone(kayit) } : null;
}

/** Kaydın karşılaştırılacağı temel: güncel alan, yalnız penceredeki kayıt görüldüğü hâliyle. */
export function pencereTemeli(workspace, gorulen) {
  if (!gorulen) return workspace;
  const { bolum, kayit } = gorulen;
  const liste = workspace[bolum];
  return { ...workspace, [bolum]: liste.some((x) => x.id === kayit.id) ? liste.map((x) => (x.id === kayit.id ? kayit : x)) : [...liste, kayit] };
}
