# Filmed content intake, payables and studio agent: build plan

December 16, 2026. Covers five open Dev Notes from John. Based on a read of the code and migrations at `f13b02a` plus the uncommitted working tree. The live database, the live site and the notes themselves were not opened.

## Summary

| John's note | What exists today | Phase |
| --- | --- | --- |
| Track approved videos as videos to pay: project, editor, amount, reconciled monthly | **Built but not committed.** Finance > Videos to pay | 0 |
| Mass move ideas to production without the approval process | Missing. The bulk bar stops at Ready, and approval handles one idea at a time | 1 |
| Batch upload filmed content to the project board instead of Ideas | Missing. Import only creates ideas | 2 and 3 |
| Bulk import needs fewer selections, a content type and one editing deadline | Import has no type or deadline, and asks for client, hook, content and references on every card | 2 |
| Local AI that files footage and manages the board | Missing. No outside program can create or update a project today | 4 and 5 |

Order: ship what is built, then Phase 1 (John's "at the least, to start"), then Phase 2 (the everyday flow). Phases 3 to 5 each stand alone after that.

## Decisions to confirm

The plan assumes the recommended answer for each.

| # | Question | Recommendation |
| --- | --- | --- |
| D1 | Who can skip idea approval? | Super Admins, and Managers who hold both `ideas:approve` and `projects:create`. They can already approve, so this removes steps without widening access. |
| D2 | Does skipping approval also skip the Rules checklist (for example "Notes written")? | Yes, for this action only. The confirmation lists ideas with missing notes. The normal board flow keeps its gates. |
| D3 | Where does filmed content land? | The first Post Production status (Editing in the default setup). Unfilmed ideas go to the first In Production status, as they do now. |
| D4 | Is an editor required on import? | Optional, with a warning. A video approved with no editor shows in Videos to pay as "No editor credited" and cannot be priced. |
| D5 | Mac Studio or MacBook, and how much memory? | Ask John. The note says "macbook studio". It decides which local models are practical. |

## Phase 0: ship Videos to pay

**Built in the working tree:** one list per month, grouped by editor, with project, amount and pay state. It includes balance due, earlier months still open, CSV export and a button that records a payout. A video enters when its Editor Status becomes Approved. No money moves.

1. Commit in separate pieces: payables, the Ideas views redesign, the phone layouts. They share `StudioView.jsx`, `vals.js` and `vals-ideas.js`, which Phases 1 and 2 also edit, so this comes first.
2. Add `tests/editor-payables-db.sql` to `.github/workflows/dashboard-checks.yml`. CI does not run it today. It uses the same bootstrap data CI already loads.
3. Apply `20261214000100_editor_payables.sql`, then deploy.
4. Confirm December terms for each editor (included videos, retainer, overage rate, content type). Without terms, videos are listed but have no amount.

**Tell John:** videos approved before the editor ledger was installed have no recorded approval date, so they do not appear.

**Done when:** John approves a test video, sees it under the right editor, records a payout, and the balance drops by that amount.

## Phase 1: send ideas to production in bulk

**Experience.** Select ideas in Grid, Reels or List and choose **Send to production**. One small dialog applies to all of them:

- Stage: Needs filming, or Already filmed
- Content type (required)
- Edit deadline (optional)
- Editor (optional)

The button reads "Create 6 projects". The result links to the new projects on the board. Ideas that cannot go are named with the reason, such as a sponsor brand with no linked account.

**Build**

- Migration: extend `app.idea_project_handoff` with optional status, content type and "skip review" inputs. Keeping one function means bulk projects get the same brief, script package, client, sponsor and job number as single approvals.
- Skipping the gate needs no change to the gate itself. `app.gate_idea_stage` already ignores an idea that is archived in the same write, and the handoff archives it anyway. Today it uses two writes so the gate runs; the bulk path uses one.
- New `send_ideas_to_production(workspace, request, ideas, status, type, edit_due, editor)`. Up to 50 ideas, all or nothing, with a saved receipt (`app.prior_board_write`) so a retry cannot create duplicates. It checks D1 permissions, and `edits:edit` when a deadline or editor is set.
- After the write, copy covers through the existing `/api/ideas/approve` retry path, only for ideas that have one.
- UI: action in `IdeaBulkBar` (`StudioView.jsx`), logic beside `bulkMove` (`lib/studio/vals-ideas.js:1534`), call in `lib/studio/actions.js`.

**Also fixes:** an idea with no format becomes a "YouTube Video" with a `Y` job number. Imported shorts hit this now, because import never sets a format. Choosing the type in the dialog corrects it.

**Check during the build:** archiving in one write may change which "idea moves to Approved" workflows run. Decide whether bulk sends should trigger them and cover it with a test.

**Done when:** the six POD HUT ideas in John's screenshot go from Inbox to the board in one action with the right type, deadline and job numbers, and pressing the button twice still gives six projects.

## Phase 2: import filmed content straight to the board

**Experience.** Projects gets an **Import videos** button. The Ideas importer gets the same choice: "Ideas inbox" or "Project board (already filmed)".

1. Paste titles (one per line), paste from a spreadsheet, or upload the same document types as today.
2. Set the batch once: client, content type, edit deadline, editor, status. Deadline has quick picks such as "In 5 days".
3. Review one compact table: title, description, type, deadline. Any row can override the batch. Hook, references and thumbnail direction sit behind "More" and are kept if the document had them.
4. Create.

John's example, uploaded on the 10th and all due the 15th, becomes one date choice.

**Build**

- Parser (`lib/ideas/import-document.js`): add `type` and `deadline` columns and labels to the existing parser. Accept `2026-12-15` and `12/15/2026`; flag anything else on its row.
- UI: split `IdeaImport.jsx` into the input step and a shared review table, so both destinations get the shorter form.
- New `import_board_projects(workspace, request, rows)`: up to 100 rows, all or nothing, same receipt pattern. Job numbers come from `app.next_job_code` in the database, so two people importing together cannot collide.
- Only statuses before approval are offered. Importing as Approved would create a billing entry dated today.
- Extend the Projects bulk bar, which has only Duplicate, Archive and Delete, with **Set deadline**, **Assign editor** and **Set status**. This covers videos already on the board.
- Assigning 20 videos currently queues 20 "assigned" emails. Send one summary per editor for each batch.

**Done when:** John pastes 10 titles, picks client, Shortform and the 15th, and gets 10 projects in Editing with deadlines set. An unchanged retry creates nothing new, and the editor gets one email.

## Phase 3: drop footage files

**Experience.** Drop video files into Import videos. Each file becomes a row with a title taken from its filename. The projects are created first, then each file uploads to its project as raw footage.

**Build**

- Reuse the resumable uploader in `lib/studio/uploads.js`, running two or three files at once, with one progress panel and retry per file.
- If an upload fails, the project stays and shows "Footage missing" with a Retry button.
- Add a footage link field per row for Drive, Dropbox or Frame.io. The app limit is 1 GB per file and the tab must stay open, so long-form should normally use a link.

**Check first:** the Supabase storage plan's file size limit, and the storage and bandwidth cost of John's usual monthly footage.

**Done when:** 10 shorts upload in one drop, one is interrupted and retried, and every file opens from the right project.

## Phase 4: give a local agent safe board access

John marked the local AI as not a high priority. This phase is small and useful even without a model, since any script on his Mac could use it.

**Approach.** Add a normal workspace member called "Studio Agent" with a limited Manager role. It signs in like a person, so existing permissions, activity history and the Phase 2 import function all apply. This avoids building a second permission system. The current webhook cannot do the job: it can start a workflow, but it cannot create a project.

- Allow: view projects, create projects, edit status and deadlines, add files.
- Deny: approve ideas or edits, delete, finance, users, settings.
- Keep its sign-in in the macOS Keychain. Suspending the member cuts off access.
- Ship a small command-line client: `list`, `import`, `attach`, `set-status`. Each command supports a dry run.

**Check first:** editing edit status may also permit setting Approved. Add a database rule that blocks the agent from approving, because approval creates money owed.

**Done when:** a script on John's Mac creates a project and attaches a file, the history shows Studio Agent, and tests show it cannot approve, delete or read Finance.

## Phase 5: local footage assistant on John's Mac

| Step | What it does | Uses AI |
| --- | --- | --- |
| 5a. File | Watches an Incoming folder, waits for copying to finish, then copies footage into `Client / Month / Job number - Title` and verifies each copy | No |
| 5b. Understand | Transcribes locally, then drafts a title, description and content type | Yes, on the Mac |
| 5c. Match | Attaches footage to an existing project by job number or script, or proposes a new one | Yes, on the Mac |
| 5d. Hand off | Shows John one review list. On approval it updates the board through Phase 4 | No |
| 5e. Edit | Rough cuts for shorts and talking-head videos. John's Q2 goal; a separate test and plan | Yes |

**Rules:** never delete or overwrite an original, keep a log that can undo every move, and change nothing on the board until John approves the list. Automatic mode comes only after a run of batches with no corrections.

Start with 5a. It saves time without a model and shows how the folders are really used.

**Done when (5a to 5d):** John drops a shoot into Incoming, fixes at most a few titles, approves once, and the projects are ready for editing with footage attached.

## Questions for John

1. Which Mac is it, and how much memory and storage does it have?
2. Where does footage live after a shoot: SSD, NAS, Drive or Frame.io? How do editors get it?
3. What is a typical batch: how many videos, what file sizes, shorts or long-form?
4. Is the usual deadline a fixed number of days after upload? If so, it can be the default.
5. Does one editor normally take a whole batch?
6. Should sponsored videos be allowed to skip idea approval?

## Testing for every phase

- Database tests for permissions, retries, partial failure and workspace isolation, added to CI.
- Parser and UI tests beside the existing `idea-import` suites.
- A browser check on desktop and phone widths, signed in as Super Admin and as a Manager.
- Live acceptance on one real batch before closing John's note.
