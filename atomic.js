// Atomic chess (szachy atomowe): zasady, klasa zgodna z używaną częścią API chess.js oraz silnik dla botów.
// Stockfish nie zna tego wariantu, dlatego wszystko liczymy tutaj. Zasady jak na lichess:
// bicie wysadza bijącego, zbitą bierkę i wszystkie sąsiednie figury oprócz pionków; król nie może bić;
// wysadzenie króla kończy partię (nawet będąc pod szachem); stykające się króle nie są szachowane.

export const ATOMIC_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const T = ' pnbrqk';                       // kod bierki: 1..6, białe dodatnie, czarne ujemne
const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
const N_D = [31, 33, 14, 18, -31, -33, -14, -18], K_D = [1, -1, 16, -16, 15, 17, -15, -17];
const B_D = [15, 17, -15, -17], R_D = [1, -1, 16, -16];
const name = (s) => 'abcdefgh'[s & 7] + ((s >> 4) + 1);
const index = (n) => 'abcdefgh'.indexOf(n[0]) + (+n[1] - 1) * 16;
const near = (a, b) => a >= 0 && b >= 0 && a !== b && Math.abs((a & 7) - (b & 7)) <= 1 && Math.abs((a >> 4) - (b >> 4)) <= 1;
// prawa do roszady: 1 = K, 2 = Q, 4 = k, 8 = q
const CASTLE_SQ = { 0: 2, 4: 3, 7: 1, 112: 8, 116: 12, 119: 4 };

// ---------------------------------------------------------------- pozycja
// {b: plansza 0x88, t: 1|-1, c: roszady, e: pole bicia w przelocie, h: półruchy, n: nr ruchu, wk, bk: pola królów (-1 = wysadzony)}
export function parseFen(fen) {
  const [board, turn = 'w', castle = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);
  const p = { b: new Int8Array(128), t: turn === 'w' ? 1 : -1, c: 0, e: ep === '-' ? -1 : index(ep), h: +half || 0, n: +full || 1, wk: -1, bk: -1 };
  board.split('/').forEach((row, i) => {
    let s = (7 - i) * 16;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') { s += +ch; continue; }
      const type = T.indexOf(ch.toLowerCase()), white = ch !== ch.toLowerCase();
      p.b[s] = white ? type : -type;
      if (type === K) { if (white) p.wk = s; else p.bk = s; }
      s++;
    }
  });
  [...'KQkq'].forEach((ch, i) => { if (castle.includes(ch)) p.c |= 1 << i; });
  return p;
}
export function toFen(p) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '', gap = 0;
    for (let f = 0; f < 8; f++) {
      const v = p.b[r * 16 + f];
      if (!v) { gap++; continue; }
      if (gap) { row += gap; gap = 0; }
      row += v > 0 ? T[v].toUpperCase() : T[-v];
    }
    rows.push(row + (gap || ''));
  }
  const c = [...'KQkq'].filter((_, i) => p.c & (1 << i)).join('') || '-';
  // pole bicia w przelocie tylko wtedy, gdy ktoś naprawdę może tak bić (ważne dla powtórzeń pozycji)
  const ep = p.e >= 0 && legalMoves(p).some((m) => m.ep) ? name(p.e) : '-';
  return `${rows.join('/')} ${p.t > 0 ? 'w' : 'b'} ${c} ${ep} ${p.h} ${p.n}`;
}

/** Czy strona `by` atakuje pole? Króla nie liczymy – w atomic nie może bić. */
function attacked(b, sq, by, skip = -1) {
  for (const d of [15, 17]) { const s = sq - by * d; if (!(s & 0x88) && b[s] === by * P) return true; }
  for (const d of N_D) { const s = sq + d; if (!(s & 0x88) && b[s] === by * N) return true; }
  for (let i = 0; i < 8; i++) {
    const d = K_D[i], line = i < 4 ? R : B;
    for (let s = sq + d; !(s & 0x88); s += d) {
      const v = b[s];
      if (!v || s === skip) continue;
      if (v === by * line || v === by * Q) return true;
      break;
    }
  }
  return false;
}
const kingOf = (p, side) => (side > 0 ? p.wk : p.bk);
export function inCheck(p, side = p.t) {
  const k = kingOf(p, side);
  return k >= 0 && !near(k, kingOf(p, -side)) && attacked(p.b, k, -side);
}

function pseudoMoves(p, capsOnly) {
  const { b, t } = p, out = [];
  const pawn = (f, to, x, extra) => {
    if (to >> 4 === (t > 0 ? 7 : 0)) for (const pr of [Q, N, R, B]) out.push({ f, t: to, x, p: pr });
    else out.push({ f, t: to, x, p: 0, ...extra });
  };
  for (let s = 0; s < 120; s++) {
    if (s & 0x88) { s += 7; continue; }
    const v = b[s] * t;
    if (v <= 0) continue;
    if (v === P) {
      const up = s + 16 * t;
      if (!(up & 0x88) && !b[up] && (!capsOnly || up >> 4 === (t > 0 ? 7 : 0))) {
        pawn(s, up, 0);
        const up2 = up + 16 * t;
        if (!capsOnly && s >> 4 === (t > 0 ? 1 : 6) && !b[up2]) out.push({ f: s, t: up2, x: 0, p: 0, dbl: true });
      }
      for (const d of [15, 17]) {
        const to = s + d * t;
        if (to & 0x88) continue;
        if (b[to] * t < 0) pawn(s, to, -b[to] * t);
        else if (to === p.e && !b[to]) pawn(s, to, P, { ep: true });
      }
    } else if (v === N || v === K) {
      if (v === K && capsOnly) continue;
      for (const d of v === N ? N_D : K_D) {
        const to = s + d;
        if (to & 0x88) continue;
        if (!b[to]) { if (!capsOnly) out.push({ f: s, t: to, x: 0, p: 0 }); }
        else if (v === N && b[to] * t < 0) out.push({ f: s, t: to, x: -b[to] * t, p: 0 });
      }
    } else {
      for (const d of v === B ? B_D : v === R ? R_D : K_D) for (let to = s + d; !(to & 0x88); to += d) {
        if (!b[to]) { if (!capsOnly) out.push({ f: s, t: to, x: 0, p: 0 }); continue; }
        if (b[to] * t < 0) out.push({ f: s, t: to, x: -b[to] * t, p: 0 });
        break;
      }
    }
  }
  if (!capsOnly) castles(p, out);
  return out;
}
function castles(p, out) {
  const { b, t } = p, k = t > 0 ? 4 : 116, rights = t > 0 ? p.c : p.c >> 2;
  if (!(rights & 3) || b[k] !== t * K) return;
  const ok = (s) => near(s, kingOf(p, -t)) || !attacked(b, s, -t, k);
  if (!ok(k)) return;
  if (rights & 1 && b[k + 3] === t * R && !b[k + 1] && !b[k + 2] && ok(k + 1) && ok(k + 2)) out.push({ f: k, t: k + 2, x: 0, p: 0, castle: 1 });
  if (rights & 2 && b[k - 4] === t * R && !b[k - 1] && !b[k - 2] && !b[k - 3] && ok(k - 1) && ok(k - 2)) out.push({ f: k, t: k - 2, x: 0, p: 0, castle: -1 });
}

/** Pozycja po ruchu (bez sprawdzania legalności). `boom` – tablica, do której trafią pola wysadzonych bierek. */
export function apply(p, m, boom) {
  const b = p.b.slice(), t = p.t, v = b[m.f];
  const q = { b, t: -t, c: p.c & ~(CASTLE_SQ[m.f] | 0), e: -1, h: p.h + 1, n: p.n + (t < 0 ? 1 : 0), wk: p.wk, bk: p.bk };
  b[m.f] = 0;
  if (m.x || v === t * P) q.h = 0;
  if (!m.x) {
    b[m.t] = m.p ? t * m.p : v;
    if (v === t * K) { if (t > 0) q.wk = m.t; else q.bk = m.t; }
    if (m.dbl) q.e = m.f + 16 * t;
    if (m.castle) { const r = m.castle > 0 ? m.f + 3 : m.f - 4; b[m.f + m.castle] = b[r]; b[r] = 0; }
    return q;
  }
  if (m.ep) { b[m.t - 16 * t] = 0; boom?.push(m.t - 16 * t); }
  b[m.t] = 0;
  boom?.push(m.t);
  q.c &= ~(CASTLE_SQ[m.t] | 0);
  for (const d of K_D) {
    const s = m.t + d;
    if (s & 0x88 || !b[s] || b[s] === P || b[s] === -P) continue;
    if (s === q.wk) q.wk = -1; else if (s === q.bk) q.bk = -1;
    b[s] = 0;
    q.c &= ~(CASTLE_SQ[s] | 0);
    boom?.push(s);
  }
  return q;
}
/** Po ruchu strony `side`: własny król musi przetrwać i nie stać pod biciem, chyba że wysadziliśmy króla rywala. */
function okAfter(q, side) {
  if (kingOf(q, side) < 0) return false;
  return kingOf(q, -side) < 0 || !inCheck(q, side);
}
export function legalMoves(p) {
  if (p.wk < 0 || p.bk < 0) return [];
  return pseudoMoves(p, false).filter((m) => okAfter(apply(p, m), p.t));
}
export function perft(p, depth) {
  const ms = legalMoves(p);
  if (depth <= 1) return depth ? ms.length : 1;
  return ms.reduce((s, m) => s + perft(apply(p, m), depth - 1), 0);
}
/** Czy żadna strona nie ma już czym wygrać (jak na lichess). */
function deadPosition(p) {
  const cnt = { 1: [0, 0, 0, 0, 0, 0, 0], '-1': [0, 0, 0, 0, 0, 0, 0] };
  for (let s = 0; s < 120; s++) if (!(s & 0x88) && p.b[s]) cnt[p.b[s] > 0 ? 1 : -1][Math.abs(p.b[s])]++;
  const total = (c) => c[P] + c[N] + c[B] + c[R] + c[Q];
  const cannotWin = (side) => {
    const me = cnt[side], opp = cnt[-side], n = total(me);
    if (!n) return true;
    if (total(opp) || me[Q] || me[P]) return false;
    return n === 1 || (n === 2 && me[N] === 2);
  };
  return cannotWin(1) && cannotWin(-1);
}
const uciOf = (m) => name(m.f) + name(m.t) + (m.p ? T[m.p] : '');

// ---------------------------------------------------------------- API jak w chess.js (tyle, ile potrzebuje zakładka „Graj”)
export class AtomicChess {
  constructor(fen = ATOMIC_START) {
    this.pos = parseFen(fen);
    this.start = toFen(this.pos);
    this.cur = this.start;
    this.log = [];                         // {pos, mv} – pozycja przed ruchem i opis ruchu
    this.legal = null;
  }
  _legal() { return (this.legal ||= legalMoves(this.pos)); }
  fen() { return this.cur; }
  turn() { return this.pos.t > 0 ? 'w' : 'b'; }
  moveNumber() { return this.pos.n; }
  get(sq) { const v = this.pos.b[index(sq)]; return v ? { type: T[Math.abs(v)], color: v > 0 ? 'w' : 'b' } : undefined; }
  _describe(m) {
    const p = this.pos, type = Math.abs(p.b[m.f]), boom = [];
    const q = apply(p, m, boom);
    let san;
    if (m.castle) san = m.castle > 0 ? 'O-O' : 'O-O-O';
    else if (type === P) san = (m.x ? name(m.f)[0] + 'x' : '') + name(m.t) + (m.p ? '=' + T[m.p].toUpperCase() : '');
    else {
      const same = this._legal().filter((o) => o.t === m.t && o.f !== m.f && Math.abs(p.b[o.f]) === type);
      let dis = '';
      if (same.length) {
        const from = name(m.f);
        dis = !same.some((o) => (o.f & 7) === (m.f & 7)) ? from[0] : !same.some((o) => o.f >> 4 === m.f >> 4) ? from[1] : from;
      }
      san = T[type].toUpperCase() + dis + (m.x ? 'x' : '') + name(m.t);
    }
    if (kingOf(q, q.t) < 0) san += '#';
    else if (inCheck(q)) san += legalMoves(q).length ? '+' : '#';
    const mv = {
      color: p.t > 0 ? 'w' : 'b', from: name(m.f), to: name(m.t), piece: T[type], san, before: this.cur, after: toFen(q),
      flags: m.castle ? (m.castle > 0 ? 'k' : 'q') : m.ep ? 'e' : m.x ? 'c' : m.dbl ? 'b' : 'n', exploded: boom.map(name),
    };
    if (m.x) mv.captured = T[m.x];
    if (m.p) mv.promotion = T[m.p];
    return { mv, q };
  }
  moves({ verbose = false, square } = {}) {
    const ms = this._legal().filter((m) => !square || name(m.f) === square);
    return ms.map((m) => { const { mv } = this._describe(m); return verbose ? mv : mv.san; });
  }
  move(input) {
    const m = this._legal().find((x) => (typeof input === 'string'
      ? this._describe(x).mv.san === input
      : name(x.f) === input.from && name(x.t) === input.to && (!x.p || T[x.p] === (input.promotion || 'q'))));
    if (!m) throw new Error('Invalid move: ' + JSON.stringify(input));
    const { mv, q } = this._describe(m);
    this.log.push({ pos: this.pos, mv });
    this.pos = q; this.cur = mv.after; this.legal = null;
    return mv;
  }
  undo() {
    const l = this.log.pop();
    if (!l) return null;
    this.pos = l.pos; this.cur = l.mv.before; this.legal = null;
    return l.mv;
  }
  history({ verbose = false } = {}) { return this.log.map((l) => (verbose ? { ...l.mv } : l.mv.san)); }
  kingExploded() { return this.pos.wk < 0 || this.pos.bk < 0; }
  inCheck() { return inCheck(this.pos); }
  isCheckmate() { return this.kingExploded() || (this.inCheck() && !this._legal().length); }
  isStalemate() { return !this.kingExploded() && !this.inCheck() && !this._legal().length; }
  isInsufficientMaterial() { return !this.kingExploded() && deadPosition(this.pos); }
  isThreefoldRepetition() {
    const key = (f) => f.split(' ').slice(0, 4).join(' '), k = key(this.cur);
    return [this.start, ...this.log.map((l) => l.mv.after)].filter((f) => key(f) === k).length >= 3;
  }
  isDraw() { return this.pos.h >= 100 || this.isStalemate() || this.isInsufficientMaterial() || this.isThreefoldRepetition(); }
  isGameOver() { return this.isCheckmate() || this.isDraw(); }
}

// ---------------------------------------------------------------- silnik
const VAL = [0, 100, 250, 260, 420, 850, 0];
const MATE = 100000;
const INF = 1e9;
function evaluate(p) {
  const { b, wk, bk } = p;
  let s = 0;
  for (let q = 0; q < 120; q++) {
    if (q & 0x88) { q += 7; continue; }
    const v = b[q];
    if (!v) continue;
    const side = v > 0 ? 1 : -1, type = v * side, f = q & 7, r = side > 0 ? q >> 4 : 7 - (q >> 4);
    let x = VAL[type];
    if (type === P) x += r * r * 2;
    else if (type !== K) {
      x += 8 - Math.abs(f - 3.5) * 2 - Math.abs(r - 4) + (type < R && r === 0 ? -12 : 0);
      // własne figury przy królu to ładunki wybuchowe dla rywala
      if (near(q, side > 0 ? wk : bk)) x -= 10;
    }
    s += side * x;
  }
  return s * p.t + 8;
}
/** Wartość bicia: co wylatuje rywalowi minus to, co tracimy sami (wysadzenie króla = najwięcej). */
function blastGain(p, m) {
  const { b, t } = p;
  let g = VAL[m.x] - VAL[b[m.f] * t];
  for (const d of K_D) {
    const s = m.t + d;
    if (s & 0x88 || s === m.f || !b[s] || b[s] === P || b[s] === -P) continue;
    const v = b[s] * t;
    g += v < 0 ? (v === -K ? MATE : VAL[-v]) : (v === K ? -MATE : -VAL[v]);
  }
  return g;
}
const STOP = Symbol('stop');
const sameMove = (a, b) => !!a && !!b && a.f === b.f && a.t === b.t && a.p === b.p;

/**
 * Najlepszy ruch: {uci, score, depth} albo null. opts: depth, ms (limit czasu), noise (losowość oceny w setnych pionka),
 * blunder (szansa na przypadkowy ruch), history (klucze poprzednich pozycji – żeby nie powtarzać wygranej partii).
 */
export function search(fen, { depth = 4, ms = 1000, noise = 0, blunder = 0, history = [] } = {}, random = Math.random) {
  const root = parseFen(fen);
  let moves = legalMoves(root);
  if (!moves.length) return null;
  if (blunder && random() < blunder) return { uci: uciOf(moves[Math.floor(random() * moves.length)]), score: 0, depth: 0 };
  const end = Date.now() + ms;
  const killers = [], hist = new Int32Array(128 * 128);
  let nodes = 0;
  const tick = () => { if (!(++nodes & 1023) && Date.now() > end) throw STOP; };
  const rank = (p, m, ply) => (m.x ? 1e6 + blastGain(p, m) * 10 : m.p ? 9e5 + m.p : sameMove(killers[ply], m) ? 8e5 : hist[m.f * 128 + m.t]);
  const order = (p, ms2, ply) => { for (const m of ms2) m.o = rank(p, m, ply); return ms2.sort((a, b) => b.o - a.o); };

  function quiesce(p, alpha, beta, ply) {
    tick();
    if (kingOf(p, p.t) < 0) return -MATE + ply;
    const stand = evaluate(p);
    if (stand >= beta) return stand;
    let best = stand;
    if (stand > alpha) alpha = stand;
    for (const m of order(p, pseudoMoves(p, true), ply)) {
      if (m.x && blastGain(p, m) <= 0) continue;
      const q = apply(p, m);
      if (!okAfter(q, p.t)) continue;
      const s = -quiesce(q, -beta, -alpha, ply + 1);
      if (s > best) { best = s; if (s > alpha) alpha = s; if (s >= beta) break; }
    }
    return best;
  }
  function negamax(p, d, alpha, beta, ply) {
    tick();
    if (kingOf(p, p.t) < 0) return -MATE + ply;
    if (p.h >= 100) return 0;
    const check = inCheck(p);
    if (check && ply < 24) d++;
    if (d <= 0) return quiesce(p, alpha, beta, ply);
    let best = -INF;
    for (const m of order(p, pseudoMoves(p, false), ply)) {
      const q = apply(p, m);
      if (!okAfter(q, p.t)) continue;
      const s = -negamax(q, d - 1, -beta, -alpha, ply + 1);
      if (s > best) best = s;
      if (s > alpha) alpha = s;
      if (alpha >= beta) { if (!m.x) { killers[ply] = m; hist[m.f * 128 + m.t] = Math.min(7e5, hist[m.f * 128 + m.t] + d * d); } break; }
    }
    return best > -INF ? best : check ? -MATE + ply : 0;
  }

  const seen = new Set(history);
  const extra = new Map(moves.map((m) => [m, noise ? (random() - 0.5) * 2 * noise : random() * 4]));
  const repeats = new Set(seen.size ? moves.filter((m) => seen.has(toFen(apply(root, m)).split(' ').slice(0, 4).join(' '))) : []);
  order(root, moves, 0);
  let best = moves[0], score = 0, reached = 0;
  try {
    for (let d = 1; d <= depth; d++) {
      let alpha = -INF, top = null;
      for (const m of moves) {
        const bonus = extra.get(m);
        // okno przesunięte o losowy dodatek, żeby porównywać już „zaszumione” oceny
        let s = repeats.has(m) ? 0 : -negamax(apply(root, m), d - 1, -INF, -(alpha - bonus), 1);
        if (Math.abs(s) < MATE - 200) s += bonus;
        if (s > alpha) { alpha = s; top = m; }
      }
      best = top; score = alpha; reached = d;
      moves = [top, ...moves.filter((m) => m !== top)];
      if (Math.abs(alpha) > MATE - 200) break;
    }
  } catch (e) { if (e !== STOP) throw e; }
  return { uci: uciOf(best), score, depth: reached, nodes };
}
