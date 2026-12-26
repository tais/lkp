// A battle that looks right to the interface but fights nobody. Everything the player may not know throws when
// it is read, so any test that draws a battle also checks the fog of war. Only finish() opens the enemy's books.
import { makeSquad } from '../src/world/roster.js';
import { UNIT_TYPES, SUPPORT } from '../src/data/units.js';
import { RNG } from '../src/core/rng.js';

// What the game does with the screens and the choice of task forces, in a few lines. state is the object handed to ui.update().
export function gameActions(state) {
  let n = 0; const { view } = state; view.selectedGroups ||= new Set();
  return {
    forces: (open = !state.forces, { siteId = null, groupId = null, fresh = false } = {}) => { state.forces = open ? { siteId, groupId, fresh, n: ++n } : null; },
    selectGroup: (id, add = false) => {
      const set = view.selectedGroups; if (view.selectedGroup && !set.has(view.selectedGroup)) { set.clear(); set.add(view.selectedGroup); } if (!add || !id) set.clear();
      if (id && set.has(id)) set.delete(id); else if (id) set.add(id); view.selectedGroup = [...set].pop() || null; const g = state.world.groups.find(q => q.id === view.selectedGroup); if (g) view.selectedTerritory = g.territoryId;
    },
  };
}

const secret = what => new Proxy({}, { get(_, k) { if (typeof k === 'symbol' || k === 'toJSON') return undefined; if (k === 'side') return 'red'; if (k === 'id') return 'unseen'; throw new Error(`the interface read ${what}.${String(k)}`); } });
export const hidden = (obj, key, what) => Object.defineProperty(obj, key, { enumerable: true, configurable: true, get() { throw new Error(`the interface read ${what}`); } });

const TYPES = ['command', 'rifle', 'rifle', 'assault', 'mg', 'sniper', 'at', 'tank', 'engineer', 'drone'];
const STATUS = [
  ['ready', 'Ready'], ['pinned', 'Pinned: machine gun, from the church'], ['moving', 'Moving to the bakery'], ['waiting', 'Waiting for go-code A'], ['firing', 'Firing at the farmhouse'],
  ['ready', 'In ambush, holding fire'], ['refusing', 'Refusing: lost their sergeant near the mill'], ['ready', 'Under fire: rifle fire, from the hedge'], ['broken', 'Broken: flanked, from the north road'], ['reloading', 'Reloading'],
];
const ORDER = ['hold', 'move', 'fast', 'move', 'fire', 'ambush', 'defend', 'move', 'retreat', 'sneak'];

export function fakeBattle({ phase = 'live', name = 'Karford', territoryId = 'x1', trouble = false, count = 10 } = {}) {
  const rng = new RNG(name), squads = [], soldiers = [], vehicles = [], rosters = [], used = new Set();
  TYPES.slice(0, count).forEach((type, i) => {
    let roster = makeSquad(rng, 'blue', type); while (used.has(roster.name)) roster = makeSquad(rng, 'blue', type); used.add(roster.name); rosters.push(roster);
    const def = UNIT_TYPES[type], id = `s${i + 1}`, st = phase === 'deploy' ? ['ready', 'Ready'] : STATUS[i];
    const sq = {
      id, rosterId: roster.id, roster, side: 'blue', owner: 'p1', type, def, kind: def.kind, name: roster.name, soldierIds: [], vehicleId: null, x: 40 + i * 8, y: 60 + i * 9, facing: 0,
      order: { type: phase === 'deploy' ? 'hold' : ORDER[i], x: 100, y: 80, goCode: i === 3 ? 'A' : null }, queue: i === 2 ? [{ type: 'defend' }, { type: 'move' }] : [], waiting: phase !== 'deploy' && i === 3,
      status: { key: st[0], text: st[1] }, morale: [92, 38, 70, 66, 74, 88, 24, 81, 9, 60][i], suppression: [4, 82, 22, 0, 30, 0, 45, 38, 70, 12][i], ammo: [1, 0.55, 0.8, 0.95, 0.35, 0.9, 0.7, 0.6, 0.15, 0][i], fatigue: 10, active: true,
    };
    roster.soldiers.forEach((m, j) => {
      const state = phase === 'deploy' ? 'ok' : i === 1 ? ['pinned', 'pinned', 'dead', 'down', 'ok'][j] : i === 8 ? ['broken', 'broken', 'dead', 'dead'][j] : 'ok';
      const s = { id: `${id}m${j}`, rosterId: m.id, squadId: id, side: 'blue', name: m.name, rank: m.rank, xp: m.xp, x: sq.x, y: sq.y, state, health: i === 6 && j === 1 ? 45 : 100, suppression: 0, morale: 60, weapon: { key: def.men ? def.men[j] : 'carbine', mag: j === 4 ? 0 : 20, ammo: 100, reload: j === 4 ? 2 : 0, cool: 0 }, crew: def.kind === 'vehicle', kills: 0 };
      soldiers.push(s); sq.soldierIds.push(s.id);
    });
    sq.leaderId = sq.soldierIds[0];
    if (def.kind === 'vehicle') { sq.vehicleId = `v${i}`; vehicles.push({ id: sq.vehicleId, squadId: id, side: 'blue', type, x: sq.x, y: sq.y, hp: 300, maxHp: 480, speed: 3, state: 'ok', weapons: [] }); }
    squads.push(sq);
  });
  if (trouble) squads[0].status = { key: 'broken', text: 'Broken: mortar fire' };
  const mk = (id, kind, n, visible, extra = {}) => hidden({ id, side: 'blue', kind, count: n, x: 150, y: 90, error: visible ? 1 : 14, confidence: visible ? 0.95 : 0.5, firstSeen: 40, lastSeen: visible ? 130 : 88, visible, sourceSquadId: 's2', heard: false, ...extra }, '_truth', 'contact._truth');
  const sides = { blue: { contacts: [mk('c1', 'mg', 3, false), mk('c2', 'infantry', 5, true), mk('c3', 'tank', 0, false, { heard: true })], tubes: [], pendingSupport: phase === 'live' ? [{ kind: 'artillery', x: 1, y: 1, eta: 9.2 }] : [], forceMorale: trouble ? 31 : 72, delegated: false, casualties: trouble ? 6 : 4, holdTimer: 0, committed: 800, first: 800, saw: { men: 7, vehicles: 1, worth: 260, arrived: 0 } } };
  hidden(sides, 'red', 'sides.red');
  const foes = [], foeMen = [], foeRosters = ['regular', 'technical'].map(type => makeSquad(rng, 'red', type));
  foeRosters.forEach((roster, i) => {
    const id = `r${i + 1}`; foes.push({ id, rosterId: roster.id, roster, side: 'red', type: roster.type, name: roster.name });
    roster.soldiers.forEach((m, j) => foeMen.push({ id: `${id}m${j}`, rosterId: m.id, squadId: id, side: 'red', name: m.name, rank: m.rank, state: i === 0 ? ['dead', 'dead', 'down', 'ok', 'surrendered'][j] : 'ok', health: 100, kills: 0 }));
  });
  const byId = new Map([...squads, ...soldiers, ...vehicles].map(o => [o.id, o])), reds = [secret('red squad'), secret('red squad')];
  const battle = {
    spec: { id: `b-${territoryId}`, name, territoryId, kind: 'village', attacker: 'blue', entry: { blue: 'west', red: 'east' }, supportPoints: { blue: 70 } }, phase, time: phase === 'deploy' ? 0 : 132,
    squads: [...squads, ...reds], soldiers: [...soldiers, secret('red soldier')], vehicles: [...vehicles, secret('red vehicle')], projectiles: [], drones: [], visible: { blue: new Set(), red: new Set() }, sides, result: null, recorder: { duration: 412 },
    objectives: [{ id: 'o1', name: 'the church', x: 150, y: 90, r: 12, owner: 'red', progress: -0.4 }, { id: 'o2', name: 'the mill', x: 90, y: 50, r: 12, owner: 'blue', progress: 1 }, { id: 'o3', name: 'the bakery', x: 90, y: 120, r: 12, owner: null, progress: 0 }],
    strengthLeft: side => { if (side !== 'blue') throw new Error('the interface asked what the enemy has left'); return trouble ? 250 : 600; },
    squad: id => byId.get(id), soldier: id => byId.get(id), vehicle: id => byId.get(id) || null, squadsOf: side => { if (side !== 'blue') { if (battle.phase === 'over') return foes; throw new Error('the interface asked for red squads'); } return squads; }, log: [],
  };
  // Who fires for us: two batteries, one of them reloading, and an airfield whose jet is away.
  const tube = (id, name, place, missions, max, wait, part) => ({ id, name, place, territoryId: 'x2', missions, max, state: !missions ? 'empty' : wait ? 'reload' : 'ready', wait: wait || null, part });
  const TUBES = { gun: [tube('q1', 'Task Force Castle', 'Margrad', 2, 3, 0, 1), tube('q2', 'Task Force Viper', 'Stenvale', 3, 3, 24, 0.4), tube('q3', 'Task Force Viper', 'Stenvale', 0, 3, 0, 0)], jet: [tube('field:x3', 'Uldam', 'Uldam', 1, 2, 25, 0.9)], eye: [tube('eye:g1', 'Task Force Castle', 'Margrad', 2, 2, 0, 1)] };
  const list = kind => TUBES[SUPPORT[kind].tube] || [];
  battle.battery = (side, kind) => { const t = list(kind), wait = t.filter(q => q.state === 'reload').map(q => q.wait), ready = t.filter(q => q.state === 'ready').length; return { ready, total: t.length, missions: t.reduce((n, q) => n + q.missions, 0), max: t.reduce((n, q) => n + q.max, 0), next: ready ? 0 : wait.length ? Math.min(...wait) : null, tubes: t }; };
  battle.hasSupport = (side, kind) => list(kind).length > 0; battle.cannotCall = (side, kind) => { const B = battle.battery(side, kind); return B.ready ? null : B.missions ? `The next aircraft is ready in ${B.next} s` : 'Out of shells'; }; battle.fakeTubes = TUBES;
  // The battle is over, so the debrief may count what the enemy lost: two dead, three hurt of whom only one was
  // knocked down, one prisoner and a wreck.
  battle.finish = () => {
    const home = copy => JSON.parse(JSON.stringify(copy)), after = foeRosters.map(home); after[0].soldiers.forEach((m, j) => { m.status = ['dead', 'dead', 'wounded', 'wounded', 'dead'][j]; m.captured = j === 4; });
    after[1].soldiers[0].status = 'wounded'; after[1].vehicle.hp = 0;
    battle.fakeResult.survivors.red = after; battle.phase = 'over'; battle.soldiers = [...soldiers, ...foeMen]; battle.squads = [...squads, ...foes]; return battle;
  };
  battle.fakeResult = { winner: 'blue', reason: 'collapse', duration: 412, territoryId, survivors: { blue: rosters, red: [] }, stats: { blue: { killed: 3, wounded: 1, shots: 900, vehiclesLost: 0 }, red: { killed: 14, wounded: 6, shots: 700, vehiclesLost: 1 } } };
  battle.fakeMoments = [
    { time: 41, title: 'Nobody was at the barn', detail: 'Viper 2 reported three men at the barn at 0:41. No enemy was there. Artillery hit it at 1:07.', x: 120, y: 40, kind: 'ghost' },
    { time: 96, title: 'The machine gun had moved', detail: 'Our map showed a machine gun at the church, last seen 48 seconds earlier. It was 25 metres from there when Anvil 3 lost two men at 1:36.', x: 150, y: 90, kind: 'stale' },
    { time: 188, title: 'Anvil 3 was hit hard', detail: 'Anvil 3 lost two men near the bakery at 3:08. We knew about the rocket team that did it.', x: 90, y: 120, kind: 'loss' },
    { time: 330, title: 'The church fell', detail: 'Both assault teams went in together at 5:30 and the enemy ran.', x: 150, y: 90, kind: 'turning' },
  ];
  return battle;
}
