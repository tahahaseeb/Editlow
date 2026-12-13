# Stage 5 — Editlow repository review

Reviewed 13 December 2026. All line references use the pre-fix tree at `a0c27b1937af20cb0e4ab52423f86d4304f699cc`. Severity reflects the impact of a reproducible failure. High indicates a risk to the user's ability to recover work. Medium covers broken tasks or validation. Low covers limited inconvenience.

## High

- **H1 — Stale recovery downloads.** `src/recovery.mjs:13–35,49–55`. Leave recovery open, save a rename in another tab and export Current IndexedDB. The newly dated file contained the old name. Both live buttons captured the initial bytes. A user who relies on that file before clearing site data could lose recent edits. Check the selected live source at download time, require a fresh review if it changed and keep historical exports independent.
- **H2 — Unsafe release instructions.** `docs/02-plan.md:77` conflicts with `docs/storage-recovery.md:3–7`. Following the unconditional revert instruction across the IndexedDB migration serves a writable, obsolete dataset. The mixed-version negative control demonstrates this even with no original legacy key. Point operators to the restricted rollback procedure and preserve the historical context.

## Medium

- **M1 — Lost focus after conflict resolution.** `src/app.mjs:216–224,248,311`. Activate Load latest with Enter. The editor attempts focus while inert and the button disappears. Chromium leaves focus on the body. Return focus after enabling the form, including the failed-read path.
- **M2 — Lost focus on list refresh.** `src/app.mjs:76–104,149,254`. Focus Rename and return from another window. The refresh replaces the focused node even on an unchanged snapshot. Deadline links use the same replacement pattern. Keep focus on the same record and action when it survives, including after reordering.
- **M3 — Conflict text breaks reflow.** `src/app.mjs:211–212`, `styles.css:155–157`. A long unbroken saved value in a stale edit widened a 320 CSS pixel viewport to 1,344 pixels. Wrap saved names and titles in the alert.
- **M4 — Acceptance runner races persistence.** `.github/scripts/editlow-10f.mjs:100–118,126–139,199–209`. On loopback AC-01 saw only Demo Studio A immediately after submitting B. Other immediate reads and reloads also race asynchronous initialization or writes. Wait for committed UI results and page readiness. Keep every assertion and both checksum checks in `.github/workflows/live-acceptance.yml:39–49`.

## Low — left open

- **L1 — Ambiguous revision controls.** `videos.html:50–54`, `src/app.mjs:387–389`. The summary identifies its video, but multiple open panels expose identical textarea and submit names when navigating by controls alone.
- **L2 — Midnight rollover.** `src/app.mjs:96–102,144–148`. An uninterrupted focused deadline list can retain yesterday's overdue markers until a refresh, focus change or data update.
- **L3 — Historical checklist drift.** `docs/02-plan.md:54–65`. Original open checkboxes do not reflect all shipped milestones. Use release evidence for actual results.

## Other checks and limits

- Reviewed the tracked pages, styles, application modules, storage test double, test suites, automation, documentation and evidence. Compared behavior with the five criteria in `docs/01-understand.md` and the later migration decisions.
- No unsafe HTML insertion found. Names, titles, feedback and saved conflict values use text nodes. Record links use fixed paths and encoded parameters. Synthetic HTML-like text remained literal in Chromium. This is a source review and targeted check, not a security guarantee.
- `src/indexeddb.mjs:35–85` resolves on transaction completion and rejects aborts. `src/storage.mjs:118–206,222–246` validates migration, rechecks legacy changes and archives both copies transactionally. No writable localStorage fallback found. Older running clients can still write independently. Browser deletion and unobserved legacy overwrites remain outside these guarantees.
- Native field labels, skip links on the main screens and visible focus styles are present. Calculated contrast against the page background is 14.54:1 for body text, 7.55:1 for secondary text, 8.13:1 for errors, 6.31:1 for focus outlines and 3.97:1 for field borders (`styles.css:1–6,65–68,95–103,132–139`). Checked narrow reflow in Chromium. Screen readers and other browser engines were not verified.
- No embedded credentials or identifiable client records found in tracked content by inspection and pattern search. Public repository identifiers and Git author metadata exist. No exhaustive historical secret scan or identity verification was performed.
