// Debiutusti – nauka debiutów przez drille (kursy → rozdziały → warianty), tylko lokalnie.
// Dane: IndexedDB (klucze „deb:<id>”), wyłącznie na tym urządzeniu.
import { Chess } from '../vendor/chess.js';
import { idb } from '../store.js';
import * as fx from '../fx.js';

let A;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const START = new Chess().fen();
const DAY = 86400e3;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INTERVALS = [1, 3, 7, 14, 30, 60, 120];

// ------------------------------------------------------------------ dane
async function courses() {
  const keys = await idb.keys('deb:');
  return (await Promise.all(keys.map((k) => idb.get(k)))).filter(Boolean).sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
}
const saveCourse = (c) => idb.set('deb:' + c.id, c);
const allLines = (c) => c.chapters.flatMap((ch) => ch.lines.map((l) => ({ ...l, chapter: ch })));
const isSkipped = (c, ch) => !!c.skip?.[ch.id];
/** Warianty z rozdziałów, których nie pominięto (do postępu, powtórek i drill shuffle). */
const activeLines = (c) => allLines(c).filter((l) => !isSkipped(c, l.chapter));
function lineState(c, l) {
  const p = c.prog[l.id];
  if (!p || !p.seen) return 'new';
  if (p.due && p.due <= Date.now() && (p.streak || p.bad)) return 'due';
  if (!p.streak) return 'learning';
  return p.streak >= 3 ? 'mastered' : 'learned';
}
const STATE_PL = { new: 'nowa', learning: 'w nauce', due: 'do powtórki', learned: 'nauczona', mastered: 'opanowana' };
function courseStats(c) {
  const s = { total: 0, new: 0, learning: 0, due: 0, learned: 0, mastered: 0 };
  for (const l of activeLines(c)) { s.total++; s[lineState(c, l)]++; }
  s.known = s.learned + s.mastered + s.due;
  return s;
}

// ------------------------------------------------------------------ PGN → warianty
/** Parsuje tekst ruchów z wariantami ( … ) i komentarzami { … } do drzewa {san, c, kids}. */
function parseMovetext(text) {
  const toks = text.replace(/\[[^\]]*\]/g, ' ').match(/\{[^}]*\}|\(|\)|\$\d+|[^\s(){}]+/g) || [];
  const root = { kids: [] };
  let i = 0;
  function seq(parent) {
    let cur = parent, prev = null, last = null;
    while (i < toks.length) {
      const t = toks[i++];
      if (t === ')') return;
      if (t === '(') { seq(prev || parent); continue; }
      if (t[0] === '{') { const c = t.slice(1, -1).trim(); if (last) last.c = (last.c ? last.c + ' ' : '') + c; continue; }
      if (t[0] === '$' || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) continue;
      const san = t.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
      if (!san || /^\d+\.*$/.test(san)) continue;
      const node = { san, c: '', kids: [] };
      cur.kids.push(node);
      prev = cur; cur = node; last = node;
    }
  }
  seq(root);
  return root;
}
/** Zamienia drzewo na listę linii (od korzenia do liścia), sprawdzając legalność ruchów. */
function linesFromTree(root, startFen = START) {
  const out = [];
  (function walk(node, fen, acc) {
    const kids = node.kids || [];
    if (!kids.length) { if (acc.length) out.push(acc); return; }
    for (const k of kids) {
      const ch = new Chess(fen);
      let m;
      try { m = ch.move(k.san); } catch { m = null; }
      if (!m) { if (acc.length) out.push(acc); continue; }
      walk(k, ch.fen(), [...acc, { san: m.san, c: k.c || '' }]);
    }
  })(root, startFen, []);
  return out;
}
function headersOf(pgn) {
  const h = {};
  for (const m of pgn.matchAll(/\[(\w+)\s+"([^"]*)"\]/g)) h[m[1]] = m[2];
  return h;
}
function splitPgn(text) {
  const games = []; let cur = '';
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (/^\s*\[Event\s/.test(line) && cur.replace(/\[[^\]]*\]/g, '').trim()) { games.push(cur); cur = ''; }
    cur += line + '\n';
  }
  if (cur.trim()) games.push(cur);
  return games;
}
function moveLabel(moves, from = 0, startFen = START) {
  const fullStart = +startFen.split(' ')[5] || 1, blackFirst = startFen.split(' ')[1] === 'b';
  return moves.slice(from).map((m, j) => {
    const i = from + j, ply = i + (blackFirst ? 1 : 0), no = fullStart + Math.floor(ply / 2);
    return ply % 2 === 0 ? `${no}.${m.san}` : (j === 0 ? `${no}...${m.san}` : m.san);
  }).join(' ');
}
/** Nazwa linii: ruchy od miejsca, w którym odbija od pierwszej linii rozdziału. */
function nameLines(lines) {
  const first = lines[0]?.moves || [];
  return lines.map((l, idx) => {
    if (l.name) return l;
    let d = 0; while (d < l.moves.length && d < first.length && l.moves[d].san === first[d].san) d++;
    const from = idx === 0 ? Math.max(0, l.moves.length - 4) : Math.max(0, d);
    return { ...l, name: (idx === 0 ? 'Główna: ' : '') + moveLabel(l.moves, from, l.start || START).split(' ').slice(0, 6).join(' ') };
  });
}
/** PGN (wiele partii/rozdziałów, warianty) → rozdziały z liniami. */
function chaptersFromPgn(text, fallback = 'Rozdział') {
  const map = new Map();
  for (const g of splitPgn(text)) {
    const h = headersOf(g);
    const start = h.FEN || START;
    const body = g.replace(/\[[^\]]*\]/g, ' ');
    if (h.Variant && !/standard|from position/i.test(h.Variant)) continue;   // tylko zwykłe szachy
    let lines;
    try { lines = linesFromTree(parseMovetext(body), start).filter((m) => m.length); } catch { continue; }
    if (!lines.length) continue;
    let chName = h.Chapter || h.ChapterName || (h.Event && h.Event.includes(':') ? h.Event.split(':').slice(1).join(':').trim() : h.Event) || fallback;
    if (!chName || chName === '?') chName = fallback;
    if (!map.has(chName)) map.set(chName, []);
    const single = lines.length === 1 && h.Line;
    map.get(chName).push(...lines.map((moves) => ({ id: uid(), name: single ? h.Line : '', start: start === START ? null : start, moves })));
  }
  return [...map].map(([name, lines]) => ({ id: uid(), name, lines: nameLines(lines) }));
}
function coursePgn(c) {
  const out = [];
  for (const ch of c.chapters) for (const l of ch.lines) {
    const start = l.start || START;
    const fullStart = +start.split(' ')[5] || 1, blackFirst = start.split(' ')[1] === 'b';
    const mv = l.moves.map((m, i) => {
      const ply = i + (blackFirst ? 1 : 0), no = fullStart + Math.floor(ply / 2);
      const num = ply % 2 === 0 ? `${no}. ` : i === 0 ? `${no}... ` : '';
      return num + m.san + (m.c ? ` {${m.c.replace(/[{}]/g, '')}}` : '');
    }).join(' ');
    const hd = [`[Event "${c.name}"]`, `[Chapter "${ch.name}"]`, `[Line "${l.name}"]`, `[Orientation "${c.color === 'w' ? 'white' : 'black'}"]`];
    if (l.start) hd.push('[SetUp "1"]', `[FEN "${l.start}"]`);
    out.push(hd.join('\n') + '\n\n' + mv + ' *');
  }
  return out.join('\n\n') + '\n';
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/x-chess-pgn' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function fenAfter(start, moves, n = moves.length) {
  const ch = new Chess(start || START);
  for (const m of moves.slice(0, n)) ch.move(m.san);
  return ch;
}
/** Zdjęcie → kwadratowa okładka (przycięta do środka, 256 px, JPEG) jako data URL. */
function imageToCover(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const n = 256, cv = document.createElement('canvas'); cv.width = cv.height = n;
      const side = Math.min(img.width, img.height);
      cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, n, n);
      URL.revokeObjectURL(img.src); res(cv.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => rej(new Error('To nie jest obrazek.'));
    img.src = URL.createObjectURL(file);
  });
}
/** Opracowanie lichess (link do całości albo rozdziału) → nowy kurs. */
async function courseFromStudy(url) {
  const m = url.match(/study\/([a-zA-Z0-9]{8})(?:\/([a-zA-Z0-9]{8}))?/);
  if (!m) throw new Error('wklej link w postaci https://lichess.org/study/…');
  const path = m[2] ? `api/study/${m[1]}/${m[2]}.pgn` : `api/study/${m[1]}.pgn`;
  const r = await A.apiFetch('lichess', `${path}?comments=true&variations=true&clocks=false&orientation=true`, 'application/x-chess-pgn');
  if (!r.ok) throw new Error(r.status === 404 || r.status === 403 ? 'opracowanie jest prywatne albo nie istnieje' : 'HTTP ' + r.status);
  const text = await r.text();
  const h = headersOf(text);
  const chapters = chaptersFromPgn(text, 'Rozdział 1');
  if (!chapters.length) throw new Error('w opracowaniu nie ma ruchów');
  for (const ch of chapters) for (const l of ch.lines) if (!l.name) l.name = moveLabel(l.moves, Math.max(0, l.moves.length - 6));
  const name = h.StudyName || (h.Event || '').split(':')[0].trim() || 'Opracowanie lichess';
  const c = { id: uid(), name, color: /black/i.test(h.Orientation || '') ? 'b' : 'w', desc: `Zaimportowane z opracowania lichess.`, chapters, prog: {}, done: {}, created: Date.now() };
  await saveCourse(c);
  return c;
}
function cover(c) {
  if (c.cover) return `<img class="deb-cover-img" src="${c.cover}" alt="">`;
  const l = allLines(c)[0];
  const fen = l ? fenAfter(l.start, l.moves, Math.min(l.moves.length, 10)).fen() : START;
  return A.miniBoard(fen, { flip: c.color === 'b' });
}

// ------------------------------------------------------------------ widoki panelu
const V = { view: 'list', course: null };
function setView(view) { V.view = view; render(); }
function render() {
  if (V.view !== 'session' && V.view !== 'record') { A.S.train = null; A.render(); }
  ({ list: renderList, course: renderCourse, session: renderSession, record: renderRecord, add: renderAdd, newcourse: renderNew })[V.view]?.();
}
async function renderList() {
  const all = await courses();
  const box = $('deb-body');
  const f = V.filter || 'all', q = (V.q || '').toLowerCase();
  const list = all.filter((c) => (f === 'all' || c.color === f) && (!q || (c.name + ' ' + (c.desc || '')).toLowerCase().includes(q)));
  const totalDue = all.reduce((a, c) => a + courseStats(c).due, 0);
  const card = (c) => {
    const s = courseStats(c), pct = coursePct(c);
    const status = pct >= 100 ? '<span class="deb-tag done">Ukończony</span>' : pct > 0 ? '<span class="deb-tag">W trakcie</span>' : '';
    const desc = c.desc || `${c.color === 'w' ? 'Repertuar białymi' : 'Repertuar czarnymi'}: ${c.chapters.length} rozdz., ${s.total} wariantów.`;
    return `<div class="deb-card" data-id="${c.id}">
      ${status}
      <div class="deb-cover">${cover(c)}</div>
      <div class="deb-card-title">${esc(c.name)}</div>
      <div class="deb-card-desc">${esc(desc)}${s.due ? ` <b class="deb-due-txt">${s.due} do powtórki.</b>` : ''}</div>
      <div class="deb-card-foot">
        ${pct ? `<span class="deb-card-pct">${pct}%</span><div class="deb-bar"><div style="width:${pct}%"></div></div>` : '<span></span><span></span>'}
        <button class="deb-card-go" data-a="open">${pct >= 100 ? 'Powtórz kurs' : pct ? 'Kontynuuj kurs' : 'Zacznij kurs'}</button>
      </div>
    </div>`;
  };
  const progress = list.filter((c) => { const p = coursePct(c); return p > 0 && p < 100; });
  box.innerHTML = `
    <div class="deb-shelf">
      <div class="deb-top">
        <label class="deb-search"><input id="deb-q" placeholder="Szukaj kursów" value="${esc(V.q || '')}"><span>↵</span></label>
        <button class="deb-imp" data-a="li">⤓ Z opracowania lichess</button>
        <button class="deb-new" data-a="new">＋ Nowy kurs</button>
      </div>
      <div class="deb-li-row" ${V.showLi ? '' : 'hidden'}><input id="deb-li-url" placeholder="https://lichess.org/study/… (całe opracowanie albo jeden rozdział)"><button class="deb-new" data-a="li-go">Importuj kurs</button></div>
      <div class="deb-chips">${[['all', 'Wszystkie'], ['w', 'Białe debiuty'], ['b', 'Czarne debiuty']].map(([k, n]) => `<button class="${f === k ? 'on' : ''}" data-f="${k}">${n}</button>`).join('')}</div>
      ${totalDue ? `<div class="deb-due-banner">⏰ ${totalDue} wariantów czeka na powtórkę – wejdź w kurs i kliknij „Powtórka”.</div>` : ''}
      ${all.length ? `
        ${progress.length ? `<h3 class="deb-shelf-h">Kontynuuj tam, gdzie skończyłeś</h3><div class="deb-row">${progress.map(card).join('')}</div>` : ''}
        <h3 class="deb-shelf-h">${f === 'w' ? 'Białe debiuty' : f === 'b' ? 'Czarne debiuty' : 'Wszystkie kursy'}</h3>
        ${list.length ? `<div class="deb-row wrap">${list.map(card).join('')}</div>` : '<p class="muted">Brak kursów pasujących do filtra.</p>'}`
      : `<div class="deb-empty">${A.catSays('Nie masz jeszcze kursów. Kliknij <b>„Nowy kurs”</b>, a potem dodaj warianty: <b>nagraj</b> je na planszy, wklej <b>PGN</b>, wczytaj <b>opracowanie lichess</b> albo zbuduj z <b>bazy lichess</b>.')}</div>`}
      <div class="deb-foot muted">Import kursu z pliku: <label class="btn small">Wczytaj PGN kursu<input type="file" accept=".pgn,.txt" hidden id="deb-import-file"></label></div>
    </div>`;
  $('deb-q').oninput = () => { V.q = $('deb-q').value; const pos = $('deb-q').selectionStart; renderList().then(() => { $('deb-q').focus(); $('deb-q').setSelectionRange(pos, pos); }); };
  box.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    const card = e.target.closest('[data-id]');
    if (a === 'new') return setView('newcourse');
    if (a === 'li') { V.showLi = !V.showLi; await renderList(); return $('deb-li-url')?.focus(); }
    if (a === 'li-go') {
      const btn = e.target.closest('button'); btn.disabled = true; btn.textContent = 'Wczytuję…';
      try { const c = await courseFromStudy($('deb-li-url').value.trim()); V.showLi = false; A.toast(`Zaimportowano kurs „${c.name}” (${allLines(c).length} wariantów).`); A.sound.play('Confirmation'); V.course = c; V.openCh = null; return setView('course'); }
      catch (err) { A.toast('Import z lichess: ' + err.message, 5000); btn.disabled = false; btn.textContent = 'Importuj kurs'; }
      return;
    }
    const fb = e.target.closest('[data-f]');
    if (fb) { V.filter = fb.dataset.f; return renderList(); }
    if (card) { V.course = await idb.get('deb:' + card.dataset.id); setView('course'); }
  };
  $('deb-import-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const text = await f.text();
    const h = headersOf(text);
    const chapters = chaptersFromPgn(text, 'Rozdział 1');
    if (!chapters.length) return A.toast('Nie znalazłem ruchów w tym pliku.');
    const c = { done: {}, id: uid(), name: h.Event && h.Event !== '?' ? h.Event : f.name.replace(/\.\w+$/, ''), color: /black/i.test(h.Orientation || '') ? 'b' : 'w', desc: '', chapters, prog: {}, created: Date.now() };
    await saveCourse(c);
    A.toast(`Zaimportowano kurs „${c.name}”.`);
    renderList();
  };
  if (!V.q) fx.enter(box.querySelectorAll('.deb-card'), { step: 35 });
}
function renderNew() {
  $('deb-body').innerHTML = `
    <button class="btn small deb-back" data-a="back">← Kursy</button>
    <div class="deb-h1">Nowy kurs</div>
    <div class="deb-form">
      <label>Nazwa<input id="deb-n-name" placeholder="np. Partia wiedeńska"></label>
      <label>Grasz<select id="deb-n-color"><option value="w">Białymi</option><option value="b">Czarnymi</option></select></label>
      <label>Opis (opcjonalnie)<textarea id="deb-n-desc" rows="2"></textarea></label>
      <label>Okładka (opcjonalnie – zdjęcie)<input type="file" id="deb-n-cover" accept="image/*"></label>
      <button class="btn primary" data-a="create">Utwórz kurs</button>
    </div>`;
  $('deb-body').onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'back') return setView('list');
    if (a === 'create') {
      const name = $('deb-n-name').value.trim() || 'Mój kurs';
      const c = { id: uid(), name, color: $('deb-n-color').value, desc: $('deb-n-desc').value.trim(), chapters: [], prog: {}, done: {}, created: Date.now() };
      const f = $('deb-n-cover').files[0];
      if (f) { try { c.cover = await imageToCover(f); } catch (err) { A.toast(err.message); } }
      await saveCourse(c); V.course = c; setView('add');
    }
  };
  $('deb-n-name').focus();
}
// ---- ścieżka nauki: rozdział → lekcje (do 4 wariantów) → kafelki: nauka/drill po 2 warianty + drill całej lekcji
const LESSON = 4, PAIR = 2;
/** Lekcje rozdziału: warianty oznaczone tym samym „les” tworzą jedną lekcję (po przeniesieniu/przesunięciu),
 *  pozostałe są dzielone automatycznie po LESSON sztuk. */
function lessons(ch) {
  const out = []; let buf = [], cur = null;
  const flush = () => { for (let i = 0; i < buf.length; i += LESSON) out.push(buf.slice(i, i + LESSON)); buf = []; };
  for (const l of ch.lines) {
    if (l.les) { flush(); if (cur && cur[0].les === l.les) cur.push(l); else { cur = [l]; out.push(cur); } }
    else { cur = null; buf.push(l); }
  }
  flush();
  return out;
}
/** Utrwala bieżący podział na lekcje (każda lekcja dostaje własny znacznik), żeby przesuwanie go nie psuło. */
function pinLessons(ch) { for (const b of lessons(ch)) { const k = b[0].les || uid(); for (const l of b) l.les = k; } }
function lessonTiles(lines) {
  const t = [];
  for (let i = 0; i < lines.length; i += PAIR) {
    const ids = lines.slice(i, i + PAIR).map((l) => l.id);
    t.push({ kind: 'learn', ids, key: 'L:' + ids.join(',') });
    t.push({ kind: 'drill', ids, key: 'D:' + ids.join(',') });
  }
  if (lines.length > PAIR) { const ids = lines.map((l) => l.id); t.push({ kind: 'drill', ids, key: 'A:' + ids.join(','), all: true }); }
  return t;
}
function courseTiles(c) {
  const out = [];
  c.chapters.forEach((ch, ci) => lessons(ch).forEach((ls, li) => lessonTiles(ls).forEach((t, ti) => out.push({ ...t, ci, li, first: ti === 0, skipped: isSkipped(c, ch), idx: out.length }))));
  return out;
}
const tileDone = (c, t) => !!c.done?.[t.key];
const tileOpen = (c, tiles, t) => t.first || tileDone(c, t) || tileDone(c, tiles[t.idx - 1]);
const nextTile = (c, tiles = courseTiles(c)) => tiles.find((t) => !t.skipped && !tileDone(c, t));
function coursePct(c) { const t = courseTiles(c).filter((x) => !x.skipped); return t.length ? Math.round((t.filter((x) => tileDone(c, x)).length / t.length) * 100) : 0; }

const SVG = {
  learn: '<svg viewBox="0 0 24 24"><path d="M3 5.5C5.5 4 8.5 4 11 5.5V19c-2.5-1.5-5.5-1.5-8 0Z M13 5.5c2.5-1.5 5.5-1.5 8 0V19c-2.5-1.5-5.5-1.5-8 0Z" fill="currentColor"/></svg>',
  drill: '<svg viewBox="0 0 24 24"><path d="M2 10h2V8h2v8H4v-2H2Zm5-4h3v12H7Zm4 5h2v2h-2Zm3-5h3v12h-3Zm4 2h2v2h2v4h-2v2h-2Z" fill="currentColor"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><path d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm2 0h6V8a3 3 0 0 0-6 0Z" fill="currentColor"/></svg>',
};
const ZIG = [0, 1, 0, -1];

function lineRow(c, l) {
  const st = lineState(c, l);
  return `<div class="deb-line st-${st}" data-line="${l.id}">
    <span class="deb-dot" title="${STATE_PL[st]}"></span>
    <span class="deb-line-name">${esc(l.name)}</span>
    <span class="deb-line-btns"><button class="btn small" data-a="editmoves" title="Zmień ruchy i komentarze">✎ Ruchy</button><button class="btn small" data-a="branch" title="Nowy wariant zaczynający się od tej linii">⑂ Odgałęzienie</button><button class="icon-btn" data-a="ren" title="Zmień nazwę">Aa</button><button class="icon-btn" data-a="dell" title="Usuń wariant">✕</button></span></div>`;
}
function pathHtml(c, tiles, list) {
  const cur = nextTile(c, tiles);
  return `<div class="deb-path">${list.map((t, i) => {
    const done = tileDone(c, t), open = tileOpen(c, tiles, t), isCur = cur && cur.key === t.key;
    const cls = done ? 'done' : isCur ? 'cur' : open ? 'open' : 'locked';
    const label = t.kind === 'learn' ? 'Nauka' : t.all ? 'Drill całej lekcji' : 'Drill';
    return `<div class="deb-tile-wrap" style="--x:${ZIG[i % 4]}">
      ${isCur ? '<span class="deb-here">TU JESTEŚ</span>' : ''}
      <button class="deb-tile k-${t.kind} ${cls}" data-tile="${t.idx}" title="${label}${t.ids.length > 1 ? ` (${t.ids.length} warianty)` : ''}">
        <span class="deb-tile-top">${cls === 'locked' ? SVG.lock : SVG[t.kind]}</span></button></div>`;
  }).join('')}</div>`;
}
async function renderCourse() {
  const c = V.course = await idb.get('deb:' + V.course.id);
  if (!c) return setView('list');
  const tiles = courseTiles(c), pct = coursePct(c), s = courseStats(c), nt = nextTile(c, tiles);
  if (V.openCh == null) { V.openCh = nt ? c.chapters[nt.ci]?.id : c.chapters[0]?.id; V.openLesson = nt ? `${nt.ci}:${nt.li}` : '0:0'; }
  const box = $('deb-body');
  box.innerHTML = `
    <button class="btn small deb-back" data-a="back">← Kursy</button>
    <div class="deb-c-head">
      <div class="deb-c-cover">${cover(c)}</div>
      <div class="deb-c-info">
        <div class="deb-h1">${esc(c.name)}</div>
        ${c.desc ? `<div class="deb-desc">${esc(c.desc)}</div>` : `<div class="deb-desc">${c.color === 'w' ? 'Grasz białymi' : 'Grasz czarnymi'} · ${s.total} wariantów w ${c.chapters.length} rozdz.</div>`}
        <div class="deb-c-prog"><span>Postęp kursu</span><div class="deb-bar"><div style="width:${pct}%"></div></div><b>${pct}%</b></div>
      </div>
      <div class="deb-c-btns">
        <button class="btn primary" data-a="continue" ${nt ? '' : 'disabled'}>${pct ? 'Kontynuuj' : 'Zacznij'}</button>
        <button class="btn" data-a="shuffle" ${s.known ? '' : 'disabled'} title="Drill losowych, już poznanych wariantów">🔀 Drill shuffle</button>
        <button class="btn ${s.due ? 'deb-review' : ''}" data-a="review" ${s.due ? '' : 'disabled'}>Powtórka${s.due ? ` (${s.due})` : ''}</button>
        <div class="deb-more"><button class="btn" data-a="menu" title="Więcej">⋯</button>
          <div class="deb-menu" ${V.menu ? '' : 'hidden'}>
            <button data-a="add">＋ Dodaj warianty</button><button data-a="edit">${V.edit ? '✓ Koniec edycji' : '✎ Edytuj warianty'}</button>
            <label class="deb-menu-file">🖼 ${c.cover ? 'Zmień okładkę' : 'Ustaw okładkę ze zdjęcia'}<input type="file" id="deb-cover-file" accept="image/*" hidden></label>
            ${c.cover ? '<button data-a="uncover">Usuń okładkę</button>' : ''}
            <button data-a="rename">Aa Nazwa i opis</button>
            <button data-a="export">⤓ Eksport PGN</button><button data-a="reset">↺ Zeruj postęp</button><button data-a="delete" class="danger">Usuń kurs</button>
          </div></div>
      </div>
    </div>
    <div class="deb-chs">${c.chapters.map((ch, ci) => {
      const open = V.openCh === ch.id;
      const chTiles = tiles.filter((t) => t.ci === ci), chDone = chTiles.length && chTiles.every((t) => tileDone(c, t)), sk = isSkipped(c, ch);
      return `<div class="deb-chb ${open ? 'open' : ''} ${chDone ? 'done' : ''} ${sk ? 'skipped' : ''}" data-ch="${ch.id}">
        <div class="deb-ch-bar" data-a="toggle-ch"><small>ROZDZIAŁ ${ci + 1}${chDone ? ' ✓' : ''}${sk ? ' · POMINIĘTY' : ''}</small><b>${esc(ch.name)}</b>
          <span class="deb-ch-tools">
            ${ci > 0 ? '<button class="deb-skip sq" data-a="cup" title="Przesuń rozdział wyżej">↑</button>' : ''}${ci < c.chapters.length - 1 ? '<button class="deb-skip sq" data-a="cdown" title="Przesuń rozdział niżej">↓</button>' : ''}
            <button class="deb-skip sq" data-a="renc" title="Zmień nazwę rozdziału">✎</button>
            ${V.edit ? '<button class="deb-skip sq" data-a="addline" title="Nagraj nowy wariant w tym rozdziale">＋</button><button class="deb-skip sq" data-a="delc" title="Usuń rozdział">✕</button>' : ''}
            <button class="deb-skip" data-a="skipch" title="${sk ? 'Przywróć rozdział do nauki' : 'Pomiń rozdział – nie liczy się do postępu, powtórek ani „Kontynuuj”'}">${sk ? '↺ Przywróć' : 'Pomiń ⤼'}</button>
          </span></div>
        ${open ? `<div class="deb-studies">${lessons(ch).map((ls, li) => {
          const lt = chTiles.filter((t) => t.li === li), lDone = lt.every((t) => tileDone(c, t)), lOpen = V.openLesson === `${ci}:${li}`, nL = lessons(ch).length;
          const moving = V.moveLesson === `${ch.id}:${li}`;
          return `<div class="deb-study ${lDone ? 'done' : ''} ${lOpen ? 'open' : ''}" data-a="toggle-lesson" data-lesson="${ci}:${li}">
              <span class="deb-study-tag">${SVG.learn} LEKCJA ${li + 1}</span><span class="deb-study-name">${esc(ls[0].name.replace(/^Główna: /, ''))}${ls.length > 1 ? ` <i>+${ls.length - 1}</i>` : ''}</span>
              <span class="deb-study-btns">${li > 0 ? '<button data-a="lup" title="Przesuń lekcję wyżej">↑</button>' : ''}${li < nL - 1 ? '<button data-a="ldown" title="Przesuń lekcję niżej">↓</button>' : ''}<button data-a="lmove" title="Przenieś lekcję do innego rozdziału">⇄</button></span>
              <span class="deb-study-st">${lDone ? '✓' : '–'}</span></div>
            ${moving ? `<div class="deb-move-row" data-lesson="${ci}:${li}"><span>Przenieś lekcję ${li + 1} do:</span>
              <select id="deb-move-to">${c.chapters.filter((x) => x !== ch).map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}<option value="__new">＋ nowy rozdział…</option></select>
              <button class="btn small primary" data-a="lmove-go">Przenieś</button><button class="btn small" data-a="lmove-x">Anuluj</button></div>` : ''}
            ${lOpen ? (V.edit ? `<div class="deb-lines">${ls.map((l) => lineRow(c, l)).join('')}</div>` : pathHtml(c, tiles, lt)) : ''}`;
        }).join('') || `<p class="muted deb-small">Pusty rozdział – przenieś tu lekcję przyciskiem ⇄ albo <button class="btn small" data-a="addline">⏺ nagraj wariant</button> <button class="btn small" data-a="delc">Usuń rozdział</button></p>`}</div>` : ''}
      </div>`; }).join('') || '<p class="muted">Kurs jest pusty – dodaj warianty (menu ⋯).</p>'}
      <button class="deb-add-ch" data-a="newch">＋ Nowy rozdział</button></div>`;
  box.onclick = (e) => courseClick(e, c, tiles);
  $('deb-cover-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { c.cover = await imageToCover(f); V.menu = false; await saveCourse(c); A.toast('Ustawiono okładkę.'); renderCourse(); } catch (err) { A.toast(err.message); }
  };
  fx.enter(box.querySelectorAll('.deb-chb'), { step: 25 });
  box.querySelector('.deb-tile.cur')?.closest('.deb-tile-wrap')?.scrollIntoView({ block: 'nearest' });
}
async function courseClick(e, c, tiles) {
  const tileEl = e.target.closest('[data-tile]');
  if (tileEl) {
    const t = tiles[+tileEl.dataset.tile];
    if (!tileOpen(c, tiles, t)) {
      // zablokowany kafelek: 5 szybkich kliknięć otwiera go mimo blokady
      const now = Date.now();
      if (V.lockTap?.key !== t.key || now - V.lockTap.at > 2500) V.lockTap = { key: t.key, n: 0 };
      V.lockTap.n++; V.lockTap.at = now;
      const left = 5 - V.lockTap.n;
      if (left > 0) { A.toast(`Kafelek zablokowany – kliknij jeszcze ${left} ${left === 1 ? 'raz' : 'razy'}, żeby go otworzyć.`, 1500); fx.shake(tileEl); return; }
      V.lockTap = null;
    }
    return startTile(c, t);
  }
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (!a) return;
  const lineId = e.target.closest('[data-line]')?.dataset.line;
  const chId = e.target.closest('[data-ch]')?.dataset.ch;
  const line = lineId && allLines(c).find((l) => l.id === lineId);
  const ch = chId && c.chapters.find((x) => x.id === chId);
  if (a !== 'menu') V.menu = false;
  switch (a) {
    case 'back': V.edit = false; V.openCh = null; return setView('list');
    case 'menu': V.menu = !V.menu; return renderCourse();
    case 'toggle-ch': V.openCh = V.openCh === chId ? '' : chId; V.openLesson = `${c.chapters.indexOf(ch)}:0`; return renderCourse();
    case 'toggle-lesson': { const k = e.target.closest('[data-lesson]').dataset.lesson; V.openLesson = V.openLesson === k ? '' : k; return renderCourse(); }
    case 'newch': {
      const n = prompt('Nazwa nowego rozdziału:', `Rozdział ${c.chapters.length + 1}`);
      if (!n?.trim()) return;
      const nc = { id: uid(), name: n.trim(), lines: [] };
      c.chapters.push(nc); V.openCh = nc.id;
      await saveCourse(c); return renderCourse();
    }
    case 'cup': case 'cdown': {
      e.stopPropagation();
      const i = c.chapters.indexOf(ch), j = i + (a === 'cup' ? -1 : 1);
      if (j < 0 || j >= c.chapters.length) return;
      [c.chapters[i], c.chapters[j]] = [c.chapters[j], c.chapters[i]];
      await saveCourse(c); return renderCourse();
    }
    case 'lup': case 'ldown': {
      e.stopPropagation();
      const li = +e.target.closest('[data-lesson]').dataset.lesson.split(':')[1];
      pinLessons(ch);
      const blocks = lessons(ch), j = li + (a === 'lup' ? -1 : 1);
      [blocks[li], blocks[j]] = [blocks[j], blocks[li]];
      ch.lines = blocks.flat();
      V.openLesson = `${c.chapters.indexOf(ch)}:${j}`;
      await saveCourse(c); return renderCourse();
    }
    case 'lmove': { e.stopPropagation(); const li = e.target.closest('[data-lesson]').dataset.lesson.split(':')[1]; V.moveLesson = V.moveLesson === `${ch.id}:${li}` ? null : `${ch.id}:${li}`; return renderCourse(); }
    case 'lmove-x': V.moveLesson = null; return renderCourse();
    case 'lmove-go': {
      const li = +e.target.closest('[data-lesson]').dataset.lesson.split(':')[1];
      let target = c.chapters.find((x) => x.id === $('deb-move-to').value);
      if (!target) {
        const n = prompt('Nazwa nowego rozdziału:', `Rozdział ${c.chapters.length + 1}`);
        if (!n?.trim()) return;
        target = { id: uid(), name: n.trim(), lines: [] }; c.chapters.push(target);
      }
      pinLessons(ch); pinLessons(target);
      const block = lessons(ch)[li];
      ch.lines = ch.lines.filter((l) => !block.includes(l));
      target.lines.push(...block);
      V.moveLesson = null; V.openCh = target.id; V.openLesson = `${c.chapters.indexOf(target)}:${lessons(target).length - 1}`;
      await saveCourse(c);
      A.toast(`Przeniesiono lekcję (${block.length} war.) do „${target.name}”.`);
      return renderCourse();
    }
    case 'skipch': {
      e.stopPropagation();
      c.skip = c.skip || {};
      if (c.skip[chId]) delete c.skip[chId]; else { c.skip[chId] = true; if (V.openCh === chId) V.openCh = ''; }
      await saveCourse(c);
      A.toast(c.skip[chId] ? `Pominięto rozdział „${ch.name}”.` : `Przywrócono rozdział „${ch.name}”.`);
      return renderCourse();
    }
    case 'continue': { const t = nextTile(c, tiles); if (t) startTile(c, t); return; }
    case 'shuffle': return startQueue(c, 'shuffle');
    case 'review': return startQueue(c, 'review');
    case 'add': return setView('add');
    case 'edit': V.edit = !V.edit; return renderCourse();
    case 'uncover': delete c.cover; await saveCourse(c); return renderCourse();
    case 'rename': { const n = prompt('Nazwa kursu:', c.name); if (n == null) return renderCourse(); const d = prompt('Opis kursu:', c.desc || ''); c.name = n.trim() || c.name; if (d != null) c.desc = d.trim(); await saveCourse(c); return renderCourse(); }
    case 'export': download(`${c.name.replace(/[^\w\-ąćęłńóśźż ]+/gi, '_')}.pgn`, coursePgn(c)); return renderCourse();
    case 'reset': if (confirm('Wyzerować postęp nauki w tym kursie?')) { c.prog = {}; c.done = {}; await saveCourse(c); } return renderCourse();
    case 'delete': if (confirm(`Usunąć kurs „${c.name}”? Tego nie da się cofnąć.`)) { await idb.del('deb:' + c.id); V.edit = false; V.openCh = null; return setView('list'); } return renderCourse();
    case 'editmoves': case 'branch': { const real = c.chapters.flatMap((x) => x.lines).find((x) => x.id === lineId); return startRecord(c, { line: real, branch: a === 'branch' }); }
    case 'addline': e.stopPropagation(); return startRecord(c, { chId });
    case 'ren': { const n = prompt('Nowa nazwa wariantu:', line.name); if (n) { line.chapter.lines.find((x) => x.id === lineId).name = n.trim(); await saveCourse(c); renderCourse(); } return; }
    case 'dell': if (confirm(`Usunąć wariant „${line.name}”?`)) { const chx = line.chapter; chx.lines = chx.lines.filter((x) => x.id !== lineId); delete c.prog[lineId]; await saveCourse(c); renderCourse(); } return;
    case 'renc': { e.stopPropagation(); const n = prompt('Nowa nazwa rozdziału:', ch.name); if (n) { ch.name = n.trim(); await saveCourse(c); renderCourse(); } return; }
    case 'delc': if (confirm(`Usunąć rozdział „${ch.name}” z wszystkimi wariantami?`)) { for (const l of ch.lines) delete c.prog[l.id]; c.chapters = c.chapters.filter((x) => x.id !== chId); await saveCourse(c); renderCourse(); } return;
  }
}

// ------------------------------------------------------------------ dodawanie wariantów
function renderAdd() {
  const c = V.course;
  const chOpts = c.chapters.map((ch) => `<option value="${ch.id}">${esc(ch.name)}</option>`).join('');
  $('deb-body').innerHTML = `
    <button class="btn small deb-back" data-a="back">← ${esc(c.name)}</button>
    <div class="deb-h1">Dodaj warianty</div>
    <div class="deb-src">
      <button class="deb-src-tile" data-a="record"><b>⏺</b><span>Nagrywaj na planszy</span><small>Graj ruchy obu stron, dodawaj komentarze; każdy wariant zapisujesz jednym kliknięciem.</small></button>
      <button class="deb-src-tile" data-a="analysis"><b>⌕</b><span>Z bieżącej analizy</span><small>Linia z zakładki Analiza jako nowy wariant.</small></button>
    </div>
    <h3>PGN (z wariantami i komentarzami)</h3>
    <textarea id="deb-pgn" rows="5" placeholder="Wklej PGN – każda partia to rozdział, każdy wariant w ( ) to osobna linia do nauki."></textarea>
    <div class="row"><label class="btn small">Plik PGN<input type="file" id="deb-pgn-file" accept=".pgn,.txt" multiple hidden></label><button class="btn primary" data-a="pgn">Dodaj z PGN</button></div>
    <h3>Opracowanie lichess</h3>
    <div class="row"><input id="deb-study" placeholder="https://lichess.org/study/…" style="flex:1"><button class="btn primary" data-a="study">Wczytaj</button></div>
    <h3>Baza lichess (najczęstsze odpowiedzi)</h3>
    <div class="deb-form deb-form-row">
      <label>Ruchy początkowe<input id="deb-ex-moves" placeholder="np. 1.e4 e5 2.Nc3"></label>
      <label>Baza<select id="deb-ex-src"><option value="masters">Mistrzowie</option><option value="lichess">Gracze lichess (1800–2500)</option></select></label>
      <label>Głębokość (półruchy)<input id="deb-ex-depth" type="number" min="4" max="24" value="12"></label>
      <label>Odpowiedzi rywala ≥ %<input id="deb-ex-min" type="number" min="2" max="50" value="10"></label>
      <label>Maks. odpowiedzi rywala<input id="deb-ex-max" type="number" min="1" max="5" value="3"></label>
      <label>Twój ruch<select id="deb-ex-mine"><option value="pop">najczęstszy</option><option value="score">najlepszy wynik</option></select></label>
    </div>
    <div class="row"><button class="btn primary" data-a="explorer">Zbuduj z bazy</button><span class="muted deb-small" id="deb-ex-status"></span></div>
    ${c.chapters.length ? `<p class="muted deb-small">Nowe warianty z PGN / bazy trafiają do nowych rozdziałów; nagrane – do rozdziału, który wybierzesz (${c.chapters.length} istniejących).</p><select id="deb-into" hidden>${chOpts}</select>` : ''}`;
  $('deb-body').onclick = (e) => addClick(e, c);
}
async function addChapters(c, chapters, what) {
  if (!chapters.length) return A.toast('Nie znalazłem żadnych ruchów.');
  for (const ch of chapters) {
    const same = c.chapters.find((x) => x.name === ch.name);
    if (same) same.lines.push(...ch.lines); else c.chapters.push(ch);
  }
  await saveCourse(c);
  const n = chapters.reduce((a, ch) => a + ch.lines.length, 0);
  A.toast(`Dodano ${n} wariantów (${what}).`); A.sound.play('Confirmation');
  setView('course');
}
async function addClick(e, c) {
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (a === 'back') return setView('course');
  if (a === 'record') return startRecord(c);
  if (a === 'analysis') {
    const sans = A.curSans();
    if (!sans.length) return A.toast('W analizie nie ma ruchów.');
    const moves = sans.map((san) => ({ san, c: '' }));
    return addChapters(c, [{ id: uid(), name: 'Z analizy', lines: [{ id: uid(), name: moveLabel(moves, Math.max(0, moves.length - 6)), start: null, moves }] }], 'z analizy');
  }
  if (a === 'pgn') {
    let text = $('deb-pgn').value;
    for (const f of $('deb-pgn-file').files) text += '\n\n' + (await f.text());
    if (!text.trim()) return A.toast('Wklej PGN albo wybierz plik.');
    return addChapters(c, chaptersFromPgn(text, 'Rozdział ' + (c.chapters.length + 1)), 'PGN');
  }
  if (a === 'study') {
    const m = $('deb-study').value.match(/study\/([a-zA-Z0-9]{8})(?:\/([a-zA-Z0-9]{8}))?/);
    if (!m) return A.toast('Wklej link do opracowania lichess.');
    try {
      const path = m[2] ? `api/study/${m[1]}/${m[2]}.pgn` : `api/study/${m[1]}.pgn`;
      const r = await A.apiFetch('lichess', `${path}?comments=true&variations=true&clocks=false`, 'application/x-chess-pgn');
      if (!r.ok) throw new Error(r.status === 404 || r.status === 403 ? 'prywatne albo nie istnieje (prywatne wymagają tokenu)' : 'HTTP ' + r.status);
      return addChapters(c, chaptersFromPgn(await r.text(), 'Opracowanie'), 'opracowanie lichess');
    } catch (err) { return A.toast('Opracowanie: ' + err.message, 5000); }
  }
  if (a === 'explorer') return buildFromExplorer(c);
}
/** Buduje warianty z eksploratora lichess: Twój ruch = najczęstszy/najlepszy, odpowiedzi rywala = popularne powyżej progu. */
async function buildFromExplorer(c) {
  const st = $('deb-ex-status');
  const src = $('deb-ex-src').value, depth = +$('deb-ex-depth').value || 12;
  const minPct = (+$('deb-ex-min').value || 10) / 100, maxOpp = +$('deb-ex-max').value || 3, mine = $('deb-ex-mine').value;
  const startChess = new Chess();
  const pre = [];
  for (const t of $('deb-ex-moves').value.replace(/\d+\.+/g, ' ').split(/\s+/).filter(Boolean)) {
    try { const m = startChess.move(t); pre.push({ san: m.san, c: '' }); } catch { return A.toast(`Nieprawidłowy ruch: ${t}`); }
  }
  const myTurn = (fen) => fen.split(' ')[1] === c.color;
  let calls = 0;
  async function query(fen) {
    if (calls >= 80) return null;
    calls++;
    st.textContent = `Pobieram z bazy lichess… (${calls} zapytań)`;
    const path = src === 'masters' ? `masters?fen=${encodeURIComponent(fen)}&moves=12` : `lichess?variant=standard&fen=${encodeURIComponent(fen)}&moves=12&speeds=blitz,rapid,classical&ratings=1800,2000,2200,2500`;
    for (let tries = 0; tries < 3; tries++) {
      const r = await A.apiFetch('explorer', path, 'application/json');
      if (r.status === 429) { st.textContent = 'Limit zapytań lichess – czekam minutę…'; await sleep(61000); continue; }
      if (r.status === 401) throw new Error('eksplorator wymaga tokenu lichess (Ustawienia)');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      await sleep(250);
      return r.json();
    }
    return null;
  }
  const lines = [];
  try {
    async function walk(chess, acc, ply) {
      if (ply >= depth) { lines.push(acc); return; }
      const data = await query(chess.fen());
      const mv = (data?.moves || []).map((m) => ({ ...m, n: m.white + m.draws + m.black })).filter((m) => m.n > 0);
      const tot = mv.reduce((s, m) => s + m.n, 0);
      if (!tot || tot < 20) { lines.push(acc); return; }
      let pick;
      if (myTurn(chess.fen())) {
        const side = chess.turn();
        const score = (m) => ((side === 'w' ? m.white : m.black) + m.draws / 2) / m.n;
        pick = mine === 'score' ? [mv.filter((m) => m.n / tot >= 0.05).sort((x, y) => score(y) - score(x))[0] || mv[0]] : [mv[0]];
      } else pick = mv.filter((m) => m.n / tot >= minPct).slice(0, maxOpp);
      if (!pick.length) { lines.push(acc); return; }
      for (const m of pick) {
        const ch = new Chess(chess.fen());
        let r; try { r = ch.move(m.san); } catch { continue; }
        const pct = Math.round((m.n / tot) * 100);
        await walk(ch, [...acc, { san: r.san, c: myTurn(chess.fen()) ? '' : `${pct}% partii w bazie` }], ply + 1);
      }
    }
    await walk(new Chess(startChess.fen()), pre, pre.length);
  } catch (err) { st.textContent = ''; return A.toast('Baza lichess: ' + err.message, 5000); }
  st.textContent = `Gotowe: ${lines.length} wariantów (${calls} zapytań).`;
  const named = nameLines(lines.filter((l) => l.length).map((moves) => ({ id: uid(), name: '', start: null, moves })));
  return addChapters(c, [{ id: uid(), name: `Z bazy lichess: ${moveLabel(pre) || 'pozycja startowa'}`, lines: named }], 'baza lichess');
}

// ------------------------------------------------------------------ nagrywanie wariantów
const R = {};
/** opts.line – edycja istniejącego wariantu; opts.branch – nowy wariant zaczynający się od jego ruchów; opts.chId – rozdział docelowy. */
function startRecord(c, opts = {}) {
  const src = opts.line;
  Object.assign(R, {
    c, edit: src && !opts.branch ? src.id : null, branchOf: opts.branch ? src?.name : null,
    moves: src ? src.moves.map((m) => ({ ...m })) : [], ply: src ? (opts.branch ? Math.max(0, src.moves.length - 1) : src.moves.length) : 0,
    start: src?.start || null, name: src && !opts.branch ? src.name : '',
    lastCh: opts.chId || (src && c.chapters.find((ch) => ch.lines.some((l) => l.id === src.id))?.id) || R.lastCh,
  });
  setView('record');
}
function recFen(n = R.ply) { return fenAfter(R.start, R.moves, n); }
function recBoard() {
  const ch = recFen();
  const last = ch.history({ verbose: true }).pop();
  A.S.train = {
    hideEval: true, shapes: [], fen: ch.fen(), lastMove: last ? [last.from, last.to] : null, orientation: R.c.color === 'w' ? 'white' : 'black',
    onMove: (uci, m) => {
      const san = m.san;
      if (R.moves[R.ply]?.san === san) R.ply++;            // ten sam ruch co dalej w linii – idziemy naprzód
      else { R.moves = R.moves.slice(0, R.ply); R.moves.push({ san, c: '' }); R.ply++; }
      A.sound.forSan(san);
      renderRecord();
    },
    onKey: (k) => {
      if (k === 'ArrowLeft' && R.ply > 0) R.ply--;
      else if (k === 'ArrowRight' && R.ply < R.moves.length) R.ply++;
      else if (k === 'Home') R.ply = 0;
      else if (k === 'End') R.ply = R.moves.length;
      else return false;
      renderRecord(); return true;
    },
  };
  A.render();
}
function renderRecord() {
  const c = R.c;
  const chOpts = c.chapters.map((ch) => `<option value="${ch.id}">${esc(ch.name)}</option>`).join('');
  const cur = R.moves[R.ply - 1];
  const start = R.start || START;
  const fullStart = +start.split(' ')[5] || 1, bf = start.split(' ')[1] === 'b';
  const mv = R.moves.map((m, i) => {
    const ply = i + (bf ? 1 : 0), no = fullStart + Math.floor(ply / 2);
    return `${ply % 2 === 0 ? `<span class="deb-no">${no}.</span>` : i === 0 ? `<span class="deb-no">${no}…</span>` : ''}<span class="deb-mv ${i + 1 === R.ply ? 'cur' : ''} ${i >= R.ply ? 'future' : ''}" data-ply="${i + 1}">${esc(m.san)}${m.c ? '<i>💬</i>' : ''}</span>`;
  }).join(' ');
  $('deb-body').innerHTML = `
    <button class="btn small deb-back" data-a="back">← ${esc(c.name)}</button>
    <div class="deb-h1">${R.edit ? '✎ Edycja wariantu' : R.branchOf ? '⑂ Nowy wariant od linii' : '⏺ Nagrywanie wariantu'}</div>
    ${R.edit ? '<p class="muted deb-small">Kliknij ruch na liście albo użyj ← / →, żeby się cofnąć; zagranie innego ruchu zastępuje resztę linii. Komentarz dotyczy zaznaczonego ruchu. Zmiana ruchów zeruje postęp nauki tego wariantu.</p>' : ''}
    ${R.branchOf ? `<p class="muted deb-small">Ruchy skopiowane z „${esc(R.branchOf)}”. Cofnij się do miejsca rozgałęzienia i zagraj inny ruch.</p>` : ''}
    <p class="muted deb-small" ${R.edit || R.branchOf ? 'hidden' : ''}>Graj na planszy ruchy obu stron. ← / → cofa i przewija; zagranie innego ruchu po cofnięciu tworzy nowy wariant od tego miejsca. Po zapisaniu linii możesz cofnąć się do rozgałęzienia i nagrać kolejną.</p>
    <div class="deb-rec-moves">${mv || '<span class="muted">Brak ruchów – zagraj pierwszy ruch.</span>'}</div>
    <label class="deb-small">Komentarz do ${cur ? `<b>${esc(cur.san)}</b>` : 'ruchu'}<textarea id="deb-rec-c" rows="2" ${cur ? '' : 'disabled'} placeholder="Np. dlaczego ten ruch – pokaże się w dymku kota podczas nauki.">${esc(cur?.c || '')}</textarea></label>
    <div class="row">
      <button class="btn" data-a="undo" ${R.ply ? '' : 'disabled'}>↶ Cofnij</button>
      <button class="btn" data-a="cut" ${R.ply < R.moves.length ? '' : 'disabled'} title="Usuń wszystkie ruchy po zaznaczonym">✂ Utnij dalsze ruchy</button>
      <button class="btn" data-a="clear">Wyczyść</button>
      <button class="btn" data-a="startpos" title="Zacznij od pozycji z bieżącej analizy (FEN)">Start z pozycji z analizy</button>
    </div>
    <div class="deb-form deb-form-row">
      <label>Rozdział<select id="deb-rec-ch">${chOpts}<option value="__new">＋ nowy rozdział…</option></select></label>
      <label id="deb-rec-newch-l" ${c.chapters.length ? 'hidden' : ''}>Nazwa nowego rozdziału<input id="deb-rec-newch" placeholder="np. 3...d5 – główna linia"></label>
      <label>Nazwa wariantu (opcjonalnie)<input id="deb-rec-name" placeholder="np. 5.Nf3 Be7" value="${esc(R.name || '')}"></label>
    </div>
    <div class="row">${R.edit
      ? `<button class="btn primary" data-a="save" ${R.moves.length ? '' : 'disabled'}>✓ Zapisz zmiany</button><button class="btn" data-a="saveNew" ${R.ply ? '' : 'disabled'}>＋ Zapisz jako nowy wariant (do zaznaczonego ruchu)</button>`
      : `<button class="btn primary" data-a="save" ${R.ply ? '' : 'disabled'}>✓ Zapisz wariant (do bieżącego ruchu)</button>`}<span class="muted deb-small">${c.chapters.reduce((a, ch) => a + ch.lines.length, 0)} wariantów w kursie</span></div>`;
  if (!c.chapters.length) $('deb-rec-ch').value = '__new';
  else if (R.lastCh) $('deb-rec-ch').value = R.lastCh;
  $('deb-rec-ch').onchange = () => { $('deb-rec-newch-l').hidden = $('deb-rec-ch').value !== '__new'; };
  $('deb-rec-name').oninput = () => { R.name = $('deb-rec-name').value; };
  $('deb-rec-c').oninput = () => { if (R.moves[R.ply - 1]) R.moves[R.ply - 1].c = $('deb-rec-c').value; };
  $('deb-body').onclick = recClick;
  fx.scrollNearest($('deb-body').querySelector('.deb-mv.cur'));
  recBoard();
}
async function recClick(e) {
  const p = e.target.closest('[data-ply]');
  if (p) { R.ply = +p.dataset.ply; return renderRecord(); }
  const a = e.target.closest('[data-a]')?.dataset.a;
  const c = R.c;
  if (a === 'back') { V.course = c; return setView('course'); }
  if (a === 'undo') { R.ply = Math.max(0, R.ply - 1); return renderRecord(); }
  if (a === 'clear') { R.moves = []; R.ply = 0; return renderRecord(); }
  if (a === 'cut') { R.moves = R.moves.slice(0, R.ply); return renderRecord(); }
  if (a === 'startpos') { const fen = A.curFen(); R.start = fen === START ? null : fen; R.moves = []; R.ply = 0; return renderRecord(); }
  if (a === 'save' && R.edit) return saveEdit(c);
  if (a === 'save' || a === 'saveNew') {
    let chId = $('deb-rec-ch').value;
    let ch = c.chapters.find((x) => x.id === chId);
    if (!ch) {
      const name = $('deb-rec-newch').value.trim() || `Rozdział ${c.chapters.length + 1}`;
      ch = { id: uid(), name, lines: [] }; c.chapters.push(ch);
    }
    const moves = R.moves.slice(0, R.ply).map((m) => ({ san: m.san, c: m.c || '' }));
    const key = moves.map((m) => m.san).join(' ');
    if (ch.lines.some((l) => l.moves.map((m) => m.san).join(' ') === key && (l.start || null) === R.start)) return A.toast('Taki wariant już jest w tym rozdziale.');
    const name = (a === 'saveNew' ? '' : $('deb-rec-name').value.trim()) || nameLines([...ch.lines, { id: '', name: '', start: R.start, moves }]).pop().name;
    ch.lines.push({ id: uid(), name, start: R.start, moves });
    R.lastCh = ch.id;
    await saveCourse(c);
    A.toast(`Zapisano wariant „${name}” w „${ch.name}”.`); A.sound.play('Confirmation');
    if (a === 'saveNew') { R.edit = ch.lines[ch.lines.length - 1].id; R.name = name; R.moves = moves.map((m) => ({ ...m })); }
    renderRecord();
  }
}
async function saveEdit(c) {
  const oldCh = c.chapters.find((ch) => ch.lines.some((l) => l.id === R.edit));
  const line = oldCh?.lines.find((l) => l.id === R.edit);
  if (!line) return A.toast('Nie znalazłem tego wariantu.');
  let ch = c.chapters.find((x) => x.id === $('deb-rec-ch').value);
  if (!ch) { ch = { id: uid(), name: $('deb-rec-newch').value.trim() || `Rozdział ${c.chapters.length + 1}`, lines: [] }; c.chapters.push(ch); }
  const moves = R.moves.map((m) => ({ san: m.san, c: m.c || '' }));
  const key = moves.map((m) => m.san).join(' ');
  const movesChanged = line.moves.map((m) => m.san).join(' ') !== key || (line.start || null) !== R.start;
  if (ch.lines.some((l) => l.id !== line.id && l.moves.map((m) => m.san).join(' ') === key && (l.start || null) === R.start)) return A.toast('Taki wariant już jest w tym rozdziale.');
  const typed = $('deb-rec-name').value.trim();
  const autoName = movesChanged && (!typed || typed === line.name) ? nameLines([ch.lines.find((l) => l !== line) || { moves: [] }, { id: '', name: '', start: R.start, moves }].filter((l) => l.moves.length)).pop().name : null;
  Object.assign(line, { moves, start: R.start, name: autoName || typed || line.name });
  if (ch !== oldCh) { oldCh.lines = oldCh.lines.filter((l) => l !== line); ch.lines.push(line); c.chapters = c.chapters.filter((x) => x.lines.length); }
  if (movesChanged) {                       // nowe ruchy – trzeba się ich nauczyć od nowa
    delete c.prog[line.id];
    for (const k of Object.keys(c.done || {})) if (k.includes(line.id)) delete c.done[k];
  }
  R.lastCh = ch.id;
  await saveCourse(c);
  A.toast(`Zapisano zmiany w „${line.name}”${movesChanged ? ' – postęp tego wariantu wyzerowany' : ''}.`); A.sound.play('Confirmation');
  V.course = c; setView('course');
}

// ------------------------------------------------------------------ nauka (lekcja) i drill
// Nauka: przeciwnik gra sam, Twój ruch pokazuje strzałka, komentarze w panelu; zły ruch wraca na miejsce.
// Drill: bez strzałek i komentarzy; błąd = czerwony komunikat, drugi błąd = strzałka; wariant z błędem wraca na koniec kolejki.
const T = {};
function pickQueue(c, mode) {
  const ls = activeLines(c);
  if (mode === 'review') return ls.filter((l) => lineState(c, l) === 'due').sort((a, b) => c.prog[a.id].due - c.prog[b.id].due).slice(0, 12).map((l) => l.id);
  return ls.filter((l) => ['learned', 'mastered', 'due'].includes(lineState(c, l))).sort(() => Math.random() - 0.5).slice(0, 10).map((l) => l.id);
}
function startQueue(c, mode) {
  const q = pickQueue(c, mode);
  if (!q.length) return A.toast(mode === 'review' ? 'Nic do powtórki – wróć później!' : 'Najpierw poznaj kilka wariantów.');
  startSession(c, { kind: 'drill', ids: q, key: null, title: mode === 'review' ? 'Powtórka' : 'Drill shuffle' });
}
function startTile(c, t) { startSession(c, { ...t, title: t.kind === 'learn' ? 'Nauka' : t.all ? 'Drill całej lekcji' : 'Drill' }); }
function startSession(c, tile) {
  const lines = tile.ids.map((id) => allLines(c).find((l) => l.id === id)).filter(Boolean);
  if (!lines.length) return;
  Object.assign(T, { c, tile, kind: tile.kind, lines, queue: lines.map((l) => l.id), qi: 0, state: {}, firstTry: {} });
  V.view = 'session';
  renderSession();
  beginLine();
}
const findLine = (id) => T.lines.find((l) => l.id === id);
const myColor = () => T.c.color;
function beginLine() {
  T.line = findLine(T.queue[T.qi]);
  Object.assign(T, { ply: 0, view: null, errs: 0, wrongNow: 0, last: null, msg: '', mood: '', busy: false });
  T.state[T.line.id] = T.state[T.line.id] === 'fail' ? 'retry' : 'cur';
  renderSessionBits();
  step();
}
function chessAt(n) { return fenAfter(T.line.start, T.line.moves, n); }
function hintShapes() {
  const m = chessAt(T.ply).move(T.line.moves[T.ply].san);
  return [{ orig: m.from, dest: m.to, brush: T.kind === 'learn' ? 'blue' : 'green' }];
}
function sessionBoard() {
  const browsing = T.view != null && T.view < T.ply;
  const n = browsing ? T.view : T.ply;
  const ch = chessAt(n);
  const lastM = n ? chessAt(n - 1).move(T.line.moves[n - 1].san) : null;
  const myTurn = !browsing && T.ply < T.line.moves.length && ch.turn() === myColor();
  const showArrow = myTurn && !T.busy && (T.kind === 'learn' || T.wrongNow >= 2 || T.hint);
  A.S.train = {
    hideEval: true, fen: ch.fen(), lastMove: lastM ? [lastM.from, lastM.to] : null,
    orientation: myColor() === 'w' ? 'white' : 'black',
    locked: browsing || T.busy || !myTurn,
    shapes: showArrow ? hintShapes() : [],
    onMove: sessionMove,
    onKey: (k) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return false;
      navTo(k === 'Home' ? 0 : k === 'End' ? null : k === 'ArrowLeft' ? (T.view ?? T.ply) - 1 : (T.view ?? T.ply) + 1);
      return true;
    },
  };
  A.render();
}
function navTo(n) {
  if (n == null || n >= T.ply) T.view = null; else T.view = Math.max(0, n);
  renderSessionBits(); sessionBoard();
}
async function step() {
  const line = T.line;
  if (T.ply >= line.moves.length) return lineDone();
  const ch = chessAt(T.ply);
  if (ch.turn() === myColor()) {
    T.busy = false; T.hint = false;
    if (T.kind === 'learn') T.msg = learnText();
    else if (!T.mood) T.msg = T.ply === 0 ? 'Zagraj wariant z pamięci.' : T.msg;
    renderSessionBits();
    return sessionBoard();
  }
  T.busy = true; sessionBoard();
  await sleep(T.ply === 0 ? 450 : 550);
  if (V.view !== 'session' || T.line !== line) return;
  const m = ch.move(line.moves[T.ply].san);
  T.ply++; T.view = null;
  A.sound.forSan(m.san);
  step();
}
/** Tekst w panelu nauki: komentarz do ostatniego ruchu rywala + objaśnienie Twojego następnego ruchu. */
function learnText() {
  const prev = T.ply ? T.line.moves[T.ply - 1] : null;
  const next = T.line.moves[T.ply];
  const parts = [];
  if (prev?.c && chessAt(T.ply - 1).turn() !== myColor()) parts.push(esc(prev.c));
  if (next?.c) parts.push(esc(next.c));
  if (!parts.length) parts.push(T.ply === 0 ? `Zagraj <b>${esc(next.san)}</b> – pokazuje go strzałka.` : `Zagraj <b>${esc(next.san)}</b>.`);
  return parts.map((p) => `<p>${p}</p>`).join('');
}
function sessionMove(uci, m) {
  const want = T.line.moves[T.ply];
  if (m.san === want.san) {
    T.ply++; T.wrongNow = 0; T.mood = '';
    A.sound.forSan(m.san);
    if (T.kind === 'drill') T.msg = want.c ? `✓ <b>${esc(m.san)}</b> – ${esc(want.c)}` : `✓ <b>${esc(m.san)}</b>`;
    renderSessionBits();
    return step();
  }
  // zły ruch – figura wraca, w nauce tylko delikatny sygnał
  A.sound.play('Error');
  if (T.kind === 'learn') { fx.shake($('deb-box')); return sessionBoard(); }
  T.errs++; T.wrongNow++;
  T.mood = 'bad';
  T.msg = T.wrongNow >= 2 ? `Ruch z kursu: <b>${esc(want.san)}</b> – zagraj go (strzałka).` : `✕ <b>${esc(m.san)}</b> – to nie ten ruch. Spróbuj jeszcze raz.`;
  renderSessionBits();
  fx.shake($('deb-box'));
  sessionBoard();
}
async function lineDone() {
  const c = T.c, l = T.line;
  const p = c.prog[l.id] || (c.prog[l.id] = { seen: 0, streak: 0, due: 0, ok: 0, bad: 0 });
  p.last = Date.now();
  T.busy = true; sessionBoard();
  const ok = T.errs === 0;
  if (T.kind === 'learn') { p.seen++; if (!p.due) p.due = Date.now() + DAY; T.state[l.id] = 'ok'; T.msg = '✓ Wariant przerobiony.'; T.mood = 'ok'; }
  else {
    if (!(l.id in T.firstTry)) {                 // do powtórek liczy się pierwsza próba w tej sesji
      T.firstTry[l.id] = ok;
      p.seen = p.seen || 1;
      if (ok) { p.streak++; p.ok++; p.due = Date.now() + INTERVALS[Math.min(p.streak - 1, INTERVALS.length - 1)] * DAY; }
      else { p.streak = 0; p.bad++; p.due = Date.now() + 10 * 60000; }
    }
    if (ok) { T.state[l.id] = 'ok'; T.msg = '✓ Bez błędu!'; T.mood = 'ok'; }
    else { T.state[l.id] = 'fail'; T.queue.push(l.id); T.msg = `Błędy: ${T.errs} – ten wariant powtórzysz jeszcze raz na końcu.`; T.mood = 'bad'; }
  }
  await saveCourse(c);
  A.sound.play(ok || T.kind === 'learn' ? 'Confirmation' : 'GenericNotify');
  renderSessionBits();
  await sleep(1100);
  if (V.view !== 'session' || T.line !== l) return;
  T.qi++;
  if (T.qi < T.queue.length) return beginLine();
  sessionDone();
}
async function sessionDone() {
  const c = T.c;
  if (T.tile.key) { c.done = c.done || {}; c.done[T.tile.key] = true; await saveCourse(c); }
  A.S.train = null; A.render();
  const firstOk = Object.values(T.firstTry).filter(Boolean).length;
  const tiles = courseTiles(c), nt = T.tile.key ? nextTile(c, tiles) : null;
  const nextLabel = nt ? (nt.kind === 'learn' ? 'Dalej: nauka →' : 'Dalej: drill →') : null;
  $('deb-body').innerHTML = `
    <div class="deb-finish k-${T.kind}">
      <div class="deb-finish-ico">${SVG[T.kind]}</div>
      <div class="deb-h1">${T.kind === 'learn' ? 'Lekcja ukończona!' : `${esc(T.tile.title)} ukończony!`}</div>
      ${T.kind === 'drill' ? `<div class="deb-sum-num"><b>${firstOk}</b> / ${T.lines.length}<small>wariantów bez błędu za pierwszym razem</small></div>` : `<p class="muted">Przerobione warianty: ${T.lines.length}. Teraz utrwal je w drillu.</p>`}
      <div class="deb-bar big"><div style="width:${coursePct(c)}%"></div></div><div class="muted deb-small">Postęp kursu: ${coursePct(c)}%</div>
      <div class="row">${nextLabel ? `<button class="btn primary" data-a="next">${nextLabel}</button>` : T.tile.key ? '' : `<button class="btn primary" data-a="again">Jeszcze raz</button>`}<button class="btn" data-a="course">Wróć do kursu</button></div>
    </div>`;
  A.sound.play('Victory');
  $('deb-body').onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'next' && nt) return startTile(c, nt);
    if (a === 'again') return startQueue(c, T.tile.title === 'Powtórka' ? 'review' : 'shuffle');
    if (a === 'course') { V.course = c; V.openCh = null; setView('course'); }
  };
}
function renderSession() {
  const learn = T.kind === 'learn';
  $('deb-body').innerHTML = `
    <div class="deb-s-top k-${T.kind}">
      <span class="deb-s-ico">${SVG[T.kind]}</span>
      <b>${learn ? 'NAUKA' : 'ĆWICZENIE'}</b><span id="deb-s-count"></span>
      <span class="deb-s-sp"></span>
 <button class="btn small" data-a="editline" title="Edytuj ten wariant">✎</button>
      ${learn ? '' : '<button class="btn small" data-a="hint" title="Pokaż następny ruch (liczy się jako błąd)">💡 Podpowiedź</button>'}
      <button class="btn small" data-a="stop" title="Zakończ">✕</button>
    </div>
    <div class="deb-segs" id="deb-segs"></div>
    <div class="deb-s-ctx" id="deb-s-ctx"></div>
    <div class="deb-navs">
      <button class="btn" data-nav="first" title="Początek">⏮</button><button class="btn" data-nav="prev" title="Wstecz (←)">◀</button>
      <button class="btn" data-nav="next" title="Dalej (→)">▶</button><button class="btn" data-nav="last" title="Bieżąca pozycja">⏭</button>
    </div>
    <div class="deb-box k-${T.kind}" id="deb-box"></div>
    <div class="deb-rec-moves deb-s-moves" id="deb-s-moves"></div>`;
  $('deb-body').onclick = (e) => {
    const nav = e.target.closest('[data-nav]')?.dataset.nav;
    if (nav) return navTo({ first: 0, prev: (T.view ?? T.ply) - 1, next: (T.view ?? T.ply) + 1, last: null }[nav]);
    const ply = e.target.closest('[data-ply]')?.dataset.ply;
    if (ply) return navTo(+ply);
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'editline') { const real = T.c.chapters.flatMap((x) => x.lines).find((x) => x.id === T.line.id); const c = T.c; T.line = null; return startRecord(c, { line: real }); }
    if (a === 'stop') { V.course = T.c; V.openCh = null; T.line = null; return setView('course'); }
    if (a === 'hint' && T.ply < T.line.moves.length && !T.busy && chessAt(T.ply).turn() === myColor()) {
      T.errs++; T.hint = true; T.view = null;
      T.msg = `Podpowiedź: <b>${esc(T.line.moves[T.ply].san)}</b>`; T.mood = 'bad';
      renderSessionBits(); sessionBoard();
    }
  };
}
function renderSessionBits() {
  if (!$('deb-box') || !T.line) return;
  const l = T.line, idx = T.lines.indexOf(l);
  $('deb-s-count').textContent = T.kind === 'learn' ? `Wariant ${idx + 1} z ${T.lines.length}` : `Drill ${Math.min(T.qi + 1, T.queue.length)} z ${T.queue.length}`;
  $('deb-segs').innerHTML = T.lines.map((x) => {
    const st = T.state[x.id];
    const w = x === l && st !== 'ok' && st !== 'fail' ? (T.ply / l.moves.length) * 100 : st === 'ok' || st === 'fail' ? 100 : 0;
    return `<div class="deb-seg ${st || ''} ${x === l ? 'now' : ''}"><div style="width:${w}%"></div></div>`;
  }).join('');
  $('deb-s-ctx').innerHTML = `<b>${esc(T.c.name)}</b> · ${esc(l.chapter.name)} · <span class="deb-mono">${esc(l.name)}</span>`;
  const box = $('deb-box');
  box.className = `deb-box k-${T.kind} ${T.mood || ''}`;
  box.innerHTML = T.msg || '<p class="muted">…</p>';
  const start = l.start || START, fullStart = +start.split(' ')[5] || 1, bf = start.split(' ')[1] === 'b';
  const shown = T.view ?? T.ply;
  $('deb-s-moves').innerHTML = l.moves.slice(0, T.ply).map((m, i) => {
    const p = i + (bf ? 1 : 0), no = fullStart + Math.floor(p / 2);
    return `${p % 2 === 0 ? `<span class="deb-no">${no}.</span>` : i === 0 ? `<span class="deb-no">${no}…</span>` : ''}<span class="deb-mv ${i + 1 === shown ? 'cur' : ''}" data-ply="${i + 1}">${esc(m.san)}</span>`;
  }).join(' ') || '<span class="muted">Ruchy pojawią się tutaj.</span>';
  const nv = $('deb-body').querySelectorAll('[data-nav]');
  nv.forEach((b) => { b.disabled = (b.dataset.nav === 'first' || b.dataset.nav === 'prev') ? shown === 0 : shown >= T.ply; });
}
function resumeSession() { renderSession(); renderSessionBits(); sessionBoard(); }

// ------------------------------------------------------------------ start
export function init(api) {
  A = api;
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = 'debiutusti/debiutusti.css';
  document.head.appendChild(link);
  // przycisk w menu i zakładka
  const nav = document.querySelector('.sidebar .tabs');
  const btn = document.createElement('button');
  btn.dataset.tab = 'debiutusti';
  btn.innerHTML = `<span class="ni" style="--c:#c792ff">${A.icon ? A.icon('study', 20) : '♞'}</span><em>Debiutusti</em>`;
  btn.title = 'Debiutusti – kursy debiutów (tylko lokalnie)';
  nav.insertBefore(btn, nav.querySelector('[data-tab="train"]'));
  const tab = document.createElement('div');
  tab.className = 'tab'; tab.id = 'tab-debiutusti'; tab.hidden = true;
  tab.innerHTML = '<div id="deb-body" class="deb"></div>';
  document.querySelector('.tab-body').appendChild(tab);
  window.addEventListener('tabshown', (e) => {
    if (e.detail !== 'debiutusti') return;
    $('page-title').textContent = 'Debiutusti';
    if (V.view === 'session' && T.line) resumeSession();
    else if (V.view === 'record') renderRecord();
    else render();
  });
}
