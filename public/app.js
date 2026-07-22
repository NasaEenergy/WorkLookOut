const stackEl = document.getElementById('card-stack');
const emptyEl = document.getElementById('empty-state');
const statusEl = document.getElementById('status-line');
const countryEl = document.getElementById('country');
const searchEl = document.getElementById('search');
const remoteOnlyEl = document.getElementById('remote-only');
const locationEl = document.getElementById('location-filter');
const jobTypeEl = document.getElementById('job-type-filter');
const clearFiltersEl = document.getElementById('clear-filters');
const themeToggleEl = document.getElementById('theme-toggle');
const cvFileEl = document.getElementById('cv-file');
const cvUploadBtnEl = document.getElementById('cv-upload-btn');
const cvStatusEl = document.getElementById('cv-status');
const applyMessageEl = document.getElementById('apply-message');
const btnReject = document.getElementById('btn-reject');
const btnApply = document.getElementById('btn-apply');
const likedListEl = document.getElementById('liked-list');

const LIKED_KEY = 'worklookout:liked';
const SEEN_KEY = 'worklookout:seen';
const THEME_KEY = 'worklookout:theme';
const MESSAGE_KEY = 'worklookout:message';

let jobs = [];
let liked = JSON.parse(localStorage.getItem(LIKED_KEY) || '[]');
let seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));
let page = 1;
let currentSearch = '';
let filterTimer = null;

let loadToken = 0;

async function loadJobs(reset) {
  if (reset) {
    page = 1;
    jobs = [];
  }
  const token = ++loadToken;
  statusEl.textContent = 'Loading jobs...';
  const params = new URLSearchParams({
    page,
    search: currentSearch,
    remote: remoteOnlyEl.checked,
    location: locationEl.value,
    jobType: jobTypeEl.value,
    country: countryEl.value,
  });

  let res;
  let data;
  try {
    res = await fetch(`/api/jobs?${params}`);
    data = await res.json();
  } catch (err) {
    if (token === loadToken) statusEl.textContent = 'Could not reach the server.';
    return;
  }

  // A newer filter/search change fired its own request while this one was
  // in flight - drop this response so it can't clobber the newer results.
  if (token !== loadToken) return;

  if (!res.ok) {
    statusEl.textContent = data.error || 'Could not load jobs.';
    return;
  }

  const fresh = (data.jobs || []).filter((job) => !seen.has(job.id));
  jobs = jobs.concat(fresh);
  statusEl.textContent = '';
  render();
}

function render() {
  stackEl.innerHTML = '';
  if (jobs.length === 0) {
    const filtered = currentSearch || remoteOnlyEl.checked || locationEl.value || jobTypeEl.value || countryEl.value;
    emptyEl.textContent = filtered
      ? 'No jobs match your filters. Try loosening them.'
      : 'No more jobs right now. Check back later.';
    emptyEl.classList.remove('hidden');
    return;
  }
  emptyEl.classList.add('hidden');

  // Render up to 3 stacked cards, topmost last child so it's on top visually
  // but we want the FIRST job to be the interactive top card.
  const visible = jobs.slice(0, 3).reverse();
  visible.forEach((job, i) => {
    const isTop = i === visible.length - 1;
    const card = buildCard(job, isTop);
    stackEl.appendChild(card);
  });
}

function buildCard(job, interactive) {
  const card = document.createElement('div');
  card.className = 'job-card';

  const tags = (job.tags || []).slice(0, 4)
    .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
    .join('');

  // just the first couple - Arbeitnow's job_types data is messy free text
  // (see README), showing all of them can get pretty long on some listings
  const jobTypes = (job.jobTypes || []).slice(0, 2)
    .map((t) => `<span class="tag job-type">${escapeHtml(t)}</span>`)
    .join('');

  card.innerHTML = `
    <div class="stamp good">Apply</div>
    <div class="stamp bad">Skip</div>
    <h2>${escapeHtml(job.title)}</h2>
    <div class="company">${escapeHtml(job.company)} — ${escapeHtml(job.location)}${job.remote ? ' · Remote' : ''}</div>
    <div class="meta">${jobTypes}${tags}</div>
    <div class="description">${job.description ? stripHtml(job.description) : 'No description provided.'}</div>
  `;

  if (interactive) {
    enableDrag(card, job);
  }

  return card;
}

function stripHtml(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  const text = div.textContent || div.innerText || '';
  const truncated = text.length > 600;
  return escapeHtml(text.slice(0, 600)) + (truncated ? '…' : '');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function enableDrag(card, job) {
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let dragging = false;

  const goodStamp = card.querySelector('.stamp.good');
  const badStamp = card.querySelector('.stamp.bad');

  card.addEventListener('pointerdown', (e) => {
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    card.setPointerCapture(e.pointerId);
  });

  card.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dx = e.clientX - startX;
    const dy = e.clientY - startY;
    // /12 for rotation and /100 for stamp fade are just numbers that felt
    // right when dragging a card around, not calculated from anything
    const rotate = dx / 12;
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${rotate}deg)`;

    const strength = Math.min(Math.abs(dx) / 100, 1);
    if (dx > 0) {
      goodStamp.style.opacity = strength;
      badStamp.style.opacity = 0;
    } else {
      badStamp.style.opacity = strength;
      goodStamp.style.opacity = 0;
    }
  });

  const finishDrag = () => {
    if (!dragging) return;
    dragging = false;

    if (dx > 120) {
      resolveSwipe(card, job, 'right');
    } else if (dx < -120) {
      resolveSwipe(card, job, 'left');
    } else {
      card.style.transform = '';
      goodStamp.style.opacity = 0;
      badStamp.style.opacity = 0;
    }
    dx = 0;
  };

  card.addEventListener('pointerup', finishDrag);
  card.addEventListener('pointercancel', finishDrag);
}

let swiping = false;

function resolveSwipe(card, job, direction) {
  if (swiping) return;
  swiping = true;
  btnReject.disabled = true;
  btnApply.disabled = true;

  const flyX = direction === 'right' ? 600 : -600;
  card.style.transform = `translate(${flyX}px, -40px) rotate(${direction === 'right' ? 30 : -30}deg)`;
  card.style.opacity = '0';

  // 200ms has to match the transition time on .job-card in style.css,
  // otherwise the card gets ripped out of the DOM mid-animation
  setTimeout(() => {
    jobs = jobs.filter((j) => j.id !== job.id);
    render();
    if (jobs.length < 3) {
      page += 1;
      loadJobs(false);
    }
    swiping = false;
    btnReject.disabled = false;
    btnApply.disabled = false;
  }, 200);

  seen.add(job.id);
  localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));

  if (direction === 'right') {
    apply(job);
  }
}

async function apply(job) {
  // Only storing the fields the liked list actually renders - the full job
  // object also carries the whole description text, which adds up fast in
  // localStorage over a long swiping session. Tracked regardless of whether
  // the email below actually goes out, so this stays a record of what you
  // swiped right on, not just what got sent.
  liked.push({ id: job.id, title: job.title, company: job.company, url: job.url });
  localStorage.setItem(LIKED_KEY, JSON.stringify(liked));
  renderLiked();

  statusEl.textContent = `Applying to ${job.title} at ${job.company}...`;
  try {
    const res = await fetch('/api/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: job.title,
        company: job.company,
        message: applyMessageEl.value,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      statusEl.textContent = data.error || 'Could not apply.';
      return;
    }
    statusEl.textContent = data.emailSent
      ? `Sent application to ${job.company}.`
      : `Marked "${job.title}" as applied (${data.reason || 'not sent'}).`;
  } catch (err) {
    statusEl.textContent = 'Could not reach the server to apply.';
  }
}

function renderLiked() {
  likedListEl.innerHTML = liked
    .slice()
    .reverse()
    .map((job) => `<li>${escapeHtml(job.title)} — ${escapeHtml(job.company)}</li>`)
    .join('');
}

btnReject.addEventListener('click', () => {
  if (jobs[0]) {
    const card = stackEl.querySelector('.job-card:last-child');
    if (card) resolveSwipe(card, jobs[0], 'left');
  }
});

btnApply.addEventListener('click', () => {
  if (jobs[0]) {
    const card = stackEl.querySelector('.job-card:last-child');
    if (card) resolveSwipe(card, jobs[0], 'right');
  }
});

const textFilterEls = [searchEl, locationEl, jobTypeEl];

document.addEventListener('keydown', (e) => {
  if (textFilterEls.includes(document.activeElement)) return;
  if (e.key === 'ArrowLeft') {
    btnReject.click();
  } else if (e.key === 'ArrowRight') {
    btnApply.click();
  }
});

// search/location/job type share one timer on purpose - typing in one
// cancels any pending fetch from another so we don't fire a request per field
searchEl.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    currentSearch = searchEl.value;
    loadJobs(true);
  }, 400);
});

locationEl.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => loadJobs(true), 400);
});

jobTypeEl.addEventListener('input', () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => loadJobs(true), 400);
});

remoteOnlyEl.addEventListener('change', () => {
  loadJobs(true);
});

countryEl.addEventListener('change', () => {
  loadJobs(true);
});

clearFiltersEl.addEventListener('click', () => {
  // otherwise a debounced fetch from whatever you were just typing can still
  // fire right after this and re-run with the (now cleared) field values
  clearTimeout(filterTimer);
  searchEl.value = '';
  locationEl.value = '';
  jobTypeEl.value = '';
  remoteOnlyEl.checked = false;
  countryEl.value = '';
  currentSearch = '';
  loadJobs(true);
});

let theme = localStorage.getItem(THEME_KEY) || 'light';

function applyTheme() {
  document.documentElement.setAttribute('data-theme', theme);
  themeToggleEl.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
}

themeToggleEl.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, theme);
  applyTheme();
});

applyMessageEl.value = localStorage.getItem(MESSAGE_KEY) || '';
applyMessageEl.addEventListener('input', () => {
  localStorage.setItem(MESSAGE_KEY, applyMessageEl.value);
});

async function loadCvStatus() {
  try {
    const res = await fetch('/api/cv');
    const data = await res.json();
    cvStatusEl.textContent = data.filename ? `CV on file: ${data.filename}` : 'No CV uploaded yet.';
  } catch (err) {
    cvStatusEl.textContent = '';
  }
}

cvUploadBtnEl.addEventListener('click', async () => {
  const file = cvFileEl.files[0];
  if (!file) {
    cvStatusEl.textContent = 'Choose a file first.';
    return;
  }

  const formData = new FormData();
  formData.append('cv', file);
  cvStatusEl.textContent = 'Uploading...';

  try {
    const res = await fetch('/api/cv', { method: 'POST', body: formData });
    const data = await res.json();
    cvStatusEl.textContent = res.ok
      ? `CV on file: ${data.filename}`
      : data.error || 'Upload failed.';
  } catch (err) {
    cvStatusEl.textContent = 'Could not reach the server.';
  }
});

applyTheme();
loadJobs(true);
renderLiked();
loadCvStatus();
