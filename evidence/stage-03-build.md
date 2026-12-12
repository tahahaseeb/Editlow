# Stage 3 — Build

## Milestone 1 — App shell and navigation

## Exact prompt

```text
Stage 3 (Build), milestone 1 only. Read AGENTS.md and docs/02-plan.md first. Implement ONLY the first milestone from the plan's task list: the app shell and navigation. Do not build later milestones.\
\
Rules: plain HTML, CSS and JavaScript, no dependencies, no npm install, fake demo data only. Navigation must open the Dashboard, Clients, and Deadlines screens as simple placeholders, keyboard focus must be visible, and the layout must work at narrow widths. Add a small test with node:test for any logic you write, and run it with node --test. Show me the test output. If there is no logic to test yet, say so honestly instead of inventing a test.\
\
Then create evidence/stage-03-build.md with: milestone name, the exact prompt I gave you, "Model: GPT-6.2 Sol, reasoning effort: Medium (third of five levels). Source: read from the Codex UI by the user.", what you built, the test result, and how I verify it by hand in the browser.\
\
Tell me exactly how to open the app in my browser.\
\
Make one clear commit and push to origin main. Show git log --oneline and git status.
```

## Model and reasoning effort

Model: GPT-6.2 Sol, reasoning effort: Medium (third of five levels). Source: read from the Codex UI by the user.

## What was built

Dashboard, Clients, and Deadlines each have a placeholder page. Native links open the pages, and each page identifies its current navigation link. The shared stylesheet wraps navigation at narrow widths and provides a visible keyboard focus outline. A skip link takes keyboard users to the main content.

## Verification results

`node --test` exited successfully with zero tests and zero failures. The shell uses native HTML links and CSS, so there is no JavaScript logic to unit-test.

Headless Chrome over local HTTP opened all three pages, verified each current-page link, and found no horizontal overflow at a 320 px viewport. Tab reached the skip link and navigation, the focused link had a visible 3 px outline, and Enter opened Clients.

## Verify by hand

1. From the repository root in PowerShell, run `Start-Process -FilePath (Resolve-Path -LiteralPath .\index.html).Path`. This opens the Dashboard in your default browser. You can also double-click `index.html` in File Explorer.
2. Select Clients, Deadlines, and Dashboard. Confirm each page opens with the matching heading and highlighted current link.
3. Open `index.html` in a fresh tab and press Tab. Confirm the skip link appears. Continue pressing Tab to see the focus outline move across the links, then press Enter to open the focused page.
4. Set the viewport to 320 px wide with browser developer tools and visit each page. Confirm the links wrap as needed and there is no horizontal scrolling.

## Milestone 2 — Storage adapter and empty state

### Exact prompt

```text
Stage 3 (Build), milestone 2 only. Read AGENTS.md and docs/02-plan.md first. Implement ONLY milestone 2: the storage adapter and empty state.\
\
Rules: plain JavaScript ES modules, no dependencies, no npm install, fake demo data only. Persist one versioned JSON document (schemaVersion 1, clients and videos arrays) through an injected storage interface backed by localStorage in the browser. Empty storage must start with empty arrays and the app must show a clear empty state. Report malformed data, unsupported schema versions and failed writes visibly, without overwriting the stored value and without claiming a failed save succeeded. Show the note that saved work stays in this browser.\
\
Write tests with node:test and node:assert/strict using an in-memory storage per test. Cover initial load, round-trip save and reload, malformed data, unsupported schema version, and failed writes. Run node --test and show me the full output.\
\
Append to evidence/stage-03-build.md a new section for milestone 2 with: the exact prompt I gave you, "Model: GPT-6.2 Sol, reasoning effort: Medium (third of five levels). Source: read from the Codex UI by the user.", what you built, the test result, and how I verify it by hand in the browser.\
\
Make one clear commit and push to origin main. Show git log --oneline and git status.
```

Model: GPT-6.2 Sol, reasoning effort: Medium (third of five levels). Source: read from the Codex UI by the user.

### What was built

The browser uses an injected storage adapter backed by `localStorage`. On the first visit it saves a version 1 document with empty client and video arrays under `editlow`. Existing data is read and validated before a save. The three pages show an empty state or a storage error as appropriate, along with a note that saved work stays in this browser on this site.

### Test result

`node --test` on Node.js 24.22.3 passed all eight tests. The cases cover empty loads, first-visit initialization, document round-tripping, invalid data and schema versions, failed writes, and failed reads. Headless Chrome verified the three empty states at 320 px, preservation of malformed and unsupported values, and a visible save error when a simulated write failed.

### Verify by hand in the browser

1. From the repository root run `python -m http.server 8000 --bind 127.0.0.1`. In a fresh private window open [http://127.0.0.1:8000/](http://127.0.0.1:8000/). Visit all three pages and check their empty state and browser storage note.
2. In DevTools, inspect the site's Local Storage. Confirm `editlow` contains `{"schemaVersion":1,"clients":[],"videos":[]}` and stays the same after reload.
3. In that private window's DevTools Console, run `localStorage.setItem('editlow', '{broken')` and reload. Confirm the page shows a malformed-data error and the stored text is still `{broken`. Repeat with `localStorage.setItem('editlow', '{"schemaVersion":2,"clients":[],"videos":[]}')` to check the unsupported-version error and unchanged value.
4. To simulate a failed first save, remove the test key with `localStorage.removeItem('editlow')`. In DevTools Sources, set a breakpoint on the line in `src/app.mjs` that calls `browserStorage.load`, then reload. While paused, run `Storage.prototype.setItem = () => { throw new DOMException('Test quota', 'QuotaExceededError'); }` in the Console and resume. Confirm the page says it could not save to browser storage and the key is still absent. Remove the breakpoint and reload to restore the normal behavior.

## Milestone 3 — Client creation and renaming

### Exact prompt

```text
Stage 3 (Build), milestone 3 only. Read AGENTS.md and docs/02-plan.md first. Implement ONLY: client creation and renaming on the Clients screen. A client has a stable string id and a required, trimmed name. Reject empty names with a visible message. Renaming keeps the id. Save through the storage adapter from milestone 2. Tests: required names, retained ids, persistence after reload.\
\
Rules: plain HTML, CSS and JavaScript only, no dependencies, no npm install, fake demo data only (Demo Studio A and B), no secrets. Follow AGENTS.md. Add or update tests with node:test and node:assert/strict and run node --test, then show me the full output. Append a section to evidence/stage-03-build.md with: milestone name, the exact prompt I gave you, "Model: [MODEL + EFFORT]. Source: read from the Codex UI by the user.", what you built, the test result, and how I verify it by hand in the browser. Make one clear commit and push (or open a PR if pushing to main is not possible). Show git log --oneline and git status.
```

Model: GPT-6.3 Astra, reasoning effort: Light. Source: read from the Codex UI by the user.

### What was built

The Clients screen lists saved names and provides a labeled form for adding or renaming clients. The model trims names, rejects blank input and generates a UUID only on creation. The list updates after the milestone 2 storage adapter saves successfully.

### Test result

Node.js 24.22.3 passed all 12 tests with `node --test` (4 client tests and 8 storage tests). Chromium verified blank-name errors, trimming, creation, renaming, unchanged ID across reloads and a visible error on a simulated failed write.

### Verify by hand in the browser

1. Run `python3 -m http.server 8000 --bind 127.0.0.1` from the repository root. Open `http://127.0.0.1:8000/clients.html` in a fresh browser profile.
2. Enter only spaces and choose **Add client**. Expect “Enter a client name.” and no new row.
3. Add `  Demo Studio A  ` and reload. Check the trimmed name and note the client's ID in the browser's local storage under `editlow`.
4. Choose **Rename**, clear the field and choose **Save name**. Confirm the error appears and the existing name remains.
5. Enter ` Demo Studio B `, save and reload. Confirm the single row reads Demo Studio B and the stored ID matches step 3.

## Milestone 4 — Client video lists and video creation

### Exact prompt

```text
Stage 3 (Build), milestone 4 only. Read AGENTS.md and docs/02-plan.md first.\
\
Implement ONLY: a client's video list and video creation.\
\
A video has:\
\
\- id\
\- clientId (must exist)\
\- required trimmed title\
\- status (default Pending)\
\- a nullable deadline\
\
Open a client from the Clients screen to see its videos with status and deadline.\
\
Tests:\
\
\- Required titles\
\- Client association\
\- Pending default\
\- A new video survives reload\
\
Model: GPT-6.3 Astra, reasoning effort: Light.\
\
Rules: plain HTML, CSS and JavaScript only, no dependencies, no npm install, fake demo data only (Demo Studio A and B, Sample Cut 1 to 4), no secrets. Follow AGENTS.md. Add or update tests with node:test and node:assert/strict and run node --test, then show me the full output. Append a section to evidence/stage-03-build.md (create the file if missing) with: milestone name, the exact prompt I gave you, "Model: GPT-6.3 Astra, reasoning effort: Light. Source: read from the Codex UI by the user.", what you built, the test result, and how I verify it by hand in the browser. Make one clear commit and push (or open a PR if pushing to main is not possible). Show git log --oneline and git status.
```

Model: GPT-6.3 Astra, reasoning effort: Light. Source: read from the Codex UI by the user.

### What was built

Client names link to a per-client video page. The form requires a trimmed title and accepts an optional calendar date. Creation checks the client ID, assigns a UUID and Pending status, and saves through the storage adapter. Each row shows the title, status and deadline or “No deadline”.

### Test result

Node.js 24.22.3 passed all 17 tests with `node --test`, including five new video tests. Chromium at 320 pixels wide verified separate client lists, whitespace rejection, dated and undated videos, Pending status, reload persistence and a missing client link.

### Verify by hand in the browser

1. From the repository root run `python3 -m http.server 8014 --bind 127.0.0.1`. Open `http://127.0.0.1:8014/clients.html` in a fresh browser profile.
2. Add Demo Studio A and Demo Studio B. Open Demo Studio A by selecting its name.
3. Submit only spaces as the title. Confirm a visible error and an empty list.
4. Add ` Sample Cut 1 ` without a deadline. Reload and check for Sample Cut 1, Pending and No deadline.
5. Select **All clients**, open Demo Studio B and confirm its list is empty. Add Sample Cut 2 with a deadline of 2028-02-29. Reload and verify only Sample Cut 2 appears with Pending and the date. Return to Demo Studio A and verify only Sample Cut 1 appears.

## Milestone 5 — Edit an Existing Video

### Scope and implementation

Verified the clean workspace at milestone 4 commit `67944a9` before implementation. Each video row now has an Edit Video button. The existing creation form loads the saved title, status and optional deadline. Save changes updates the selected record through the existing storage adapter. Cancel discards the draft. The milestone request explicitly preserves the client relationship, so the editor keeps the original client ID and video ID.

### Verification results

- Node.js 24.22.3, `node --test`: 21 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo. Four new tests cover identity and client preservation, all four statuses, clearing deadlines, invalid input, missing videos and persistence without duplication.
- Chromium over local HTTP at 320 pixels wide passed creation, prefilled editing, whitespace rejection, cancellation, title trimming, status and deadline changes, reload, and clearing a deadline. A simulated failed write showed an error and kept the draft and previous saved data.

### Verify by hand in the browser

1. Run `python3 -m http.server 8015 --bind 127.0.0.1` in the project root. Open `http://127.0.0.1:8015/clients.html` in a fresh browser profile.
2. Create and open Demo Studio A. Add Sample Cut 1. Note its id and clientId in the editlow localStorage document.
3. Choose **Edit Video**. Check the current title and Pending status. Try saving spaces as the title, verify the error, then cancel and confirm the row is unchanged.
4. Edit again. Set the title to Sample Cut 2, status to Revision and deadline to 2028-02-29. Save and refresh. Verify one updated row and unchanged IDs.
5. Edit again, clear the date and choose Done. Save and refresh. Verify “Done · No deadline”.

## Milestone 6 — Add Revision Notes

### Implementation

Started from clean commit `6fb4fc3`. Each video has a separate revision form and newest-first history. The model trims feedback and assigns a UUID and UTC ISO creation time. The existing storage adapter saves the updated video before the form clears. The browser displays local timestamps and uses textContent for feedback. No schema changes.

### Verification results

Node.js v24.22.3, `node --test`, exit 0. All 21 existing tests and five new tests passed. New tests cover blank feedback and missing videos, trimming and UTC timestamps, isolation, IDs and ordering, video edits, reloads and failed writes.

```text
ℹ tests 26
ℹ suites 0
ℹ pass 26
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 136.796409
```

Chromium 156.0.8078.79 over local HTTP, 320 × 800, en-US, Asia/Kolkata. All checks passed.

- Empty and whitespace-only notes showed an error without saving. Three padded notes produced trimmed text, distinct IDs and distinct UTC timestamps. After reload, the local times on December 12, 2026 appeared in order 11:44:19 AM, 11:44:18 AM, 11:44:17 AM.
- Markup appeared literally. Sample Cut 2 stayed empty. Changing Sample Cut 1 to Editing and reloading preserved all three notes including IDs and timestamps.
- A simulated localStorage write failure displayed an error and retained the draft in the form. All three saved notes remained intact after refresh. No horizontal overflow at 320 pixels.

### Verify by hand

1. Run `python3 -m http.server 8016 --bind 127.0.0.1`. In a fresh browser profile open `http://127.0.0.1:8016/clients.html`. Create and open Demo Studio A. Add Sample Cut 1 and Sample Cut 2.
2. Expand Revision notes on Sample Cut 1. Try submitting an empty note and then spaces. Confirm the error and empty history.
3. Add “Trim the sample intro by two seconds.”, “Check <b>titles</b>.” and “Shorten the outro.” a second apart. Refresh. Verify literal text and local timestamps, newest first.
4. Check that Sample Cut 2 has no notes. Edit Sample Cut 1 to Editing, save and refresh. Verify its three notes remain.

## Milestone 7 — Add Dashboard Counts

Starting commit `e1bf4cd`. The dashboard derives four status counts and a total from all saved videos using the existing status definitions. Counts are recalculated when the page loads or returns from the browser cache. No stored counters or schema changes.

### Verification results

Node.js v24.22.3, `node --test`, exit 0. All 26 existing tests and four dashboard tests passed. The new tests cover empty data, creation across clients, status changes without mutation and invalid stored statuses.

```text
ℹ tests 30
ℹ suites 0
ℹ pass 30
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 180.655128
```

Chromium 156.0.8078.79 over local HTTP. At each step the five visible counts matched an independent tally of the videos in localStorage. No horizontal overflow at 320 or 1200 pixels wide.

| Browser check | Pending | Editing | Revision | Done | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fresh profile | 0 | 0 | 0 | 0 | 0 |
| Two videos created | 2 | 0 | 0 | 0 | 2 |
| One per status across two clients | 1 | 1 | 1 | 1 | 4 |
| Pending to Editing, browser Back | 0 | 2 | 1 | 1 | 4 |
| Refresh | 0 | 2 | 1 | 1 | 4 |
| Deadline-only edit, Dashboard link | 0 | 2 | 1 | 1 | 4 |

### Verify by hand

1. Serve the repository with `python3 -m http.server 8017 --bind 127.0.0.1`. Open `http://127.0.0.1:8017/index.html` in a fresh profile. Check the zero counts and empty message.
2. Create Demo Studio A and Demo Studio B. Add Sample Cut 1 and 2 to A. Add a revision note to Sample Cut 1 and check the dashboard.
3. Change Sample Cut 2 to Editing. Add Sample Cut 3 and 4 to B and set them to Revision and Done respectively. Check the dashboard against the table.
4. From Dashboard open Clients, then Demo Studio A. Change Sample Cut 1 to Editing. Go back twice and refresh. Verify the counts above, the retained note and unchanged video records across refresh.
5. Change only Sample Cut 1’s deadline and return via Dashboard. Confirm totals are unchanged.

## Milestone 8 — Add Deadline List

Starting commit `48124fbd32ce2f8ca6a4440c83ec4f6654aae5b8`. The existing Deadlines page lists dated open videos across clients in stable ascending date order. It compares calendar dates with the editor’s local day. Each title opens the matching video in the existing editor. The list is derived without writing to storage.

### Verification results

Node.js v24.22.3, `node --test`, exit 0. All 30 existing tests and four new deadline tests passed.

```text
ℹ tests 34
ℹ suites 0
ℹ pass 34
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 177.084209
```

Chromium 156.0.8078.79 over local HTTP at 320 × 800. Fresh browser contexts used fictional localStorage fixtures and fixed clocks. Both runs passed.

| Zone | UTC instant | Local today | Only overdue date in original scenario |
| --- | --- | --- | --- |
| America/Los_Angeles | 2027-01-01T02:00:00Z | 2026-12-31 | 2026-12-30 |
| Asia/Kolkata | 2026-12-31T20:00:00Z | 2027-01-01 | 2026-12-31 |

Each run showed exactly two dated open videos, yesterday before tomorrow. Today was never overdue. Verified client names, unchanged stored records on list load, keyboard links to the correct editor, stable ties after editing and navigating Back, refresh, removal on completion, preserved revision notes, dashboard counts, empty states and no horizontal overflow.

### Verify by hand

1. Serve with `python3 -m http.server 8018 --bind 127.0.0.1`. Open `http://127.0.0.1:8018/deadlines.html` in a fresh profile and check the empty message.
2. Create Sample Cut 1 through 4 in order, alternating Demo Studio A and B. Assign Pending tomorrow, Editing yesterday, Revision undated and Done two days ago respectively.
3. Expect only Cut 2 (Overdue) then Cut 1. Give Cut 3 today’s date. It should appear between them without an overdue marker.
4. Press Enter on Cut 2, change its date to tomorrow and save. Go back and reload. Expect Cut 3, Cut 1, Cut 2. Mark Cut 3 Done and clear both remaining open deadlines. Confirm the empty state.

## Phase 1 — Pre-release stabilization

Starting commit `655989fed55fd65c4fbf262cfc5b085c265fbdf7`. No schema changes.

- AUD-01. The storage adapter checks nested records, unique IDs within each record type (including note IDs across videos), client references, dates and timestamps on load and before saving. Invalid data blocks updates without repair or replacement. Model updates also reject ambiguous targets.
- AUD-02. Video rows reuse revision forms by video ID. Drafts stay in the current page during video edits and creation. They are not persisted across reloads.
- AUD-03. **Approved MVP scope decision:** A video’s client is fixed at creation. Reassignment in the original Stage 2 plan is deferred. This is an explicit departure from that roadmap item.
- AUD-06. The deadline list recalculates on focus or return to visibility without a timer. A continuously focused page still needs a refresh or focus change after midnight.

### Verification

Node.js 24.22.3, `node --test`, exit 0. All 34 existing and five new regression tests passed.

```text
ℹ tests 39
ℹ suites 0
ℹ pass 39
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 198.081732
```

Chromium 156.0.8078.79, 320 × 800, isolated local HTTP profile. All checks below passed.

1. Create Demo Studio A with Sample Cut 1 and 2. Save a note on the first video. Enter distinct drafts on both, edit each status to Revision, then create Sample Cut 3. Both original form elements and draft values survived every update. Submitting the second draft cleared only that form. Both saved notes survived reload.
2. In the disposable profile, start editing Sample Cut 2, then duplicate the first video's ID on the second in storage. Attempt the edit and a note submission. Both displayed errors and left the original malformed string byte-for-byte unchanged. Separate reloads with duplicate video IDs, an orphaned client reference, an invalid note timestamp and duplicate client IDs each showed a storage error, hid the editor and preserved the raw string.
3. With three deadlines on December 12, 2026, advance a fixed Asia/Kolkata clock from 23:59 to 00:01. Dispatch a window focus event. Overdue markers changed from zero to three without a storage write.

## Milestone 9 — Automated testing

Starting commit `f192daa`. Added `.github/workflows/test.yml` for pushes to `main` and pull requests targeting `main`. The Ubuntu job grants read-only contents access, checks out the repository without persisting credentials, sets up Node.js 24 and runs `node --test` at the repository root. A nonzero exit fails the job. No package installation, custom secrets or deployment steps are needed.

### Local verification

Parsed the workflow YAML and checked the event filters, permissions, runner, action versions, Node version and test command. Confirmed the default working directory and no failure overrides. On Node.js v24.22.3 the unchanged suite exited 0 (26 model tests and 13 storage tests).

```text
ℹ tests 39
ℹ suites 0
ℹ pass 39
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 141.622919
```

### GitHub verification complete

[PR #1](https://github.com/tahahaseeb/Editlow/pull/1) from `work` into `main` triggered [Editlow tests run 48953243759](https://github.com/tahahaseeb/Editlow/actions/runs/48953243759) via `pull_request`. The workflow head was `f1bdd0dad5353473bacd45130ca8787201af2e28`. GitHub reported **SUCCESS** for the workflow and its [test job 150565177074](https://github.com/tahahaseeb/Editlow/actions/runs/48953243759/job/150565177074). The PR remained open and unmerged at verification.

The 39/39 result applies only to the local suite. The remote test count remains unverified.

## Milestone 10F — Live deployment acceptance — BLOCKED (2026-12-12)

GitHub Pages [deployment run 48956896393](https://github.com/tahahaseeb/Editlow/actions/runs/48956896393) previously succeeded for `fc84f1b8642b3aee3734a52ae958d9ac116bc340`. Local acceptance passed **5/5** against identical tracked files.

The cloud network policy blocked the HTTPS tunnel to [Editlow](https://tahahaseeb.github.io/Editlow/). Chromium reported `net::ERR_TUNNEL_CONNECTION_FAILED` during initial navigation. The runner exited with code 1 before any live interactions. AC-01 through AC-05 were all **BLOCKED** (0 passed, 0 failed, 5 blocked).

Live automated acceptance remains pending Windows execution. Retain the live output and exit code with the release evidence. The reviewed runner remains outside the repository at `/workspace/editlow-10f.mjs` with SHA-256 `f75335716650524b735b690cfa5dc9f5d282b35e943a0cc37b866059b2abd9bc`.

## Milestone 10F COMPLETE — LIVE 5/5 PASS (2026-12-12)

After the blocked cloud attempt, [run 48992020000](https://github.com/tahahaseeb/Editlow/actions/runs/48992020000) executed on GitHub-hosted Windows from `work` at `812916fcb0c5a703ca380d7d1c7c47923651299d`. The target was [Editlow](https://tahahaseeb.github.io/Editlow/) on Pages deployment `8497630046`, commit `1faa0c2ff49237d74a9fdf56c34aa84f4edbc3a0`.

GitHub reported success for [job 150688533550](https://github.com/tahahaseeb/Editlow/actions/runs/48992020000/job/150688533550), including the checksum check and live step. That step required exit code 0 and the exact marker `LIVE 5/5 PASS` after AC-01 through AC-05. The cloud environment blocked raw log downloads (HTTP 403), so individual assertion logs were unavailable.

## 10G-A and 10G-B — Release correction and read-only export (2026-12-12)

Updated the 10F status and preserved the original blocked entry. Dashboard export reads and validates the latest saved version 1 document, then downloads its original JSON without writing to storage.

Node.js v24.22.3 ran `node --test` with 43 passed, 0 failed, 0 cancelled, 0 skipped and 0 todo (575.276897 ms). The four new tests cover saved empty data, complete snapshots, unavailable storage and invalid documents.

Isolated Chromium 156.0.8078.79 at a local static `/Editlow/` path downloaded an empty backup and a two-client, four-video backup with revision notes. Both files matched the stored JSON exactly. At 390 px width the Dashboard had no horizontal overflow. Failed download initialization, malformed data, missing data and denied storage reads showed errors without additional downloads. Malformed data at startup remained intact. These checks cover the local changes only. The 10F live result predates export.

To verify manually, export from the Dashboard after saving fictional work. Compare the downloaded JSON with the browser’s `editlow` value, then refresh and confirm the same work remains.

## 10G-D — Transactional multi-tab storage (local review candidate, 2026-12-12)

The previous Web Locks and localStorage experiment retained only 174 of 200 clients in a fresh tab. The separate IndexedDB feasibility prototype passed 40 runs. The results below are from the integrated application adapter, independently of that prototype.

- All writes read, validate, transform, store and verify the document in one IndexedDB transaction. Success requires transaction completion. The original legacy JSON is preserved and compared directly against an internal baseline. Export includes only the version-one document.
- Node.js v24.22.3, `node --test` — 60 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo, 201.476947 ms.
- Linux Chromium 156.0.8078.79, isolated Playwright contexts on loopback, synthetic data only. The integrated runner exited 0. Batch rounds 1–20 and paced rounds 1–20 each retained 200/200 expected IDs and values after both writers reloaded and in a fresh third tab. Each round reached revision 200. Both round-20 datasets also passed 200 concurrent independent renames each, reaching revision 400. Total stress writes were 8,000 creations and 400 edits with no missing or duplicate IDs.
- Closing a tab after staging the migration left initialization pending. Concurrent retry copied the original exactly once, preserving nested history and original bytes. Malformed legacy input stayed untouched. An explicit abort after a staged update left the committed document unchanged. A subsequent update survived reload. Changing the legacy copy blocked writes.
- The UI checks passed for duplicate submission, stale client and video edits, repeated stale save, preserved input and revision draft, Load latest, Dashboard and deadline refresh, concurrent revision appends and unrelated video edits.
- The separate backup runner passed locally with only the origin and Chromium executable redirected for the test. Two clients, two videos and three revisions matched the version-one download. Both stores remained unchanged by export. No production browser session, personal data or live deployment was used.
- To reproduce locally, serve the checkout on 127.0.0.1 port 18471 and run `.github/scripts/indexeddb-acceptance.mjs` in an isolated Playwright environment. The optional CHROMIUM_PATH selects an existing browser. No package installation is needed by the application.

This review candidate has no production acceptance result. Storage changes in a legacy tab cannot be transactionally coordinated with IndexedDB. Close old tabs before switching and retain a backup. The release notes describe rollback limitations.
