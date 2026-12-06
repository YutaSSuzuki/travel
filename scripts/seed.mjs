import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DateTime } from 'luxon';

const demo = '10000000-0000-4000-8000-000000000001';
const zone = 'Asia/Tokyo';
const base = DateTime.utc().startOf('minute');
const time = (offset) => base.plus({ minutes: offset }).toISO();
const id = (serial) => `20000000-0000-4000-8000-${String(serial).padStart(12, '0')}`;
const defaults = { fixed: false, priority: 3, shorten: true, skippable: false, minStay: 10, travel: 10, buffer: 5, hours: [], boarding: null };
const hours = [{ open: time(-180), close: time(330) }];
const activities = [
  { ...defaults, id: id(1), title: '水辺の庭園を散策', category: 'sightseeing', place: '架空の青汐庭園', start: time(-20), end: time(25), hours, travel: 0, buffer: 0 },
  { ...defaults, id: id(2), title: '展望ラウンジで休憩', category: 'sightseeing', place: '青汐展望ラウンジ', start: time(38), end: time(58), hours, travel: 8, priority: 1, minStay: 7, skippable: true },
  { ...defaults, id: id(3), title: '岬行きの電車', category: 'transit', place: '青汐駅', start: time(83), end: time(105), fixed: true, shorten: false, travel: 12, buffer: 8, connections: [{ from: id(1), travel: 15, buffer: 8 }],
    boarding: { mode: 'train', stop: '青汐駅', line: '海岸線', direction: '灯台岬行き', platform: '2番線' } },
  { ...defaults, id: id(4), title: '岬の食堂でランチ', category: 'meal', place: '灯台食堂', start: time(125), end: time(170), fixed: true, shorten: false, hours },
  { ...defaults, id: id(5), title: '丘のホテルにチェックイン', category: 'stay', place: '丘のホテル', start: time(265), end: time(535), shorten: false, minStay: 30 },
  { ...defaults, id: id(6), title: 'ミュージアム行きのバス', category: 'transit', place: '灯台口', start: time(1550), end: time(1570), fixed: true, shorten: false,
    boarding: { mode: 'bus', stop: '灯台口', line: '岬循環 03', direction: 'ミュージアム方面', platform: '' } },
];
const document = { activities, recommendations: [
  { id: id(10), title: 'ガラス工房の展示をのぞく', category: 'sightseeing', place: '青汐ガラス工房',
    highlight: '海の色を映した吹きガラスの展示。', near: id(1), indoor: true, stay: 8, outward: 2, return: 2, hours },
  { id: id(11), title: '屋根のある東屋でひと休み', category: 'sightseeing', place: '水辺の東屋',
    highlight: '庭園と運河を一緒に眺められる。', near: id(1), indoor: false, stay: 5, outward: 1, return: 1, hours },
  { id: id(12), title: '青汐塩サブレ', category: 'meal', place: '庭園前の売店',
    highlight: '持ち歩きやすい、海塩を使った焼き菓子。', near: id(1), indoor: true, stay: 5, outward: 2, return: 2, hours },
], actuals: { [id(1)]: { arrived: time(-18) } } };
const sql = (value) => `'${String(value).replaceAll("'", "''")}'`;
const statements = [
  `INSERT OR IGNORE INTO trips(id, title, zone, document, actor) VALUES (${[demo, '青汐と灯台岬の旅', zone, JSON.stringify(document), 'organizer@example.test'].map(sql).join(', ')});`,
  ...['organizer', 'editor', 'viewer'].map((role) => `INSERT OR IGNORE INTO members SELECT ${sql(demo)}, ${sql(role + '@example.test')}, ${sql(role)} WHERE EXISTS (SELECT 1 FROM trips WHERE id = ${sql(demo)} AND version = 1);`),
];
const directory = mkdtempSync(join(tmpdir(), 'tabi-seed-'));
try {
  const file = join(directory, 'seed.sql');
  writeFileSync(file, statements.join('\n'));
  const args = ['d1', 'execute', 'DB', '--local'];
  if (process.env.TABI_TEST_STATE) args.push('--persist-to', process.env.TABI_TEST_STATE);
  execFileSync('wrangler', [...args, '--file', file], { stdio: 'inherit' });
} finally {
  rmSync(directory, { recursive: true, force: true });
}
