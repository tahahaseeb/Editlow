# Editlow release status — 2026-12-12

[Editlow](https://tahahaseeb.github.io/Editlow/) is deployed on GitHub Pages. [Deployment run 48956896393](https://github.com/tahahaseeb/Editlow/actions/runs/48956896393) verified release commit `fc84f1b8642b3aee3734a52ae958d9ac116bc340`.

- **10E — Local acceptance passed 5/5.** The tested files matched the deployed release.
- **10F COMPLETE — LIVE 5/5 PASS.** [GitHub Actions run 48992020000](https://github.com/tahahaseeb/Editlow/actions/runs/48992020000) passed AC-01 through AC-05 on GitHub-hosted Windows.

The live run tested Pages deployment `8497630046` at commit `1faa0c2ff49237d74a9fdf56c34aa84f4edbc3a0` ([deployment run 48991817747](https://github.com/tahahaseeb/Editlow/actions/runs/48991817747)). See the [release evidence](../evidence/stage-03-build.md) for the earlier blocked attempt and subsequent verification.

## Saved work

The deployed version stores records in `localStorage` for one browser profile and origin. Local preview and GitHub Pages use separate storage. There is no device sync or server backup. Clearing site data can permanently erase saved work.

## 10G-D review candidate

The candidate uses IndexedDB transactions and retains version-one JSON exports. Migration is local to each browser profile and origin. It has not been deployed. The earlier 10F result applies to the release identified above.

Before rollout, back up saved work and close old tabs. A rollback after new IndexedDB writes requires preserving and reconciling both stores. Reverting the code alone would display the older copy. See the [migration notes](../README.md#moving-from-the-older-version).

### Mixed-version release condition

Use the [compatible recovery procedure](storage-recovery.md) for this candidate. Do not redeploy the writable localStorage build after migration. The local maintenance simulation excludes the ordinary application script. Directly serving the old build bypasses that protection. Updated tabs contain detected differences but cannot revoke older running code. No repository deployment control or live maintenance rollout was performed.
