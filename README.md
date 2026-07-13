# WorkLookOut

Swipe through job listings. Pulls live listings from
[Arbeitnow](https://www.arbeitnow.com/api/job-board-api) (free, no API key).

## Status

Early WIP. Job feed + swiping work. "Apply" doesn't actually send anything
anywhere yet - it just marks the job as done for the current session (see the
TODO in `public/app.js`). Haven't figured out yet how applying would even
work, since most listings only give a public apply URL, not a contact email.

No accounts, no database - liked jobs and swipe history are just kept in
`localStorage`, so they stick around on the same browser/device but nowhere
else.

## Setup

```
npm install
npm start
```

Then open http://localhost:3000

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
