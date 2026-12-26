// Hotkeys as shown in tooltips. The game loop handles orders, go-codes and speed (see game.js);
// support calls, mute and the replay keys are handled by the interface itself.
import { ORDERS } from '../data/units.js';

export const SUPPORT_KEYS = { artillery: 'Z', smoke: 'C', recon: 'V', airstrike: 'B', rockets: 'A', gunship: 'S' };
export const KEYS = {
  pause: 'Space', go: 'G', hold: 'Shift G', stop: 'X', floor: 'U', lieutenant: 'L', begin: 'Enter', world: 'M', mute: 'N',
  clear: 'H', forces: 'B', /* on the map, in a battle it calls the air strike */ nextBattle: '`', slower: '-', faster: '=', enemies: 'E',
  situation: 'I', help: 'J', radio: 'K', // the dialogs of a battle
  radar: 'O',
  drone: 'V', // on the map, and only in a campaign with an air war. In a battle it calls the recon drone
};
export const orderKey = type => (ORDERS[type] ? ORDERS[type].key : '');
