# SantosStudios Mobile · build handoff

Generated 2026-12-16 from the Design canvas "SantosStudios Mobile" (19 artboards, canvas version 1797455249-5375).
Target: repo `Sambox-FTGU` (local folder `SantosStudios`), Next.js 16.4.6, React 19.3.0, Supabase. The phone layout already exists in `components/studio/mobile/`. This package updates it.

## What this is
The phone layout of the SantosStudios production board: 19 screens at 390×844 inside one shell (56px header, optional pinned toolbar, one scroll region, 5-item bottom tab bar). Admins, managers, editors and designers use it one-handed to check the day, move projects and ideas, and clear the inbox.

The layout was built on 2026-12-14 from an earlier handoff (the code comments cite `handoff/santosstudios-mobile-handoff-2026-12-14`). The canvas has changed since. This package is the full current design, and the work is an update pass, not a rebuild.

### What changed since the 2026-12-14 build
Shell, every screen:
1. Scroll region: no visible scrollbar, even 16px gutters left and right.
2. Tab bar: the active tab has a 52×28 pill behind its icon. Count badges sit off the icon with a 2px ring.
3. Header text actions (New flow, New brand, Add, New note, Add user, Assign, Save, Mark read, brand filter): drawn 36px tall with a 10px radius inside a 44px tap area. They were 44px tall with a 12px radius.
4. Text wrapping: `text-wrap: pretty` on body text, `balance` on the greeting and section headings.
5. Press feedback: buttons drop to 0.72 opacity while pressed. Tap highlight colour is removed.

Single screens:
6. Clients: "Add" moved from the toolbar into the header. The "All accounts" filter moved from the header into the toolbar, right of search, 152px wide.
7. Workspace: "Save" moved from the toolbar into the header. The section select now fills the toolbar.
8. Roles: the unsaved state in the header is amber with a dot (`Unsaved changes`). The saved state is unchanged.
9. Ideas: the brand filter is a compact header control, not a 44px pill.
10. Dev notes: "New note" is a compact header action with 10px side padding.
11. Daily: greeting is 30px / 1.08 line height (the build has 28px / 1.1).

Anything else that differs between the build and the screenshots is drift from edits made on the canvas between 2026-12-14 and 2026-12-16. There is no list of those edits. Phase 3 finds and fixes them.

### Sample content that must not be built
- Data. Every name, number, date, title and count on the artboards is sample data. Read everything from the live values the screens already use.
- Images. `html/blob-*` files are sample thumbnails and covers copied in so the static pages render. Real images come from the data.
- The Performance chart caption "Bar heights here are a layout sample, not data." describes the artboard. The bars are not data.
- The 28px empty strip under the tab bar stands in for the iPhone home indicator. In code it is `env(safe-area-inset-bottom)`, already handled.

## How to read this package
- START-HERE.md: the kickoff prompt.
- HANDOFF.md: this spec. Read fully before writing code.
- screenshots/: one PNG per artboard at 390×844. Look at each before touching its screen. The picture is the source of truth when prose and picture disagree, except the items under "Sample content that must not be built".
- html/: static HTML per artboard. Copy spacing and inline values from here. Do not ship this HTML; it has no components, no data, no handlers. Field values and selected options were set from the canvas defaults so the pages render as drawn.
- source/: the canvas sources. Reference only. Five are interactive on the canvas (Ideas, Projects, Brand, Inbox, Content); the static HTML shows the default state of each.
- tokens-candidates.json: every colour, font, size and radius the artboards use, with counts.
- canvas.json: frame sizes, order and two design notes. The notes are folded into this file.
- render-report.json: per-artboard size and warnings. All 19 rendered with no warnings.
- There is no spec/ folder. No written spec exists for this update.

## Target stack and conventions
- Read `AGENTS.md` first: Next.js 16 has breaking changes. Check `node_modules/next/dist/docs/` before touching routing or data APIs. This update needs neither.
- `components/studio/StudioView.jsx` and `lib/studio/vals-ideas.js` were modified on 2026-12-16. Assume the working tree has uncommitted work. Build on top of it. Never reset, stash or overwrite it.
- The phone layout is not a set of routes. `usePhone()` (`components/studio/mobile/usePhone.js`, below 768px) switches `StudioView.jsx` to `MobileView`, which picks a screen by `V.m.s.nav`. Paths come from `lib/studio/nav-paths.js` (`NAV_PATH`). Add no route, page or nav id.
- Styling is plain CSS in `components/studio/mobile/`: `mobile.css` (shell, shared controls, Daily, Ideas, Projects, Inbox, Menu), `studio-pages.css` (Brand, Content, Performance), `admin-a.css` and `admin-b.css` (administration screens, Dev notes). Colours are the board's theme variables on `[data-studio-root]` (`TK` in `lib/studio/vals.js`), plus the `--m-*` variables at the top of `mobile.css`. Light and dark are both live. No Tailwind classes here, no new UI library, no new font.
- Use these, do not create parallels (`components/studio/mobile/ui.jsx`):
  - `MobileShell` (props `title`, `sub`, `back`, `lead`, `actions`, `toolbar`, `floating`, `scrollProps`): every screen.
  - `TabBar`: the bottom tabs. Tabs come from `V.navItems`, so a role only gets the tabs it may open.
  - `Select`, `SearchField`, `Segmented`, `Switch`.
  - `Pill`, `Avatar`, `SectionLabel`, `StatTile`, `EmptyState`, `LoadMore`, `Fab`, `Sheet`, `SheetRow`, `Icon`, `ICON`, `Dots`.
  - Button classes `.m-btn` with `.m-btn-fill`, `.m-btn-line`, `.m-btn-ink`, `.m-btn-soft`, `.m-btn-danger`, `.m-btn-lg`, and `.m-iconbtn`.
- Dev notes is not in `mobile/`. It is the phone branch of `components/studio/DevNotes.jsx` (`usePhone()` inside it), styled by the `[data-dev-notes] .m-dn-*` rules in `admin-b.css`, opened from the Menu through `V.devNotesOpen`.
- Checks: `pnpm lint` and `pnpm build`. The repo also has Playwright and pgTAP suites (`tests/`, `qa.config.ts`); run the ones that cover the phone layout if they exist.

## Screens and routes
No routes change. All frames are 390×844 phone pages.

| Artboard | Screen | nav id · path | Kind | Built in | Files |
|---|---|---|---|---|---|
| Main.dc.html | Daily, AI chat | `daily` · /daily | phone page | mobile/Daily.jsx | screenshots/Main.png · html/Main.html |
| Ideas.dc.html | Ideas & Research | `ideas` · /ideas | phone page | mobile/Ideas.jsx | screenshots/Ideas.png · html/Ideas.html |
| Projects.dc.html | Projects | `projects` · /projects | phone page | mobile/Projects.jsx | screenshots/Projects.png · html/Projects.html |
| Brand.dc.html | Brand | `brand` · /brand | phone page | mobile/Brand.jsx | screenshots/Brand.png · html/Brand.html |
| Inbox.dc.html | Inbox | `alerts` · /inbox | phone page | mobile/Inbox.jsx | screenshots/Inbox.png · html/Inbox.html |
| Content.dc.html | Content | `content` · /content | phone page | mobile/Content.jsx | screenshots/Content.png · html/Content.html |
| More.dc.html | Menu (More tab) | `menu` · /menu | phone page | mobile/Menu.jsx | screenshots/More.png · html/More.html |
| Performance.dc.html | Performance | `perf` · /performance | phone page | mobile/Performance.jsx | screenshots/Performance.png · html/Performance.html |
| Users.dc.html | Users | `team` · /admin/users | phone page | mobile/Users.jsx | screenshots/Users.png · html/Users.html |
| Roles.dc.html | Roles & Permissions | `roles` · /admin/roles | phone page | mobile/Roles.jsx | screenshots/Roles.png · html/Roles.html |
| Workload.dc.html | Workload | `pm` · /admin/workload | phone page | mobile/Workload.jsx | screenshots/Workload.png · html/Workload.html |
| Clients.dc.html | Clients & Sponsors | `clients` · /admin/clients | phone page | mobile/Clients.jsx | screenshots/Clients.png · html/Clients.html |
| Finance.dc.html | Finance | `finance` · /admin/finance | phone page | mobile/Finance.jsx | screenshots/Finance.png · html/Finance.html |
| Automations.dc.html | Automations | `auto` · /admin/automations | phone page | mobile/Automations.jsx | screenshots/Automations.png · html/Automations.html |
| ActivityLog.dc.html | Activity Log | `logs` · /admin/logs | phone page | mobile/ActivityLog.jsx | screenshots/ActivityLog.png · html/ActivityLog.html |
| WhatsNew.dc.html | What's New | `updates` · /admin/updates | phone page | mobile/WhatsNew.jsx | screenshots/WhatsNew.png · html/WhatsNew.html |
| Workspace.dc.html | Workspace Settings | `workspace` · /admin/workspace | phone page | mobile/Workspace.jsx | screenshots/Workspace.png · html/Workspace.html |
| DevNotes.dc.html | Dev notes | none · opened by `V.devNotesOpen` | phone page | studio/DevNotes.jsx (phone branch) | screenshots/DevNotes.png · html/DevNotes.html |
| Account.dc.html | Account | `settings` · /settings | phone page | mobile/Account.jsx | screenshots/Account.png · html/Account.html |

## Design tokens
From tokens-candidates.json and the artboard styles. The right column is the variable the build already uses for that value in `mobile.css`. Rows marked "check" are inferred from usage; confirm the hex in `TK` before relying on them.

Surfaces
| Design value | Use | Existing token |
|---|---|---|
| `#EBEBEB` | page background | `--page` |
| `#FFFFFF` | header, toolbar, tab bar, cards, controls | `--surface` |
| `#FAFAFA` | filled field background | `--surface-2` (check) |
| `#F0F0F0` | icon tiles, neutral pills, progress track, active tab pill | `--m-inset` (= `--track`) |
| `#E6E6E6` | header, toolbar and tab bar edge | `--m-chrome` (= `--border`) |
| `#ECECEC` | card border | `--m-card` (= `--line-4`) |
| `#F0F0F0` | row divider inside cards | `--m-row` (= `--line`) |
| `#E0E0E0` | select, search and outlined button border; segmented track on the page | `--m-control`, `--m-seg` |
| `#CFCFCF` | dashed "load more" and empty box | `--m-dash` |
| `#D6D6D6` | switch off | `--m-switch-off` |
| `#1F1F1F` | image placeholder | `--m-media` |

Text
| Design value | Use (smallest size) | Existing token |
|---|---|---|
| `#111111` | primary text, titles (11px on tab labels) | `--ink` |
| `#2A2A2A` | header icons | `--ink-2` |
| `#3A3A3A` | row icons, neutral pill text (12px) | `--ink-2b` (check) |
| `#555555` | section labels, inactive segment (13px) | `--m-ink-5` |
| `#666666` | secondary text, subtitles, captions (12px) | `--muted` |
| `#707070` | inactive tab label, search icon and placeholder (11px, on white only) | `--muted-2` |
| `#9A9A9A` | decorative chevrons only, never text | `--m-chev` |

Fills and status
| Design value | Use | Existing token |
|---|---|---|
| `#111111` on it `#FFFFFF` | filled buttons, FAB, switch on, Projects badge | `--inv`, `--inv-ink` |
| `#C42B2F` | Inbox badge, danger figure | `--m-danger` |
| `#E6F5EC` / `#1B653B` | success pill | `--green-soft` / `--green-ink` (check) |
| `#FFF4D6` / `#6B4A00` | warning pill; Roles unsaved text is `#6B4A00` | `--amber-soft` / `--amber-ink` (check) |
| `#FDE8E5` / `#9B1C13` | danger pill, sign out text | `--red-soft` / `--red-ink` (check) |
| `#E9EFFD` / `#2F5BD3` | info pill | `--blue-soft` / `--blue-ink` (check) |
| `#F3ECFB` / `#5B2E9E` | purple pill | `--violet-soft` / `--violet-ink` (check) |
| `#9A6A00` | Roles unsaved dot, amber figures | none found: use the variable the Workload "Unassigned" figure uses, else the literal |
| `#F08A5D`, `#E0567F`, `#A66BD6` | stage colours: Production, Post, Publishing | stage colours from data, unchanged |

Type
- Families: Inter (UI, 400/500/600/700) = `--font-main`; Montserrat 900 (titles, figures, greeting) = `--font-title` with `--weight-black`. Both already load in `app/layout.tsx`.
- Sizes in use: 11 (tab labels, badges, small pills), 12, 13, 14, 15, 16 (every input and select), 18, 20, 22 (screen title), 26 (stat figure), 28, 30 (Daily greeting and Daily stat figures), 36.
- Screen title: Montserrat 900, 22px, line height 1, letter spacing -0.03em. Subtitle: 12px `--muted`, line height 1.2.
- Section label: 13px, 700, uppercase, letter spacing 0.08em, `--m-ink-5`.

Radii, spacing, borders
- Radii: 999 (pills, avatars, badges, tab pill), 18 (cards, list cards, stat tiles), 16 (quick asks, idea cards, FAB), 14 (segmented track), 12 (selects, search, 44px buttons, segment, icon buttons), 10 (36px header actions, icon tiles), 8 and 6 (pills).
- Gutter: 16px left and right, on the header, toolbar and scroll region alike.
- Borders: 1px everywhere. One 1.5px ink border on the Projects "View" button when a view is active.

Control heights
- Header: 56px. Toolbar controls: 44px. Header text actions: 36px visible, 44px tap area (new). Icon buttons: 44×44.
- Selects, search, content buttons: 44px. Large sheet button: 52px. Save bar buttons: 48px. FAB: 52px.
- Tab: 48px minimum inside a bar padded 6px top. Menu rows: 52px. List rows: 56px minimum.
- Touch targets: nothing below 44px.

New in this update, no new token needed: 36px header action height, 10px header action radius, 52×28 tab pill, 2px badge ring in `--surface`.

## Component inventory
Entries marked CHANGED are the work. The rest exist and match the artboards unless Phase 3 finds drift.

### TabBar · CHANGED
- Purpose: the five primary destinations, always visible.
- Appears in: every artboard, bottom.
- Anatomy: bar (`--surface`, 1px top edge, padding 6px 8px plus safe area) with five equal columns. Each tab is a link: icon pill, label, optional badge.
- Icon pill (new): a 52×28 box, radius 999, centring the 22px icon. Background `--m-inset` on the active tab, transparent on the others. It is present on every tab so labels line up.
- Label: 11px. Inactive 600 `--muted-2`. Active 700 `--ink`. Icon stroke 2.2 active, 2 inactive (as built).
- Badge (moved): `top: 0; left: calc(50% + 9px)`, min-width 18, height 18, padding 0 5px, radius 999, 11px/700, line height 18, `box-shadow: 0 0 0 2px var(--surface)`. Fill `--inv` on Projects, `--m-danger` on Inbox. It was `top: 2px; left: calc(50% + 6px)` with no ring. Text caps at "99+" (as built).
- States: default, active (`aria-current="page"`), badge present or absent. No hover state on a phone. Focus ring from `app/globals.css`.
- Built from: `TabBar` in `ui.jsx`, `.m-tab` and `.m-tab-badge` in `mobile.css`. Wrap the `Icon` in a span (for example `.m-tab-ico`); do not add a component. The fixed variant (`.m-tabbar-fixed`) gets the same treatment.
- Reference: any screenshot, bottom 84px. html/Main.html, search `aria-label="Main"`.

### Header text action · CHANGED
- Purpose: the screen's primary or secondary action in the header.
- Appears in: Automations (New flow), Brand (New brand), Content (Add), Finance (Add), Users (Add user), Workload (Assign), Clients (Add, new position), Workspace (Save, new position), Dev notes (New note), Inbox (Mark read, outlined), Ideas (brand filter, outlined).
- Anatomy: a 44px-tall transparent hit area holding a 36px-tall control: icon 16px (stroke 2.2) then label, gap 6px, padding 0 12px, radius 10px, 14px/600, no wrap.
- Variants: fill (`--inv` background, `--inv-ink` text, no border). Line (1px `--m-control` border, `--surface` background, `--ink` text). Line with a trailing chevron uses padding 0 10px 0 12px. Dev notes "New note" uses padding 0 10px so the subtitle clears it.
- States: default, pressed (opacity 0.72), disabled (keep `.m-btn:disabled`, opacity 0.5), focus ring.
- Built from: `.m-btn` inside `.m-hd-actions`. The artboard uses a wrapper (transparent `button` with an inner styled `span`). In the build either do the same or keep one element at 36px and extend its hit area by 4px above and below with a pseudo-element. Acceptance is the same: 36px drawn, at least 44px tappable. Do not change `.m-btn` outside the header. For Dev notes the rule is `[data-dev-notes] .m-dn-hd .m-dn-btn` in `admin-b.css`.
- Reference: screenshots/Automations.png (top right), html/Automations.html, search `New flow`.

### MobileShell scroll region · CHANGED
- Purpose: the one vertical scroller between the top chrome and the tab bar.
- Change: no scrollbar. `.m-scroll { scrollbar-width: none }` and `.m-scroll::-webkit-scrollbar { display: none }`, replacing `scrollbar-width: thin` and the 3px thumb rules. Content then sits on equal 16px gutters.
- Unchanged: `overflow-x: hidden`, `overscroll-behavior: contain`, the `data-fab`, `data-save` and `data-composer` bottom paddings.
- Reference: any screenshot; compare left and right card margins.

### MobileShell header and toolbar
- Unchanged. Header 56px: optional back link (44×44, to Menu), optional lead tile (Daily, 32×32, radius 10), title and subtitle, actions. Toolbar: `--surface`, padding 8px 16px 10px, rows gap 8px, 1px bottom edge under the whole top block.
- Reference: screenshots/Users.png shows the tallest case: header, search row, two selects.

### Base text and press rules · CHANGED
- `text-wrap: pretty` on `.m-app` and `.m-layer`. `text-wrap: balance` on `.m-greeting` and `.m-label`. Titles stay single-line with ellipsis.
- `.m-app button:active, .m-layer button:active { opacity: 0.72 }`.
- `-webkit-tap-highlight-color: transparent` on links, buttons, selects, inputs and textareas inside `.m-app` and `.m-layer`.
- Focus: the artboards draw a 2px `--ink` outline with 2px offset on buttons, links, selects and textareas. `app/globals.css` already has this rule. Search keeps its existing `.m-search:focus-within` border.

### Select, SearchField, Segmented, Switch
- Unchanged. Native `select` and `input` at 44px, 16px text so iOS does not zoom, radius 12, 1px `--m-control`. Segmented: track radius 14 with 2px padding, segments 44px, selected segment `--surface` with a soft shadow. Switch: 52×28 track in a 44px-tall button.
- Rule from the canvas notes: filters, stages, brands, categories and section pickers are native dropdowns. Fixed sets of 2 to 4 options are segmented controls. Nothing scrolls sideways.

### StatTile, SectionLabel, cards and rows, Pill, count, Avatar
- Unchanged. Tile: padding 14, radius 18, label 13/600 `--muted`, figure Montserrat 900 26px, caption 12px. List card: radius 18, rows divided by `--m-row`. Pill: 22px tall, radius 6, 12px/600, tone pairs from the status tokens.

### Fab
- Unchanged in form and position: bottom right, 16px above the tab bar, 52px tall, radius 16, 15px/600, shadow `0 8px 24px rgba(0,0,0,0.22)`. Artboard padding is 0 18px 0 16px (build has 0 20px 0 16px).
- Appears in: Ideas (Capture idea), Projects (New project).
- Known and accepted: it covers the lower right of whichever card is under it. See Open questions 2.

### Save bar, Composer, Sheet, EmptyState, LoadMore
- Unchanged. Save bar (Roles): Discard and Save changes, 48px, pinned above the tab bar. Composer (Daily): docked above the tab bar with a fade. Sheets, empty states and load more are not redrawn in this version of the canvas; keep them as built.

## Screen by screen
Every screen takes the shell changes (scroll region, tab bar, text and press rules). Data wiring exists and is unchanged; each screen keeps reading the same `V.*` values it reads today. Only the listed items change.

### Daily (Main)
- Layout: header with lead tile, title "Daily", date subtitle, history and settings icon buttons. Scroll: greeting, 2×2 stat tiles, "Quick asks" label, 2×2 quick ask buttons. Composer docked at the bottom.
- Change: `.m-greeting` to 30px, line height 1.08, letter spacing -0.03em, balanced wrap. No subtitle line under the greeting.
- Edge states: after the first message the greeting and tiles give way to the conversation (as built).

### Ideas & Research
- Layout: header "Ideas", brand filter, research tools icon button. Toolbar: stage select with a colour dot. Scroll: search plus Filters, auto research row, lane header (count, stage name, description, add button), idea cards. FAB "Capture idea".
- Change: brand filter becomes a compact header control: 36px tall, radius 10, 1px `--m-control`, label 14px/600 with a chevron. See Open questions 1 for how to keep the native select.
- Behaviour, data: unchanged.

### Projects
- Layout: header with board title and date, more icon button. Scroll: segmented view switch (Cards, Kanban, Timeline, Calendar), search plus View, two selects, stage summary card, collapsible stage sections with project cards. FAB "New project".
- Change: shell only.

### Brand
- Layout: header "Brand" with "New brand". Toolbar: brand select with a colour tile. Scroll: brand card, "Jump to a section" select, Logos, Colors, Typography sections.
- Change: "New brand" becomes a compact fill action.

### Inbox
- Layout: header "Inbox" with unread subtitle and "Mark read". Toolbar: segmented Alerts, Activity, Messages with counts, then a filter select on Alerts. Scroll: day groups of notification rows.
- Change: "Mark read" becomes a compact line action. Disabled when nothing is unread (as built).

### Content
- Layout: header "Content" with sync subtitle, sync icon button, "Add". Toolbar: segmented All content, Social. Scroll: 2×2 stat tiles, filter select plus layout toggle, content rows with thumbnails.
- Change: "Add" becomes a compact fill action.

### Menu (More)
- Layout: header "Menu". Scroll: profile card, Studio list, Administration list, You list, Sign out.
- Change: shell only. The More tab is active on this screen and on every screen reached from it.

### Performance
- Layout: header with sync subtitle and sync icon button. Toolbar: range and source selects. Scroll: 2×2 stat tiles with change pills, reach chart card, Sources list.
- Change: shell only.

### Users
- Layout: header "Users" with "Add user". Toolbar: search, then type and status selects. Scroll: 2×2 stat tiles, People list.
- Change: "Add user" becomes a compact fill action.

### Roles & Permissions
- Layout: header "Roles" with a save status. Toolbar: user type select. Scroll: permission groups of switch rows. Save bar pinned above the tab bar.
- Change: `.m-hd-status` when `g.dirty`: text `--amber-ink` (`#6B4A00`), 13px/600, with an 8px round dot `#9A6A00` before it, gap 6px. The dot is decorative (`aria-hidden`). When not dirty: "All changes saved" in `--muted`, no dot, as built. Keep `role="status"` and the visually hidden change count.

### Workload
- Layout: header "Workload" with date and "Assign". Toolbar: person and stage selects. Scroll: 2×2 stat tiles, Needs attention list, Team capacity.
- Change: "Assign" becomes a compact fill action.

### Clients & Sponsors
- Layout: header "Clients" with "Add". Toolbar, one row: search (fills) then the "All accounts" select at `flex: 0 0 152px`. Scroll: 2×2 stat tiles, Accounts list.
- Change: swap the two controls. `actions` gets the Add button (compact fill, keep its `aria-label`, `aria-haspopup="dialog"` and permission check). `toolbar` gets `SearchField` then the `Select`. `Clients.jsx` renders `MobileShell` with these in two places (around lines 188 and 255); change both.

### Finance
- Layout: header "Finance" with export icon button and "Add". Toolbar: ledger select. Scroll: 2×2 stat tiles, ledger list with progress bars.
- Change: "Add" becomes a compact fill action.

### Automations
- Layout: header "Automations" with "New flow". Toolbar: section select. Scroll: failure banner with Review, two stat tiles, Workflows list with switches.
- Change: "New flow" becomes a compact fill action.

### Activity Log
- Layout: header. Toolbar: search plus category select (130px). Scroll: day groups of activity rows.
- Change: shell only.

### What's New
- Layout: header. Scroll: release cards, "Older updates".
- Change: shell only.

### Workspace Settings
- Layout: header "Workspace" with "Save". Toolbar: section select, full width. Scroll: General card (name, time zone, edit due), Workflow rules.
- Change: move Save from the toolbar row to `actions` as a compact fill action with the check icon. Keep `disabled={!canSave}` and the handler. Remove the `.m-ws-save` min-width rule once nothing uses it.

### Dev notes
- Layout: header "Dev notes" with subtitle and "New note". Toolbar: status and author selects. Scroll: note cards with Reply and Decide.
- Change: `.m-dn-btn[data-fill]` in the header becomes a compact fill action with padding 0 10px.

### Account
- Layout: header. Scroll: profile card with Edit, Profile fields, Security rows, Preferences.
- Change: shell only.

## Interactions and motion
- Press: opacity 0.72 on buttons while pressed. No transition.
- Nothing else is added. Existing transitions (switch, sheet, scrim) and their `prefers-reduced-motion` rules stay.
- The tab pill does not animate between tabs.

## Responsive rules
- The phone layout applies below 768px (`usePhone`). Above that the desktop board is unchanged; this update must not touch it.
- Artboards are drawn at 390 wide. Everything is fluid: 16px gutters, two-column grids of `minmax(0, 1fr)`, controls that fill their row. Check 320, 390 and 430 wide.
- No horizontal scrolling at any width.
- The tab bar pads for `env(safe-area-inset-bottom)` and the header for `env(safe-area-inset-top)` (as built).

## Accessibility requirements
- Every tappable thing is at least 44px tall and wide, including the 36px header actions (hit area) and the tab links.
- Inputs, selects and textareas render at 16px or larger.
- Real elements only: `button`, `a`, `select`, `input` with a label. No clickable `div` or `span`.
- The tab pill and the Roles dot are decorative: no role, no label. Tab badges keep their visually hidden text ("N unread", "N projects need attention").
- `aria-current="page"` stays on the active tab.
- Focus stays visible: 2px `--ink` outline, 2px offset.
- Contrast: text at least 4.5:1. `#707070` is only used on white. `#9A9A9A` is never text. The amber status text `#6B4A00` on white passes.
- Hiding the scrollbar must not stop keyboard or switch scrolling: `.m-scroll` stays a normal `overflow-y: auto` region.

## Open questions and assumptions
1. Ideas brand filter. The artboard draws a 36px control with 14px text. The build uses a native `Select` so the phone gets the system picker, and 16px text stops iOS zooming on focus. Assumption: keep the native select and its 16px text, and restyle only its box in the header to 36px tall, radius 10, right padding for the chevron, max width as today. If matching 14px matters more, replace it with a line button that opens a `Sheet` of brands with `SheetRow`.
2. Floating action buttons cover part of the card under them (Ideas: score and Develop; Projects: due date). Assumption: accepted, keep the FAB as built. Do not move the action into the header or add a bottom dock unless asked.
3. Drift from canvas edits between 2026-12-14 and 2026-12-16 is not itemised. Assumption: the screenshot wins for layout, spacing, type and static copy. Live data wins for anything that is data. Known candidates found while packaging: `.m-scroll` gap (build 14px; artboards 18px on most administration screens, 20px on Daily and Inbox, 14px on Content and Projects, 16px on Brand) and bottom padding (build 24px; artboards 32px); FAB padding (see Fab). Check each against html/ before changing; a per-screen override may already cover it.
4. Dark theme is not drawn. Assumption: keep every existing dark mapping. New pieces use variables so they follow: tab pill `--m-inset`, badge ring `--surface`, compact actions `--inv` / `--inv-ink` or `--m-control` / `--surface`. Roles amber uses `--amber-ink`; if the dot has no dark value, use `--amber-ink` for it in dark.
5. Scrollbar. Assumption: hide it on `.m-scroll` only. Sheets, the chat scroller and the Dev notes list keep their current behaviour unless they show a visible gutter on a phone; then apply the same rule.
6. Compact Save (Workspace) disabled state is not drawn. Assumption: `.m-btn:disabled` (opacity 0.5) applies.
7. Roles saved state is not drawn in this version. Assumption: unchanged from the build (muted text, no dot).
8. The press rule covers every button, including switches, segments and the scrim. Assumption: fine. If the scrim flicker is visible, exclude `.m-scrim`.
9. Content shows "All content" as a tab and as the first option of the filter select. Assumption: as designed, no change.
10. The tab badge caps at "99+" while the Menu row shows the full count (162). Assumption: as designed.
11. `html/Ideas.html` and `html/Content.html` show the default state only (Idea Inbox stage, All content tab). Other states are in the build already and are not redrawn.

## Build order
1. Phase 1 · Shell update, proven on three screens. Edit `mobile.css` and `TabBar` in `ui.jsx`: scroll region, tab pill and badge, compact header actions, text wrap, press and tap rules. Done when: at 390×844, Daily, Automations and Inbox match their screenshots in the header and tab bar; every header text action measures 36px tall with a tap area of at least 44px; cards have equal left and right margins with no scrollbar gutter; the active tab shows the pill and both badges show a ring; dark theme still reads correctly; `pnpm lint` and `pnpm build` pass.
2. Phase 2 · Screen fixes. Clients (swap Add and filter, both shells), Workspace (Save to header), Roles (amber unsaved status), Ideas (compact brand filter per Open questions 1), Dev notes (compact New note in `admin-b.css`), Daily (greeting size). Done when: each of the six matches its screenshot at 390 wide, Clients and Workspace actions still open and save as before, and Roles shows the amber status only while there are unsaved changes.
3. Phase 3 · Drift audit. Open every screen at 390×844 beside its PNG. List each difference in layout, spacing, type or static copy; fix those and leave data alone. Done when: a written list exists per screen (including "no differences"), all listed fixes are in, and nothing under Sample content was built.
