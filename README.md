# Last Known Position

A modern take on Close Combat, played in the browser. One camera zooms from a map of the whole war down to a single
street, and battles keep running while you look elsewhere.

**[Play it in your browser](https://tais.github.io/lkp/)**, on a computer with a mouse. Nothing to install, and your campaign is saved in your own browser.

**You never see what is true, only what your soldiers believe.** Enemies in sight have a thin red line round them. Pale figures
show where somebody was last seen, and that report can be old, or wrong. After each battle a replay shows what was really there.

![A battle in a village](docs/img/battle.jpg)

| | |
|---|---|
| ![The map of the war](docs/img/world.jpg) | ![Close to the street](docs/img/street.jpg) |
| The war: towns, roads, supply, task forces and reports of the enemy | The street: every man has a name, a weapon and nerves |

## What is in it

- **One zoom** from 26 towns down to one room with the roof off, without loading.
- **Every soldier counts.** Morale, suppression, experience, ammunition, cover, floors and lines of sight, for up to 20 squads a side.
- **Reports, not facts.** Your men misjudge numbers, mistake a rifle team for a sniper and lose sight of people. So does the enemy.
- **Many kinds of units.** Rifle, assault, machine gun, missile, sniper, mortar, engineer and drone teams, tanks, infantry fighting vehicles, air defence tanks, howitzers, rocket batteries and attack helicopters.
- **A lieutenant** who fights the battles you do not want to fight yourself, or leads one task force while you lead the other.
- **A war around it.** Supply lines, ports and airfields, field works, joint attacks, shelling, training, and an enemy command that lives by the same rules.
- **No dependencies.** Plain JavaScript, everything drawn and synthesised in code, no image or sound files in the game.

## Run it yourself

Needs [Node.js](https://nodejs.org). There is nothing to install and nothing to build.

```bash
npm start
```

Then open http://localhost:5178.

To play from another device on the same network, start it like this and open the address it prints:

```bash
npm run start:lan
```

It is made for a computer with a mouse and a screen of 1280 by 720 or larger.

## Controls

| Where | What | How |
|---|---|---|
| Everywhere | Zoom | Scroll, pinch, or double click a place |
| | Move the map | Right drag, middle drag, Space and drag, or arrow keys |
| | Pause, speed | Space, `+` and `-` |
| | Back to the world, next battle | `M`, the key left of `1` |
| | Clear the screen of panels | `H`. Every panel also folds with the arrow in its title. |
| World map | March | Drag a task force to a town, or click it and right click the town |
| | Several at once | Shift click them, on the map or in the list, or Shift drag a box. A right click on a town sends them all, and they arrive together |
| | Do not wait | On the card of a task force that waits for the others |
| | Raise and refill troops | `B`, or click your points. Choose a task force or a new one, where they come in, and the units, then Send for them. Planes, ships and trucks bring them |
| | Refill, train | On the card of a task force. Refill brings men, treatment, spare parts and lost squads, wherever it stands. Training takes 8 quiet hours and 10 points a squad, and two courses make a normal squad veteran. The bar beside every squad creeps up while it runs, and what they have learned stays when they have to leave |
| | Kits | The small squares on every squad: filled has it, outlined can be bought with a click |
| | Upgrade defenses | Click a town of yours where an engineer team stands: sandbags, trenches, strongpoint. The engineers stay until it is done |
| | Guns, rockets, helicopters | They fire into every battle in reach: 28 km, 46 km, and 52 km from an airfield. Select their task force to see the rings |
| | Shell a town | Click an enemy town in reach of your guns, then Bombard. It takes two hours, one load from every battery, and whoever holds it is shaken for six |
| | Supplies | They come by themselves, in small lorries over your own roads. Select a task force to see its supply line. Trucks in a task force make it last longer |
| | A battle starts | Take command, Spectate, or Auto-resolve. The clock waits for your answer. Close the card to decide later, then your lieutenant starts after 45 seconds |
| Battle | Select | Click, drag a box, `1` to `0`, double click for all of one kind. The tiles on the left are your squads, and the coloured head over them selects the whole task force |
| | Groups | `Ctrl` and `1` to `9`, or the plus under the tiles, stores what you selected. The number brings it back, twice quickly goes there. With two task forces, `1` and `2` are those |
| | What a tile says | Amber is pinned or short of ammunition, red is losing men or broken. The rest is in its tooltip |
| | The squad you selected | Its cards stand above the orders: every man with his weapon, ammunition and condition, or the vehicle with its hull, weapons and crew |
| | Dialogs | `I` Situation: objectives, what you know of the enemy, guns, Auto-resolve, Withdraw. `J` Reinforcements, `K` Radio. The battle runs on behind them |
| | Radar | The small map bottom right. Click or drag to look there, the wheel zooms, a right click sends the selected squads. `O` or the button in the corner folds it |
| | Default order | Right click the ground to move, an enemy or a pale figure to fire at him |
| | Enemy outside the screen | A red arrow at the edge for four seconds. Click it to go there |
| | Orders | `Q` move, `W` fast, `E` sneak, `R` fire, `T` smoke, `D` defend, `F` ambush, `X` stop |
| | Queue orders | Hold Shift |
| | Go-code | `Shift+G`, give orders, then `G` to start them all together |
| | Support | `Z` artillery, `C` smoke screen, `V` recon drone, `B` air strike, `A` rockets, `S` attack helicopters. A dot for every battery: full is ready, and with more than eight a bar for the share that is. With `Shift` all of them fire on one spot, and the circle grows with them. A smoke screen is always 40 m, from one battery |
| | Fill up | Bring a team within 20 metres of a supply truck, out of fire, for a quarter of a minute |
| | Opening fire | When you attack, call `Z`, `C` or `A` while you place your squads. It lands right after Begin. Click a cross to take it back |
| | Stay downstairs, or use every floor | `U`. Teams that settle in a house go upstairs by themselves |
| | Lieutenant on or off | `L`. With several task forces, the small sign on each head gives him only that one |
| | Send help | `J`, then click a task force. The time beside it is how long it needs |
| | Replay | After a battle, Debrief. `E` shows or hides the enemies |

Press `D` or `F` twice to defend or ambush right where the squad stands. Press one of them once and drag on the map to
choose the place and the direction to watch. Orders given while you place your squads start when you press Begin.

The number painted on a roof is how many floors the building has. Men upstairs see and shoot further, and a selected squad
shows what it can see. When you hear shells coming in, teams nearby run for cover by themselves.

There are three map sizes, with 14, 20 and 26 towns. You choose one beside the level when you start a campaign. The battlefield
has three sizes as well, for 10, 16 or 20 squads a side. It goes by the troops that meet.

The game saves by itself, also in the middle of a battle. `Esc` opens the menu, with the sound, the tips and every key.
The clock in the top bar is amber while the game is paused, and the speed that runs is green.
Cheats, in the top bar, are for trying things out.

## How the code is organised

| Folder | What lives there |
|---|---|
| `src/core`, `src/data` | Random numbers, geometry, and all unit, weapon and terrain values. Tune the game here. |
| `src/tactical` | One battle: map generation, movement, combat, morale, reports, AI commander, replay |
| `src/world` | The campaign: map, supply, task forces, transports, shelling, joint attacks, enemy strategy |
| `src/render`, `src/ui`, `src/audio` | Everything you see and hear. All drawn and synthesised, no image or sound files. |
| `src/game.js` | Ties it together: camera, running battles, input, saving |

`core`, `data`, `tactical` and `world` never touch the screen, so battles also run without a browser. That is how
they are tested, and how they could run on a server later. See [docs/DESIGN.md](docs/DESIGN.md) for the
design and [docs/CONTRACT.md](docs/CONTRACT.md) for how the parts talk to each other.

## Put it on the web

The game is a set of plain files with relative addresses: `index.html`, `style.css` and `src`. Any web server can host them, also in a
folder of a site, such as GitHub Pages. Everything runs in the browser and the saved campaign stays there.

## Test and balance

```bash
npm test
```

```bash
node tools/lab.mjs --seeds 20
```

The lab plays many AI against AI battles and prints win rates, durations, casualties by weapon and how often
reports were wrong. `--works 1` to `3` lets the defender dig in first, `--level` sets how well the enemy plays,
`--columns 2` attacks from two sides, `--size large` plays the largest field with two batteries a side, and `--unit aa` measures what a unit is worth.
