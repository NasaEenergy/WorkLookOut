require('dotenv').config();

const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR);
}

// single-user app, so there's only ever one CV on disk - a fresh upload
// always overwrites whatever was there before instead of piling up
function currentCvFile() {
  return fs.readdirSync(UPLOADS_DIR).find((f) => f.startsWith('cv.')) || null;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => {
      const existing = currentCvFile();
      if (existing) fs.unlinkSync(path.join(UPLOADS_DIR, existing));
      cb(null, 'cv' + path.extname(file.originalname).toLowerCase());
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.pdf', '.doc', '.docx'].includes(path.extname(file.originalname).toLowerCase());
    // cb's 2nd arg is what actually accepts the file - cb(null) alone leaves
    // it undefined (falsy), which silently drops the upload with no error
    if (!ok) return cb(new Error('CV needs to be a .pdf, .doc, or .docx file'));
    cb(null, true);
  },
});

app.get('/api/cv', (req, res) => {
  res.json({ filename: currentCvFile() });
});

app.post('/api/cv', (req, res) => {
  upload.single('cv')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No file received.' });
    }
    res.json({ filename: currentCvFile() });
  });
});

// SMTP creds come from .env (see .env.example) - if they're not set, applying
// still "works" but just queues instead of actually sending anything, so the
// rest of the app is usable without needing real credentials configured
function buildTransport() {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    return null;
  }
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
}

app.post('/api/apply', async (req, res) => {
  const { title, company, message } = req.body || {};
  if (!title || !company) {
    return res.status(400).json({ error: 'Missing job title/company.' });
  }

  const cvFile = currentCvFile();
  if (!cvFile) {
    return res.status(400).json({ error: 'Upload a CV first.' });
  }

  const transport = buildTransport();
  if (!transport) {
    return res.json({ ok: true, emailSent: false, reason: 'SMTP not configured in .env - queued only.' });
  }

  // Sending to a fixed test inbox rather than a real recruiter address on
  // purpose - these free job listings only ever give a public apply URL, not
  // a real contact email, so there's nowhere legitimate to actually send this
  const to = process.env.TEST_TO_EMAIL || process.env.SMTP_USER;

  try {
    await transport.sendMail({
      from: process.env.FROM_EMAIL || process.env.SMTP_USER,
      to,
      subject: `Application for ${title} at ${company}`,
      text: message || `I'd like to apply for the ${title} position at ${company}. My CV is attached.`,
      attachments: [{ filename: cvFile, path: path.join(UPLOADS_DIR, cvFile) }],
    });
    res.json({ ok: true, emailSent: true, sentTo: to });
  } catch (err) {
    console.error('POST /api/apply failed to send:', err.message);
    res.status(502).json({ error: 'Could not send the email.' });
  }
});

// Arbeitnow's job board is free and doesn't require a key:
// https://www.arbeitnow.com/api/job-board-api
// Caching each page for a few minutes so swiping fast doesn't spam them.
const jobCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

async function fetchJobs(page) {
  const cached = jobCache.get(page);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.jobs;
  }

  const res = await fetch(`https://www.arbeitnow.com/api/job-board-api?page=${page}`);
  if (!res.ok) {
    throw new Error(`Arbeitnow API responded with ${res.status}`);
  }
  const body = await res.json();
  const jobs = body.data.map((job) => ({
    id: job.slug,
    title: job.title,
    company: job.company_name,
    location: job.location || 'Not specified',
    remote: job.remote,
    tags: job.tags || [],
    jobTypes: job.job_types || [],
    description: job.description,
    url: job.url,
  }));

  // pages never got removed from the cache once added, so a long session
  // that keeps paging forward would just keep growing this map forever -
  // sweep out anything past its TTL whenever we're about to add to it
  for (const [cachedPage, entry] of jobCache) {
    if (Date.now() - entry.fetchedAt >= CACHE_TTL_MS) {
      jobCache.delete(cachedPage);
    }
  }

  jobCache.set(page, { jobs, fetchedAt: Date.now() });
  return jobs;
}

// Arbeitnow has no country field at all, so real per-country search needs a
// different API. Adzuna has real per-country endpoints but only for these -
// no free/instant-signup API covers all of Europe (checked Careerjet and
// Jooble too - Careerjet needs a manual partner-account approval, and
// neither of them cleanly covers every country either). This list has to
// stay in sync with the <select id="country"> options in index.html.
const ADZUNA_COUNTRIES = new Set(['gb', 'de', 'fr', 'nl', 'pl', 'ch', 'be', 'es', 'at', 'it']);
const adzunaCache = new Map();

function humanize(s) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchAdzunaJobs(country, page, { what, where, remote, jobType }) {
  const { ADZUNA_APP_ID, ADZUNA_APP_KEY } = process.env;
  if (!ADZUNA_APP_ID || !ADZUNA_APP_KEY) {
    throw new Error('ADZUNA_NOT_CONFIGURED');
  }

  // Adzuna doesn't have a structured "remote" flag or free-text job types
  // like Arbeitnow does, so those just get folded into the keyword search
  // instead - a best-effort keyword match, not a real structured filter
  const keywords = [what, remote ? 'remote' : '', jobType].filter(Boolean).join(' ');
  const cacheKey = JSON.stringify({ country, page, keywords, where });
  const cached = adzunaCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.jobs;
  }

  const params = new URLSearchParams({
    app_id: ADZUNA_APP_ID,
    app_key: ADZUNA_APP_KEY,
    results_per_page: '20',
    'content-type': 'application/json',
  });
  if (keywords) params.set('what', keywords);
  if (where) params.set('where', where);

  const res = await fetch(`https://api.adzuna.com/v1/api/jobs/${country}/search/${page}?${params}`);
  if (!res.ok) {
    throw new Error(`Adzuna API responded with ${res.status}`);
  }
  const body = await res.json();
  const jobs = (body.results || []).map((job) => ({
    id: String(job.id),
    title: job.title,
    company: job.company?.display_name || 'Unknown',
    location: job.location?.display_name || 'Not specified',
    remote: /remote/i.test(`${job.title} ${job.location?.display_name || ''}`),
    tags: job.category?.label ? [job.category.label] : [],
    jobTypes: [job.contract_time, job.contract_type].filter(Boolean).map(humanize),
    description: job.description || '',
    url: job.redirect_url,
  }));

  for (const [key, entry] of adzunaCache) {
    if (Date.now() - entry.fetchedAt >= CACHE_TTL_MS) adzunaCache.delete(key);
  }
  adzunaCache.set(cacheKey, { jobs, fetchedAt: Date.now() });
  return jobs;
}

app.get('/api/jobs', async (req, res) => {
  // `|| 1` alone only catches 0/NaN, a negative number sails right through
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const search = (req.query.search || '').toLowerCase().trim();
  const remoteOnly = req.query.remote === 'true';
  const location = (req.query.location || '').toLowerCase().trim();
  const jobType = (req.query.jobType || '').toLowerCase().trim();
  const country = (req.query.country || '').toLowerCase().trim();

  if (country) {
    if (!ADZUNA_COUNTRIES.has(country)) {
      return res.status(400).json({ error: `Unsupported country "${country}".` });
    }
    try {
      const jobs = await fetchAdzunaJobs(country, page, { what: search, where: location, remote: remoteOnly, jobType });
      return res.json({ jobs, page });
    } catch (err) {
      if (err.message === 'ADZUNA_NOT_CONFIGURED') {
        return res.status(400).json({ error: 'Country search needs an Adzuna API key - add ADZUNA_APP_ID/ADZUNA_APP_KEY to .env.' });
      }
      console.error(`GET /api/jobs (country=${country}) failed:`, err.message);
      return res.status(502).json({ error: 'Could not reach Adzuna right now.' });
    }
  }

  try {
    // filters only narrow down the jobs already on this page, they don't
    // search across pages - so a narrow filter can come back with very few
    // (or zero) results even if matching jobs exist a few pages further in
    let jobs = await fetchJobs(page);

    if (search) {
      jobs = jobs.filter((job) => {
        const haystack = [job.title, job.company, ...job.tags].join(' ').toLowerCase();
        return haystack.includes(search);
      });
    }

    if (remoteOnly) {
      jobs = jobs.filter((job) => job.remote);
    }

    if (location) {
      jobs = jobs.filter((job) => job.location.toLowerCase().includes(location));
    }

    if (jobType) {
      jobs = jobs.filter((job) =>
        job.jobTypes.some((t) => t.toLowerCase().includes(jobType))
      );
    }

    res.json({ jobs, page });
  } catch (err) {
    console.error('GET /api/jobs failed:', err.message);
    res.status(502).json({ error: 'Could not reach the job board right now.' });
  }
});

app.listen(PORT, () => {
  console.log(`WorkLookOut running on http://localhost:${PORT}`);
});
