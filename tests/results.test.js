// src/_data/results.js on small made-up Eventor files: series totals, stages without points, and matching runners by PersonId.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let loads = 0;

// Writes a resources/ folder in the shape resources/fetch-eventor.mjs saves, then loads results.js against it (a fresh module each time, since it reads the folder on import).
async function loadResults(stages) {
  const dir = mkdtempSync(path.join(tmpdir(), 'vintercupen-data-'));
  const seasons = {};
  for (const stage of stages) {
    (seasons[stage.season] ??= []).push({ stage: stage.label, eventId: stage.eventId });
    const folder = path.join(dir, 'eventor', stage.season, String(stage.eventId));
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'event.xml'), eventXml(stage));
    if (stage.classes) writeFileSync(path.join(folder, 'results.xml'), resultsXml(stage));
  }
  writeFileSync(path.join(dir, 'seasons.json'), JSON.stringify(seasons));
  process.env.VINTERCUPEN_DATA_DIR = dir;
  try {
    const module = await import(`../src/_data/results.js?load=${++loads}`);
    return module.default();
  } finally {
    delete process.env.VINTERCUPEN_DATA_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
}

const eventXml = stage => `<?xml version="1.0" encoding="utf-8"?><Event><EventId>${stage.eventId}</EventId><Name>Vintercupen ${stage.label}</Name><StartDate><Date>${stage.date}</Date></StartDate><Organiser><Organisation><Name>Testklubben</Name></Organisation></Organiser></Event>`;

const person = runner =>
  `<PersonResult><Person><PersonName><Family>${runner.family}</Family><Given sequence="1">${runner.given}</Given></PersonName><PersonId>${runner.id ?? ''}</PersonId></Person><Organisation><Name>${runner.club ?? 'OK Test'}</Name></Organisation><Result>${runner.time ? `<Time>${runner.time}</Time>` : ''}${runner.position ? `<ResultPosition>${runner.position}</ResultPosition>` : ''}<CompetitorStatus value="OK" />${runner.points !== undefined ? `<Point value="${runner.points}" />` : ''}</Result></PersonResult>`;

const resultsXml = stage =>
  `<?xml version="1.0" encoding="utf-8"?><ResultList>${Object.entries(stage.classes)
    .map(([name, runners]) => `<ClassResult><EventClass><Name>${name}</Name></EventClass>${runners.map(person).join('')}</ClassResult>`)
    .join('')}</ResultList>`;

const anna = { id: '101', given: 'Anna', family: 'Ek' };
const berit = { id: '102', given: 'Berit', family: 'Lind' };

test('a runner’s series total is the sum of the points from every stage', async () => {
  const results = await loadResults([
    { season: '2030', label: 'E1', eventId: 1, date: '2030-01-06', classes: { D45: [{ ...anna, points: 100, position: 1 }, { ...berit, points: 90, position: 2 }] } },
    { season: '2030', label: 'E2', eventId: 2, date: '2030-01-13', classes: { D45: [{ ...anna, points: 80, position: 2 }, { ...berit, points: 120, position: 1 }] } }
  ]);
  const d45 = results.seasons[0].standings.find(cls => cls.name === 'D45');
  assert.deepEqual(
    d45.runners.map(runner => [runner.name, runner.total, runner.rank]),
    [
      ['Berit Lind', 210, 1],
      ['Anna Ek', 180, 2]
    ]
  );
  assert.equal(d45.runners[1].stages.E1.points, 100);
  assert.equal(d45.runners[1].stages.E2.points, 80);
});

test('a stage with times but no points shows as not in yet and adds nothing to the totals', async () => {
  const results = await loadResults([
    { season: '2030', label: 'E1', eventId: 1, date: '2030-01-06', classes: { H45: [{ ...anna, points: 100, position: 1 }], 'Bana A': [{ ...anna, points: 50, time: '20:00', position: 1 }] } },
    { season: '2030', label: 'E2', eventId: 2, date: '2030-01-13', classes: { H45: [{ ...anna, position: 1 }], 'Bana A': [{ ...anna, time: '21:00', position: 1 }] } },
    { season: '2030', label: 'E3', eventId: 3, date: '2030-01-20' }
  ]);
  const season = results.seasons[0];
  assert.deepEqual(
    season.stages.map(stage => [stage.label, stage.status]),
    [
      ['E1', 'done'],
      ['E2', 'no-points'],
      ['E3', 'upcoming']
    ]
  );
  assert.deepEqual(season.stagesWithoutPoints.map(stage => stage.label), ['E2']);
  const runner = season.standings.find(cls => cls.name === 'H45').runners[0];
  assert.equal(runner.total, 100);
  assert.equal(runner.stages.E2, undefined);
  assert.equal(season.stages[1].classes[0].runners[0].loops['Bana A'].time, '21:00');
});

test('runners are matched across stages by PersonId, never by name', async () => {
  const results = await loadResults([
    {
      season: '2030', label: 'E1', eventId: 1, date: '2030-01-06',
      classes: { H17: [{ id: '201', given: 'Karl', family: 'Berg', points: 100 }, { id: '202', given: 'Per', family: 'Holm', points: 90 }, { given: 'Utan', family: 'Id', points: 30 }] }
    },
    {
      season: '2030', label: 'E2', eventId: 2, date: '2030-01-13',
      classes: { H17: [{ id: '201', given: 'Karl', family: 'Bergh', points: 70 }, { id: '203', given: 'Per', family: 'Holm', points: 60 }, { given: 'Utan', family: 'Id', points: 40 }] }
    }
  ]);
  const rows = results.seasons[0].standings.find(cls => cls.name === 'H17').runners;
  const karl = rows.filter(row => row.personId === '201');
  assert.equal(karl.length, 1, 'one PersonId, one row, even when the name is spelled differently');
  assert.equal(karl[0].total, 170);
  assert.equal(karl[0].name, 'Karl Bergh');
  assert.equal(rows.filter(row => row.name === 'Per Holm').length, 2, 'the same name with two PersonIds stays two runners');
  assert.equal(rows.filter(row => row.name === 'Utan Id').length, 2, 'a runner without a PersonId is never joined across stages');
});

test('class names are matched however the organiser spelled them', async () => {
  const results = await loadResults([
    { season: '2030', label: 'E1', eventId: 1, date: '2030-01-06', classes: { 'D45-': [{ ...anna, points: 60 }], VitGul: [{ ...anna, points: 5, time: '30:00' }], 'Bana D ': [{ ...anna, points: 55, time: '25:00' }] } }
  ]);
  const stage = results.seasons[0].stages[0];
  assert.deepEqual(stage.classes.map(cls => cls.name), ['D45']);
  assert.deepEqual(stage.courses.map(course => course.name), ['Vitgul', 'Bana D']);
  assert.deepEqual(stage.classes[0].loopColumns.map(column => column.label), ['Vitgul', 'D']);
});
