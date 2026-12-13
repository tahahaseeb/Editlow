# Editlow repository guide

## Goal

Build a small browser-based tracker for a freelance video editor. Support clients, videos, Pending/Editing/Revision/Done statuses, timestamped revision notes, dashboard counts, and a deadline list. Use plain HTML, CSS, and JavaScript with IndexedDB. The original `localStorage` document is preserved for migration and recovery. The MVP has no login, backend, extra dependencies, or paid services.

## Structure

- `docs/` holds lifecycle briefs and `evidence/` holds stage logs. See [Stage 2](docs/02-plan.md) for the implementation plan.
- The planned app entry point is `index.html`, with styles in `styles.css` and browser JavaScript in `src/`.
- The planned tests live in `test/`. GitHub Actions will run them from `.github/workflows/test.yml`.

## Tests

With Node.js 24, run `node --test` from the repository root once the test files exist. Use `node:test` and `node:assert/strict`. Add tests for every feature and a browser check for interactions that depend on the DOM or real browser storage.

## Conventions and rules

- Use ES modules with `.mjs` extensions. Keep validation and derived lists and counts independent of the DOM. Pass storage and time inputs into the logic that needs them so tests can control them.
- Use descriptive names, semantic HTML, labeled controls, and relative asset paths. Render user-entered text as text using DOM APIs such as `textContent`.
- Keep commits small and focused. Run the relevant checks before committing and use a message that describes the change.
- Never commit secrets or real client information. Use fictional records in demos, screenshots, tests, and evidence.
