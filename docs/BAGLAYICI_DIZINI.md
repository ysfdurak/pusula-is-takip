# Claude bağlayıcı dizini (Connectors Directory) başvurusu

Başvuru claude.ai'deki geliştirici portalından yapılır: https://claude.ai/directory/manage → **Submit new** → **MCP connector**. Herhangi bir ücretli Claude planı yeter. Portal araçları canlı sunucudan çeker; bu yüzden başvurudan önce sunucunun güncel sürümde (İngilizce başlıklar, `title` ve ek açıklamalar) çalıştığından emin ol.

Aşağıdaki metinler formdaki alanlara olduğu gibi yapıştırılmak için İngilizce yazıldı. Sınırlar portalın kendi sınırlarıdır.

## Ön koşul listesi

| Şart | Durum |
| --- | --- |
| Uzak sunucu, HTTPS | `https://pusula.ysfdurak.com/mcp` (Streamable HTTP) |
| Kullanıcı hesabına dokunduğu için OAuth | OAuth 2.1 (dinamik istemci kaydı, PKCE); canlı demoda giriş Google hesabıyla (kurum kurulumunda Microsoft Entra da olur) |
| Her araçta `title` ve `readOnlyHint` / `destructiveHint` | Var; `tests/server/mcp.test.js` denetler |
| Gizlilik politikası (HTTPS) | https://ysfdurak.com/en/privacy/ (4. bölüm Pusula, Claude bağlantısı dahil) |
| Belgeler | https://github.com/ysfdurak/pusula-is-takip/blob/main/docs/MCP.md |
| Destek iletişimi | contact@ysfdurak.com |
| Simge | `docs/img/pusula-ikon-512.png` (512×512 PNG) |
| İnceleyici için test hesabı | Ayrı hesap gerekmez: herhangi bir Google hesabıyla girişte kurgusal verili, dolu bir demo alanı açılır (aşağıda) |
| MCP App ekran görüntüleri | `panom` aracı sohbet içinde pano açar: 3–5 PNG, en az 1000 px genişlik, yalnız uygulama yanıtı (istem metni görüntüde olmaz) |
| Claude'da deneme | Özel bağlayıcı olarak eklenip her araç sohbetten çağrılmış olmalı (portal 8. adımda onay ister) |

## 3. Listing

- **Server name (≤100):** Pusula – Team Task Tracker
- **One-liner (≤200):** See your team's overdue, blocked and unassigned work, then create tasks, change status and due dates, assign people and comment, all from Claude.
- **Description (≤2000):**

  Pusula is a team task tracker built for operations teams such as warehouse shifts. Connect it to Claude to ask about your work in plain language and act on it without opening another app.

  What you can do:
  - Ask "what should I do today?" and get your overdue tasks and what is due today and this week.
  - See the team dashboard: open, overdue, unassigned, blocked and awaiting-approval work, on-time rates and workload per person.
  - List blocked tasks and who is responsible for clearing them; check project health.
  - Create tasks, change their status, assign people, tick checklist items and add comments.
  - Change a due date with a required reason; the original date is kept in the task history.
  - Open an interactive board inside the conversation and start or complete tasks there.

  Claude only sees and changes what your Pusula role allows; the rules are the same as in the web app (for example, a task cannot be marked done until its completion conditions are met). Member management, deleting tasks and attachments are deliberately not available to AI.

  The web interface and the Claude tool results are available in English and Turkish (tools take an optional language argument; Claude passes English when you write in English). A public demo is available: try it without an account (workspace deleted after 24 hours) or sign in with Google to get your own workspace with a fictional warehouse team for 7 days and connect it to Claude.

- **Categories (1–5):** Productivity; Project management
- **Documentation URL:** https://github.com/ysfdurak/pusula-is-takip/blob/main/docs/MCP.md
- **Privacy policy URL:** https://ysfdurak.com/en/privacy/
- **Support contact:** contact@ysfdurak.com
- **Slug (kalıcı):** `pusula`

## 4. Use cases

- **Primary use cases:** Daily agenda for team members; team and project status for managers; quick task updates (status, assignee, due date, comments) during a conversation.
- **What users need before connecting:** A Google account. On the public demo a workspace with sample data is created at first sign-in; on a company installation (Google or Microsoft sign-in) the user must be a member of a Pusula workspace.
- **Reads, writes or both:** Both.

## 5. Company

- **Company name:** Yusuf Durak (independent developer)
- **Website:** https://ysfdurak.com/en/
- **Primary contact:** contact@ysfdurak.com

## 6. Authentication

- **Authentication requirement:** Required.
- **Authentication method:** OAuth (the server supports dynamic client registration; no client ID needs to be entered).

## 7. Data handling

- **API:** Our own service (pusula.ysfdurak.com), not a third party's.
- **Personal health data:** No. **Sponsored content:** No.

## 8. Test & launch (inceleyici için)

> Open Claude → Settings → Connectors → Add custom connector, URL `https://pusula.ysfdurak.com/mcp?lang=en` (English results; Claude also asks for English when you write in English). Click Connect and sign in with any Google account. On first sign-in Pusula creates a demo workspace for that account with a fictional warehouse team, projects and dozens of tasks (overdue, blocked, awaiting approval), so every tool returns data. Try: "What should I do today?", "Show the team status", "Which tasks are blocked?", "Show my board", "Create a task 'Recount aisle C' due next Friday", "Mark it as doing", "Add a comment: started". The demo workspace and the connection are deleted after 7 days. No separate credentials are needed.

## 9–10

Yedi politika onayı ve son kontrol, başvuruyu gönderen kişi tarafından portalda işaretlenir.

## Sonra

Başvuru otomatik taramadan geçince "Community" olarak listelenir; bazı başvurular ayrıca insan incelemesine düşer. Durum ve geri bildirim portalda görünür. Takılırsa: `mcp-review@anthropic.com`.
