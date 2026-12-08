# Stage 1 — Understand Editlow

## Problem

A freelance video editor needs one place to see which videos are active, what each client has requested, and what is due next. When assignments, feedback, and deadlines are spread across messages and personal notes, the editor has to reconstruct the state of each job before deciding what to work on. Editlow gives the editor a single view of video status, timestamped revision notes, and upcoming deadlines.

## Primary user

An independent freelance video editor who handles several clients at once and personally manages editing, revision rounds, and delivery. The editor is the only person who enters and reviews data in the MVP.

## Top five pain points

1. Client names and video assignments are spread across different places.
2. The editor has to check each job to tell whether it is Pending, Editing, Revision, or Done.
3. Feedback gets buried in message threads, making it hard to tell what changed and when.
4. The editor can miss a deadline when dates are recorded separately for each client.
5. Getting a count of active and completed work takes a manual review.

## MVP scope

- Create, view, and update client records and their associated videos. Each video belongs to one client and has a title, a status, and an optional deadline.
- Start new videos in Pending and let the editor update them to any of the four statuses as work changes. The four statuses are Pending, Editing, Revision, and Done.
- Add revision notes to a video. Record each note’s creation timestamp and display the newest notes first.
- Show a dashboard with counts for all four statuses.
- List dated videos that are still open in deadline order, earliest first, with overdue items clearly marked.

## Out of scope for now

- Client accounts, team access, and permissions
- Video uploads, playback, and frame-specific annotation
- Invoicing, payments, and time tracking
- Email or calendar integrations and automated reminders
- Approval workflows and advanced reporting

## Risks

| Risk | Effect | MVP response |
| --- | --- | --- |
| The editor forgets to update a video | The dashboard shows stale work | Make status updates available from the video record. |
| A video has no deadline | The deadline list omits work that might need attention | Show an explicit “No deadline” value on the video record. |
| The app interprets dates inconsistently | A video is marked overdue too early or too late | Treat the deadline as a calendar date and use the editor’s local date to determine overdue status. |
| Revision history gets hard to scan | The editor misses the latest request | Display each note’s creation timestamp and sort newest first. |

## Measurable success criteria

Test with two fictional clients, Demo Studio A and Demo Studio B, and four fictional videos titled Sample Cut 1 through Sample Cut 4. Use one video per status for the dashboard check. These are acceptance targets for the built MVP.

1. Create both clients and all four videos. Each video appears under exactly one assigned client and retains that association after a reload.
2. Move one test video through all four statuses. After each change, reload and confirm the saved status matches the last selection.
3. Add three revision notes to one test video at distinct times. After a reload, all three display a creation timestamp in newest-first order.
4. With one video in each status, confirm the dashboard shows exactly one per status and four in total. Move the Pending video to Editing and confirm those two counts change to zero and two.
5. Set two open videos’ deadlines to yesterday and tomorrow, leave the third open video undated, and give the Done video a deadline. Confirm the deadline list shows exactly the two dated open videos in ascending order and marks only yesterday’s video overdue.
