// Unit types. Infantry: `men` lists each soldier's weapon. Vehicles: see `vehicle`.
// xp: starting experience range 0..1. role is used by the AI and by enemy identification (contact.kind).
// offMap: never on a battlefield, serves battles from a distance through SUPPORT. air: it flies, so it stands at an airfield or in the capital.
// airWar: only in a campaign with an air war, see src/world/air.js.
// airDefence: shoots at everything that flies, see src/tactical/air.js. aura: metres within which it steadies the others; on wheels it also directs the guns.
// stores: it carries ammunition for this many teams, see src/tactical/stores.js. Without weapons a vehicle never shoots.
// speed: metres/s at a normal walk/drive. sight multiplies spotting range. smoke/frag: grenades per man. sides: who can recruit it.
const inf = (name, short, role, men, o = {}) => ({ name, short, kind: 'infantry', role, men, cost: 60, speed: 2.0, sight: 1, xp: [0.25, 0.5], frag: 1, smoke: 1, sides: ['blue', 'red'], morale: 70, desc: '', ...o });
const veh = (name, short, role, vehicle, o = {}) => ({ name, short, kind: 'vehicle', role, vehicle, cost: 150, sight: 0.9, xp: [0.35, 0.6], frag: 0, smoke: 0, sides: ['blue', 'red'], morale: 80, desc: '', ...o });
export const UNIT_TYPES = {
  rifle:    inf('Rifle team', 'RFL', 'infantry', ['carbine', 'carbine', 'lmg', 'carbine', 'carbine'], { sides: ['blue'], cost: 60, desc: 'The backbone. Steady in any job.' }),
  assault:  inf('Assault team', 'ASL', 'infantry', ['smg', 'smg', 'shotgun', 'carbine'], { sides: ['blue'], cost: 80, speed: 2.3, frag: 3, smoke: 2, xp: [0.45, 0.7], morale: 80, desc: 'Fast and lethal indoors, weak in the open.' }),
  mg:       inf('Machine gun team', 'MG', 'mg', ['gpmg', 'carbine', 'carbine'], { cost: 75, speed: 1.6, desc: 'Pins everything it can see. Slow to move.' }),
  sniper:   inf('Sniper pair', 'SNP', 'sniper', ['sniper', 'dmr'], { cost: 70, speed: 1.9, sight: 1.45, xp: [0.6, 0.85], frag: 0, desc: 'Best eyes on the field, and the calmest reports.' }),
  at:       inf('Missile team', 'AT', 'at', ['atgm', 'carbine', 'carbine'], { sides: ['blue'], cost: 75, speed: 1.7, desc: 'Guided missiles for armour. Five shots.' }),
  mortar:   inf('Mortar team', 'MOR', 'mortar', ['mortar', 'carbine', 'carbine'], { cost: 105, speed: 1.4, desc: 'Fires over buildings at reported positions, right or wrong.' }),
  engineer: inf('Engineer team', 'ENG', 'infantry', ['carbine', 'carbine', 'shotgun', 'carbine'], { sides: ['blue'], cost: 70, smoke: 2, charges: 3, desc: 'Blows new doors into buildings, and digs in the defenses of a town.' }),
  drone:    inf('Drone team', 'DRN', 'infantry', ['carbine', 'carbine'], { sides: ['blue'], cost: 55, drone: true, frag: 0, desc: 'Flies a recon drone. Accurate eyes, until it is shot down.' }),
  command:  inf('Command team', 'CMD', 'infantry', ['carbine', 'carbine', 'dmr'], { cost: 65, xp: [0.65, 0.9], morale: 90, aura: 30, desc: 'Steadies every friendly team within 30 metres.' }),
  militia:  inf('Militia cell', 'MIL', 'infantry', ['rifle', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle'], { sides: ['red'], cost: 40, xp: [0.05, 0.3], morale: 55, smoke: 0, desc: 'Many, brave, untrained.' }),
  regular:  inf('Regular squad', 'REG', 'infantry', ['rifle', 'rifle', 'lmg', 'rifle', 'rifle'], { sides: ['red'], cost: 60, desc: 'Trained infantry.' }),
  rpg:      inf('Rocket team', 'RPG', 'at', ['rpg', 'rifle', 'rifle'], { sides: ['red'], cost: 70, desc: 'Cheap answer to armour.' }),
  battery:  inf('Howitzer battery', 'ART', 'battery', ['carbine', 'carbine', 'carbine', 'carbine'], { cost: 150, xp: [0.35, 0.6], frag: 0, smoke: 0, offMap: true, desc: 'Never enters a battlefield. Its shells reach every battle within 28 km, its own included. Lost when the ground it stands on is lost.' }),
  rockets:  inf('Rocket battery', 'RKT', 'rockets', ['carbine', 'carbine', 'carbine', 'carbine'], { cost: 220, xp: [0.35, 0.6], frag: 0, smoke: 0, offMap: true, desc: 'Never enters a battlefield. One salvo a battle for each, over 46 km: 24 rockets that sweep open ground, and do little to men in houses and bunkers.' }),
  gunship:  inf('Attack helicopters', 'HEL', 'gunship', ['carbine', 'carbine', 'carbine', 'carbine'], { cost: 240, xp: [0.5, 0.75], frag: 0, smoke: 0, offMap: true, air: true, desc: 'Fly from an airfield or the capital. They circle over a spot and hunt what your men can see, armour first. Air defence can shoot them down for good.' }),
  uav:      inf('Long range drone', 'UAV', 'uav', ['carbine', 'carbine'], { cost: 110, xp: [0.5, 0.75], frag: 0, smoke: 0, offMap: true, air: true, airWar: true, desc: 'Circles over a town and sees 24 km around it: every column on the roads, and after two hours the guns. Men in houses it can only guess at. A Patriot can shoot it down.' }),
  patriot:  inf('Patriot battery', 'PAT', 'patriot', ['carbine', 'carbine', 'carbine', 'carbine'], { cost: 180, xp: [0.35, 0.6], frag: 0, smoke: 0, offMap: true, airWar: true, desc: 'Fires by itself at missiles and drones, over every town within 28 km of it, as long as it stands still. It does not help in a battle, that is the work of the air defence tank.' }),
  technical:veh('Armed pickup', 'TEC', 'vehicle', { weapons: ['hmg'], hp: 110, armor: { front: 4, side: 3, rear: 3 }, speed: 11, accel: 5, turn: 1.9, len: 5, wid: 2, crew: 3, tracked: false }, { sides: ['red'], cost: 55, desc: 'Fast, loud and thin-skinned.' }),
  mrap:     veh('Armoured car', 'MRP', 'vehicle', { weapons: ['hmg'], hp: 180, armor: { front: 25, side: 20, rear: 15 }, speed: 9, accel: 4, turn: 1.5, len: 6, wid: 2.6, crew: 3, tracked: false }, { sides: ['blue'], cost: 95, desc: 'Shrugs off rifles, not rockets.' }),
  cmdv:     veh('Armoured command vehicle', 'CMV', 'vehicle', { weapons: ['hmg'], hp: 180, armor: { front: 25, side: 20, rear: 15 }, speed: 9, accel: 4, turn: 1.5, len: 6, wid: 2.6, crew: 3, tracked: false }, { cost: 120, xp: [0.65, 0.9], morale: 90, aura: 45, desc: 'Steadies every friendly team within 45 metres. As long as it is in action, artillery and rockets come 3 s sooner and fall closer together. Keep it out of sight.' }),
  truck:    veh('Supply trucks', 'TRK', 'vehicle', { weapons: [], hp: 70, armor: { front: 3, side: 2, rear: 2 }, speed: 9, accel: 3, turn: 1.3, len: 7.4, wid: 2.5, crew: 2, tracked: false }, { cost: 50, xp: [0.2, 0.45], sight: 0.6, morale: 62, stores: 6, desc: 'Carries supplies, so a task force lasts longer away from its own roads. In battle, teams within 20 metres that are not under fire fill up. Unarmed, and burns easily.' }),
  aa:       veh('Air defence tank', 'AAD', 'vehicle', { weapons: ['aagun'], hp: 190, armor: { front: 35, side: 25, rear: 18 }, speed: 8, accel: 3, turn: 1.2, len: 7.1, wid: 3.1, crew: 3, tracked: true }, { cost: 130, airDefence: 180, desc: 'Guns and radar on a tank hull, like the Gepard. Shoots down jets, drones and helicopters over the battlefield, and scares infantry. Keep it behind the others.' }),
  ifv:      veh('Infantry fighting vehicle', 'IFV', 'vehicle', { weapons: ['autocannon', 'gpmg'], hp: 260, armor: { front: 90, side: 45, rear: 25 }, speed: 8, accel: 3, turn: 1.2, len: 7, wid: 3.2, crew: 3, tracked: true }, { cost: 210, desc: 'Autocannon that chews through cover.' }),
  tank:     veh('Main battle tank', 'MBT', 'tank', { weapons: ['tankgun', 'gpmg'], hp: 480, armor: { front: 700, side: 220, rear: 90 }, speed: 7, accel: 2.4, turn: 0.95, len: 8.5, wid: 3.6, crew: 4, tracked: true }, { cost: 300, desc: 'Rules open ground. Half blind in a town.' }),
};
// Off-map support. Nothing is paid for: every battery, helicopter, airfield and drone has its own missions and its own reload, see src/tactical/tubes.js.
// opening: the attacker may plan it before the battle, see Battle.command. tube: who does it, a key of TUBES. reload: seconds until the same one can do it again, where that differs.
// all: every ready one at once is a sensible order. r: metres it covers. short: for a button.
export const SUPPORT = {
  artillery: { name: 'Artillery', tube: 'gun', delay: 14, r: 15, opening: true, all: true, desc: 'Ten heavy shells from one battery. Accurate to about 15 m. The same battery needs 30 to 40 s to reload, the next one can fire at once.' },
  smoke:     { name: 'Smoke screen', tube: 'gun', reload: 20, delay: 8, r: 20, opening: true, desc: 'A 40 m wall of smoke, always fired by one battery. Takes one of its missions, but only 20 s.' },
  recon:     { name: 'Recon drone', tube: 'eye', delay: 4, r: 45, desc: 'Accurate sight of a 45 m circle for 25 s.' },
  airstrike: { name: 'Air strike', tube: 'jet', delay: 20, r: 13, all: true, desc: 'One bomb, flown from one of your airfields. Levels a building. The field can send one more after 4 minutes.' },
  rockets:   { name: 'Rocket salvo', short: 'Rockets', tube: 'rocket', delay: 18, r: 45, opening: true, all: true, unit: 'rockets', desc: '24 rockets over a 45 m circle in 6 s. Deadly in the open, weak against houses and works. One salvo per battery.' },
  gunship:   { name: 'Attack helicopter', short: 'Helicopter', tube: 'gunship', delay: 18, r: 50, all: true, unit: 'gunship', desc: 'Circles over a spot for 22 s and fires at every enemy your side can see, vehicles first. Can come twice. Air defence can shoot it down.' },
};
// Upgrades bought per squad between battles. The effects in `desc` are measured: 40 battles with and 40 without, a mixed group of seven teams.
export const KITS = {
  plates:   { name: 'Body armour', cost: 25, desc: 'About 40% fewer deaths in the squad.', for: 'infantry' },
  optics:   { name: 'Thermal optics', cost: 20, desc: 'First reports from 10 m further away, and a quarter more precise.', for: 'any' },
  radios:   { name: 'Squad radios', cost: 12, desc: 'First reports a third sooner. Shock wears off faster.', for: 'any' },
  grenades: { name: 'Extra grenades', cost: 10, desc: 'Two more frags and one more smoke per man. A quarter more hits by grenade.', for: 'infantry' },
  reactive: { name: 'Reactive armour', cost: 60, desc: 'Defeats the first rocket or missile.', for: 'vehicle' },
};
// Field works a town can get, one level after the other. Built by an engineer team that stays there until it is done.
export const WORKS = [
  { name: 'None', short: 'none' },
  { name: 'Sandbags', short: 'sandbags', cost: 60, hours: 3, desc: 'Sandbags in the windows at every objective, and firing positions in front of it.' },
  { name: 'Trenches', short: 'trenches', cost: 110, hours: 5, desc: 'Trenches with a parapet, and wire in front of them.' },
  { name: 'Strongpoint', short: 'bunkers', cost: 170, hours: 8, desc: 'A bunker at every objective, and tank obstacles on the way in.' },
];
export const ORDERS = {
  move:   { name: 'Move', key: 'Q', desc: 'Walk there, returning fire.' },
  fast:   { name: 'Move fast', key: 'W', desc: 'Run. Tiring, loud, poor awareness.' },
  sneak:  { name: 'Sneak', key: 'E', desc: 'Crawl. Hard to spot, very slow.' },
  fire:   { name: 'Fire', key: 'R', desc: 'Engage a contact or suppress a spot.' },
  smoke:  { name: 'Smoke', key: 'T', desc: 'Throw or fire smoke.' },
  defend: { name: 'Defend', key: 'D', desc: 'Take the best nearby cover and hold.' },
  ambush: { name: 'Ambush', key: 'F', desc: 'Hide and hold fire until they are close.' },
};
// One colour for every order, after Close Combat: on the field, as a dot on its button and in the card. Two blues that differ in how light they are. None is the red
// of the enemy or the yellow of the selection: the ochre is much darker than that yellow, the orange much lighter than that red. hold: also stop, and whoever just stands there.
export const ORDER_COLORS = { move: '#62c4ff', fast: '#cf74ee', sneak: '#b8a21c', fire: '#ff9040', smoke: '#e2e7ea', defend: '#4f7dfb', ambush: '#35b865', hold: '#a9ac9c' };
