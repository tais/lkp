// Tile table. Index into TILES with the ids in T.
// inf/veh: movement cost multiplier (Infinity = impassable). opacity: sight blocked per metre (0..1).
// cover: protection 0..1 from small arms. conceal: 0..1 harder to spot when inside.
// solid: stops bullets. hp: 0 = indestructible. to: tile id it becomes when destroyed.
// low: cover you shoot over (does not block sight). crush: a tracked vehicle flattens it into `to`.
export const T = {
  GRASS: 0, DIRT: 1, ROAD: 2, PAVEMENT: 3, FLOOR: 4, CROPS: 5, BUSH: 6, TREE: 7, WALL: 8, WINDOW: 9, DOOR: 10,
  LOWWALL: 11, HEDGE: 12, RUBBLE: 13, WATER: 14, SANDBAG: 15, CRATER: 16, WRECK: 17, CONTAINER: 18, FENCE: 19,
  SAND: 20, CONCRETE: 21, BRIDGE: 22, BREACH: 23, TEETH: 24, TRENCH: 25,
};
const X = Infinity;
const t = (name, inf, veh, opacity, cover, conceal, extra = {}) => ({ name, inf, veh, opacity, cover, conceal, solid: false, low: false, crush: false, hp: 0, to: 0, ...extra });
export const TILES = [
  t('grass', 1.1, 1.3, 0, 0.05, 0.10),
  t('dirt', 1.05, 1.2, 0, 0.03, 0.03),
  t('road', 1, 1, 0, 0, 0),
  t('pavement', 1, 1.05, 0, 0, 0),
  t('floor', 1.05, X, 0, 0.10, 0.25),
  t('crops', 1.35, 1.4, 0.035, 0.05, 0.45),
  t('bush', 1.8, 1.8, 0.28, 0.10, 0.60, { hp: 30, to: T.GRASS, crush: true }),
  t('tree', 1.6, X, 0.20, 0.45, 0.45, { hp: 220, to: T.BUSH }),
  t('wall', X, X, 1, 0.92, 0, { solid: true, hp: 260, to: T.RUBBLE }),
  t('window', 4, X, 0.06, 0.72, 0.50, { hp: 90, to: T.BREACH }),
  t('door', 1.3, X, 0.10, 0.35, 0.35, { hp: 60, to: T.BREACH }),
  t('low wall', 2.4, X, 0, 0.60, 0.25, { low: true, hp: 110, to: T.RUBBLE, crush: true }),
  t('hedge', 2.8, 3, 0.45, 0.25, 0.65, { hp: 60, to: T.DIRT, crush: true }),
  t('rubble', 1.7, 2.6, 0, 0.62, 0.40, { low: true }),
  t('water', X, X, 0, 0, 0),
  t('sandbags', 2, X, 0, 0.75, 0.35, { low: true, hp: 150, to: T.DIRT, crush: true }),
  t('crater', 1.4, 1.8, 0, 0.55, 0.35, { low: true }),
  t('wreck', X, X, 0.7, 0.80, 0.2, { solid: true }),
  t('container', X, X, 1, 0.92, 0, { solid: true, hp: 500, to: T.WRECK }),
  t('fence', 3.2, 1.6, 0.02, 0, 0.02, { hp: 20, to: T.DIRT, crush: true }),
  t('sand', 1.3, 1.5, 0, 0.05, 0.02),
  t('concrete', 1, 1, 0, 0, 0),
  t('bridge', 1, 1, 0, 0, 0),
  t('breach', 1.5, X, 0.02, 0.50, 0.30),
  t('tank obstacle', 1.9, X, 0, 0.55, 0.12, { low: true, hp: 420, to: T.RUBBLE }),
  t('trench', 1.25, 2.4, 0, 0.88, 0.62, { low: true }),
];
