# SantosStudios Ideas & Research views · build handoff

Generated 2026-12-14 from the Design canvas "SantosStudios Ideas & Research views" (5 artboards).
Target: repo `Sambox-FTGU` (local folder `SantosStudios`), Next.js 16.4.6, React 19.3.0, Supabase. The work is on the existing Ideas & Research page inside the Studio shell.

## What this is
The Ideas & Research page gets five layouts over the same idea list: Board, Grid, Reels, List and IG Grid. A labeled view switch replaces today's three-icon layout switch, and a Quick add bar lets someone capture an idea (title, reference link, hook) without opening the New idea modal. Admins and managers use the page to plan content, so the one job is: switch layout without losing filters, search, sort or selection, and see covers at the ratio they will post in.

What already exists and is NOT rebuilt: the sidebar, the page header and its actions, stage tabs, saved views, search, Filters, Sort, Display, the cover notice, the board lanes and cards, the list table, the idea detail dialog. They appear on every artboard only as context.

What is new or changed:
1. View switch: 5 labeled options instead of 3 icons, moved to the start of the first toolbar row.
2. Toolbar becomes two rows (row 1: view switch, search, Filters, Sort, Display. Row 2: stage tabs, saved view menu, "Review historical handoffs").
3. Quick add bar (new).
4. Grid view: cover changes from the 3:1 strip to 16:9, four across.
5. Reels view (new): 9:16 covers, six across.
6. IG Grid view (new): 3-column profile preview with 3:4 tiles.
7. List view: one new column, Origin.

## How to read this package
- START-HERE.md: the kickoff prompt.
- HANDOFF.md: this spec. Read fully before writing code.
- screenshots/: look at every PNG before building its screen. The picture is the source of truth when prose and picture disagree, except the two items under "Sample content that must not be built" below.
- html/: static HTML per artboard. Copy structure, spacing and inline values from here. Do not ship this HTML as is; it has no components, no data, no handlers. `html/ftgu-logo.png` is a copy of the repo's `public/ftgu-logo.png`, there only so the sidebar renders.
- source/: the canvas sources. Reference only. `IGGrid.dc.html` carries one tweak prop, `tileRatio` (see Open questions 1).
- tokens-candidates.json: every color, font, size and radius the artboards use, with counts.
- canvas.json: frame sizes and order. There are no design notes in it beyond a title.
- There is no spec/ folder. No written spec existed for this design.

### Sample content that must not be built
- Covers. Every dark cover on the artboards (`#141414` ground, Anton uppercase text in white with a `#FF4D94` or `#C8C8C8` second line) is a drawn stand-in for a real cover image. Build covers from the idea's stored image (`coverUrl`, `coverThumb`, `focal`) through the existing `banner()` helper. Do not add the Anton font, the pink, or any generated type cover.
- Data. The artboards show 11 sample ideas (Inbox 4, Development 2, Review 1, Approved 4). Counts, titles, owners and scores are sample values. Read everything from the live idea list.

## Target stack and conventions
- Repo: `Sambox-FTGU`. Read `AGENTS.md` first: Next.js 16 has breaking changes; check `node_modules/next/dist/docs/` before touching routing or data APIs.
- The working tree had uncommitted changes on 2026-12-14 in `components/studio/StudioView.jsx`, `components/studio/Studio.jsx`, `components/studio/IdeaHandoffs.jsx`, `lib/studio/vals.js`, `lib/studio/vals-pages.js` and `app/layout.tsx`. Do not discard or overwrite them. Build on top.
- The Ideas page is not a route file. It is `nav: 'ideas'` inside the Studio shell. Logic: `lib/studio/vals-ideas.js` (`ideasVals`). Markup: `components/studio/StudioView.jsx` (the block that renders `IdeasToolbar`, `CoverNotice`, the gallery, the list and `IdeasBoard`, around the `V.ids.isGallery` / `V.ids.isList` / `V.ids.isBoard` branches) and `components/studio/IdeasBoard.jsx` (`IdeasToolbar`, `LayoutSwitch`, `Lane`, `Card`, `Hook`). Extend those. Do not create a new page, route or component tree.
- State lives in the Studio state object `s` and changes through `set({...})`. Layout is `s.iLayout`, persisted with `A.savePrefs({ ideaLayout })` (`lib/studio/actions.js`). Reuse these keys.
- Styling: inline style strings through `css()`, colors through the theme variables built in `lib/studio/vals.js` (`TK`, light and dark branches). No Tailwind classes on this page, no new UI library, no new font.
- Primitives to use, do not create parallels:
  - `components/studio/Prims.jsx`: `Popover`, `MenuRow`, `MenuLabel`, `Divider`, `Field`, `Segmented`, `Chip`, `Dot`, `Button`, `Icon`, `IC`.
  - `IdeasToolbar` and `LayoutSwitch` in `IdeasBoard.jsx`: the view switch is `LayoutSwitch` with labels, not a new component. It already supports a `labels` prop.
  - `useLevel` in `IdeasBoard.jsx`: the toolbar's overflow levels (0 to 3). Keep it; see Responsive rules.
  - `banner(b, size)` in `vals-ideas.js`: builds every cover (image, focal point, scrim, hook). Add sizes to it; do not write a second cover builder.
  - `Hook` in `IdeasBoard.jsx` / `StudioView.jsx`: the hook text on a banner.
  - `IdeaMarquee` (`components/studio/IdeaMarquee.jsx`) and the `.fb-ycard` / `.fb-ysel` rules in `app/globals.css`: card selection in Grid; reuse for Reels.
  - `CoverNotice` and `A.backfillCovers`: the "N ideas have no cover" banner. Unchanged.
  - `A.createIdea(input)` and `openNew(preset)` in `vals-ideas.js`: Quick add uses these.
  - `lib/ideas/gates.ts` (`stageBlocker`): every stage move. Not touched by this work, never bypassed.

## Screens and routes
All five are the same page (`nav: 'ideas'`) in a different layout. No routes are added.

| Artboard | Screen | Route or trigger | Kind | Frame | Files |
|---|---|---|---|---|---|
| Main.dc.html | Board view | `iLayout: 'board'` (default) | page, fluid | 1600×1424 | screenshots/Main.png · html/Main.html |
| Grid.dc.html | Grid view | `iLayout: 'gallery'` | page, fluid | 1600×1314 | screenshots/Grid.png · html/Grid.html |
| Reels.dc.html | Reels view | `iLayout: 'reels'` (new) | page, fluid | 1600×1524 | screenshots/Reels.png · html/Reels.html |
| List.dc.html | List view | `iLayout: 'list'` | page, fluid | 1600×1334 | screenshots/List.png · html/List.html |
| IGGrid.dc.html | IG Grid view | `iLayout: 'ig'` (new) | page, fluid | 1600×1874 | screenshots/IGGrid.png · html/IGGrid.html |

Frames are 1600 wide. With the 232px sidebar and 32px page gutters the content column is about 1283px.

Code changes for the layout keys:
- `vals-ideas.js` line ~183: the allowlist `['gallery', 'board', 'list']` gains `'reels'` and `'ig'`.
- `vals-ideas.js` line ~1762: `LAYOUTS` becomes `[['board','Board'], ['gallery','Grid'], ['reels','Reels'], ['list','List'], ['ig','IG Grid']]`. This order is the order on the artboards.
- `vals-ideas.js` line ~1842: add `isReels` and `isIg` beside `isGallery`, `isList`, `isBoard`.

## Design tokens
Every UI value on the artboards is an existing light-theme value from `TK` in `lib/studio/vals.js`. Use the variable, never the hex, so the dark theme keeps working.

- Surfaces: `#EBEBEB` = `--page` · `#FFFFFF` = `--surface` · `#FAFAFA` = `--surface-2` · `#F6F6F6` = `--panel` (board lanes) · `#F1F1F1` = `--chip` · `#EEEEEE` = `--chip-2` · borders `#E6E6E6` = `--border`, `#DADADA` = `--border-3`, `#BDBDBD` = `--border-strong` · hairlines `#F0F0F0` = `--line`, `#ECECEC` = `--line-4`.
- Text: `#111111` = `--ink` (primary, min 13px) · `#2A2A2A` = `--ink-2` · `#4A4A4A` = `--ink-3` (secondary, controls, min 12px) · `#666666` = `--muted` (meta and labels, min 11px) · `#8A8A8A` = `--faint` (dots only, never text).
- Inverse (active view tab, active stage tab, Capture idea): `#111111` = `--inv`, `#FFFFFF` = `--inv-ink`, `#CFCFCF` = `--inv-faint` (count inside an active tab).
- Link: `#0F6B5E` stands for `--link`, hover `#0A4F45` for `--link-hover`. Use the variables.
- Status chips (soft ground, ink text): Approved `#E6F5EC` / `#1B653B` = `--green-soft` / `--green-ink` · Review `#FFF4D9` / `#774F00` = `--amber-soft` / `--amber-ink` · Development `#F2EBFB` / `#5B2A9E` = `--violet-soft` / `--violet-ink` · Inbox `#F1F1F1` / `#4A4A4A` = `--chip` / `--ink-3`.
- Lane and stage dot colors on the artboards (`#4A4A4A`, `#6D3FC8`, `#8A5A00`, `#1B7A3E`, `#B07A00`, `#8A8A8A`, `#2F5FD0`) are samples. Use the lane's own `color` from the lane model (`toneColor(lane.tone)`), as the board already does.
- Brand dot colors (`#E8357A`, `#666666`) are samples. Use `BCOL[brand]`.
- Cover notice: `#FFF4D9` ground, `#774F00` text, `#F0D9A0` border. Existing `CoverNotice`; unchanged.
- No existing token: none needed. `#141414`, `#FF4D94`, `#C8C8C8` and the `rgba(10,11,13,0.72)` tag on dark covers belong to the stand-in covers and the existing overlay `OriginTag`.
- Type: UI text is `var(--font-main)` (Inter on the artboards). Page title and lane counts are `var(--font-title)` (Montserrat 900). Anton is stand-in cover type only: do not add it. Sizes used: 11, 12, 13, 14, 15, 16, 18 (collapsed lane count), 32 (h1), 40 (lane count). Weights 400, 500, 600, 700, 800, 900 (title font only).
- Radii: 20 app shell · 16 lanes, list frame, IG panel · 14 Grid cover, Reels card · 12 board card, Quick add bar, header buttons, cover notice · 10 toolbar controls, inputs, nav items · 8 small buttons · 7 view tabs, stage tabs, status chips, IG brand chips · 6 score chip, IG tile chip · 999 origin pills, count badges.
- Spacing: page content column gap 16 · two toolbar rows 10 apart · control gap 8 · Grid gap 28 (row) by 24 (column) · Reels gap 12 · IG tile gap 3 · board lane gap 10 · card padding 14 (board), 12 (reel body).
- Control heights: header actions 44 · toolbar controls, search, Quick add inputs and button 40 · view tabs and stage tabs 32 inside a 3px-padded 1px-bordered group (40 total) · IG brand chips 30 · "Generate cover" on a reel tile 32 · status chip 24 · score chip 22.

## Component inventory

### LayoutSwitch (view switch)
- Purpose: pick one of five layouts.
- Appears in: every artboard, first item of toolbar row 1.
- Anatomy: a bordered group (1px `--border`, radius 10, padding 3, gap 2, `--surface` ground) holding five options. Each option: 16px stroke icon, 7px gap, label 13px/600, height 32, padding 0 12, radius 7.
- Props or variants: `layouts` (5 entries from `tb.layouts`), `labels` (true at toolbar level 0 and 1).
- States: default `--ink-3` text on transparent · active `--inv` ground with `--inv-ink` text, `aria-pressed="true"` · hover `--hover` ground · focus-visible 2px `--ink` outline (existing `.fb-seg:focus-visible` rule) · icon-only when the toolbar is tight (labels hidden, `aria-label` and `title` keep the name).
- Built from: `LayoutSwitch` in `IdeasBoard.jsx`. Today it renders icons only at 28px; change it to labeled 32px options and add two icons to the `I` map: `reels` (a vertical rounded rectangle: `<rect x="6" y="2.5" width="12" height="19" rx="2.5">`) and `ig` (3×3 grid: `<rect x="3" y="3" width="18" height="18" rx="2">` plus `M3 9h18M3 15h18M9 3v18M15 3v18`). The existing key mapping `gallery → grid` icon stays.
- On the canvas the options are links between artboards. In the app they are buttons that call `layout.pick`. No navigation.
- Reference: screenshots/Reels.png (toolbar row 1, left), html/Reels.html (search `aria-label="View"`).

### IdeasToolbar (two rows)
- Purpose: browse controls.
- Appears in: every artboard, under the page header.
- Anatomy: row 1, left to right: LayoutSwitch, search (flex 1 1 200px, min 160), Filters, Sort, Display. Row 2: stage tabs group, saved view menu ("All ideas"), then "Review historical handoffs" pushed right with `margin-left: auto`. Rows are 10px apart and both wrap.
- States: all existing (active filter count badge, sort direction arrow, open popovers). Unchanged.
- Built from: `IdeasToolbar` in `IdeasBoard.jsx`. Today it is one row with status tabs first and the layout switch last. Move `LayoutSwitch` to the front of row 1, move `StatusTabs` and the views menu to a second row, and place the `HistoricalHandoffs` link ("Review historical handoffs") at row 2's right end; anything it expands still opens below the toolbar as today. Control heights go from 36 to 40.
- Reference: screenshots/Main.png, html/Main.html (search `aria-label="Browse ideas"`).

### QuickAdd
- Purpose: create an idea from three fields without the modal.
- Appears in: every artboard, between the toolbar and the cover notice.
- Anatomy: a bar (1px `--border`, radius 12, `--surface-2` ground, padding 8, gap 8, wraps). Left to right: label (16px bulb icon + "Quick add", 13px/700 `--ink`), title input (flex 2 1 200px, placeholder "New idea title"), reference link input (flex 1.4 1 180px, 16px link icon inside at left 12, text padding-left 36, placeholder "Reference link"), hook input (flex 2 1 200px, placeholder "Hook"), "Add idea" button (plus icon, 13px/600, `--surface` ground, 1px `--border-strong`, radius 10). Inputs: height 40, 1px `--border`, radius 10, `--surface`, 14px, padding 0 12, min-width 160.
- Props or variants: none.
- States: default as drawn · input focus: existing `.fb-field:focus-within` treatment (`--ink` border and inset ring) · Add idea disabled while the title is empty (opacity 0.45, `cursor: default`, the pattern the toolbar's "Save as view" button uses) · busy while `A.createIdea` runs (button disabled, label stays) · error: one line under the bar in `--red-ink`, 13px, with the message from the rejected promise · success: fields clear, focus returns to the title input, toast `Created "<title>".`
- Behaviour: Enter in any of the three fields submits. A URL pasted into the title field moves to the reference link field, the same rule the New idea modal applies (`ni.link`). See Open questions 2 for the brand.
- Built from: new markup in `StudioView.jsx` using `Field`/`Button`/`Icon` from `Prims.jsx`; new state keys `qaTitle`, `qaLink`, `qaHook`, `qaBusy`, `qaErr`; submit through `A.createIdea({ title, brandId, type: TYPES[0], body: [], hook, coverMode: 'hook', highlight: rules.cover.highlight, hookPos: rules.cover.hook_position, titleOptions: [], thumbnailBrief: '', refs: link ? [link] : [] })`, the same input shape `create()` builds for quick mode.
- Reference: screenshots/Grid.png (bar under the stage tabs), html/Grid.html (search `aria-label="Quick add"`).

### Cover (banner sizes)
- Purpose: one idea's cover at the ratio of the layout.
- Appears in: board cards (3:1, existing), Grid (16:9), Reels (9:16), IG Grid (3:4), list rows (mini, existing).
- Anatomy: the image fills the box with `background-size: cover` and `background-position` from `focal`. Overlays sit inside 8 to 10px from the corners.
- Props or variants: add three sizes to `banner()`'s `box`, `base` and `lines` maps:
  - `wide`: `aspect-ratio: 16 / 9; border-radius: 14px;` (Grid). Replaces `card` for the gallery; `preview`, `board`, `mini`, `detail`, `edit` are unchanged.
  - `reel`: `aspect-ratio: 9 / 16;` no radius (the card clips it).
  - `tile`: `aspect-ratio: 3 / 4;` no radius.
- States: with image · no cover (see NoCoverTile) · archived: existing grayscale and 0.7 opacity · research thumbnail stand-in when no cover exists: existing `evidence` rule in `banner()`, keep it.
- Built from: `banner()` and `Hook`.
- Reference: screenshots/Reels.png, screenshots/IGGrid.png.

### NoCoverTile
- Purpose: show an idea that has no cover (`!i.coverPath`) in Grid, Reels and IG Grid.
- Anatomy: `--chip` ground (`--chip-2` in IG Grid), the hook vertically centered and left aligned with side padding of 8% of the tile width, origin pill top-left on a `--surface` ground with 1px `--border`. Grid and IG Grid add a "NO COVER" label bottom-left (11px/700, uppercase, letter-spacing 0.06em, `--muted`). Reels adds a "Generate cover" button across the bottom instead (left 8, right 8, bottom 8, height 32, `--surface`, 1px `--border-3`, radius 8, 12px/600).
- States: hook set: hook text in `--ink` · no hook: the text "No hook yet" in `--muted` (the existing fallback string).
- Built from: `banner()` in hook mode with the neutral ground. See Open questions 3 and 9.
- Reference: screenshots/Reels.png (sixth card, and row 2), html/Reels.html (search `Generate cover`).

### GridCard
- Purpose: one idea in Grid view.
- Anatomy: cover 16:9 (radius 14) with the origin pill top-left (10px inset) and a stage badge top-right (height 24, radius 7, 12px/700, `--surface` ground at 94% on images, `--ink` text). Under it, 12px below: owner avatar 32px circle (`--chip-2`, initials 12px/700), then title 15px/20px/600 `--ink` and a meta line 13px `--muted` (brand dot + brand name in `--ink-3`, then sources or top stat), then the score chip at the right when a score exists.
- Props or variants: same view model as today's gallery card (`V.ids.cards`).
- States: hover: existing `.fb-yt` lift on the thumb and the `.fb-yt-acts` action buttons · selected: existing `.fb-ysel-on` outline · checkbox: existing `.fb-ysel`.
- Built from: the existing gallery card markup in `StudioView.jsx` (`fb-ycard`). Changes: `thumbStyle` uses the `wide` banner, the grid becomes `repeat(auto-fill, minmax(min(260px, 100%), 1fr))` with `gap: 28px 24px` (was minmax 300, gap 32/24), the top-right badge shows the stage name, and the avatar shows the owner's initials at 32px (was brand initials at 40px).
- Reference: screenshots/Grid.png, html/Grid.html.

### ReelCard
- Purpose: one idea in Reels view.
- Anatomy: card (1px `--border`, radius 14, `--surface`, overflow hidden). Top: cover 9:16 with the origin pill top-left (8px inset). Body (padding 12, gap 8, column): title 14px/19px/600, a row with the stage chip, then a footer pinned to the bottom (`margin-top: auto`): brand dot + brand name 12px/600 `--ink-3` (truncates) and owner avatar 24px.
- States: hover: border `--border-strong` (the `.fb-card:hover` rule) · selected and checkbox: same as GridCard, see Open questions 8 · no cover: NoCoverTile with "Generate cover".
- Built from: new markup beside the gallery branch in `StudioView.jsx`, same `cards` view model plus a `reelStyle` from `banner(b, 'reel')`.
- Reference: screenshots/Reels.png, html/Reels.html.

### StageChip
- Purpose: stage name with a dot.
- Appears in: Reels cards, List rows, IG tiles (compact variant).
- Anatomy: height 24, padding 0 9, radius 7, 12px/700, 7px dot + 6px gap + label. Colors under Design tokens. IG variant: height 22, radius 6, 11px/700, `--surface` ground at 94%, `--ink` text, 8px square dot (radius 2), text "`<position>` · `<stage>`".
- Built from: new small helper next to `OriginTag`; colors from the lane model.

### IgGrid
- Purpose: preview how idea covers will sit on an Instagram profile grid.
- Appears in: IGGrid artboard only.
- Anatomy: a centered panel (`align-self: center; width: 100%; max-width: 720px`, 1px `--border`, radius 16, `--surface-2`, padding 12, gap 12, column):
  1. Header row: "Profile grid preview" (14px/700) and brand chips at the right (All brands plus one per brand; height 30, radius 7, 12px/600; active `--inv` / `--inv-ink`, others `--surface` with 1px `--border` and `--ink-3` text).
  2. Legend row (12px `--muted`): 10px squares (radius 3) for "Approved, posts next", "Review", "Development", "Inbox", then a count at the right: "`<n>` ideas · `<m>` need a cover".
  3. Tile grid: `grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 3px`. Always three columns.
  4. Footer note (12px `--muted`, centered, 1px `--line-4` rule above): "Approved first, then review, development and inbox. Tiles crop to 3:4 like the profile. Upload covers at 1080×1350 (4:5) or 1080×1440 (3:4)."
- Tile: 3:4, no radius, cover image or NoCoverTile, StageChip (IG variant) top-left at 8px.
- Open slot: when the tile count is not a multiple of 3, fill the last row with dashed tiles (1.5px dashed `--border-strong`, `--surface`, "Open slot" 12px/600 `--muted`, centered).
- States: empty (no ideas after filters): the existing "No ideas match this search. Try fewer keywords or adjust your filters." line in place of the panel · tile hover and click: opens the idea dialog (`open(i)`), same as a card.
- Built from: new markup in `StudioView.jsx`; tiles from the same filtered idea list as the other layouts.
- Reference: screenshots/IGGrid.png, html/IGGrid.html (search `Instagram grid preview`).

### List table (existing, one change)
- The artboard shows seven columns: Idea (thumb + title + hook line), Brand, Stage, Origin, Score, Owner, Sources. That is a sample of the existing table, which keeps all its columns and its Display toggles.
- Change: add an Origin column after Stage (pencil icon + "Manual" in `--ink-3`, spark icon + "AI-generated" in `--violet-ink`, 13px/600), from `originOf(i)`, with a Display toggle like the other columns.
- The 80px 16:9 thumb on the artboard is a sample. Keep the existing `mini` banner unless told otherwise.
- Reference: screenshots/List.png, html/List.html.

### Board (existing, no change)
- Lanes, cards, On Hold strip and Add column on Main.png are the board as it exists in the repo. Only the toolbar and Quick add above it change. Do not restyle lanes or cards.

## Screen by screen

### Board (Main)
- Layout: page header, toolbar row 1, toolbar row 2, Quick add, cover notice, then the lanes row filling the rest.
- Content: unchanged board.
- Behaviour: unchanged.
- Data needed: unchanged.
- Edge states: unchanged.

### Grid
- Layout: same top, then an auto-fill grid, four columns at 1283px content width (each about 303px, cover about 170px tall).
- Content: `shown` ideas in the active sort. Sample order on the artboard: the scored idea first, then by stage.
- Behaviour: card click opens the idea dialog. Checkbox, marquee selection and the bulk bar as today.
- Data needed: per idea `id`, `title`, `brand`, `status` (stage), `ownerId`/`owner`, `score`, `coverUrl`, `coverThumb`, `coverPath`, `coverMode`, `focal`, `hook`, `highlight`, `hookPos`, origin (derived, `originOf(i)`), sources count (derived, `sourcesOf(i)`), top stat such as "346K views" (derived, `topStat(i)`).
- Edge states: no cover: NoCoverTile. No ideas: existing empty text. Filtered to nothing: existing line.

### Reels
- Layout: same top, then `grid-template-columns: repeat(auto-fill, minmax(min(190px, 100%), 1fr)); gap: 12px`. Six columns at 1283px (each about 204px, cover about 362px tall). Never more than six: cap the column count at six when the content column is wider than about 1400px (for example `max-width` on the grid, or a column count computed from width).
- Content: every idea in the current filter and sort, one card each.
- Behaviour: card click opens the idea dialog. "Generate cover" on a no-cover card: see Open questions 9.
- Data needed: same fields as Grid.
- Edge states: as Grid.

### List
- Layout: same top, then the existing table in its 16px-radius frame.
- Content and behaviour: unchanged apart from the Origin column.
- Data needed: unchanged plus origin (derived).

### IG Grid
- Layout: same top, then the centered 720px panel. Space left and right of it stays empty.
- Content: ideas that are on the board (`onBoard(i)`: not archived, not parked), filtered by the page's filters and by the panel's brand chip. Order: Approved lane first, then Ready for Review, In Development, Idea Inbox; inside a lane, the active sort. Position numbers run 1..n in that order; position 1 is the top-left tile.
- Behaviour: brand chips filter the panel only (new state key `igBrand`, default: the page's brand filter when it names one brand, otherwise All brands). Tile click opens the idea dialog. No drag reorder, no upload, no Instagram or Buffer data in this build.
- Data needed: same fields as Grid, plus lane order.
- Edge states: no cover: NoCoverTile. Row not full: Open slot tiles.

## Interactions and motion
The canvas adds no motion. Keep what exists: the Grid thumb lift (`.fb-yt-thumb`, 0.18s ease, off under reduced motion), popover behaviour, toast. Switching layout is instant and keeps search, filters, stage tab, saved view, sort and selection. Scroll position resets to the top of the list on switch.

## Responsive rules
The canvas has no phone artboards. These rules come from the artboard markup and the existing page:
- Both toolbar rows and the Quick add bar wrap (`flex-wrap: wrap`); inputs keep a 160px minimum.
- Keep `useLevel`: when row 1 overflows, drop the view switch labels to icons first (level 1), then follow the existing levels (Sort and Display move into the More menu, then status and saved view). The More menu's Layout section already renders `LayoutSwitch` with labels; it now lists five.
- Grid: column count follows `minmax(min(260px, 100%), 1fr)`. Reels: `minmax(min(190px, 100%), 1fr)`, capped at six. IG Grid: always three columns, panel `max-width: 720px`, full width below that.
- Under 720px the sidebar is hidden and page gutters drop to 16px (existing rules in `app/globals.css`). The phone build of this page (`components/studio/mobile/Ideas.jsx`) is out of scope: do not change it.

## Accessibility requirements
- View switch: a `role="group"` with `aria-label="Layout"`; each option a `<button>` with `aria-pressed`; icon-only state keeps `aria-label`.
- Quick add: `role="group"` with `aria-label="Quick add"`; each input has a `<label>` (visually hidden) with the same text as its placeholder; errors are announced through `role="alert"`; the disabled Add idea button uses the `disabled` attribute.
- Covers that are images get `role="img"` and an `aria-label` of "Cover: `<hook or title>`"; list thumbs are `aria-hidden`.
- IG tiles are buttons (or contain one) with the name "Post `<position>`, `<stage>`. `<title>`".
- IG brand chips: `<button aria-pressed>` inside `role="group" aria-label="Brand"`.
- Every card title stays reachable by keyboard and opens the dialog on Enter, as the gallery card does today.
- Text contrast at least 4.5:1 (3:1 from 24px). `--faint` is for dots only.
- Stage is never shown by color alone: every chip and tile carries the stage name.
- Focus-visible outline on every new control (existing global rule covers `button`, `a`, `input`).

## Open questions and assumptions
1. IG tile ratio. The design uses 3:4, which is how the Instagram profile grid crops and what the ZZMEDIA planning page uses. The owner first asked for "3:5". Assumption: 3:4, held in one constant so it can change to `4 / 5` or `3 / 5` in one place. If wrong: change the constant and the footer note.
2. Quick add brand. An idea needs a brand, and the bar has no brand field. Assumption: use the page's brand filter when it names one brand; use the user's only brand when they are authorized for exactly one; otherwise "Add idea" opens the New idea modal through `openNew({ title, hook, link })` so the brand is chosen there. If wrong: add a brand select to the bar.
3. No-cover look. Today a no-cover idea shows a brand-colored hook banner. The design shows a neutral tile with a "NO COVER" label in Grid, Reels and IG Grid. Assumption: follow the design in these three layouts; board cards and the New idea preview keep the current behaviour. If wrong: keep `banner()`'s brand-color hook mode and only add the label.
4. Grid cover ratio. The design moves the gallery cover from the 3:1 strip to 16:9. Assumption: intended. The New idea preview and the board stay 3:1.
5. Grid card details. The design shows the stage name in the top-right badge and the owner's initials in the avatar; today the badge shows score or top stat and the avatar shows brand initials. Assumption: follow the design. Priority pill, "Research" pill and recommendation chip are not drawn; keep them behind their existing Display toggles.
6. Reels scope. Assumption: Reels shows every idea in the current filter, whatever its format. If only short-form formats should appear, add a default Format filter.
7. IG Grid scope. Assumption: ideas only, ordered by stage then sort, no drag reorder, no live or scheduled posts. Live posts would need an Instagram or Buffer source that this spec does not define.
8. Selection in the new layouts. Assumption: Reels supports the checkbox, marquee and bulk bar exactly like Grid; IG Grid has no selection.
9. "Generate cover" on one reel. `A.backfillCovers()` fills every missing cover; no single-idea action was found by name. Assumption: look in `lib/ideas/cover.ts` and `app/api/ideas/cover` for a single-idea path and use it; if there is none, the button opens the idea dialog on its cover editor. Do not add a new API route without asking.
10. Preference storage. Assumption: `ideaLayout` is free-form in the saved prefs, so `'reels'` and `'ig'` need no migration. Check `savePrefs` in `lib/studio/actions.js` and any server-side validation before relying on it.
11. Display popover in the new layouts. Assumption: Reels and IG Grid use the same fields panel as Grid, with only brand, stage, owner and origin having an effect.
12. Dark theme. The canvas shows the light theme only. Assumption: using the variables listed under Design tokens is enough; check each new piece in dark before calling a phase done.
13. Sample values. Counts ("All 11", "5 ideas have no cover", "11 ideas · 5 need a cover") come from the 11 sample ideas. Compute them.

## Build order
1. Phase 1 · View switch, two-row toolbar and Reels with real data. Extend the layout allowlist and `LAYOUTS`, relabel `LayoutSwitch`, split `IdeasToolbar` into two rows, add the `reel` banner size and the Reels grid with ReelCard and NoCoverTile. Done when: at 1600 wide the page matches screenshots/Reels.png in structure with live ideas, real cover images fill the 9:16 tiles using their focal point, switching between Board, Grid, List and Reels keeps the search text and active filters, and the chosen layout survives a reload.
2. Phase 2 · Grid at 16:9. `wide` banner size, four-across grid, stage badge, owner avatar, NoCoverTile. Done when: screenshots/Grid.png matches at 1600, selection and the bulk bar still work, and the New idea preview is still 3:1.
3. Phase 3 · Quick add. Bar, state, submit, brand rule from Open questions 2, error and busy states. Done when: typing a title and pressing Enter creates an idea that appears in the Inbox lane without a page reload, the three fields clear, and an empty title leaves the button disabled.
4. Phase 4 · IG Grid. Panel, brand chips, legend, tiles in stage order, open slots. Done when: screenshots/IGGrid.png matches at 1600, the tile count equals the on-board ideas after filters, the first tiles are the Approved lane, and picking a brand chip narrows the tiles and the count line together.
5. Phase 5 · List Origin column, overflow levels, dark theme and keyboard pass. Done when: the Origin column can be toggled in Display, row 1 of the toolbar never clips at 1024, 1280, 1600 and 1920, every new piece reads correctly in dark, and every new control works without a mouse.
