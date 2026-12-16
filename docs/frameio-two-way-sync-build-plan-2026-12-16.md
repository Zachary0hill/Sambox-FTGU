# Frame.io two-way sync: build plan (2026-12-16)

Goal: a project on the Projects page and its review in Frame.io always show the same **status** and the same
**links**, whichever side someone changes.

## What already exists (built 2026-11-30, never connected)

| Piece | Where | Does |
|---|---|---|
| Link a project | Project drawer > Review row, `public.set_frame_link` | Paste a Frame.io project, folder or file link; ids stored on `projects.frame_project_id` / `frame_asset_id`, link in `project_edits.review_url` |
| Webhook | `app/api/webhooks/frame/route.ts` | Signed `file.upload.completed`, `file.versioned`, `metadata.value.updated` events |
| Apply | `public.apply_frame_event` (migration `20261130000400_frame_sync.sql`) | New upload/version = In Review + draft v+1; Frame.io Status field = Edit Status via `app.frame_status_map`; activity log, notifications, emails, automations |
| Ledger | `public.frame_sync_events` | One row per event and its outcome (`updated`, `unlinked`, `unmapped`, ...) |
| Connect | Workspace Settings > Integrations > Frame.io, `lib/integrations/providers/frame.ts` | Adobe IMS token minting and refresh; **Sync** registers the webhook |

So today the sync is **one-way (Frame.io → board)**, needs a link **pasted per project**, and the production
connection is **disconnected** (Nov 30 dev-notes audit).

## Gaps against "in sync on both sides"

1. **Board → Frame.io does not exist.** Setting *Needs Revision* on the board (as in the Post Production screenshot)
   leaves Frame.io on *Needs Review*.
2. **Status words don't line up.** Board Edit Status: Assigned, Editing, In Review, Needs Revision, Approved.
   The Frame.io Status field in use shows Needs Review and Approved. The database only lets the Frame.io label
   **Changes Requested** map to Needs Revision, so a "Needs Revision" option in Frame.io would be ignored.
3. **Links are pasted by hand, one per project**, and the current Frame.io layout works against it: one flat
   `In Edits` folder with 311 assets, and new cuts uploaded as separate files (`JXS-RLS6_v2.mp4`, `_v3.mp4`) instead
   of version stacks. A project linked to the v2 file never hears about v3 (the event lands as `unlinked`).
4. **The board's URL column is `link_url`**, a separate hand-typed field. The Frame.io link only shows in the drawer,
   so the two can disagree. There is no client-facing share link.
5. **Webhook only, no repair.** Frame.io retries twice and only on 5xx/timeouts; a missed event is drift until the
   next change. There is no backfill for the existing 311 assets.
6. **No way back.** Nothing in Frame.io says which board project or job code a file belongs to.

## What to build

### Phase 0: connect what exists (setup, no code)
- Create an Adobe Developer Console project with the Frame.io API. Use a Server-to-Server credential if the Frame.io
  account is managed in Adobe Admin Console, otherwise an OAuth Web App credential (client ID, secret, refresh token).
- Paste it in Settings > Integrations > Frame.io with the Account ID and Workspace ID; `APP_BASE_URL` must be the
  public https URL; press **Sync** to register the webhook.
- Link one project and run the live acceptance from the Nov 30 audit: one new version, a comment, Changes Requested,
  Approved.

### Phase 1: one status vocabulary, both directions

**Built 2026-12-16** (not yet deployed): `supabase/migrations/20261216000200_frame_status_push.sql` (queue, trigger, claim/finish, echo check, per-minute schedule), `lib/integrations/providers/frame-push.ts`, `app/api/integrations/frame/push/route.ts`, echo check and post-upload push in `app/api/webhooks/frame/route.ts`, Sync readiness report in `frame.ts`. Tests: `tests/frame-push-db.sql`, `tests/frame-sync.test.cjs`. Before it works, the Frame.io Status field needs the options In Progress, Needs Review, Changes Requested and Approved; Settings > Integrations > Frame.io > Sync lists any that are missing.
**Frame.io side (settings, no code):** set the account-level Status field's options to match the board:

| Board Edit Status | Frame.io Status option |
|---|---|
| Assigned | (no file yet: nothing written) |
| Editing | In Progress |
| In Review | Needs Review |
| Needs Revision | Changes Requested |
| Approved | Approved |

**Board → Frame.io push (new code):**
- `frame_outbox` table (workspace, project, kind, payload, attempts, last_error, done_at), filled by an
  `after update of edit_status` trigger on `project_edits`. `apply_frame_event` sets a transaction flag so changes that
  came *from* Frame.io are not queued back.
- On connect, read `GET /v4/accounts/{account}/metadata/field_definitions` and store the Status field id and each
  option's id in `integrations.config` (writes need ids, not labels). Re-read on **Sync**.
- A drain step (run with `after()` from the board action, and on a schedule) calls
  `PATCH /v4/accounts/{account}/projects/{project}/metadata/values` with `file_ids` and the option id. That endpoint
  allows **10 calls a minute per user**, so group pending pushes by target value and send several files per call.
- Which file gets the status: the linked file, the head version of a linked version stack, or for a folder link the
  newest file in that folder.
- Echo guard: store the Frame.io user id behind the credential; webhook events by that user are logged and skipped.
- Conflicts: last change wins. Both sides' changes are already in `activity_log` / `frame_sync_events`; add a
  `direction` column to the ledger so Settings shows pushes and pulls together.

### Phase 2: links created for you, and the same link everywhere
- **Folder per project.** Settings gets a "New project folders go in" Frame.io folder (e.g. `Portal 2 LF Video Edits /
  In Edits`). When a project enters Post Production or gets an editor, the server calls
  `POST /v4/accounts/{account}/folders/{root}/folders` named `<JOB CODE> <Title>` and links the project to it. Every
  upload in that folder, `_v2`, `_v3` or a real version stack, lands on the right project with no paste and no
  filename rules. (Limit: 3 calls a second.)
- **Share link.** When the edit first reaches In Review, create one share for that folder with
  `POST /v4/accounts/{account}/projects/{project}/shares` (`type: asset`, `asset_ids: [folder]`, commenting on, show all
  versions) and store `frame_share_id` and `short_url`. The board's URL column shows the Frame.io link (team) with the
  share link one click away (client); `link_url` goes back to meaning the published post.
- **Link back from Frame.io.** Add two Frame.io metadata fields, *Job code* and *Dashboard* (URL to the project), and
  write them with the same metadata call when a project is linked, so anyone in Frame.io can jump to the board.

### Phase 3: backlog and repair
- **Unmatched uploads tray.** `frame_sync_events` already records `unlinked` uploads. Show them in Settings > Frame.io
  (and as a count on Projects) with a suggested project from job code or title similarity; one click links. This is
  how the existing flat `In Edits` folder gets matched.
- **Reconcile job.** Every 15 minutes and on **Sync**: for each linked project read the current Frame.io Status
  (`GET .../files/{id}/metadata`, 100 calls a minute) and compare with the board; fix whichever side is older and log
  it. This covers missed webhooks and anything changed while disconnected.
- **Health in Settings.** Last event received, last push, pushes failing, unmatched uploads, drift fixed today.

### Phase 4 (optional): review notes on the board
- Subscribe to `comment.created` / `comment.completed`; show open-note count and the latest notes in the drawer, and
  "all notes resolved" as an automation trigger. `GET /v4/accounts/{account}/files/{file}/comments` for backfill.

## Database changes (one migration per phase)
- `projects`: `frame_share_id`, `frame_share_url`, `frame_view_url` (Phase 2).
- `frame_outbox` (Phase 1); `frame_sync_events.direction` (Phase 1).
- `integrations.config` for Frame.io: `statusFieldId`, `statusOptions`, `frameUserId`, `rootFolderId`,
  `jobCodeFieldId`, `dashboardFieldId`.

## Decisions needed
1. Move to a folder per project going forward, or keep the flat `In Edits` folder and match by filename?
2. Should Frame.io **Approved** also move the project's main Status (Editing → the next stage), or only Edit Status?
3. Do clients review through share links, or only the team inside Frame.io?
4. Is the Frame.io account under Adobe Admin Console (Server-to-Server credential) or a standalone team (OAuth)?

## Docs used
- Metadata bulk update: https://developer.frame.io/platform/v4/api-reference/metadata/bulk-update
- Field definitions: https://developer.frame.io/platform/v4/api-reference/metadata-fields/metadata-field-definitions-index
- Create folder: https://developer.frame.io/platform/v4/api-reference/folders/create
- Create share: https://developer.frame.io/platform/v4/api-reference/shares/create
- List comments: https://developer.frame.io/platform/v4/api-reference/comments/index
- Webhook events: https://developer.frame.io/platform/v4/docs/guides/webhooks
