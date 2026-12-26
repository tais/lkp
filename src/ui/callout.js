// One card at the bottom of the world map: who takes this battle, how an automatic one is going, and how it ended.
import { h, setText, setAttr, show, onPress } from './dom.js';
import { icon } from './icons.js';
import { tip } from './tooltip.js';
import { cap, crewText, listText, mmss, plural } from './format.js';

// Shared with the deployment bar inside a battle.
export const spectateTip = { title: 'Spectate', text: 'Your lieutenant fights, you watch. Give any order to take command after all.' };
export const autoTip = { title: 'Auto-resolve', text: 'Your lieutenant fights it out in a few seconds, by the same rules. Help still on the road comes too late.' };

export class Callout {
  constructor({ actions }) {
    this.title = h('h2'); this.text = h('p'); this.id = null; const go = name => () => actions[name](this.id);
    this.lead = tip(onPress(h('button.primary', { text: 'Take command' }), go('takeBattle')), { title: 'Take command', text: 'Place your squads and lead them yourself.' });
    this.watch = tip(onPress(h('button.quiet', { text: 'Spectate' }), go('spectate')), spectateTip);
    this.auto = tip(onPress(h('button.quiet', { text: 'Auto-resolve' }), go('autoResolve')), autoTip);
    this.debrief = tip(onPress(h('button.primary', { text: 'Debrief' }), go('openDebrief')), 'How it went, who was lost, and a replay with the enemy in it.');
    this.close = tip(onPress(h('button.head-btn', { html: icon('close'), 'aria-label': 'Later' }), go('dismissCall')), () => (this.kind === 'ask' ? 'Decide later. If nobody does, your lieutenant takes it.' : 'Close.'));
    this.bar = h('i'); this.meter = h('span.bar.wide', null, this.bar);
    this.el = h('section.panel.callout', { 'aria-label': 'Battle', role: 'status', hidden: '' }, h('div.callout-text', null, this.title, this.text, this.meter), this.lead, this.watch, this.auto, this.debrief, this.close);
  }
  // calls: [{ kind:'ask'|'running'|'done', id, name, ... }], the most urgent first.
  slow({ calls = [], waiting = [], mode }) {
    const c = calls[0]; show(this.el, !!c && mode !== 'battle'); if (!c) return;
    this.id = c.id; this.kind = c.kind; setAttr(this.el, 'data-kind', c.kind);
    show(this.lead, c.kind === 'ask'); show(this.watch, c.kind === 'ask'); show(this.auto, c.kind === 'ask'); show(this.debrief, c.kind === 'done'); show(this.meter, c.kind === 'running'); show(this.close, c.kind !== 'running');
    const more = calls.length > 1 ? ` ${calls.length - 1} more waiting.` : '';
    if (c.kind === 'ask') {
      setText(this.title, c.attacking ? `We attack ${c.name}` : `${c.name} is under attack`);
      setText(this.text, `${plural(c.squads, 'squad')} of ours${c.columns > 1 ? ` in ${c.columns} task forces${c.edges > 1 ? `, from ${c.edges} sides` : ''}` : ''}${c.enemy ? `, against a force reported as ${c.enemy}` : ', against an unknown force'}.${c.works ? ` ${c.attacking ? 'They are' : 'We are'} dug in: ${c.works}.` : ''}${c.shaken ? ' The shelling has shaken them.' : ''}${support(c)} ${Number.isFinite(c.left) ? `Your lieutenant starts in ${mmss(c.left)}.` : c.stopped === false ? 'Your squads wait for you.' : 'The clock waits for you.'}${more}`);
    } else if (c.kind === 'running') {
      setText(this.title, `Fighting at ${c.name}`); setText(this.text, `${mmss(c.time)} into the battle. ${c.hits ? `${c.hits} of ours hit.` : 'No losses yet.'}`); this.bar.style.width = `${Math.round(c.done * 100)}%`;
    } else {
      const { change } = waiting.find(w => w.territoryId === c.id) || {}, ours = !!change && change.ownerBefore === 'blue', lost = change ? change.losses : {}; // the same words and the same count as in the debrief
      setText(this.title, c.won ? (ours ? `${c.name} held` : `${c.name} is ours`) : change && !ours ? `Attack on ${c.name} failed` : `${c.name} is lost`);
      setText(this.text, `We lost ${plural(c.ours, 'man', 'men')}${lost.crew ? `${crewText(lost)},` : c.aircraft ? ', our helicopters among them,' : ''} and have ${c.wounded} wounded. They lost ${plural(c.theirs, 'man', 'men')}.${more}`);
    }
  }
}
// " 2 batteries, rockets and helicopters in range." Nothing at all when nobody asks who fires.
function support({ guns, rockets, gunships }) {
  const have = [guns && plural(guns, 'battery', 'batteries'), rockets && 'rockets', gunships && 'helicopters'].filter(Boolean); return have.length ? ` ${cap(listText(have))} in range.` : guns === 0 ? ' No guns in range.' : '';
}
