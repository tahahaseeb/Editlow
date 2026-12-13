# Editlow release status — 2026-12-13

[Editlow](https://tahahaseeb.github.io/Editlow/) is deployed on GitHub Pages. The earlier [deployment run 48956896393](https://github.com/tahahaseeb/Editlow/actions/runs/48956896393) verified release commit `fc84f1b8642b3aee3734a52ae958d9ac116bc340`.

- **10E — Local acceptance passed 5/5.** The tested files matched the deployed release.
- **10F COMPLETE — LIVE 5/5 PASS.** [GitHub Actions run 48992020000](https://github.com/tahahaseeb/Editlow/actions/runs/48992020000) passed AC-01 through AC-05 on GitHub-hosted Windows.

The 10F live run tested Pages deployment `8497630046` at commit `1faa0c2ff49237d74a9fdf56c34aa84f4edbc3a0` ([deployment run 48991817747](https://github.com/tahahaseeb/Editlow/actions/runs/48991817747)). See the [release evidence](../evidence/stage-03-build.md) for the earlier blocked attempt and subsequent verification.

## 10G-D COMPLETE — Windows production acceptance passed

[Verified release evidence and GitHub sources](../evidence/stage-03-build.md#10g-d--production-acceptance-2026-12-13) · Verified 2026-12-13 UTC.

[PR #5](https://github.com/tahahaseeb/Editlow/pull/5) merged as `8c2352c4e0f5b4e2ff86bec792786f0777e12572`. [Pages run 49073067350](https://github.com/tahahaseeb/Editlow/actions/runs/49073067350) deployed that commit as deployment `8507867956`. [Windows run 49073129644](https://github.com/tahahaseeb/Editlow/actions/runs/49073129644) passed the deployment check, candidate recovery, live recovery and version-one backup export. The earlier 10F result applies to its original release.

## Stage 5 — Review complete, 13 December 2026

[PR #7](https://github.com/tahahaseeb/Editlow/pull/7) merged as `5d7ab67654b079c799470ddfb99efe87f0bfda58`. [Pages deployment 8509160940](https://github.com/tahahaseeb/Editlow/actions/runs/49083562789) served that commit at [Editlow](https://tahahaseeb.github.io/Editlow/). Both Windows runs passed on the release commit, covering [live AC-01 through AC-05](https://github.com/tahahaseeb/Editlow/actions/runs/49083628459) and [recovery and backup export](https://github.com/tahahaseeb/Editlow/actions/runs/49083630121).

The release addresses both High and all four Medium findings. The three Low findings remain open. See the [review](05-review.md) and [release evidence](../evidence/stage-05-review.md#production-verification).

**Working product — PASS. Final release — PASS.** The [additional local check](../evidence/stage-05-review.md#final-product-verification) verified client renaming, navigation from a due-today deadline, cancellation, editing, persistence and matching exports in one session. No release-blocking defect surfaced.

## Saved work and rollback

Editlow stores records in IndexedDB for one browser profile and origin. Migration preserves the original localStorage copy. Local preview and GitHub Pages use separate storage. There is no device sync or server backup. Clearing site data can permanently erase saved work.

Back up saved work and close older tabs before switching versions. If saving pauses, [review both copies](https://tahahaseeb.github.io/Editlow/recovery.html) and follow the [recovery procedure](storage-recovery.md). Legacy-only edits remain separate. See the [migration notes](../README.md#moving-from-the-older-version).

Use only compatible read-only maintenance for rollback. The Windows test simulated maintenance in the browser. No maintenance build was deployed. Older running code can still write to localStorage. Never redeploy the old writable build after migration.
