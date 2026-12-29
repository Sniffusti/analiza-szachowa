// Graj: boty-kotki, Kariera (rosnący ranking), własny ranking silnika, gra online (link dla znajomego
// i matchmaking przez PeerJS – bez serwera), partie na lichess (Board API po zalogowaniu).
import { Chess } from './vendor/chess.js';
import { AtomicChess, search as atomicSearch } from './atomic.js';
import { Engine, WASM_ID } from './engine.js';
import * as C from './classify.js';
import { idb } from './store.js';
import * as fx from './fx.js';
import { materialHtml } from './material.js';

let A;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const engine = new Engine('play');

// ---------------------------------------------------------------- boty-kotki
export const BOTS = [
  { name: 'Kłębuszek', elo: 250, cat: 0, say: 'Miau! Dopiero uczę się, jak chodzi skoczek…' },
  { name: 'Puszek', elo: 400, cat: 1, say: 'Lubię gonić bierki jak kłębek wełny.' },
  { name: 'Psotka', elo: 550, cat: 2, say: 'Czasem coś zostawię bez obrony. Złap to!' },
  { name: 'Mruczek', elo: 700, cat: 3, say: 'Mrr… zagrajmy spokojnie.' },
  { name: 'Figa', elo: 850, cat: 4, say: 'Znam już kilka pułapek debiutowych!' },
  { name: 'Rudzik', elo: 1000, cat: 5, say: 'Nie oddam ci tak łatwo hetmana.' },
  { name: 'Miłka', elo: 1150, cat: 6, say: 'Lubię rozwinąć figury i zrobić roszadę.' },
  { name: 'Zefir', elo: 1300, cat: 7, say: 'Liczę na dwa ruchy do przodu. Uważaj.' },
  { name: 'Tygrysek', elo: 1450, cat: 8, say: 'Atakuję króla przy każdej okazji!' },
  { name: 'Sierściuch', elo: 1600, cat: 9, say: 'Widzę widełki, zanim ty je zobaczysz.' },
  { name: 'Kicia Mistrzyni', elo: 1800, cat: 10, say: 'Gram jak mocny klubowicz. Powodzenia!' },
  { name: 'Szary Kardynał', elo: 2000, cat: 11, say: 'Pozycja to moja specjalność.' },
  { name: 'Cień', elo: 2200, cat: 12, say: 'Nie zauważysz, kiedy przegrasz.' },
  { name: 'Złoty Lew', elo: 2400, cat: 13, say: 'Mistrzowski poziom. Daj z siebie wszystko.' },
  { name: 'Pantera', elo: 2650, cat: 14, say: 'Arcymistrzowska precyzja. Mrrrau.' },
  { name: 'Arcykot', elo: 2900, cat: 15, say: 'Najsilniejszy kot w okolicy. Spróbuj mnie pokonać!' },
];
const GROUPS = [['Początkujący', 0, 4], ['Średniozaawansowany', 4, 8], ['Zaawansowany', 8, 12], ['Mistrz', 12, 16]];
const botAva = (b) => b.ava || `bots/cat-${b.cat}.png`;
// Meowtens – kot-trener (własna postać Shakkusti)
const MEOW_LEVELS = [400, 700, 1000, 1300, 1600, 2000, 2400, 2900];
const meowBot = (elo) => ({ name: 'Meowtens', elo, ava: 'meowtens.svg', say: 'Mrr… zagrajmy. Powiem Ci szczerze, co myślę o każdym ruchu.' });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
function meowSays(html) {
  return `<div class="cat-says meow"><img class="cat-ava" src="meowtens.svg" alt=""><div class="bubble"><b class="meow-name">Meowtens</b>${html}</div></div>`;
}
function botForElo(elo) { return BOTS.reduce((a, b) => (Math.abs(b.elo - elo) < Math.abs(a.elo - elo) ? b : a)); }
const RANKS = [[0, 'Kociak'], [1000, 'Łowca myszy'], [1400, 'Kot podwórkowy'], [1800, 'Tygrys'], [2200, 'Lew'], [2600, 'Arcykot']];
// Turnieje kariery: kilka rund z coraz silniejszymi rywalami, nagroda rankingowa za zdobyte punkty.
const TOURS = [
  { id: 'podworko', name: 'Puchar Podwórka', rounds: 3, min: 0, add: [100, 200], perPt: 15, win: 30 },
  { id: 'dachy', name: 'Turniej Dachów', rounds: 4, min: 1300, add: [200, 300], perPt: 25, win: 60 },
  { id: 'tygrysy', name: 'Liga Tygrysów', rounds: 5, min: 1600, add: [250, 400], perPt: 35, win: 100 },
  { id: 'mistrzostwa', name: 'Mistrzostwa Kotów', rounds: 7, min: 2000, add: [300, 500], perPt: 50, win: 200 },
];
const rnd = (a, b) => a + Math.round(Math.random() * (b - a));
const capElo = (e) => Math.max(400, Math.min(3150, e));
function careerOpp(rating, hard) { return capElo(hard ? rating + rnd(200, 300) : rating); }
export function rankOf(r) { let n = RANKS[0][1]; for (const [min, name] of RANKS) if (r >= min) n = name; return n; }
export function categoryOf(tcStr) {
  const base = +String(tcStr).split('+')[0] || 0, inc = +String(tcStr).split('+')[1] || 0;
  const t = base * 60 + inc * 40;
  return !base ? 'bez zegara' : t < 180 ? 'bullet' : t < 600 ? 'blitz' : 'rapid';
}

const G = { chess: null, color: 'w', on: false, mode: null, clocks: null, timer: null, last: null, inc: 0 };

// Zasady bieżącej partii: zwykłe szachy albo atomic.
const isAtomic = () => G.variant === 'atomic';
const newChess = (fen) => (isAtomic() ? new AtomicChess(fen || undefined) : new Chess(fen || undefined));

// ---------------------------------------------------------------- wspólne
/** Pozycja po `ply` półruchach (do przeglądania w trakcie partii). */
function positionAt(ply) {
  const hist = G.chess.history({ verbose: true });
  const c = newChess(hist[0]?.before || G.chess.fen());
  let last = null;
  for (let i = 0; i < ply; i++) last = c.move(hist[i].san);
  return { fen: c.fen(), last: last ? [last.from, last.to] : null };
}
function onKey(key) {
  if (!G.chess) return false;
  const n = G.chess.history().length;
  let v = G.viewPly ?? n;
  if (key === 'ArrowLeft') v = Math.max(0, v - 1);
  else if (key === 'ArrowRight') v = Math.min(n, v + 1);
  else if (key === 'Home') v = 0;
  else if (key === 'End') v = n;
  else return false;
  G.viewPly = v >= n ? null : v;
  if (G.viewPly !== null) { const pos = positionAt(v); const san = G.chess.history()[v - 1]; if (san) A.sound.forSan(san); }
  renderMoveList(); view();
  return true;
}
function view() {
  const live = G.on && G.mode !== 'review';
  const browsing = G.viewPly !== null && G.viewPly !== undefined && G.viewPly < G.chess.history().length;
  const pos = browsing ? positionAt(G.viewPly) : null;
  const shownPly = browsing ? G.viewPly : G.chess.history().length;
  const cr = coachOn() && A.S.settings?.badges !== false ? COACH.rev.get(shownPly) : null;
  const shapes = cr?.cls && cr.mine ? [{ orig: cr.to, customSvg: { html: A.badgeSvg(cr.cls) } }] : [];
  if (!browsing && G.hint && G.hint.fen === G.chess.fen()) shapes.push({ orig: G.hint.uci.slice(0, 2), dest: G.hint.uci.slice(2, 4), brush: 'green' });
  A.S.train = {
    fen: browsing ? pos.fen : G.chess.fen(), lastMove: browsing ? pos.last : G.last, orientation: G.color === 'w' ? 'white' : 'black', hideEval: true, shapes, onMove: onUserMove,
    onKey, locked: browsing, rules: isAtomic() ? newChess : undefined,
    players: G.headers,
    playerColor: live ? (G.color === 'w' ? 'white' : 'black') : undefined,
    premoves: live && !browsing ? G.queue || [] : [],
    onPremove: (o, d) => { (G.queue ||= []).push([o, d]); A.cg.cancelPremove(); view(); },
    onPremoveCancel: () => { G.queue = []; view(); },
  };
  A.render();
  if (BLAST.key) updateBlast();
}
/** Po ruchu przeciwnika: wykonaj pierwszy zaplanowany premove (jeśli legalny), resztę zostaw w kolejce. */
function runPremove() {
  if (!G.on || !G.queue?.length || G.chess.turn() !== G.color) return false;
  const [o, d] = G.queue.shift();
  const piece = G.chess.get(o);
  const promo = piece?.type === 'p' && (d[1] === '8' || d[1] === '1') ? 'q' : '';
  const ok = G.chess.moves({ verbose: true }).some((m) => m.from === o && m.to === d);
  if (!ok) { G.queue = []; view(); return false; }
  setTimeout(() => onUserMove(o + d + promo), 30);
  return true;
}
function fmtClock(ms) {
  if (ms === null || ms === undefined) return '–';
  const s = Math.max(0, ms) / 1000;
  if (s < 20) return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
function playerRow(side) {
  const me = side === G.color;
  const p = A.profile();
  const name = me ? (p.name || 'Ty') : G.oppName;
  const ava = me ? A.avatarHtml(p, 30) : `<img class="ava" src="${G.oppAva || 'cat.png'}" width="30" height="30" alt="" onerror="this.src='cat.png'">`;
  const rating = me ? G.myRating : G.oppRating;
  const turn = G.on && G.chess.turn() === side;
  return `<div class="clock ${me ? 'me' : ''} ${turn ? 'run' : ''}"><span class="who">${ava}<span>${esc(name)} <small class="mono">${rating ?? ''}</small>${materialHtml(G.chess.fen(), side)}</span></span><b>${G.clocks ? fmtClock(G.clocks[side]) : ''}</b></div>`;
}
function renderClocks() {
  const opp = G.color === 'w' ? 'b' : 'w';
  $('play-clocks').hidden = false;
  $('play-clocks').innerHTML = playerRow(opp) + playerRow(G.color);
}
function startTimer() {
  clearInterval(G.timer);
  if (!G.clocks) return;
  let lastT = performance.now();
  G.timer = setInterval(() => {
    const now = performance.now();
    if (G.on && G.chess.history().length >= (G.mode === 'online' || G.mode === 'lichess' ? 2 : 0)) {
      const t = G.chess.turn();
      G.clocks[t] -= now - lastT;
      if (G.clocks[t] <= 0) {
        G.clocks[t] = 0;
        if (G.mode === 'online' && t === G.color) send({ t: 'flag' });
        if (G.mode !== 'lichess' && (G.mode !== 'online' || t === G.color)) endGame(t === G.color ? 'loss' : 'win', 'Na czas');
      }
    }
    lastT = now;
    renderClocks();
  }, 100);
}
function pgnOf(result) {
  const start = G.chess.history({ verbose: true })[0]?.before;
  const c = new Chess(start || undefined);
  for (const san of G.chess.history()) c.move(san);
  const h = G.headers;
  c.setHeader('Event', h.Event); c.setHeader('Site', h.Site || 'Analiza');
  c.setHeader('Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
  c.setHeader('White', h.White); c.setHeader('Black', h.Black);
  if (h.WhiteElo) c.setHeader('WhiteElo', String(h.WhiteElo));
  if (h.BlackElo) c.setHeader('BlackElo', String(h.BlackElo));
  if (G.tc && G.tc !== '0') c.setHeader('TimeControl', String(+G.tc.split('+')[0] * 60) + '+' + (+G.tc.split('+')[1] || 0));
  c.setHeader('Result', result);
  return c.pgn();
}
function renderMoveList() {
  const h = G.chess.history();
  let html = '';
  const cur = G.viewPly ?? h.length;
  const glyph = (i) => { const r = coachOn() && COACH.rev.get(i + 1); return r?.cls && r.mine ? A.badgeHtml(r.cls, 14) : ''; };
  const cell = (i) => (h[i] ? `<span class="mv${i + 1 === cur ? ' cur' : ''}" data-ply="${i + 1}">${glyph(i)}${esc(h[i])}</span>` : '<span class="mv"></span>');
  for (let i = 0; i < h.length; i += 2) html += `<div class="mrow"><span class="mno">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</div>`;
  $('play-moves').innerHTML = html;
  fx.scrollNearest($('play-moves').querySelector('.mv.cur') || $('play-moves').lastElementChild);
  renderCoach();
}

// ---------------------------------------------------------------- trener w partii
// Osobny silnik ocenia każdy ruch (Twój i przeciwnika), a kot-trener tłumaczy ocenę.
const coachEng = new Engine('coach');
const COACH = { cache: new Map(), chain: Promise.resolve(), rev: new Map(), gen: 0 };
const coachAllowed = () => G.chess && ['bot', 'career', 'custom'].includes(G.mode);
const coachOn = () => coachAllowed() && !!G.coachOn;
function coachEngineId() {
  const opts = [...($('review-engine')?.options || [])].map((o) => o.value);
  return opts.includes('stockfish') ? 'stockfish' : WASM_ID;
}
/** Ocena pozycji dla trenera (kolejka – nie przerywa innych zleceń). */
function coachEval(fen) {
  if (COACH.cache.has(fen)) return COACH.cache.get(fen);
  const p = (COACH.chain = COACH.chain.then(async () => {
    const t = new Chess(fen);
    if (t.isCheckmate()) return { cp: null, mate: 0, mateWinner: t.turn() === 'w' ? 'b' : 'w', pv: [], depth: 99 };
    if (t.isDraw() || t.isStalemate()) return { cp: 0, mate: null, pv: [], depth: 99 };
    const id = coachEngineId();
    await coachEng.setEngine(id);
    const res = await coachEng.analyse(fen, id === WASM_ID ? { multipv: 2, depth: 11 } : { multipv: 2, depth: 15 });
    const [a, b] = res?.lines || [];
    if (!a) return null;
    return { cp: a.cp, mate: a.mate, pv: a.pv, best: res.bestmove || a.pv[0], depth: a.depth, second: b ? { cp: b.cp, mate: b.mate } : null };
  }).catch(() => null));
  COACH.cache.set(fen, p);
  return p;
}
function coachReset() { COACH.rev.clear(); COACH.gen++; renderCoach(); }

const PIECE_PL = { p: 'pionka', n: 'skoczka', b: 'gońca', r: 'wieżę', q: 'hetmana', k: 'króla' };
/** Krótki opis „co robi ten ruch” – do pochwał przy dobrych ruchach. */
function moveIdea(mv, fenBefore) {
  const c = new Chess(fenBefore);
  const m = c.move(mv.san);
  const ideas = [];
  if (m.san.includes('#')) return 'Mat!';
  if (m.flags.includes('k') || m.flags.includes('q')) ideas.push('roszada chowa króla w bezpieczne miejsce');
  if (m.promotion) ideas.push(`promujesz pionka na ${PIECE_PL[m.promotion]}`);
  if (m.captured) ideas.push(`zbijasz ${PIECE_PL[m.captured]}`);
  const backRank = m.color === 'w' ? '1' : '8';
  if (['n', 'b'].includes(m.piece) && m.from[1] === backRank && !m.captured) ideas.push(`rozwijasz ${PIECE_PL[m.piece]} do gry`);
  if (m.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(m.to) && !m.captured) ideas.push('walczysz o centrum');
  if (m.san.includes('+')) ideas.push('dajesz szacha');
  // atak na figurę przeciwnika
  const opp = m.color === 'w' ? 'b' : 'w';
  for (const row of c.board()) for (const p of row) {
    if (!p || p.color !== opp || p.type === 'p' || p.type === 'k') continue;
    if (c.attackers(p.square, m.color).includes(m.to) && C.VALUES[p.type] >= C.VALUES[m.piece] && !ideas.some((x) => x.startsWith('atakujesz'))) ideas.push(`atakujesz ${PIECE_PL[p.type]} na ${p.square}`);
  }
  return ideas.slice(0, 2).join(', ');
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const MEOW = {
  brilliant: ['MRRRAU?! Kto Cię tego nauczył? Genialne!', 'Ojej, aż mi wąsy stanęły dęba. Genialna ofiara!', 'Tego się nie spodziewałem. Brawo, brawo, brawo!'],
  great: ['Mrr, znalazłeś jedyny dobry ruch. Szacun.', 'Jedyny ruch, który trzymał pozycję – i go znalazłeś!', 'Ooo, to było trudne. Świetnie!'],
  best: ['Idealnie. Dokładnie to bym zagrał.', 'Mrr, najlepszy ruch. Podoba mi się.', 'Czysto i precyzyjnie – jak kot na parapecie.'],
  excellent: ['Bardzo dobrze! Prawie idealnie.', 'Mocny ruch, mrr.', 'Ładnie, ładnie.'],
  good: ['Okej… ale stać Cię na więcej.', 'Może być. Tylko „może być”.', 'Nie psujesz, ale też nie zachwycasz.'],
  book: ['Teoria! Widzę, że czytasz książki o debiutach.', 'Ruch z książki, mrr.', 'Klasyka debiutu.'],
  inaccuracy: ['Hmm… to nie był najlepszy pomysł.', 'Mrr, trochę niedokładnie.', 'Nie tragedia, ale pozycja trochę się psuje.'],
  mistake: ['Ojej. To był błąd.', 'Psst… coś tu przeoczyłeś.', 'Mrrr… nie tędy droga.'],
  miss: ['Ach! Przegapiłeś okazję!', 'Była tu taktyka, a Ty ją przeoczyłeś…', 'Mrr, coś leżało na stole i tego nie wziąłeś.'],
  blunder: ['MIAU! Co Ty zrobiłeś?!', 'Ojojoj… to boli. Poważny błąd.', 'Aż schowałem się pod kanapę. Podstawka!'],
};
const MEOW_OWN = {
  good: ['Mój ruch. Twoja kolej, mrr.', 'Hmm, a co powiesz na to?', 'Zagrałem. Uważaj na swoje figury!', 'Mrr… myślę, że to dobry ruch.', 'Twoja kolej. Nie spiesz się.'],
  strong: ['Mrr, to był mocny ruch. Uważaj!', 'Hehe, szykuję coś. Widzisz to?', 'Mój pazur już jest blisko Twojego króla…'],
  bad: ['Ups… chyba się pomyliłem. Znajdziesz to?', 'Mrr… zostawiłem coś. Poszukaj!', 'Ojej, to nie był mój najlepszy ruch. Wykorzystaj to!'],
};
function coachText(r, mv, mine) {
  const idea = moveIdea(mv, mv.fenBefore);
  const better = r.bestSan ? ` Najlepsze było ${r.bestSan}.` : '';
  if (!mine && G.vsMeow) {
    if (['blunder', 'mistake', 'miss'].includes(r.cls)) return pick(MEOW_OWN.bad);
    if (['brilliant', 'great'].includes(r.cls)) return pick(MEOW_OWN.strong);
    return pick(MEOW_OWN.good);
  }
  if (mine && G.coachGame) {
    const base = coachTextPlain(r, idea, better);
    return `${pick(MEOW[r.cls] || MEOW.good)} ${base}`;
  }
  return coachTextPlain(r, idea, better, mine);
}
function coachTextPlain(r, idea, better, mine = true) {
  if (!mine) {
    if (['blunder', 'mistake', 'miss'].includes(r.cls)) return `Przeciwnik się pomylił! ${r.punishSan ? 'Poszukaj mocnej odpowiedzi – jest okazja, żeby to wykorzystać.' : 'Masz szansę przejąć inicjatywę.'}`;
    if (r.cls === 'brilliant' || r.cls === 'great') return 'Mocny ruch przeciwnika – uważaj, coś szykuje.';
    return '';
  }
  switch (r.cls) {
    case 'brilliant': return `Genialna ofiara! Oddajesz materiał, a i tak masz wyraźną przewagę. ${cap(idea)}${idea ? '.' : ''}`.trim();
    case 'great': return `Świetnie! To był jedyny dobry ruch – inne wyraźnie psuły pozycję.${idea ? ' ' + cap(idea) + '.' : ''}`;
    case 'best': return `Najlepszy ruch – dokładnie to, co zagrałby silnik.${idea ? ' ' + cap(idea) + '.' : ''}`;
    case 'excellent': return `Bardzo dobry ruch, prawie tak dobry jak najlepszy.${idea ? ' ' + cap(idea) + '.' : ''}${better}`;
    case 'good': return `Okej ruch – niczego nie psuje, ale było coś lepszego.${idea ? ' ' + cap(idea) + '.' : ''}${better}`;
    case 'book': return `Ruch z teorii debiutu${r.text && r.text !== 'Znany ruch debiutowy.' ? ` (${r.text})` : ''}.${idea ? ' ' + cap(idea) + '.' : ''}`;
    default: return r.text || 'Słabszy ruch.';
  }
}
/** Ocenia ruch numer `ply` (1 = pierwszy) w bieżącej partii. */
async function coachMove(ply) {
  if (!coachOn()) return;
  const gen = COACH.gen;
  const hist = G.chess.history({ verbose: true });
  const h = hist[ply - 1];
  if (!h) return;
  const mv = { san: h.san, uci: h.from + h.to + (h.promotion || ''), color: h.color, from: h.from, to: h.to, piece: h.piece, captured: h.captured, fenBefore: h.before, fenAfter: h.after };
  const mine = h.color === G.color;
  if (mine) { COACH.rev.set(ply, { pending: true, mine }); renderCoach(); }
  const [before, after] = await Promise.all([coachEval(mv.fenBefore), coachEval(mv.fenAfter)]);
  if (gen !== COACH.gen) return;
  if (!before || !after) { COACH.rev.delete(ply); renderCoach(); return; }
  const r = C.classifyGame({ moves: [mv] }, [before, after], A.S.openings || {})[0];
  if (!r) return;
  const pov = (ev) => C.formatEval(G.color === 'w' ? ev : { ...ev, cp: ev.cp == null ? ev.cp : -ev.cp, mate: ev.mate == null ? ev.mate : -ev.mate, mateWinner: ev.mateWinner });
  COACH.rev.set(ply, { cls: r.cls, mine, text: coachText(r, mv, mine), ev: pov(after), to: h.to, bestLine: r.bestLine });
  renderCoach(); renderMoveList(); view();
}
function renderCoach() {
  const box = $('play-coach'), btn = $('play-coach-btn');
  if (!box) return;
  const allowed = coachAllowed();
  btn.hidden = !allowed;
  btn.classList.toggle('on', coachOn());
  btn.textContent = coachOn() ? '🎓 Trener: wł.' : '🎓 Trener: wył.';
  if (!coachOn()) { box.hidden = true; return; }
  box.hidden = false;
  const n = G.chess.history().length;
  const at = G.viewPly ?? n;
  // pokaż ocenę ostatniego ruchu do miejsca, które oglądasz: Twojego, a uwagę o ruchu przeciwnika – jeśli jest
  let mineRev = null, oppRev = null;
  for (let p = at; p >= 1 && (!mineRev || !oppRev) && p > at - 2; p--) {
    const r = COACH.rev.get(p);
    if (!r) continue;
    if (r.mine) mineRev ||= { p, ...r }; else oppRev ||= { p, ...r };
  }
  let html;
  if (!mineRev && !oppRev) html = `<div class="coach-text">${n ? 'Zagraj ruch – powiem Ci, czy był dobry.' : G.vsMeow ? 'Mrr, to ja – Meowtens. Zagrajmy! Po każdym Twoim ruchu powiem Ci szczerze, co o nim myślę.' : 'Powodzenia! Po każdym Twoim ruchu powiem, czy był dobry i dlaczego.'}</div>`;
  else {
    html = '';
    if (mineRev) {
      if (mineRev.pending) html += `<div class="coach-line"><span class="coach-wait"></span><b>Trener analizuje Twój ruch…</b></div>`;
      else {
        const k = C.CLASSES[mineRev.cls];
        html += `<div class="coach-line">${A.badgeHtml(mineRev.cls, 22)}<b style="color:${k.color}">${esc(k.label)}</b><span class="coach-ev">${esc(mineRev.ev || '')}</span></div><div class="coach-text">${esc(mineRev.text)}</div>`;
      }
    }
    if (oppRev?.text && oppRev.p > (mineRev?.p ?? 0)) html += `<div class="coach-text coach-opp">${A.badgeHtml(oppRev.cls, 16)} ${esc(oppRev.text)}</div>`;
  }
  box.innerHTML = meowSays(html);
}

// ---------------------------------------------------------------- czat (online P2P i lichess)
const CHAT = [];
function addChat(who, text, mine, system) {
  text = String(text || '').slice(0, 200);
  if (!text) return;
  CHAT.push({ who, text, mine, system });
  const log = $('chat-log');
  log.insertAdjacentHTML('beforeend', `<div class="cm ${mine ? 'mine' : ''} ${system ? 'sys' : ''}">${system ? '' : `<b>${esc(who)}</b>`}<span>${esc(text)}</span></div>`);
  log.scrollTop = log.scrollHeight;
  if (!mine && !system) { A.sound.play('GenericNotify'); fx.pop(log.lastElementChild); }
}
async function sendChat(text) {
  text = text.trim();
  if (!text || !G.chess) return;
  if (G.mode === 'online') send({ t: 'chat', text });
  else if (G.mode === 'lichess') {
    const r = await liFetch(`/api/board/game/${G.liId}/chat`, { method: 'POST', body: new URLSearchParams({ room: 'player', text }) });
    if (!r.ok) { A.toast('Lichess nie przyjął wiadomości.'); return; }
    return; // lichess odeśle wiadomość w strumieniu (chatLine)
  } else return;
  addChat(A.profile().name || 'Ty', text, true);
}
function resetChat(on) {
  CHAT.length = 0;
  $('chat-log').innerHTML = '';
  $('play-chat').hidden = !on;
  if (on) addChat('', 'Czat z przeciwnikiem – bądź miły 🙂', false, true);
}

function beginGame({ mode, color, tc, oppName, oppAva, oppRating, myRating, event, elo, fen, coach = false, coachGame = false, variant = 'standard' }) {
  const [base, inc] = String(tc || '0').split('+').map(Number);
  G.mode = mode; G.variant = variant;
  Object.assign(G, {
    chess: newChess(fen), color, on: true, mode, last: null, tc: String(tc || '0'), queue: [], pendingUci: null, viewPly: null,
    clocks: base ? { w: base * 60000, b: base * 60000 } : null, inc: (inc || 0) * 1000,
    oppName, oppAva, oppRating, myRating, elo, tour: false, hard: false, coachOn: coach, coachGame, hint: null,
  });
  $('play-hint').hidden = !coachGame;
  const me = A.profile().name || 'Ty';
  G.headers = { Event: event, White: color === 'w' ? me : oppName, Black: color === 'b' ? me : oppName, WhiteElo: color === 'w' ? myRating : oppRating, BlackElo: color === 'b' ? myRating : oppRating };
  $('play-setup').hidden = true; $('play-game').hidden = false; $('play-result').hidden = true;
  document.body.classList.remove('setup-open');
  $('play-takeback').hidden = !(['bot', 'custom', 'atomic'].includes(mode) || (mode === 'online' && resumable()));
  $('play-takeback').textContent = mode === 'online' ? '↶ Poproś o cofnięcie' : '↶ Cofnij';
  $('play-draw').hidden = false; $('play-resign').hidden = false;
  resetChat(mode === 'online' || mode === 'lichess');
  $('play-title').textContent = event;
  A.sound.play('GenericNotify');
  coachReset();
  renderMoveList(); startTimer(); renderClocks(); view();
  if (coachOn() && G.chess.turn() === color) coachEval(G.chess.fen());
}
function afterMove() {
  G.viewPly = null; G.hint = null;
  if (coachOn()) { const n = G.chess.history().length; coachMove(n); if (G.chess.turn() === G.color) coachEval(G.chess.fen()); }
  renderMoveList(); renderClocks(); view();
  const c = G.chess;
  if (c.isCheckmate()) return endGame(c.turn() === G.color ? 'loss' : 'win', c.kingExploded?.() ? 'Król wysadzony w powietrze 💥' : 'Mat');
  if (c.isStalemate()) return endGame('draw', 'Pat');
  if (c.isThreefoldRepetition()) return endGame('draw', 'Trzykrotne powtórzenie');
  if (c.isInsufficientMaterial()) return endGame('draw', 'Za mało materiału');
  if (c.isDraw()) return endGame('draw', 'Zasada 50 ruchów');
  if ((G.mode === 'bot' || G.mode === 'career' || G.mode === 'custom') && c.turn() !== G.color) engineMove();
  if (G.mode === 'atomic' && c.turn() !== G.color) atomicMove();
}
async function onUserMove(uci) {
  if (G.viewPly !== null && G.viewPly !== undefined) { G.viewPly = null; renderMoveList(); view(); return; }
  if (!G.on) { view(); return; }
  if (G.chess.turn() !== G.color) { view(); return; }
  if (G.mode === 'lichess') return lichessMove(uci);
  const mv = G.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (G.clocks) G.clocks[mv.color] += G.inc;
  G.last = [mv.from, mv.to];
  A.sound.forSan(mv.san);
  if (G.mode === 'online') {
    if (NET.ask) { NET.ask.no(); clearAsk(); }   // zagranie ruchu = odmowa
    G.tbPending = false;
    send({ t: 'move', uci, clocks: G.clocks, rev: ++G.rev });
    saveOnline();
  }
  afterMove();
  boom(mv);
}

// ---------------------------------------------------------------- silnik
async function configureEngine(elo) {
  const id = $('play-engine').value;
  await engine.setEngine(id);
  if (id === 'lc0') return { nodes: Math.max(1, Math.round((elo - 600) / 6)) };
  if (elo >= 1320) {
    engine._send('setoption name Skill Level value 20');
    engine._send('setoption name UCI_LimitStrength value true');
    engine._send(`setoption name UCI_Elo value ${Math.min(3190, elo)}`);
    return { movetime: 250 + Math.min(900, (elo - 1300) / 2) };
  }
  engine._send('setoption name UCI_LimitStrength value false');
  engine._send(`setoption name Skill Level value ${Math.max(0, Math.round(((elo - 250) / 1070) * 4))}`);
  return { depth: Math.max(1, Math.round(1 + (elo - 250) / 230)), blunder: Math.max(0, (1320 - elo) / 2400) };
}
async function engineMove() {
  if (!G.on || G.chess.turn() === G.color) return;
  const t0 = performance.now();
  let uci = null;
  if (G.engOpts.blunder && Math.random() < G.engOpts.blunder) {
    const ms = G.chess.moves({ verbose: true });
    const m = ms[Math.floor(Math.random() * ms.length)];
    uci = m.from + m.to + (m.promotion || '');
  } else {
    const res = await engine.analyse(G.chess.fen(), { depth: G.engOpts.depth, movetime: G.engOpts.movetime, nodes: G.engOpts.nodes });
    uci = res?.bestmove || res?.lines[0]?.pv?.[0];
  }
  const think = performance.now() - t0;
  if (think < 400) await sleep(400 - think);
  if (!G.on || !uci) return;
  const m = G.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (G.clocks) G.clocks[m.color] += G.inc;
  G.last = [m.from, m.to];
  A.sound.forSan(m.san);
  afterMove();
  runPremove();
}
function pickColor(v) { return v === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : v; }
async function startBotGame(bot, opts = {}) {
  const color = opts.color || pickColor($('bot-color').value);
  const p = A.profile();
  const mode = opts.mode || 'bot';
  const coachGame = !!opts.coachGame;
  G.vsMeow = !!opts.meow;
  const coach = coachGame || (mode === 'bot' && !!$('bot-coach')?.checked);
  G.engOpts = await configureEngine(bot.elo);
  G.lastSetup = { kind: mode, bot, color, tour: !!opts.tour, hard: !!opts.hard, coachGame: !!opts.coachGame, meow: !!opts.meow };
  beginGame({
    mode, color, tc: opts.tc ?? $('bot-tc').value, oppName: bot.name, oppAva: botAva(bot), oppRating: bot.elo, elo: bot.elo,
    myRating: mode === 'career' ? p.career.rating : p.rating,
    event: coachGame ? `Trening z trenerem: ${bot.name} (${bot.elo})` : mode === 'career' ? `Kariera: ${bot.name} (${bot.elo})` : `${bot.name} (${bot.elo})`,
    fen: opts.fen, coach, coachGame,
  });
  G.tour = !!opts.tour; G.hard = !!opts.hard;
  const tr = A.profile().career.tour;
  if (G.tour) G.headers.Event = `${tr?.name || 'Turniej'} · runda ${(tr?.round || 0) + 1}`;
  else if (G.hard) G.headers.Event = `Kariera (trudny): ${bot.name} (${bot.elo})`;
  if (G.chess.turn() !== color) engineMove();
}

// ---------------------------------------------------------------- atomic chess
const ATOMIC_BOTS = [
  { name: 'Iskierka', cat: 0, level: 'Początkujący', say: 'Miau? Co robi ten czerwony guzik?', opts: { depth: 1, noise: 200, blunder: 0.3 } },
  { name: 'Petarda', cat: 2, level: 'Łatwy', say: 'Lubię, jak coś robi BUM!', opts: { depth: 2, noise: 100, blunder: 0.12 } },
  { name: 'Lont', cat: 5, level: 'Średni', say: 'Pilnuj figur obok swojego króla…', opts: { depth: 3, noise: 40, blunder: 0.03 } },
  { name: 'Dynamit', cat: 8, level: 'Trudny', say: 'Jedno nieuważne posunięcie i po królu.', opts: { depth: 4, noise: 12 } },
  { name: 'Atomowy Kot', cat: 15, level: 'Mistrz', say: 'Liczę każdą reakcję łańcuchową. Mrrr.', opts: { depth: 30, ms: 2500 } },
];
let atomicWorker = null, atomicId = 0;
/** Ruch silnika atomic w osobnym wątku; gdy przeglądarka go nie obsługuje – liczymy na miejscu. */
function atomicThink(fen, opts) {
  return new Promise((resolve) => {
    const here = () => { atomicWorker = null; resolve(atomicSearch(fen, { ...opts, ms: Math.min(opts.ms || 1000, 1000) })); };
    try {
      atomicWorker ||= new Worker('atomic-worker.js', { type: 'module' });
      const id = ++atomicId;
      atomicWorker.onerror = here;
      atomicWorker.onmessage = (e) => { if (e.data.id === id) resolve(e.data.res); };
      atomicWorker.postMessage({ id, fen, opts });
    } catch { here(); }
  });
}
async function atomicMove() {
  const chess = G.chess, fen = chess.fen(), t0 = performance.now();
  const history = chess.history({ verbose: true }).map((m) => m.before.split(' ').slice(0, 4).join(' '));
  const opts = { ...G.engOpts, history };
  if (G.clocks) opts.ms = Math.max(50, Math.min(opts.ms || 1000, G.clocks[chess.turn()] / 25 + G.inc / 2));
  const res = await atomicThink(fen, opts);
  const think = performance.now() - t0;
  if (think < 500) await sleep(500 - think);
  // w międzyczasie gracz mógł cofnąć ruch, poddać się albo zacząć nową partię
  if (!G.on || G.chess !== chess || chess.fen() !== fen || !res) return;
  const m = chess.move({ from: res.uci.slice(0, 2), to: res.uci.slice(2, 4), promotion: res.uci[4] });
  if (G.clocks) G.clocks[m.color] += G.inc;
  G.last = [m.from, m.to];
  A.sound.forSan(m.san);
  afterMove();
  boom(m);
  runPremove();
}
/** Animacja wybuchu na planszy (tylko atomic). */
function boom(m) {
  const box = $('board').querySelector('cg-container');
  if (!box || !m.exploded?.length) return;
  for (const sq of m.exploded) {
    const x = sq.charCodeAt(0) - 97, y = +sq[1] - 1;
    const el = document.createElement('i');
    el.className = 'boom' + (sq === m.to ? ' center' : '');
    el.style.left = (G.color === 'w' ? x : 7 - x) * 12.5 + '%';
    el.style.top = (G.color === 'w' ? 7 - y : y) * 12.5 + '%';
    box.appendChild(el);
    setTimeout(() => el.remove(), 750);
  }
}
// Podgląd wybuchu jak na chess.com: płomień = figura wyleci, tarcza = pionek obok przetrwa.
const BLAST = { key: '', point: null, touch: false, raf: 0 };
function clearBlast() {
  BLAST.key = '';
  for (const el of $('board').querySelectorAll('.blast')) el.remove();
}
function updateBlast() {
  BLAST.raf = 0;
  const from = A.cg.state.selected;
  if (!isAtomic() || !G.on || !from || G.chess.turn() !== G.color || G.viewPly != null) return clearBlast();
  let to = BLAST.point && A.cg.getKeyAtDomPos(BLAST.point);
  const caps = G.chess.moves({ verbose: true }).filter((m) => m.from === from && m.captured);
  let mv = caps.find((m) => m.to === to);
  // dotyk bez przeciągania nie ma „najechania” – przy jednym możliwym biciu pokaż je od razu
  if (!mv && BLAST.touch && (!to || to === from) && new Set(caps.map((m) => m.to)).size === 1) mv = caps[0];
  if (!mv) return clearBlast();
  to = mv.to;
  const fen = G.chess.fen(), key = fen + from + to;
  if (key === BLAST.key) return;
  clearBlast();
  BLAST.key = key;
  const after = newChess(fen);
  const done = after.move({ from, to, promotion: mv.promotion });
  const put = (sq, cls) => {
    const x = sq.charCodeAt(0) - 97, y = +sq[1] - 1, el = document.createElement('i');
    el.className = 'blast ' + cls;
    el.style.left = (G.color === 'w' ? x : 7 - x) * 12.5 + '%';
    el.style.top = (G.color === 'w' ? 7 - y : y) * 12.5 + '%';
    $('board').querySelector('cg-container').appendChild(el);
  };
  for (const sq of new Set([to, ...done.exploded])) if (sq !== from) put(sq, 'fire');
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const sq = String.fromCharCode(to.charCodeAt(0) + dx) + (+to[1] + dy);
    if (/^[a-h][1-8]$/.test(sq) && sq !== to && after.get(sq)?.type === 'p') put(sq, 'safe');
  }
}
function trackBlast(e) {
  if (!isAtomic() || !G.on) { if (BLAST.key) clearBlast(); return; }
  const t = e.touches?.[0] || e;
  if (t.clientX !== undefined) BLAST.point = [t.clientX, t.clientY];
  BLAST.touch = e.pointerType ? e.pointerType === 'touch' : !!e.touches;
  BLAST.raf ||= requestAnimationFrame(updateBlast);
}
function startAtomic(bot, color, tc) {
  engine.stop();
  G.engOpts = bot.opts;
  G.lastSetup = { kind: 'atomic', bot, color };
  beginGame({ mode: 'atomic', variant: 'atomic', color, tc, oppName: bot.name, oppAva: botAva(bot), event: `💥 Atomic: ${bot.name} (${bot.level.toLowerCase()})` });
  if (color === 'b') atomicMove();
}
function renderAtomic() {
  const sel = Math.min(A.store.get('atomicBot', 1), ATOMIC_BOTS.length - 1), b = ATOMIC_BOTS[sel];
  $('atomic-bots').innerHTML = ATOMIC_BOTS.map((x, i) => `<button class="bot ${i === sel ? 'on' : ''}" data-abot="${i}" title="${esc(x.name)}"><img src="${botAva(x)}" alt="" onerror="this.src='cat.png'"><span>${esc(x.level)}</span></button>`).join('');
  $('atomic-say').innerHTML = `<div class="bot-hero"><img src="${botAva(b)}" alt=""><div class="bubble"><b>${esc(b.name)}</b><br>${esc(b.say)}</div></div>`;
  return b;
}

// ---------------------------------------------------------------- koniec partii
async function endGame(res, reason) {
  if (!G.on) return;
  G.tourInfo = ''; G.tourNext = false;
  G.on = false;
  G.queue = [];
  clearInterval(G.timer);
  if (G.mode === 'online') onlineEnded(res);
  engine.stop();
  const result = res === 'draw' ? '1/2-1/2' : (res === 'win') === (G.color === 'w') ? '1-0' : '0-1';
  const atomic = isAtomic();
  G.pgn = atomic ? null : pgnOf(result);
  const score = res === 'win' ? 1 : res === 'draw' ? 0.5 : 0;
  const p = A.profile();
  let delta = 0, label = '';
  const elo = (mine, opp, k) => Math.round(k * (score - 1 / (1 + 10 ** ((opp - mine) / 400))));
  if ((G.mode === 'bot' || G.mode === 'custom') && !G.coachGame) { delta = elo(p.rating, G.elo, 24); p.rating += delta; label = 'Ranking z botami'; }
  if (G.mode === 'career') {
    delta = elo(p.career.rating, G.elo, 40);
    if ((G.hard || G.tour) && delta > 0) delta = Math.round(delta * 1.5);   // trudniejszy rywal = więcej punktów za wygraną
    p.career.rating = Math.max(100, p.career.rating + delta);
    p.career.games++; if (res === 'win') p.career.wins++;
    label = `Kariera${G.hard ? ' (trudny)' : ''} · ${rankOf(p.career.rating)}`;
    const t = G.tour && p.career.tour;
    if (t) {
      t.results.push(score); t.round++;
      const pts = t.results.reduce((a, b) => a + b, 0);
      if (t.round >= t.rounds) {
        const won = pts / t.rounds >= 0.75;
        const prize = Math.round(t.perPt * pts) + (won ? t.win : 0);
        p.career.rating += prize; delta += prize;
        p.career.trophies = [...(p.career.trophies || []), { name: t.name, pts, rounds: t.rounds, won, prize, date: Date.now() }].slice(-50);
        G.tourInfo = `<div class="tour-end">${won ? '🏆' : '🎖️'} <b>${esc(t.name)}</b> zakończony: ${pts}/${t.rounds} pkt · nagroda <b class="up">+${prize}</b>${won ? ' (z bonusem za zwycięstwo)' : ''}</div>`;
        p.career.tour = null;
      } else {
        G.tourInfo = `<div class="tour-end"><b>${esc(t.name)}</b>: po rundzie ${t.round}/${t.rounds} masz ${pts} pkt. Następny rywal: ${t.opps[t.round]}.</div>`;
        G.tourNext = true;
      }
      label = `Turniej · ${rankOf(p.career.rating)}`;
    }
    p.career.best = Math.max(p.career.best, p.career.rating);
  }
  if (G.mode === 'online' && !atomic) {
    const cat = categoryOf(G.tc);
    if (p.ratings[cat] !== undefined) { delta = elo(p.ratings[cat], G.oppRating || 1200, 32); p.ratings[cat] += delta; label = `Ranking ${cat}`; }
  }
  p.games = (p.games || 0) + 1;
  if (G.mode === 'bot' || G.mode === 'custom') A.pushRating('bots', p.rating);
  if (G.mode === 'career') A.pushRating('career', p.career.rating);
  if (G.mode === 'online' && !atomic && p.ratings[categoryOf(G.tc)] !== undefined) A.pushRating(categoryOf(G.tc), p.ratings[categoryOf(G.tc)]);
  A.markActive();
  A.saveProfile(p);
  // partii atomic nie zapisujemy – historia i przegląd zakładają zwykłe zasady
  const games = atomic ? null : (await idb.get('games')) || [];
  games?.unshift({ id: Date.now().toString(36), date: new Date().toISOString().slice(0, 10), mode: G.mode, white: G.headers.White, black: G.headers.Black, result, tc: G.tc, pgn: G.pgn, me: G.color });
  if (games) await idb.set('games', games.slice(0, 300));
  A.sound.play(res === 'win' ? 'Confirmation' : res === 'loss' ? 'Error' : 'GenericNotify');
  for (const id of ['play-takeback', 'play-draw', 'play-resign', 'play-hint']) $(id).hidden = true;
  showResult(res, reason, delta, label);
  renderClocks(); view();
}
function showResult(res, reason, delta, label) {
  const t = res === 'win' ? 'Wygrałeś!' : res === 'loss' ? 'Przegrałeś' : 'Remis';
  const atomic = isAtomic();
  const say = atomic ? (res === 'win' ? 'BUM! Świetna robota, saperze!' : res === 'loss' ? 'Ojej, wybuchło nie po tej stronie… Spróbuj jeszcze raz!' : 'Nikt nie wyleciał w powietrze. Remis!') : res === 'win' ? 'Świetna wygrana! Przejrzyjmy ją razem, ruch po ruchu.' : res === 'loss' ? 'Nie poddawaj się – zobaczmy, gdzie partia się odwróciła.' : 'Wyrównana walka! Sprawdźmy kluczowe momenty.';
  const p = A.profile();
  const val = G.mode === 'career' ? p.career.rating : G.mode === 'online' ? p.ratings[categoryOf(G.tc)] : p.rating;
  $('play-result').hidden = false;
  $('play-result').innerHTML = `<div class="result-card">
    <div class="rc-title">${res === 'win' ? '🏆 ' : ''}${t}</div><div class="muted">${esc(reason)}</div>
    ${label ? `<div class="rc-rating"><b class="mono">${val}</b> <span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${delta}</span><small>${esc(label)}</small></div>` : ''}
    ${G.tourInfo || ''}
    ${G.coachGame ? meowSays(G.vsMeow ? (res === 'win' ? 'Mrrau… pokonałeś mnie! Jestem z Ciebie dumny. Przejrzyjmy, co poszło najlepiej.' : res === 'loss' ? 'Hehe, tym razem moje! Ale spokojnie – przejrzyjmy razem, gdzie partia się odwróciła.' : 'Remis! Dobra walka, mrr. Zobaczmy kluczowe momenty.') : say) : A.catSays(say)}
    ${G.tourNext ? '<button class="btn primary big" data-r="tour-next">Następna runda turnieju →</button>' : ''}
    ${atomic ? '' : `<button class="btn ${G.tourNext ? '' : 'primary big'}" data-r="review">★ Przegląd partii</button>`}
    <div class="row"><button class="btn" data-r="new">${G.tour ? 'Do kariery' : 'Nowa partia'}</button>${G.tour ? '' : '<button class="btn" data-r="rematch">Rewanż</button>'}</div>
  </div>`;
  fx.pop($('play-result').firstElementChild);
}

// ---------------------------------------------------------------- online (PeerJS)
const PREFIX = 'analiza-szachy-v1';
const NET = { peer: null, conn: null, role: null, variant: 'standard', gen: 0 };
const NET_V = 2;                                   // wersja protokołu: 2 = powrót do partii i prośby o cofnięcie
const LEAVE_MS = 60000;                            // tyle czasu ma rozłączony gracz na powrót
const SILENCE_MS = 12000;                          // po takiej ciszy uznajemy połączenie za zerwane
const OWNER = Math.random().toString(36).slice(2); // ta karta – żeby dwie karty nie grały tej samej partii
const SAVE_KEY = 'shk-online-';
// Pokoje atomic mają osobne adresy – starsza wersja aplikacji nie dołączy do nich z niewłaściwymi zasadami.
const netPrefix = () => (NET.variant === 'atomic' ? PREFIX + '-atomic' : PREFIX);
const tcLabel = () => NET.tc.replace('+', ' + ') + (NET.variant === 'atomic' ? ' · 💥 atomic' : '');
const onlineOn = () => G.on && G.mode === 'online';
/** Starsza wersja aplikacji u przeciwnika nie zna powrotów ani próśb o cofnięcie. */
const resumable = () => !!NET.gid && NET.opp?.v >= 2;
function loadPeer() {
  if (window.Peer) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/peerjs.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
function send(msg) { try { NET.conn?.open && NET.conn.send(msg); } catch {} }
function netStatus(html) { $('online-status').innerHTML = html; }
function closeNet() {
  NET.gen++;
  clearInterval(NET.timer);
  const { conn, peer } = NET;
  Object.assign(NET, { peer: null, conn: null, gid: null, room: null, lost: null, over: null, ask: null, resumed: false, slept: false });
  try { conn?.close(); } catch {} try { peer?.destroy(); } catch {}
  renderNet(); renderAsk();
}
function reconnectPeer(peer) { try { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); } catch {} }
function openPeer(id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 });
    const to = setTimeout(() => { try { peer.destroy(); } catch {} reject(new Error('timeout')); }, 12000);
    peer.on('open', () => { clearTimeout(to); resolve(peer); });
    peer.on('error', (e) => { clearTimeout(to); reject(e); });
    peer.on('disconnected', () => setTimeout(() => { if (NET.peer === peer) reconnectPeer(peer); }, 1000));
  });
}
/** Wiadomości, które przyszły przed podpięciem obsługi, czekają w kolejce. */
function inbox(conn) {
  if (conn.q) return;
  conn.q = [];
  conn.on('data', (m) => { if (conn.h) conn.h(m); else conn.q.push(m); });
}
function firstMsg(conn, ms) {
  if (conn.q.length) return Promise.resolve(conn.q.shift());
  return new Promise((resolve) => {
    const end = (m) => { clearTimeout(to); conn.h = null; resolve(m); };
    const to = setTimeout(() => end(null), ms);
    conn.h = end;
    conn.on('close', () => { if (conn.h === end) end(null); });
  });
}
function tryConnect(peer, id, ms = 3000) {
  return new Promise((resolve) => {
    const conn = peer.connect(id, { reliable: true });
    inbox(conn);
    const to = setTimeout(() => { try { conn.close(); } catch {} resolve(null); }, ms);
    conn.on('open', () => { clearTimeout(to); resolve(conn); });
    conn.on('error', () => { clearTimeout(to); resolve(null); });
    peer.once?.('error', () => { clearTimeout(to); resolve(null); });
  });
}
function hello() {
  const p = A.profile();
  return { t: 'hello', v: NET_V, name: p.name || 'Gracz', rating: p.ratings[categoryOf(NET.tc)] ?? 1200, tc: NET.tc };
}
/** Gość wita się z gospodarzem; false = pokój zajęty. */
async function greet(conn) {
  const gen = NET.gen;
  conn.send(hello());
  const m = await firstMsg(conn, 5000);
  if (gen !== NET.gen || m?.t !== 'hello') { try { conn.close(); } catch {} return false; }
  wire(conn, false);
  onNet(m, false);
  return true;
}
/** Przyjmuje połączenia: nowy przeciwnik (tylko u gospodarza) albo rozłączony gracz wracający do partii. */
function listen(peer, takesNew) {
  peer.on('connection', (conn) => {
    inbox(conn);
    conn.on('open', async () => {
      const m = await firstMsg(conn, 6000);
      const bye = () => { try { conn.close(); } catch {} };
      if (!m || NET.peer !== peer) return bye();
      if (m.t === 'back') {
        if (!NET.gid || m.gid !== NET.gid) return bye();
        if (onlineOn()) { conn.send({ t: 'back', gid: NET.gid }); reattach(conn); }
        else if (NET.over) conn.send(NET.over);
        return;
      }
      if (m.t !== 'hello' || !takesNew || G.on || NET.conn?.open) return bye();
      netStatus('Przeciwnik dołączył!');
      wire(conn, true);
      conn.send(hello());
      onNet(m, true);
    });
  });
}
function wire(conn, isHost) {
  const gen = NET.gen;
  NET.conn = conn; NET.role = isHost ? 'host' : 'guest'; NET.oppPid = conn.peer; NET.lastSeen = Date.now();
  conn.h = (m) => { if (gen !== NET.gen) return; seen(); onNet(m, isHost); };
  while (conn.q.length) conn.h(conn.q.shift());
  conn.on('close', () => {
    if (gen !== NET.gen || conn !== NET.conn) return;
    if (!onlineOn()) netStatus('Połączenie zamknięte.');
    else if (resumable()) lose();
    else { endGame('win', 'Przeciwnik opuścił partię'); netStatus('Połączenie zamknięte.'); }
  });
}
/** Gospodarz pokoju losuje kolory i rozpoczyna partię u obu graczy. */
function hostStart() {
  const myColor = Math.random() < 0.5 ? 'w' : 'b';
  NET.gid = NET.opp?.v >= 2 ? Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('') : null;
  send({ t: 'start', yourColor: myColor === 'w' ? 'b' : 'w', tc: NET.tc, gid: NET.gid });
  startOnline(myColor, NET.tc);
}

// ---------------------------------------------------------------- rozłączenia: minuta na powrót
const uciList = () => G.chess.history({ verbose: true }).map((m) => m.from + m.to + (m.promotion || ''));
const stateMsg = (t) => ({ t, rev: G.rev, moves: uciList(), clocks: G.clocks });
/** Ustawia partię według listy ruchów (powrót do gry, cofnięcie ruchu). */
function setState({ moves, clocks, rev }) {
  G.chess = newChess();
  let mv = null;
  for (const u of moves) mv = G.chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  G.last = mv ? [mv.from, mv.to] : null;
  G.queue = []; G.rev = rev;
  if (clocks && G.clocks) G.clocks = { ...clocks };
  A.cg.cancelPremove?.();
  saveOnline();
  afterMove();
}
function saveOnline(left = false) {
  if (!onlineOn() || !resumable()) return;
  const key = SAVE_KEY + NET.gid + G.color;
  try {
    const cur = JSON.parse(localStorage.getItem(key) || 'null');
    if (cur && cur.owner !== OWNER && cur.at > (NET.savedAt || 0)) {   // partię przejęła inna karta
      G.on = false; clearInterval(G.timer); closeNet(); showSetup();
      return A.toast('Ta partia jest otwarta w innej karcie.');
    }
    NET.savedAt = Date.now();
    localStorage.setItem(key, JSON.stringify({
      ...stateMsg('save'), key, at: NET.savedAt, left, owner: OWNER, gid: NET.gid, role: NET.role, room: NET.room,
      opp: NET.opp, oppPid: NET.oppPid, variant: NET.variant, tc: G.tc, color: G.color,
    }));
  } catch {}
}
function findSaved() {
  const all = [];
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(SAVE_KEY)) { try { all.push(JSON.parse(localStorage.getItem(k))); } catch { localStorage.removeItem(k); } }
  } catch {}
  return all.filter((r) => r?.gid).sort((a, b) => b.at - a.at);
}
function netTick() {
  if (!onlineOn()) return clearInterval(NET.timer);
  const now = Date.now(), gap = now - NET.lastTick;
  NET.lastTick = now; NET.ticks++;
  saveOnline();
  if (!onlineOn() || !resumable()) return;
  if (gap > 15000) {   // to nasze urządzenie spało (uśpiony laptop, telefon w kieszeni)
    NET.slept = gap >= LEAVE_MS;
    NET.lastSeen = Math.max(NET.lastSeen, now - SILENCE_MS / 2);
    if (NET.lost) NET.lost = { deadline: now + (NET.slept ? 15000 : LEAVE_MS), mine: NET.slept, tries: 0 };
  }
  if (NET.ticks % 4 === 0) { send({ t: 'ping' }); if (!NET.lost) reconnectPeer(NET.peer); }
  if (!NET.lost && now - NET.lastSeen > SILENCE_MS) lose();
  if (!NET.lost) return;
  renderNet();
  if (now >= NET.lost.deadline) leaveTimeout(); else if (NET.ticks % 4 === 0) recover();
}
function lose() {
  if (NET.lost || !onlineOn()) return;
  NET.lost = { deadline: Date.now() + (NET.slept ? 15000 : LEAVE_MS), mine: NET.slept, tries: 0 };
  A.sound.play('GenericNotify');
  clearAsk(); G.tbPending = false;
  renderNet();
  recover();
}
function seen() {
  NET.lastSeen = Date.now(); NET.slept = false;
  if (!NET.lost) return;
  NET.lost = null;
  renderNet();
  A.toast('Połączenie wróciło – gracie dalej.');
  send(stateMsg('sync'));
}
function reattach(conn) {
  const wasLost = !!NET.lost;
  wire(conn, NET.role === 'host');
  seen();
  if (!wasLost) send(stateMsg('sync'));
}
/** Jedna próba odzyskania połączenia. Dzwoni gość oraz ten, kto wczytał stronę na nowo; druga strona czeka. */
async function recover() {
  const lost = NET.lost, gen = NET.gen;
  if (!lost || lost.busy) return;
  lost.busy = true; lost.tries++;
  const stale = () => gen !== NET.gen || NET.lost !== lost;
  try {
    await loadPeer();
    const guest = NET.role === 'guest', homeId = `${PREFIX}-r-${NET.gid}`;
    if (guest && lost.tries % 3 === 0) { const p = NET.peer; NET.peer = null; p?.destroy(); }
    if (!guest && NET.peer && !NET.peer.disconnected && lost.tries % 5 === 0) NET.peer.disconnect();   // odśwież wpis na serwerze
    if (!NET.peer || NET.peer.destroyed) {
      let peer;
      try { peer = await openPeer(guest ? undefined : homeId); }
      catch (e) { if (e.type !== 'unavailable-id') throw e; peer = await openPeer(); }
      if (stale()) return peer.destroy();
      NET.peer = peer;
      listen(peer, false);
    } else if (NET.peer.disconnected) { reconnectPeer(NET.peer); await sleep(1500); }
    if (!guest && !NET.resumed) return;
    for (const id of guest ? [NET.oppPid, homeId] : [NET.oppPid]) {
      if (stale()) return;
      const conn = await tryConnect(NET.peer, id, 4000);
      if (!conn) continue;
      if (stale()) return conn.close();
      conn.send({ t: 'back', gid: NET.gid });
      const m = await firstMsg(conn, 3000);
      if (stale()) return;   // druga strona połączyła się już z nami
      if (m?.t === 'over') return onNet(m, !guest);
      if (m?.t === 'back' && m.gid === NET.gid) return reattach(conn);
      conn.close();
    }
  } catch { /* następna próba za chwilę */ } finally { lost.busy = false; }
}
async function leaveTimeout() {
  const lost = NET.lost;
  if (lost.done) return;
  lost.done = true;
  if (lost.mine) return endGame('loss', 'Nie było Cię ponad minutę – partia poddana');
  // Brak przeciwnika czy brak naszego internetu? Rozstrzyga serwer, przez który łączą się gracze.
  let online = false;
  try { (await openPeer()).destroy(); online = true; } catch {}
  if (NET.lost !== lost) return;
  if (online) endGame('win', 'Przeciwnik nie wrócił w ciągu minuty – partia poddana');
  else endGame('loss', 'Brak połączenia z internetem ponad minutę – partia poddana');
}
function renderNet() {
  const el = $('play-net');
  el.hidden = !NET.lost;
  if (!NET.lost) return;
  const s = Math.max(0, Math.ceil((NET.lost.deadline - Date.now()) / 1000));
  const why = navigator.onLine === false ? 'Nie masz internetu.' : NET.lost.mine || NET.resumed ? 'Wracam do partii…' : 'Przeciwnik się rozłączył.';
  el.innerHTML = `<b>📡 ${why}</b> <span>${s ? `Czas na powrót: <b class="mono">${s} s</b>` : 'Sprawdzam połączenie…'}</span>`;
}
/** Po wejściu na stronę: link do pokoju albo powrót do przerwanej partii. true = zajęliśmy ekran. */
export function openOnline() {
  const q = JOIN, saved = findSaved();
  JOIN = null;
  for (const r of saved.slice(1)) if (Date.now() - r.at > LEAVE_MS) localStorage.removeItem(r.key);
  const free = (r) => r.left || Date.now() - r.at > 4000;   // nikt teraz w tę partię nie gra
  const mine = q ? saved.filter((r) => r.room === q.room) : saved;
  const rec = mine.find(free) || mine[0];
  if (rec) {
    if (free(rec)) { resumeGame(rec); return true; }
    // zapis jest świeży: albo gra inna karta, albo strona właśnie padła – sprawdź za chwilę
    setTimeout(() => {
      const r = findSaved().find((x) => x.key === rec.key);
      if (r && !G.on && (r.left || r.at === rec.at)) resumeGame(r);
      else if (r && q) netStatus('Ta partia jest otwarta w innej karcie.');
    }, 5000);
    if (!q) return false;
  }
  if (q) { if (!rec) joinFriend(q.room, q.tc, q.variant); else { A.showTab('play'); setPlaySub('online'); } return true; }
  return false;
}
let JOIN = null;
function resumeGame(rec) {
  const age = Date.now() - rec.at;
  closeNet();
  Object.assign(NET, { gid: rec.gid, role: rec.role, room: rec.room, opp: rec.opp, oppPid: rec.oppPid, variant: rec.variant, tc: rec.tc, savedAt: rec.at });
  A.showTab('play'); setPlaySub('online');
  startOnline(rec.color, rec.tc);
  NET.resumed = true;
  if (rec.clocks && rec.moves.length >= 2) rec.clocks[rec.moves.length % 2 ? 'b' : 'w'] -= age;
  if (age >= LEAVE_MS) rec.clocks = null;
  try { setState(rec); } catch { localStorage.removeItem(rec.key); }
  if (age >= LEAVE_MS) endGame('loss', 'Nie wróciłeś w ciągu minuty – partia poddana');
  else lose();
}
/** Wywoływane przy końcu partii online: sprząta zapis i pamięta wynik dla gracza, który jeszcze wróci. */
function onlineEnded(res) {
  if (NET.gid) {
    try { localStorage.removeItem(SAVE_KEY + NET.gid + G.color); } catch {}
    NET.over = { t: 'over', gid: NET.gid, res: res === 'win' ? 'loss' : res === 'loss' ? 'win' : 'draw' };
  }
  NET.lost = null; clearInterval(NET.timer);
  renderNet(); clearAsk();
}

// ---------------------------------------------------------------- prośby (cofnięcie ruchu, remis)
/** Pasek z pytaniem zamiast confirm(), które zatrzymałoby stronę i wyglądało jak rozłączenie. */
function ask(kind, text, yes, no) { NET.ask = { kind, text, yes, no }; A.sound.play('GenericNotify'); renderAsk(); }
function clearAsk() { NET.ask = null; renderAsk(); }
function renderAsk() {
  const el = $('play-ask'), a = NET.ask;
  el.hidden = !a;
  if (a) el.innerHTML = `<b>${esc(a.text)}</b><span class="row"><button class="btn primary" data-ask="yes">Zgoda</button><button class="btn" data-ask="no">Odmów</button></span>`;
}
function askTakeback() {
  if (NET.lost) return A.toast('Poczekaj, aż wróci połączenie.');
  if (!G.chess.history({ verbose: true }).some((m) => m.color === G.color)) return A.toast('Nie masz jeszcze ruchu do cofnięcia.');
  if (G.tbAsked === G.rev) return A.toast('Prośba o ten ruch została już wysłana.');
  G.tbAsked = G.rev; G.tbPending = true;
  send({ t: 'tb?' });
  A.toast('Poproszono przeciwnika o cofnięcie ruchu.');
}
function acceptTakeback() {
  const moves = uciList();
  // cofamy do ostatniego ruchu proszącego: jeden półruch, a jeśli zdążyliśmy odpowiedzieć – dwa
  moves.splice(-(G.chess.turn() === G.color ? 1 : 2));
  setState({ moves, clocks: null, rev: G.rev + 1 });
  send(stateMsg('tb!'));
}

function onNet(m, isHost) {
  if (m.t === 'hello') {
    NET.opp = m;
    if (isHost) hostStart();
  } else if (m.t === 'start') {
    NET.gid = m.gid || null;
    startOnline(m.yourColor, m.tc);
  } else if (m.t === 'chat') addChat(NET.opp?.name || 'Przeciwnik', m.text, false);
  else if (m.t === 'rematch?') { if (confirm('Przeciwnik chce rewanżu. Grać?')) { if (isHost) hostStart(); else send(hello()); } }
  else if (!onlineOn()) { if (NET.over && (m.t === 'ping' || m.t === 'move')) send(NET.over); }
  else if (m.t === 'move') {
    if (G.chess.turn() === G.color || (m.rev && m.rev !== G.rev + 1)) return send({ t: 'sync?' });
    let mv;
    try { mv = G.chess.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }); } catch { return send({ t: 'sync?' }); }
    G.rev++;
    if (NET.ask?.kind === 'tb') clearAsk();
    if (m.clocks && G.clocks) G.clocks = m.clocks;
    G.last = [mv.from, mv.to];
    A.sound.forSan(mv.san);
    saveOnline();
    afterMove();
    boom(mv);
    runPremove();
  } else if (m.t === 'ping') send({ t: 'pong' });
  else if (m.t === 'sync?') send(stateMsg('sync'));
  else if (m.t === 'sync') {
    if (m.rev > G.rev) setState(m);
    else if (m.rev === G.rev && NET.resumed && m.clocks && G.clocks) G.clocks = m.clocks;   // zegar tego, kto cały czas był w grze
    NET.resumed = false;
  } else if (m.t === 'tb?') ask('tb', 'Przeciwnik prosi o cofnięcie ruchu', acceptTakeback, () => send({ t: 'tb-' }));
  else if (m.t === 'tb!') {
    if (G.tbPending) { G.tbPending = false; setState(m); A.toast('Ruch cofnięty – zagraj jeszcze raz.'); }
    else { G.rev = Math.max(G.rev, m.rev) + 1; send(stateMsg('sync')); }   // zdążyliśmy już zagrać dalej – obowiązuje nasza pozycja
  } else if (m.t === 'tb-') { if (G.tbPending) A.toast('Przeciwnik nie zgodził się na cofnięcie.'); G.tbPending = false; }
  else if (m.t === 'over') { if (m.gid === NET.gid) endGame(m.res, 'Partia zakończyła się podczas Twojej nieobecności'); }
  else if (m.t === 'resign') endGame('win', 'Przeciwnik się poddał');
  else if (m.t === 'flag') endGame('win', 'Przeciwnikowi skończył się czas');
  else if (m.t === 'draw?') ask('draw', 'Przeciwnik proponuje remis', () => { send({ t: 'draw!' }); endGame('draw', 'Remis za zgodą'); }, () => {});
  else if (m.t === 'draw!') endGame('draw', 'Remis za zgodą');
}
function startOnline(color, tc) {
  const o = NET.opp || {};
  const p = A.profile();
  const atomic = NET.variant === 'atomic';   // atomic online jest bez rankingu
  Object.assign(G, { rev: 0, tbAsked: null, tbPending: false });
  Object.assign(NET, { over: null, lost: null, ask: null, resumed: false, slept: false, ticks: 0, lastTick: Date.now(), lastSeen: Date.now() });
  beginGame({ mode: 'online', variant: NET.variant, color, tc, oppName: o.name || 'Przeciwnik', oppAva: 'cat.png', oppRating: atomic ? undefined : o.rating, myRating: atomic ? undefined : p.ratings[categoryOf(tc)], event: `${atomic ? '💥 Atomic online' : 'Online'} ${tc.replace('+', ' + ')} (${categoryOf(tc)})` });
  renderNet(); renderAsk();
  clearInterval(NET.timer);
  NET.timer = setInterval(netTick, 1000);
}
async function hostFriend() {
  NET.tc = $('online-tc').value;
  NET.variant = $('online-variant').value;
  netStatus('Tworzę pokój…');
  closeNet();
  try {
    await loadPeer();
    const room = Math.random().toString(36).slice(2, 10), id = `${netPrefix()}-g-${room}`;
    NET.peer = await openPeer(id);
    const link = `${location.origin}${location.pathname}?join=${room}&tc=${encodeURIComponent(NET.tc)}${NET.variant === 'atomic' ? '&v=atomic' : ''}`;
    netStatus(`Wyślij ten link znajomemu – gra zacznie się, gdy go otworzy:<div class="link-box"><input class="mono" readonly value="${esc(link)}"><button class="btn" id="copy-link">Kopiuj</button></div><span class="muted">Strona musi być otwarta pod tym samym adresem (najlepiej wersja z internetu).</span>`);
    $('copy-link').onclick = async () => { try { await navigator.clipboard.writeText(link); A.toast('Skopiowano link.'); } catch { prompt('Skopiuj link:', link); } };
    NET.room = room;
    listen(NET.peer, true);
  } catch (e) { netStatus('Nie udało się utworzyć pokoju: ' + esc(e.type || e.message)); }
}
async function joinFriend(short, tc, variant) {
  NET.tc = tc || '10+0';
  NET.variant = variant === 'atomic' ? 'atomic' : 'standard';
  A.showTab('play'); setPlaySub('online');
  netStatus('Łączę z pokojem znajomego…');
  closeNet();
  try {
    await loadPeer();
    NET.peer = await openPeer();
    const conn = await tryConnect(NET.peer, `${netPrefix()}-g-${short}`, 8000);
    if (!conn) return netStatus('Nie mogę połączyć – pokój nie istnieje albo znajomy zamknął stronę.');
    NET.room = short;
    listen(NET.peer, false);
    if (await greet(conn)) netStatus('Połączono!'); else netStatus('Ten pokój jest już zajęty.');
  } catch (e) { netStatus('Błąd połączenia: ' + esc(e.type || e.message)); }
}
async function matchmake() {
  NET.tc = $('online-tc').value;
  NET.variant = $('online-variant').value;
  const key = NET.tc.replace('+', '-');
  closeNet();
  netStatus(`Szukam przeciwnika ${tcLabel()}… <button class="btn" id="mm-cancel">Anuluj</button>`);
  $('mm-cancel').onclick = () => { closeNet(); netStatus('Anulowano.'); };
  try {
    await loadPeer();
    // 1) spróbuj dołączyć do czekającego gracza
    const me = await openPeer();
    NET.peer = me;
    listen(me, false);
    for (let k = 0; k < 6; k++) {
      if (NET.peer !== me) return;
      const conn = await tryConnect(me, `${netPrefix()}-lobby-${key}-${k}`, 2500);
      if (conn && await greet(conn)) { netStatus('Znaleziono przeciwnika!'); return; }
    }
    // 2) nikt nie czeka – zajmij wolne miejsce w poczekalni i czekaj
    me.destroy();
    for (let k = 0; k < 6; k++) {
      try {
        const host = await openPeer(`${netPrefix()}-lobby-${key}-${k}`);
        NET.peer = host;
        netStatus(`Czekam na przeciwnika ${tcLabel()}… (możesz też wysłać komuś link) <button class="btn" id="mm-cancel">Anuluj</button>`);
        $('mm-cancel').onclick = () => { closeNet(); netStatus('Anulowano.'); };
        listen(host, true);
        return;
      } catch (e) { if (e.type !== 'unavailable-id') throw e; }
    }
    netStatus('Poczekalnia jest pełna – spróbuj za chwilę.');
  } catch (e) { netStatus('Błąd: ' + esc(e.type || e.message)); }
}

// ---------------------------------------------------------------- lichess (Board API)
const LI = 'https://lichess.org';
async function liFetch(path, opts = {}) { return fetch(LI + path, { ...opts, headers: { Authorization: 'Bearer ' + A.lichessToken(), ...(opts.headers || {}) } }); }
async function* ndjson(resp, signal) {
  const reader = resp.body.getReader(); const dec = new TextDecoder(); let buf = '';
  while (!signal?.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) { try { yield JSON.parse(line); } catch {} } }
  }
}
function liStatus(t) { $('li-play-status').innerHTML = t; }
async function lichessStart(kind) {
  if (!A.lichessToken()) { liStatus('Najpierw zaloguj się przez lichess (Ustawienia → Konto).'); return; }
  const [t, inc] = $('li-tc').value.split('+').map(Number);
  const ctrl = new AbortController(); G.liAbort?.abort(); G.liAbort = ctrl;
  liStatus('Łączę z lichess…');
  const ev = await liFetch('/api/stream/event', { signal: ctrl.signal });
  if (!ev.ok) { liStatus(`Lichess odmówił (${ev.status}). Zaloguj się ponownie przez lichess.`); return; }
  (async () => { for await (const e of ndjson(ev, ctrl.signal)) if (e.type === 'gameStart') { runLichessGame(e.game.gameId || e.game.id, ctrl); break; } })().catch(() => {});
  try {
    const clock = { 'clock.limit': String(t * 60), 'clock.increment': String(inc || 0), color: $('li-color').value };
    if (kind === 'ai') {
      const r = await liFetch('/api/challenge/ai', { method: 'POST', body: new URLSearchParams({ level: $('li-ai').value, ...clock }), signal: ctrl.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
      liStatus('Startuje partia z komputerem lichess…');
    } else if (kind === 'friend') {
      const user = $('li-friend').value.trim(); if (!user) return liStatus('Wpisz nick przeciwnika.');
      const r = await liFetch('/api/challenge/' + encodeURIComponent(user), { method: 'POST', body: new URLSearchParams({ ...clock, rated: 'false' }), signal: ctrl.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
      liStatus(`Wyzwanie wysłane do ${esc(user)} – czekam…`);
    } else {
      liStatus(`Szukam przeciwnika na lichess (${t}+${inc || 0})… <button class="btn" id="li-cancel">Anuluj</button>`);
      $('li-cancel').onclick = () => { ctrl.abort(); liStatus('Anulowano.'); };
      liFetch('/api/board/seek', { method: 'POST', body: new URLSearchParams({ time: String(t), increment: String(inc || 0), rated: $('li-rated').checked ? 'true' : 'false', variant: 'standard' }), signal: ctrl.signal })
        .then(async (r) => { if (!r.ok) liStatus('Lichess: ' + esc((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status)); }).catch(() => {});
    }
  } catch (e) { liStatus('Błąd: ' + esc(e.message)); }
}
async function runLichessGame(id, ctrl) {
  const r = await liFetch(`/api/board/game/stream/${id}`, { signal: ctrl.signal });
  if (!r.ok) { liStatus('Nie mogę połączyć z partią.'); return; }
  for await (const e of ndjson(r, ctrl.signal)) {
    if (e.type === 'chatLine') {
      if (e.room === 'player') {
        const me = (await A.lichessUser()).toLowerCase();
        const mine = (e.username || '').toLowerCase() === me;
        addChat(mine ? (A.profile().name || 'Ty') : e.username, e.text, mine, e.username === 'lichess');
      }
      continue;
    }
    let state = e;
    if (e.type === 'gameFull') {
      const me = (await A.lichessUser()).toLowerCase();
      const color = e.white.id === me ? 'w' : 'b';
      const opp = color === 'w' ? e.black : e.white;
      beginGame({ mode: 'lichess', color, tc: '0', oppName: opp.name || (opp.aiLevel ? `Stockfish ${opp.aiLevel}` : 'Przeciwnik'), oppAva: 'cat.png', oppRating: opp.rating, myRating: (color === 'w' ? e.white : e.black).rating, event: 'Partia na lichess' });
      G.headers.Site = 'https://lichess.org/' + id;
      G.liId = id;
      $('play-title').innerHTML = `Lichess vs ${esc(G.oppName)} <a href="https://lichess.org/${id}" target="_blank" rel="noopener">↗</a>`;
      state = e.state;
    }
    if (state.type === 'gameState') {
      const prevMoves = G.chess.history({ verbose: true }).map((m) => m.from + m.to + (m.promotion || ''));
      const srv = (state.moves || '').split(' ').filter(Boolean);
      const same = srv.length === prevMoves.length && srv.every((u, i) => u === prevMoves[i]);
      if (!same) {
        G.chess = new Chess();
        let last = null;
        for (const u of srv) last = G.chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        G.last = last ? [last.from, last.to] : null;
        // dźwięk tylko dla nowego ruchu przeciwnika (własny już zagrał)
        if (last && srv.length > prevMoves.length && last.color !== G.color) A.sound.forSan(last.san);
      }
      G.clocks = { w: state.wtime, b: state.btime };
      renderMoveList(); renderClocks(); view();
      if (!same && G.chess.turn() === G.color) runPremove();
      if (state.status && !['started', 'created'].includes(state.status)) {
        const res = !state.winner ? 'draw' : state.winner === (G.color === 'w' ? 'white' : 'black') ? 'win' : 'loss';
        endGame(res, { mate: 'Mat', resign: 'Poddanie', outoftime: 'Na czas', draw: 'Remis', stalemate: 'Pat', aborted: 'Przerwana' }[state.status] || state.status);
        break;
      }
    }
  }
}
async function lichessMove(uci) {
  let mv;
  try { mv = G.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { view(); return; }
  G.last = [mv.from, mv.to];
  G.pendingUci = uci;
  A.sound.forSan(mv.san);
  renderMoveList(); renderClocks(); view();
  const r = await liFetch(`/api/board/game/${G.liId}/move/${uci}`, { method: 'POST' });
  if (!r.ok) {
    A.sound.play('Error'); A.toast('Lichess odrzucił ruch.');
    G.chess.undo(); G.pendingUci = null; G.queue = []; renderMoveList(); view();
  }
}

// ---------------------------------------------------------------- UI
let selectedBot = BOTS[4];
function renderBots() {
  const b = selectedBot;
  $('bot-preview').innerHTML = `<div class="bot-hero"><img src="${botAva(b)}" alt="" onerror="this.src='cat.png'"><div class="bubble">${esc(b.say)}</div></div><div class="bot-name">${esc(b.name)} <span class="mono">${b.elo}</span></div>`;
  $('bot-cats').innerHTML = GROUPS.map(([g, a, z]) => `<div class="bot-group"><div class="bg-head"><b>${g}</b><small>${z - a} boty</small></div>
    <div class="bot-grid">${BOTS.slice(a, z).map((bt) => `<button class="bot ${bt === b ? 'on' : ''}" data-bot="${BOTS.indexOf(bt)}" title="${esc(bt.name)} ${bt.elo}"><img src="${botAva(bt)}" alt="" onerror="this.src='cat.png'"><span>${bt.elo}</span></button>`).join('')}</div></div>`).join('');
}
function renderCareer() {
  const p = A.profile();
  const c = p.career;
  const hard = $('career-diff').value === 'hard';
  const opp = { ...botForElo(c.rating), elo: c.rating };
  const next = RANKS.find(([min]) => min > c.rating);
  const prev = [...RANKS].reverse().find(([min]) => min <= c.rating);
  const pct = next ? ((c.rating - prev[0]) / (next[0] - prev[0])) * 100 : 100;
  $('career-box').innerHTML = `<div class="career-top"><div><small class="eyebrow" style="margin:0">Twoja ranga</small><div class="career-rank">${esc(rankOf(c.rating))}</div></div><div class="career-rating mono">${c.rating}</div></div>
    <div class="bar"><div style="width:${pct}%"></div></div>
    <div class="muted">${next ? `Do rangi „${next[1]}” brakuje ${next[0] - c.rating} pkt.` : 'Najwyższa ranga!'} · partie ${c.games} · wygrane ${c.wins} · rekord ${c.best}</div>
    <div class="career-opp"><img src="${botAva(opp)}" alt=""><div>${A.catSays(hard
      ? `Tryb trudny: rywal ok. <b>${c.rating + 200}–${c.rating + 300}</b>. Za wygraną dostajesz dużo więcej punktów niż zwykle!`
      : `Następny rywal: <b>${esc(opp.name)}</b> grający na Twoim poziomie (${c.rating}). Wygrywaj, żeby awansować – każdy kolejny przeciwnik będzie silniejszy!`)}</div></div>`;
  renderTours();
}
function renderTours() {
  const c = A.profile().career, t = c.tour;
  const trophies = (c.trophies || []).filter((x) => x.won).length;
  let html = `<h3 class="tour-title">Turnieje <small class="muted">· wygrane: ${trophies}</small></h3>`;
  if (t) {
    const pts = t.results.reduce((a, b) => a + b, 0);
    html += `<div class="card tour on"><div class="tour-head"><b>${esc(t.name)}</b><span class="pill accent">runda ${t.round + 1}/${t.rounds}</span></div>
      <div class="tour-rounds">${t.opps.map((e, i) => `<span class="tr ${i < t.round ? (t.results[i] === 1 ? 'w' : t.results[i] ? 'd' : 'l') : i === t.round ? 'cur' : ''}">${e}</span>`).join('')}</div>
      <div class="muted">Masz ${pts} pkt. Nagroda: ${t.perPt} za punkt + ${t.win} za zwycięstwo turnieju (min. 75% punktów).</div>
      <div class="row"><button class="btn primary" data-tour-next>Graj rundę ${t.round + 1} (rywal ${t.opps[t.round]})</button><button class="btn" data-tour-quit>Wycofaj się</button></div></div>`;
  } else {
    html += TOURS.map((x) => {
      const lock = c.rating < x.min;
      return `<div class="card tour ${lock ? 'locked' : ''}"><div class="tour-head"><b>${esc(x.name)}</b><span class="pill">${x.rounds} rund</span></div>
        <div class="muted">Rywale +${x.add[0]}–${x.add[1]} od Twojego rankingu · nagroda do <b class="up">+${x.perPt * x.rounds + x.win}</b></div>
        ${lock ? `<div class="muted">🔒 Wymaga rankingu kariery ${x.min}</div>` : `<button class="btn primary" data-tour="${x.id}">Zapisz się</button>`}</div>`;
    }).join('');
  }
  $('career-tours').innerHTML = html;
}
function startTourRound() {
  const t = A.profile().career.tour; if (!t) return;
  const e = t.opps[t.round];
  startBotGame({ ...botForElo(e), elo: e }, { mode: 'career', tour: true, tc: $('career-tc').value, color: t.round % 2 ? 'b' : 'w' });
}
function setPlaySub(s) {
  if (!G.on) showSetup();
  for (const b of $('play-sub').children) b.classList.toggle('active', b.dataset.sub === s);
  for (const id of ['bots', 'coach', 'career', 'online', 'lichess', 'engine', 'atomic']) $('play-' + id + '-pane').hidden = id !== s;
  if (s === 'coach') renderCoachSetup();
  if (s === 'career') renderCareer();
  if (s === 'atomic') renderAtomic();
  if (s === 'online') renderOnlineRatings();
  A.store.set('playSub', s);
}
function renderCoachSetup() {
  const sel = $('cg-bot');
  if (!sel.options.length) {
    sel.innerHTML = `<optgroup label="Zagraj z Meowtensem">${MEOW_LEVELS.map((e) => `<option value="m:${e}">Meowtens (${e})</option>`).join('')}</optgroup>`
      + GROUPS.map(([g, a, z]) => `<optgroup label="${g}">${BOTS.slice(a, z).map((b) => `<option value="${BOTS.indexOf(b)}">${esc(b.name)} (${b.elo})</option>`).join('')}</optgroup>`).join('');
    sel.value = String(A.store.get('coachBot', 'm:1000'));
    if (!sel.value) sel.value = 'm:1000';
  }
}
function renderOnlineRatings() {
  const r = A.profile().ratings;
  $('online-ratings').innerHTML = `<span class="pill accent">Bullet ${r.bullet}</span><span class="pill accent">Blitz ${r.blitz}</span><span class="pill accent">Rapid ${r.rapid}</span>`;
}
function showSetup() {
  document.body.classList.add('setup-open');
  $('play-setup').hidden = false; $('play-game').hidden = true; $('play-result').hidden = true;
  if (G.chess && !G.on) { G.chess = null; A.S.train = null; A.render(); }
}
export function onShowPlayTab(name) {
  if (name !== 'play') return;
  if (G.on && G.chess) view();      // trwająca partia – wróć do niej
  else showSetup();                  // zakończona – od razu wybór nowej gry
}
export function initPlay(api) {
  A = api;
  const sel = $('play-engine');
  sel.innerHTML = $('review-engine').innerHTML;
  sel.value = A.store.get('playEngine', sel.value);
  sel.onchange = () => A.store.set('playEngine', sel.value);
  const eloL = (v) => `${v} · ${v < 800 ? 'początkujący' : v < 1200 ? 'amator' : v < 1600 ? 'klubowy' : v < 2000 ? 'mocny klubowy' : v < 2400 ? 'mistrz' : 'arcymistrz'}`;
  $('play-elo').value = A.store.get('playElo', 1200);
  $('play-elo-l').textContent = eloL(+$('play-elo').value);
  $('play-elo').oninput = () => { $('play-elo-l').textContent = eloL(+$('play-elo').value); A.store.set('playElo', +$('play-elo').value); };
  $('play-sub').onclick = (e) => { const s = e.target.dataset.sub; if (s) setPlaySub(s); };
  $('bot-cats').onclick = (e) => { const b = e.target.closest('[data-bot]'); if (b) { selectedBot = BOTS[+b.dataset.bot]; A.store.set('bot', +b.dataset.bot); renderBots(); } };
  $('bot-start').onclick = () => startBotGame(selectedBot);
  $('bot-coach').checked = A.store.get('botCoach', false);
  $('bot-coach').onchange = () => A.store.set('botCoach', $('bot-coach').checked);
  $('cg-start').onclick = () => {
    const v = $('cg-bot').value;
    A.store.set('coachBot', v);
    const bot = v.startsWith('m:') ? meowBot(+v.slice(2)) : BOTS[+v] || BOTS[4];
    startBotGame(bot, { coachGame: true, tc: '0', color: pickColor($('cg-color').value), meow: v.startsWith('m:') });
  };
  $('play-hint').onclick = async () => {
    if (!G.on || !G.coachGame || G.chess.turn() !== G.color) return;
    const fen = G.chess.fen();
    $('play-hint').disabled = true;
    const ev = await coachEval(fen);
    $('play-hint').disabled = false;
    if (!ev?.best || G.chess.fen() !== fen) return;
    G.hint = { fen, uci: ev.best };
    A.toast('Podpowiedź: zielona strzałka pokazuje najlepszy ruch.');
    view();
  };
  $('career-start').onclick = () => {
    const c = A.profile().career, hard = $('career-diff').value === 'hard';
    const e = careerOpp(c.rating, hard);
    startBotGame({ ...botForElo(e), elo: e }, { mode: 'career', hard, tc: $('career-tc').value, color: pickColor('r') });
  };
  $('career-tours').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const p = A.profile();
    if (b.dataset.tour) {
      const x = TOURS.find((t) => t.id === b.dataset.tour);
      const opps = Array.from({ length: x.rounds }, () => capElo(p.career.rating + rnd(x.add[0], x.add[1]))).sort((a, b) => a - b);
      p.career.tour = { ...x, round: 0, results: [], opps };
      A.saveProfile(p); renderTours(); A.toast(`Zapisano do turnieju „${x.name}”.`);
    } else if (b.hasAttribute('data-tour-next')) startTourRound();
    else if (b.hasAttribute('data-tour-quit')) { if (confirm('Wycofać się z turnieju? Zdobyte punkty przepadną.')) { p.career.tour = null; A.saveProfile(p); renderTours(); } }
  };
  $('play-moves').onclick = (e) => {
    const m = e.target.closest('[data-ply]'); if (!m || !G.chess) return;
    const n = G.chess.history().length, v = +m.dataset.ply;
    G.viewPly = v >= n ? null : v;
    renderMoveList(); view();
  };
  $('chat-form').onsubmit = (e) => { e.preventDefault(); sendChat($('chat-input').value); $('chat-input').value = ''; };
  $('chat-quick').onclick = (e) => { const b = e.target.closest('button'); if (b) sendChat(b.textContent); };
  $('play-start').onclick = () => { const elo = +$('play-elo').value; startBotGame({ ...botForElo(elo), name: `Stockfish ${elo}`, elo }, { mode: 'custom', color: pickColor($('play-color').value), tc: $('play-tc').value }); };
  $('atomic-bots').onclick = (e) => { const b = e.target.closest('[data-abot]'); if (b) { A.store.set('atomicBot', +b.dataset.abot); renderAtomic(); } };
  $('atomic-start').onclick = () => startAtomic(renderAtomic(), pickColor($('atomic-color').value), $('atomic-tc').value);
  $('atomic-online').onclick = () => { setPlaySub('online'); $('online-variant').value = 'atomic'; };
  $('online-friend').onclick = hostFriend;
  $('online-seek').onclick = matchmake;
  $('play-resign').onclick = async () => {
    if (!G.on || !confirm('Poddać partię?')) return;
    if (G.mode === 'lichess') { await liFetch(`/api/board/game/${G.liId}/resign`, { method: 'POST' }); return; }
    if (G.mode === 'online') send({ t: 'resign' });
    endGame('loss', 'Poddanie');
  };
  $('play-draw').onclick = () => { if (G.on && G.mode === 'online') { if (NET.lost) return A.toast('Poczekaj, aż wróci połączenie.'); send({ t: 'draw?' }); A.toast('Zaproponowano remis.'); } else if (G.on) A.toast('Bot nie przyjmuje remisów 😺'); };
  for (const t of ['pointermove', 'pointerdown', 'pointerup', 'touchmove']) document.addEventListener(t, trackBlast, { passive: true });
  $('play-ask').onclick = (e) => { const b = e.target.closest('[data-ask]'), a = NET.ask; if (b && a) { clearAsk(); a[b.dataset.ask](); } };
  window.addEventListener('pagehide', () => saveOnline(true));
  $('play-takeback').onclick = () => {
    if (onlineOn()) return askTakeback();
    if (!G.on || !['bot', 'custom', 'atomic'].includes(G.mode)) return;
    G.chess.undo(); if (G.chess.turn() !== G.color) G.chess.undo();
    const h = G.chess.history({ verbose: true }); const l = h[h.length - 1];
    G.last = l ? [l.from, l.to] : null;
    const n = G.chess.history().length;
    for (const k of [...COACH.rev.keys()]) if (k > n) COACH.rev.delete(k);
    renderMoveList(); view();
  };
  $('play-coach-btn').onclick = () => {
    G.coachOn = !G.coachOn;
    if (coachOn()) { const n = G.chess.history().length; for (let p = Math.max(1, n - 1); p <= n; p++) coachMove(p); }
    renderMoveList(); view();
  };
  $('play-result').addEventListener('click', (e) => {
    const r = e.target.closest('[data-r]')?.dataset.r;
    if (!r) return;
    if (r === 'review') { A.S.train = null; A.reviewPgn(G.pgn); }
    if (r === 'new') { showSetup(); closeNet(); if (G.mode === 'career') { setPlaySub('career'); renderCareer(); } }
    if (r === 'tour-next') startTourRound();
    if (r === 'rematch') {
      if (G.mode === 'online') { if (!NET.conn?.open) A.toast('Przeciwnik już wyszedł.'); else { send({ t: 'rematch?' }); A.toast('Wysłano propozycję rewanżu.'); } }
      else if (G.mode === 'lichess') lichessStart('ai');
      else if (G.mode === 'atomic') startAtomic(G.lastSetup.bot, G.lastSetup.color === 'w' ? 'b' : 'w', G.tc);
      else if (G.lastSetup) startBotGame(G.lastSetup.bot, { mode: G.lastSetup.kind, color: G.lastSetup.color === 'w' ? 'b' : 'w', tc: G.tc, coachGame: G.lastSetup.coachGame, meow: G.lastSetup.meow });
    }
  });
  for (const b of document.querySelectorAll('[data-li]')) b.onclick = () => lichessStart(b.dataset.li);
  selectedBot = BOTS[A.store.get('bot', 4)] || BOTS[4];
  renderBots();
  setPlaySub(A.store.get('playSub', 'bots'));
  const q = new URLSearchParams(location.search);
  if (q.get('join')) { JOIN = { room: q.get('join'), tc: q.get('tc'), variant: q.get('v') }; history.replaceState(null, '', location.pathname); }   // dokończy openOnline()
}
/** „Graj od tej pozycji”: gracz prowadzi stronę, która jest na ruchu, przeciwnik = wybrany bot. */
export function playFromFen(fen) {
  try { new Chess(fen); } catch { return A.toast('Niepoprawna pozycja.'); }
  const c = new Chess(fen);
  if (c.isGameOver()) return A.toast('W tej pozycji partia jest już zakończona.');
  A.showTab('play'); setPlaySub('bots');
  startBotGame(selectedBot, { color: c.turn(), tc: '0', fen });
}
export function quickPlay(tc) { A.showTab('play'); setPlaySub('online'); $('online-tc').value = tc; $('online-variant').value = 'standard'; matchmake(); }
export function playBots() { A.showTab('play'); setPlaySub('bots'); }
export function playCareer() { A.showTab('play'); setPlaySub('career'); }
export function playAtomic() { A.showTab('play'); setPlaySub('atomic'); }
export function playFriend() { A.showTab('play'); setPlaySub('online'); }
