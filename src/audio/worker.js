// Renders the sounds beside the main thread, so the first seconds of the game do not stutter. See GameAudio.render().
import { renderSound } from './synth.js';

self.onmessage = ({ data: { list, rate } }) => {
  for (const [name, variant] of list) { const data = renderSound(name, variant, rate); self.postMessage({ name, variant, data }, [data.buffer]); }
};
