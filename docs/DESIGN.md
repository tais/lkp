# Game design

Working title: **Last Known Position**

You command a modern task force from a world map down to a single street. The map shows what your
soldiers *believe*, not what is true. Close Combat is the backbone; the rest is seasoning.

| Taken from | What we take |
|---|---|
| Close Combat | Teams of individuals with nerves. Orders are intent, not remote control. Soldiers persist between battles. |
| Door Kickers | Pause and plan, go-codes to sync teams, breaching. |
| Insurgency | Few hits kill, suppression matters, almost no HUD numbers. |
| Counter-Strike | Sound gives you away, short sharp fights, spend what you earned between fights. |
| Command & Conquer, Rise of Nations | Territory pays income, supply lines, attrition when cut off, armour and support. |

## Pillars

1. **The map can be wrong.** Enemies you cannot see right now are last known positions. They age, drift and
   fade. What gets reported depends on who reports it: calm veterans are precise, frightened recruits
   exaggerate, misidentify and sometimes report things that are not there. But where men look at each other, they
   see each other: reports are for everything behind the next wall.
2. **Soldiers are people.** Suppressed men hide, frightened men refuse, broken men run. The game must *always*
   say why ("Pinned: machine gun, from the church"). Players should be angry at the machine gun, not the game.
3. **One continuous world.** One camera zooms from the whole world to one soldier. Battles keep running while
   you look elsewhere, so several can unfold at once. Zooming in is how you take command; a lieutenant (AI)
   runs any fight you have not taken over.
4. **The truth comes afterwards.** After every battle a replay shows what was real, with the enemy or without him,
   and a short list of the moments where a report was wrong. Such a moment shows that one report on the map.
5. **Nobody cheats.** The AI commander acts on its own side's reports, with the same errors.

## The three scales (one camera)

- **World** (zoomed out): a printed military map. Territories with owners, income and roads between them,
  task forces moving, live battles pulsing with short radio headlines.
- **Region** (in between): the paper map dissolves into countryside around the site: fields, woods, roads.
- **Battlefield** (zoomed in): 256 × 192 m, 336 × 252 m or 416 × 312 m, whichever suits the troops that meet, with three, four or five places to take. Individually simulated soldiers and vehicles.
  A larger field is more town, not a wider one: more blocks, a park, flats, gardens at the edge; a second way round a village; a camp behind the hangars.

Clocks: 1x speed = 1 battle second per second, and one world hour per 20 s. Reinforcements marching on the
world map can therefore arrive in the middle of a battle, at the map edge they came from. The world clock slows to 0.4 while
you command a battle and stops while you place your squads. A new campaign starts with the clock stopped, and it stops again
for every new battle until you have answered its card.

## World layer

- 14, 20 or 26 territories (small, normal, large) on one fictional continent plus islands. Each has a kind (urban, village, industrial,
  farmland, airfield) that decides the battlefield and a bonus: urban income, industrial cheaper vehicles,
  airfield a jet and a recon drone for every battle, village faster recovery, farmland cheaper replacements and longer supply.
- A territory is in supply when it connects to its owner's capital through owned territories. Groups out of
  supply lose strength over time (attrition) and start battles with less ammunition and lower morale.
- Task forces: up to 10 squads. Move along links. Meeting an enemy group starts a battle. Squads are called after their task force: Castle 1, Castle 2.
- **Attacks are coordinated.** Task forces that go for the same town of somebody else arrive in the same moment and start one battle, each from its own road. The quick
  ones wait in the last own town, a column that is on the road already slows down, or goes in alone when the wait would be too long. Nobody turns round. "Do not wait" lets one go ahead. The enemy does the same.
- Between battles: raise task forces, refill them, train them, buy kits. A task force knows what it should look like, and one order (refill) brings men, treatment,
  spare parts and lost squads. Training takes 8 quiet hours and 10 points a squad, less when only some of its
  men can still learn. It works little by little: 0.15 a man in one course, up to veteran (0.6), so two courses take a normal squad there. Whoever is at the top teaches the others,
  who then learn up to twice as fast. Leaving or fighting ends it, and what they have learned stays. Elite only comes from battle.
- **Everything travels.** Fresh troops come by plane (1 hour), ship (2 hours) or gather in the capital (half an hour), go on by truck over own supplied roads, follow
  their task force and join its battle. They wait where the road is cut, land elsewhere when a place is lost, and can be lost with a town.
- **Support sectors.** New squads do not appear just anywhere. Everything lands in the capital and in ports, infantry also at
  airfields, helicopters only at airfields and the capital, and only while the place is connected and quiet. You choose which task force they join before you pay, or start
  a new one. Losing a port or an airfield is felt at once. The enemy lives by the same rule and walks weak groups back to refit.
- **Artillery is a unit.** A howitzer battery never enters a battlefield. It fires into every battle within 28 km (700 world
  units), its own included, while it stands still. No battery in range, no artillery and no smoke screen; air strikes need a supplied airfield, a
  recon drone either of the two. Guns that come within reach during a
  battle join in. Guns alone take no ground, defend nothing and are overrun, and are often lost with the ground they stand on.
  Rocket batteries reach further, attack helicopters furthest, from an airfield. Before an attack guns can **shell a town** for two hours: some men are hit, the rest is
  shaken for six hours, and field works may suffer. You only hear an estimate of what it did, and you hear it coming when the enemy does it.
- **Supplies.** On own connected roads nobody goes hungry. Beyond them stocks run down, slower just past the front and with trucks along. Shells do not come back by themselves: a howitzer has three
  loads, rockets one, helicopters two, and shelling a town takes one too. Whoever stands in the capital, a port or an airfield fills up there. Everybody else who runs short gets a **convoy** by itself,
  at most every three hours, over own ground from the nearest source. It is lost when the enemy is on that road or takes the town it is in. **Supply trucks** in a task force make it last about twice as long, fill
  its guns and, in battle, its teams. A battle uses up supply as well. All there is to see: one label on the card ("Supply 80%", "Shells 4 of 6"), amber when it runs dry within half a day, the supply
  line of the task force you select, red where it is cut, and small lorries on the road. There is nothing to load and no button for it. The enemy lives by the same rules.
- **Upgrade defenses.** One button on the town, never placing sandbags by hand. An engineer team in the town builds it, and stays
  until it is done: 1 sandbags (60 points, 3 hours), 2 trenches (110, 5), 3 strongpoint with bunkers and tank obstacles (170, 8).
  The game puts everything in place when a battle starts, facing the attacker. Works go down a level when the town
  changes hands. The enemy digs in too, and you only know of his works what somebody has seen.
- Enemy groups on the map are also only reports: strength is an estimate that ages.
- Win: take the enemy capital, or hold about 78% of the territories (11 of 14, 16 of 20, 20 of 26) for 6 hours. Lose the same way. The 6 hours stand still while a town
  that would break the hold is being fought over. A capital nobody defends takes 4 hours to fall, and you are warned.


## The air war (a choice for a new campaign, off at first)

Off means nothing at all: the same worlds, the same battles, no button and no word about it. On, both sides have three things more, at the same prices and with the same chances.
It is about seeing, like the rest of the game. It takes place on the world map and never on a battlefield.

- **Long range drone** (110 points, one to start with). A task force of its own. It flies to any town in an hour and circles there until it is sent elsewhere. Within 24 km it sees every column and lorry on the
  road, but only counts them, so lorries look like tanks. Men in houses it can only guess at. After two hours over a town it knows the runway there and every battery that has stood in the circle for an hour itself, in every town within its circle. That is good for six hours.
  Two drones that take turns do not add up: the two hours are those of a drone that is there now. Every airfield and the capital keep one drone in the air. While its base is fought over it waits on the ground, and it is lost with the town when there is no other airfield.
  What came free at the start, the drone and the Patriot, brings nothing back when it is sent home.
- **Cruise missile** (110 points a shot, a button on the card of an enemy town). It hits what a drone has found: the dearest battery there, or the runway, which is then closed for eight hours. It flies for an hour, however far.
  The capital and every airfield can each fire once in twelve hours, and nobody fires before hour 20. A battery that has driven off before the shot is not hit.
- **Patriot** (180 points, one to start with). By itself it fires once at every missile for a town within 28 km (7 in 10), and once an hour at a drone there (3 in 10). It has to stand still and be out of battle.
  Where it stands is the real choice: the ring covers less than half of our towns from the capital and two thirds from the best place. Whoever sees it fire knows where it stands for a day, and every ring says how old that news is. When one shows itself in a second town and could have driven there, the older mark goes. An air defence tank in the target town gets one more shot (35 in 100).
- **Fair warning.** Before every missile there was a drone in plain sight for two hours. Guns that drive into its circle later have an hour before he can fire at them. The message comes once for a drone over a town, when he can fire within three hours, and says what it sees and how long it takes.
  Before that, and when the same guns and runways were named in the last day, only the radio has it. When his missile is fired the clock goes back to normal speed. Every loss says what was hit, who lost it and why: no Patriot in reach, or which one missed.
  What our own missile did we only learn when a drone or somebody of ours can see the town.
- **Never men who can fight.** A missile hits a battery or a runway, nothing else. When a battle has begun there it comes down in open country. A battle feels the air war in three ways: guns that are gone, a runway that is closed
  (no jet, no recon drone, no helicopters) and better reports beforehand.
- **The enemy commander** sets aside a share of his income for missiles (12, 20 or 26% by level), 220 points at most. A new drone or Patriot he buys from his purse. His drone watches the town he wants next. When he can pay for a missile it looks for guns instead: where he knows of troops, near a town of his that was shelled, where guns stood before.
  It moves on after four hours without any, and stays over guns until they are hit. He hits guns that no Patriot he knows of protects, closes a runway before he attacks, and with points for one and a half missiles also a runway from which something flies: a drone, helicopters, a transport, or jets for a battle. With a full allowance he tries his luck past one Patriot.
  His own Patriot goes where it covers most of his guns. When a missile is nearly paid for, his other purchases wait for up to three hours. He does not dodge our drones.
- Not in it, on purpose: strategic bombers, armed drones, flight paths by hand, missiles at men, houses or income. Fighters may come later.

Measured on 26 December with whole wars and real battles, on Normal, on the normal map, 24 wars a line on the same seeds, for the simple player who leaves every battle to the lieutenant. An open war counts as half, and the error of every share is about 10 points.
Without the air war he won 58%. With it 67% when he leaves it alone, and 56% when he uses it. A war took 142 to 160 hours. All of these are within chance of each other.
The enemy fired 4.3 missiles a war at the player who leaves it alone and 2.8 at the one who uses it, 3 of these 48 wars had none, and there were about three warnings for a missile. He spends 12 to 13% of his income on it. This player hardly has guns, so four in five went at runways.
A player who buys guns and leaves the air war alone was fired at 5.4 times a war, two in five times at his guns, and won 53% (16 wars). In quick wars without real battles Easy has about half as many missiles as Normal, and Hard about as many as Normal in a shorter war. Easy, Hard and the other maps were not measured with real battles.

## The main menu
Whoever opens the link has never seen the game, so the first page has a title, one line and a few large buttons, each with a sign and one short line. Somebody
new sees New campaign and Single mission equally strong. Somebody with a save, or a mission left halfway, sees one strong button that goes on with it. The
choices, the warnings and the help are on pages of their own in the same panel. The title, Back and Start keep their places, and no page is longer than
the window at 1280x720. One line explains the choice under the mouse, or the last one made, instead of a text under each of them.
The second click of a double click never presses anything on a page that has just come. Losing a long campaign is the worst that can happen here, so the last one
replaced is always kept, and beside it the longest of those before it. The page says when a third one goes for good. A tab never writes over what another tab saved since.
On a phone the first press on Start says that the game needs a computer with a mouse, and the second one goes on.
How to play has two short groups, the battle first. A mission shows only that one, and drones are in it only with an air war.

## Single missions
One battle without a campaign, the quick way to try the game. The town, the land around it, the roads and the hour come from the dice, the rest from a few
choices. The page shows our squads with their signs and his as empty frames: how many, never what. There a minute is a minute, so a night stays a night. Even means that both sides are worth the same in points. A weaker enemy has 0.7 of that, a stronger one 1.35. Measured with the lieutenant
leading ours, 40 even battles each: attacking we win 48% of the small ones, 50% of the medium and 58% of the large, defending 68, 58 and 63%. In the
middle they take 5 to 9 minutes at normal speed. Small ones against a weaker enemy are won 8 or 9 times in 10, against a stronger one 3 or 4 times.

## Battle layer

A battle begins with a card on the world map: take command, spectate (the lieutenant fights, you watch), or auto-resolve (the
lieutenant fights it out in a few seconds, by the same rules). The clock waits for the answer. Closed without one, the lieutenant
starts after 45 seconds. Any order given while spectating takes command after all.

Deploy inside your zone, press Begin, then real time with pause. Orders: move, move fast, sneak, fire, smoke,
defend, ambush. Orders can be queued, held for a go-code, and given before the battle begins. Defend and ambush take a direction by
dragging. **Guns that count.** Nothing is bought during a battle. Every battery in range has its own three loads and its own reload, thirty to forty seconds: two batteries fire twice as often, or both at once on the same spot (Shift).
What is fired is gone until trucks bring new shells. Shells are heard coming, on both sides, and teams nearby run for cover.

**Up to twenty squads a side.** The field grows with the troops: up to five squads that can fight on the stronger side small, up to twelve normal, more than that large, and a capital is at least normal. Every squad
is a tile on the left, under a head for its task force that selects all of it. `1`, `2`, `3` bring the task forces, Ctrl and a number stores a group of your own, twice quickly goes there. Several squads
sent to one place stand in a line across their way, vehicles behind, trucks last.

**Who sees whom.** Finding a man takes luck, distance, light and cover. Keeping an eye on him does not: he stays in sight as long as somebody who can look has a line to him, usually
some seven seconds, and is gone a second after he steps behind a wall. Lying still in bushes, sneaking, an ambush and the night still hide people, until the first shot. A pinned man sees nothing new and only
keeps an eye on who is within 30 metres, or within 60 and firing. Seeing across the field is not killing across the field: the first rounds at a new target find the range, it takes some ten seconds
until the aim is as good as it gets, and beyond 55 metres it never is. A team in ambush holds its fire when a stray round lands beside it, and only answers a target within 70 metres.

**Building height counts.** Teams that settle in a house spread over its floors by themselves: snipers high, machine guns one or two
flights up, half a rifle team at the first floor windows, launchers and mortars at the door. From upstairs you see and shoot over hedges, walls
and lower roofs, and down behind cover. It also takes time to come down, shells on the roof find the top floor first, and a house can
come down under you. Nobody has to order floors; "Stay downstairs" is the only choice. The number painted on a roof is its floors.

**Opening fire.** Whoever attacks may plan artillery, smoke and rockets before Begin. They land three to eight seconds after it. It pins two or three teams for half a
minute and costs the defender one or two men, so it is worth having, and no more than that. The enemy and the lieutenant do the same, on what the map tells them.

**Cars in the way.** A car that was left behind stops nobody on tracks. With room he drives round it, else he pushes it aside, and he drives over it when it is burnt out or cannot go anywhere. A tank moves another tank too, slowly. On wheels nobody pushes anything. What is left of a car under the tracks is sheet metal and a tyre, not stones.

**Corners.** A vehicle takes a corner only when its whole hull gets round it. With a corner in its side it slips off, a metre or two at most, else it backs up and turns. Who cannot get where he was sent says so on the radio. Nobody backs off the map, and vehicles start on free ground.

**Room for each other.** Our own people get out of the way of a vehicle that is on its way: to the side, or to a doorway or the end of the street when there is a wall, and back to their places when it is past. Under fire they pick a spot with cover, and do not leave it for a worse one. Who is pinned or hit is dragged to the side where there is room. Hulls are solid: a column keeps a few metres between its vehicles. When two meet in a street, one drives round the other if there is room, else the one with the shortest way out backs out of it and waits until the others are past. For somebody who only passes a vehicle waits. When its place is taken it stops beside it, and says so when that is more than 6 m away.

**Nothing ends without a word.** A way out that is closed, smoke that cannot be brought within reach, a street that is shut, or filled by a parked vehicle, when a team wants through it: one line on the radio says what cannot be done, and the list does not go on as if it were being done. Smoke that would land in the wrong place is not fired.

**The start line.** Villages, farmland and all but the largest airfields have a line of old walls, trees and double hedges some 20 m in from the edge where the attacker comes in, with gaps of 8 m for vehicles. A task force that comes in from another side finds one there too. His lieutenant forms up behind it, where the fewest windows look at him. Everybody lies low and holds fire while the guns speak and the drone has a look. After 12 to 25 seconds the attack begins, or sooner when two teams are found out.

**Farms.** On the two larger fields a farm is worth holding: stone walls where a fence stood, small walled closes against its sides, a dry ditch that wanders around it with rows of trees along parts of it, and a second line of sandbags on the side the attack comes from. The wide fields begin behind that. It serves whoever is there, so an attacker who gets into the ditch has it too.

**Rockets, helicopters, air defence.** One salvo, and then the battery waits for its next convoy: 24 rockets over a wide circle, which keep every head in it down, kill in the open and do little in
houses and works. Attack helicopters circle over a spot for 22 seconds and shoot at what your side sees there, armour first. They are real aircraft over the field:
machine guns can drive them off, and one that is shot down is lost for the campaign. An air defence vehicle that is alive, with a crew that is not hiding from fire, brings down
about six in ten jets before they drop anything, two in three drones and half of the helicopters. So it is worth protecting, worth hunting with shells, and nobody who knows
about it sends aircraft. In the next sector it still gets one in four.

**Command team and command vehicle.** Both bring artillery and rockets in three seconds sooner, and closer together. The vehicle steadies teams over 45 metres, also under fire. Losing it is felt by everybody.

**Supply trucks.** They stand at the back. A team within 20 metres that is not under fire fills up in a quarter of a minute, and one truck has enough for six teams. Unarmed, and a loaded one burns for minutes: hide yours, hunt his. Led by an officer
a truck parks once and waits. It leaves only when somebody can hit it where it stands, or when the fight has gone too far ahead to walk back to it.

**A place in trouble.** Whoever defends looks at every place each time he thinks. Armour that waits in the back drives out and shoots at whoever attacks, and nobody goes to take a place back
before every other one keeps enough men for the enemies near it. The enemy commander does the same, and on Easy he does it badly.

**A lieutenant for a part.** With several task forces in one battle he can lead one while you lead the other. He then leaves the guns to you.

**Armour needs an escort.** Rockets come out of windows and a tank sees little from inside. So between houses the infantry goes first and vehicles follow through streets our men have
been in, from one place to shoot from to the next. On open ground they may lead. In defence a hull stands against a house with a long view and infantry close by, never on a crossroads.
Without infantry they stay outside and shoot. The enemy and the lieutenant both play like this, and the lieutenant says so now and then. Air defence keeps further back, never
ahead of half of the infantry and never alone, the command vehicle never goes looking for a fight, and each vehicle works from the side its own task force came in by.

**A town that was shelled before the battle** is held by shaken men who get less out of their works. They get over it in about ten minutes.

**Several task forces** that arrive together fight one battle: they share the places on the field (10, 16 or 20 a side) and each starts at the edge of its own road, so an attack from two sides comes from two sides.
The others stand by as reserves behind their own edge, and come in when there is room.

Taking a place: it goes to the side with at least twice as many men inside. Men who are pinned do not count, a crewed
vehicle counts as two. So the way in is to pin the garrison first and then walk in; the last man in the cellar does not
have to be found. Every place lost costs each defender morale.

Ends when: the attacker holds every objective for 25 s; a side's force morale collapses; a side withdraws;
or the time runs out, after 15, 20 or 25 minutes for the three sizes (the defender keeps the ground). A beaten defender still fights for his last place for
up to 75 s while the attacker is at its door.

Balance target for equal forces, both sides played by the AI: the defender wins 48 to 58%, most battles last 4 to 12
minutes, 5 to 15% of reports are false. `tools/lab.mjs` measures it. On 25 December, before round six, the defender won 53% on the small field (80 battles) and 58% on the normal one (40), 53% on the large one (30).
With the new eyes it was 50 to 53% on the small field, median length 5.1 to 5.8 minutes, and attackers were shot at their own start edge.
After the balance round (start line, better farms, attackers who lie low first), with seeds from 2000 up: 53% on the small field over 380 battles, median length 5.6 minutes, first sight after 23 seconds (it was 10), one to three men hit in the first minute (it was two to five).
By kind: village 52%, farmland 54%, airfield 52% (100 each), towns 62% and industry 50% (40 each). On the normal field 52% over 84, 7.4 minutes. The large one was measured before the last change to the start line: farmland 50% over 140, airfields 44% over 120.
The gaps in the start line decide more than they seem to: with longer walls and gaps of 7 m the defender won 58% in open country, and tanks drove long ways round. Nearly all battles end because one side has had enough, hardly any because the attacker holds every place.
With field works of level 1, 2 and 3 it was about 70, 75 and 81% before these larger fields. A campaign is meant to be lost by doing nothing.
There are three levels (`LEVELS` in `world.js`): the number of enemy task forces (four, five or six for every three of ours), our own purse (Easy starts with 420 points), how early and how boldly he
attacks, how much his guns and aircraft have to fire, and how well his officers work together. A town pays him what it pays us on every level. For a simple player who leaves every battle to the lieutenant, easy is
meant to be won nearly always, normal about two times in three, hard about one time in three. Measured with whole wars on 25 December, after the balance round, on the normal map, where a war that is
undecided after 260 hours counts as half: easy 94% over 16 wars (error 6), normal 66% over 48 (error 6), hard 38% over 32 (error 8). Normal on the small map 62% over 16 (error 12), large not measured. Whoever does nothing loses, on easy too (4 of 4 on normal, 4 of 4 on easy).
One group more or less is a big step: on hard seven groups gave 1 win in 14 wars and six gave 11 in 32, on normal six gave 48% and five 66%. A tenth more or less income could not be told from chance.
Undecided were 0 of 16, 7 of 48 and 2 of 32: both sides kept taking towns from each other and nobody came to the 16 he needs. This player goes for one town at a time and leaves his own without a guard.

## Help and shortcuts

- The bar for placing squads begins with what wins this battle: "Take all three flags in 15 minutes", or "Hold one of the four flags for 20 minutes". The flags in the top bar say it again under the mouse.
- The menu of the game has one height, so its buttons stand still whichever page is open.
- **The Forces screen** (`B`, the points, Raise troops, Add squads) lies in the middle of the map and stops the clock. Left the task forces with Refill and Train, in the
  middle where troops come in and which ones, right the task force you are putting together. Nothing is paid before "Send for them". The screen then stays open for the next task force, until you close it. "Reset" takes out what was picked and not sent for.
  Marching has no buttons: click a task force, or several with Shift, and right click a town.
- Kits are small squares on every squad row and once for the whole task force: filled has it, outlined can be bought with one click, dim is not possible now. Five columns, the same in the head and in every row, and the button is as high as its row.
  Experience is four pips and a bar towards the next one. In training the bar is blue and its end blinks while it creeps up.
- **The panel of a sector** begins with what can be pressed: Zoom in and Raise troops, the defenses, or the guns when it is not yours. Then the labels, then the lists, so nothing that grows can push a button away.
  The task forces there are small counters of one size, two beside each other: the colour on the map with the number of squads in it, the short name, and what it is made of as kind and amount, with what most points went into first.
  There is a sign only when something is wrong or going on: a lorry for short of supplies or shells, a struck out tank for nothing against tanks, an hourglass for training, a line at the bottom for losses, a blue number for squads on their way.
  A long list scrolls in its own box. The list of all task forces has kind and amount too, and in the Forces screen the free places stand behind it.
- First steps: four on the world map while the clock still stands still, six in the first battle, one about refilling losses.
  Each ends by doing it. The Tips switch in the menu starts them again.
- Labels instead of sentences where that saves room, with the explanation under the mouse. Every panel folds, cards close, and
  `H` clears the screen.
- Mistakes of the hand are forgiven: a click that slips a little is still a click, dragging a task force sends it, dragging
  anything else moves the map.
- One task force or several: Shift click adds one, Shift drag draws a box, and a right click on a town sends all of them.
- In an air war: `V` on the map selects the drone, again the next one. The card of every town he holds has the row Missile, always in the same place, with one line that says what the drones know. A dim button says why when it is clicked. Three tips come first, also for somebody who finished the others long ago.
- `B` on the map opens the Forces screen. The clock stands still as long as it is open and goes on as it was.
- A click that sends nobody says why, on the map and in the bar with the orders.
- Cheats (top bar): points, support, seeing every enemy and so on, to try things out. A choice at the start of a campaign, off at first, and it holds for all
  of that campaign. A campaign from before that choice keeps its button. A single mission has none.

## The battle screen

At rest nothing covers the field except the top bar, a narrow rail of tiles on the left and the order bar. Icons over text, information behind a button.

- **Nothing moves.** A button keeps its place and its width while it is on the screen. What changes its words has room for the longest of them, and what appears and goes has a place of its own.
- **Rail.** One column, also with twenty squads: a tile for each squad with its sign, its men as pips, its key. Whoever is still to come has an empty place already. The border says how it goes: amber is pinned or short of ammunition, red is broken or losing men now. A flash means it fires. Everything else is in the tooltip.
  A tile keeps its place when its squad falls. With several task forces each has a head in its colour, with a small sign for who leads it: you or the lieutenant. Squads nobody announced go last, under a second head of their task force.
  A crew that lost its vehicle keeps the old sign, struck out, on the rail, in the cards and on the field, and the cards say it in two words: Tank lost.
- **Tips.** One card under the top bar, beside the rail. Only when you place your squads on that very ground does it stand on the other side, from the start. It folds where it stands and never moves during a battle.
- **Order bar.** Support, Hold and Go are always there, the orders appear with a selection. Every key has one place for good. What is not there now, a gun nobody has or an order without a squad, leaves its place empty.
- **Cards.** One selected squad shows itself above the order bar: what it is doing, nerve, fire, cover and range, and then a card for every man with his weapon, his nerve, what he has left and one word when something is wrong.
  Who fires lights up, the dead stay as dark cards. A vehicle is a picture from above with its armour as thick and thin lines, its hull, its guns, its crew. Only what the battle really keeps is shown. Several squads are a row of signs.
- **Top bar.** Objectives as flags with a ring while they are contested, a blue and red bar that says who is winning, the time left. Then Situation, Reinforcements, Lieutenant and Radio. Three of them open a dialog, one at a time, and the battle runs on behind it.
- **Radio.** The last three lines that matter stand bottom right for six seconds, shortened. The dialog has all of them in full.
- **Radar.** A small map in the bottom right corner: our squads as dots in the colour of their task force (vehicles are squares, the selected ones yellow), enemies in sight as red diamonds, older reports as
  hollow ones that fade, the places as rings in the colour of who holds them, and a frame for what is on the screen. A ring says where a squad is hit or shot at while you look elsewhere, where shells land and
  where new squads come in. No words on it, and nothing the field does not show. `O` folds it, and its button never moves.
- **Paused is amber**, with a line under the whole top bar. Running is green. Battles have the same colours in the top bar and on the world map: amber waits for a plan, red is being fought,
  grey is led by the lieutenant, green is won, dark red is lost.
- On the world map a tip folds the panels under it for as long as it is there, and the card of a town goes along with the task force that leaves it. News is told once: a note on the map when you look there, a message when you do not.

## Look

- World scale is a printed topographic staff map on warm paper. Zooming in turns paper into real terrain.
- The battlefield is a painted view from the air in muted colours. Trees are painted leaf by leaf, twelve for each landscape: broad leaves, palms and dusty olives, spruce, pine and birch. A wood mixes them in groups, a garden keeps to one kind. The sun is warm, the shade cool, every tree throws a shadow of its own shape, and the foot of a wall is softly darker.
- **An enemy in sight** is found at a glance and stays calm: himself in his own clothes with one thin red line around him, faint grey steps behind who walks, and one dark plate with a red edge for each team with its sign and the number of men in sight. From far away he is a small plain red figure. Nothing red lies on the ground.
  He is seen from above, like everybody else, and he moves.
- **Men and vehicles** are seen from straight above and told apart by light before colour: ours pale and cool, his dark and warm. A man is read by his posture and his weapon, and by the shadow of somebody who stands, kneels or lies. Vehicles wear camouflage, mud of the land they drive through, and what their crew carries along. From far away the small things and most patches are left out, so a tank stays a tank. The dead lie still and grey, without blood around them.

- **Your own people** have a thin even line around their real shape too, pale and cool, calmer than the red one. Every man and the vehicle of a chosen squad have a thick yellow line, so you see who belongs to it across three houses or in the bushes; the squad under the mouse has a white one.
  Under trees and in smoke the line is as faint as the man, the wounded have hardly any and the dead none. Each squad has one plate in the full colour of its task force: its sign, its number and a small arrow that points at it. The name and a stroke for every man come when it is the only one chosen or under the mouse.
  Trouble hangs on the side of the plate, the bar at its foot only shows once somebody is missing. A plate hangs above its men, covers nobody and slides when it has to move. Close by it is a little smaller.
- **What you believe** never moves. It is a pale figure drawn from the side, like the figure on a sign: standing, kneeling or lying, with the weapon he had. It stands where he was last seen, or loosely around the
  place of a report, duller when that place is uncertain, and fades as the news gets old. A noise is a small smudge with a question mark. The age stands beside it, the rest is under the mouse.
- A shot from somebody unseen shows as a small red flash near the place he was reported, and the first metres of the tracer. It is a hint, not a position.
- **Every order has its own colour**, after Close Combat, the same on the field, as a dot in the corner of its button and in the card of the chosen squad: move light blue, move fast purple, sneak ochre, fire orange, smoke white grey, defend deep blue, ambush green, and a quiet pale one for whoever holds.
  The colour is never the only sign: move is a plain line, fast has small arrow heads along it, sneak is short dashes, fire is a thin line to an aiming mark and smoke one to a small cloud. A chain shows every leg in its own way with a dot between them. The line of the lieutenant's orders is the same.
- **Which way they look** is one piece of a circle just outside the squad, thick in the middle, with ends that run out and a small arrow outward: whole for a defence, broken for an ambush, thin and pale for a squad that only holds. The soft light on the ground is what a chosen squad can see.
- **The chosen squads are clear, the rest is calm.** Chosen: thick lines on a dark edge. Under the mouse: halfway. Everybody else: thin and faded, a small arc without an arrow, no arc for who only holds, and for fire and smoke only the first bit of the line and the mark. With a new order in hand the old lines of the chosen step back, and the new one is the clearest thing on the field.
- The calls on the guns are **blue pencil**: slightly wobbly lines. The circle for a call on the guns is as wide as what is going to land, for one battery or for fifteen. Red pencil is only left for warnings such as incoming shells.
- Under fire the picture rolls slowly, 8 pixels at most, hardly at all while squads are selected, and not at all with reduced motion.
- Field works light up in blue pencil with a word beside them while you place your teams, and disappear when the battle begins. His get the same
  in red, one by one, once somebody of yours has seen them: the word for twelve seconds and in every pause, the outline for good.
- Aircraft are true, not believed: everybody sees them, so they are drawn solid for both sides, with a shadow that tells how high they are.
  Fire you called for yourself shows as smoke above the roofs, also where nobody looks. What it did there you only learn by looking.
- One yellow (`#ffd75e`) for what is selected, on every map and in every list. Squads carry the colour of their task force on their plate.
- **In the air** everything is true, so it is drawn solid: a small aircraft that circles over a town, a dart on a rope of blue or red smoke with the time it still flies beside its target, the white streak of a Patriot, and a cross with the hours over a closed runway.
  The circle of our drone shows only while it is chosen. All of it stands still with the clock, and with reduced motion nothing circles or flickers.
- Lorries are army lorries: a boxy cab, a canvas cover on hoops, three axles. Ours are olive with a white star, his drab brown with a red mark. Air defence is a tracked gun carrier, a Gepard for us and a Shilka for him.
- Interface: dark olive-charcoal panels, off-white text, hairline rules, condensed sans capitals for labels,
  monospace for radio traffic. No neon, no glow, no gradients on buttons, no emoji.
- Palette: ink `#1c1f1a`, panel `#262a23`, line `#3d4338`, paper `#e6dfcc`, text `#e9e6da`, muted `#a3a694`,
  blue pencil `#4d8fd6`, red pencil `#d8452e`, amber `#e0a030`, green `#7fa35a`.
- Fonts (system only): labels `"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif`,
  text `"Avenir Next", "Segoe UI", system-ui, sans-serif`, radio `ui-monospace, Menlo, Consolas, monospace`.
- The ground is made of something: grass of blades, earth of clods, rows of crops that follow the field, with thin places and corn that lies down. Kinds of ground grow into each other in tufts and stalks. People leave traces: ruts with grass between them, a path from every door to the road, a bare strip along the walls, puddles, leaves under a wood, a stone or a plank here and there. All of it is quiet, nothing on it is taller than a boot, and it tells nothing about trenches, bunkers or objectives.
- **Houses and fire have a past.** Roofs are faded, mossy and mended, with chimneys, gutters and vents, calm behind the number and open to the rafters where a shell came through. Without the roof you see plaster, brick and rooms somebody lived in, all of it darker than any man.
  Smoke has a side in the sun and hides exactly as much as it always did. A shell throws earth, a tank gun sweeps up dust, a wreck burns with black smoke, glows at night and smoulders for a minute. A wall of smoke is calm, with large and small billows and torn edges.
- What was left behind before the battle has its own story: a car in the street has rust, dents, broken glass or a flat tyre, a jet on an airfield faded camouflage and covers that are gone. Tracks press soft bars into earth, wheels two plain strips, and both leave little on hard ground.

## Built so it can grow into large-scale PvE

The first version is single-player. Later, many players should be able to fight the AI together on one shared
world map, with the simulation running on a server. To keep that door open:

- The simulation (`core`, `data`, `tactical`, `world`) knows nothing about screens, input or sound.
- The only way to change a battle or the world is a plain JSON command. Same seed + same commands at the same
  ticks = the same battle. Every battle keeps its command log, so this can be tested.
- Commands carry `by` (who gave it, default `'p1'`), and squads carry `owner`, so several commanders can share a side.
- What a client may know is already separated from what is true (`contacts` and `visible` versus everything else).

## Not in the first version

Multiplayer, naval and fixed-wing units on the map. Planned but not built: helicopters that bring
squads into a running battle, and advice on the world map about armour nobody can stop.
