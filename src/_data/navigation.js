import fs from 'node:fs';

// One link per season in resources/seasons.json, newest first; the header shows them instead of JEDEE's post-type menu.
const seasons = Object.keys(JSON.parse(fs.readFileSync(new URL('../../resources/seasons.json', import.meta.url), 'utf8'))).sort((a, b) => b.localeCompare(a));

export default {
  postTypes: [], // ⚠ kept empty: header.njk, search.njk and feedList.js still loop over it
  seasons: seasons.map(year => ({text: year, url: `/${year}/`})),
  bottom: []
};
