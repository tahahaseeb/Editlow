# Editlow release status — 2026-12-12

[Editlow](https://tahahaseeb.github.io/Editlow/) is deployed on GitHub Pages. [Deployment run 48956896393](https://github.com/tahahaseeb/Editlow/actions/runs/48956896393) verified release commit `fc84f1b8642b3aee3734a52ae958d9ac116bc340`.

- **10E — Local acceptance passed 5/5.** The tested files matched the deployed release.
- **10F — BLOCKED.** Cloud network policy prevented Chromium from loading the site (`ERR_TUNNEL_CONNECTION_FAILED`). All five live checks remain unverified. Windows execution is pending.

To complete 10F, run the reviewed `editlow-10f.mjs` in live mode on Windows and record the results for AC-01 through AC-05, full output and exit code in the [release evidence](../evidence/stage-03-build.md).

## Saved work

Editlow stores records in `localStorage` for one browser profile and origin. Local preview and GitHub Pages use separate storage. There is no device sync or server backup. Clearing site data can permanently erase saved work.
