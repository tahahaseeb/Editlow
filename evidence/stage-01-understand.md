# Stage 1 — Understand evidence log

## Exact prompt

```text
We are starting Stage 1 (Understand) of a lifecycle project called Editlow: a small web app for a freelance video editor to track client work (clients, videos, status Pending/Editing/Revision/Done, revision notes with timestamps, a dashboard, and a deadline list).\
\
Do NOT write app code. Only create these two files:\
\
1\. docs/01-understand.md with: the problem in 3 sentences, who the user is, the top 5 pain points, the MVP scope (what is in), what is out of scope for now, risks, and 5 measurable success criteria. Use fake demo data only, no real client information.\
\
2\. evidence/stage-01-understand.md, an evidence log with: stage name, the exact prompt I gave you, the model and reasoning effort used, why that effort level fits this stage, what you produced, and how I should verify it.\
\
Then make one git commit with a clear message and show me git log --oneline. Do not push yet.
```

## Model and reasoning effort

- Model: GPT-6.2 Sol, reasoning effort: Light (second of five levels on the Codex effort slider). Source: read from the Codex UI by the user, not self-reported by the model.
- A focused reasoning pass fits this stage because the brief already defines the user and core features. The work calls for checking scope boundaries and turning requirements into measurable acceptance checks.

## Outputs

- [Stage 1 brief](../docs/01-understand.md) with the problem, primary user, five pain points, MVP scope, exclusions, risks, and five measurable success criteria using fictional data.
- This evidence log records the prompt, model information, rationale, outputs, and verification steps.

## Verification

1. Read the brief and confirm the problem has three sentences and that there are five pain points and five measurable success criteria.
2. Check that the MVP covers clients, videos, all four requested statuses, timestamped revision notes, the dashboard, and the deadline list. Review the scope assumptions and confirm all demo records are fictional.
3. Run `git show --stat HEAD` and confirm the commit contains exactly the two Markdown files, then run `git log --oneline` to see the commit and `git status --short` to confirm a clean working tree.
