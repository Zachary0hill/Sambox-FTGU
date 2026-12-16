# Build: SantosStudios Mobile (update pass)

You are updating an existing phone layout to match a finished UI design. The design is final. Match it; do not redesign it. The layout already exists in `components/studio/mobile/`. This is an update, not a rebuild.

## Read in this order
1. HANDOFF.md fully. "What changed since the 2026-12-14 build" is the work list.
2. Every file in screenshots/. Open each PNG and look at it before touching that screen.
3. html/Main.html for the tab bar and html/Automations.html for the compact header action. Then the other html/ files as you reach each screen.
4. tokens-candidates.json when you map a value to a theme variable.
5. There is no spec/ folder.

## Target
Repo `Sambox-FTGU` (local folder `SantosStudios`; Next.js 16, React 19, Supabase). Read AGENTS.md first. Work in `components/studio/mobile/` (`ui.jsx`, `mobile.css`, `admin-a.css`, `admin-b.css`, `studio-pages.css`, the screen files) and the phone branch of `components/studio/DevNotes.jsx`. Reuse what HANDOFF.md § Target stack and conventions names (`MobileShell`, `TabBar`, `Select`, `SearchField`, `.m-btn`, `.m-iconbtn`). Do not add a UI library, a route, a nav id or a font.

## Rules
- The screenshot is the source of truth when text and picture disagree, except HANDOFF.md § Sample content that must not be built: all names, numbers and images on the artboards are sample data.
- Same tokens everywhere: use the theme variables HANDOFF.md § Design tokens maps each value to. No new token is needed. Light and dark must both keep working.
- Every tappable control stays at least 44px, including the new 36px header actions (tap area) and the tab links. Inputs and selects stay at 16px text.
- Changed components get the states listed in HANDOFF.md § Component inventory: pressed, disabled, focus, badge present or absent.
- These artboards define behaviour under 768px only. Do not touch the desktop board.
- Real elements for accessibility: button, a, select, input with label. Never a clickable div.
- `StudioView.jsx` and `lib/studio/vals-ideas.js` were modified on 2026-12-16. Assume uncommitted work. Build on top; never reset or stash it.
- Keep copy as written on the artboards where it is static. Data stays live.

## Start with Phase 1
Shell update, proven on three screens: in `mobile.css` and `TabBar` (`ui.jsx`), hide the scroll region's scrollbar, add the 52×28 active tab pill, move the badges off the icons with a 2px ring, draw header text actions at 36px with a 10px radius inside a 44px tap area, add the text wrap and press rules. Done when Daily, Automations and Inbox at 390×844 match their screenshots in the header and tab bar, cards have equal side margins, dark theme still reads correctly, and `pnpm lint` and `pnpm build` pass.
Stop after Phase 1 and report: what was changed, which tokens were added (expected: none), what in the design could not be matched and why. Then continue with Phase 2 (six screen fixes) and Phase 3 (drift audit of all 19 screens).

## When something is unclear
Check HANDOFF.md § Open questions and assumptions first (11 items; the Ideas brand filter and the drift rule matter most). Do not add an API route or a migration. Otherwise make the smallest reasonable choice, note it in your report, keep going.
