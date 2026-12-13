# Editlow Evidence Pack

[Open Editlow](https://tahahaseeb.github.io/Editlow/) · [Verification for this revision](#verification-for-this-revision) · [Try the demo](#run-locally-and-try-the-demo)

Editlow is a browser-based tracker for freelance video editors. It brings client videos, editing status, timestamped revision feedback, and deadlines into one place. The app uses plain HTML, CSS, and JavaScript and runs without an account or backend.

**Retrospective index — 13 December 2026.** This index was assembled after implementation for GeeksforGeeks challenge reviewers. It links to original briefs, milestone records, review findings, and existing GitHub runs. The area names organize this evidence. Stage and milestone numbers in the linked files are Editlow's repository labels.

## Lifecycle navigation

| Area | Where to verify |
| --- | --- |
| Understand | [Original brief](../docs/01-understand.md) defines the editor's problem, MVP boundaries, and five measurable criteria. The [prompt and evidence log](stage-01-understand.md) records how the brief was produced. |
| Plan | [Implementation plan](../docs/02-plan.md) maps screens, data, milestones, tests, and delivery. See the [planning prompt and rationale](stage-02-plan.md) and [repository guide](../AGENTS.md). The original plan used localStorage. The shipped app uses IndexedDB and preserves the original localStorage copy during migration. |
| Build | [Build log](stage-03-build.md) traces the shell, storage, clients, videos, notes, dashboard, and deadlines, with browser checks. Later entries document backup, concurrent saves, and migration recovery. See the [commit history at the reviewed revision](https://github.com/tahahaseeb/Editlow/commits/5d7ab67654b079c799470ddfb99efe87f0bfda58/). |
| Test | [Model tests](../test/model.test.mjs) cover business rules, and [storage tests](../test/storage.test.mjs) cover persistence and failure paths. The [browser runner](../.github/scripts/editlow-10f.mjs) checks all five original acceptance criteria. See [CI](https://github.com/tahahaseeb/Editlow/actions/runs/49083564041) and [live acceptance](https://github.com/tahahaseeb/Editlow/actions/runs/49083628459). |
| Review | [Severity-ranked findings](../docs/05-review.md) include reproductions against a pinned baseline. The [review log](stage-05-review.md) connects six fixes to commits and checks. [PR #7](https://github.com/tahahaseeb/Editlow/pull/7) integrated the fixes. |
| Document | The [project README](../README.md) covers setup, use, browser storage, and migration. The [recovery guide](../docs/storage-recovery.md) explains how to preserve both saved copies and use compatible read-only rollback. |
| Ship | [Release history](../docs/release-status.md) records earlier Pages deployments and Windows acceptance. For this revision see [Pages deployment](https://github.com/tahahaseeb/Editlow/actions/runs/49083562789) and [production recovery and export](https://github.com/tahahaseeb/Editlow/actions/runs/49083630121). |
| Automate | [Node.js CI](../.github/workflows/test.yml) runs on pushes to main and PRs targeting main. [Live acceptance](../.github/workflows/live-acceptance.yml) and [recovery/export acceptance](../.github/workflows/backup-acceptance.yml) are manually dispatched Windows workflows. The live acceptance workflow currently requires dispatch from `work`. |

## Verification for this revision

GitHub recorded these completed runs for source SHA `5d7ab67654b079c799470ddfb99efe87f0bfda58`, the [PR #7 merge commit](https://github.com/tahahaseeb/Editlow/pull/7).

| Existing result | What it verifies |
| --- | --- |
| [CI 49083564041](https://github.com/tahahaseeb/Editlow/actions/runs/49083564041) | Success on main. The Node.js 24 test step ran and passed. |
| [Pages 49083562789](https://github.com/tahahaseeb/Editlow/actions/runs/49083562789) | Success on main. Pages deployment `8509160940` is tied to this SHA. |
| [Live acceptance 49083628459](https://github.com/tahahaseeb/Editlow/actions/runs/49083628459) | Success from `work` at the same SHA. The workflow required all five checks to pass against the live Pages app. |
| [Recovery/export 49083630121](https://github.com/tahahaseeb/Editlow/actions/runs/49083630121) | Success on main. The deployment gate, Windows checkout recovery, production recovery, and production export steps passed. |

## Original acceptance criteria

These checks come from the [original brief](../docs/01-understand.md#measurable-success-criteria). The live runner executes them in order with synthetic data.

| Criterion | Verification |
| --- | --- |
| AC-01 — Create two clients and four videos. Each video stays under exactly one assigned client after reload. | [Runner AC-01](../.github/scripts/editlow-10f.mjs#L103) checks both clients' exact video lists before and after reload. |
| AC-02 — Move one video through Pending, Editing, Revision, and Done, checking the saved status after each change and reload. | [Runner AC-02](../.github/scripts/editlow-10f.mjs#L128) checks initial Pending, then saves and reloads Editing, Revision, Done, and Pending. |
| AC-03 — After reload, three revision notes have creation timestamps and appear newest first. | [Runner AC-03](../.github/scripts/editlow-10f.mjs#L137) checks note count, reversed entry order, descending UTC timestamps, and visible local-time labels. |
| AC-04 — One video per status yields four total. Moving the Pending video to Editing changes those counts to zero and two. | [Runner AC-04](../.github/scripts/editlow-10f.mjs#L167) asserts all four counts and the total before and after the change. |
| AC-05 — Show exactly two dated open videos in deadline order and mark only yesterday's overdue. Exclude the undated open video and the dated Done video. | [Runner AC-05](../.github/scripts/editlow-10f.mjs#L195) uses yesterday and tomorrow for open work and a deadline of today for Done. It checks both rows, their order, and the overdue label. |

## Judging map

| Criterion | Evidence to inspect |
| --- | --- |
| Lifecycle Coverage & Depth (30) | Trace the [original criteria](../docs/01-understand.md#measurable-success-criteria) through the [plan](../docs/02-plan.md), [build milestones](stage-03-build.md), [review fixes](stage-05-review.md), and [revision-specific verification](#verification-for-this-revision). |
| Codex Capability Use & Fit (25) | The [planning prompt](stage-02-plan.md) records the scoped handoff. The [build log](stage-03-build.md) pairs incremental changes with browser checks. The [review prompt and fix table](stage-05-review.md) show how the review scope led to specific fixes and checks. |
| Model & Reasoning-Effort Discipline (20) | Use the [provenance notes below](#model-and-effort-provenance) and the linked stage records to check which settings were reported, their rationale where recorded, and where evidence is missing. |
| Working Result & Engineering Craft (15) | [Try the live app](https://tahahaseeb.github.io/Editlow/). Use the [live acceptance](https://github.com/tahahaseeb/Editlow/actions/runs/49083628459), [recovery/export run](https://github.com/tahahaseeb/Editlow/actions/runs/49083630121), and [review findings](../docs/05-review.md) to verify behavior and failure handling. |
| Problem Worth Solving & Originality (10) | The [brief](../docs/01-understand.md) explains the cost of tracking editing work across messages and notes. The product focuses on per-video revision history and deadlines in a browser-local workflow. The evidence supports that design choice. Independent user validation, market demand, and comparative originality remain unverified. |

## Run locally and try the demo

From the repository root, run `py -3 -m http.server 8000 --bind 127.0.0.1` on Windows. If the Python launcher is unavailable, run `python -m http.server 8000 --bind 127.0.0.1`. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a fresh browser profile or private window. The app needs no package installation. To run the unit suite separately, use Node.js 24 and `node --test` from the repository root. [Setup and test instructions](../README.md#run-locally-on-windows)

1. In **Clients**, create **Demo Studio A** and **Demo Studio B**. Add **Sample Cut 1** and **Sample Cut 2** to A, and **Sample Cut 3** and **Sample Cut 4** to B.
2. Set the four videos to Pending, Editing, Revision, and Done respectively. On **Dashboard**, check for one in each status and four total. Move Sample Cut 1 to Editing and check that Pending falls to zero and Editing rises to two.
3. Add **Trim intro**, **Adjust color**, and **Fade out** as separate notes on Sample Cut 1. Give it tomorrow's deadline and Sample Cut 2 yesterday's. Leave Sample Cut 3 undated and give the Done video a deadline. Reload and verify the notes are timestamped and newest first. In **Deadlines**, expect Sample Cut 2 before Sample Cut 1, with only Sample Cut 2 overdue.
4. Use **Export backup** on Dashboard to download the synthetic records as JSON. The export leaves saved work intact. [Storage and recovery details](../docs/storage-recovery.md)

## Known limitations

- Backup restore is not implemented. There is no device sync or server backup. IndexedDB data belongs to the browser profile and site origin. Clearing site data can remove saved work. [Storage and backup documentation](../README.md#where-your-work-is-saved)
- Three low-severity review findings remain open. Revision controls can have ambiguous accessible names, overdue markers may stay stale across midnight until a refresh or update, and the historical checklist still has stale checkboxes. [Open findings](../docs/05-review.md#low--left-open)
- Review verified selected keyboard and narrow-screen behavior in Chromium. Other browser engines and screen-reader behavior were not fully verified. [Review limits](../docs/05-review.md#other-checks-and-limits)

## Model and effort provenance

| Record | Supported statement |
| --- | --- |
| [Understand](stage-01-understand.md) | User reported **GPT-6.2 Sol / Light** from the Codex UI. The attribution was added in a follow-up commit. |
| [Plan](stage-02-plan.md) and [Build milestones 1–2](stage-03-build.md) | User reported **GPT-6.2 Sol / Medium** from the Codex UI. The Plan entry explains why Medium fit the work. |
| [Build milestones 3–4](stage-03-build.md) | The log attributes **GPT-6.3 Astra / Light** to the user's reading of the Codex UI. |
| [Review](stage-05-review.md#model-and-reasoning-effort) | Actual model and effort are **UNVERIFIED**. High was intended. The placeholder and screenshot reference provide no verified setting. |
| Remaining work | Any historical setting without a direct record is **UNVERIFIED**. The [account usage report](model-usage.md) is aggregate and provides neither stage attribution nor reasoning effort. |
