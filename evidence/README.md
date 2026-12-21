# Editlow Evidence Pack

[Open Editlow](https://tahahaseeb.github.io/Editlow/) · [Published challenge release](#published-challenge-release) · [Local verification](#local-challenge-candidate) · [Historical production evidence](#historical-production-verification) · [Try the demo](#run-locally-and-try-the-demo)

Editlow is a browser-based tracker for freelance video editors. It brings client videos, editing status, timestamped revision feedback, and deadlines into one place. The app uses plain HTML, CSS, and JavaScript and runs without an account or backend.

**Retrospective index — 13 December 2026.** This index was assembled after implementation for GeeksforGeeks challenge reviewers. It links to original briefs, milestone records, review findings, and existing GitHub runs. The area names organize this evidence. Stage and milestone numbers in the linked files are Editlow's repository labels.

## Lifecycle navigation

| Area | Where to verify |
| --- | --- |
| Understand | [Original brief](../docs/01-understand.md) defines the editor's problem, MVP boundaries, and five measurable criteria. The [prompt and evidence log](stage-01-understand.md) records how the brief was produced. |
| Plan | [Implementation plan](../docs/02-plan.md) maps screens, data, milestones, tests, and delivery. See the [planning prompt and rationale](stage-02-plan.md) and [repository guide](../AGENTS.md). The original plan used localStorage. The shipped app uses IndexedDB and preserves the original localStorage copy during migration. |
| Build | [Build log](stage-03-build.md) traces the shell, storage, clients, videos, notes, dashboard, and deadlines, with browser checks. Later entries document backup, concurrent saves, and migration recovery. See the [commit history at the reviewed revision](https://github.com/tahahaseeb/Editlow/commits/5d7ab67654b079c799470ddfb99efe87f0bfda58/). |
| Test | [Model tests](../test/model.test.mjs) cover business rules, [storage tests](../test/storage.test.mjs) cover persistence and failure paths, and [scheduler tests](../test/view-refresh.test.mjs) cover midnight, time-zone changes, and delayed resume. The [browser runner](../.github/scripts/editlow-10f.mjs) checks all five original acceptance criteria. |
| Review | [Severity-ranked findings](../docs/05-review.md) include reproductions against a pinned baseline. The [review log](stage-05-review.md) connects six fixes to commits and checks. [PR #7](https://github.com/tahahaseeb/Editlow/pull/7) integrated those fixes. A later commit addressed the [three historical low-severity findings](#historical-review-findings). |
| Document | The [project README](../README.md) covers setup, use, browser storage, and migration. The [recovery guide](../docs/storage-recovery.md) explains how to preserve both saved copies and use compatible read-only rollback. |
| Ship | See the [published challenge release](#published-challenge-release) for the exact application SHA and live results. The [release history](../docs/release-status.md) records earlier Pages deployments and Windows acceptance. |
| Automate | [Node.js CI](../.github/workflows/test.yml) runs on pushes to main and PRs targeting main. [Live acceptance](../.github/workflows/live-acceptance.yml) and [recovery/export acceptance](../.github/workflows/backup-acceptance.yml) are manually dispatched Windows workflows. The live acceptance workflow currently requires dispatch from `work`. |

## Published challenge release

On 21 December 2026, GitHub Pages deployed [`d3f735bd76e12dfdca764ae80b00c11405d7a35a`](https://github.com/tahahaseeb/Editlow/commit/d3f735bd76e12dfdca764ae80b00c11405d7a35a) from `main`. Deployment `8729771595` succeeded. [Pages run 50825226540](https://github.com/tahahaseeb/Editlow/actions/runs/50825226540) · [CI run 50825228578](https://github.com/tahahaseeb/Editlow/actions/runs/50825228578)

The public Dashboard, Videos and Recovery HTML, stylesheet, and four application modules matched their Git blobs byte for byte. Chromium 159.0.8154.112 passed the live judge journey using generated WebM video in a disposable context:

- Created a client and video, attached and played the clip, changed its status and deadline, and added two timestamped notes. Reload preserved the attachment, metadata, and newest-first notes. Playback worked after reload.
- Replaced the clip, downloaded identical bytes, and removed it with the keyboard. Focus returned to the picker, and a reload preserved both the removal and notes.
- Found the video using search, status filtering and sorting. It appeared in the Dashboard overdue and revision queues and on the Deadlines page.
- Exported JSON containing the saved client and notes with video bytes excluded. Recovery displayed the same attachment limitation.
- Tested attachment layout at 320, 390, 768 and 1440 px without horizontal overflow. The journey produced no uncaught page errors, console errors, or failing same-site responses.

## Local challenge candidate

The tested overlay uses base `f983e386ea8533fcc2dd9b6029ae6feca0668953`. The following 14 paths were committed in the application release above. The subsequent evidence update changed documentation only.

| Scope | Paths |
| --- | --- |
| Interface | `index.html`, `recovery.html`, `videos.html`, `styles.css`, `src/app.mjs`, `src/attachments.mjs` |
| Browser storage | `src/indexeddb.mjs`, `src/storage.mjs` |
| Browser acceptance | `.github/scripts/attachment-acceptance.mjs`, `.github/scripts/backup-acceptance.mjs` |
| Documentation | `README.md`, `AGENTS.md`, `evidence/README.md`, `docs/storage-recovery.md` |

Before the attachment release, Pages served [`410eb1a`](https://github.com/tahahaseeb/Editlow/commit/410eb1a2f20d157ca4f79bfcc04eb2b66a3f4e36). That build had no attachment controls. [Earlier Pages deployment run](https://github.com/tahahaseeb/Editlow/actions/runs/50544908781)

### Local verification on 21 December 2026

These checks were rerun on a temporary copy of the base plus the release files, with Node.js 24.22.3 and Chromium 159.0.8154.112. The browser ran on loopback with synthetic records in disposable contexts. The SHA-256 of the 10 non-documentation overlay entries is `8202d7b298a515ad9d0f99eb48b496c8bd03615d30192af425a9b7d636465ef2`. The manifest contains each file's lowercase SHA-256, two spaces, its repository-relative path, and a line feed, sorted by path.

| Command or check | New local result |
| --- | --- |
| `node .github/scripts/cloud-staging/test-gate.mjs` | Exit 0. All 94 committed offline checks passed, including 75 application tests, 9 hardening tests, 2 import fixtures, and 8 mocked lifecycle checks. Zero test failures, skips, cancellations, or TODOs. |
| `node .github/scripts/attachment-acceptance.mjs` | Exit 0. All 9 checkpoints passed, including playback, download, replacement, quota failure, two-tab picker conflict, and interrupted validation. |
| `node .github/scripts/workspace-acceptance.mjs` | Exit 0. All 14 scenarios passed, including onboarding, video search and filters, keyboard navigation, and cross-tab refresh. |
| `node .github/scripts/editlow-10f.mjs --local` | Exit 0. AC-01 through AC-05 all passed against the local release copy. |
| `legacy-recovery-acceptance.mjs` in local mode | Exit 0. Five baseline scenarios and three mixed-version runs passed, including the three recovery keyboard-focus checks. Historical assets came from a pinned Git revision. |
| `backup-acceptance.mjs` targeted at loopback | Exit 0. All 8 checkpoints passed, including saved metadata, JSON format version 1, and storage integrity. The harness supplied the local URL in memory. |
| Existing IndexedDB v1 workspace on the candidate | Exit 0. A separate browser probe verified the v2 upgrade kept a saved revision note and timestamp, client and video metadata, deadline, archive, legacy bytes, and revision number. The attachment store started empty and the backup matched the original JSON bytes. The attachment suite also covered a blocked upgrade and stale v1 access. |
| `node --check` on application and acceptance modules | Exit 0 for 18 files. |

The prior working-tree review reported 9 attachment checkpoints, 14 workspace scenarios, and a 161-check offline gate. The 161-check gate also passed on 21 December in the working tree, where it includes additional cloud-staging fixtures excluded from this release. The isolated candidate's 94-check gate above uses only the committed version of those fixtures. Neither gate exercised a live database.

## Historical production verification

The following records are for the earlier recovery release at [`246ff9c7b68b0199903fd3ac626d43e029166b04`](https://github.com/tahahaseeb/Editlow/commit/246ff9c7b68b0199903fd3ac626d43e029166b04) on `main`.

| Existing result | What it verifies |
| --- | --- |
| [CI 49141108661](https://github.com/tahahaseeb/Editlow/actions/runs/49141108661) | Success for this exact commit on `main`. The Node.js 24 test step ran and passed. |
| [Pages 49141107496](https://github.com/tahahaseeb/Editlow/actions/runs/49141107496) | Success for this exact commit on `main`. GitHub Pages deployment `8516505192` records the same SHA. The live recovery HTML and JavaScript returned HTTP 200 and matched their Git blobs byte for byte. |

### Recovery keyboard-focus verification

The visible recovery message retains `role="status"` and uses `tabindex="-1"` for programmatic focus without adding it to the Tab order. Pressing Enter on **Remain read-only** hides the form, updates the status text, and then focuses the status. Both saved copies and the recovery pause stay unchanged. [Historical status markup](https://github.com/tahahaseeb/Editlow/blob/246ff9c7b68b0199903fd3ac626d43e029166b04/recovery.html) · [Historical recovery handler](https://github.com/tahahaseeb/Editlow/blob/246ff9c7b68b0199903fd3ac626d43e029166b04/src/recovery.mjs)

The [production recovery regression](https://github.com/tahahaseeb/Editlow/blob/246ff9c7b68b0199903fd3ac626d43e029166b04/.github/scripts/legacy-recovery-acceptance.mjs) passed in all three mixed-version runs in isolated Chromium contexts with synthetic data. The regression checked keyboard activation, DOM focus, and unchanged storage. Screen-reader speech was outside the verified scope.

### Historical verification

The earlier [`29c9db7af3ba52b9f4dc7353153f1610e44a37b6`](https://github.com/tahahaseeb/Editlow/commit/29c9db7af3ba52b9f4dc7353153f1610e44a37b6) revision on `main` has its own verification records.

| Existing result | What it verifies |
| --- | --- |
| [CI 49128960783](https://github.com/tahahaseeb/Editlow/actions/runs/49128960783) | Success for this exact commit on `main`. The Node.js 24 test step ran and passed. |
| [Pages 49128959522](https://github.com/tahahaseeb/Editlow/actions/runs/49128959522) | Success for this exact commit on `main`. GitHub Pages deployment `8514945529` records the same SHA. The live Dashboard, Deadlines page, app module, and scheduler module returned HTTP 200 and matched their Git blobs byte for byte. |

The subsequent production audit used synthetic data in isolated Chromium contexts and exercised all five original acceptance criteria, reload persistence, backup download and recovery, and deadline refresh with a simulated clock. The historical live acceptance and recovery/export workflows below ran against the earlier revision.

#### PR #7 verification

GitHub recorded these completed runs for source SHA `5d7ab67654b079c799470ddfb99efe87f0bfda58`, the [PR #7 merge commit](https://github.com/tahahaseeb/Editlow/pull/7).

| Existing result | What it verifies |
| --- | --- |
| [CI 49083564041](https://github.com/tahahaseeb/Editlow/actions/runs/49083564041) | Success on main. The Node.js 24 test step ran and passed. |
| [Pages 49083562789](https://github.com/tahahaseeb/Editlow/actions/runs/49083562789) | Success on main. Pages deployment `8509160940` is tied to this SHA. |
| [Live acceptance 49083628459](https://github.com/tahahaseeb/Editlow/actions/runs/49083628459) | Success from `work` at the same SHA. The workflow required all five checks to pass against the live Pages app. |
| [Recovery/export 49083630121](https://github.com/tahahaseeb/Editlow/actions/runs/49083630121) | Success on main. The deployment gate, Windows checkout recovery, production recovery, and production export steps passed. |

## Original acceptance criteria

These checks come from the [original brief](../docs/01-understand.md#measurable-success-criteria). The runner executes them in order with synthetic data. Use `--local` with the candidate served on loopback port 18365.

| Criterion | Verification |
| --- | --- |
| AC-01 — Create two clients and four videos. Each video stays under exactly one assigned client after reload. | [Runner AC-01](../.github/scripts/editlow-10f.mjs#L106) checks both clients' exact video lists before and after reload. |
| AC-02 — Move one video through Pending, Editing, Revision, and Done, checking the saved status after each change and reload. | [Runner AC-02](../.github/scripts/editlow-10f.mjs#L132) checks initial Pending, then saves and reloads Editing, Revision, Done, and Pending. |
| AC-03 — After reload, three revision notes have creation timestamps and appear newest first. | [Runner AC-03](../.github/scripts/editlow-10f.mjs#L141) checks note count, reversed entry order, descending UTC timestamps, and visible local-time labels. |
| AC-04 — One video per status yields four total. Moving the Pending video to Editing changes those counts to zero and two. | [Runner AC-04](../.github/scripts/editlow-10f.mjs#L171) asserts all four counts and the total before and after the change. |
| AC-05 — Show exactly two dated open videos in deadline order and mark only yesterday's overdue. Exclude the undated open video and the dated Done video. | [Runner AC-05](../.github/scripts/editlow-10f.mjs#L200) uses yesterday and tomorrow for open work and a deadline of today for Done. It checks both rows, their order, and the overdue label. |

## Judging map

| Criterion | Evidence to inspect |
| --- | --- |
| Lifecycle Coverage & Depth (30) | Trace the [original criteria](../docs/01-understand.md#measurable-success-criteria) through the [plan](../docs/02-plan.md), [build milestones](stage-03-build.md), [review fixes](stage-05-review.md), and [candidate verification](#local-challenge-candidate). |
| Codex Capability Use & Fit (25) | The [planning prompt](stage-02-plan.md) records the scoped handoff. The [build log](stage-03-build.md) pairs incremental changes with browser checks. The [review prompt and fix table](stage-05-review.md) show how the review scope led to specific fixes and checks. |
| Model & Reasoning-Effort Discipline (20) | Use the [provenance notes below](#model-and-effort-provenance) and the linked stage records to check which settings were reported, their rationale where recorded, and where evidence is missing. |
| Working Result & Engineering Craft (15) | Follow the [local demo](#run-locally-and-try-the-demo) for attachments. See [historical browser runs](#historical-verification) and [review findings](../docs/05-review.md) for earlier production behavior and failure handling. |
| Problem Worth Solving & Originality (10) | The [brief](../docs/01-understand.md) explains the cost of tracking editing work across messages and notes. The product focuses on per-video revision history and deadlines in a browser-local workflow. The evidence supports that design choice. Independent user validation, market demand, and comparative originality remain unverified. |

## Run locally and try the demo

From the repository root, run `py -3 -m http.server 8000 --bind 127.0.0.1` on Windows. If the Python launcher is unavailable, run `python -m http.server 8000 --bind 127.0.0.1`. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a fresh browser profile or private window. The app needs no package installation. To run the unit suite separately, use Node.js 24 and `node --test` from the repository root. [Setup and test instructions](../README.md#run-locally-on-windows)

To try playback and the backup boundary, use the [judge demo](../README.md#try-the-judge-demo) with a synthetic video. The original MVP brief excluded video uploads. Browser-local attachments are a later addition.

1. In **Clients**, create **Demo Studio A** and **Demo Studio B**. Add **Sample Cut 1** and **Sample Cut 2** to A, and **Sample Cut 3** and **Sample Cut 4** to B.
2. Set the four videos to Pending, Editing, Revision, and Done respectively. On **Dashboard**, check for one in each status and four total. Move Sample Cut 1 to Editing and check that Pending falls to zero and Editing rises to two.
3. Add **Trim intro**, **Adjust color**, and **Fade out** as separate notes on Sample Cut 1. Give it tomorrow's deadline and Sample Cut 2 yesterday's. Leave Sample Cut 3 undated and give the Done video a deadline. Reload and verify the notes are timestamped and newest first. In **Deadlines**, expect Sample Cut 2 before Sample Cut 1, with only Sample Cut 2 overdue.
4. Use **Export backup** on Dashboard to download the synthetic records as JSON. The export leaves saved work intact. [Storage and recovery details](../docs/storage-recovery.md)

## Historical review findings

The [Stage 5 review](../docs/05-review.md#low--left-open) records these findings as open at that point in the project. [Commit `29c9db7`](https://github.com/tahahaseeb/Editlow/commit/29c9db7af3ba52b9f4dc7353153f1610e44a37b6) addressed all three.

| Finding | Evidence on the verified revision |
| --- | --- |
| L1 — Ambiguous revision controls | The note field and submit button gained video-specific names. The production Chromium accessibility tree showed video-specific names. [Historical implementation](https://github.com/tahahaseeb/Editlow/blob/29c9db7af3ba52b9f4dc7353153f1610e44a37b6/src/app.mjs) |
| L2 — Midnight rollover | The deadline view refreshes when the local date crosses midnight and when the view resumes. Controlled-clock regressions cover the midnight race, a time-zone change, and delayed resume. The production browser audit exercised the deployed scheduler with a simulated clock. [Scheduler regressions](../test/view-refresh.test.mjs) |
| L3 — Historical checklist drift | The original checklist is labeled historical and links to the build log for completed work. Its original entries remain available. [Historical checklist](../docs/02-plan.md#historical-milestone-checklist) |

## Known limitations

- Backup restore is not implemented. There is no device sync or server backup. IndexedDB data belongs to the browser profile and site origin. Clearing site data can remove saved work. [Storage and backup documentation](../README.md#where-your-work-is-saved)
- The candidate allows one browser-local attachment per project up to 50 MiB. Keep original videos separately. JSON backups and recovery exports exclude video files. Playback depends on browser and codec support. The candidate checks used Chromium with generated media. Physical mobile file pickers, other browser engines, and screen-reader behavior remain unverified.
- The production audit covered selected keyboard and narrow-screen behavior in Chromium. It used a simulated clock for midnight rollover. Screen-reader behavior, other browser engines, and a real overnight session were outside the verified checks. [Earlier review limits](../docs/05-review.md#other-checks-and-limits)

## Model and effort provenance

| Record | Supported statement |
| --- | --- |
| [Understand](stage-01-understand.md) | User reported **GPT-6.2 Sol / Light** from the Codex UI. The attribution was added in a follow-up commit. |
| [Plan](stage-02-plan.md) and [Build milestones 1–2](stage-03-build.md) | User reported **GPT-6.2 Sol / Medium** from the Codex UI. The Plan entry explains why Medium fit the work. |
| [Build milestones 3–4](stage-03-build.md) | The log attributes **GPT-6.3 Astra / Light** to the user's reading of the Codex UI. |
| [Review](stage-05-review.md#model-and-reasoning-effort) | Actual model and effort are **UNVERIFIED**. High was intended. The placeholder and screenshot reference provide no verified setting. |
| Remaining work | Any historical setting without a direct record is **UNVERIFIED**. The [account usage report](model-usage.md) is aggregate and provides neither stage attribution nor reasoning effort. |
