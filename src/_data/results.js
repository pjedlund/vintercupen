// Seasons → stages → classes → runners, read from the Eventor answers saved in resources/ by resources/fetch-eventor.mjs.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {XMLParser} from 'fast-xml-parser';
import series from './series.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dataDir = process.env.VINTERCUPEN_DATA_DIR || path.join(root, 'resources'); // the env var points a test build at a copy of resources/

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  isArray: name => ['ClassResult', 'PersonResult', 'HashTableEntry', 'Result'].includes(name)
});

const statusLabels = {
  OK: '',
  MisPunch: 'Felst.',
  DidNotFinish: 'Utg.',
  DidNotStart: 'Ej start',
  Disqualified: 'Disk.',
  OverTime: 'Maxtid',
  Inactive: 'Ej start'
};

const dateFormat = new Intl.DateTimeFormat('sv-SE', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
const shortDateFormat = new Intl.DateTimeFormat('sv-SE', {day: 'numeric', month: 'short', timeZone: 'UTC'});
const collator = new Intl.Collator('sv');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const readXml = file => (fs.existsSync(file) ? parser.parse(fs.readFileSync(file, 'utf8')) : null);

// Eventor class names vary between organisers ('D45-', 'VitGul', 'Bana D '); map them to the names in series.js.
const knownClasses = [...series.mainClasses, ...series.courses];
function normaliseClassName(raw) {
  const name = String(raw ?? '').trim().replace(/-+$/, '').trim();
  return knownClasses.find(known => known.toLowerCase() === name.toLowerCase()) ?? name;
}

const courseLabel = name => name.replace(/^Bana\s+/, '');

function personName(person) {
  const given = person?.PersonName?.Given;
  const givenText = typeof given === 'object' ? given['#text'] : given;
  return [givenText, person?.PersonName?.Family].filter(Boolean).join(' ').trim();
}

// Within one stage, a runner's main-class row and loop rows are joined by PersonId; runners Eventor has no id for fall back to name and club.
const stageKey = runner => (runner.personId ? `id:${runner.personId}` : `name:${runner.name}|${runner.club}`);

function toNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readRunner(personResult) {
  const result = personResult.Result?.[0] ?? {};
  const status = result.CompetitorStatus?.value ?? 'OK';
  return {
    personId: String(personResult.Person?.PersonId ?? '').trim() || null,
    name: personName(personResult.Person),
    club: personResult.Organisation?.Name ?? '',
    position: toNumber(result.ResultPosition),
    time: result.Time || null,
    points: toNumber(result.Point?.value),
    status,
    statusLabel: statusLabels[status] ?? status
  };
}

function liveloxId(event) {
  const entry = (event?.HashTableEntry ?? []).find(item => item.Key === 'Eventor_LiveloxEventConfigurations');
  const id = String(entry?.Value ?? '').split(',')[0].trim();
  return /^\d+$/.test(id) ? id : null;
}

function readStage(season, listed, state) {
  const folder = path.join(dataDir, 'eventor', season, String(listed.eventId));
  const event = readXml(path.join(folder, 'event.xml'))?.Event;
  const resultList = readXml(path.join(folder, 'results.xml'))?.ResultList;

  const date = event?.StartDate?.Date ?? state?.date ?? null;
  const live = liveloxId(event);
  const stage = {
    season,
    label: listed.stage,
    slug: listed.stage.toLowerCase(),
    url: `/${season}/${listed.stage.toLowerCase()}/`,
    eventId: listed.eventId,
    name: event?.Name ?? '',
    organiser: event?.Organiser?.Organisation?.Name ?? state?.organiser ?? '',
    date,
    dateLabel: date ? dateFormat.format(new Date(date)) : '',
    shortDateLabel: date ? shortDateFormat.format(new Date(date)) : '',
    eventorUrl: `https://eventor.orientering.se/Events/Show/${listed.eventId}`,
    liveloxUrl: live ? `https://www.livelox.com/Events/Show/${live}` : null,
    official: Boolean(state?.official),
    classes: [],
    courses: [],
    runnerCount: 0,
    loopCount: 0
  };

  if (!resultList) {
    stage.status = 'upcoming';
    return stage;
  }

  const main = new Map();
  const courses = new Map();
  for (const classResult of resultList.ClassResult ?? []) {
    const name = normaliseClassName(classResult.EventClass?.Name);
    const runners = (classResult.PersonResult ?? []).map(readRunner);
    const target = series.mainClasses.includes(name) ? main : courses;
    target.set(name, [...(target.get(name) ?? []), ...runners]);
  }

  // Loops each runner ran, so a main-class row can show the points per loop.
  const loopsByRunner = new Map();
  for (const [course, runners] of courses) {
    for (const runner of runners) {
      const key = stageKey(runner);
      if (!loopsByRunner.has(key)) loopsByRunner.set(key, {});
      loopsByRunner.get(key)[course] = runner;
    }
  }

  const byOrder = order => (a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib) || collator.compare(a, b);
  };
  const byResult = (a, b) =>
    (a.position ?? Infinity) - (b.position ?? Infinity) || (b.points ?? -1) - (a.points ?? -1) || collator.compare(a.name, b.name);

  const courseNames = [...courses.keys()].sort(byOrder(series.courses));

  stage.classes = [...main.keys()].sort(byOrder(series.mainClasses)).map(name => {
    const runners = main
      .get(name)
      .map(runner => ({...runner, loops: loopsByRunner.get(stageKey(runner)) ?? {}}))
      .sort(byResult);
    const loopColumns = courseNames
      .filter(course => runners.some(runner => runner.loops[course]))
      .map(course => ({name: course, label: courseLabel(course)}));
    return {name, slug: name.toLowerCase(), runners, loopColumns};
  });

  stage.courses = courseNames.map(name => ({
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    runners: courses.get(name).sort(byResult)
  }));

  const everyone = new Set();
  for (const runners of [...main.values(), ...courses.values()]) runners.forEach(runner => everyone.add(stageKey(runner)));
  stage.runnerCount = everyone.size;
  stage.loopCount = [...courses.values()].reduce((sum, runners) => sum + runners.length, 0);

  // Points come from Björn's app and can reach Eventor weeks after the race.
  const hasPoints = [...main.values()].some(runners => runners.some(runner => runner.points !== null));
  stage.status = hasPoints ? 'done' : 'no-points';
  return stage;
}

// Series standings per main class. Across stages runners are matched by PersonId only; a row without an id stays on its own.
function buildStandings(stages) {
  const scored = stages.filter(stage => stage.status === 'done');
  const limit = series.stagesCounted === 'all' ? Infinity : Number(series.stagesCounted);
  const classNames = new Set();
  stages.forEach(stage => stage.classes.forEach(cls => classNames.add(cls.name)));
  const order = series.mainClasses;
  const sortedClassNames = [...classNames].sort(
    (a, b) => (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)) || collator.compare(a, b)
  );

  return sortedClassNames.map(className => {
    const rows = new Map();
    for (const stage of scored) {
      const cls = stage.classes.find(item => item.name === className);
      for (const runner of cls?.runners ?? []) {
        const key = runner.personId ? `id:${runner.personId}` : `stage:${stage.eventId}:${runner.name}|${runner.club}`;
        if (!rows.has(key)) rows.set(key, {personId: runner.personId, name: runner.name, club: runner.club, stages: {}});
        const row = rows.get(key);
        row.name = runner.name; // the latest stage wins, so a changed club or spelling shows as it is now
        row.club = runner.club;
        row.stages[stage.label] = {points: runner.points ?? 0, counted: true};
      }
    }

    const runners = [...rows.values()].map(row => {
      const entries = Object.entries(row.stages).sort((a, b) => b[1].points - a[1].points);
      entries.forEach(([, cell], index) => (cell.counted = index < limit));
      const total = entries.filter(([, cell]) => cell.counted).reduce((sum, [, cell]) => sum + cell.points, 0);
      return {...row, total, starts: entries.length};
    });

    runners.sort((a, b) => b.total - a.total || collator.compare(a.name, b.name));
    runners.forEach((runner, index) => {
      const previous = runners[index - 1];
      runner.rank = previous && previous.total === runner.total ? previous.rank : index + 1;
    });

    return {name: className, slug: className.toLowerCase(), runners};
  });
}

function readSeasons() {
  const listed = readJson(path.join(dataDir, 'seasons.json'));
  const statePath = path.join(dataDir, 'eventor', 'state.json');
  const state = fs.existsSync(statePath) ? readJson(statePath) : {};

  return Object.keys(listed)
    .sort((a, b) => b.localeCompare(a))
    .map(year => {
      const stages = listed[year]
        .map(item => readStage(year, item, state[item.eventId]))
        .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.label.localeCompare(b.label));
      stages.forEach((stage, index) => {
        stage.seasonUrl = `/${year}/`;
        stage.previous = index > 0 ? {label: stages[index - 1].label, url: stages[index - 1].url} : null;
        stage.next = index < stages.length - 1 ? {label: stages[index + 1].label, url: stages[index + 1].url} : null;
      });
      return {
        year,
        url: `/${year}/`,
        stages,
        standings: buildStandings(stages),
        stagesRun: stages.filter(stage => stage.status !== 'upcoming').length,
        stagesWithoutPoints: stages.filter(stage => stage.status === 'no-points'),
        hasRunnersWithoutId: stages.some(stage => stage.classes.some(cls => cls.runners.some(runner => !runner.personId)))
      };
    });
}

export default function () {
  const seasons = readSeasons();
  return {
    seasons,
    stages: seasons.flatMap(season => season.stages),
    latest: seasons.find(season => season.stagesRun > 0) ?? seasons[0]
  };
}
