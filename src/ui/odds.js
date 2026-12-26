// Who is winning, as far as our side can know: what we have left, what we saw of theirs and what the reports said before the battle, the objectives,
// and the clock. The weights come from 300 battles between the two commanders: what each side has left decides far more than the ground it stands on.
const UNSEEN = 0.12;               // nobody can say that nothing is left of them
const HELP = 0.45;                 // fresh enemies: how much of the first force we count for every arrival
const STRENGTH = 3.4, GROUND = 1.2, MISSED = 0.3, HOLD = 25, LATE = 0.8; // GROUND: for what the attacker has taken, so nothing is lost or won at the start. MISSED: some of them fall where nobody of ours can see it. LATE: from this share of the time on the clock speaks for the defender
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

// What the player chose himself for a single mission is no secret. A little nearer to even than it is, for before the first shot nobody is winning.
const CHOSEN = { weaker: 0.75, even: 1, stronger: 1.33 };
export const chosen = mission => (mission ? CHOSEN[mission.enemy] : undefined);

// told: how strong he is against us before anything was seen, 1 for as strong as we are.
// { share, ours, theirs, mine, his, total, men, vehicles, key, text }. share: how much of the bar is ours, 0 to 1. ours and theirs: what is left of
// each side against what it came with, theirs by what we saw. key: 'good', 'even', 'warn' or 'bad'.
export function odds(battle, told = (battle.spec && battle.spec.reported) || 1) {
  const { blue } = battle.sides, saw = blue.saw || { men: 0, vehicles: 0, worth: 0, arrived: 0 }, total = battle.objectives.length, own = blue.committed || 1;
  const left = battle.strengthLeft('blue');
  // The first force is the one we were told about. If we have seen more of them than that, the report was wrong.
  const came = (blue.first || own) * told, all = Math.max(came * (1 + HELP * saw.arrived), saw.worth + inSight(battle)), rest = Math.max(all * UNSEEN, all - saw.worth);
  const mine = battle.objectives.filter(o => o.owner === 'blue').length, his = battle.objectives.filter(o => o.owner === 'red').length, weAttack = battle.attacker === 'blue';
  let x = STRENGTH * Math.log(Math.max(0.02 * own, left) / rest) + MISSED + (!total ? 0 : weAttack ? GROUND * mine / total : -GROUND * (total - mine) / total);
  const late = clamp((battle.time / (battle.timeLimit || Infinity) - LATE) / (1 - LATE), 0, 1); x += (weAttack ? -3 : 3) * late;
  if (weAttack) x += 4 * (blue.holdTimer || 0) / HOLD; else if (total && his === total) x -= 2.5; // everything is taken, and it only has to stay so. Their countdown is not for us to know
  if (blue.withdrawing) x = -6;
  const share = clamp(1 / (1 + Math.exp(-x)), 0.04, 0.96), [key, text] = share > 0.8 ? ['good', 'Winning'] : share > 0.58 ? ['good', 'Ahead'] : share >= 0.42 ? ['even', 'Even'] : share >= 0.2 ? ['warn', 'Behind'] : ['bad', 'Losing'];
  return { share, ours: clamp(left / own, 0, 1), theirs: clamp(rest / all, 0, 1), mine, his, total, men: saw.men, vehicles: saw.vehicles, key, text };
}
// What the enemies in sight right now are worth, by the head: who they are and how they feel about it is not for us to know.
function inSight(battle) {
  const ours = sum(battle.squadsOf('blue'), q => q.soldierIds.length), head = (battle.sides.blue.first || 0) / Math.max(1, ours);
  let n = 0; for (const id of battle.visible.blue) { const s = battle.soldier(id), v = !s && battle.vehicle(id); if (s ? s.side === 'red' : v && v.side === 'red') n += s ? 1 : 4; } return n * head;
}
