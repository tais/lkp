// range: effective metres. rof: rounds/s while firing. burst: rounds per trigger pull. acc: chance per round at half range on an exposed, standing target.
// dmg: vs people. pen: armour penetration (mm). supp: suppression per near miss. sound: metres it is heard. blast: explosion radius.
// kind: bullet (hitscan) | rocket/missile/shell (projectile, `speed` m/s) | indirect (arcs over walls) | thrown
const w = (name, kind, o) => ({ name, kind, range: 100, rof: 1, burst: 1, mag: 30, reload: 3, acc: 0.2, dmg: 60, pen: 0, supp: 6, sound: 180, blast: 0, speed: 0, minRange: 0, ammo: 180, ...o });
export const WEAPONS = {
  carbine:   w('Carbine', 'bullet', { range: 130, rof: 7, burst: 3, mag: 30, reload: 2.6, acc: 0.24, dmg: 62, supp: 6, ammo: 210 }),
  rifle:     w('Assault rifle', 'bullet', { range: 120, rof: 8, burst: 4, mag: 30, reload: 3, acc: 0.15, dmg: 66, supp: 7, ammo: 180 }),
  smg:       w('Suppressed SMG', 'bullet', { range: 55, rof: 11, burst: 4, mag: 30, reload: 2.2, acc: 0.22, dmg: 48, supp: 5, sound: 45, ammo: 180 }),
  shotgun:   w('Breaching shotgun', 'bullet', { range: 28, rof: 1.6, burst: 1, mag: 7, reload: 4, acc: 0.62, dmg: 95, supp: 10, ammo: 42 }),
  lmg:       w('Light machine gun', 'bullet', { range: 160, rof: 11, burst: 8, mag: 100, reload: 6, acc: 0.11, dmg: 62, supp: 10, sound: 230, ammo: 600 }),
  gpmg:      w('Machine gun', 'bullet', { range: 210, rof: 11, burst: 12, mag: 150, reload: 7, acc: 0.125, dmg: 78, pen: 6, supp: 15, sound: 260, ammo: 900 }),
  dmr:       w('Marksman rifle', 'bullet', { range: 200, rof: 1.4, burst: 1, mag: 20, reload: 3, acc: 0.42, dmg: 85, supp: 9, ammo: 140 }),
  sniper:    w('Sniper rifle', 'bullet', { range: 260, rof: 0.45, burst: 1, mag: 5, reload: 4, acc: 0.74, dmg: 130, pen: 8, supp: 18, sound: 160, ammo: 65 }),
  hmg:       w('Heavy machine gun', 'bullet', { range: 240, rof: 8, burst: 8, mag: 100, reload: 8, acc: 0.12, dmg: 130, pen: 22, supp: 18, sound: 300, ammo: 600 }),
  autocannon:w('30 mm autocannon', 'shell', { range: 250, rof: 3, burst: 4, mag: 60, reload: 8, acc: 0.26, dmg: 90, pen: 75, supp: 22, sound: 330, blast: 2.2, speed: 420, ammo: 240 }),
  tankgun:   w('120 mm gun', 'shell', { range: 256, rof: 0.16, burst: 1, mag: 1, reload: 6, acc: 0.70, dmg: 220, pen: 600, supp: 60, sound: 400, blast: 7, speed: 600, ammo: 30 }),
  rpg:       w('Rocket launcher', 'rocket', { range: 130, minRange: 12, rof: 0.2, burst: 1, mag: 1, reload: 7, acc: 0.42, dmg: 130, pen: 330, supp: 40, sound: 260, blast: 4, speed: 110, ammo: 4 }),
  atgm:      w('Guided missile', 'missile', { range: 256, minRange: 25, rof: 0.1, burst: 1, mag: 1, reload: 11, acc: 0.86, dmg: 150, pen: 750, supp: 45, sound: 260, blast: 4, speed: 80, ammo: 5 }),
  mortar:    w('60 mm mortar', 'indirect', { range: 256, minRange: 45, rof: 0.35, burst: 3, mag: 3, reload: 9, acc: 0.5, dmg: 110, pen: 12, supp: 32, sound: 220, blast: 6.5, speed: 55, ammo: 30 }),
  frag:      w('Frag grenade', 'thrown', { range: 28, minRange: 5, rof: 0.2, mag: 1, reload: 4, acc: 0.6, dmg: 120, pen: 8, supp: 35, sound: 200, blast: 5, speed: 16, ammo: 2 }),
  smokeg:    w('Smoke grenade', 'thrown', { range: 35, rof: 0.2, mag: 1, reload: 4, acc: 0.8, dmg: 0, supp: 0, sound: 40, blast: 0, speed: 16, ammo: 2 }),
  smokeshell:w('Smoke round', 'indirect', { range: 256, minRange: 30, rof: 0.35, burst: 3, mag: 3, reload: 9, acc: 0.6, dmg: 0, supp: 0, sound: 200, speed: 55, ammo: 9 }),
  charge:    w('Demolition charge', 'thrown', { range: 4, rof: 0.1, mag: 1, reload: 8, acc: 1, dmg: 140, pen: 200, supp: 50, sound: 320, blast: 4.5, speed: 6, ammo: 3 }),
  // New ones go at the end: a recording stores the place of a weapon in this list.
  aagun:     w('35 mm anti-aircraft gun', 'bullet', { range: 230, rof: 14, burst: 14, mag: 140, reload: 9, acc: 0.1, dmg: 125, pen: 34, supp: 24, sound: 320, ammo: 840 }),
  // From the air, see src/tactical/air.js. rocket_heavy comes from off the map: kind 'salvo' is never held by anybody.
  heli_cannon: w('Helicopter cannon', 'bullet', { range: 150, rof: 9, burst: 9, mag: 300, reload: 1, acc: 0.2, dmg: 95, pen: 48, supp: 24, sound: 340, ammo: 300 }),
  heli_rocket: w('Helicopter rockets', 'rocket', { range: 170, minRange: 20, rof: 1, burst: 2, mag: 8, reload: 1, acc: 0.22, dmg: 95, pen: 220, supp: 42, sound: 300, blast: 4.5, speed: 140, ammo: 8 }),
  rocket_heavy: w('Heavy rockets', 'salvo', { range: 0, rof: 4, burst: 24, mag: 24, reload: 0, acc: 0, dmg: 200, pen: 40, supp: 58, sound: 400, blast: 9, speed: 0, ammo: 24 }),
};
