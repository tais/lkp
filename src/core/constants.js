// Shared constants. Units: metres, seconds, radians (0 = east, positive = clockwise because y points down).
export const TICK = 0.1;            // battle simulation step, seconds
export const MAP_W = 256;           // size of a small battlefield: 1 tile = 1 metre. A running battle has its own: map.w and map.h
export const MAP_H = 192;
export const M_PER_WU = 40;         // metres of battlefield per world unit
export const WORLD_W = 4000;        // world units: the size of a small map, and of every save without a size.
export const WORLD_H = 2400;        // A running campaign has its own: world.w and world.h (MAP_SIZES in world/worldgen.js).
export const WORLD_HOURS_PER_SEC = 1 / 20; // 1x speed: 20 s of play = 1 hour on the world clock
export const MAX_GROUP_SQUADS = 10; // squads in one battlegroup
export const MAX_FIELDED = 10;      // squads one side may have on a small battlefield at once
export const BATTLE_TIME_LIMIT = 15 * 60;
// The three battlefields. spec.field is one of these objects, chosen when the battle starts and never changed after that. Without it a battle is small.
// w and h in metres, squads a side at once, places to take, and the time limit in minutes.
export const FIELDS = {
  small: { size: 'small', w: MAP_W, h: MAP_H, squads: MAX_FIELDED, goals: 3, minutes: 15 },
  normal: { size: 'normal', w: 336, h: 252, squads: 16, goals: 4, minutes: 20 },
  large: { size: 'large', w: 416, h: 312, squads: 20, goals: 5, minutes: 25 },
};
// Whatever a save or a tool gives us (an object, a name, nothing) becomes one of the three.
export const fieldOf = f => (f && (Object.hasOwn(FIELDS, f) ? FIELDS[f] : Object.values(FIELDS).find(q => q.w === f.w && q.h === f.h))) || FIELDS.small;
export const SIDES = ['blue', 'red']; // blue = the player
export const other = side => (side === 'blue' ? 'red' : 'blue');
// What the player's hand is on: the chosen task force on the map, its route, its row in every list, its squads in battle. Nothing else is this yellow.
export const SELECTED = '#ffd75e';
// Task forces are told apart by these, group.color is the index. None of them comes near the yellow above, the red of the enemy, the amber of
// warnings or the pencil blue of a joint attack. They carry white signs, and stand on paper as well as on the dark panels.
export const GROUP_COLORS = ['#14857c', '#9368d2', '#85a22c', '#a63c79', '#96602d', '#34529a', '#949ca1', '#2c6a43'];
export const groupColor = g => GROUP_COLORS[((g && g.color) | 0) % GROUP_COLORS.length] || GROUP_COLORS[0];
