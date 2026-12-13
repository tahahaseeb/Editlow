# Stage 5 — Review

Reviewed 13 December 2026 against `a0c27b1937af20cb0e4ab52423f86d4304f699cc`. See [severity-ranked findings and baseline line references](../docs/05-review.md).

## Exact prompt

```text
Stage 5 (Review). Do not add features. Review the whole repository like a strict code reviewer. Check: correctness bugs, XSS and unsafe HTML insertion (all user text must be escaped or inserted as text), localStorage and IndexedDB error handling, accessibility (labels, keyboard focus, contrast), narrow-screen layout, and secrets or real personal data. Write docs/05-review\.md with findings sorted by severity and the file and line of each. Then fix only the High and Medium findings, one commit per fix, with tests where possible. Create evidence/stage-05-review\.md with: the exact prompt, "Model: [MODEL + EFFORT]. Source: read from the Codex UI by the user.", why High effort fits a review, the findings, what was fixed, what was deliberately left. Run node --test and show the summary. Open a Pull Request into main for the fixes and the two new files, and show me the link. Do NOT merge it. Do NOT force-push or rewrite history. Show git log --oneline and git status.
```

## Model and reasoning effort

**Actual model and effort — unverified.** The following line is the user-supplied template. Neither its UI attribution nor the existence of a screenshot has been verified.

```text
Model: [MODEL NAME AS SHOWN IN UI], reasoning effort: [LEVEL AS SHOWN IN UI]. Source: read from the Codex UI by the user (screenshot saved).
```

High effort was the intention because the review required tracing concurrent saves across two storage systems and distinguishing test timing errors from application defects. The evidence does not establish whether High was used. Assess the findings by the documented reproductions, fixes and test results.

## Changes and verification

| Finding | Fix commit | Check |
| --- | --- | --- |
| H1 stale recovery downloads | `63830db` | Changed live copies blocked downloads until reload. Refreshed files matched both sources independently. Historical downloads still worked. |
| H2 unsafe revert guidance | `04fabc2` | Checked the linked recovery procedure and the old-build negative control. Direct legacy execution could still write. |
| M1 conflict focus | `ecd0f60` | Enter on Load latest returned focus to client name or video title. |
| M2 refresh focus | `dc7c761` | Rename kept focus after refresh. A separate browser check changed deadline order and focus followed Sample Cut 1. |
| M3 conflict overflow | `6106f5e` | The same 320px Chromium viewport measured 1,344px scroll width before and 320px after. All five pages fit. HTML-like input rendered literally. |
| M4 acceptance timing | `929ae17` | AC-01 originally read one client before the second save completed. All five criteria passed locally after waiting for saved UI state. Both workflow pins match the committed script. |

The Low findings remain open by request. L1 covers repeated revision control names, L2 covers midnight rollover and L3 covers the historical roadmap checkboxes. No features or schema changes were added.

## Local results

Linux, Node.js v24.22.3, Chromium 156.0.8078.79, isolated contexts and synthetic records. Browser runs used loopback only. These pre-merge results cover local execution only.

- `.github/scripts/legacy-recovery-acceptance.mjs` passed the stale download checks, invalid and unavailable source cases, late writes, missing legacy key and three mixed-version rounds including interruption and restricted rollback simulation.
- `.github/scripts/indexeddb-acceptance.mjs` passed migration, abort, form, narrow layout, synchronization and export checks. All 40 runs retained 200 of 200 clients in both reloaded tabs and a fresh tab. Both update rounds reached revision 400.
- `.github/scripts/editlow-10f.mjs --local` passed AC-01 through AC-05. The workflow YAML and embedded Bash syntax were checked. The runner SHA-256 is `087a74883253e77fec1236ab60564d0e0bece5c2cb5faa83e4cfc7af9d76bfd3`.

`node --test` exited 0.

```text
ℹ tests 67
ℹ suites 0
ℹ pass 67
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 151.767936
```

## Final review before integration

On 13 December 2026 the application, tests and automation at `89a9aeb` matched the locally tested `929ae17` tree for those paths. [PR CI](https://github.com/tahahaseeb/Editlow/actions/runs/49078330415) passed. Additional isolated Chromium checks on loopback forced read failures after opening recovery. Both the IndexedDB and legacy buttons reported failure without downloading stale data. A failed Load latest read kept the typed client name and restored focus to the name field.

See [PR #7](https://github.com/tahahaseeb/Editlow/pull/7) for the integration and deployment record.

## Production verification

Stage 5 completed on 13 December 2026 UTC. [PR #7](https://github.com/tahahaseeb/Editlow/pull/7) merged reviewed head `a3e05ac5dacf410e481f88f1471e05a3971c091d` into main as `5d7ab67654b079c799470ddfb99efe87f0bfda58`. The Git trees matched. The final PR correction clarified the unverified model template and recorded failure checks. The model and reasoning effort remain unverified.

| Source | Verified result |
| --- | --- |
| [Final PR CI](https://github.com/tahahaseeb/Editlow/actions/runs/49083543564) and [main CI](https://github.com/tahahaseeb/Editlow/actions/runs/49083564041) | Both succeeded. The 67-test count above is from the local run. |
| [Pages run 49083562789](https://github.com/tahahaseeb/Editlow/actions/runs/49083562789) and [deployment 8509160940](https://api.github.com/repos/tahahaseeb/Editlow/deployments/8509160940) | Successful deployment of the merge SHA to [Editlow](https://tahahaseeb.github.io/Editlow/). |
| [Windows live job 150983989593](https://github.com/tahahaseeb/Editlow/actions/runs/49083628459/job/150983989593) | SUCCESS. The work branch fast-forwarded to the release SHA for the required branch check. The workflow verified the pinned script and required LIVE 5/5 PASS for client associations, status persistence, revision ordering, dashboard counts and deadlines. |
| [Windows recovery job 150983994980](https://github.com/tahahaseeb/Editlow/actions/runs/49083630121/job/150983994980) | SUCCESS. Deployment verification, candidate recovery, production recovery and production export all ran and passed on the merge SHA. |

GitHub reported successful steps on windows-2025. The [recovery runner](https://github.com/tahahaseeb/Editlow/blob/5d7ab67654b079c799470ddfb99efe87f0bfda58/.github/scripts/legacy-recovery-acceptance.mjs) requires stale live downloads to be refused, refreshed copies to match, and interrupted archives to leave both originals intact. It simulates restricted rollback in the browser and checks that the legacy build can still write if served directly. The runners used synthetic records in isolated contexts and treat cleanup failure as a failed run. Focus and reflow checks remain local evidence.

## Final product verification

**Working product — PASS. Final release — PASS.** On 13 December 2026 UTC, GitHub still reported [PR #7](https://github.com/tahahaseeb/Editlow/pull/7) merged. All ten changed file hashes matched the reviewed checkout. The PR head and release commit shared tree `9517b508b78cff9a327cd142103327aaf68b9dbe`. The latest successful [Pages deployment](https://api.github.com/repos/tahahaseeb/Editlow/deployments/8509160940) and both Windows jobs above matched main at `5d7ab67654b079c799470ddfb99efe87f0bfda58`. We verified their conclusions and individual production steps again without redispatching the same checks.

A complementary local browser check exercised one continuous workflow on that tree. It used Chromium 156.0.8078.79 on Linux, a fresh 320 × 740 context, a loopback server and fictional data. The browser used America/Los_Angeles, where the local date was still 12 December.

1. Blank names, titles and notes left record counts unchanged. Renaming Demo Studio A to Demo Studio B preserved the client ID through reload.
2. A deadline due that local day had no overdue marker. Its link opened the assigned video. Cancel left the saved video unchanged.
3. Changing Sample Cut 1 to Sample Cut 2, selecting Revision and clearing the date survived reload. The video ID, owner and timestamped note stayed intact. The deadline list was empty and the dashboard showed one Revision video and one total.
4. Dashboard and recovery downloads each matched the stored JSON byte for byte at revision 5. Neither changed the IndexedDB row or created a legacy key. No unexpected request failures or page errors were observed. Closing the temporary context left zero open contexts.

No release-blocking defect surfaced. The three Low findings in the [review](../docs/05-review.md) remain open. The product stores work in the browser, and backup import remains outside its current scope.
