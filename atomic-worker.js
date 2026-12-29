// Silnik atomic chess w osobnym wątku, żeby plansza nie przycinała podczas myślenia bota.
import { search } from './atomic.js';
onmessage = (e) => postMessage({ id: e.data.id, res: search(e.data.fen, e.data.opts) });
