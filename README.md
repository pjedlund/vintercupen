# Vintercupen

Results and statistics for Vintercupen, the winter orienteering series run by Sydvästra kretsen in Skåne: eight Sundays in January and February, each at a different club's home area.

The site shows the series standings per class, each stage's results with points per loop, a page per runner, and statistics on turnout across stages and years. It replaces the old page at vintercupen.gnol.se.

## Status

Planning and setup, December 2026. The aim is a first version live for stage 1 of the 2027 season, Sunday 3 January 2027.

## How it works

- Each stage's results, including the points worked out by [vintercupen-resultlist-transformer](https://github.com/qtoden/vintercupen-resultlist-transformer), are published in [Eventor](https://eventor.orientering.se/).
- A fetch script saves the Eventor results as files in `resources/eventor/`. A finished stage is never fetched again.
- [Eleventy](https://www.11ty.dev/), built on the Eleventy Excellent starter, makes the pages from those files.
- The site is hosted on Cloudflare Pages. A scheduled GitHub job runs the fetch script, and Cloudflare rebuilds when the data changes.

## Running it

The Eventor API key goes in `.env` as `EVENTOR_API_KEY` and must never reach the browser or the repository.

Fetch the stages listed in `resources/seasons.json` (Node 24):

```bash
node resources/fetch-eventor.mjs
```

Options: `--season 2027` for one season, `--event 61526` for one stage, `--force` to refetch stages already marked finished. Saved results leave out birth dates, SI card numbers and the events' contact phone numbers and emails.

Build and preview the site (after `npm ci`):

```bash
npm start
```

```bash
npm run build
```

```bash
npm run test:unit
```

The pages are made from the saved files by `src/_data/results.js`: a season page per year (`/2026/`) with the standings per class, and a page per stage (`/2026/e1/`) with points per loop. How the series total is counted (all stages or the best few) is set in `src/_data/series.js`.

The site's code is a copy of the code behind johanedlund.se (JEDEE), trimmed to what this site needs, with its look in `src/_includes/themes/vintercupen/`. JEDEE is built on Eleventy Excellent by Lene Saile; the notices are in `credits.txt`. On Cloudflare Pages the build command is `npm run build` and the output folder is `dist`; the headers come from `src/common/_headers.njk`.
