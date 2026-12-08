# Stage 3 — Build

## Milestone 1 — App shell and navigation

## Exact prompt

```text
Stage 3 (Build), milestone 1 only. Read AGENTS.md and docs/02-plan.md first. Implement ONLY the first milestone from the plan's task list: the app shell and navigation. Do not build later milestones.\
\
Rules: plain HTML, CSS and JavaScript, no dependencies, no npm install, fake demo data only. Navigation must open the Dashboard, Clients, and Deadlines screens as simple placeholders, keyboard focus must be visible, and the layout must work at narrow widths. Add a small test with node:test for any logic you write, and run it with node --test. Show me the test output. If there is no logic to test yet, say so honestly instead of inventing a test.\
\
Then create evidence/stage-03-build.md with: milestone name, the exact prompt I gave you, "Model: GPT-6.2 Sol, reasoning effort: Medium (third of five levels). Source: read from the Codex UI by the user.", what you built, the test result, and how I verify it by hand in the browser.\
\
Tell me exactly how to open the app in my browser.\
\
Make one clear commit and push to origin main. Show git log --oneline and git status.
```

## Model and reasoning effort

Model: GPT-6.2 Sol, reasoning effort: Medium (third of five levels). Source: read from the Codex UI by the user.

## What was built

Dashboard, Clients, and Deadlines each have a placeholder page. Native links open the pages, and each page identifies its current navigation link. The shared stylesheet wraps navigation at narrow widths and provides a visible keyboard focus outline. A skip link takes keyboard users to the main content.

## Verification results

`node --test` exited successfully with zero tests and zero failures. The shell uses native HTML links and CSS, so there is no JavaScript logic to unit-test.

Headless Chrome over local HTTP opened all three pages, verified each current-page link, and found no horizontal overflow at a 320 px viewport. Tab reached the skip link and navigation, the focused link had a visible 3 px outline, and Enter opened Clients.

## Verify by hand

1. From the repository root in PowerShell, run `Start-Process -FilePath (Resolve-Path -LiteralPath .\index.html).Path`. This opens the Dashboard in your default browser. You can also double-click `index.html` in File Explorer.
2. Select Clients, Deadlines, and Dashboard. Confirm each page opens with the matching heading and highlighted current link.
3. Open `index.html` in a fresh tab and press Tab. Confirm the skip link appears. Continue pressing Tab to see the focus outline move across the links, then press Enter to open the focused page.
4. Set the viewport to 320 px wide with browser developer tools and visit each page. Confirm the links wrap as needed and there is no horizontal scrolling.
