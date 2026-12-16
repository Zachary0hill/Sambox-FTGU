# Build: SantosStudios Ideas & Research views

You are implementing a finished UI design for the SantosStudios Ideas & Research page: five layouts (Board, Grid, Reels, List, IG Grid), a labeled view switch and a Quick add bar. The design is final. Match it; do not redesign it.

## Read in this order
1. HANDOFF.md fully.
2. Every file in screenshots/. Open each PNG and look at it before building that screen.
3. html/Reels.html for structure and spacing values (toolbar, Quick add, reel cards). Then html/Grid.html, html/IGGrid.html, html/List.html and html/Main.html as you reach each layout.
4. tokens-candidates.json when you map colors to the theme variables.
5. There is no spec/ folder.

## Target
Repo `Sambox-FTGU` (local folder `SantosStudios`; Next.js 16, React 19, Supabase). Read AGENTS.md first. The page lives inside the Studio shell: logic in `lib/studio/vals-ideas.js` (`ideasVals`), markup in `components/studio/StudioView.jsx` and `components/studio/IdeasBoard.jsx`. Reuse what HANDOFF.md § Target stack and conventions names (`LayoutSwitch`, `IdeasToolbar`, `useLevel`, `banner()`, `Hook`, `IdeaMarquee`, `Prims.jsx`, `A.createIdea`, `openNew`). Do not add a new UI library, a new page or a new font.

## Rules
- The screenshot is the source of truth when text and picture disagree, except the two items in HANDOFF.md § Sample content that must not be built: the dark type covers are stand-ins for real cover images, and the 11 ideas are sample data.
- Same tokens everywhere: use the theme variables HANDOFF.md § Design tokens maps each hex to (`TK` in `lib/studio/vals.js`). No new tokens are needed.
- Every component gets the states listed in HANDOFF.md § Component inventory, including no cover, empty, busy, error and disabled.
- There are no phone artboards. Follow HANDOFF.md § Responsive rules and leave `components/studio/mobile/` alone.
- Real elements for accessibility: button, a, input with label. Never a clickable div.
- The working tree has uncommitted changes in `StudioView.jsx`, `Studio.jsx`, `vals.js` and others. Build on top of them; never reset or stash them away.
- Board lanes, board cards and the idea dialog are not part of this work. Do not restyle them. Keep copy as written on the artboards.

## Start with Phase 1
View switch, two-row toolbar and Reels with real data: extend the layout allowlist and `LAYOUTS` with `reels` and `ig`, relabel `LayoutSwitch`, split `IdeasToolbar` into two rows, add the `reel` banner size, the Reels grid, ReelCard and NoCoverTile. Done when the page at 1600 wide matches screenshots/Reels.png in structure with live ideas, real cover images fill the 9:16 tiles using their focal point, switching between Board, Grid, List and Reels keeps the search text and active filters, and the chosen layout survives a reload.
Stop after Phase 1 and report: what was built, which tokens were added (expected: none), what in the design could not be matched and why. Then continue phase by phase.

## When something is unclear
Check HANDOFF.md § Open questions and assumptions first (13 items; the Quick add brand rule and the single-idea "Generate cover" action matter most). Do not add an API route or a migration without showing it and waiting for approval. Otherwise make the smallest reasonable choice, note it in your report, keep going.
