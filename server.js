const path = require('path');
const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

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

app.get('/api/jobs', async (req, res) => {
  // `|| 1` alone only catches 0/NaN, a negative number sails right through
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const search = (req.query.search || '').toLowerCase().trim();
  const remoteOnly = req.query.remote === 'true';
  const location = (req.query.location || '').toLowerCase().trim();
  const jobType = (req.query.jobType || '').toLowerCase().trim();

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
