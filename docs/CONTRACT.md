# Module contracts

Read `docs/DESIGN.md` first. This file is binding: names, shapes and signatures here are what the other
modules rely on. You may add extra fields and helpers, never rename or drop one listed here.

## Ground rules

- Plain JavaScript ES modules with explicit `.js` import paths. No dependencies, no build step, no TypeScript.
- `src/core`, `src/data`, `src/tactical`, `src/world` run in Node **and** the browser: no DOM, no `window`,
  no `Math.random`, no `Date`. Randomness comes from an `RNG` (`src/core/rng.js`) so a seed replays exactly.
- `src/render`, `src/ui`, `src/audio`, `src/main.js` are browser only, and only *read* simulation state. They
  change it solely through `battle.command()` and `world.command()`.
- Metres, seconds, radians, y down, 0 = east. Sides are `'blue'` (player) and `'red'`.
- Existing foundation, do not modify without a strong reason: `src/core/*`, `src/data/*`, `src/tactical/map.js`.
- Each module owns its own files. Never edit another module's files; if you need a change there, report it.
- Tests: `node --test`, files in `test/<module>.test.js`.
- Speed: a battle with 10 squads a side must step in under 2 ms on average in Node; three battles may run at once.
- User-facing text is short, plain English, sentence case, no em dashes, no emoji.

- Built for a future server: simulation state is plain data (objects, arrays, Sets, typed arrays; no closures or
  DOM references stored in it), it changes only through commands and `step()`, and `battle.log` records every
  accepted command as `{ tick, side, by, cmd }`. Replaying the same spec and log must give an identical battle.
  `command(side, cmd)` reads an optional `cmd.by` (default `'p1'`; the AI uses `'ai'`). Squads have `owner` (default `'p1'`).

## Shapes

### RosterSquad (persistent, plain JSON)
```
{ id:'s12', type:'rifle' (key of UNIT_TYPES), name:'Viper 2', side,
  soldiers:[{ id, name:'Lena Vogel', rank:0..4, xp:0..1, kills, battles, status:'ok'|'wounded'|'dead' }],
  vehicle: null | { hp:0..1, immobile:false },   // vehicles also list their crew in soldiers
  kits:['plates', ...], battles:0, kills:0,
  supply?:0..1 }   // only on the copies handed to a battle: the supply of the group the squad arrived with
```
`src/world/roster.js` (already written, do not modify) exports `makeSquad(rng, side, type, name?) -> RosterSquad`, `squadStrength(sq) -> 0..1`,
`squadValue(sq) -> points`, `makeCallsign(rng, side, used:Set) -> string`.

### BattleSpec
```
{ id, seed, territoryId, name:'Karford', kind:'urban|village|industrial|farmland|airfield', biome:'temperate|arid|boreal',
  attacker:'blue'|'red', entry:{ blue:'west'|'east'|'north'|'south', red:... },
  forces:{ blue:[RosterSquad], red:[RosterSquad] }, field?: one of FIELDS (small without it),
  supply:{ blue:0..1, red:0..1 }, hour:0..24, links:[{edge, territoryId}],
  difficulty?:'easy'|'normal'|'hard', works?:0..3, fire?:{ blue:Fire, red:Fire } }   // see "Round three"
```

### Battle (`src/tactical/battle.js`, class `Battle`)
```
new Battle(spec, { map? })     // builds the map with generateMap unless one is given; phase 'deploy'
battle.step()                  // advance exactly TICK. No effect unless phase === 'live'
battle.command(side, cmd) -> { ok, reason? }
battle.reinforce(side, rosterSquads, edge)
battle.setFire(side, fire, points)      // guns came within reach or left, told by the world
battle.drainEvents() -> Event[]   // called once per frame by main; shared with effects, audio, ui
battle.squad(id) battle.soldier(id) battle.vehicle(id) battle.squadsOf(side)
battle.visible[side]           // Set of enemy soldier and vehicle ids that side sees clearly right now
battle.result                  // null until phase === 'over'
battle.recorder                // see replay
battle.spec battle.map battle.time battle.phase ('deploy'|'live'|'over') battle.rng
battle.squads battle.soldiers battle.vehicles battle.projectiles battle.drones   // arrays
battle.objectives  [{ id, name, x, y, r, owner:side|null, progress:-1..1 }]      // +1 fully blue, -1 fully red
battle.sides[side] { contacts:[Contact], support:points, pendingSupport:[{kind,x,y,eta}], forceMorale:0..100,
                     delegated:bool, casualties, holdTimer }
```
### Squad (in battle)
```
{ id, rosterId, roster, side, type, def (UNIT_TYPES entry), kind:'infantry'|'vehicle', name,
  soldierIds:[], vehicleId:null|id, leaderId, x, y (centre), facing,
  order: { type:'move'|'fast'|'sneak'|'fire'|'smoke'|'defend'|'ambush'|'hold'|'retreat', x, y, contactId?, facing?, path?:[{x,y}], goCode?:'A'|null, issuedAt },
  queue:[order], waiting:bool (held for a go-code),
  status:{ key:'ready'|'moving'|'firing'|'pinned'|'shaken'|'refusing'|'broken'|'waiting'|'reloading'|'out'|'destroyed', text:'Pinned: machine gun, from the church' },
  morale:0..100, suppression:0..100, ammo:0..1, fatigue:0..100, active:bool (false when dead, routed off map or surrendered) }
```
### Soldier
```
{ id, squadId, side, name, rank, xp, x, y, facing, stance:'stand'|'crouch'|'prone',
  state:'ok'|'pinned'|'panicked'|'broken'|'surrendered'|'down'|'dead'|'gone',   // down = badly wounded; gone = left the map
  health:0..100, suppression:0..100, morale:0..100, fatigue:0..100,
  weapon:{ key, mag, ammo, reload (seconds left), cool }, frags, smokes, charges,
  moving:bool, firingUntil:time, targetId, kills, crew:bool (inside a vehicle: not drawn, not targetable),
  up:0..4 }   // the floor he is on, 0 the ground
```
### Vehicle
```
{ id, squadId, side, type, x, y, heading, turret (absolute angle), speed, hp, maxHp,
  state:'ok'|'immobile'|'abandoned'|'destroyed', weapons:[{ key, mag, ammo, reload, cool }], reactive:bool, firingUntil, targetId }
```
### Projectile / Drone
`{ id, weapon, side, x, y, z (height, for arcs), tx, ty, vx, vy, heading, kind }`, `{ id, squadId|null, side, x, y, tx, ty, hp }`

### Contact (what a side believes; the ONLY enemy data UI and AI may use beyond `battle.visible`)
```
{ id, side (who believes it), kind:'infantry'|'mg'|'sniper'|'at'|'mortar'|'vehicle'|'tank'|'unknown', count:estimated men,
  x, y, error:metres of uncertainty, confidence:0..1, firstSeen, lastSeen, visible:bool, sourceSquadId, heard:bool (sound only),
  _truth:{ squadId|null }  // null = never existed. Only sim, recorder and debrief may read keys starting with _
}
```

## Commands (`battle.command(side, cmd)`)
```
{ type:'order', squadIds, order:'move'|'fast'|'sneak'|'fire'|'smoke'|'defend'|'ambush'|'hold', x, y, contactId?, facing?, queue?:bool, goCode?:'A' }
{ type:'go', code:'A' }            { type:'cancel', squadIds }
{ type:'support', kind, x, y }     { type:'deploy', squadId, x, y }   // deploy phase, inside own zone
{ type:'begin' }                   { type:'withdraw' }                { type:'delegate', on:bool }
{ type:'floor', squadIds, up:bool }                                   { type:'cheat', what:'support', on:bool }
```
An order may be accepted and still fail in execution: shaken squads delay or refuse, and say so by radio.

## Events (plain objects, `t` is the type, `time` is set)
`vis` = the player (blue) can see it; when false the UI must not reveal position, only audio may play (muffled).
```
shot {x,y,tx,ty,weapon,side,vis}      explosion {x,y,r,kind:'he'|'frag'|'rocket'|'charge'|'bomb'|'vehicle',vis}
launch {x,y,tx,ty,weapon,side,vis}    impact {x,y,vis}   ricochet {x,y,vis}
casualty {soldierId,side,x,y,fatal,vis}   wreck {vehicleId,x,y,vis}   tile {x,y,vis}   smoke {x,y,r,vis}
radio {side,squadId|null,text,tone:'info'|'contact'|'warn'|'bad'|'good',x?,y?}
objective {id,owner}   support {side,kind,x,y,eta}   reinforce {side,count,edge}   over {result}
```

## Result
```
{ winner:side, reason:'objectives'|'collapse'|'withdraw'|'time'|'destroyed', duration, territoryId,
  survivors:{ blue:[RosterSquad], red:[RosterSquad] },   // updated copies: deaths, wounds, xp, kills, vehicle hp
  stats:{ blue:{killed,wounded,shots,vehiclesLost}, red:{...} } }
```

## Module files and exports

**Terrain** (`src/tactical/mapgen.js`, `src/tactical/path.js`)
```
generateMap(spec) -> BattleMap    // uses spec.seed, kind, biome, links
findPath(map, x0,y0,x1,y1, { mode:'inf'|'veh', width?, avoid?:(x,y)=>extraCost, maxNodes? }) -> [{x,y}]|null   // smoothed waypoints
nearestOpen(map, x, y, mode, r=12) -> {x,y}|null
findCover(map, x, y, { radius=12, threat?:{x,y}, count=1, taken?:[{x,y}] }) -> [{x,y,score}]   // distinct standing spots, best first
```
**Simulation** (`src/tactical/battle.js`, `movement.js`, `combat.js`, `morale.js`)
```
battle.js:   class Battle
movement.js: stepMovement(battle, dt), planOrder(battle, squad)
combat.js:   stepCombat(battle, dt), explode(battle, {x,y,r,dmg,pen,supp,kind,side,shooterId}), stepProjectiles(battle, dt)
morale.js:   stepMorale(battle, dt), suppress(battle, soldier, amount, cause:{x,y,weapon,squadId}), describeCause(battle, squad) -> text
```
**Intel and AI** (`src/tactical/intel.js`, `ai.js`, `replay.js`)
```
intel.js:  initIntel(battle), stepIntel(battle, dt), noteSound(battle, {x,y,side,radius,weapon}),
           spotChance(battle, observer, target) -> 0..1, describePlace(battle, x, y) -> 'the church' | 'the north road'
ai.js:     createCommander(battle, side) -> { step(dt) }     // issues battle.command calls, reads only its own contacts/visible
replay.js: class Recorder { constructor(battle); capture(); frames; duration }   // two frames a second, compact
           sampleReplay(recorder, time) -> { time, soldiers:[{id,side,x,y,facing,stance,state,crew}], vehicles:[...], contacts:[...blue beliefs], shots:[{x,y,tx,ty,side}], explosions:[...] }
           debrief(battle) -> [{ time, title, detail, x, y, kind:'ghost'|'wrong'|'stale'|'missed'|'loss'|'turning' }]   // 3 to 7, chronological
```
`Battle` calls: `initIntel` in the constructor, and each step in order: commanders, movement, combat, projectiles,
morale, intel, objectives and end checks, recorder.

**World** (`src/world/worldgen.js`, `world.js`, `strategicAI.js`, `roster.js`)
```
createWorld(seed) -> World            World.fromJSON(obj)     world.toJSON()
world.step(dtSeconds)                 // advances the world clock by dtSeconds * WORLD_HOURS_PER_SEC
world.command(side, cmd) -> { ok, reason? }
world.drainEvents() -> [{ t:'move'|'arrive'|'battle'|'reinforce'|'fire'|'capture'|'income'|'attrition'|'recruit'|'works'|'danger'|'headline'|'win', text, territoryId?, side?, groupId?, spec?, edge?, squads? }]
world.applyResult(result)             // after a battle: rosters, owner, retreat of the loser, xp
world.landAt(x, y) -> elevation -1..1 (below 0 = sea), world.biomeAt(x, y) -> string   // pure functions of the seed
world.time (hours) world.seed world.over (null | {winner})
world.sides[side] { points, income, capitalId }
world.territories [{ id, name, x, y, kind, biome, owner:side|null, income, neighbors:[id], capital:bool, supplied:bool, battleId:null|id, seed, polygon:[[x,y]...] }]
world.links [{ a, b, points:[[x,y]...] }]          // roads between territories, curved, on land where possible, sea:bool for ferries
world.groups [{ id, side, name, territoryId, move:null|{ from, to, progress:0..1, path:[id] }, squads:[RosterSquad], supply:0..1, inBattle:bool, x, y }]
world.enemyReports [{ id, groupId?, territoryId, x, y, strength:'light'|'medium'|'heavy'|'unknown', age:hours }]   // what blue knows about red groups
commands: { type:'move', groupId, to } | { type:'halt', groupId } | { type:'recruit', territoryId, unit } | { type:'replace', groupId } (refill losses)
          | { type:'kit', squadId, kit } | { type:'transfer', squadId, toGroupId|null } | { type:'disband', squadId } | { type:'split', groupId, squadIds }
          | { type:'fortify', territoryId }
```
Battle event: `{ t:'battle', territoryId, spec }`. Reinforce event: `{ t:'reinforce', territoryId, side, squads, edge, groupId }`.
World coordinates run 0..WORLD_W, 0..WORLD_H. Map edges follow the direction of the link on the world map.

**Rendering** (`src/render/`)
```
camera.js:     class Camera { x, y, zoom (px per world unit), w, h; toScreen(wx,wy), toWorld(sx,sy), zoomAt(sx,sy,factor), pan(dxPx,dyPx), flyTo({x,y,zoom}, seconds), update(dt), minZoom, maxZoom }
               battleTransform(camera, territory) -> { ox, oy, scale }    // screen = ox + metres*scale; site centre = territory x,y
               layerAlphas(camera) -> { world, region, battle }           // 0..1 crossfades by zoom
worldView.js:  class WorldView { constructor(world); draw(ctx, camera, world, view); pick(sx, sy, camera, world) -> {kind:'group'|'territory'|'battle', id}|null }
regionView.js: class RegionView { draw(ctx, camera, world, territory, battleMap|null, alpha) }
battleView.js: class BattleView { constructor(battle); draw(ctx, xf, view, dt); drawReplay(ctx, xf, sample, { enemies:bool=true, spot:contact|id|{x,y}|null }); pick(mx, my) -> {kind:'squad'|'contact'|'objective', id}|null; dispose() }
effects.js:    class Effects { consume(events, battle); update(dt); draw(ctx, xf, layer:'ground'|'air') }
pencil.js:     pencilLine(ctx, pts, opts), pencilCircle(ctx, x, y, r, opts), pencilText(ctx, text, x, y, opts)   // seeded wobble, stable between frames
```
`view` (owned by main, passed around): `{ selected:Set squadIds, hoverSquad, hoverContact, armed:order|null, drag:null|{x0,y0,x1,y1}(screen), mouse:{sx,sy}, selectedGroup, selectedTerritory, planning:bool, time (real seconds), dpr }`

**UI and audio** (`src/ui/`, `src/audio/audio.js`, `index.html`, `style.css`)
```
ui.js:    class UI { constructor(root, actions); update(state); radio(entries); toast(text, tone); showDebrief({battle,result,moments}, onClose); showTitle(opts); showEnd(result) }
input.js: class Input { constructor(canvas, handlers) }   // turns mouse, wheel, trackpad pinch and keys into handler calls
audio.js: class GameAudio { unlock(); setMuted(bool); consume(events, { battle, camera, territory, focused:bool }); ui(name); update(dt) }   // all synthesised with WebAudio
```
`state` for `ui.update`: `{ mode:'world'|'region'|'battle', world, battle:null|Battle, battles:[Battle], territory, view, speed, paused, muted, clockText }`.
`actions` (functions the UI calls): `order(type), cancel(), go(), toggleGoCode(), support(kind), begin(), withdraw(), delegate(on), select(squadId, add), focusSquad(id), focusBattle(id), takeBattle(id), focusSpot(x, y), focusTerritory(id), zoomOut(), setSpeed(n), togglePause(), toggleMute(), worldCommand(cmd), newGame(seed), continueGame(), replay({seek, play, truth, belief, close})`.

## Agreed after the first build

- `BattleView.pick()` can return `{ kind:'contact', id:null }`: an enemy in plain sight that nobody has reported yet. With `at: { x, y }` the mouse is on the plate of his team, and that is where the men are: fire there and not at the mouse.
  Callers treat it as "fire at this spot".
- `new BattleView(battle)` must be created together with the battle: it copies the opening tiles, so damage nobody saw
  stays hidden and the replay can show the ground of any moment. `battle.map` tile changes after that are recorded.
- `replay.js` also exports `changesBy(rec, time)`, `groundAfter(rec, n, out)` and `drives(rec)` for that purpose.
- `squad.settled` is true once a defend or ambush order has been carried out and the men are in place.
- Squads handed to a battle carry `supply`, the supply of the group they came with. Without it the side's average counts.
- The defender's `sides[side].zone` covers the ground around its objectives, not only the map edge.
- `ui.update(state)` also gets `ended`, `replay`, `started`, `timeLimit` and `waiting` (finished battles whose debrief
  is still unread: `[{ territoryId, name, winner }]`). Extra actions: `openDebrief(territoryId)`, `selectGroup(id)`,
  `setEdgePan(on)`.
- The world clock runs at 0.4 of normal pace while the player commands a battle, and stands still while deploying.
- `contact.visible` is true for at most one contact per enemy squad. `clear` entries in `battle.intel.log` have
  `said`: only all-clears that were spoken on the radio count in the debrief.
- `replay.js` and the debrief compare what the radio was last told with what was true, so `contact._was` is the last
  spoken report.
- Extra state added while tuning: `side.beatenAt`, `vehicle.startHp`, `vehicle.leaveTries`, `vehicle.backing`,
  `squad.balk = { until, count }` (a refusal that stands when the player clicks again). `killCause.weapon` can be null.
- Orders to a broken squad are answered but not logged, and change nothing a replay could miss.
- `ui.margins()` gives the screen edges that panels cover in a battle. `Game.frameBattle()` uses it so the player's own
  men, or his deployment zone, never start behind a panel.

## Round two: agreed between the parts

Everything here is an addition. Until the other side has shipped its half, read new fields defensively (`x?.y ?? fallback`).

### Simulation
- `squad.number` (1, 2, 3 ...): given on arrival, per side, never changes during the battle. At the start they run on per task force. Reinforcements take the next
  number; above ten, a newcomer may reuse the number of a team that is gone. Keys `1` to `0` and the squad list use it.
- `squad.facing` while settled is the direction the squad as a whole covers, not the way its leader happens to look.
- `order` commands with `facing` are kept: the squad covers that way until an enemy is actually in sight.
- Orders are accepted in the `deploy` phase (as they already were), start after `begin`, and stay when a squad is placed again.
- When a `fire` or `smoke` order given to a settled defend or ambush squad ends, the squad returns to that order, place and facing
  (`squad.post` holds them meanwhile). Any other order, and Stop, drops the post.
- `order.hull` (`'tank'|'vehicle'`): a fire order at armour. Only weapons that hurt it fire. `squad.note` is a line the status shows instead of
  "Ready" while a team waits for something. `squad.gaveUp`: the last fire order found no shot; the status says so until the next order.
- The defender's `sides[side].zone` has `spots: [{ x, y, r }]`: circles round those of his places that stick out of the rectangle. `deploy`
  accepts them and `BattleView` draws them. The lieutenant starts garrisons there unless the place is within 78 m of the attacker's zone. The attacker's zone has none, so read `zone.spots || []`.
- `battle.sides[side].withdrawing` (bool, existing) and event `{ t:'withdraw', side }` when a side starts to leave. Blue also hears
  it on the radio when red leaves ("They are pulling out"). The battle then ends soon after the last contact.
- `battle.strikes` (existing: shells and bombs still in the air). Event `{ t:'incoming', side, kind, x, y, eta, vis:true }` 4 to 5 s before
  the first shell of an artillery or air strike lands, for BOTH sides' strikes, x and y rounded to a 16 m grid. Teams of
  either side that are near, not in contact and not told to hold fast run for cover by themselves; one of them says so by radio.
- `shot` events with `vis:false` can carry `felt:true` and `dir` (radians, the direction the round flies): a round from somebody blue cannot see that
  lands where blue can see. Draw only the landing and the last metres. `dir` has a fixed offset per firing squad that
  changes slowly, so it hints and never gives a bearing. `x`, `y` must still not be shown.
- `Effects.warnings` holds the announced strikes of the enemy until they land; `BattleView` draws them as `incoming`. Our own are in the support
  circles already. `battleHour(spec, time)` in `terrain.js` gives the hour that lights a battle.
- `Battle.rerun(spec, log, tick) -> { battle, run(maxTicks) -> ticks left }`: rebuilds a battle in slices. `log` may leave out the
  entries with `by:'ai'`. When it returns 0 the battle is exactly where it was; compare `battle.rng.s` to be sure.
- `replaceCost`, prices and kits: `src/data/units.js` is the only place with prices.
- `Recorder` shots carry the weapon key, so `sampleReplay().shots` entries have `weapon`; explosions have `kind` and `r`.
- `debrief()` moments may have kind `'contact'` ("First report") besides the existing kinds.

### World
- `createWorld(seed, { level } = {})`, `world.level: 'easy'|'normal'|'hard'` (default `'normal'`, saved). `LEVELS` exported from `world.js`:
  `{ easy:{ name, desc }, normal:{...}, hard:{...} }`, honest one-line terms for the title screen. `spec.difficulty` = level.
- `world.standing() -> { blue, red, free, need, hours, countdown: null | { side, left (hours), paused:bool } }`.
  The countdown stands still while a town of the leading side is under attack by the other side and losing it would break the hold.
- `world.threats() -> [{ territoryId, name, capital:bool, progress:0..1, defended:false }]`: blue towns being taken right now.
  Event `{ t:'danger', territoryId, capital, tone:'bad', text }` when the taking of a blue town starts, and when a column is seen
  marching on the blue capital or on a blue town nobody defends (at most once per column and town).
- `world.applyResult(result) -> { ok:true, change }` with `change = { territoryId, name, winner, held:bool (blue holds it now), ownerBefore, ownerAfter,
  income:{ before, after }, retreats:[{ groupId, name, to:name|null }] (blue groups that fall back; null = destroyed), veterans:[{ squad, name, rank }] (blue promotions),
  losses:{ men, captured, wounded, squads, vehicles } (blue, `men` counts the captured too), replaceCost, earned (points),
  promoted (all of them; `veterans` lists corporals and up), teams:[{ squad, level:'veteran'|'elite' }] }`. Plain data, safe to save.
- `{ type:'replace', groupId }` also treats the wounded, for a lower price per man. `world.replaceCost(groupId)` includes them;
  `world.replaceBill(groupId) -> { men, wounded, repairs, cost, treated, hours }` for the tooltip. `treated` are paid for and on their way back.
- `world.relief(territoryId) -> { group, hours } | null`: the blue group that can be there first. Reports also carry `known` and `from`,
  territories `takenAt`.
- `{ type:'recruit', territoryId, unit, groupId? , newGroup?:true }` (both existing). `{ type:'kit', groupId, kit }` fits every squad in the group that can carry
  it and has not got it; `world.kitCost(groupId, kit) -> { squads, cost }`.
- `World.fromJSON` throws a clear error when lists or unit types are missing. Older saves without `level` load as `'normal'`.

### Conductor (`src/game.js`), what it hands to the others
- `view.cue`: null or `{ kind:'fire'|'move', contactId|null, x, y }` (metres): what a right click would do now. Only with squads selected and nothing armed.
- `view.aim`: null or `{ order:'defend'|'ambush', x, y, facing }`: while the player drags to choose a direction. A plain click leaves `facing` out.
- `view.posts`: null or whom a click would send where, for the marks at the mouse. `view.hid`: Set of our squads that carry the sign of a hidden squad. See "Where your men will end up".
- `view.fightState`: `{ [territoryId]: 'plan' | 'fight' | 'led' | 'won' | 'lost' }`, from `battleState()` in `src/ui/format.js`. The tabs and the signs on the map take their colour from it.
- `view.planLeft`: `{ [territoryId]: seconds }`, real seconds until the lieutenant starts a battle still waiting for a plan. Only while he counts,
  see "The card" in round three.
- `ui.update(state)` additions: `level`, `standing` (from `world.standing()`), `threats` (from `world.threats()`), `planLeft`, `volume` (0..1), `menuOpen`,
  `tips` (bool), `restoring` (null or `{ name, done:0..1 }`).
- `ui.showTitle({ canContinue, seed, saved: null | { day, held, level, seed, battles:[name] }, previous: null | same shape, level })`.
- `ui.showDebrief({ battle, result, moments, territory, change }, onClose)`.
- `ui.showRestoring({ name, done } | null)`.
- `ui.worldMargins() -> { left, right, top, bottom }` in px: what the panels cover on the world map (the group card counted when open).
- New actions: `menu(open?)`, `toTitle()`, `setVolume(v)`, `setTips(on)`, `newGame(seed, level)`, `undoNewGame()`, `replaceLosses()` no longer needed: use `worldCommand`.
- `view.covers`: `[[x, y, w, h]]` in px, the panels over a battle (from `ui.covers`), so that nothing is drawn under them. `ui.debriefMargins()
  -> { left, bottom }` does the same for the debrief.
- `src/save.js` writes and reads saves. A battle is kept as its spec, the commands and the tick, and is fought again with `Battle.rerun` on Continue.
  Raise `RULES` there whenever battles play out differently, so old ones are not run for nothing. Call `drainEvents()` after every slice.
- Finished battles: every one is offered in `waiting` (`{ territoryId, name, winner, change }`); it opens by itself only when the player was watching
  (`loud` on the record in `game.debriefs`). The last three others are kept.
- `audio`: `setVolume(0..1)`, `ui(name)` with at least `select, order, go, alert, deny, tick`, `sting('won'|'lost')`,
  `consume(events, { battle, camera, territory, focused, replay?:bool })`, `update(dt, { battle, camera, territory, world, mode, paused, replay } = {})`.
- Camera on the world map: the home view keeps every town clear of the panels.

## Round three: the merge (floors, field works, artillery, support sectors, cards, cheats)

Two versions became one here. Where an earlier chapter says something else, this one is right.

### Simulation
- **Floors** (`src/tactical/height.js`). A soldier has `up`, 0 is the ground. All floors share the flat map. Wherever somebody looks or shoots use
  `losBetween`, `stopBetween` (two people), `losTo`, `stopTo` (a spot on the ground), `coverFrom`, `aimAt`, and `bears(map, soldier, x, y)` from
  `movement.js` instead of `canBear`. `map.los`, `map.bulletStop` and `canBear` are for vehicles, for planning on empty ground and for the ground floor.
  `stairs()` runs before `moveSoldier`: who leaves the house comes down first, who dashes to another window stays on his floor, a squad with a
  `task` (shells coming in, a charge) comes down. Command `{ type:'floor', squadIds, up:bool }`: false keeps them by the door.
- The commander plans with floors too: his fire lines, the ground an objective can see, and what a reported machine gun in a tall house can see.
  Without that the defender won 65 of 100 equal battles, with it 59.
- A house with stairs is only called clear when somebody has been up them.
- **Field works** (`src/tactical/works.js`). `spec.works` 0 to 3, `map.works = { level, posts:[{ x, y, facing, kind, obj }], safe }`. Posts outside the
  defender's rectangle are in `zone.spots` as well, with `works:true` and a radius of 7 m: `deploy` puts a team on foot into that trench, facing the way it was
  dug. A post counts from 61 m away from the attacker's zone.
- **Artillery**. `spec.fire = { side: { guns:[{ squadId, groupId, name, territoryId, place }], fields } }`; without it nobody asks who fires. `battle.cannotCall(side, kind)`
  gives the reason or null. `battle.setFire(side, fire, points)` is in the log as `by:'world'`, type `'fire'`, like `'reinforce'`. Units with
  `offMap` are never fielded; a battle hands them back among the survivors.
- **Cheats in a battle** are commands: `{ type:'cheat', what:'support', on }` (999 points that never run out; off leaves 60 at most). Winning is
  `command('red', { type:'withdraw' })`. Never write into a running battle directly, or a saved one comes out differently.
- `Battle.rerun` feeds back everything in the log that is not `by:'ai'`: `reinforce`, `fire`, `floor` and `cheat` included.

### World
- **Support sectors.** `world.landing(id)`: `'base'` (the capital, everything), `'air'` (an airfield, people only), `'sea'` (a port, everything) or null. Ports follow from
  the map (`world.ports()`), they are not saved. `landingSites(side)`: those that work now, that is held, supplied and quiet. `canLand(id, unit)`. `recruit` refuses
  elsewhere, for both sides.
- **Batteries** are squads with `UNIT_TYPES.battery.offMap`. `gunsFor(id, side, kinds = ['guns'])`: those within `GUN_RANGE` (700 world units) that stand still and have a crew.
  `fireSupport(id, side) -> { guns, fields, ... }`, see "Round five: the campaign". `watchGuns()` looks at the running battles a few times an hour and sends
  `{ t:'fire', territoryId, side, fire }`, without text, for the engine only: it goes to `battle.setFire`. Every battery fires what stands beside it.
- **Field works.** `{ type:'fortify', territoryId }` needs an engineer team in the town and supplied, quiet ground of your own, and raises `territory.works.level` by one:
  see `WORKS` in `units.js` for price and hours. `worksLeft(id)` is Infinity when nobody is digging, `engineersAt(id, side)` counts who can. `digPace(n)`: 1 for one team, half more for each further one, up to `MOST_DIGGERS` (10). `seen` is what blue knows of
  works that are not his; the interface shows only that. A town that changes hands keeps its works one level lower.
- `LEVELS[level].guns` is the factor on the shells beside every enemy howitzer (2, 3 or 4 loads), and it is in the text of the level.
- A column on the road that is sent further on never turns round to take the same road once more.
- `world.fighters(group)`: squads that can fight. Groups of guns alone do not defend, attack or count as help in `relief()`, and carry no kits.
- `change.losses.guns`: batteries left behind after a battle. They are in `men` and `squads` too.
- `World.fromJSON` opens saves without `level`, `works`, `fire` or batteries. Works or guns that make no sense are dropped, the campaign goes on.

### Drawing
- Dug ground: old holes of `T.CRATER` become `terrain.pits` or `terrain.trenches`, the engineers' `T.TRENCH` becomes `terrain.ditches`, one smooth line.
- `BattleView.eyesight` is the light on what selected squads see (`sight.js`). `BattleView.sight()` is the line of fire of one squad, by height.
- Names of buildings stand at the foot of the roof once the number of floors is painted on it (`floors.js`, `FROM`).
- `src/render/arrivals.js`: arrows at the edge of the battlefield (`drawColumns`, which slide along the edge to keep off the name plates), rings round newcomers (`drawNewcomers`), shells and
  aircraft across the world map (`drawGuns`). Everything else that stands or travels on the world map is in `forceLayer.js` and `places.js`, notes over towns are in `notes.js`.

### The card, and battles that run without you (`src/game.js`, `src/ui/callout.js`)
- A fight in `game.fights` has `asked` (the card has been answered), `held` (the clock has stood still for it once), `auto` (it resolves itself), next to
  `commanded`, `explicit` and `lent`.
- A new battle puts a card at the bottom of the world map and the clock waits: `waitForAnswer()`, `heldBy`. Every answer goes through `answered(f)`, and so does going there.
  The clock waits once for each battle. Starting it yourself (`ownClock()`) is no answer, the card stays, but nothing waits any more.
- `counting(f)`: does the lieutenant count down? Not while the card asks. After "Later", and for a battle that starts while the player is inside another one, because he
  cannot see the card there. It takes 45 real seconds, shown in the tab and on the map (`view.planLeft`).
- `spectate(f)` and `autoResolve(f)` hand over to the lieutenant and begin. `runAuto()` gives all auto battles together 11 ms a frame, also while the world stands
  still. They run by the same rules, and only their scars are kept for the picture. A war that ends waits for them with its last screen.
- `ui.update(state)` additions: `calls` (`[{ kind:'ask'|'done'|'running', id, name, ... }]`, the most urgent first), `cheats` (the switches), `columns` and `helpers` (who is
  coming to this battle, who could come).
- New actions: `spectate(id)`, `autoResolve(id)`, `dismissCall(id)`, `cheat(name, on)`, `setFloor(squadId|null, up)`.
- After Continue the clock stands still when a battle was being fought. A battle with an unanswered card brings its card back, and answering it is enough.

### Cheats
- `src/ui/cheats.js` shows them, `game.cheat(name, on)` does them. The world is saved whole, so it may be changed directly. A battle is saved as its commands, so whatever helps
  in a battle must be a command as well. `reveal` only changes what is drawn (`game.revealed`).

### Mouse
- One rule for clicks, in `src/ui/input.js`: under 6 px, or under 14 px within 0.4 s, is a click. A hand that slipped had aimed when it pressed, so that is the
  place that counts. The drag is held back until it is certain.
- `onBoxMove(rect|null, press)` and `onBox(x0, y0, x1, y1, mods, press)` with `press = { x0, y0, x, y }`, the drag as it was made. A drag that is called off ends with
  `onBoxMove(null, null)` and no `onBox`. Box selection, the direction for Defend and Ambush, dragging a battlegroup and dragging the map all use it.

### Panels
- Between press and release (0.6 s at most) `ui.update` does not refresh the lists, so nothing moves away under the mouse.
- `src/ui/tidy.js`: every panel folds, cards close, `H` hides them all (`ui.tidy.bare`). `ui.margins()` and `ui.worldMargins().bare` take that into account. The world map finds a
  new place when panels are hidden or shown, unless the player has moved it, and never under a hand that is dragging.
- The coach (`src/ui/coach.js`) has three parts that are remembered separately: `lkp.guide` (world), `lkp.coach` (first battle), `lkp.after` (losses). The Tips switch starts all three again.

### Saves (`src/save.js`)
- Each battle also keeps `asked` and `auto`; the save keeps `cheats`, and per unread debrief `loud` and `card` (the numbers of a result card that has not been closed).
- A bare world without battles (the first released version) still opens. Its running battles start again from deployment, with a message.
- What must be in `battle.log` for a battle to come back: everything that did not come from the AI. That is why `reinforce`, `setFire`, floors and cheats all go through it.

### Tests that look at the clock
- They take the best of a few tries, and most measure time on the processor (`process.cpuUsage`), because other tests run at the same time. Keep it that way when you add one.

## Round four: the campaign rules (`src/world/`)

Written by the builder of the world. Plain data unless it says function. Everything counts for both sides, `side` defaults to `'blue'`.
Files: `world.js` (time, towns, battles, reports), `transports.js`, `together.js`, `guns.js`, `rules.js` (small shared things).

### New state
```
world.size 'small'|'normal'|'large', world.w, world.h, world.need (towns to hold)       // SIZES[size] = { name, towns, need, desc }
world.transports [{ id, side, by:'air'|'sea'|'road', siteId, groupId|null, newGroup:null|{ id, name, color, plan }, squads:[RosterSquad], men, jobs,
                    path:[territoryIds still ahead], from:id|null, at:id|null, progress:0..1 of this leg, left, total (hours), x, y, way:[[x,y]...]|null, waiting:null|text, seen }]
world.shellings  [{ id, side, territoryId, from:[territoryIds], guns:n, rockets:n of them, squadIds, left, total (hours) }]     // bombardments going on now. Where red ones come from (`from`) blue only knows as a direction
group.color 0..7    group.plan [type...]    group.autoRefill bool    group.training null | { left, total, squadIds, from (the step 1..4 of each of them when it began) }    group.alone true after "Do not wait"
group.move.wait absent, or { until (world time), withIds:[groupIds, the last one to arrive first], at: territoryId }    group.move.pace absent, or <1 while a column on the road slows down for the others
squad.restUntil (world time) for guns that have bombarded     territory.port bool (larger maps; ask world.landing())
```
- A transport in flight or at sea has `from` and `at` null and `way`, the line it follows (first point: edge of the map). On the road it has `from` and `path[0]`, waiting in a town `at`.
  Without `groupId` it brings a new task force: `newGroup` has the name and colour. Draw red ones only when `seen` is true: `world.transportsFor('blue')` gives exactly those.
- A waiting task force has `move` with progress 0 and stands in the town: it defends, eats and fires there. `world.isWaiting(group)`. `world.eta(id)` counts the waiting.
- Nobody waits when a battle runs at the target, when own men are there already, or when an empty town is known to be the goal of an enemy column as well. The first column of the war has `alone`.
  Whoever has another town of somebody else on his way arrives there together with the others as well (`joint(id)` works for that town too).
- A gun or helicopter squad never takes part in a battle itself (`offMap`). Helicopters (`air`) only fly from an airfield or the capital; the arrival line says so when they stand elsewhere.

### Commands
```
{ type:'raise', siteId, units:[type...], groupId?|null, name? } -> { ok, transportId, cost, hours, groupId|null, name }
{ type:'refill', groupId } -> { ok, spent, short (points missing for the rest) }          { type:'auto', groupId, on }          { type:'train', groupId }
{ type:'bombard', territoryId }          { type:'move', groupId | groupIds:[...], to, together?:true|false } -> { ok, hours, moved:[ids], failed:[{ groupId, name, reason }], waiting:[ids] }
```
### Questions (functions of the world)
```
canRaise(siteId, units, groupId?, side?) -> { ok, reason, cost, hours, by }       // the same answer the command gives, without buying
refillBill(groupId) -> { men, wounded, repairs, squads:[type...], cost, hours, siteId, sites:[{ siteId, units, hours }], treated, coming:{ men, squads }, block:null|reason }
trainBill(groupId) -> { squads, cost, hours, block:null|reason }
trainPlan(groupId) -> { squads, up:[word], more:[word] }   what the course brings, or the rest of the one that runs: squads that go up a step ('trained', 'veteran'), and with one more course
fireSupport(id, side) -> { guns, rockets, gunships, fields:n, airDefence:n }      // entries { squadId, groupId, name, territoryId, place, resting }
canBombard(territoryId, side, all) -> { ok, reason, cost, guns:[entries that would fire], hours, many, places, idle:{ rest, empty, busy } }   // three batteries at most, or with all (blue only): every one of the `many` that can, standing in `places`; `idle` counts the others in range; command { type:'bombard', territoryId, all }
canLand(siteId, unit), landing(siteId), landingSites(side)                        // a gunship needs an airfield or the capital
joint(territoryId, side) -> null | { territoryId, groupIds, hours (until all of them arrive), waiting:[groupIds] }     // a coordinated attack on this town
transportsFor(side)     incoming(groupId) -> [transport]     isWaiting(group)
```
### Events
`{ t:'transport', what:'landed'|'waiting'|'diverted'|'lost'|'seen', ... }`, `{ t:'bombard', side, territoryId, phase:'start'|'end', from (empty for red), edges }`, `{ t:'train', up:[{ squad, level }] }` (tone good: finished, warn: broken off, up: who is a step further). All with text and tone like the others; joining a task force stays `'recruit'`.

### What a battle gets
- `spec.forces[side]` holds everybody, already in fair order: the first ten are shared between the task forces that arrive together. Every squad copy has `groupId`, and `edge` when its task force comes in from another side
  than `spec.entry[side]`. `spec.columns = { blue:[{ groupId, name, edge }], red:[...] }`.
- `spec.shaken = { blue?:0..1, red?:0..1 }`, `spec.fire[side]` as from `fireSupport`. `result.fireLosses: [squadId]`: guns and helicopters lost, they leave the campaign. `change.losses.aircraft` counts them.
- A gun that has bombarded can still fire into a battle while it rests (`resting` in the entry), but with half its loads.
- `TRAINING` is the one place for hours, price, gain and top. `teach()` gives a share of it every tidy step (0.1 hour). The steps of experience are `XP_STEPS`, `XP_WORDS` and `xpStep(xp)` in `roster.js`, also for the interface.
  A save from before `from` was there, in the middle of a course, gets the hours it has done when it is loaded.
- `REACH` (world units) and `SHELLING`, `TRAINING`, `SIZES`, `LEVELS` are exported from `world.js`. Air defence next door reaches 600, not 350: towns lie 400 to 800 apart, with 350 it covered 0.1 town on average.
- Attacks on a town of nobody count as attacks too. `HOLD_TO_WIN` (11) is only right for the small map: use `standing().need`.

## Round four: the battle rules (`src/tactical/`, `src/data/units.js`, `src/data/weapons.js`)

Written by the builder of the battle. New unit types `rockets`, `gunship` (both `offMap`, the second also `air`) and `aa` (`airDefence`: its reach in metres). `SUPPORT` has `r` (metres it covers), `opening`
(may be planned before the battle) and `unit` (the type that has to be in range). New weapons stand at the end of `WEAPONS`: `aagun`, `heli_cannon`, `heli_rocket`, `rocket_heavy`.

### New state
```
battle.aircraft [{ id, side, kind:'gunship'|'jet', x, y, z (metres up), heading, speed, hp, maxHp, state:'in'|'on'|'out'|'falling', tx, ty (where it was sent), until (when it leaves), squadId|null, firingUntil }]
                 // x and y may lie outside the map while it comes in or leaves. Everybody sees and hears aircraft, so they may always be drawn, for both sides
battle.crashes  [{ x, y, heading, kind, side, time }]      // where aircraft came down
battle.sides[side].planned [{ kind, x, y }]                // opening fire, only during deployment, only for the attacker. The points are paid when it is planned and come back when it is taken back
battle.sides[side].zones [{ edge, x, y, w, h }]            // zones[0] is `zone`. More than one when task forces come in from several edges. battle.zoneOf(squad) is the one of that squad
squad.edge, squad.groupId                                  // the edge it came in by, and goes home by; its task force on the world map
contact.airDefence true                                    // a reported vehicle that is known to be air defence. contact.kind stays 'vehicle'
result.fireLosses [squadId]                                // rocket batteries never, helicopters that were shot down
```
### Commands
```
{ type:'support', kind, x, y }   also during deployment, for the attacker: 'artillery', 'smoke' and 'rockets' go to `planned` and land 3 to 8 s after Begin
{ type:'unplan', index }         takes one of them back      { type:'deploy', ... } keeps a squad inside battle.zoneOf(squad)
```
The enemy and the lieutenant plan theirs at the moment of Begin, so there is nothing to hide before that.
### Questions
```
battle.cannotCall(side, kind) -> null | reason        // now also: the salvo has been fired, the helicopters are in the air, are being refuelled, or were shot down
battle.hasSupport(side, kind) -> bool                 // is there anybody in this battle who fires it, now or a minute ago? For a short support bar
battle.airThreat(side) -> null | text                 // 'Their air defence is still working': what this side knows. A warning for air calls, not a refusal
```
### Events
```
{ t:'air', what:'in'|'hit'|'down'|'crash'|'out', id, side, kind, x, y, z, vis:true }        // comes in, is hit, starts to fall, hits the ground, leaves
{ t:'explosion', kind:'salvo' }  a heavy rocket      { t:'incoming', kind:'rockets' }      { t:'support', ..., opening:true }  planned fire that is on its way at Begin
{ t:'shot'|'launch', ..., z0?, z1? }   metres above the ground where the round starts and ends, when one of them is in the air
```
- `cmdv`, the armoured command vehicle (`aura` 45, on wheels). While it is in action artillery and rockets of its side come 3 s sooner and fall closer together: ask `battle.supportDelay(side, kind)` for the seconds on a button instead of
  `SUPPORT[kind].delay`, and `battle.directed(side)` whether one is at work. `def.aura` tells both command units from the rest.
- `SUPPORT[kind].short` is the name for a small button where the full one is too long: "Rockets", "Helicopter". `battle.stats[side].aircraftLost` exists once something was shot down.
- `squad.skyUntil` (battle time): the team is firing at aircraft. Its status says "Firing at aircraft".
- Reinforcements that arrive before Begin at another edge start there, in a zone of their own (`zones` grows). `spec.forces` squads keep the order of the world: the first ten are fielded, each at its own `edge`.
- `sampleReplay().aircraft` gives the aircraft of any moment: `[{ id, side, kind, x, y, z, heading, state }]`.
- `spec.shaken` and `spec.fire` as written by the world (above). Without `spec.fire` nobody asks who fires artillery, but rockets and helicopters are only there when a unit is.
- Raise `RULES` in `src/save.js`: battles play out differently.

## Round four: the map (`src/world/worldgen.js`, `src/render/camera.js`, `worldView.js`, `forceLayer.js`, `places.js`, `arrivals.js`)

- `generateWorld(seed, size) -> { size, w, h, territories, links, rivers, opening }`, `makeLandSampler(seed, size)`, `MAP_SIZES`. For a seed the small map is, number for number, the map of the first version: never change that.
  On the larger ones `territory.port` is true or false, there are two or three ports and one or two airfields a side, and the first fight is always for a free town.
- `new Camera(w, h, land)`, `camera.setLand(world) -> bool`: call it when a campaign is opened, before `minZoom`, `homeView()` or `flyTo`. `camera.land = { w, h }` replaces `WORLD_W` and `WORLD_H`.
- Colours in `src/core/constants.js`: `SELECTED` (the yellow of what your orders go to, and of nothing else), `GROUP_COLORS`, `groupColor(group)`. A joint attack is drawn in the pencil blue.
- `view.selectedGroups` (Set or list of ids, may be missing): more than one chosen task force. `view.selectedGroup` counts as well. `worldView.groupsIn(x0, y0, x1, y1, camera, world) -> [ids]` for a box.
- `view.shopping`: the Forces screen is open. Places where troops can land now get a green ring, the others step back.
- `view.mouse` over a ship, plane or truck shows what is in it and for whom. `pick()` never returns transports, so clicks go through them.
- The map draws harbours, airfields, works, march times, transports, `world.shellings` and joint attacks by itself. (`drawSites` and `drawMarches` of earlier rounds are gone.)
- Order of drawing: land, roads, harbours, routes, signs of the towns, smoke, names, counters. Counters, reports and notes look for a place by themselves that is not on a name (`ForceLayer.layout`).

## Round four: the battle picture and sound (`src/render/battleView.js`, `aircraft.js`, `src/audio/`)

- `view.groups`: the world's list of task forces (`world.groups`), so that squad plates carry `groupColor()` of the task force a squad belongs to (`squad.groupId`). Without it plates are blue as before.
- `BattleView.pick()` can return `{ kind:'plan', id: index }` while squads are being placed: the cross of an opening fire call in `sides.blue.planned`. A click on it takes it back: `{ type:'unplan', index }`.
  The cross says so itself while `view.mouse` is on it.
- Everything else draws itself from the battle: helicopters, jets, crashes, rocket salvoes, planned fire, all of `sides.blue.zones`, our field works while squads are being placed, enemy works once somebody has seen them.
  Radius and names of support calls come from `SUPPORT[kind]`.
- `aircraft.js`: `Skies` draws `battle.aircraft`, their shadows, lights and wrecks, and glides between two steps. `fieldworks.js`: `findWorks(map)` turns `map.works` and the opening ground into things with an outline and a name.
- `Effects` draws an explosion with `vis:false` in one case: a heavy shell, bomb or rocket inside a call of blue's own (`pendingSupport`). Smoke and light only: no crater, no mark for the terrain, because nobody has seen it.
- `SYMBOLS` in `sprites.js` has `aa`, `cmdv`, `battery`, `rockets` and `gunship`. A contact with `airDefence` is drawn with `aa` and says "air defence".
- `battleView.works` -> `[{ kind:'sandbags'|'trench'|'wire'|'bunker'|'teeth', name, side, x, y, seen }]`, the field works as things with a name, for whoever wants to tell about them. Enemy ones count only when `seen`.
- Sound of aircraft follows `battle.aircraft` in `GameAudio.update()`; events `air`, `incoming` with kind `rockets`, and explosion kind `salvo` go through `consume()` like the others.

## Round four: the game loop (`src/game.js`, `save.js`, `ui/ui.js`, `keys.js`, `battlePanel.js`, `topbar.js`)

Written by the conductor, for the builder of the interface most of all.

### The Forces screen
- `src/ui/forces.js` exports `class ForcesScreen { constructor(ctx); el; get isOpen(); fast(state); slow(state); key(code, target) -> true when it used the key }`. `ui.js` makes it, appends `el` to the root after the hud, calls `fast(state)`
  every frame and `slow(state)` with the lists (6 times a second, and at once when `state.forces` changes) and gives it the keys first while it is open. It is open exactly when `state.forces` is not null, and shows or hides itself in `fast()`.
- `state.forces`: null or `{ siteId|null, groupId|null, fresh:bool, n }`. What was asked for: the place, the task force to add to, a new task force. `n` goes up at every opening, so the screen knows that a new question was asked.
- Open and close: `actions.forces(true, { siteId?, groupId?, fresh? })`, `actions.forces(false)`. Inside the panels use `ctx.raise(siteId = null, { groupId = null, fresh = false } = {})`: "Raise troops" `ctx.raise()`, a sector `ctx.raise(id)`,
  "Add squads" `ctx.raise(null, { groupId })`, "New task force" `ctx.raise(null, { fresh: true })`. In a battle it says where troops are raised instead.
- The game does the rest: key `B` on the map opens and closes it, Escape closes it, the clock stands still meanwhile and goes on as it was, `view.shopping` follows it. A click beside the card is the screen's own: `actions.forces(false)`.
- `actions.worldCommand(cmd)` returns the answer of the world and says a refusal itself (toast and sound), also the ones in `failed` of a move with several task forces.
### Several task forces
- `view.selectedGroups`: a Set of ids, never null. `view.selectedGroup` is the last one chosen, or null. Whoever writes `view.selectedGroup` directly (null, or another id) chooses that one alone: the game evens it out before the next frame.
- `actions.selectGroup(id, add = false)`: with `add` (Shift, Cmd or Ctrl click in a list) it joins the others, or leaves them when it was chosen already. `actions.selectGroups(ids)` chooses exactly these. `actions.selectGroup(null)` lets go.
- On the map: Shift click adds or takes away, Shift drag draws a box. A right click on a town, or dragging one of them there, sends all of them with `{ type:'move', groupIds, to }`.
### New and changed
- `newGame(seed, level, size)`, `new TitleScreen(ctx, edge, (seed, level, size) => ..., ...)`, `ui.showTitle({ ..., size })` is the size of the last new campaign. `summary()` of a save has `size`, `towns` (all of them) and `need`.
- `actions.unplan(index)` takes back planned opening fire. Clicking its cross does the same.
- `KEYS.forces` is `B`, `SUPPORT_KEYS` has rockets `A` and gunship `S`. In a battle `B` stays the air strike.
- `ui.update(state)` also gets `forces`, `size` and `works` (null or `{ ours, text }`: the field works of this battle as far as we know them).
- News from the map (`Game.news`): troops on their way, shelling, training and finished works get a note over the town (`src/render/notes.js`) and a sound: `audio.ui('landed')` when troops or replacements
  have arrived or something is finished, `audio.ui('shelling')` when our guns open fire on a town.
- `BattleView.pick()` with `{ kind:'plan', id }` sets `view.hoverPlan` (the index, or null) and a click on it takes the plan back.
- A click counts Shift, Cmd and Ctrl from the press to the release (`input.js`), and `press.mods` in `onBoxMove` and `onBox` are those of the press.
- The support bar, its reasons and the squad list with the colours of the task forces are in `battlePanel.js`. `supportWhy(battle, kind)` there replaces `supportBlock` of `format.js`, which nobody else needs any more.

## Round four: the Forces screen and the panels (`src/ui/forces.js`, `troops.js`, `worldPanel.js`, `screens.js`, `coach.js`)

- `forces.js`: `ForcesScreen` as the conductor described it, plus `open({ siteId, groupId, fresh })` and `close()`, which only call `actions.forces`. Its keys while open: Enter sends, Backspace takes the last pick out. Escape and `B` stay with the game.
  What was picked and not sent stays there until the next time, unless another task force or place is asked for.
- `ctx.want`: a panel that needs certain units puts them there before `ctx.raise(...)`, for example `ctx.want = ['engineer']`. The screen opens with them picked.
- `ctx.say(text)`: every button that cannot be used now says why when it is pressed. Panels never do nothing.
- `troops.js` has what all lists of troops share: `chosenIds(view)` (Set, from `selectedGroups` and `selectedGroup`), `groupWhere(world, g, brief)`, `waitOf`, `jointOf`, `makeChip`/`setChip` (the colour of the map), `SquadLine`, `KitRow`, `Experience`,
  `PriceButton` with `refillState` and `trainState`, `transportText`. The words for hours in lists come from `shortHours` in `format.js`, in the same steps as on the map.
- `fillMix(el, squads, { late, free, places })` in `troops.js`: what a task force is made of, one symbol for each type with a number. `late` squads are faint with a plus, `free` draws hollow places, with more types than `places` the last one counts the squads that are left out.
- The list of task forces stays open while several are being chosen in it (`ctx.adding`), also when only one is chosen so far. `GroupCard.group()` is undefined then, so `ui.js` shows the list.
- `format.js`: `recruitBlock` and `recruitCost` are gone, `billText(...bills)` takes answers of `world.refillBill()`, `depotBlock(territory)` is exported, `shortHours`, `aboutHours`, `sizeName`, `xpNext` are new.
- `--chosen` in `style.css` is `SELECTED`: the chosen task force and the chosen squads, and nothing else.

## Round four: joined (tank escorts, streets, and where the parts meet)

### Vehicles of a commander (`src/tactical/ai.js`)
- `ground.street[c]`: share of houses in the 50 m around a square. `commander.trod[c]`: when our own infantry was last in or next to it. `closed(s)`: the squares where a vehicle has no business, that is between
  houses nobody of ours has looked at lately, and the places he holds. `flood(..., { bar })` keeps out of them.
- `ride(objective, now, list?)` gives every vehicle somewhere to be, `commander.seat[squadId] = { x, y, next, since }`, one vehicle each time he thinks. `moveUp` scores the squares. It replaces `parkVehicle`.
  Without infantry left `gunline()` keeps them outside, shooting. `hullSpot()` is the place in defence.
- `precious(s)`: command vehicles, and air defence on the attack once something of his has flown. They have the job `mortar`, never a seat, and `runStaff` moves them. Air defence that is not precious rides
  like the others, with a wider berth. What is a side's "own edge" is `battle.zoneOf(squad)` for each vehicle, so a second column follows the same rules from its own side.
- `commander.tell(kind, squad, lines)`: a word of the lieutenant about armour, at most once in 75 s, once in 160 s for each kind.

### Streets
- `map.roads = [{ pts:[[x, y]...], width }]`: every tarmac road along its centre line, also a little beyond the edge. `terrain.js` paints lanes and kerbs from it (`knownRoads`) and only searches the tiles when it is missing.

### Interface
- A button that cannot be pressed says why: a listener on the root of the interface shows `reasonFor(button)`, the note of its tooltip. Buttons whose `onPress` has a reason of its own mark the click with `e.told`, so nobody hears it twice.
- `columns()` in `game.js`: entries of teams that wait in reserve have `idle: true` while ten squads are in the field. The panel lists them with "when there is room", the battlefield shows no arrow for them.
- `Input` calls `onLeave` when the mouse goes from the map to a panel: nothing on the map is being pointed at then.
- Several transports of ours that gather in one place, or travel side by side with the same time left, are one item in `ForceLayer.items` with `more: [transport...]`, drawn as one sign with their number.
- `TerritoryCard.shut()`: closed by hand while zoomed in on its town, it stays closed until you look at another one.

## Round five: the ground (`constants.js`, `mapgen.js`, `camera.js`, `regionView.js`)
- `FIELDS.small|normal|large = { size, w, h, squads, goals, minutes }`. `fieldOf(spec.field)` turns an object, a name or nothing into one of the three. `generateMap(spec)` reads `spec.field`: the map has that `w` and `h` and `goals` objectives (3, 4 or 5). `MAP_W`, `MAP_H` and `MAX_FIELDED` are the small field.
- `battleTransform(camera, territory, field)` and `layerAlphas(camera, field)`: field is anything with `w` and `h` in metres, so `battle.map` will do. Left out: small. `RegionView` takes the size from the battle map it gets.
- A small map is the same as before, tile for tile, for the same seed, in towns and industry. The others have a start line since the balance round, and are fixed again from there on (`field5.test.js`).
- `map.lines`: the edges that have a start line (see `startLine()` in mapgen.js), missing in towns, in industry and on a large airfield. `battle.lieLow(squad, down)` lets a squad on hold wait in ambush where it is, and back, without anybody walking.
- Larger maps have more landmarks (hospital, town hall, police station, inn, chapel, dairy, sawmill, power station, foundry, brewery, barracks, motor pool, fire station), all as named buildings. `map.places` can also hold 'the park' and 'the flats'.
- `mapgen.js` keeps the field it is working on in module variables (`W`, `H`, `K`, `ZONES`): one map is made from start to end before the next one begins. Everything that only larger fields get stands behind `BIG`, so that small ones never change.
- `Terrain` paints the whole field coarsely first (`terrain.rough` is true from then on; until then the flat preview shows), then properly with roofs, piece by piece from where the player is looking. `terrain.ready` still means finished. Canvas memory of one open battle: 33 MB small, 87 MB large.
- `crowns.js` makes the pictures of trees, hedges and bushes (`crownPixels`, no canvas needed) and holds the twelve trees of each landscape (`TREES`). `trees.get(tile).v` is the place in that list, the last four stand alone. Trees are not in the height map `H`: `terrain.leafShade()` writes their shadows straight into `S`, after `shadows()` and `sky()`. A patch gives the same bytes in `S` as the whole field. `terrain.crowns()` is every crown, the small ones first.
- `surfaces.js` holds the painted textures of the ground (bytes, made once a session, average a half), `wear.js` what was worn, overgrown or left lying before the battle (`terrain.wear`, 4 samples a metre, -127 overgrown to 127 worn, `terrain.litter` a tile). Both come only from the opening ground, so a patch paints the same pixels as the whole field. The averages of grass, earth, sand, crops and road may not leave those of `regionView.js` by more than 6 of 255. `terrain.rich` is decided once, after the rough painting: a slow computer paints no mixed borders, no small things and not the sharpest leaves, see the pixel loop below.
- The order of `buildAll()`: roads, borders, heights, shadows, the rough picture (`terrain.rough`), and only then textures, ruts and paths (`terrain.lived`), so that the first picture does not wait for them. The rough picture knows no wear. In `shadeRows()` plain grass takes a shortcut that repeats the grass in `shadeSoft()`, and the wandering place of a border is asked for in three spots, the shortcut, `softAt()` and `heights()`, always from `stray()`, or shadows lie beside the edge of the corn. `plot()` says which field a place belongs to. `join12.test.js` watches the shortcut.
- Painting ahead: `game.paintAhead()` weaves the textures on the title screen (`warmGround()`), and lets `BattleView.ahead(ms)` paint the field of a battle whose card is open or that the camera flies to (`game.headedFor()`). `BattleView.shut()` gives everything back when the lieutenant settles it. After `terrain.ready` one step a frame goes to `stock()`: leaves, pits and scorch marks for the closest zoom. Whoever asks earlier gets them at once.
- The pixel loop: `colours(ppm, flat)` keeps the functions for one scale, `shadeRows()` is the loop. Firefox does not take larger functions into a loop, so grass and earth are written out in `shadeSoft()` and a border gets its place handed over (`border()`). `terrain.rich` is false on a computer that needs more than `SLOW` ms for a pixel of the rough picture: then the ground is shaded at half the size, roofs at 6 px a metre, and small things are left out. That is a third of the painting.
- `SpriteBank.soldier()` counts the men of a frame. Who looks the same as the one with his number in the last frame is copied without a key, so `begin()` has to be called every frame.
- Where the pictures of a bank lie: a new one is painted on a canvas of its own (`own`) and shown from there. `begin()` moves them, many at once, to sheets of at most 512 px (`pages`), before anything is copied from those: never write to a sheet in the middle of a frame, Safari then copies all of it every time. An entry in `items` says where its picture lies (`cv, x, y, w, h`) and where that is from its middle (`dx, dy`), without the empty pixels round it. `Ruler` in `pen.js` stands in for the context and measures that box beforehand, so everything a bank paints has to go through methods it knows. Over `room` the sheets are packed anew (`tidy()`) with what was used last. Hull and turret that have to be one picture, see-through at night or only a line, are put together by `joined()` and kept (`sheets`, 24 at most) until one of them turns. `dispose()` gives everything back.
- `map.tries`: how many layouts were thrown away. `Terrain.knownRoads(lanes)` and `findParts()` are generators, so that a large field is planned in small steps.

## Round five: the campaign (`src/world/supply.js`, `guns.js`, `world.js`)
- `spec.field` is one of `FIELDS`, chosen when the battle starts (`world.battles[i].field` holds the name) and never changed. `spec.supportPoints` is gone.
- `spec.fire[side] = { guns, rockets, gunships, fields: number, airfields: [{ id:'field:<town>', territoryId, place, name, missions, skill }], airDefence }`. Entries of guns, rockets and gunships:
  `{ squadId, groupId, name, territoryId, place, kind, missions, max, skill 0..1, resting? }`. `missions` is what stands beside the gun, 0 means out of shells. `max` can be 2 or 4 for an enemy battery (the level).
- The event `{ t:'fire', territoryId, side, fire }` (no text, no points) comes when guns come in range, leave, get shells from a convoy or have fired them elsewhere. The battle keeps its own count.
- `result.fired = { [squadId]: missions }` comes off the stock. `result.duration` wears the supply of everybody who fought: 0.15 after ten minutes.
- `squad.shells` (whole number, on battery, rockets, gunship), `squad.stores` 0..1 (on truck), `group.stores` = the sum of its trucks. Without them a squad counts as full. `world.restock(group)` fills everything up (cheats).
- `world.convoys: [{ id, side, from (source town), groupId, path:[towns ahead], last (town behind it on the road) | null, at (town it stands in) | null, progress, x, y, left, total, shells, supply, stores, seen }]`.
  Draw `world.convoysFor('blue')`: ours, and enemy ones somebody of ours could see. Nobody can give them orders.
- `world.supplyOf(groupId) -> { state:'full'|'open'|'thin'|'cut', path:[source, ..., where the group is]|null, from: source|null, cut: first town on the path where it stops|null, hours:number|null, shells:[have, max], supply:0..1, stores:[have, trucks], convoy:{ id, left }|null }`.
- `canBombard()` also has `shells`: loads it takes, one from each battery, on top of the points.
- In `rules.js`: `fields(squad)` goes onto a battlefield, `fights(squad)` can also take ground there. Trucks do the first and not the second.

## Round five: the picture and the sound (`src/render/`, `src/audio/`)
- Plates of our squads: see round thirteen. `BattleView.crowd` (more than ten teams on our side) makes the lines of their orders thinner.
- On larger maps the limits between signs and men scale with the map: `BattleView.far` = 256 / map width, at least 0.6.
- `src/render/supplies.js` (no canvas needed to load it): `fillingNow(battle, side) -> [{ squad, truck, share }]` from `squad.filling` and `squad.fillAt`, `loadsOf(squad)` from `squad.stores.left`, class `Supplies` (boxes, lines, rings, the reach of a truck). `FILL_TIME` and `FILL_REACH` repeat the
  numbers of `tactical/stores.js`, a test compares them.
- `SpriteBank.crates()`, type `truck` in `VEHICLE_SHAPE` and `SYMBOLS`. A contact with `supply` is drawn as a lorry and says "supplies". A team with `ammo` below 0.25 has a cartridge on its plate.
- Calls by several batteries (`n` on `pendingSupport`, on the events `support` and `incoming`) are one circle "Artillery x 4", one warning and one sound.
- `Effects`: `room` (share of a blast that is drawn) and `thin` (how much sooner old smoke goes) keep a barrage within 1500 particles and 48 clouds of haze. `marksOf(e, map, t)` replaces `scorchOf` where all marks of a blast are wanted.
  `room` follows how many blasts there were in the last second or so (`heat`); craters go into `marks` in batches of 0.3 s while that is high. `sway(held, dt)` gives { x, y } in pixels: where the picture stands under fire, a slow roll of at most 8 px, a third of it while `held`, nothing with reduced motion. dt is in real seconds.
- `drawGuns(ctx, camera, world, view, salvos)` reads the calls of `view.battles` itself: `sides.blue.pendingSupport[].tubes` and `tubes[].territoryId` give a path from every battery. `salvos` of the game only counts for a battle that cannot say it.
- World map: `ForceLayer.items` has `kind:'convoy'` (`more`: others in the same place), never returned by `pick()`. `WorldView.supplyLines(world, view, T)` asks `world.supplyOf()` for every chosen task force.
- Sound: `GameAudio.hear()` takes the size of the field from `scene.battle.map`. New sounds `barrage` (two batteries or more), `engineTruck`, `fill`, `cookoff`.

## Round five: the battle (`battle.js`, `tubes.js`, `stores.js`, `ai.js`)
- `battle.field` (the `spec.field`, small without it), `battle.maxFielded`, `battle.timeLimit` in seconds, `battle.land`: metres between the two sides at the start (90, 114, 138).
- Support points are gone. `sides[side].tubes: [{ id, kind:'gun'|'rocket'|'gunship'|'jet'|'eye', name, place, territoryId, missions, max, readyAt, skill, given }]`. id: the squad, `field:<town>` for a jet, `eye:<group or field>` for a drone.
  `sides[side].fired`: a tube id for every mission in the order they went out. `sides[side].support` is only the sum of all missions left, for comparing two battles. A spec that still has `supportPoints` and no `fire` gets a load of shells for every 40.
- `battle.battery(side, kind) -> { ready, total, missions, max, next, tubes:[{ id, name, place, territoryId, missions, max, state:'ready'|'reload'|'empty', wait, part 0..1 }] }`. kind is a support kind or a tube kind. next: 0 when one is ready, null when nothing comes any more.
- `{ type:'support', kind, x, y, all:true }`: every ready one. Guns and rockets make one entry in `pendingSupport` or `planned` with `n` and `tubes:[id]`, aircraft one entry each, side by side. The events `support` (`n`, `from:[tube id]`) and `incoming` (`n`) say it too.
  Before the battle every battery takes one target. `SUPPORT[kind]` has `tube`, `all`, sometimes `reload`, and no `cost`. Numbers of a tube are in `TUBES`.
- `battle.setFire(side, fire)`: no points. A tube that is there already keeps its own count, plus or minus what the world changed since it last reported (`given`).
- `battle.directed(side)`: also true for a command team. Field works make the guns of the defender up to 3 s quicker (`sides[side].laid`). Ask `supportDelay()`.
- `{ type:'delegate', on, squadIds? }`. `sides[side].delegated`: the lieutenant leads everybody. `sides[side].led`: null, or the ids of the squads he leads when it is only a part. `battle.leads(side, squad)`. Leading a part he never calls the guns and never withdraws the force.
- Trucks: `squad.stores = { left, max }`, `squad.serving` teams at this moment. A team that fills up has `squad.filling` in seconds, done at `FILL_TIME`. Event `refill { side, squadId, truckId, x, y, left }`. `contact.supply`: we know that it is a truck. `result` rosters have `stores` 0..1. Trucks hold no ground, and a side with only trucks left has lost.
- `commander.thought`: a plan being made, a generator. It stops between two calculations and goes on in the next step, counted in work (`PER_STEP`) and never in time. New costly code in a plan needs a `yield` and adds to `spent`. The grid of the commander takes its size from the map: `on(map)` first.
- Orders to more than three squads at one place: lines of six across the way they go, vehicles behind them, trucks last.

## Round five: the controls (`src/game.js`, `src/save.js`, `src/ui/`)
- `sizeOf(fight)` (w and h of its field), `roomIn(battle)` (squads a side), `limitOf(battle)` (seconds) in `game.js`. `game.onMap(fight, spot)` turns metres into world units. Nothing in the interface uses `MAP_W` or `MAP_H` for a battle.
- `src/ui/hand.js` (no DOM): `forcesIn(battle)`, `isLed(battle, squad)`, `leaderOf(battle, squads) -> 'you'|'him'|'both'`, `firstTeams`, `makeTeam`, `membersOf`, `keyOf`, and `spread(squads, spot, { w, h, facing, house }) -> [{ squad, x, y }]`: who stands where when several go to one place.
- A fight has `teams: { 1..9: { force: groupId } | { ids:[squadId] } }` (also `view.teams`) and `his: [groupId]`, the task forces of the lieutenant. Both are saved. `game.takeCommand(fight, squads)` takes back only the task forces of those squads, unless he has everybody.
- Actions: `delegate(on, forceId = null)`, `support(kind, all = false)`, `selectSquads(ids, add)`, `storeTeam(n = null)`, `pickTeam(n, add)`, `dropTeam(n)`. `view.armedAll` is on while all guns are aimed at once. `Input` asks `keeps(code)` before it leaves a key with Ctrl or Cmd to the browser.
- `supportWhy(battle, kind)` and `batteryOf(battle, kind)` in `battlePanel.js` read `battle.battery()` and `battle.cannotCall()`. There are no costs and no points in a battle.
- `supplyState(world, group)` in `troops.js` gives the label, its colour and its tooltip for every list; `convoyFor`, `convoyText` and `stockText` do the lorries and what a battery or a truck has left.
- `RULES` is 8 since round nine (7 since the smoke fix, 6 since the balance round, 5 in round six). A battle from an older save starts again from deployment, on the small field it began on.

## Round five: joined
- `takeBattle(id)` is the button "Take command" on a battle card: it goes there and takes command at once. `focusBattle(id)` only goes there, and the lieutenant keeps everything until an order or Begin.
- `focusSpot(x, y)` moves the map there and keeps the zoom. The list of task forces uses it for one that has not landed yet.
- `state.expected` is a list `[{ edge, sizes, age, road }]`, and `helpers[].covers` comes from `sides.blue.tubes` (`'guns'`, `'rockets'`, `'gunships'`): what a task force stops doing for this battle when it marches.
- `Recorder` keeps positions in 16 bits, 145 steps a metre from 16 m outside the map: that reaches to 435 m. A field wider than 416 m needs a coarser step (`packP`, and `packX` for aircraft). It records as long as `battle.timeLimit` lasts.
- `thousands(v)` in `core/math.js` writes 3,376. Texts of the world use it for points, the interface has `num()` and `plural()`.

## Round six: enemies you notice (`src/render/foes.js`, `battleView.js`, `effects.js`)
- `drawReplay(ctx, xf, sample, { enemies: true, spot: null })`. `enemies: false` leaves out their men, vehicles, aircraft, shots and plates; all the rest is always the truth. `spot`: one report drawn as pale shapes with a question mark and what was reported, while a moment about a wrong report is on:
  a contact of `sample.contacts`, or its id, or a place `{ x, y }`, which takes the report closest to it within 45 m. The old `{ truth, belief }` is gone.
- `battleView.edgeFoes` -> `[{ id, x, y (metres), sx, sy (screen px), dir (radians), left (seconds), n }]`: the red arrows that are on the screen now, for enemies who came in sight outside the screen or under a panel (`view.covers`). BattleView draws them itself.
  `pick(mx, my)` returns `{ kind: 'edge', id, x, y }` on one of them, before anything else: a left click should do `focusSpot` on that place and keep the selection, the cursor is a pointer. They last 3 s, and count again for a team that was out of sight for a minute.
- A plate with a red edge, the sign and the number of men in sight is a `contact` in `hits`, as the small tag was. Its id is null when nobody has reported that team yet.
- No circles any more: a report on the battlefield is the shape of the people it is about, faded by the age of the sighting (`src/render/lastseen.js`, class `LastSeen`, `BattleView.foes.last`). `last.of`: contact id -> `{ team, shapes, x, y, at }`. With `team` they are the men the view saw itself, each where he was seen last;
  without it as many as were reported, loosely around `contact.x, contact.y`, duller when `contact.error` is over 12. They go when the contact goes, when the team is in sight again, or when a new report moves the contact. Heard only: a smudge of 22 px with a question mark. The age stands beside it after 15 s, air defence keeps its name.
  With `view.hoverContact` (or `view.cue.contactId`) on it a small card on the map says everything: `contactLine()` of `ui/format.js`. `pick()` finds a contact within 17 px of one of its shapes.
- `BattleView.foes` (class `Foes`): `seen` and `pale` (men in sight, and those who were, as last seen), `teams`, `claims` (contact id -> team: reports about people who are in sight themselves). Fed only by `battle.visible.blue`. `src/render/rims.js`: `RimBank`, the figures of the sprite bank as one flat shape; `ShadeBank`, the pale shapes: men from the side in their stance (14 px tall or more, `last.k` is their scale), vehicles from above with tracks and turret apart. `foes.front()` draws men in sight once more where a pale shape or the name of a place lies over them.

## Round six: the battle screen (`src/ui/rail.js`, `battlePanel.js`, `topbar.js`, `dialogs.js`, `radio.js`, `src/game.js`)
- `ui.squads` is gone. `ui.rail` (class `Rail`): `tiles` is every squad on it, `tileState(sq, hit)` gives the border (`'bad' | 'warn' | 'gone' | ''`), `pipOf(soldier)` a man (`'fit' | 'hurt' | 'down' | 'off'`, null for the dead). Since round nine it is always one column: `tileSize(squads, forces, height, rem)` gives the height of a tile (`tile`), of a head (`head`, 18 or 16) and how many fit (`most`), and `isWide` is gone. `Rail.parts(forces, later)` keeps the places every task force had at the start and puts whoever comes on top of them last. `lostRide(battle, squad)` in `hand.js` is `'Tank lost'` or `''`, and `unitIcon(type, true)` the sign struck out. `state.ground` is null while the camera flies to a battle: `tipsAside()` waits for it and then chooses the side of the tips once for that battle. The bar has `top.battle.el` (odds, flags) and `top.battle.tools` (the four buttons), and `top.battle.left` stands in `.time-slot`, where the clock of the map is.
- `ui.dialogs` (class `Dialogs`): `add(name, el, buttons)`, `open` is the name of the one that is open or null. `Situation`, `Reinforcements` and the radio log hang under their buttons, keys I, J and K. Escape takes back one thing at a time: the cheats, an armed order, the dialog, the selection, and then it opens the menu.
- `brief(text)` in `radio.js` shortens a report for the lines on the field. It works by pattern: a text no pattern knows is shown in full. `ui.lines.say(...)` puts one there; the log always keeps the full text.
- `battleState(...)` in `format.js` gives a battle its colour, see `view.fightState` above. `ui.covers` also holds the radio lines while they show.
- `game.give(order, sx, sy, mods, contactId, facing, spot)`: `spot` in metres when the mouse is on the plate of a team and not on its men, from `pick().at`.
- `game.goAlong()`: the town card follows the selected task force. `game.inSight(territoryId)`: he looks at the world map and nothing lies over that town, so a note is enough. `ui.giveWay()` folds the panels under a tip, `tidy.fold()` returns the function that does it. That fold is not remembered.
- The chosen speed is kept as `pace` in the settings, not in the save.

## Round six: eyes and nerves (`src/tactical/intel.js`, `combat.js`, `ai.js`)
- Finding and keeping are two things. `watcher()` keeps a man in `battle.visible[side]` while somebody attentive has a line to him: checked every `HOLD_EVERY`, gone `GONE_AFTER` that. Under `HEAD_DOWN` a man keeps only who is within `PEEK` metres, or within `PEEK_SHOT` and has just fired. Panicked and broken men see nothing.
- `combat.js`: `ranged()` is the aim at a target just found (`FIRST`, `RANGING`, `FAR`), `UNDER_FIRE` the general level of hits, `pace()` the pause between bursts, `ENOUGH` how many aim at one man before the next looks for another. `holdsFire()`: a team in ambush only answers within `ANSWER` metres. These numbers are the balance: run the lab after touching one.
- `ai.js`: `runTruck()` moves a supply truck for two reasons only, `behind()` says how many metres an air defence vehicle is too far forward. An attacker who ran twice rests before he is sent in again.

## Round six, addition: who is winning, and the report in numbers
- `src/ui/odds.js`: `odds(battle, told) -> { share, ours, theirs, mine, his, total, men, vehicles, key, text }`. It uses only what our side can know: `battle.strengthLeft('blue')`, `sides.blue.saw`,
  `spec.reported`, the objectives and the clock. Never `sides.red`. The weights come from 300 battles between the two commanders, checked on 480 others: "Winning" was won 86 to 90% of the time, "Losing" 12 to 26%.
- `sides.blue.saw = { men, vehicles, worth, arrived }`: what our men saw fall, and how often fresh enemies came. `spec.reported`: enemy strength against ours by our own reports, 1 when nobody knows. Neither changes how a battle plays out.
- `told` is how strong he is before anything was seen, `spec.reported` when it is left out. In a mission the top bar gives `chosen(mission)`: what the player chose himself.
- `battleMood()` uses the words of `odds()`, so tabs and bar never disagree. Our nerve is in the Situation dialog. Below 35 the bar says "Our men waver".
- `squadReport(battle, result, change)` in `format.js` feeds the squad tiles of the debrief. `change.promotions` has every promoted man, `change.promoted` the number. Texts and moments never name a man: names are behind a tile.

## Radar (round nine, `src/ui/radar.js`)
- `ui.radar` (class `Radar`): `fast(state | null, dt)` every frame, null outside a battle, `toggle(on?)`, `open`. It draws five times a second on its own canvas and only moves the frame every frame. Folded or
  cleared with `H` it does nothing. The choice is kept as `fold.radar`, like the folded panels. While it is open `.hud` has the class `has-radar`, which lifts the radio lines over it.
- `state.radar` (null outside a battle) = `radarSight(game, fight)`: `{ x, y, w, h }`, the part of the field on the screen in metres, and `shells`, the warnings the field shows (`effects.warnings`).
- Three actions from `radarHands(game)`, all in metres on the field: `radarLook(x, y, seconds)`, `radarZoom(wheelEvent, x, y)`, `radarSend(x, y, mods) -> bool`, which is the right click on open ground: place while
  deploying, else a move, queued with Shift. It never orders fire.
- It reads of red only what `battle.visible.blue` names and `battle.sides.blue.contacts`. The ground comes from `openingTiles(map)`: houses, roads, water and woods, never trenches or damage.

## Balance round (`src/tactical/mapgen.js`, `ai.js`, `battle.js`)
- `startLine()` runs last in `generateMap()`, with its own dice, on every edge the attacker's squads come in by (`spec.forces[attacker][].edge`, so the ground depends on who comes from where), on villages and farmland of every size and on small and normal airfields. A large airfield has none: men were seen and hit no sooner without it, and with it the defender won 31% of 80 battles against 44% on the same seeds. `closes()` and `dyke()` put stone walls, small walled closes, a dry ditch and rows of trees around the farms, on normal and large farmland only. `fortify()` lays a second line of sandbags there. Towns and industry are the same as before, tile for tile, and so are the places to take on every map.
- The commander of an attack keeps his teams down until `opening.step` (12 or 25 s), see `waiting()`, `lieLow()` and `rise()` in `ai.js`. `rise()` also runs when the player takes over before that, so that nobody goes on holding his fire. Vehicles start at `opening.engines`.
- Battles play out differently, so one from an older save starts again from deployment, on the new ground.

## Cards of the selected squad (round nine)
- `src/ui/details.js`: `Gauges` and `Details`, both `slow(battle, squad, men)`, and `Details.fast(battle)` for who fires. `mainArm()`, `coverOf()` and `onWheels()` are pure. `src/ui/arms.js` has the weapons from the side and the figures, `src/ui/hull.js` draws the vehicle and its armour with `SpriteBank`, once for each type, state and window size.
- `Strip` in `battlePanel.js` holds them. `strip.tall` is true while one squad is selected, and `ui.margins().bottom` counts the cards then.
- `.orderbar .key[hidden]` and `.orderbar .key-group[hidden]` keep their place (`visibility: hidden`), so `hidden` on a key never moves another one. The deploy bar lies directly on the keys and is exactly as wide.

## The lieutenant in defence (round nine, `src/tactical/ai.js`)
- `survey()` fills `state[objective.id]` each time he thinks: `his`, `coming`, `ours`, `kept` (teams the player leads himself), `fell`, `hot` (it needs help) and `sinks` (it cannot be held). It uses his own reports and nothing else.
- `rescue()` and `fireSpot()`: armed vehicles in reserve drive to a spot with a line to whoever attacks a `hot` place, not into the place and not in front of a launcher he knows of. When it is over they go back. Air defence stays out of it.
- A losing team stays in its place: leaving early cost battles (tried and measured). `fallBack()`: a forward team whose place is gone goes to the next one, under smoke when it has it. A vehicle keeps to the place it helps for 40 s, or until it is safe or lost.
- `canSpare()` and `callOff()`: a counter-attack leaves a garrison in every other place that is enough for the enemies near it, and is broken off when one of them really loses men or ground. With nothing left everybody goes in at once (`allTogether()`). The enemy uses the same code. On Easy he skips the garrisons and does not look again.
- Enemy plates in `foes.js` never lie under the bar along the top: `place()` starts below any cover as wide as the screen.

## Roofs, rooms and fire (round twelve, `src/render/roofs.js`, `rooms.js`, `puffs.js`)
- `paintRoof()` in `roofs.js` and `furnishRoom()`, `drawPiece()`, `drawHouseWalls()`, `ageStones()` in `rooms.js` are called by the methods of `Terrain` with the same names as before and get its noise tables and `hash` handed over. They use `known` and nothing newer. `puffs.js` makes every small picture of smoke, dust and fire: `cloud(rgb, v, deep)`, `glow(name)`, `burst()`, `trail()`, lit from the side `sunFrom(light)` names. `THICK` sets how much a cloud covers, 0.271 on average: change it and smoke hides more or less. `deep` below 1 is the picture for a wall of smoke, at every zoom: another form, calmer, brought to the same cover.
- `Effects.fires` burn until `until`. Those larger than 1 smoulder for `EMBERS` seconds more. `drawShades()` draws at most `SHADES` shadows of clouds, and none when smoke covers more than one screen or at night.

## Men and vehicles (round twelve, `src/render/pen.js`, `men.js`, `vehicles.js`)
- Pictures of men and vehicles: `pen.js` (the pen, plates, camouflage, weather), `men.js` (`figure()`, `slice()` for shadows), `vehicles.js` (`HULL`, `TURRET`, `PAINT`, `VEHICLE_SHAPE`) and the bank in `sprites.js`, which still exports what it did. `new SpriteBank(light, { mud })`: the soil of the land, left out where a vehicle has to be clean. The bank paints at most `most` (6) new pictures a frame while an older size can stand in. The last argument `bare` of `soldier()` and `vehicle()` leaves the shadow out, for whoever is drawn a second time over crowns, smoke or the night. In a silhouette (`pen.sil`) only the outline of a thing is drawn, so whatever sticks out of it has to be drawn there as well. `oldCar()` in `vehicles.js` and `derelict()` in `aircraft.js` paint what stands about on the map. The tiles of such a jet (`terrain.jets`) have no height for the light, its drawing brings the shadow.

## The air war (round ten, `src/world/air.js`, `src/render/skyLayer.js`)
- `createWorld(seed, { level, size, air: true })`. Without `air` there is no `world.air`, no unit, no dice and no field in the save: `test/airoff.test.js` compares whole worlds with numbers taken before the first change. `mendAir()` drops what makes no sense in a save. An old save has no air war and stays without it.
```
world.air = { missiles: [{ id, side, from, to, aim:'guns'|'runway', squadId|null (it had left before the shot), at, eta, met, shots:[{ from, hit }], end:null|'down'|'hit'|'empty', endAt, seen }],
              ready: { townId: hour }, closed: { townId: hour }, seen: { side: { townId: { since, at, guns:[{ squadId, type }], closed, busy, stood:{ squadId: hour }, last } } },
              fired: { side: { townId: hour } }, warned: { what: hour } }
group.post = { to, x, y, at, shotAt, told } | null        // a drone: the group itself stays at its base (move is null), and this is where the aircraft goes
```
- Nothing moves tick by tick: where a drone or a missile is follows from the clock. All numbers are in `AIR`. The dice are thrown in `stepAir()` and nowhere else.
- Units with `airWar` (`uav`, `patriot`) can only be raised when there is a `world.air`. A drone is alone in its task force: `droneRule()` and `apart()` say no to everything else, and one base keeps one drone.
- Commands: `move` and `halt` for a drone, and `{ type:'strike', territoryId, aim } -> { ok, id, cost, hours, from }`.
- Questions: `canStrike(world, id, aim, side) -> { ok, reason, cost, hours, from, n, wait }` (`wait`: hours until a launch site is ready), `known(world, side, id) -> null | { guns, runway, busy, closed, age, wait }`, `stale(world, id)` for a town where our last look is too old, `flying(world, group) -> null | { to, x, y, over, left }`, `closed(world, id)` in hours,
  `cover(world, id, side)` for the Patriots that can fire there, `coverKnown(world, id, side)` for those of the other side as far as `side` knows, `patriots(world, side) -> [{ id, age }]` for all of these, `sees(world, side, point)`, `isDrone(o)`, `hasPatriot(o)`.
- **`skies(world)` is all the screen may draw from**: `{ missiles, drones, runways, patriots }`, without what we cannot see. The aim of an enemy missile is null in it, and the end of a missile nobody saw is `'unseen'`.
- Event `air`: `{ text, what:'sent'|'drone'|'missile'|'down'|'hit'|'closed'|'empty'|'shot'|'lost'|'ground', territoryId, side, tone, unit?, quiet? }`. `side` is whose drone or missile it is, `unit` the kind of battery that was hit, `quiet` is for the radio alone. `game.tellAir()` holds the words back while a Patriot's missile is still flying on the map (`undecided()`).
- `airWar(world, side, mind, s?)` in `strategicAI.js` plays it for either side, without dice. `mind.air` is an allowance for missiles and not a second purse: income times `terms.air`, 220 at most. It returns true while he saves up for something. `readMap()` leaves task forces with a Patriot out of `mine`, so he never sends one into a fight.
- `skyLayer.js` keeps its picture for each world outside the save: `drawSkyUnder()` before the counters, `drawSkyOver()` after them. `layer.wings` is where our aircraft can be clicked. `view.pace` is hours of the world in a second, `view.still` stops everything.
- `v.selectedTerritory` follows a chosen drone to the town it looks at when a town card is open, because the row Missile is on it. `pickForce()` opens none for a drone.
- `supportWhy(battle, kind, world)` names the closed runway when that is why nothing flies. The battle itself does not know. Squads with `given` came free at the start and are not for sale.
- `newGame(seed, level, size, air)`, `showTitle({ air })`, `settings.air`, and `summary().air` for the line under Continue.

## The main menu (`src/ui/screens.js`, `src/ui/titlePages.js`)
- `TitleScreen(ctx, edge, { start, resume, mission, resumeMission })` has the first page (`entries`) and `pages.campaign`, `pages.mission`, `pages.help`. `turn(page)` goes to one of them or to `'main'`. A page has `el`, `first` (what Enter presses) and `rows()` (for the arrow keys). `Choice` is a row of buttons of which one is on.
- `ui.showTitle({ canContinue, saved, previous, seed, level, size, air, cheats, mission, choices, page })`, and `game.showTitle(page)` fills all of that from the shelf. `page` opens a page at once.
- `newGame(seed, level, size, air, cheats)`. `settings.cheats` is the last choice, false at first. Without cheats `game.cheats.off` is true, in the save as well: no button, and `cheat()` refuses. A save without that word keeps its button.
- `newCampaign()` leads from the end of a war to the page of a new one.
- The help on the title and in the menu of the game are the same lists, `howTo()` and `keyList(parts)` in `menu.js`. Lines that are only about the air war get `.air-only`, lines about the campaign `.war-only`, and `.no-air` and `.no-war` on the menu hide them.
- `ui.key()` gives every key to the title while it is open: `title.key(code, target, held)`.
- `guardTwice(window, screen)` (`src/ui/twice.js`) stops the second press of a double click when `screen()` gives another word than at the first one, and every press from before the new page was drawn. It gives a function that wants the time of every frame. `ui.page()` is that word: a new full screen page has to be in it.
- `showTitle({ previous, older })`: the last campaign that was replaced (`PREVIOUS_KEY`) and the longest of those before it (`OLDER_KEY`). `undoNewGame(older)` brings one back, and `Shelf.replace()` decides who stays.
- `Shelf.open(key)` reads a save to go on with, `newer(key)` says that another tab has written since, `finish(key)` drops a save unless that is so. `game.save()` is false when it did not write for that reason.
- `goalWords(battle)` in `format.js` gives the goal in two short lines, for the deploy bar and the flags.
- `howTo()` has a section for the battle and one with `.war-only` for the campaign. `HelpPage.open(air)` hides what is only about the air war.

## Single missions (`src/world/mission.js`, `src/save.js`, `src/game.js`)
- A mission is a `World` with `world.mission = { place, role, size, troops, enemy, light, seed, at }`, `at` is the town. In a campaign there is no `mission`. It holds one town with its battle in `world.battles`, the task forces that fight, and the guns behind them. `world.step()` is never called, so nothing else happens in it.
- `MISSION` has the choices, `DEFAULT_MISSION` the usual one, `missionOptions(any)` makes a full set out of whatever it gets. `missionForces(options) -> { blue: [types], red: [types] }` is pure and quick: these very squads take the field. `createMission({ ...options, seed }) -> World`. The same choices and seed give the same mission.
- The side with more squads fills the field (10, 16 or 20). The other one is cut to size, so that the enemy is worth 0.7, 1 or 1.35 of ours in points, see `ODDS`. Both have the same batteries and jets. Now and then the defender has dug in.
- Game: `newMission(options)` (a `seed` is allowed in there), `continueMission()`, `game.mission` (null in a campaign). The player leads from the start, there is no card. `showTitle()` of the interface gets `mission` (`missionSummary()` of the save: the choices, `name`, `begun`, `minutes`, and `over` and `won` when only its debrief waits), `choices` (what he chose last), and `page: 'mission'` when he asked for another one.
- Its save has a slot of its own, `MISSION_KEY`, in the same shape as a campaign. The slot goes when the debrief is closed. The slots of the campaign are never written.
- `camera.hold({ x, y, w, h })` keeps the view on that field and the countryside around it, `hold(null)` lets go. So the mode is `'battle'` all the time, and `'region'` only while the battle resolves itself.
- `ui.showDebrief({ ..., change: null, mission })`: without `change` nothing about the campaign is shown. `onClose(how)` gets `'again'`, `'another'` or `'title'`.
- `spec.minutes` is true in a mission: `battleHour()` then counts real minutes, for the light and for the clock beside the radio lines.
- `node tools/missions.mjs` measures whether missions are fair.

## Our own people on the field (round thirteen, `src/render/ours.js`, `rims.js`)
- `BattleView.ours` (class `Ours`). `lines(ctx, view)` draws every line round our own in one go: after the men, trees, roofs and smoke, and at night after the tint. `view` null (the replay): nobody is chosen. Three `EdgeBank`s in `banks`: `CALM`, `OVER` (under the mouse), `SELECTED`.
- `EdgeBank(light, color, edge, hair)`: `hair` is a second colour, 0.8 px outside the line. Every `RimBank` lets go of its oldest pictures above 16 MB, but never of what the last two frames used.
- `labels(ctx, view)` draws the plates, `replay(ctx, sample)` those of the replay (up to ten squads by name, more of them by number). `plates(ctx, list)` lays them out: squads whose plates would lie on each other share one, six at most, up to three with their signs. `BattleView.stack` is `[{ ids: [squad...], x, y, w, h }]`.
- Every squad is a `squad` entry in `hits` with its small plate, and a second one for its name when that is shown. The small plate never moves for the mouse or for a choice, or the mouse would lose it.
- `spot()`: what a plate hangs over, the box of the squad or the man in the middle of one that is spread out. `rooms()`: where our own are, man by man, for `reserve()`. `home()`: a plate that stepped aside goes back after 2 s of free room. `MARK`: the colours of trouble.

## Where your men will end up (round nineteen, `src/tactical/foresight.js`, `src/render/posts.js`)
- A person who sends men on foot with Move, Fast, Sneak or Ambush to brush, trees, crops or a hedge sends them into it (`postsFor()` in `movement.js`), and so does putting them down there. They stay in there while an enemy is only seen (`squad.lair`). Defend, the lieutenant and the enemy look for something hard first, as before.
- `foresee(battle, jobs, type, { facing, ground }) -> [answer]`, and `foreseeing()` for the same answers one squad at a time. `jobs: [{ squad, x, y, from }]` in the order they would be told, each with the spot its own command would name (after `spread()`), `from: { x, y }` only for an order that starts elsewhere. `type`: an order, or `deploy`. `ground`: the map as it is drawn (`BattleView.asDrawn`, `Terrain.ground`), where damage nobody of ours has seen is still missing. The screen always gives it.
- An answer is `{ squad, places, noticed, threat, end, far, reason }`. `places`: `[{ x, y, cover, watched, hidden, hides, noticed, stance, grows }]`, or null for vehicles, for who does not listen, blows up a wall first or may not stand there (`reason`). While squads are being placed the answers come in the order the battle plans them after Begin: match them by `squad`.
- `hidden`: will he be hidden there, by the rule of the battle. `hides`: does the ground do that. In ambush everybody outside is hidden until he fires, also on a bare road, so the marks go by `hides`, the sign on a plate by `wellHidden()`, and the metres are right for both. While squads are placed they are judged on the order they are on, so whoever is dug in lies down.
- It uses the code of the order itself, changes nothing (no dice, no budgets) and knows of the enemy only `visible` and `contacts` of its own side. Orders of a person choose their places with the same eyes (`Eyes` in `movement.js`), so they go where was shown, also when somebody nobody has seen lies there. Orders of the lieutenant and of the enemy still keep off everybody.
- Every order does read the ground as it is. So the men can go elsewhere than was shown where it changed unseen, and where a team goes can tell a secret. `recall(battle, side, ground)`, called every frame by `game.readHid()` and by every question, finds the teams that have just set off near something unseen, and from then on they count with the places we would expect of them. Without it a second squad held over the same spot would show where an enemy lies.
- `noticedFrom()` in `intel.js`: whole metres from which a calm rifleman looking that way notices a man, more likely than not, within ten seconds. `wellHidden(battle, squad)`: from our own facts only.
- `game.share(p, later, facing)` divides a place between the chosen squads (whose share falls on a wall nobody pointed at goes beside it) and `game.rows(f, at)` does so before the battle. `give()`, `placeAt()` and `readPosts()` all ask them, so what is shown is what is ordered.
- `view.posts`: `{ type, who, offer, facing, jobs, x, y }`, worked out every frame by `readPosts()`. `offer`: only what the right button would do, drawn softer. null over an enemy, a plate or a panel, and for every order that sends nobody to a place.
- `BattleView.posts` (class `Posts`). `step(ask, dt)` asks when the mouse slows down, reaches another spot or rests, and twice a second, four squads a frame, fewer once they have taken 1.5 ms. `about(p, type)`: a click within 0.4 m (5 px) of the spot the marks are about means that spot. `taken(answers)`: the order was given, and the next offer waits until the mouse moves on. Below 3 px a metre every squad has one mark. No mark lies on a plate, a flag, the line under a plate or a name in `BattleView.words` (`written()`, `beside()`). `kindOf(place)`: `stops`, `hides`, `both` or `none`, by `STOPS`, the cover below which men under fire look for something better.
- The outlines are `PLACES` in `src/ui/signs.js`, once for the field, the plates, the tiles and Help.
- **The eye and the shield at the mouse** are `signsOf(answers, was) -> { eye, shield, ground } | null`, each 2 good, 1 so so, 0 bad, out of the same answers as the marks. The eye: the ground hides at least 78% of the men and the first is noticed from 30 m or less (good), it hides fewer than 29% and he is noticed from more than 20 m (bad). `ground` is that alone. The shield: at least 78% stand where bullets stop and the mean cover is 0.48 or more (good), fewer than 29% and under 0.23 (bad). `was`: the last answer for the same order and squads at another spot, so a share right at a border does not flicker on the way. At rest it is left out: the same spot always gets the same colours.
- `watched` of a place, by `wouldNotice()` in `intel.js`: 2 when an enemy in sight has a free line and would notice him, 1 when one of a report within 12 m would, 0 when nobody we know of would. With 29% of the men at 2 the eye is bad whatever grows there. Any other knowledge of the enemy would give him away.
- `Posts.pair`: what the two signs show (`is`), what they will show (`to`) and when. While the mouse goes on an answer must hold 0.5 s and a colour stays at least 1.2 s (`ONWARD`), once it stops 0.12 s and 0.4 s. Under a mouse at rest worse comes at once and better after 1.5 s. Another order or squad starts anew, `about()` decides what is still the same spot. The shapes and colours are `PAIR` in `src/ui/signs.js`, bad first.
- `Posts.note()` puts them below to the right of the mouse, or in the first of seven other places (`BESIDE`) that is free of plates, names, enemies, shapes of enemies, panels, the edge and the arc of the order. With no room at all they are not drawn. Marks under them step back to a quarter (`under()`).
- `game.readHid()`: a squad has its sign after 2 s (`UNSEEN`) and loses it in the same frame that `wellHidden()` says no. On a plate it hangs where trouble hangs. On a shared plate, or when a plate, a flag or a name is there, it sits on the upper edge or under the lower one, clear of the number (`Ours.room()`). Trouble goes first.

## Orders on the field (round fourteen, `src/render/routes.js`)
- `ORDER_COLORS` in `src/data/units.js`: one colour for every key of `ORDERS`, and `hold` for stop and for whoever only stands there. The field, the dots on the buttons and the dot in the card (`.order-dot`, `--order`) all read it. Nothing else may use these colours for something else.
- `BattleView.routes` (class `Routes`). `draw(ctx, view)` draws the orders of all our squads: the others first, then the one under the mouse, the chosen ones on top. It replaces `BattleView.orders`, `watch`, `leg`, `arc` and `faceOf`. `hand(ctx, view, x, y)` draws the order in hand or what the right button would do, `BattleView.armed()` only the calls on the guns.
- `LEVEL` has the width, the arc and the strength of each: `rest`, `asked` (the same squads in a pause and before the battle), `over`, `chosen`, `back` (chosen, while a new order is in hand), `hand`, `many` (in hand for more than three squads), `offer`.
- `arc(ctx, x, y, R, face, type, L)`, `way(ctx, points, type, L, more)`, `shot(ctx, x0, y0, x1, y1, type, L)`: one arc, one leg, one line to a mark, in screen pixels. `wayOf(points, skip)` makes the corners round. Dashes and arrow heads are counted from the end of the way, so they lie still while the squad walks.
- A settled squad keeps the place of its arc free of plates (`placed`), the same place whether it is chosen or not, so no plate moves for a click.
- The replay draws no orders: the recorder does not keep them.

## Vehicles and what is in their way (round eighteen, `src/tactical/movement.js`, `path.js`)
- `wayOut(map, x, y, test, { mode, width, avoid, max })` in `path.js`: the way to the nearest tile where `test(x, y)` is true. `avoid()` gives `FAR` for what may not be crossed. `test` and `avoid` may not start a search of their own.
- `soldier.aside` `{ goal, at }`: a vehicle pushed or sent him off his spot. `goal` is his `soldier.goal` of that moment, so any new place he gets ends it. `comeBack()` brings him back. `soldier.askAt`: not asked again before that time.
- `vehicle.held`: the id of the vehicle he stands behind, `hit`: the one he would touch, `calm`: whatever it is will be gone in a moment, so his patience lasts longer. `against()` refuses every step that brings a hull deeper into another one.
- `vehicle.give` `{ to, until, more, poor }`: he makes room for that one, `path` leads to the place where he waits, `final` is still where he was sent. An order is not done while `give` is set, so whatever ends an order or takes away his tracks clears it. `poor` counts how often the other one could not get past there: the second time he drives on, and `shun` keeps him from that place. `vehicle.lets` `{ by, until, round }`: he waits until the other has made room, or is round him. `makeWay()` decides who does what.
- A hull that does not fit where it stands may drive off whatever is in its way (`getsOff()`), but its middle never goes into a tile that is not drivable.
- `askParked()`: the same for one of ours who is parked (`parked()`: order done or on Defend or Ambush, not firing or under fire, not busy with supplies, and no enemy in `contacts` who could hurt him sees the place). `give` then has `parked: true`, `post`: he goes back to `final`, his own place, when nobody drives there any more (`backHome()`), and `after`: the one whose place lies behind his and who goes first. `asked` `{ at, n }` and `fixed`: twice in 40 s, or no place to go to, and then he stays where he is for half a minute. `askAt`: when the other one may ask again. In a plan a parked one of ours costs 4 a metre and not 25.
- Who asked and sees nobody of them get nearer to his new place for 4 s (`WEDGED`, `lets.asked`, `asked.left` and `asked.to`) backs off once (`lets.backed`) and they look for a place again. After another 4 s, or when the other one has stopped in the way, it is no use (`noUse()`): nobody asks them for a minute, and he takes another way or says that he cannot get through. `lets.round`: who gets no nearer for 5 s is not waited for. The place where a parked one makes room for a person's vehicle does not depend on enemy hulls that his side does not see.
- `shotFrom()`: `squad.cause` as a direction to look at. Of a weapon in `LANDS` (`morale.js`) only the place where it came down is known, so that is never a threat.
- `soldier.eyesOn`: until then a man in ambush keeps looking at the enemy he saw. `soldier.rounds` `{ x, y, left, n }`: how often he went round a hull without getting nearer to the end of his way. The fourth time he looks for a way that keeps clear of them all. `vehicle.left`: where he stood when he was sent. Who has not moved at all says so from 4 m on.
- An order of `why: 'crew'` (the run from a lost vehicle) is left alone by a commander for 20 s.
- `vehicle.pin` `{ x, y, n }`: how often he got wedged at that spot. After six times a vehicle on wheels breaks a tree there as well (`shoves()`).
- The plan of a person's order (`byHand`) knows only the enemy hulls that his side sees, and those out of action with `vehicle.known`, which one of his teams has had in sight. What it did not know is in `vehicle.blind`, and when they come to see such a hull in their way they look for another one. Orders by `ai` know them all.
- `vehicle.beside`: his place was taken by one of ours, so he stops beside it. An empty car that he may push does not take a place, nor does an enemy whom his side does not see. `squad.shortOf`: the place they last could not get to, because the same place gets no second line within 20 seconds and another one does. `squad.shutAt`: when a way out came to nothing. On foot the next try is ten seconds later, and until then the status is "Cannot get out: the way is closed".
