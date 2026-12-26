import { Game } from './game.js';

const game = new Game(document.getElementById('view'), document.getElementById('ui'));
window.game = game; // handy in the browser console
