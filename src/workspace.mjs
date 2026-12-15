import { searchWorkspace, deadlineList, calendarDate } from './model.mjs';

const paths = {
  dashboard: 'M3 10 12 2l9 8v11h-6v-7H9v7H3z',
  sync: 'M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6M4 13a8 8 0 0 0 14 5l3-3m0 6v-6h-6',
  settings: 'M10 2h4l.7 2.4 2.3 1.3 2.4-.6 2 3.5-1.7 1.8v3.2l1.7 1.8-2 3.5-2.4-.6-2.3 1.3L14 22h-4l-.7-2.4L7 18.3l-2.4.6-2-3.5 1.7-1.8v-3.2L2.6 8.6l2-3.5 2.4.6 2.3-1.3ZM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0',
  bell: 'M4 17 6 14V9a6 6 0 0 1 12 0v5l2 3ZM10 20q2 3 4 0M12 3V2',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5M18.5 18.5 20 20M4 20l1.5-1.5m13-13L20 4',
  phone: 'M7 2h10v20H7ZM11 19h2',
  crown: 'M4 20h16L22 6l-6 5-4-8-4 8-6-5z',
  play: 'M8 5v14l11-7z',
  people: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM6 21v-3a6 6 0 0 1 12 0v3zM6 6a3 3 0 1 0 0 6Q4 9 6 6m12 0a3 3 0 1 1 0 6q2-3 0-6M1 19v-2q0-4 5-4-2 2-2 6zm22 0v-2q0-4-5-4 2 2 2 6z',
  right: 'm9 6 6 6-6 6',
  bolt: 'M14 2 4 14h7l-1 8L20 10h-7z',
  external: 'M14 4h6v6M20 4l-10 10M10 5H6q-2 0-2 2v11q0 2 2 2h11q2 0 2-2v-4',
  userPlus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM19 7v6m-3-3h6',
  database: 'M20 6a8 3 0 1 1-16 0 8 3 0 1 1 16 0ZM4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  users: 'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM17 4a3.5 3.5 0 0 1 0 6.5M22 21v-2a4 4 0 0 0-4-4',
  video: 'M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM16 10l6-3v10l-6-3',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4M17 3v4M3 10h18',
  calendarCheck: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4M17 3v4M3 10h18M9 15l2 2 4-4',
  message: 'M15 16H6l-4 3V6q0-2 2-2h12q2 0 2 2v8q0 2-3 2ZM8 19h10l4 3V10M6 9h8M6 12h5',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  plus: 'M12 5v14M5 12h14',
  down: 'm6 9 6 6 6-6',
  left: 'M21 12H3m7-7-7 7 7 7',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  clock: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 7v5l3 2',
  edit: 'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4M14 21h7',
  revision: 'M3 4v6h6M3 10a9 9 0 1 1 .5 6',
  done: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0Zm-14 0 3 3 6-6',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  help: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9a3 3 0 1 1 4 3q-1 .5-1 1.5M12 17h.01',
  close: 'M6 6l12 12M6 18 18 6',
  device: 'M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm4 17h6M12 17v4',
  shield: 'M12 2q4 3 8 3v7q0 6-8 10-8-4-8-10V5q4 0 8-3Zm-4 10 3 3 5-6',
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name]);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.symbol = name;
  svg.append(path);
  return svg;
}

export function videoUrl(clientId, videoId) {
  const params = new URLSearchParams({ clientId });
  if (videoId !== undefined) params.set('videoId', videoId);
  return 'videos.html?' + params;
}

// Only fixed shell markup is parsed. Saved names, titles and notes are always text.
export function setupWorkspace() {
  document.querySelector('main').insertAdjacentHTML('beforebegin', `
    <aside class="sidebar" id="sidebar">
      <a class="brand" href="index.html"><img src="mark.svg" alt=""><span>Editlow<small>Create · Organize · Deliver</small></span></a>
      <nav aria-label="Main">
        <a data-page="dashboard" href="index.html"><i data-icon="dashboard"></i>Dashboard</a>
        <a data-page="clients" href="clients.html"><i data-icon="people"></i>Clients</a>
        <a data-page="videos" href="videos.html"><i data-icon="video"></i>Videos</a>
        <a data-page="deadlines" href="deadlines.html"><i data-icon="calendarCheck"></i>Deadlines</a>
        <a class="recovery-nav" href="recovery.html" target="_blank" rel="noopener"><i data-icon="revision"></i>Recovery</a>
      </nav>
      <div class="sidebar-tools">
        <button data-settings><i data-icon="settings"></i>Settings</button>
        <button class="help"><i data-icon="help"></i>Help</button>
      </div>
      <section class="guide">
        <i data-icon="crown"></i>
        <h2>Workspace tips</h2>
        <p>Get more from your workspace.</p>
        <button class="primary" data-help>Explore tips<i data-icon="arrow"></i></button>
      </section>
      <button class="local" data-settings>
        <span class="avatar"></span>
        <span><strong data-profile></strong><small data-local>Checking storage…</small></span>
        <i data-icon="down"></i>
      </button>
    </aside>
    <header class="topbar">
      <button class="plain toggle" aria-label="Toggle sidebar" aria-controls="sidebar" aria-expanded="true"><i data-icon="panel"></i></button>
      <a class="brand" href="index.html"><img src="mark.svg" alt="">Editlow</a>
      <button class="search" aria-label="Search workspace" aria-keyshortcuts="Control+k Meta+k"><i data-icon="search"></i><span>Search anything...</span><kbd>Ctrl + K</kbd></button>
      <button class="plain alerts" aria-label="Deadline notifications"><i data-icon="bell"></i></button>
      <button class="plain theme" aria-label="Light theme" aria-pressed="false" title="Toggle theme"><i data-icon="sun"></i></button>
      <button class="avatar" data-settings aria-label="Workspace settings"></button>
    </header>
    <dialog id="settings" aria-labelledby="settings-title">
      <div class="dialog-heading"><h2 id="settings-title">Workspace settings</h2><button class="plain" aria-label="Close"><i data-icon="close"></i></button></div>
      <p>Personalize this tab. These preferences stay separate from your saved work.</p>
      <label>Display name<input type="text" maxlength="32" autocomplete="off" placeholder="Local workspace"></label>
      <button class="primary" id="save-profile">Save name</button>
      <button data-help>Help</button>
      <a href="recovery.html" target="_blank" rel="noopener">Recovery</a>
    </dialog>
    <dialog id="alerts" aria-labelledby="alerts-title">
      <div class="dialog-heading"><h2 id="alerts-title">Deadline notifications</h2><button class="plain" aria-label="Close"><i data-icon="close"></i></button></div>
      <p></p><div class="results"></div>
      <a href="deadlines.html">All deadlines</a>
    </dialog>
    <dialog id="help" aria-labelledby="help-title">
      <div class="dialog-heading"><h2 id="help-title">Workspace help</h2><button class="plain" aria-label="Close"><i data-icon="close"></i></button></div>
      <h3>Organize your work</h3>
      <p>Start in Clients. Open a client to add a video, then use Edit Video to update its status or deadline. Expand Revision notes to record feedback.</p>
      <h3>Find an item</h3>
      <p>Press Ctrl K or ⌘ K to search clients and videos. Use Tab to reach a result, Enter to open it and Escape to close the dialog.</p>
      <h3>Protect your data</h3>
      <p>Work stays in this browser profile on this site. Clearing site data can erase it. Export a backup from Dashboard and keep the unencrypted JSON private. There is no file import.</p>
      <a href="recovery.html" target="_blank" rel="noopener">Review saved copies</a>
    </dialog>
    <dialog id="finder" aria-labelledby="find-title">
      <div class="dialog-heading"><h2 id="find-title"></h2><button class="plain" aria-label="Close"><i data-icon="close"></i></button></div>
      <input type="search" aria-labelledby="find-title">
      <p role="status"></p>
      <div class="results"></div>
      <button data-start-video hidden>New Video</button>
      <a href="clients.html#client-name"><i data-icon="plus"></i>Add client</a>
    </dialog>
  `);
  for (const node of document.querySelectorAll('[data-icon]')) node.replaceWith(icon(node.dataset.icon));
  const active = document.querySelector('nav [data-page="' + document.body.dataset.page + '"]');
  active.setAttribute('aria-current', 'page');
  const toggle = document.querySelector('.toggle');
  toggle.onclick = () => {
    const collapsed = document.body.classList.toggle('collapsed');
    toggle.setAttribute('aria-expanded', String(!collapsed));
  };

  const menu = document.querySelector('#create-menu');
  if (menu) {
    function positionMenu() {
      if (!menu.matches(':popover-open')) return;
      const rect = document.querySelector('#new-button').getBoundingClientRect();
      const { width, height } = menu.getBoundingClientRect();
      // On small screens the sidebar occupies the bottom of the viewport.
      const navTop = document.querySelector('.sidebar').getBoundingClientRect().top;
      const maxTop = (navTop || innerHeight) - height - 8;
      const top = rect.bottom + 6 > maxTop ? rect.top - height - 6 : rect.bottom + 6;
      menu.style.top = Math.max(8, Math.min(top, maxTop)) + 'px';
      menu.style.left = Math.max(8, Math.min(rect.right, document.documentElement.clientWidth - 8) - width) + 'px';
    }
    // The closed popover has no dimensions. Measure it just before the first paint.
    menu.addEventListener('beforetoggle', event => {
      if (event.newState === 'open') requestAnimationFrame(positionMenu);
    });
    window.addEventListener('resize', positionMenu);
    window.addEventListener('scroll', positionMenu);
  }

  const help = document.querySelector('#help');
  const settings = document.querySelector('#settings');
  for (const button of document.querySelectorAll('.help, [data-help]')) {
    button.onclick = () => {
      settings.close();
      help.showModal();
    };
  }
  setupPreferences(settings);
  const alerts = document.querySelector('#alerts');
  const alertButton = document.querySelector('.alerts');
  const results = alerts.querySelector('.results');
  let due;
  function renderAlerts() {
    if (!due) {
      alerts.querySelector('p').textContent = 'Saved work unavailable.';
      return;
    }
    alerts.querySelector('p').textContent = due.length ? 'Overdue or due today' : 'Nothing overdue or due today.';
    const focused = results.contains(document.activeElement) && document.activeElement.href;
    const links = due.map(item => {
      const link = document.createElement('a');
      link.href = videoUrl(item.clientId, item.id);
      link.textContent = item.title + ' · ' + item.deadline;
      return link;
    });
    results.replaceChildren(...links);
    if (focused) {
      const match = links.find(link => link.href === focused);
      (match ?? links[0] ?? alerts.querySelector('button')).focus();
    }
  }
  alertButton.onclick = () => {
    renderAlerts();
    alerts.showModal();
  };
  alerts.onclose = () => {
    alerts.querySelector('p').textContent = '';
    results.replaceChildren();
  };
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.onclick = event => {
      if (event.target.closest('a')) dialog.close();
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    };
  }
  const updateFinder = setupFinder(menu);
  return data => {
    const today = new Date();
    const date = document.querySelector('.today time');
    if (date) date.textContent = today.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const day = calendarDate(today);
    due = deadlineList(data, day).filter(entry => entry.deadline <= day);
    alertButton.classList.toggle('unread', due.length > 0);
    alertButton.setAttribute('aria-label', 'Deadline notifications, ' +
      (due.length ? due.length + ' due or overdue' : 'none due'));
    if (alerts.open) renderAlerts();
    updateFinder(data);
  };
}

function setupFinder(menu) {
  const dialog = document.querySelector('#finder');
  const input = dialog.querySelector('input');
  const results = dialog.querySelector('.results');
  const message = dialog.querySelector('p');
  let records;
  let choosing;
  let deadline;

  function render() {
    const matches = records ? searchWorkspace(records, input.value, choosing) : [];
    const items = deadline ? matches.filter(item => item.videoId !== undefined) : matches;
    message.textContent = !records ? 'Saved work unavailable.' : items.length ? '' :
      input.value.trim() ? 'No matches found.' : deadline && records.clients.length ? 'Create a video first to set a deadline.' : 'Add a client to get started.';
    const focused = results.contains(document.activeElement) && document.activeElement.href;
    results.replaceChildren();
    for (const { name, clientId, videoId, clientName } of items) {
      const link = document.createElement('a');
      link.href = videoUrl(clientId, videoId) + (choosing ? '#video-form' : deadline ? '#deadline' : '');
      link.textContent = name;
      link.prepend(icon(videoId === undefined ? 'users' : 'video'));
      if (clientName) {
        const client = document.createElement('small');
        client.textContent = clientName;
        link.append(client);
      }
      results.append(link);
      if (focused === link.href) link.focus({ preventScroll: true });
    }
    if (focused && !results.contains(document.activeElement)) input.focus();
  }

  function open(clientsOnly, setDeadline = false) {
    deadline = setDeadline;
    menu?.hidePopover();
    choosing = clientsOnly;
    input.value = '';
    const editingClient = document.querySelector('#client-form button[type="button"]:not([hidden])');
    dialog.querySelector(':scope > a').hidden = Boolean(editingClient || (deadline && records?.clients.length));
    dialog.querySelector('[data-start-video]').hidden = !deadline || !records?.clients.length;
    input.placeholder = deadline ? 'Search videos' : choosing ? 'Search clients' : 'Search clients and videos';
    dialog.querySelector('h2').textContent = deadline ? 'Set a video deadline' : choosing ? 'Choose a client for your video' : 'Search workspace';
    render();
    dialog.showModal();
    input.focus();
  }

  input.oninput = render;
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) results.firstElementChild?.click();
  };
  dialog.querySelector('[data-start-video]').onclick = () => open(true);
  for (const button of document.querySelectorAll('[data-deadline]')) button.onclick = () => open(false, true);
  document.querySelector('.search').onclick = () => open(false);
  for (const button of document.querySelectorAll('[data-choose-client]')) button.onclick = () => open(true);
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      open(false);
    }
  });
  return data => {
    records = data;
    if (dialog.open) render();
  };
}

// Tab preferences never enter the workspace or its backups.
function setupPreferences(settings) {
  const input = settings.querySelector('input');
  const theme = document.querySelector('.theme');
  let name = '';
  let light = false;
  function display() {
    document.documentElement.classList.toggle('light', light);
    theme.setAttribute('aria-pressed', String(light));
    document.querySelector('[data-profile]').textContent = name || 'Workspace';
    for (const avatar of document.querySelectorAll('.avatar')) {
      avatar.textContent = Array.from(name)[0]?.toUpperCase() || 'E';
    }
    const greeting = document.querySelector('#welcome-title');
    if (greeting) greeting.textContent = name ? 'Welcome back, ' + name + '!' : 'Welcome back!';
  }
  function read() {
    try {
      name = sessionStorage.getItem('editlow:name') || '';
      light = sessionStorage.getItem('editlow:theme') === 'light';
    } catch { /* Use defaults. */ }
    display();
  }
  function save() {
    display();
    try {
      sessionStorage.setItem('editlow:name', name);
      sessionStorage.setItem('editlow:theme', light ? 'light' : 'dark');
    } catch { /* Keep preferences in memory on this page. */ }
  }
  theme.onclick = () => {
    light = !light;
    save();
  };
  for (const button of document.querySelectorAll('[data-settings]')) {
    button.onclick = () => {
      input.value = name;
      settings.showModal();
      input.focus();
    };
  }
  settings.querySelector('#save-profile').onclick = () => {
    name = input.value.trim();
    save();
    settings.close();
  };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) settings.querySelector('#save-profile').click();
  };
  window.addEventListener('storage', event => {
    if (event.key === 'editlow:name' || event.key === 'editlow:theme') read();
  });
  read();
}
