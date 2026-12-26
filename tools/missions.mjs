// Are single missions fair? Plays them with the lieutenant leading ours and prints how often we win and how long it takes.
//   node tools/missions.mjs --runs 40 --size small,normal,large --role attack,defend --enemy even --troops mixed --light day,night --part 0/2 --json out.json
import { writeFileSync } from 'node:fs';
import { createMission, MISSION } from '../src/world/mission.js';
import { measure } from './lab.mjs';

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const runs = Number(arg('runs', 40)), from = Number(arg('from', 1)), [part, parts] = arg('part', '0/1').split('/').map(Number), list = (name, or) => arg(name, or).split(',');
const out = []; let n = 0;
for (const size of list('size', 'small,normal,large')) for (const role of list('role', 'attack,defend')) for (const enemy of list('enemy', 'even')) for (const troops of list('troops', 'mixed')) {
  const row = [];
  for (let i = 0; i < runs; i++) {
    const seed = 1000 + from + i, place = MISSION.place[i % MISSION.place.length], light = list('light', 'day,night')[Math.floor(i / 5) % list('light', 'day,night').length]; if (n++ % parts !== part) continue;
    const w = createMission({ seed, place, role, size, enemy, troops, light }), spec = w.battleSpec(w.mission.at), { m } = measure(spec, { limit: 1600 });
    const r = { seed, size, role, enemy, troops, place, light, works: spec.works, winner: m.winner, reason: m.reason, minutes: m.duration / 60, blue: m.size.blue, red: m.size.red, lost: m.lossShare }; row.push(r); out.push(r);
  }
  const t = row.map(r => r.minutes).sort((a, b) => a - b), won = row.filter(r => r.winner === 'blue').length;
  console.log(`${size} ${role} ${enemy} ${troops}: blue wins ${won} of ${row.length}, ${Math.round(100 * won / row.length)}%. Minutes: median ${t[t.length >> 1].toFixed(1)}, ${t[0].toFixed(1)} to ${t[t.length - 1].toFixed(1)}`);
  if (arg('json')) writeFileSync(arg('json'), JSON.stringify(out));
}
