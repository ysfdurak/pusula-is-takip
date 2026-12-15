import { BellIcon, BriefcaseBusinessIcon, LayoutDashboardIcon, UserRoundIcon, UsersIcon } from 'lucide-react';
import { STATUS_LABELS } from '../components/TaskBoard.jsx';

export const TASK_STATUS_LABELS = STATUS_LABELS;

export const PRIORITY_LABELS = {
  low: 'Düşük',
  normal: 'Normal',
  high: 'Yüksek',
  urgent: 'Acil',
};

/** İş adı sınırına (MAX_TITLE) gelince alanın altında görünür: yapıştırılan metin sessizce kesilmesin */
export const TITLE_HINT = 'İş adı en fazla 200 karakter; gerisini iş tarifine yaz.';

export const ROLE_LABELS = {
  owner: 'Alan yöneticisi',
  editor: 'Ekip üyesi',
  viewer: 'Görüntüleyici',
};

export const NAV_ITEMS = [
  ['mine', 'Benim panom', UserRoundIcon],
  ['dashboard', 'Ekip panosu', LayoutDashboardIcon],
  ['tasks', 'İş listesi', BriefcaseBusinessIcon],
  ['team', 'Ekipler', UsersIcon],
  ['notifications', 'Bildirimler', BellIcon],
];
