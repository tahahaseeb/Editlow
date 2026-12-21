# Editlow

Editlow is a browser-based video project tracker for freelance editors. Organize client work, track delivery deadlines and editing status, keep timestamped revision notes, and preview an attached video. Editlow manages the work around an edit. Use your video editing software to cut or render the footage.

[Open Editlow on GitHub Pages](https://tahahaseeb.github.io/Editlow/). The [Evidence Pack](evidence/README.md#published-challenge-release) links to the tested release commit, deployment, and production acceptance results.

## Try the judge demo

1. Open the published app or follow the local steps below. Use a fresh browser profile for the demo. On **Dashboard**, choose **Add your first client** and create a fictional client called **Demo Studio**.
2. Choose **Add your first video**, create **Sample Cut** with yesterday’s deadline, then open it by its title. Set its status to **Revision** and save.
3. Use **Attach video** with a short synthetic clip under 50 MiB. Play it, reload the page to check persistence, and try downloading the attachment.
4. Add two revision notes and verify that the newest appears first. Check **Deadlines** for the overdue video and **Dashboard** for the revision queue.
5. Use **Export backup** on the Dashboard. The JSON contains the project records and notes. Download the video file separately from its detail page.

## Run locally on Windows

Use a current browser with JavaScript and site storage enabled. These instructions use Python 3’s built-in HTTP server. Editlow needs no build step or package installation.

1. Open PowerShell in the repository root, the folder containing `index.html`.
2. Start the local server and leave the terminal open.

   ```powershell
   py -3 -m http.server 8000 --bind 127.0.0.1
   ```

   If Python 3 is available as `python` and you don’t have the `py` launcher, use `python -m http.server 8000 --bind 127.0.0.1` instead.

3. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in your browser. Use this address so the browser can load the JavaScript modules over HTTP.

Press **Ctrl+C** in PowerShell to stop the server.

## Track work

- **Clients** — Add or rename clients. Select a client’s name to see their videos and add a new one.
- **Videos** — Search by title, filter by client and status, and sort by priority, deadline, or title. New videos start as Pending. Open a video to edit its title, status, or deadline. Its client is fixed at creation.
- **Revision notes** — Add feedback to a video and review notes newest first, with timestamps in your local time.
- **Video attachments** — Open a video to attach one playable file up to 50 MiB. Preview, download, replace, or remove it from video details. Playback depends on the browser and the file’s codecs.
- **Dashboard** — See the total number of videos across clients and counts for Pending, Editing, Revision and Done.
- **Deadlines** — See dated, open videos earliest first. Dates before today in your local calendar are marked overdue. Select a title to open its editor.

## Where your work is saved

This version saves clients, video project records, submitted notes, and attached files in your browser’s IndexedDB. Files are stored on this device. To return to saved work, use the same browser profile and origin. An origin consists of the protocol, hostname and port. For example, switching from `127.0.0.1` to `localhost` or changing the port opens a separate storage area.

The local preview and the deployed site use separate storage. Editlow does not sync records between them, across profiles or across devices.

**Clearing site data can permanently remove your saved work.** Editlow has no server backup. Submit revision notes before refreshing or leaving the page because unsaved drafts are temporary.

## Moving from the older version

Before switching, export a backup and close all older Editlow tabs. On first use in the same profile and origin, Editlow validates the existing `localStorage` document and copies it into IndexedDB. It leaves the original unchanged. The original does **not** receive subsequent edits. If IndexedDB is unavailable or the migration fails, Editlow stops saving. Do not clear either store to resolve a storage error.

When Editlow detects that an older tab changed the legacy copy, it pauses saving. Closing the older tab alone does not resolve the difference. Use **Review saved copies** or open [recovery.html](recovery.html) on the same site to inspect and download both versions separately. Keep the files private. If any work is unaccounted for, remain read-only.

Only after review, you can archive both copies and keep working in IndexedDB. This never imports legacy edits or replaces either original. See the [recovery procedure](docs/storage-recovery.md). Deleting just the database can make the old copy look like a first installation.

## Working in multiple tabs

Updated tabs share committed records and refresh on change notifications or when you return to a tab. If someone changes the same video or client, the editor keeps your input and shows the saved values. **Load latest** replaces your input. Copy any text you want to keep first. New notes can be added independently.

## Export a backup

On the Dashboard, select **Export backup** to download a dated JSON file. It includes all saved clients, videos and revision notes from this browser profile and site, including IDs, deadlines and timestamps. Unsaved drafts are excluded.

Keep the file private. It contains unencrypted text and stays on your device unless you share it. Check your downloads before clearing site data. Editlow does not yet support restoring a backup.

JSON backups and recovery snapshots exclude video attachments. Keep the original files separately or download them from video details. Attachments share the browser’s site storage limits and can be lost when site storage is cleared or evicted.

The attachment update opens IndexedDB database version 2 and adds an attachment store without changing the version 1 JSON format. Close other Editlow tabs and reload if the upgrade is blocked. Once upgraded, earlier builds that require database version 1 cannot open the workspace.

## Run the tests

Use **Node.js 24** for testing. From the repository root, run these commands in PowerShell.

```powershell
node --version
node --test
```

The version should start with `v24.`. The built-in Node.js test runner runs the model and storage tests without the local HTTP server or an npm install.

For the Chromium browser checks, run the local HTTP server on port `18365` instead of `8000`. Install Playwright outside the checkout and use a local Chromium executable. From PowerShell in the repository root:

```powershell
$editlowTools = Join-Path $env:TEMP 'editlow-acceptance'
npm install --prefix $editlowTools --no-audit --no-fund --no-package-lock playwright@1.62.1
$env:NODE_PATH = Join-Path $editlowTools 'node_modules'
# Set CHROMIUM_PATH to the actual path of your installed Chromium or Chrome.
$env:CHROMIUM_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node .github/scripts/attachment-acceptance.mjs
node .github/scripts/workspace-acceptance.mjs
node .github/scripts/editlow-10f.mjs --local
```

The recovery and backup runners and their test environments are listed in the [Evidence Pack](evidence/README.md#local-verification-on-21-december-2026).
