// Fetches each stage listed in resources/seasons.json from Eventor and saves the answers in resources/eventor/<season>/<eventId>/: event.xml, results.xml, documents.xml, and the organiser's Sammandrag.txt as summary.txt.
// Usage: node resources/fetch-eventor.mjs [--season 2027] [--event 61526] [--upcoming] [--force]
// Stages known to lie ahead are skipped unless --upcoming (the weekly run) or --force is given; a stage with no saved date is always fetched.
// ⚠ resources/eventor/state.json must only change when Eventor's data changes: a timestamp per run would commit and rebuild the site every time.

import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const seasonsFile = path.join(import.meta.dirname, 'seasons.json');
const eventorDir = path.join(import.meta.dirname, 'eventor');
const stateFile = path.join(eventorDir, 'state.json');

const baseUrl = process.env.EVENTOR_BASE_URL || 'https://eventor.orientering.se/api';
const mainClasses = ['D16', 'D17', 'D45', 'H16', 'H17', 'H45'];
const settleDays = 14; // A stage counts as finished once its points have been unchanged this long.
const pauseMs = 1000; // Pause between requests, to go easy on Eventor.
const summaryPattern = /^sammandrag.*\.txt$/i; // The organiser's weather and loop statistics, uploaded as a document on the stage.
const summaryMaxChars = 100_000;

const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
};
const onlySeason = argValue('--season');
const onlyEvent = argValue('--event') ? Number(argValue('--event')) : null;
const force = args.includes('--force');
const upcoming = args.includes('--upcoming') || force;

if (!process.env.EVENTOR_API_KEY && existsSync(path.join(root, '.env'))) {
  process.loadEnvFile(path.join(root, '.env'));
}
const apiKey = process.env.EVENTOR_API_KEY;
if (!apiKey) {
  console.error('EVENTOR_API_KEY is not set (in .env locally, in the secret settings on GitHub).');
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86_400_000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function writeIfChanged(file, content) {
  const old = existsSync(file) ? await readFile(file, 'utf8') : null;
  if (old === content) return false;
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, file);
  return true;
}

// ⚠ The club key gets birth dates and SI card numbers that Eventor's public pages don't show, and each event carries its contact's phone and email: strip them so they never reach the repository.
const removePrivate = (xml) => xml.replace(/<BirthDate>.*?<\/BirthDate>/gs, '').replace(/<CCardId>[^<]*<\/CCardId>/g, '').replace(/<ContactData>.*?<\/ContactData>/gs, '');

// Returns the XML text, or throws with a short reason. Never returns an error page or an empty answer.
async function getXml(apiPath, mustContain) {
  const response = await fetch(`${baseUrl}${apiPath}`, {
    headers: { ApiKey: apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (response.status === 401 || response.status === 403) {
    console.error(`Eventor refused the API key (HTTP ${response.status}). Check EVENTOR_API_KEY.`);
    process.exit(1);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!text.startsWith('<?xml')) throw new Error('answer is not XML');
  if (!new RegExp(`<${mustContain}[\\s>]`).test(text)) throw new Error(`no <${mustContain}> in the answer`);
  return removePrivate(text);
}

function readEvent(xml) {
  return {
    date: xml.match(/<StartDate><Date>([^<]+)/)?.[1] ?? null,
    organiser: xml.match(/<Organiser>.*?<Name>([^<]+)/s)?.[1] ?? null,
    official: /<Key>officialResult_\d+<\/Key>/.test(xml),
  };
}

// The newest ModifyDate on the stage and its results: Eventor's own record of when this stage last changed.
// ⚠ Clubs carry their own ModifyDate too, and an edit to a club's record must not count as a change to the stage.
function readLastModified(...xmls) {
  const modifyDate = /<ModifyDate><Date>([^<]+)<\/Date><Clock>[^<]*<\/Clock><\/ModifyDate>(?!<\/Organisation>)/g;
  const dates = xmls.flatMap((xml) => [...xml.matchAll(modifyDate)].map((m) => m[1]));
  return dates.sort().at(-1) ?? null;
}

const decodeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const attr = (element, name) => {
  const value = element.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return value === undefined ? null : decodeXml(value);
};

// One stage's documents from Eventor's answer for several stages, as a file of their own.
function stageDocuments(xml, eventId) {
  const elements = [...xml.matchAll(/<Document\b[^>]*?(?:\/>|>.*?<\/Document>)/gs)].map((m) => m[0]).filter((element) => attr(element, 'referenceId') === String(eventId));
  return `<?xml version="1.0" encoding="utf-8"?>\n<DocumentList>\n${elements.map((element) => `${element}\n`).join('')}</DocumentList>\n`;
}

function readDocuments(xml) {
  return [...xml.matchAll(/<Document\b[^>]*?(?:\/>|>.*?<\/Document>)/gs)].map(([element]) => {
    const url = attr(element, 'url') ?? '';
    let fileName = url.split('/').at(-1) ?? '';
    try {
      fileName = decodeURIComponent(fileName);
    } catch {}
    return { name: attr(element, 'name'), url, fileName, modifyDate: attr(element, 'modifyDate') };
  });
}

// ⚠ Downloads only from Eventor's hosts (or the API's own host, for a stand-in Eventor) and never sends the API key, since the address comes from an organiser's upload.
function isEventorAddress(url) {
  try {
    const { protocol, host, hostname } = new URL(url);
    return (protocol === 'https:' && (hostname === 'orientering.se' || hostname.endsWith('.orientering.se'))) || host === new URL(baseUrl).host;
  } catch {
    return false;
  }
}

async function getSummary(url) {
  if (!isEventorAddress(url)) throw new Error(`not an Eventor address: ${url}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = (await response.text()).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (text.length > summaryMaxChars) throw new Error(`longer than ${summaryMaxChars} characters`);
  if (text.includes('\0') || /<html[\s>]/i.test(text)) throw new Error('not a plain text file');
  return text.endsWith('\n') ? text : `${text}\n`;
}

// True when every main class with a finished runner has points.
function readHasPoints(xml) {
  const classes = xml.split('<ClassResult').slice(1);
  const main = classes.filter((c) => mainClasses.includes(c.match(/<ClassShortName>([^<]+)/)?.[1]));
  const withRunners = main.filter((c) => c.includes('<CompetitorStatus value="OK"'));
  return withRunners.length > 0 && withRunners.every((c) => c.includes('<Point value='));
}

const seasons = await readJson(seasonsFile, null);
if (!seasons) {
  console.error(`Missing ${path.relative(root, seasonsFile)}.`);
  process.exit(1);
}
const state = await readJson(stateFile, {});

let fetched = 0;
let failed = 0;

const toFetch = [];
for (const [season, stages] of Object.entries(seasons)) {
  if (onlySeason && season !== onlySeason) continue;
  for (const { stage, eventId } of stages) {
    if (onlyEvent && eventId !== onlyEvent) continue;
    const label = `${season} ${stage} (${eventId})`;
    const known = state[eventId] ?? { season, stage };

    if (known.finished && !force) {
      console.log(`${label}: finished, not fetched`);
      continue;
    }
    if (known.date && known.date > today && !upcoming) {
      console.log(`${label}: not run yet (${known.date}), fetched with --upcoming`);
      continue;
    }
    toFetch.push({ season, stage, eventId, label, known });
  }
}

// One call for the documents of every stage fetched in this run; null when Eventor didn't answer.
let documentsXml = null;
if (toFetch.length) {
  try {
    documentsXml = await getXml(`/events/documents?eventIds=${toFetch.map(({ eventId }) => eventId).join(',')}`, 'DocumentList');
    await sleep(pauseMs);
  } catch (error) {
    console.warn(`Documents: Eventor did not answer properly (${error.message}); keeping the saved files`);
  }
}

for (const { season, stage, eventId, label, known } of toFetch) {
  const dir = path.join(eventorDir, season, String(eventId));
  try {
    const eventXml = await getXml(`/event/${eventId}`, 'EventId').catch((error) => {
      if (error.message.startsWith('no <EventId>')) {
        console.error(`${label}: Eventor has no event ${eventId}. Check resources/seasons.json.`);
        process.exit(1);
      }
      throw error;
    });
    await sleep(pauseMs);
    const event = readEvent(eventXml);
    const eventChanged = await writeIfChanged(path.join(dir, 'event.xml'), eventXml);

    let resultsXml = '';
    let resultsChanged = false;
    let hasPoints = false;
    if (event.date && event.date <= today) {
      resultsXml = await getXml(`/results/event?eventId=${eventId}`, 'ResultList');
      await sleep(pauseMs);
      resultsChanged = await writeIfChanged(path.join(dir, 'results.xml'), resultsXml);
      hasPoints = readHasPoints(resultsXml);
    }
    fetched++;

    const documentsFile = path.join(dir, 'documents.xml');
    const summaryFile = path.join(dir, 'summary.txt');
    let documentsChanged = false;
    let summary = known.summary ?? null;
    let summaryNote = null;
    if (documentsXml !== null) {
      const ownXml = stageDocuments(documentsXml, eventId);
      documentsChanged = await writeIfChanged(documentsFile, ownXml);
      const summaryDoc = readDocuments(ownXml)
        .filter((doc) => summaryPattern.test(doc.fileName))
        .sort((a, b) => (a.modifyDate ?? '').localeCompare(b.modifyDate ?? ''))
        .at(-1);
      if (!summaryDoc) {
        if (existsSync(summaryFile)) {
          await rm(summaryFile);
          summaryNote = 'summary removed';
        }
        summary = null;
      } else if (summaryDoc.modifyDate !== known.summary || !existsSync(summaryFile) || force) {
        try {
          const text = await getSummary(summaryDoc.url);
          await sleep(pauseMs);
          if (await writeIfChanged(summaryFile, text)) summaryNote = 'summary saved';
          summary = summaryDoc.modifyDate;
        } catch (error) {
          summaryNote = `summary not fetched (${error.message})`;
        }
      }
    }

    const savedDocumentsXml = existsSync(documentsFile) ? await readFile(documentsFile, 'utf8') : '';
    const documentDates = readDocuments(savedDocumentsXml).map((doc) => doc.modifyDate?.slice(0, 10)).filter(Boolean);
    const lastChanged = [readLastModified(eventXml, resultsXml), ...documentDates].filter(Boolean).sort().at(-1) ?? today;
    const finished =
      event.official &&
      hasPoints &&
      daysBetween(event.date, today) >= settleDays &&
      daysBetween(lastChanged, today) >= settleDays;

    state[eventId] = { season, stage, date: event.date, organiser: event.organiser, official: event.official, hasPoints, summary, lastChanged, finished };

    const notes = [
      eventChanged || resultsChanged || documentsChanged ? 'changed' : 'unchanged',
      event.date > today ? 'not run yet' : hasPoints ? 'points in' : 'no points yet',
      summaryNote,
      finished ? 'now finished' : null,
    ].filter(Boolean);
    console.log(`${label} ${event.organiser ?? ''}: ${notes.join(', ')}`);
  } catch (error) {
    failed++;
    console.warn(`${label}: Eventor did not answer properly (${error.message}); keeping the saved files`);
  }
}

const ordered = Object.fromEntries(Object.entries(state).sort(([a], [b]) => Number(a) - Number(b)));
await writeIfChanged(stateFile, `${JSON.stringify(ordered, null, 2)}\n`);

if (failed && !fetched) console.warn('Eventor is not answering. The site will be built from the files already saved.');
console.log(`Done: ${fetched} fetched, ${failed} failed.`);
