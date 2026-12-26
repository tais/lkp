// The enemy high command. It thinks every half hour of world time, and only with what its own side knows:
// its own groups, who owns which territory (that is public), and its own reports, with all their errors.
// It acts through world.command() like any player and pays the same prices: his troops come by plane, ship and truck as well, his
// columns attack together, and his guns shell a town now and then before they do. In an air war he also has a drone, a Patriot and missiles.
import { MAX_GROUP_SQUADS, other } from '../core/constants.js';
import { clamp, lerp } from '../core/math.js';
import { UNIT_TYPES, WORKS } from '../data/units.js';
import { AIR, canStrike, coverKnown, hasPatriot, isDrone, known, sees } from './air.js';
import { REACH } from './guns.js';
import { squadValue, squadStrength } from './roster.js';
import { fights } from './rules.js';
import { loads, supplyOf } from './supply.js';
import { bestSites, incoming } from './transports.js';

export const DAWN = 6;      // world.time when the war starts
const FIRST_OFFENSIVE = 12; // hours of grace after the opening battle
const STACK = 3;            // groups in one town; more would only queue for the same field
const SMALL = 14;           // towns the numbers below were made for. On a larger map there is more front, so there is more of everything

// Rough fighting value of a battlegroup, in recruitment points.
export function groupPower(g) { return g.squads.reduce((n, s) => n + (fights(s) ? squadValue(s) : 0), 0) * (0.6 + 0.4 * g.supply); }

export const newMind = () => ({ nextThink: DAWN + 0.5, lastAttack: DAWN - 2, lastGrab: DAWN, focus: null, reserveId: null, orders: [], helped: {} });

const WISH = { militia: 2.6, regular: 4, rpg: 2.1, mg: 1.7, technical: 1.5, mortar: 0.8, sniper: 0.7, command: 0.6, cmdv: 0.4, ifv: 0.5, tank: 0.15, battery: 1.1, aa: 1.2, rockets: 1.1, truck: 1.3 };
const bound = g => (g.move ? g.move.path[g.move.path.length - 1] : g.territoryId); // where a group stands, or will
const airborne = g => g.squads.length > 0 && g.squads.every(q => UNIT_TYPES[q.type].air); // helicopters by themselves: they stay on their airfield

export function runStrategy(world, side) {
  const mind = world.ai[side];
  sendDue(world, side, mind);
  if (world.time < mind.nextThink) return;
  mind.nextThink = world.time + 0.4 + world.rng.next() * 0.2;
  const s = readMap(world, side, mind), saves = airWar(world, side, mind, s);
  if (!saves) spend(s); tidyGroups(s); helpBattles(s); planAttack(s); grabOpenGround(s); guardFront(s); refit(s); massTroops(s);
  if (!saves) { digIn(s); train(s); harass(s); }
}
// Garrisons that stay somewhere dig in, the capital first and deepest. Only with money left over, one town at a time.
function digIn(s) {
  const { world, side } = s, hours = world.time - DAWN; if (world.territories.filter(t => t.owner === side && t.works && t.works.job).length >= Math.round(s.scale)) return;
  const top = id => (id === s.capital ? (hours > 60 ? 3 : 2) : hours > 80 ? 2 : hours > 18 ? 1 : 0);
  const list = world.held(side).filter(t => !t.battleId && t.supplied && (s.isFront(t.id) || t.id === s.capital) && world.groupsAt(t.id, side).length && world.works(t.id).level < top(t.id)).sort((a, b) => (b.id === s.capital) - (a.id === s.capital) || world.works(a.id).level - world.works(b.id).level || a.id.localeCompare(b.id));
  if (list.length && world.sides[side].points > WORKS[world.works(list[0].id).level + 1].cost + 90) world.command(side, { type: 'fortify', territoryId: list[0].id, by: 'ai' });
}

// Groups that are not needed for a while learn something: the reserve at the capital, and whoever stands behind the front.
function train(s) {
  const { world, side, mind } = s, spare = world.sides[side].points - 120; if (spare <= 0 || s.mine.some(g => g.training)) return; // so much he keeps
  const pupil = s.free.filter(g => (g.id === mind.reserveId || !s.isFront(g.territoryId)) && s.need(g.territoryId) + groupPower(g) < 120).map(g => ({ g, bill: world.trainBill(g.id) })).filter(e => !e.bill.block && e.bill.squads >= 3 && e.bill.cost <= spare).sort((a, b) => b.bill.cost - a.bill.cost)[0]; // whoever has most to learn
  if (pupil && world.command(side, { type: 'train', groupId: pupil.g.id, by: 'ai' }).ok) take(s, pupil.g);
}

// Now and then the guns fire at a town that is held in strength, also when no attack is ready: it keeps heads down and wears works away.
function harass(s) {
  const { world, side, mind } = s, now = world.time; if (now - DAWN < 20 || now - (mind.lastShelling ?? 0) < 16 / s.scale || world.sides[side].points < 130 || !world.rng.chance(0.12)) return;
  const best = world.territories.filter(t => t.owner && t.owner !== side && (s.enemy.get(t.id) || 0) > 220 && world.canBombard(t.id, side).ok).map(t => ({ t, v: s.enemy.get(t.id) + (t.id === mind.focus ? 200 : 0) })).sort((a, b) => b.v - a.v)[0];
  if (best && world.command(side, { type: 'bombard', territoryId: best.t.id, by: 'ai' }).ok) mind.lastShelling = now;
}

// ---------- what do we know ----------
function readMap(world, side, mind) {
  const pressure = clamp((world.time - DAWN) / world.terms.pressure, 0, 1), capital = world.sides[side].capitalId;
  const enemy = new Map(), coming = new Map(), bump = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (const r of world.reports[side]) {
    const power = (r.power || 300) * clamp(1 - r.age / 26, 0.35, 1);
    if (r.to && r.age < 3) bump(coming, r.to, power); else bump(enemy, r.territoryId, power);
  }
  const mine = world.groups.filter(g => g.side === side && !airborne(g) && !hasPatriot(g)), planned = new Set(mind.orders.flatMap(o => o.groupIds || [o.groupId]));
  const s = { world, side, mind, pressure, capital, enemy, coming, mine, scale: world.territories.length / SMALL };
  // Whoever stands in a town that is not ours yet is busy taking it. Calling him away would undo the whole march.
  s.free = mine.filter(g => !g.move && !g.next && !g.inBattle && !planned.has(g.id) && world.territory(g.territoryId).owner === side);
  if (!world.territory(capital).battleId && !coming.get(capital)) s.free = s.free.filter(g => !g.training); // who is in training finishes it, unless the capital is in danger
  s.isFront = id => world.territory(id).neighbors.some(n => world.territory(n).owner !== side);
  s.guard = id => mine.filter(g => bound(g) === id && !g.retreating).reduce((n, g) => n + groupPower(g), 0);
  s.crowd = id => mine.filter(g => bound(g) === id).length;
  s.threat = id => (coming.get(id) || 0) * 1.1 + world.territory(id).neighbors.reduce((n, k) => n + (world.territory(k).owner === side ? 0 : (enemy.get(k) || 0) * 0.5), 0);
  s.need = id => s.threat(id) * lerp(0.75, 0.6, pressure) + (id === capital ? 180 : 0) - s.guard(id);
  // The reserve is whichever group stands nearest the capital. It only leaves to defend, until a fresh one takes its place.
  const calm = mine.filter(g => !g.inBattle && !g.retreating).map(g => ({ g, h: world.route(side, g.territoryId, capital)?.hours ?? 99 })).sort((a, b) => a.h - b.h);
  mind.reserveId = mine.length >= 3 && calm.length && calm[0].h < 5 ? calm[0].g.id : null;
  return s;
}
const take = (s, g) => { s.free = s.free.filter(o => o !== g); };
const send = (s, g, to) => { const r = s.world.command(s.side, { type: 'move', groupId: g.id, to, by: 'ai' }); if (r.ok) take(s, g); return r.ok; };
// Hours for a group to get there, or Infinity when the way leads through ground we do not hold.
function march(s, g, to) {
  const way = s.world.route(s.side, g.territoryId, to); if (!way) return Infinity;
  return way.path.slice(0, -1).every(id => s.world.territory(id).owner === s.side && !s.world.territory(id).battleId) ? way.hours : Infinity;
}

// ---------- the air war ----------
// By fixed rules in a fixed order: the best first, ties by id, no dice. It works for either side, so the lab can play ours with it.
// mind.air is what he may spend on missiles. It is a counter and not a second purse: what he does not use, his troops have had. A new drone or a new Patriot comes out of the purse like any other unit.
// Returns true when he wants something he may have and the purse is there within three hours. His troops, the digging and the training wait that long, or he would hardly ever fire.
const SKY = { most: 220, left: 40, save: 3, stay: 12, better: 1.4, field: 100, capital: 60, again: 8, unseen: 24, ahead: 4, wait: 14, hunt: 4 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), first = list => list.sort((a, b) => b.v - a.v || (a.t.id < b.t.id ? -1 : 1))[0], price = q => UNIT_TYPES[q.type].cost;
export function airWar(world, side, mind, s = world.air && readMap(world, side, mind)) {
  if (!world.air) return false;
  const now = world.time, foe = other(side), purse = world.sides[side], foes = world.held(foe), at = id => world.territory(id);
  mind.air = Math.min(SKY.most, (mind.air || 0) + purse.income * (mind.share ?? world.terms.air) * (now - (mind.airAt ?? DAWN))); mind.airAt = now;
  let saves = false;
  const pay = (cost, cmd) => {
    const short = cost + SKY.left - purse.points, shot = cmd.type === 'strike'; if (shot && mind.air < cost) return false; if (short > 0) { saves ||= short <= purse.income * SKY.save; return false; }
    const done = world.command(side, { ...cmd, by: 'ai' }).ok; if (done && shot) mind.air -= cost; return done;
  };
  const has = type => [...world.groups, ...world.transports].some(o => o.side === side && o.squads.some(q => q.type === type));

  // The Patriot goes where its ring covers most, but never alone into the front line.
  const guns = s.mine.flatMap(g => g.squads.filter(q => q.type === 'battery' || q.type === 'rockets').map(q => ({ t: at(bound(g)), v: price(q) })));
  const quiet = t => t.owner === side && t.supplied && !t.battleId && !s.coming.get(t.id) && (!s.isFront(t.id) || s.mine.some(g => !g.move && g.territoryId === t.id && world.fighters(g)));
  const covers = t => guns.reduce((n, q) => n + (gap(q.t, t) <= AIR.ring ? q.v * (sees(world, foe, q.t) ? 2 : 1) : 0), 0) + world.held(side).reduce((n, q) => n + (gap(q, t) > AIR.ring ? 0 : world.landing(q.id) === 'air' ? SKY.field : q.id === s.capital ? SKY.capital : 0), 0);
  const shield = world.groups.find(g => g.side === side && hasPatriot(g) && !g.move && !g.next && !g.inBattle && !g.retreating);
  if (shield && now - (mind.shieldAt ?? -99) >= SKY.stay) {
    const here = at(shield.territoryId), worth = quiet(here) ? covers(here) : 0, to = first(world.held(side).filter(t => t !== here && quiet(t)).map(t => ({ t, v: covers(t) })).filter(e => e.v > 0 && e.v >= worth * SKY.better && march(s, shield, e.t.id) < Infinity));
    if (to && world.command(side, { type: 'move', groupId: shield.id, to: to.t.id, by: 'ai' }).ok) mind.shieldAt = now;
  }

  // One drone and one Patriot, never a second.
  const buy = (type, value) => { const site = first(world.landingSites(side).filter(t => world.canLand(t.id, type) && !s.coming.get(t.id)).map(t => ({ t, v: value(t) }))); return !!site && pay(UNIT_TYPES[type].cost, { type: 'raise', siteId: site.t.id, units: [type] }); };
  if (has('uav')) delete mind.blindAt; else mind.blindAt ??= now;
  if (mind.blindAt !== undefined && now - mind.blindAt >= SKY.again) buy('uav', t => (world.landing(t.id) === 'air' ? 1e5 : 0) - gap(t, at(s.capital))); else if (!has('patriot')) buy('patriot', covers);

  // The drone looks at the next target of his columns, or, when he can pay for a missile, for something to hit: guns stand where troops are, within reach of a town of his that was shelled, and where they stood before. It stays over guns
  // until they are hit, but not for ever, and leaves at once when it was shot at.
  const goals = [...mind.orders.map(o => ({ to: o.to, h: Math.max(0, o.at - now) + Math.max(0, ...(o.groupIds || [o.groupId]).map(id => world.group(id)).filter(Boolean).map(g => (world.route(side, g.territoryId, o.to) || { hours: 0 }).hours)) })), ...s.mine.filter(g => g.move && !g.retreating).map(g => ({ to: bound(g), h: world.eta(g.id) }))].filter(o => at(o.to).owner === foe).sort((a, b) => a.h - b.h || (a.to < b.to ? -1 : 1));
  const danger = t => coverKnown(world, t.id, side), book = t => known(world, side, t.id) || { guns: [] }, eye = world.groups.find(g => g.side === side && isDrone(g)), looked = mind.looked ||= {}, stood = mind.stood ||= {}, heard = mind.heard ||= {};
  for (const t of foes) { if (sees(world, side, t)) looked[t.id] = now; if (book(t).guns.length) stood[t.id] = now; else if (book(t).age < 0.2) delete stood[t.id]; } for (const h of world.shellings) if (h.side === foe) heard[h.territoryId] = now;
  const over = eye && eye.post, shot = over && danger(at(over.to)).some(id => world.air.fired[side][id] >= over.at), rich = now - DAWN >= world.terms.probes - 4 && mind.air >= AIR.price * 0.7, prey = over && foes.some(t => gap(t, at(over.to)) <= AIR.sight && book(t).guns.length && !danger(t).length);
  if (eye && (!over || shot || now >= over.at - AIR.fly + (!rich ? SKY.again : prey ? SKY.wait : SKY.hunt))) {
    const likely = q => (s.enemy.get(q.id) ? 1 : 0) + (now - (stood[q.id] ?? -99) < SKY.unseen ? 2 : 0) + (Object.keys(heard).some(id => now - heard[id] < SKY.unseen && gap(at(id), q) <= REACH.guns) ? 1 : 0);
    const score = t => { const ring = foes.filter(q => gap(q, t) <= AIR.sight); return (t.id === mind.focus ? 3 : ring.some(q => q.id === mind.focus) ? 2 : 0) + (ring.some(q => world.landing(q.id) === 'air' && !(book(q).age < SKY.hunt)) ? 2 : 0) + ring.filter(q => now - (looked[q.id] ?? -99) >= SKY.unseen).length + (rich ? ring.filter(q => now - (looked[q.id] ?? -99) >= SKY.again).reduce((n, q) => n + likely(q), 0) : 0) - (danger(t).length ? 6 : 0); };
    const to = (rich ? [] : goals).map(o => at(o.to)).find(t => !danger(t).length) || (first(foes.map(t => ({ t, v: score(t) }))) || {}).t; if (to && !(over && over.to === to.id)) world.command(side, { type: 'move', groupId: eye.id, to: to.id, by: 'ai' });
  }

  // Missiles, one at a time: the dearest battery that no Patriot he knows of protects, then a runway just before he attacks. With plenty to spend also a runway from which something flies: a drone, helicopters, a transport, or the jets for a battle that goes on. When the allowance is full and grows no more, he tries his luck past one Patriot as well.
  if (now - DAWN < world.terms.probes) return saves;
  const fire = (t, aim) => canStrike(world, t.id, aim, side).from && pay(AIR.price, { type: 'strike', territoryId: t.id, aim }), not = h => t => !goals.some(o => o.to === t.id && o.h <= h), plenty = mind.air >= AIR.price * 1.5, full = mind.air >= SKY.most;
  const middle = at(goals.length ? goals[0].to : s.capital), runway = good => foes.filter(t => book(t).runway && !book(t).closed && good(t)).sort((a, b) => gap(a, middle) - gap(b, middle) || (a.id < b.id ? -1 : 1)).some(t => fire(t, 'runway'));
  const strike = most => foes.filter(not(AIR.flight)).filter(t => book(t).guns.length && danger(t).length <= most).map(t => ({ t, v: Math.max(...book(t).guns.map(price)) * (1 - AIR.stop) ** danger(t).length })).sort((a, b) => b.v - a.v || (a.t.id < b.t.id ? -1 : 1)).some(e => fire(e.t, 'guns'));
  if (strike(0) || (goals.length && goals[0].h <= SKY.ahead && runway(not(Infinity))) || (full && strike(1)) || (plenty && runway(t => not(Infinity)(t) && danger(t).length <= (full ? 1 : 0) && (book(t).busy || world.battles.length > 0)))) return false;
  return saves;
}

// ---------- spending ----------
function spend(s) {
  const { world, side, mind, pressure } = s, purse = world.sides[side], ready = g => { const t = world.territory(g.territoryId); return t.owner === side && t.supplied && !t.battleId; };
  // Make broken groups whole first: veterans are worth more than recruits.
  for (const g of s.free) if (ready(g) && purse.points >= 25 && world.replaceCost(g.id) >= 20) { world.command(side, { type: 'replace', groupId: g.id, by: 'ai' }); return; }

  // Thin groups first, the front before the rest. What they need comes in at the nearest place that can take it, and drives on by truck.
  const size = Math.min(MAX_GROUP_SQUADS, Math.round(lerp(7, 9, pressure)) + (purse.points > 350 ? 1 : 0)), most = Math.round((5 + Math.floor(pressure * 3) + Math.min(2, Math.floor(purse.points / 450))) * s.scale), full = g => g.squads.length + incoming(world, g.id).reduce((n, t) => n + t.squads.length, 0);
  const saving = helicopters(s), thin = s.free.filter(g => ready(g) && full(g) < (saving ? 5 : size) && !incoming(world, g.id).length).sort((a, b) => (full(a) - (s.isFront(a.territoryId) ? 2 : 0)) - (full(b) - (s.isFront(b.territoryId) ? 2 : 0)));
  for (const g of thin) {
    const units = shopping(s, g.squads.map(q => q.type), Math.min(3, size - full(g)), purse.points, u => world.landingSites(side).some(t => world.canLand(t.id, u))), sites = units.length ? bestSites(world, side, units, g.territoryId) : null; if (!units.length) return; // worth saving up for
    if (!sites || Math.max(...sites.map(q => q.hours)) > 6) continue;
    for (const q of sites) world.command(side, { type: 'raise', siteId: q.siteId, units: q.units, groupId: g.id, by: 'ai' }); return;
  }
  if (saving) return;
  const raising = world.transports.filter(t => t.side === side && t.newGroup).length; if (s.mine.length + raising >= most || purse.points < 220) return;
  // A new column gathers at the capital or comes in at a harbour, whichever is closer to where the war is.
  const goal = mind.focus || s.capital, site = world.landingSites(side).filter(t => t.id !== world.territory(goal).id && world.canLand(t.id, 'regular') && s.crowd(t.id) < STACK && s.threat(t.id) < 400).map(t => ({ t, h: (world.route(side, t.id, goal) || { hours: 99 }).hours + (world.landing(t.id) === 'air' ? 3 : 0) + (t.id === s.capital ? 0 : 0.7) + s.crowd(t.id) })).sort((a, b) => a.h - b.h)[0]; if (!site) return;
  const units = shopping(s, [], 5, purse.points, u => world.canLand(site.t.id, u)); if (units.length >= 3) world.command(side, { type: 'raise', siteId: site.t.id, units, by: 'ai' });
}
// One pair of helicopters halfway through the war, a second one later. They live on an airfield of their own, or in the capital.
// Returns true while there is something to save up for: half a day at most, then the columns come first again.
function helicopters(s) {
  const { world, side, mind } = s, purse = world.sides[side], ripe = s.pressure * world.terms.guns, now = world.time, count = list => list.filter(o => o.side === side).flatMap(o => o.squads).filter(q => q.type === 'gunship').length;
  if (!UNIT_TYPES.gunship || ripe < 0.4 || now < (mind.nextWing ?? 0) || count(world.groups) + count(world.transports) >= (ripe > 0.85 ? 2 : 1)) return false;
  const site = world.landingSites(side).filter(t => world.canLand(t.id, 'gunship') && !s.coming.get(t.id)).sort((a, b) => (world.landing(b.id) === 'air') - (world.landing(a.id) === 'air') || s.threat(a.id) - s.threat(b.id))[0]; if (!site) return false;
  mind.saveUntil ??= now + 14; if (purse.points >= UNIT_TYPES.gunship.cost + 30 && world.command(side, { type: 'raise', siteId: site.id, units: ['gunship'], by: 'ai' }).ok) { delete mind.saveUntil; mind.nextWing = now + 40; return false; }
  if (now < mind.saveUntil) return true; delete mind.saveUntil; mind.nextWing = now + 20; return false;
}
// A balanced mix: whatever the group is shortest of. More armour as the war goes on, and later rockets and air defence for some of them.
function shopping(s, have, count, points, lands) { const out = []; while (out.length < count) { const u = pickUnit(s, [...have, ...out], points, lands); if (!u) break; out.push(u.type); points -= u.cost; } return out; }
function pickUnit(s, group, points, lands) {
  const { world, side, pressure } = s, { income } = world.sides[side], have = {}, all = {};
  for (const t of group) have[t] = (have[t] || 0) + 1; for (const t of [...s.mine.flatMap(g => g.squads.map(q => q.type)), ...world.transports.filter(t => t.side === side).flatMap(t => t.squads.map(q => q.type))]) all[t] = (all[t] || 0) + 1;
  let best = null, bestScore = 0; const n = s.mine.length, due = pressure >= 0.22 && (all.battery || 0) >= 2 && !all.rockets; // two howitzer batteries, and the war is well under way: rockets are next
  for (const type of Object.keys(WISH)) {
    const def = UNIT_TYPES[type]; if (!def || !def.sides.includes(side) || !lands(type)) continue;
    if (def.offMap && (have.battery || have.rockets || group.length < 4)) continue; // one a group, and somebody to protect it
    if (def.aura && (have.command || have.cmdv)) continue;                         // one command unit a group, on foot or on wheels
    if (type === 'battery' && (due || (all.battery || 0) >= 1 + n / 2)) continue;  // for every second group
    if (type === 'rockets' && (pressure < 0.22 || (all.rockets || 0) >= Math.max(1, n / 5))) continue;
    if (type === 'truck' && (have.truck || group.length < 5 || pressure < 0.12 || (all.truck || 0) >= n * 0.4)) continue; // lorries for a full column, so that it lasts beyond its own roads
    if (type === 'aa' && (have.aa || group.length < 3 || pressure < 0.2 || (all.aa || 0) >= n / 3)) continue;
    const cost = world.recruitCost(s.capital, type, side); if (cost > points + income * 2.5) continue;
    const wish = WISH[type] * (due && type === 'rockets' ? 2.5 : 1) + (type === 'tank' ? 0.7 : type === 'ifv' ? 1 : type === 'cmdv' ? 0.6 : type === 'militia' ? -1.4 : 0) * pressure;
    const score = wish / ((have[type] || 0) + 0.6) * (0.7 + world.rng.next() * 0.6);
    if (score > bestScore) { bestScore = score; best = { type, cost }; }
  }
  return best && best.cost <= points ? best : null; // null: worth saving up for
}

// Remnants join a group in the same place, and groups cut off from home try to walk back.
function tidyGroups(s) {
  const { world, side } = s;
  for (const g of [...s.free]) {
    const mate = g.squads.length <= 3 && s.free.find(o => o !== g && o.territoryId === g.territoryId && o.squads.length + g.squads.length <= MAX_GROUP_SQUADS);
    if (mate) { if (world.command(side, { type: 'merge', groupId: g.id, toGroupId: mate.id, by: 'ai' }).ok) { take(s, g); s.mine = s.mine.filter(o => o !== g); } continue; }
    const t = world.territory(g.territoryId);
    if (t.owner !== side || t.supplied || g.supply > 0.55) continue;
    let best = null;
    for (const q of world.held(side)) { const way = q.supplied && !q.battleId && world.route(side, g.territoryId, q.id); if (way && (!best || way.hours < best.hours)) best = { ...way, to: q.id }; }
    if (best && best.path.reduce((n, id) => n + (s.enemy.get(id) || 0), 0) < groupPower(g) * 1.2) send(s, g, best.to);
  }
}

// ---------- fighting ----------
// Feed a running battle when it is close, never when it is hopeless.
function helpBattles(s) {
  const { world, side, mind } = s; if (world.time - DAWN < FIRST_OFFENSIVE) return; // the opening battle is a fair fight
  for (const b of [...world.battles].sort((p, q) => (q.territoryId === s.capital) - (p.territoryId === s.capital))) { // the capital comes first
    const id = b.territoryId, own = b.groupIds[side].reduce((n, k) => n + groupPower(world.group(k)), 0);
    if (!own || (mind.helped[id] !== undefined && world.time - mind.helped[id] < 9)) continue;
    const foe = s.enemy.get(id) || 300, home = id === s.capital; if (!home && own > foe * 1.2) continue;
    const near = s.free.map(g => ({ g, h: march(s, g, id), p: groupPower(g) })).filter(e => e.h < (home ? 9 : 4.5) && (home || (e.g.id !== mind.reserveId && s.need(e.g.territoryId) + e.p < 120))).sort((a, c) => a.h - c.h);
    const pick = near.find(e => home || own + e.p > foe * 0.75);
    if (pick && send(s, pick.g, id)) mind.helped[id] = world.time;
  }
}
// Attack where we expect to win. Columns arrive in the same moment, see together.js, sometimes behind a curtain of shells.
function planAttack(s) {
  const { world, side, mind, pressure } = s, t = world.time - DAWN, { gap, probes, nerve, pressure: full } = world.terms; // how bold the enemy is depends on the level
  if (t < FIRST_OFFENSIVE || world.time - mind.lastAttack < lerp(gap[0], gap[1], pressure) / Math.sqrt(s.scale)) return; // more often on a larger map, but one man still has to answer it all
  const running = world.battles.filter(b => b.attacker === side).length + // being attacked elsewhere is no reason to sit still
    new Set(mind.orders.map(o => o.to)).size;
  if (running >= Math.round((t > 80 ? 3 : t > 28 ? 2 : 1) * s.scale)) return;
  // It starts with probes by single columns, then learns to combine two, three and four. Full depots make it bold:
  // losses can be replaced.
  const rich = clamp((world.sides[side].points - 500) / 900, 0, 1), most = t < probes ? 1 : pressure < 0.45 ? 2 : pressure < 0.8 && rich < 0.5 ? 3 : 4;
  const itch = clamp((world.time - mind.lastAttack - 30) / 90, 0, 1); // two armies staring at each other help nobody: patience runs out
  const margin = (t < probes ? 1.05 : lerp(1.35, 1.0, pressure)) - rich * 0.3 - clamp((t - full) / 150, 0, 1) * 0.2 - itch * 0.5 - nerve;
  // Nobody goes in behind guns that have just fired their last shell, as long as lorries can bring new ones: that is a matter of hours.
  const dry = new Set(s.free.filter(g => g.squads.some(q => q.type === 'battery' && !loads(world, q)) && supplyOf(world, g.id).state !== 'cut'));
  let best = null;
  for (const target of world.territories) {
    if (target.owner === side || target.owner === null || target.battleId || !target.neighbors.some(n => world.territory(n).owner === side)) continue;
    // Expect some help from the towns next door, and never trust "it is empty" completely.
    const foe = Math.max(s.enemy.get(target.id) || 0, target.capital ? 260 : 60) + (s.coming.get(target.id) || 0) + target.neighbors.reduce((n, k) => n + (s.enemy.get(k) || 0) * 0.25, 0);
    const pool = s.free.filter(g => g.id !== mind.reserveId && g.supply > 0.5 && fit(g) && !dry.has(g)).map(g => ({ g, h: march(s, g, target.id), p: groupPower(g) })).filter(e => e.h < 5.5).sort((a, b) => a.h - b.h || b.p - a.p);
    const need = foe * Math.max(margin, 0) + 40, party = []; let power = 0;
    while (pool.length && party.length < most && power < need) { // a second column rather comes from another side
      const e = party.length ? pool.reduce((a, b) => (b.h + (b.g.territoryId === party[0].g.territoryId ? 0.8 : 0) < a.h + (a.g.territoryId === party[0].g.territoryId ? 0.8 : 0) ? b : a)) : pool[0]; pool.splice(pool.indexOf(e), 1); party.push(e); power += e.p;
    }
    if (!party.length || power < need) continue;
    // What do we leave open behind us?
    const exposed = party.reduce((n, e) => n + Math.max(0, s.need(e.g.territoryId) + e.p), 0);
    const value = target.income * 1.5 + (target.capital ? 6 + pressure * 10 : 0) + (target.id === mind.focus ? 3 : 0) + (cutsSupply(world, target) ? 3 : 0);
    const score = value * Math.min(1.8, power / need) - exposed / 130 * (1 - 0.85 * itch) - party.length * 0.8 + world.rng.next() * 3;
    if (score > 1 && (!best || score > best.score)) best = { score, target, party };
  }
  if (!best) return;
  const last = Math.max(...best.party.map(e => e.h)), fire = world.canBombard(best.target.id, side); let at = world.time;
  // Shells first, when there is money for it. The columns come out of the woods as the last ones land.
  if (fire.ok && world.sides[side].points > fire.cost + 80 && world.rng.chance(0.45 + 0.3 * pressure) && world.command(side, { type: 'bombard', territoryId: best.target.id, by: 'ai' }).ok) { at += Math.max(0, fire.hours + 0.2 - last); mind.lastShelling = world.time; }
  mind.orders.push({ groupIds: best.party.map(e => e.g.id), to: best.target.id, at }); for (const e of best.party) take(s, e.g);
  mind.lastAttack = world.time; sendDue(world, side, mind);
}
const fit = g => { const own = g.squads.filter(fights); return own.reduce((n, q) => n + squadStrength(q), 0) >= Math.max(3, own.length * 0.6); }; // guns and lorries do not count
// Would taking this town cut another one off from its capital?
function cutsSupply(world, target) { return target.neighbors.some(n => { const t = world.territory(n); return t.owner === target.owner && !t.capital && t.neighbors.filter(k => world.territory(k).owner === target.owner).length === 1; }); }

function sendDue(world, side, mind) {
  if (!mind.orders.length) return;
  const later = [];
  for (const o of mind.orders) {
    const t = world.territory(o.to), groupIds = (o.groupIds || [o.groupId]).filter(id => { const g = world.group(id); return g && !g.inBattle && !g.move; }); if (!groupIds.length || t.owner === side) continue;
    if (world.time < o.at) { later.push({ ...o, groupIds }); continue; }
    world.command(side, { type: 'move', groupIds, to: o.to, by: 'ai' });
  }
  mind.orders = later;
}
// Towns nobody holds are cheap income, if nobody strong is standing in them.
function grabOpenGround(s) {
  const { world, side, mind } = s; if (world.time - mind.lastGrab < lerp(14, 4, s.pressure) / s.scale) return;
  let best = null;
  for (const t of world.territories) {
    if (t.owner !== null || t.battleId || s.guard(t.id) > 0 || !t.neighbors.some(n => world.territory(n).owner === side)) continue;
    const foe = (s.enemy.get(t.id) || 0) + (s.coming.get(t.id) || 0);
    for (const g of s.free) {
      if (g.id === mind.reserveId || !fit(g)) continue;
      const h = march(s, g, t.id), p = groupPower(g); if (h > 6 || p < foe * 1.25) continue;
      const score = t.income - h - Math.max(0, s.need(g.territoryId) + p) / 150; if (!best || score > best.score) best = { score, g, to: t.id };
    }
  }
  if (best && best.score > -3 && send(s, best.g, best.to)) mind.lastGrab = world.time;
}

// ---------- holding ----------
// Fill the worst hole in the line with the nearest group that is not plugging a bigger one.
function guardFront(s) {
  const { world, side, mind } = s;
  const holes = world.held(side).filter(t => !t.battleId && (s.isFront(t.id) || t.id === s.capital)).map(t => ({ id: t.id, need: s.need(t.id) + t.income * 8 })).filter(h => h.need > 110).sort((a, b) => b.need - a.need).slice(0, Math.round(2 * s.scale));
  for (const hole of holes) {
    const home = hole.id === s.capital || world.territory(s.capital).neighbors.includes(hole.id);
    const near = s.free.filter(g => g.territoryId !== hole.id && (home || g.id !== mind.reserveId)).map(g => ({ g, h: march(s, g, hole.id), left: s.need(g.territoryId) + groupPower(g) })).filter(e => e.h < 7 && e.left < hole.need * 0.6).sort((a, b) => a.h - b.h);
    if (near.length) send(s, near[0].g, hole.id);
  }
}
// Too weak to be of use at the front, money in the bank, and no truck that can bring anything: back to where new squads can land. One group at a time.
function refit(s) {
  const { world, side } = s; if (world.sides[side].points < 140) return;
  for (const g of s.free) {
    if (g.squads.length > 5 || incoming(world, g.id).length || world.landing(g.territoryId) || (world.territory(g.territoryId).supplied && bestSites(world, side, ['regular'], g.territoryId)?.[0].hours < 5) || s.need(g.territoryId) + groupPower(g) > 150) continue;
    const spot = world.landingSites(side).filter(t => s.crowd(t.id) < STACK).map(t => ({ id: t.id, h: march(s, g, t.id) })).filter(e => e.h < 10).sort((a, b) => a.h - b.h)[0];
    if (spot && send(s, g, spot.id)) return;
  }
}
// Everyone else gathers next to the target we would like to hit, so the next attack is a fist and not a finger.
function massTroops(s) {
  const { world, side, mind } = s;
  const wanted = world.territories.filter(t => t.owner !== side && t.owner !== null && t.neighbors.some(n => world.territory(n).owner === side))
    .map(t => ({ t, s: t.income * 20 + (t.capital ? 60 + s.pressure * 200 : 0) - (s.enemy.get(t.id) || 0) * 0.5 + (t.id === mind.focus ? 90 : 0) })).sort((a, b) => b.s - a.s);
  mind.focus = wanted.length ? wanted[0].t.id : null; if (!mind.focus) return;
  const camp = world.territory(mind.focus).neighbors.filter(n => { const t = world.territory(n); return t.owner === side && t.supplied && !t.battleId; });
  for (const g of [...s.free]) {
    if (g.id === mind.reserveId || (camp.includes(g.territoryId) && s.crowd(g.territoryId) <= STACK) || s.need(g.territoryId) + groupPower(g) > 150) continue;
    const spot = camp.filter(id => id !== g.territoryId && s.crowd(id) < STACK).map(id => ({ id, h: march(s, g, id) + s.crowd(id) * 0.8 })).filter(e => e.h < 12).sort((a, b) => a.h - b.h)[0];
    if (spot && send(s, g, spot.id)) return; // one march at a time keeps the front from emptying at once
  }
}
