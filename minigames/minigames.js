// Minigry szachowe: szybkie gry na refleks, wyobraźnię i wiedzę o szachistach.
import { Chess } from '../vendor/chess.js';

let A;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rnd = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = rnd(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const FILES = 'abcdefgh';
const sqName = (f, r) => FILES[f] + (r + 1);
const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

const G = { game: null, timer: null };
const best = () => A.store.get('mgBest', {});
function saveBest(id, score) {
  const b = best();
  const isNew = !(id in b) || score > b[id];
  if (isNew) { b[id] = score; A.store.set('mgBest', b); }
  return isNew;
}

const GAMES = [
  { id: 'squares', emoji: '🎯', name: 'Gdzie jest pole?', desc: 'Klikaj pola po nazwie. 30 sekund – ile trafisz?' },
  { id: 'knight', emoji: '🐴', name: 'Trasa skoczka', desc: 'Doprowadź skoczka do celu najkrótszą drogą. 60 sekund.' },
  { id: 'queens', emoji: '👑', name: 'Ośmiu hetmanów', desc: 'Ustaw 8 hetmanów tak, żeby żaden nie atakował innego.' },
  { id: 'material', emoji: '⚖️', name: 'Kto ma przewagę?', desc: 'Policz materiał w pozycji szybciej niż zegar. 45 sekund.' },
  { id: 'quiz', emoji: '🧠', name: 'Quiz o szachistach', desc: '10 pytań o mistrzów, historię i debiuty.' },
  { id: 'timeline', emoji: '🗓️', name: 'Oś czasu mistrzów', desc: 'Ułóż mistrzów świata w kolejności zdobycia tytułu.' },
];

// ---------------------------------------------------------------- wspólne
function stopTimer() { clearInterval(G.timer); G.timer = null; }
function startTimer(sec, onEnd) {
  stopTimer();
  G.end = performance.now() + sec * 1000;
  const tick = () => {
    const left = Math.max(0, (G.end - performance.now()) / 1000);
    const el = $('mg-time');
    if (el) { el.textContent = left.toFixed(left < 10 ? 1 : 0) + ' s'; el.classList.toggle('low', left < 6); }
    if (left <= 0) { stopTimer(); onEnd(); }
  };
  tick();
  G.timer = setInterval(tick, 100);
}
function shell(game, inner, { time = true } = {}) {
  return `<div class="mg-play">
    <div class="mg-top"><button class="btn" data-mg="back">← Minigry</button><b>${game.emoji} ${esc(game.name)}</b>
      <span class="mg-score">Wynik: <b id="mg-score">0</b></span>${time ? '<span class="mg-time" id="mg-time"></span>' : ''}</div>
    ${inner}</div>`;
}
function setScore(v) { const el = $('mg-score'); if (el) el.textContent = v; }
function flash(cls) {
  const el = document.querySelector('#mg-body .mg-board, #mg-body .mg-q');
  if (!el) return;
  el.classList.remove('ok', 'bad'); void el.offsetWidth; el.classList.add(cls);
}
function finish(id, score, label, extra = '') {
  stopTimer();
  const isNew = saveBest(id, score);
  A.sound?.play?.(isNew ? 'Confirmation' : 'GenericNotify');
  const game = GAMES.find((g) => g.id === id);
  $('mg-body').innerHTML = shell(game, `<div class="mg-over">
    ${A.catSays(`<b>${esc(label)}</b><br>${isNew ? '🏆 Nowy rekord!' : `Rekord: ${best()[id]}`}${extra}`)}
    <div class="row"><button class="btn primary" data-mg="again">Zagraj jeszcze raz</button><button class="btn" data-mg="back">Wszystkie minigry</button></div></div>`, { time: false });
  setScore(score);
}

/** Plansza z polami do klikania. pieces: {sq: 'wN'}, marks: {sq: 'cls'} */
function boardHtml({ pieces = {}, marks = {}, flip = false, coords = true } = {}) {
  let cells = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const f = flip ? 7 - x : x, r = flip ? y : 7 - y;
    const sq = sqName(f, r);
    const p = pieces[sq];
    const dark = (f + r) % 2 === 0;
    const cf = coords && y === 7 ? `<em class="cf">${FILES[f]}</em>` : '';
    const cr = coords && x === 0 ? `<em class="cr">${r + 1}</em>` : '';
    cells += `<i class="${dark ? 'd' : 'l'} ${marks[sq] || ''}" data-sq="${sq}">${p ? `<piece class="${ROLE[p[1].toLowerCase()]} ${p[0] === 'w' ? 'white' : 'black'}"></piece>` : ''}${cf}${cr}</i>`;
  }
  return `<div class="mini mg-board">${cells}</div>`;
}
function onBoardClick(fn) {
  $('mg-body').querySelector('.mg-board').onclick = (e) => { const sq = e.target.closest('[data-sq]')?.dataset.sq; if (sq) fn(sq); };
}

// ---------------------------------------------------------------- 1. Gdzie jest pole?
function playSquares() {
  const game = GAMES[0];
  let score = 0, miss = 0;
  const flip = A.store.get('mgFlip', false);
  const next = () => {
    let t; do t = sqName(rnd(8), rnd(8)); while (t === G.target);
    G.target = t;
    $('mg-target').textContent = t;
  };
  $('mg-body').innerHTML = shell(game, `<div class="mg-ask">Kliknij pole: <b id="mg-target"></b>
      <label class="check"><input type="checkbox" id="mg-flip" ${flip ? 'checked' : ''}> grasz czarnymi</label>
      <label class="check"><input type="checkbox" id="mg-coords"> pokaż współrzędne</label></div>
    <div id="mg-bwrap">${boardHtml({ flip, coords: false })}</div>`);
  const redraw = () => { $('mg-bwrap').innerHTML = boardHtml({ flip: $('mg-flip').checked, coords: $('mg-coords').checked }); bind(); };
  const bind = () => onBoardClick((sq) => {
    if (sq === G.target) { score++; setScore(score); flash('ok'); A.sound?.play?.('Move'); next(); }
    else { miss++; flash('bad'); A.sound?.play?.('Error'); const el = $('mg-body').querySelector(`[data-sq="${sq}"]`); el?.classList.add('miss'); setTimeout(() => el?.classList.remove('miss'), 400); }
  });
  $('mg-flip').onchange = () => { A.store.set('mgFlip', $('mg-flip').checked); redraw(); };
  $('mg-coords').onchange = redraw;
  bind(); next();
  startTimer(30, () => finish('squares', score, `Trafione pola: ${score}`, miss ? `<br>Pomyłki: ${miss}` : ''));
}

// ---------------------------------------------------------------- 2. Trasa skoczka
const KN = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const sqXY = (sq) => [FILES.indexOf(sq[0]), +sq[1] - 1];
function knightDist(a, b) {
  const [ax, ay] = sqXY(a), target = b;
  const seen = new Map([[a, 0]]); const q = [[ax, ay]];
  while (q.length) {
    const [x, y] = q.shift(); const d = seen.get(sqName(x, y));
    if (sqName(x, y) === target) return d;
    for (const [dx, dy] of KN) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx > 7 || ny > 7) continue; const s = sqName(nx, ny); if (!seen.has(s)) { seen.set(s, d + 1); q.push([nx, ny]); } }
  }
  return 99;
}
function playKnight() {
  const game = GAMES[1];
  let score = 0, reached = 0;
  const newTarget = () => {
    let t; do t = sqName(rnd(8), rnd(8)); while (t === G.kn || knightDist(G.kn, t) < 2);
    G.kt = t; G.kmin = knightDist(G.kn, t); G.kmoves = 0;
  };
  const draw = () => {
    const [x, y] = sqXY(G.kn);
    const marks = { [G.kt]: 'target' };
    for (const [dx, dy] of KN) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < 8 && ny < 8) marks[sqName(nx, ny)] = (marks[sqName(nx, ny)] || '') + ' hint'; }
    $('mg-bwrap').innerHTML = boardHtml({ pieces: { [G.kn]: 'wN' }, marks });
    $('mg-info').innerHTML = `Cel: <b>${G.kt}</b> · najkrócej: <b>${G.kmin}</b> ${G.kmin === 1 ? 'ruch' : G.kmin < 5 ? 'ruchy' : 'ruchów'} · wykonane: <b>${G.kmoves}</b>`;
    onBoardClick((sq) => {
      const [sx, sy] = sqXY(sq);
      if (!KN.some(([dx, dy]) => x + dx === sx && y + dy === sy)) { flash('bad'); return; }
      G.kn = sq; G.kmoves++; A.sound?.play?.('Move');
      if (sq === G.kt) {
        reached++;
        const pts = G.kmoves === G.kmin ? 3 : 1;
        score += pts; setScore(score); flash('ok');
        A.toast(pts === 3 ? '+3 – najkrótsza droga!' : '+1 – cel osiągnięty, ale dało się krócej');
        newTarget();
      }
      draw();
    });
  };
  $('mg-body').innerHTML = shell(game, `<div class="mg-ask" id="mg-info"></div><div id="mg-bwrap"></div><div class="muted mg-help">Najkrótsza droga = 3 pkt, dłuższa = 1 pkt. Kropki pokazują możliwe ruchy skoczka.</div>`);
  G.kn = sqName(rnd(8), rnd(8)); newTarget(); draw();
  startTimer(60, () => finish('knight', score, `Punkty: ${score}`, `<br>Osiągnięte cele: ${reached}`));
}

// ---------------------------------------------------------------- 3. Ośmiu hetmanów
function playQueens() {
  const game = GAMES[2];
  const qs = new Set();
  const t0 = performance.now();
  const attacks = (a, b) => { const [ax, ay] = sqXY(a), [bx, by] = sqXY(b); return ax === bx || ay === by || Math.abs(ax - bx) === Math.abs(ay - by); };
  const draw = () => {
    const pieces = {}, marks = {};
    for (const q of qs) pieces[q] = 'wQ';
    for (const q of qs) for (const o of qs) if (q !== o && attacks(q, o)) marks[q] = 'clash';
    // pola bite przez postawione hetmany
    for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) { const s = sqName(f, r); if (!qs.has(s) && [...qs].some((q) => attacks(q, s))) marks[s] = (marks[s] || '') + ' covered'; }
    $('mg-bwrap').innerHTML = boardHtml({ pieces, marks });
    const clashes = Object.values(marks).filter((m) => m.includes('clash')).length;
    $('mg-info').innerHTML = `Hetmany: <b>${qs.size}/8</b>${clashes ? ` · <span style="color:#fa412d">${clashes} hetmanów się atakuje</span>` : ''}`;
    setScore(qs.size);
    onBoardClick((sq) => {
      if (qs.has(sq)) qs.delete(sq); else if (qs.size < 8) qs.add(sq); else { A.toast('Masz już 8 hetmanów – zdejmij któregoś.'); return; }
      A.sound?.play?.('Move');
      draw();
      const ok = qs.size === 8 && ![...qs].some((a) => [...qs].some((b) => a !== b && attacks(a, b)));
      if (ok) {
        const sec = Math.round((performance.now() - t0) / 1000);
        stopTimer();
        // im szybciej, tym więcej punktów
        setTimeout(() => finish('queens', Math.max(10, 300 - sec), `Udało się w ${sec} s!`, '<br>Istnieje 92 różnych rozwiązań – spróbuj znaleźć inne.'), 500);
      }
    });
  };
  $('mg-body').innerHTML = shell(game, `<div class="mg-ask" id="mg-info"></div><div id="mg-bwrap"></div>
    <div class="row"><label class="check"><input type="checkbox" id="mg-cover" checked> pokazuj bite pola</label><button class="btn" id="mg-clear">Wyczyść</button></div>`, { time: true });
  $('mg-cover').onchange = () => $('mg-body').classList.toggle('mg-nocover', !$('mg-cover').checked);
  $('mg-clear').onclick = () => { qs.clear(); draw(); };
  draw();
  // zegar rośnie (stoper)
  stopTimer();
  G.timer = setInterval(() => { const el = $('mg-time'); if (el) el.textContent = Math.round((performance.now() - t0) / 1000) + ' s'; }, 250);
}

// ---------------------------------------------------------------- 4. Kto ma przewagę?
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function randomPosition() {
  for (;;) {
    const c = new Chess();
    const plies = 16 + rnd(40);
    for (let i = 0; i < plies && !c.isGameOver(); i++) {
      const ms = c.moves({ verbose: true });
      const caps = ms.filter((m) => m.captured);
      const m = caps.length && Math.random() < 0.55 ? caps[rnd(caps.length)] : ms[rnd(ms.length)];
      c.move(m);
    }
    if (c.isGameOver()) continue;
    let w = 0, b = 0;
    for (const row of c.board()) for (const p of row) if (p) (p.color === 'w' ? (w += VAL[p.type]) : (b += VAL[p.type]));
    if (w + b < 70) return { fen: c.fen(), diff: w - b, board: c.board() };
  }
}
function playMaterial() {
  const game = GAMES[3];
  let score = 0, streak = 0;
  const label = (d) => (d === 0 ? 'Równo' : d > 0 ? `Białe +${d}` : `Czarne +${-d}`);
  const next = () => {
    const pos = randomPosition();
    G.diff = pos.diff;
    const pieces = {};
    for (const row of pos.board) for (const p of row) if (p) pieces[p.square] = p.color + p.type.toUpperCase();
    const opts = new Set([pos.diff]);
    while (opts.size < 4) { const d = pos.diff + (rnd(9) - 4); opts.add(d); }
    $('mg-bwrap').innerHTML = boardHtml({ pieces, coords: false });
    $('mg-opts').innerHTML = [...opts].sort((a, b) => b - a).map((d) => `<button class="btn" data-d="${d}">${label(d)}</button>`).join('');
  };
  $('mg-body').innerHTML = shell(game, `<div class="mg-ask">Kto ma przewagę materialną i ile? <span class="muted">(pionek 1, skoczek/goniec 3, wieża 5, hetman 9)</span></div>
    <div id="mg-bwrap"></div><div class="mg-opts" id="mg-opts"></div>`);
  $('mg-opts').onclick = (e) => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    if (+b.dataset.d === G.diff) { streak++; score += 1 + Math.min(4, Math.floor(streak / 3)); setScore(score); flash('ok'); A.sound?.play?.('Move'); }
    else { streak = 0; flash('bad'); A.sound?.play?.('Error'); A.toast(`Było: ${label(G.diff)}`); }
    next();
  };
  next();
  startTimer(45, () => finish('material', score, `Punkty: ${score}`, '<br>Seria 3 trafień z rzędu daje bonus.'));
}

// ---------------------------------------------------------------- 5. Quiz o szachistach
const QUIZ = [
  ['Kto był pierwszym oficjalnym mistrzem świata w szachach?', 'Wilhelm Steinitz', ['Emanuel Lasker', 'Paul Morphy', 'José Raúl Capablanca']],
  ['Z jakiego kraju pochodził mistrz świata José Raúl Capablanca?', 'Kuba', ['Hiszpania', 'Argentyna', 'Meksyk']],
  ['Kto wygrał mecz o mistrzostwo świata w Reykjavíku w 1972 roku?', 'Bobby Fischer', ['Borys Spasski', 'Anatolij Karpow', 'Tigran Petrosjan']],
  ['Kto przegrał z Bobbym Fischerem mecz o tytuł w 1972 roku?', 'Borys Spasski', ['Michaił Tal', 'Wiktor Korcznoj', 'Michaił Botwinnik']],
  ['Który mistrz świata utrzymywał tytuł najdłużej – 27 lat?', 'Emanuel Lasker', ['Garri Kasparow', 'Anatolij Karpow', 'Magnus Carlsen']],
  ['Kto został najmłodszym mistrzem świata w historii (2024, 18 lat)?', 'Gukesh Dommaraju', ['Magnus Carlsen', 'Ding Liren', 'Alireza Firouzja']],
  ['Z jakiego kraju pochodzi Magnus Carlsen?', 'Norwegia', ['Szwecja', 'Dania', 'Islandia']],
  ['Którego mistrza świata nazywano „Czarodziejem z Rygi”?', 'Michaił Tal', ['Aleksander Alechin', 'Wasilij Smysłow', 'Borys Spasski']],
  ['Który mistrz świata pochodził z Holandii?', 'Max Euwe', ['Jan Timman', 'Anish Giri', 'Emanuel Lasker']],
  ['Kto odebrał tytuł Garriemu Kasparowowi w meczu w 2000 roku?', 'Władimir Kramnik', ['Wiswanathan Anand', 'Weselin Topałow', 'Anatolij Karpow']],
  ['Jak nazywał się komputer, który w 1997 roku wygrał mecz z Kasparowem?', 'Deep Blue', ['AlphaZero', 'Stockfish', 'Fritz']],
  ['Kto był pierwszym mistrzem świata z Indii?', 'Wiswanathan Anand', ['Gukesh Dommaraju', 'Pentala Harikrishna', 'Arjun Erigaisi']],
  ['Który polski szachista wygrał Puchar Świata FIDE w 2021 roku?', 'Jan-Krzysztof Duda', ['Radosław Wojtaszek', 'Mateusz Bartel', 'Kacper Piorun']],
  ['Kto zdobył tytuł mistrza świata w 2023 roku po meczu z Janem Niepomniaszczim?', 'Ding Liren', ['Magnus Carlsen', 'Fabiano Caruana', 'Hikaru Nakamura']],
  ['Kto był mistrzem świata w latach 1975–1985?', 'Anatolij Karpow', ['Borys Spasski', 'Garri Kasparow', 'Tigran Petrosjan']],
  ['W jakim mieście urodził się Garri Kasparow?', 'Baku', ['Moskwa', 'Erywań', 'Tbilisi']],
  ['Judit Polgár, najsilniejsza szachistka w historii, pochodzi z:', 'Węgier', ['Rumunii', 'Czech', 'Polski']],
  ['Kto napisał słynną książkę „Mój system”?', 'Aron Nimzowitsch', ['Siegbert Tarrasch', 'Emanuel Lasker', 'Max Euwe']],
  ['Rekordowy ranking FIDE Magnusa Carlsena wynosi:', '2882', ['2851', '2900', '2865']],
  ['Akiba Rubinstein, jeden z najsilniejszych graczy początku XX wieku, urodził się w:', 'Polsce', ['Rosji', 'Austrii', 'Niemczech']],
  ['Jak nazywa się debiut 1.e4 c5?', 'Obrona sycylijska', ['Obrona francuska', 'Obrona Caro-Kann', 'Obrona skandynawska']],
  ['Jak nazywa się debiut 1.e4 e6?', 'Obrona francuska', ['Obrona holenderska', 'Obrona Pirca', 'Obrona sycylijska']],
  ['Jak nazywa się debiut 1.e4 e5 2.Sf3 Sc6 3.Gb5?', 'Partia hiszpańska', ['Partia włoska', 'Partia szkocka', 'Gambit królewski']],
  ['Jak nazywa się debiut 1.d4 d5 2.c4?', 'Gambit hetmański', ['Partia angielska', 'System londyński', 'Obrona słowiańska']],
  ['Jak nazywa się debiut 1.e4 c6?', 'Obrona Caro-Kann', ['Obrona Aliechina', 'Obrona nowoczesna', 'Obrona francuska']],
  ['Ile pól ma szachownica?', '64', ['81', '100', '49']],
  ['Jak nazywa się specjalne bicie pionkiem, które istnieje tylko zaraz po ruchu pionka o dwa pola?', 'Bicie w przelocie', ['Roszada', 'Promocja', 'Zwornik']],
  ['Jakiej figury NIE można wybrać przy promocji pionka?', 'Króla', ['Skoczka', 'Wieży', 'Gońca']],
];
function playQuiz() {
  const game = GAMES[4];
  const qs = shuffle(QUIZ).slice(0, 10);
  let i = 0, score = 0;
  const show = () => {
    if (i >= qs.length) return finish('quiz', score, `Poprawne odpowiedzi: ${score}/10`);
    const [q, ok, wrong] = qs[i];
    const opts = shuffle([ok, ...wrong]);
    $('mg-qwrap').innerHTML = `<div class="mg-q"><small>Pytanie ${i + 1} z 10</small><h3>${esc(q)}</h3>
      <div class="mg-opts col">${opts.map((o) => `<button class="btn" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>`;
    $('mg-qwrap').querySelector('.mg-opts').onclick = (e) => {
      const b = e.target.closest('[data-o]'); if (!b || G.locked) return;
      G.locked = true;
      const good = b.dataset.o === ok;
      if (good) { score++; setScore(score); A.sound?.play?.('Move'); } else A.sound?.play?.('Error');
      for (const x of $('mg-qwrap').querySelectorAll('[data-o]')) x.classList.add(x.dataset.o === ok ? 'right' : x === b ? 'wrong' : 'dim');
      setTimeout(() => { G.locked = false; i++; show(); }, good ? 700 : 1500);
    };
  };
  $('mg-body').innerHTML = shell(game, '<div id="mg-qwrap"></div>', { time: false });
  G.locked = false;
  show();
}

// ---------------------------------------------------------------- 6. Oś czasu mistrzów
const CHAMPS = [
  ['Wilhelm Steinitz', 1886], ['Emanuel Lasker', 1894], ['José Raúl Capablanca', 1921], ['Aleksander Alechin', 1927],
  ['Max Euwe', 1935], ['Michaił Botwinnik', 1948], ['Wasilij Smysłow', 1957], ['Michaił Tal', 1960],
  ['Tigran Petrosjan', 1963], ['Borys Spasski', 1969], ['Bobby Fischer', 1972], ['Anatolij Karpow', 1975],
  ['Garri Kasparow', 1985], ['Władimir Kramnik', 2000], ['Wiswanathan Anand', 2007], ['Magnus Carlsen', 2013],
  ['Ding Liren', 2023], ['Gukesh Dommaraju', 2024],
];
function playTimeline() {
  const game = GAMES[5];
  let round = 0, score = 0;
  const ROUNDS = 6;
  const show = () => {
    if (round >= ROUNDS) return finish('timeline', score, `Poprawnie ułożone: ${score}/${ROUNDS}`);
    const set = shuffle(CHAMPS).slice(0, 4);
    const order = [...set].sort((a, b) => a[1] - b[1]);
    const picked = [];
    const draw = () => {
      $('mg-qwrap').innerHTML = `<div class="mg-q"><small>Runda ${round + 1} z ${ROUNDS}</small><h3>Kliknij od najwcześniejszego mistrza świata do najpóźniejszego</h3>
        <div class="mg-tl">${picked.map((p, k) => `<span class="mg-chip">${k + 1}. ${esc(p[0])}</span>`).join('')}</div>
        <div class="mg-opts col">${set.filter((s) => !picked.includes(s)).map((s) => `<button class="btn" data-n="${esc(s[0])}">${esc(s[0])}</button>`).join('')}</div></div>`;
      $('mg-qwrap').querySelector('.mg-opts').onclick = (e) => {
        const b = e.target.closest('[data-n]'); if (!b) return;
        picked.push(set.find((s) => s[0] === b.dataset.n));
        A.sound?.play?.('Move');
        if (picked.length < 4) return draw();
        const ok = picked.every((p, k) => p === order[k]);
        if (ok) score++;
        setScore(score);
        $('mg-qwrap').innerHTML = `<div class="mg-q ${ok ? 'ok' : 'bad'}"><h3>${ok ? '✅ Dobrze!' : '❌ Prawidłowa kolejność:'}</h3>
          <div class="mg-tl">${order.map((p) => `<span class="mg-chip">${esc(p[0])} <b>${p[1]}</b></span>`).join('')}</div>
          <div class="row"><button class="btn primary" id="mg-next">Dalej →</button></div></div>`;
        $('mg-next').onclick = () => { round++; show(); };
      };
    };
    draw();
  };
  $('mg-body').innerHTML = shell(game, '<div id="mg-qwrap"></div>', { time: false });
  show();
}

// ---------------------------------------------------------------- menu
const PLAY = { squares: playSquares, knight: playKnight, queens: playQueens, material: playMaterial, quiz: playQuiz, timeline: playTimeline };
function renderHome() {
  stopTimer();
  G.game = null;
  const b = best();
  $('mg-body').innerHTML = `<div class="eyebrow">Zabawa z szachami</div><div class="sec-title">Minigry <span>/ refleks, wyobraźnia, wiedza</span></div>
    <div class="mg-grid">${GAMES.map((g) => `<button class="mg-card" data-game="${g.id}"><span class="mg-emoji">${g.emoji}</span><b>${esc(g.name)}</b><small>${esc(g.desc)}</small>${g.id in b ? `<span class="mg-best">🏆 ${b[g.id]}</span>` : ''}</button>`).join('')}</div>`;
}
function start(id) { G.game = id; PLAY[id](); }

export function init(api) {
  A = api;
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = 'minigames/minigames.css';
  document.head.appendChild(link);
  const nav = document.querySelector('.sidebar .tabs');
  const btn = document.createElement('button');
  btn.dataset.tab = 'minigames';
  btn.innerHTML = `<span class="ni" style="--c:#ffb454">${A.icon ? A.icon('puzzle', 20) : '🎲'}</span><em>Minigry</em>`;
  btn.title = 'Minigry szachowe';
  nav.insertBefore(btn, nav.querySelector('[data-tab="train"]'));
  const tab = document.createElement('div');
  tab.className = 'tab'; tab.id = 'tab-minigames'; tab.hidden = true;
  tab.innerHTML = '<div id="mg-body" class="mg"></div>';
  document.querySelector('.tab-body').appendChild(tab);
  tab.addEventListener('click', (e) => {
    const card = e.target.closest('[data-game]');
    if (card) return start(card.dataset.game);
    const a = e.target.closest('[data-mg]')?.dataset.mg;
    if (a === 'back') renderHome();
    if (a === 'again' && G.game) start(G.game);
  });
  window.addEventListener('tabshown', (e) => {
    if (e.detail !== 'minigames') { stopTimer(); return; }
    $('page-title').textContent = 'Minigry';
    renderHome();
  });
}
