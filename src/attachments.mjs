import { MAX_ATTACHMENT_BYTES } from './storage.mjs';

function validatePlayback(file, signal) {
  if (!file.size || file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Choose a non-empty video file up to 50 MiB.');
  }
  // Decode the first frame with the browser. A filename or MIME type cannot establish playback.
  return new Promise((resolve, reject) => {
    const probe = document.createElement('video');
    const url = URL.createObjectURL(file);
    function finish(problem) {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      probe.onloadeddata = probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      URL.revokeObjectURL(url);
      if (problem) reject(problem);
      else resolve();
    }
    const abort = () => finish(new DOMException('Video check interrupted.', 'AbortError'));
    const unsupported = () => new Error('This browser could not read a video frame. The file may be unsupported or damaged.');
    const timeout = setTimeout(() => finish(new Error('Video check timed out. Try a smaller file or a different format.')), 15000);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    probe.preload = 'auto';
    probe.onloadeddata = () => finish(probe.videoWidth && probe.videoHeight ? null : unsupported());
    probe.onerror = () => finish(unsupported());
    probe.src = url;
  });
}

export function setupAttachment(section, storage, clientId, videoId) {
  const details = section.querySelector('[data-attachment-current]');
  const player = section.querySelector('video');
  const download = section.querySelector('[data-attachment-download]');
  const picker = section.querySelector('input');
  const remove = section.querySelector('[data-attachment-remove]');
  const label = section.querySelector('[data-attachment-label]');
  const fileInfo = section.querySelector('[data-attachment-file]');
  const metadata = section.querySelector('[data-attachment-metadata]');
  const status = section.querySelector('[data-attachment-status]');
  const error = section.querySelector('[data-attachment-error]');
  const readError = 'Could not read this attachment. Reload Editlow and try again.';
  let current;
  let preview;
  let busy = false;
  let active = true;
  let loaded = false;
  let revision;
  let request = 0;
  let validation;
  let pickerAttachmentId;
  section.hidden = false;
  status.textContent = 'Checking for an attachment…';

  function controls() {
    picker.disabled = busy || !loaded;
    remove.disabled = picker.disabled;
  }

  function releasePreview() {
    if (!preview) return;
    player.pause();
    player.removeAttribute('src');
    download.removeAttribute('href');
    player.load();
    URL.revokeObjectURL(preview);
    preview = undefined;
  }

  function display(attachment) {
    if (attachment?.id === current?.id && (!attachment || preview) && loaded) return;
    const focused = document.activeElement;
    const removingFocusedControl = !attachment && (focused === remove || details.contains(focused));
    releasePreview();
    current = attachment;
    details.hidden = !current;
    remove.hidden = !current;
    label.textContent = current ? 'Replace video' : 'Attach video';
    metadata.textContent = '';
    if (attachment) {
      const { blob, name } = attachment;
      fileInfo.textContent = name + ' · ' + (blob.size < 1024 * 1024
        ? (blob.size / 1024).toFixed(1) + ' KiB' : (blob.size / (1024 * 1024)).toFixed(1) + ' MiB');
      preview = URL.createObjectURL(blob);
      download.href = preview;
      download.download = name;
      player.hidden = false;
      player.src = preview;
    }
    if (removingFocusedControl) picker.focus();
  }

  player.onloadedmetadata = () => {
    const fields = [];
    if (player.videoWidth && player.videoHeight) fields.push(player.videoWidth + ' × ' + player.videoHeight);
    if (Number.isFinite(player.duration)) fields.push(player.duration.toFixed(1) + ' seconds');
    metadata.textContent = fields.join(' · ');
  };
  player.onerror = () => {
    if (!preview) return;
    player.hidden = true;
    metadata.textContent = 'Preview unavailable in this browser. You can still download or replace the file.';
  };

  async function refresh(nextRevision) {
    if (!active || (nextRevision !== undefined && nextRevision === revision)) return;
    revision = nextRevision;
    const id = ++request;
    try {
      const attachment = await storage.getAttachment(clientId, videoId);
      if (!active || id !== request) return;
      display(attachment);
      if (!loaded && !busy) status.textContent = '';
      if (error.textContent === readError) error.textContent = '';
      loaded = true;
    } catch {
      if (!active || id !== request) return;
      revision = undefined;
      loaded = false;
      releasePreview();
      details.hidden = true;
      if (!busy) status.textContent = '';
      error.textContent = readError;
    } finally {
      if (active && id === request) controls();
    }
  }

  async function change(file, previous) {
    const restoreFocus = document.activeElement === picker || document.activeElement === remove;
    const removal = file === null;
    busy = true;
    controls();
    error.textContent = '';
    status.textContent = removal ? 'Removing attachment…' : 'Checking video playback…';
    try {
      if (file) {
        validation = new AbortController();
        await validatePlayback(file, validation.signal);
        validation = undefined;
        if (!active) return;
        status.textContent = 'Saving video in this browser…';
      }
      await storage.updateAttachment(clientId, videoId, previous, file);
      status.textContent = removal ? 'Attachment removed.' : 'Video attached.';
      await refresh();
    } catch (problem) {
      if (problem.name === 'AbortError' && validation?.signal.aborted) return;
      status.textContent = '';
      error.textContent = problem.name === 'QuotaExceededError'
        ? 'Browser storage is full. This change was not saved. Try a smaller file or free space without clearing Editlow data.'
        : problem.message;
      await refresh();
    } finally {
      validation = undefined;
      busy = false;
      controls();
      if (active && restoreFocus && document.activeElement === document.body) picker.focus();
    }
  }

  picker.addEventListener('click', () => {
    if (active && loaded && !busy) pickerAttachmentId = current?.id ?? null;
  });
  picker.addEventListener('cancel', () => { pickerAttachmentId = undefined; });
  picker.onchange = () => {
    const file = picker.files[0];
    const previous = pickerAttachmentId;
    pickerAttachmentId = undefined;
    picker.value = '';
    if (!file || busy || !active || !loaded) return;
    if (previous === undefined || previous !== (current?.id ?? null)) {
      status.textContent = '';
      error.textContent = previous === undefined
        ? 'Open the file picker again to attach a video.'
        : 'The attachment changed in another tab. Review the current file and try again.';
      return;
    }
    change(file, previous);
  };
  remove.onclick = () => {
    const previous = current?.id ?? null;
    if (!busy && window.confirm('Remove this attachment from Editlow? Your original file stays on your device.')) change(null, previous);
  };
  window.addEventListener('pagehide', () => {
    active = false;
    ++request;
    if (validation) {
      validation.abort();
      status.textContent = 'Video check interrupted. Choose the file again.';
    }
    releasePreview();
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    active = true;
    refresh();
  });
  return refresh;
}
