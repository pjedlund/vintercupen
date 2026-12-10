# Vintercupen

Results and statistics for Vintercupen, the winter orienteering series run by Sydvästra kretsen in Skåne. It replaces the old page at vintercupen.gnol.se and lives at vintercupen.mok.nu.

The results, with the points from [vintercupen-resultlist-transformer](https://github.com/qtoden/vintercupen-resultlist-transformer), come from [Eventor](https://eventor.orientering.se/). A fetch script saves them in `resources/`, [Eleventy](https://www.11ty.dev/) makes the pages from those files, and Cloudflare Pages hosts the site.

## Running it

Put the Eventor API key in `.env` as `EVENTOR_API_KEY`, then (Node 24, after `npm ci`):

```bash
node resources/fetch-eventor.mjs
```

Stages that haven't been run yet are skipped unless you add `--upcoming`, and finished stages unless you add `--force`. For each stage it saves the event, the results, the list of documents and, when the organiser has uploaded one, the summary text file with the weather and loop statistics.

```bash
npm start
```

```bash
npm run test:unit
```

## Licence

Soli Deo Gloria: Johan Edlund's work here is dedicated to the public domain under CC0 1.0. See [LICENSE](LICENSE), which also holds the notices for Eleventy Excellent and Cube Boilerplate.
