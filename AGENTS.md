# Editlow repository guide

## Goal

Build a small browser-based tracker for a freelance video editor. Support clients, video projects with one browser-local video attachment each, Pending/Editing/Revision/Done statuses, timestamped revision notes, dashboard counts, and a deadline list. Use plain HTML, CSS, and JavaScript with IndexedDB. The original `localStorage` document is preserved for migration and recovery. The app has no login, backend, runtime dependencies, or paid services.

## Structure

- `docs/` holds lifecycle briefs and `evidence/` holds stage logs. See [Stage 2](docs/02-plan.md) for the implementation plan.
- `index.html` opens the Dashboard. The other entry points are `clients.html`, `videos.html`, `deadlines.html`, and `recovery.html`. Shared styles are in `styles.css` and browser modules are in `src/`.
- Application tests live in `test/` and run through `.github/workflows/test.yml`. Browser acceptance scripts live in `.github/scripts/`.

## Tests

With Node.js 24, run `node --test` from the repository root. Use `node:test` and `node:assert/strict`. Add tests for every feature and a browser check for interactions that depend on the DOM or real browser storage. Use a fresh browser context and fictional records for acceptance checks.

## Conventions and rules

- Use ES modules with `.mjs` extensions. Keep validation and derived lists and counts independent of the DOM. Pass storage and time inputs into the logic that needs them so tests can control them.
- Use descriptive names, semantic HTML, labeled controls, and relative asset paths. Render user-entered text as text using DOM APIs such as `textContent`.
- Keep commits small and focused. Run the relevant checks before committing and use a message that describes the change.
- Never commit secrets or real client information. Use fictional records in demos, screenshots, tests, and evidence.
