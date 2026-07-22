# WorkLookOut

Swipe through job listings. Default feed is
[Arbeitnow](https://www.arbeitnow.com/api/job-board-api) (free, no API key,
mostly German/DACH-region jobs, no country filter). Picking a country from
the dropdown switches that request to [Adzuna](https://developer.adzuna.com/)
instead, which has real per-country data but only for 10 countries and needs
a free API key - see [Country search](#country-search) below.

## Status

Job feed + swiping work. Swiping right now actually emails your CV via SMTP,
with an optional cover note, using whatever CV you've uploaded through the
"Applying" section. See the [Applying](#applying) section below for the
important catch on where that email actually goes.

No accounts, no database - liked jobs and swipe history are just kept in
`localStorage`, so they stick around on the same browser/device but nowhere
else. The CV itself lives on the server in `uploads/` (gitignored), since
it's a real file, not something that belongs in `localStorage`.

## Setup

```
npm install
cp .env.example .env   # fill in SMTP/Adzuna creds, or leave blank
npm start
```

Then open http://localhost:3000

## Country search

"All countries" (the default) is the Arbeitnow feed, no key needed, works
out of the box. Picking one of the other 10 countries in the dropdown (UK,
Germany, France, Netherlands, Poland, Switzerland, Belgium, Spain, Austria,
Italy) switches to Adzuna for real per-country results - but that needs
`ADZUNA_APP_ID` and `ADZUNA_APP_KEY` in `.env` (free instant signup at
developer.adzuna.com), otherwise picking a country just shows an error
telling you that.

Those 10 are genuinely it - checked, no free/instant-signup API covers all
of Europe. Careerjet has a couple more countries (e.g. Hungary) but needs a
manual partner-account approval instead of an instant key, so it's not
wired up here.

Free tier is 1,000 Adzuna calls/month, which is not a lot - each page of
swiping is one call, so a single heavy testing session can eat into that
noticeably. There's server-side caching per (country, page, filters) for
5 min to take some of the edge off, same idea as the Arbeitnow cache.

Also worth knowing: Adzuna doesn't have a structured "remote" flag or
free-text job types the way Arbeitnow does, so when a country is selected,
the "Remote only" checkbox and the "Job type" filter just get folded into
the keyword search instead of being real structured filters - best-effort,
not exact.

## Applying

Upload a CV (pdf/doc/docx, 5MB max) and optionally write a cover note in the
"Applying" section - both get used for every job you swipe right on.

**Important:** none of these free job listings give a real recruiter email,
only a public apply URL. So instead of guessing at an address, applying
always sends to `TEST_TO_EMAIL` from `.env` (defaults to your own `SMTP_USER`)
- treat it as a dry run against your own inbox, not real outreach. If `.env`
isn't filled in at all, applying still "works" in the sense that it tracks
the swipe and doesn't error, it just skips sending and tells you why.

## Notes

- Search box filters by title/company/tags, client requests `/api/jobs?search=`.
- "Remote only" checkbox adds `&remote=true` to that same request.
- The row below the header (location + job type) adds `&location=` and
  `&jobType=` - both substring matches, same as search. Job type matches
  against Arbeitnow's `job_types` field, which is a bit messy/inconsistent
  in their data (mixed English/German, free text), so don't expect a clean
  dropdown of options here - it's just a text filter.
- Job feed is cached server-side for 5 min per page so swiping fast doesn't
  hammer Arbeitnow's API.
- Arrow keys work as shortcuts: left to skip, right to apply.
- "Dark mode" button toggles theme and remembers your choice in `localStorage`.
