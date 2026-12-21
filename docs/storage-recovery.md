# Storage recovery and compatible rollback

## Release rule

Once any profile has committed work in IndexedDB, never roll the site back to the writable localStorage application. A code revert can expose obsolete records or initialize an empty legacy document. It cannot recover IndexedDB edits. Version-one JSON is an export format. The previous application has no file importer.

Prefer a forward fix retaining the IndexedDB adapter. If normal editing must be suspended, use the read-only maintenance package below. Do not deploy the previous application alongside it. This is an operator policy, not a GitHub branch or deployment restriction.

## Preserve work on the affected profile

1. Stop editing. Copy unfinished input elsewhere before closing older tabs, including suspended tabs and other windows. Stay in the same browser profile and origin. Never clear site data to resolve this warning.
2. Open **Review saved copies** from the warning or open `recovery.html` directly. Loading this page never initializes a missing database or migrates data. If either source is unavailable, inspect the other one independently.
3. Download **Current IndexedDB** and **Legacy localStorage** separately where available. Check earlier conflicting copies and preserved snapshots as well. Keep these unencrypted files private. Verify each download opens as JSON and compare the counts, distinct IDs, relationships, revision text and timestamps against that source. Record separate SHA-256 fingerprints for later comparison. A download request alone does not establish a retained backup.
4. If a source fails validation, keep the original intact. Invalid or incomplete documents cannot be downloaded as valid backups. If the database cannot be inspected, an archive is missing, or a needed record cannot be accounted for, remain read-only and escalate. Do not reconstruct a missing database from the older copy.
5. If legacy edits still need reconciliation, select **Remain read-only**. There is no automatic merge or import. Otherwise, after reviewing and retaining the copies, explicitly confirm all three statements and select **Preserve copies and continue with IndexedDB**. The current record set remains authoritative. Legacy-only changes will stay separate.
6. Reopen recovery to verify the dated archive and its exports. Confirm the current download matches its pre-decision fingerprint. Return to an updated tab. A changed source or outdated decision requires fresh review. A failed transaction leaves the previous state intact. After interruption inspect the committed archives before retrying.

The archive and accepted baseline are stored in one transaction in the existing documents store. Ordinary writes never update the original migration snapshot or the legacy key. A detected conflict stays paused even if that key disappears. Preserved snapshots use browser quota and can be lost along with the database. Keep external copies.

Video attachments live in a separate store in IndexedDB database version 2. JSON downloads and preserved snapshots exclude attachments and cannot restore them. Download individual attachments from video details or keep the original files. Use a recovery-compatible build that can inspect database version 2. The recovery page can inspect version 1 without upgrading it. Older app builds that explicitly open database version 1 cannot reopen a version 2 workspace.

## Read-only maintenance package

Prepare an isolated static release directory, never in the live working tree. Keep the same origin and site path. Use the reviewed recovery-compatible revision.

- Include only `styles.css`, `src/recovery.mjs`, `src/storage.mjs`, `src/indexeddb.mjs` and `src/model.mjs` plus the five pages below.
- Copy `recovery.html` with the attribute `data-allow-continuation` removed to each of `index.html`, `clients.html`, `videos.html`, `deadlines.html` and `recovery.html`. Exclude `src/app.mjs` and all legacy assets. The recovery module also requires the recovery pathname to enable confirmation.
- Before any authorized release, check every route including the site root, video deep links and recovery in an isolated profile. Confirm read-only status, no visible edit or decision forms, no app script, no legacy initialization and unchanged records. Test with and without a pre-existing legacy key.
- A maintenance release cannot remove scripts already in memory or control cached old clients. Close all old tabs and verify the served version before reopening. Do not use a different origin as a substitute for checking the affected profile.
- Reintroduce only a compatible IndexedDB build. Verify both source fingerprints, newest IDs, revision histories, unresolved pauses and archive access from a fresh tab before permitting edits. Stop if results differ. Resolve open decisions only on the compatible recovery page.

## Reproducing the local checks

Run `node .github/scripts/legacy-recovery-acceptance.mjs` from a checkout with Git object `a536d979ac6714fed6bafb9679124986546872f9` and Playwright already available to the runner. The optional `CHROMIUM_PATH` chooses an existing executable. The harness uses a temporary loopback server and fresh contexts. It serves the actual prior release under a separate path at the same origin. It emulates the maintenance package without deploying anything.

The negative control intentionally serves legacy code outside maintenance. It can write, even while a new tab is open. Notifications help detect observable changes but cannot prevent those writes. A legacy value overwritten before observation may be unrecoverable. Independent database deletion can also remove all local history and make an old copy appear to be a first installation.
