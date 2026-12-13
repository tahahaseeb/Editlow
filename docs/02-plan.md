# Stage 2 — Plan Editlow

Build the single-editor MVP defined in [Stage 1](01-understand.md). The editor can manage clients and videos, record revision feedback, and see the workload and upcoming deadlines.

This document preserves the original plan. It describes the initial `localStorage` design. The shipped application uses IndexedDB and keeps the legacy copy for migration and recovery. See the [current storage guidance](../README.md#where-your-work-is-saved) and [release status](release-status.md).

## Technology

Use plain HTML, CSS, and JavaScript ES modules. Store one versioned JSON document in browser `localStorage`. The app requires no login, backend, build step, third-party packages, or paid services. Node.js 24 runs development tests only.

Saved work belongs to the current browser profile and site origin. Clearing site data removes saved work, and a deployed site starts with separate storage from the local preview. Set that expectation in the app. Report storage errors without silently replacing saved records or claiming a failed save succeeded.

## File structure after implementation

| Path | Purpose |
| --- | --- |
| `index.html` | App entry point and navigation |
| `styles.css` | Layout, form, and status styles |
| `src/app.mjs` | Browser entry point, form events, and rendering |
| `src/model.mjs` | Record validation, updates, dashboard counts, and deadline and note ordering |
| `src/storage.mjs` | JSON serialization and persistence through an injected storage interface |
| `test/model.test.mjs`, `test/storage.test.mjs` | Behavior and persistence tests |
| `.github/workflows/test.yml` | Automated tests |
| `docs/`, `evidence/`, `AGENTS.md` | Lifecycle briefs, evidence logs, and contributor rules |

Use relative asset paths so the app works under the GitHub Pages repository subpath.

## Data model

| Record | Fields and rules |
| --- | --- |
| Stored document | `schemaVersion` starts at 1. `clients` and `videos` are arrays. |
| Client | Stable string `id` and required, trimmed `name`. |
| Video | Stable string `id`, existing `clientId`, required, trimmed `title`, `status`, nullable `deadline`, and a `revisionNotes` array. |
| Revision note | Stable string `id`, required, trimmed `text`, and `createdAt` in UTC ISO 8601 format, set at creation. Display the timestamp in local time. |

- A new video defaults to Pending. Allow moves between any of Pending, Editing, Revision, and Done. Reject other values.
- Store deadlines as valid `YYYY-MM-DD` calendar dates. An open video is overdue only when its deadline is before today in the editor’s local calendar. Include dated open videos and sort earliest first. Preserve input order for ties.
- Save by serializing one validated document to `localStorage`. Empty storage starts with empty arrays. Report malformed data and unsupported schema versions while preserving the stored value.
- Use fictional examples in tests and demos. Use Demo Studio A and Demo Studio B with Sample Cut 1 through Sample Cut 4. Use a note such as “Trim the sample intro by two seconds.”

## Screens

| Screen | Content and actions |
| --- | --- |
| Dashboard | Counts for Pending, Editing, Revision, and Done, plus the total video count. |
| Clients | List clients, create or rename a client, and open the client’s videos. |
| Client videos | List a client’s videos with status and deadline, and create a new video. |
| Video detail | Edit the title, assigned client, status, and optional deadline. Add timestamped notes and view newest first. Display “No deadline” when empty. |
| Deadlines | Show dated open videos in order with title, client, and due date. Mark overdue items and link to video details. |

## Historical milestone checklist

The original checklist records how the work was planned. Its checkboxes reflect the planning record. See the [build log](../evidence/stage-03-build.md) for completed work and verification.

- [ ] Add the app shell and navigation. Verify each destination opens, keyboard focus is visible, and the layout works at narrow widths.
- [ ] Add the storage adapter and empty state. Test initial load, reload, malformed data, and failed writes.
- [ ] Add client creation and renaming. Test required names and retained IDs, then verify both operations in the browser.
- [ ] Add client video lists and video creation. Test required titles, client association, and Pending defaults. Verify a new video survives reload.
- [ ] Add video editing. Test reassignment, all four status values, optional deadlines, and persistence after an edit.
- [ ] Add revision notes. Test blank input, creation timestamps, and newest-first order. Confirm notes survive reload.
- [ ] Add dashboard counts. Test empty and populated counts and verify counts update immediately after a status change.
- [ ] Add the deadline list. Test valid dates, ordering, overdue boundaries, and exclusion of Done and undated videos. Verify the overdue marker in the browser.
- [x] Milestone 9 — Automated testing
  - [x] Add `.github/workflows/test.yml`, check its configuration locally and run the Node.js 24 suite.
  - [x] Verified [Editlow tests run 48953243759](https://github.com/tahahaseeb/Editlow/actions/runs/48953243759) on PR #1. GitHub reported SUCCESS.
- [ ] Update the README with launch and test instructions. Publish the app and complete the Ship checks.

## Test plan

Run `node --test` at the repository root with Node.js 24 once the test files exist. Use built-in `node:test` and `node:assert/strict`. Keep model logic free of browser globals. Supply fixed times, an explicit local “today” date, fictional records, and a fresh in-memory storage implementation per test. Cover failed reads and writes, invalid values, round-trip persistence, counts, deadline boundaries, and revision ordering. [Node.js test runner documentation](https://nodejs.org/api/test.html)

Use a browser served over local HTTP to verify navigation, form labels and keyboard use, visible validation and storage errors, and the five Stage 1 acceptance criteria. Repeat the core flow on the deployed site with fictional data.

## Ship

1. After the tests pass, configure the public repository’s GitHub Pages source to deploy from the root of `main`. Serve the static files directly under the repository path. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
2. Open the Pages URL from repository settings in a fresh browser profile. Check that assets load and verify creation, status changes, revision notes, dashboard counts, deadline ordering, and persistence after reload.
3. Record the deployed URL in the README and document that saved work stays in that browser’s storage. The original revert procedure is superseded after IndexedDB migration. Follow the [compatible recovery procedure](storage-recovery.md), never redeploy the writable localStorage build, and verify the served version and saved records.

## Automate

Create `.github/workflows/test.yml` during implementation. Run on pushes to `main` and pull requests targeting `main`, with read-only repository contents access. Use a GitHub-hosted Linux runner, check out the code, set up Node.js 24, and run `node --test` from the repository root. A failing test fails the job. The workflow needs no package install, secrets, or deployment steps. Verify the result in the repository’s Actions tab. [GitHub Actions Node.js testing guide](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs)
