import { Chessground } from './lib/chessground.js';

const ET = globalThis.ET;
const { Chess, fkey, START, START_KEY, tryMove, uciOf, moveNumText, plyOfFen, esc, isMyTurn, addEdge,
  prune, repCounts, newRep, importPgn, exportPgn, analyzeGame } = ET;

/* ================= Grundlagen ================= */
const $ = s => document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function askConfirm(text, okLabel = 'Löschen') {
  return new Promise(resolve => {
    const d = $('#confirmDialog');
    $('#confirmText').textContent = text; $('#confirmOk').textContent = okLabel;
    d.returnValue = '';
    d.onclose = () => resolve(d.returnValue === 'ok');
    d.showModal();
  });
}
function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ================= Speicher ================= */
let DB = await ET.loadDB();
function save() { ET.saveDB(DB).catch(e => toast('Speichern fehlgeschlagen: ' + e.message)); }
const S = () => DB.settings;
const rep = () => DB.reps.find(r => r.id === DB.active) || DB.reps[0];
// Änderungen aus dem Lichess-Panel übernehmen
ET.onExternalChange(nv => {
  const active = DB.active; DB = nv;
  if (DB.reps.find(r => r.id === active)) DB.active = active;
  renderRepSelect();
  if (!training.active() && tab !== 'settings') renderTab();
});

/* ================= Brett ================= */
let orientationFlip = false;
const myColorName = () => (training.color() || rep().color) === 'w' ? 'white' : 'black';
const orientation = () => orientationFlip ? (myColorName() === 'white' ? 'black' : 'white') : myColorName();
function destsOf(chess) {
  const d = new Map();
  for (const m of chess.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
  return d;
}
const cg = Chessground($('#board'), {
  fen: START, orientation: 'white', coordinates: true,
  animation: { enabled: true, duration: 180 },
  highlight: { lastMove: true, check: true },
  movable: { free: false, color: 'white', showDests: true, events: { after: (o, d) => onUserMove(o, d) } },
  premovable: { enabled: false },
  drawable: { enabled: true, visible: true },
});
window.addEventListener('resize', () => document.body.dispatchEvent(new Event('chessground.resize')));
// Chessground merkt sich die Brettposition und misst nur bei Größenänderung oder Scrollen neu. Verschiebt sich das Brett
// bei gleicher Größe (Trainingsstart auf dem iPhone), träfen Tipper sonst falsche Felder: vor jeder Berührung neu messen.
for (const type of ['touchstart', 'mousedown']) $('#board').addEventListener(type, () => cg.state.dom.bounds.clear(), { capture: true, passive: true });
const styles = globalThis.mountStyles?.($('#styles'), { settings: S, save, cg });
let boardFen = START;
function setBoard(fen, { movable = 'both', lastMove, shapes = [] } = {}) {
  boardFen = fen;
  const c = new Chess(fen);
  const turn = c.turn() === 'w' ? 'white' : 'black';
  const canMove = movable === 'both' || movable === turn;
  cg.set({
    fen, orientation: orientation(), turnColor: turn, check: c.inCheck() ? turn : false,
    lastMove: lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : undefined,
    movable: { color: canMove ? turn : undefined, dests: canMove ? destsOf(c) : new Map() },
  });
  cg.setAutoShapes(shapes);
}
// Umwandlungsauswahl wie auf Lichess: Dame, Springer, Turm, Läufer in der Linie des Zielfelds
function choosePromotion(dest, color) {
  return new Promise(resolve => {
    const el = $('#promo');
    const white = cg.state.orientation === 'white';
    const f = dest.charCodeAt(0) - 97, r = +dest[1] - 1;
    const col = white ? f : 7 - f, row = white ? 7 - r : r, dir = row === 0 ? 1 : -1;
    el.innerHTML = [['q', 'queen'], ['n', 'knight'], ['r', 'rook'], ['b', 'bishop']].map(([p, name], i) =>
      `<div class="pp" data-p="${p}" title="${{ q: 'Dame', n: 'Springer', r: 'Turm', b: 'Läufer' }[p]}" style="left:${col * 12.5}%;top:${(row + dir * i) * 12.5}%"><piece class="${name} ${color}"></piece></div>`).join('');
    el.classList.remove('hidden');
    const done = p => { el.classList.add('hidden'); el.innerHTML = ''; el.onclick = null; document.removeEventListener('keydown', key, true); resolve(p); };
    const key = e => {
      const k = e.key.toLowerCase();
      if (k === 'escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if ('qnrbdstl'.includes(k) && k.length === 1) { e.preventDefault(); e.stopPropagation(); done({ d: 'q', s: 'n', t: 'r', l: 'b' }[k] || k); }
    };
    el.onclick = e => { const pp = e.target.closest('.pp'); done(pp ? pp.dataset.p : null); };
    document.addEventListener('keydown', key, true);
  });
}
async function onUserMove(orig, dest) {
  const c = new Chess(boardFen);
  const cands = c.moves({ verbose: true }).filter(m => m.from === orig && m.to === dest);
  if (!cands.length) { setBoard(boardFen); return; }
  let m = cands[0];
  if (cands.length > 1) {
    const fenBefore = boardFen;
    const p = await choosePromotion(dest, c.turn() === 'w' ? 'white' : 'black');
    if (boardFen !== fenBefore) return;
    m = p && cands.find(x => x.promotion === p);
    if (!m) { setBoard(boardFen); return; }
  }
  if (training.active()) training.onMove(m); else if (tab !== 'train' && tab !== 'courses') playBuild(uciOf(m));
}

/* ================= Tabs & Repertoire-Auswahl ================= */
let tab = 'build';
function showTab(t) {
  tab = t;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  for (const s of ['build', 'tree', 'train', 'courses', 'games', 'settings']) $('#tab-' + s).classList.toggle('hidden', s !== t);
  $('#buildControls').classList.toggle('hidden', t === 'train' || t === 'courses');
  $('#trainControls').classList.toggle('hidden', !(t === 'train' && training.active()));
  if (t !== 'train') training.stop(true);
  if (t === 'train' || t === 'courses') engine?.show(null);
  renderTab();
  if (t === 'settings') renderSettings();
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

function renderRepSelect() {
  $('#repSelect').innerHTML = DB.reps.map(r => `<option value="${r.id}" ${r.id === DB.active ? 'selected' : ''}>${esc(r.name)} (${r.color === 'w' ? 'Weiß' : 'Schwarz'})</option>`).join('');
  const due = DB.reps.reduce((a, r) => a + repCounts(r, S()).due, 0);
  const b = $('#dueBadge'); b.textContent = due; b.classList.toggle('hidden', !due);
  const cd = training.dueCourses(), cb = $('#courseBadge'); cb.textContent = cd; cb.classList.toggle('hidden', !cd);
}
$('#repSelect').onchange = e => { DB.active = e.target.value; save(); B.path = []; B.cursor = 0; orientationFlip = false; training.stop(true); refreshAll(); };
function repDialog(title, name, color, cb) {
  $('#repDialogTitle').textContent = title; $('#repName').value = name; $('#repColor').value = color;
  const d = $('#repDialog'); d.returnValue = ''; d.showModal();
  d.onclose = () => { if (d.returnValue === 'ok' && $('#repName').value.trim()) cb($('#repName').value.trim(), $('#repColor').value); };
}
$('#repNew').onclick = () => repDialog('Neues Repertoire', '', 'w', (n, c) => { const r = newRep(n, c); DB.reps.push(r); DB.active = r.id; B.path = []; B.cursor = 0; save(); refreshAll(); });
$('#repRename').onclick = () => repDialog('Repertoire bearbeiten', rep().name, rep().color, (n, c) => {
  const r = rep(); r.name = n;
  if (c !== r.color) { r.color = c; ET.rebuildCards(r); }
  save(); refreshAll();
});
$('#repDelete').onclick = async () => {
  const old = rep();
  if (!await askConfirm(`Repertoire „${old.name}“ mit allen Zügen und dem Lernfortschritt löschen? Das kann nicht rückgängig gemacht werden.`)) return;
  training.stop(true);
  DB.reps = DB.reps.filter(r => r.id !== old.id);
  if (!DB.reps.length) DB.reps.push(newRep(old.color === 'w' ? 'Weiß-Repertoire' : 'Schwarz-Repertoire', old.color));
  DB.active = DB.reps[0].id; B.path = []; B.cursor = 0; save(); refreshAll();
  toast(`„${old.name}“ gelöscht`);
};
function renderTab() { if (tab === 'train') training.render(); else if (tab === 'courses') training.renderCourses(); else renderBuild(); }
function refreshAll() { renderRepSelect(); renderTab(); }

/* ================= Repertoire-Editor ================= */
const B = { path: [], cursor: 0 };
const curFen = () => B.cursor ? B.path[B.cursor - 1].fen : START;
function playBuild(uci) {
  const c = new Chess(curFen()); const mv = tryMove(c, uci);
  if (!mv) { setBoard(curFen()); return; }
  uci = uciOf(mv);
  if (B.path[B.cursor] && B.path[B.cursor].uci === uci) B.cursor++;
  else { B.path = B.path.slice(0, B.cursor); B.path.push({ uci, san: mv.san, fen: c.fen() }); B.cursor++; }
  if ($('#editMode').checked) { addPathToRep(B.cursor); save(); renderRepSelect(); }
  renderBuild();
}
const addPathToRep = upto => ET.addLine(rep(), B.path.slice(0, upto));
function setBuildPath(moves, cursor) { B.path = moves; B.cursor = cursor ?? moves.length; }
function goTo(i) { B.cursor = Math.max(0, Math.min(B.path.length, i)); renderBuild(); }
$('#navStart').onclick = () => goTo(0);
$('#navBack').onclick = () => goTo(B.cursor - 1);
$('#navFwd').onclick = () => {
  if (B.cursor < B.path.length) return goTo(B.cursor + 1);
  const n = rep().nodes[fkey(curFen())]; const first = n && Object.keys(n.moves)[0];
  if (first) playBuild(first);
};
$('#navEnd').onclick = () => goTo(B.path.length);
$('#flip').onclick = () => { orientationFlip = !orientationFlip; renderBuild(); };
document.addEventListener('keydown', e => {
  if ((tab !== 'build' && tab !== 'tree') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.key === 'ArrowLeft') { $('#navBack').click(); e.preventDefault(); }
  if (e.key === 'ArrowRight') { $('#navFwd').click(); e.preventDefault(); }
  if (e.key === 'Home') { $('#navStart').click(); e.preventDefault(); }
  if (e.key === 'End') { $('#navEnd').click(); e.preventDefault(); }
  if (e.key === 'f') $('#flip').click();
});
$('#addLine').onclick = () => { const n = addPathToRep(B.cursor); save(); renderRepSelect(); renderBuild(); toast(n ? `${n} Zug/Züge hinzugefügt` : 'Linie ist bereits im Repertoire'); };
$('#trainHere').onclick = () => { showTab('train'); training.startRep('all', fkey(curFen())); };

function renderBuild() {
  styles?.apply();
  const r = rep(); const fen = curFen(); const key = fkey(fen); const n = r.nodes[key];
  const myTurn = isMyTurn(r, key);
  const shapes = n ? Object.keys(n.moves).map(u => ({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: myTurn ? 'green' : 'blue' })) : [];
  setBoard(fen, { movable: 'both', lastMove: B.cursor ? B.path[B.cursor - 1].uci : null, shapes });

  let fenWalk = START; const parts = [];
  B.path.forEach((m, i) => {
    const nn = r.nodes[fkey(fenWalk)]; const inRep = !!(nn && nn.moves[m.uci]);
    parts.push(`<span class="mv ${i + 1 === B.cursor ? 'cur' : ''} ${inRep ? '' : 'out'}" data-i="${i + 1}">${esc(moveNumText(i, m.san, i === 0))}</span>`);
    fenWalk = m.fen;
  });
  $('#pathLine').innerHTML = `<span class="mv ${B.cursor === 0 ? 'cur' : ''}" data-i="0">Grundstellung</span> ` + parts.join(' ');
  $('#pathLine').querySelectorAll('.mv').forEach(s => s.onclick = () => goTo(+s.dataset.i));

  const moves = n ? Object.entries(n.moves) : [];
  const ply = plyOfFen(fen);
  let html = '';
  if (moves.length) {
    html += moves.map(([u, m]) => `<span class="chip ${myTurn ? 'mine' : ''}"><span style="cursor:pointer" data-play="${u}">${esc(moveNumText(ply, m.san, true))}</span><button title="Zug (und alles danach) löschen" data-del="${u}">✕</button></span>`).join('');
    if (myTurn && moves.length > 1) html += `<div class="muted" style="font-size:12px;margin-top:4px">Mehrere eigene Züge – im Training wird jeder davon als richtig gewertet.</div>`;
    const card = r.cards[key];
    if (card && myTurn) html += `<div class="muted" style="font-size:12px;margin-top:6px">Lernstand: ${card.state === 'new' ? 'neu' : `Stufe ${ET.level(card)} von 8, ${card.reps}× richtig, ${card.lapses}× falsch, fällig ${card.due <= Date.now() ? 'jetzt' : new Date(card.due).toLocaleDateString('de-DE')}`}</div>`;
  } else {
    html = myTurn
      ? `<div class="muted">Du bist am Zug – spiele deinen Repertoire-Zug auf dem Brett${$('#editMode').checked ? '' : ' und klicke „Aktuelle Linie hinzufügen“'}.</div>`
      : `<div class="muted">Gegner am Zug – spiele die gegnerischen Züge, auf die du dich vorbereiten willst.</div>`;
  }
  $('#repMoves').innerHTML = html;
  $('#repMoves').querySelectorAll('[data-play]').forEach(e => e.onclick = () => playBuild(e.dataset.play));
  $('#repMoves').querySelectorAll('[data-del]').forEach(e => e.onclick = async () => {
    const u = e.dataset.del; if (!await askConfirm(`${n.moves[u].san} und alle Folgezüge aus dem Repertoire löschen?`)) return;
    delete n.moves[u]; prune(r); save(); renderRepSelect(); renderBuild();
  });

  renderRepStats();
  loadExplorer(fen);
  engine?.show(tab === 'build' ? fen : null);
  if (tab === 'tree') renderTree();
}
function renderRepStats() {
  const c = repCounts(rep(), S()); const max = ET.maxTrainMove(S());
  $('#repStats').innerHTML = [
    [c.mine, 'eigene Züge'], [c.moves - c.mine, 'Gegnerzüge'], [c.due, 'fällig'], [c.fresh, 'noch nicht gelernt'], [c.learned, 'gelernt'],
    ...(c.beyond ? [[c.beyond, `hinter Zug ${max} (nicht im Training)`]] : []),
  ].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
  if ($('#linesList').closest('details').open) renderLines();
}
$('#linesList').closest('details').addEventListener('toggle', e => { if (e.target.open) renderLines(); });
function renderLines() {
  const r = rep(); const lines = []; const seen = new Set();
  (function walk(fen, acc) {
    if (lines.length >= 400) return;
    const k = fkey(fen); const n = r.nodes[k];
    const ms = n ? Object.entries(n.moves) : [];
    if (!ms.length || seen.has(k)) { if (acc.length) lines.push(acc); return; }
    seen.add(k);
    for (const [u, m] of ms) { const c = new Chess(fen); if (tryMove(c, u)) walk(c.fen(), [...acc, { uci: u, san: m.san, fen: c.fen() }]); }
  })(START, []);
  $('#linesList').innerHTML = lines.length
    ? lines.map((l, i) => `<div data-i="${i}">${esc(l.map((m, j) => moveNumText(j, m.san)).join(' '))}</div>`).join('') + (lines.length >= 400 ? '<p class="muted">… (gekürzt)</p>' : '')
    : '<span class="muted">Noch keine Linien.</span>';
  $('#linesList').querySelectorAll('[data-i]').forEach(d => d.onclick = () => { setBuildPath(lines[+d.dataset.i]); renderBuild(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
}

/* ================= Lichess Opening Explorer ================= */
const engine = globalThis.mountEngine?.($('#engine'), { Chess, tryMove, moveNumText, plyOfFen, onPlay: playBuild });
const exCache = new Map(); let exReq = 0;
$('#exDb').value = S().db;
const setDb = v => { S().db = v; save(); $('#exDb').value = v; $('#treeDb').value = v; loadExplorer(curFen()); if (tab === 'tree') renderTree(); };
$('#exDb').onchange = e => setDb(e.target.value);
function explorerUrl(fen) {
  const masters = S().db === 'masters';
  const p = new URLSearchParams({ fen, moves: '15', topGames: '0', recentGames: '0' });
  if (!masters) { p.set('variant', 'standard'); p.set('speeds', S().speeds.join(',')); p.set('ratings', S().ratings.join(',')); }
  return `https://explorer.lichess.ovh/${masters ? 'masters' : 'lichess'}?${p}`;
}
const exPending = new Map();
async function getExplorer(fen) {
  if (!S().token) throw new Error('NOTOKEN');
  const url = explorerUrl(fen);
  if (exCache.has(url)) return exCache.get(url);
  if (exPending.has(url)) return exPending.get(url);
  const pr = (async () => {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + S().token } });
    if (res.status === 401) throw new Error('Token ungültig oder abgelaufen (401).');
    if (res.status === 429) throw new Error('Zu viele Anfragen – kurz warten (429).');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json(); exCache.set(url, d); return d;
  })();
  exPending.set(url, pr);
  try { return await pr; } finally { exPending.delete(url); }
}
const tokenHint = () => `<span class="muted">Für Explorer-Statistiken bitte unter <a href="#" class="goSet">Einstellungen</a> einen Lichess-Token eintragen.</span>`;
document.addEventListener('click', e => { if (e.target.classList?.contains('goSet')) { e.preventDefault(); showTab('settings'); } });
async function loadExplorer(fen) {
  const id = ++exReq; const el = $('#explorer');
  if (!S().token) { el.innerHTML = tokenHint(); $('#openingName').textContent = ''; return; }
  let data;
  if (!exCache.has(explorerUrl(fen))) el.innerHTML = '<span class="muted">Lade…</span>';
  try { data = await getExplorer(fen); }
  catch (e) { if (id === exReq) el.innerHTML = `<span style="color:var(--bad)">Explorer-Fehler: ${esc(e.message)}</span>`; return; }
  if (id !== exReq) return;
  $('#openingName').textContent = data.opening ? `· ${data.opening.eco} ${data.opening.name}` : '';
  const r = rep(); const n = r.nodes[fkey(fen)]; const total = data.white + data.draws + data.black;
  if (!data.moves.length) { el.innerHTML = '<span class="muted">Keine Partien in dieser Stellung.</span>'; return; }
  const myTurn = isMyTurn(r, fkey(fen)); const ply = plyOfFen(fen);
  const rows = data.moves.map(m => {
    const c = new Chess(fen); const mv = tryMove(c, m.san); if (!mv) return '';
    const u = uciOf(mv); const g = m.white + m.draws + m.black; const share = total ? g / total * 100 : 0;
    const inRep = n && n.moves[u];
    const pw = g ? m.white / g * 100 : 0, pd = g ? m.draws / g * 100 : 0, pb = 100 - pw - pd;
    const gap = !myTurn && !inRep && n && Object.keys(n.moves).length && share >= 5;
    return `<tr class="click" data-u="${u}"><td><b>${esc(moveNumText(ply, m.san, true))}</b> ${inRep ? '✅' : gap ? '<span title="Häufige Antwort, nicht vorbereitet" style="color:var(--warn)">⚠</span>' : ''}</td>
      <td>${share.toFixed(0)}%</td><td class="muted">${g.toLocaleString('de-DE')}</td>
      <td><div class="bar"><div class="bw" style="width:${pw}%">${pw >= 12 ? pw.toFixed(0) + '%' : ''}</div><div class="bd" style="width:${pd}%">${pd >= 12 ? pd.toFixed(0) + '%' : ''}</div><div class="bb" style="width:${pb}%">${pb >= 12 ? pb.toFixed(0) + '%' : ''}</div></div></td></tr>`;
  }).join('');
  el.innerHTML = `<table><thead><tr><th>Zug</th><th>Anteil</th><th>Partien</th><th>Weiß / Remis / Schwarz</th></tr></thead><tbody>${rows}</tbody></table>`;
  el.querySelectorAll('tr[data-u]').forEach(tr => tr.onclick = () => playBuild(tr.dataset.u));
}

/* ================= Eröffnungsbaum ================= */
const TR = { root: null, key: '', ids: new Map(), seq: 0, autoRunning: false };
$('#treeDb').value = S().db;
$('#treeDb').onchange = e => setDb(e.target.value);
$('#treeMin').onchange = () => renderTree();
const treeDataKey = () => [S().db, S().speeds.join(), S().ratings.join(), S().token ? 1 : 0].join('|');
function mkTreeNode(fen, path, mv, stats) {
  const n = { id: ++TR.seq, fen, path, mv, stats, children: null, open: false, loading: false, err: null, total: 0 };
  TR.ids.set(n.id, n); return n;
}
function resetTree(path) {
  TR.ids.clear(); TR.key = treeDataKey();
  const fen = path.length ? path[path.length - 1].fen : START;
  TR.root = mkTreeNode(fen, path.slice(), null, null);
  expandTree(TR.root);
}
async function expandTree(n, quiet) {
  if (n.children) { n.open = true; if (!quiet) renderTree(); return; }
  n.loading = true; n.err = null; if (!quiet) renderTree();
  try {
    const d = await getExplorer(n.fen);
    n.total = d.white + d.draws + d.black; n.opening = d.opening;
    n.children = d.moves.map(m => {
      const c = new Chess(n.fen); const mv = tryMove(c, m.san); if (!mv) return null;
      return mkTreeNode(c.fen(), [...n.path, { uci: uciOf(mv), san: mv.san, fen: c.fen() }], mv, m);
    }).filter(Boolean);
    n.open = true;
  } catch (e) { n.err = e.message === 'NOTOKEN' ? 'Kein Lichess-Token eingetragen.' : e.message; }
  n.loading = false;
  if (!quiet) renderTree();
}
function renderTree() {
  const el = $('#treeView');
  if (!S().token) { el.innerHTML = `<div class="trow msg">${tokenHint()}</div>`; $('#treeOpening').textContent = ''; return; }
  if (!TR.root || TR.key !== treeDataKey()) { resetTree(TR.root ? TR.root.path : []); return; }
  const r = rep(); const min = +$('#treeMin').value; const curK = fkey(curFen());
  const rows = [];
  const rootTxt = TR.root.path.length ? TR.root.path.map((m, i) => moveNumText(i, m.san, i === 0)).join(' ') : 'Grundstellung';
  rows.push(`<div class="trow ${fkey(TR.root.fen) === curK && TR.root.path.length === B.cursor ? 'cur' : ''}"><div class="mvcell"><span class="tog" data-tog="${TR.root.id}">${TR.root.open ? '▾' : '▸'}</span><span class="san" data-go="${TR.root.id}">${esc(rootTxt)}</span></div><div></div><div class="muted">${TR.root.total ? TR.root.total.toLocaleString('de-DE') : ''}</div><div></div><div></div></div>`);
  (function walk(n, depth) {
    if (n.loading) rows.push(`<div class="trow msg" style="padding-left:${depth * 16 + 26}px">Lade…</div>`);
    if (n.err) rows.push(`<div class="trow msg" style="padding-left:${depth * 16 + 26}px;color:var(--bad)">Fehler: ${esc(n.err)}</div>`);
    if (!n.open || !n.children) return;
    const pk = fkey(n.fen); const rn = r.nodes[pk]; const myTurn = isMyTurn(r, pk);
    const hasRep = rn && Object.keys(rn.moves).length;
    if (!n.children.length) rows.push(`<div class="trow msg" style="padding-left:${depth * 16 + 26}px">Keine Partien.</div>`);
    let hidden = 0;
    for (const ch of n.children) {
      const m = ch.stats; const g = m.white + m.draws + m.black; const share = n.total ? g / n.total * 100 : 0;
      const u = uciOf(ch.mv); const inRep = !!(rn && rn.moves[u]);
      if (share < min && !inRep) { hidden++; continue; }
      const gap = !myTurn && hasRep && !inRep && share >= 5;
      const pw = g ? m.white / g * 100 : 0, pd = g ? m.draws / g * 100 : 0, pb = 100 - pw - pd;
      const isCur = fkey(ch.fen) === curK && ch.path.length === B.cursor;
      const tog = ch.loading ? '…' : ch.open ? '▾' : (ch.children && !ch.children.length ? '·' : '▸');
      rows.push(`<div class="trow ${isCur ? 'cur' : ''}">
        <div class="mvcell" style="padding-left:${depth * 16}px"><span class="tog" data-tog="${ch.id}">${tog}</span><span class="san" data-go="${ch.id}">${esc(moveNumText(ch.path.length - 1, ch.mv.san, true))}</span>${inRep ? ' ✅' : gap ? ' <span title="Häufige Antwort, nicht vorbereitet" style="color:var(--warn)">⚠</span>' : ''}</div>
        <div>${share.toFixed(share < 10 ? 1 : 0)}%</div>
        <div class="muted">${g.toLocaleString('de-DE')}</div>
        <div class="bar"><div class="bw" style="width:${pw}%">${pw >= 15 ? pw.toFixed(0) + '%' : ''}</div><div class="bd" style="width:${pd}%">${pd >= 15 ? pd.toFixed(0) + '%' : ''}</div><div class="bb" style="width:${pb}%">${pb >= 15 ? pb.toFixed(0) + '%' : ''}</div></div>
        <div>${inRep ? '' : `<button class="add" title="Linie bis hier ins Repertoire übernehmen" data-add="${ch.id}">＋</button>`}</div></div>`);
      walk(ch, depth + 1);
    }
    if (hidden) rows.push(`<div class="trow msg" style="padding-left:${depth * 16 + 26}px">${hidden} seltene(r) Zug/Züge unter ${min} % ausgeblendet</div>`);
  })(TR.root, 0);
  el.innerHTML = rows.join('');
  const op = TR.root.opening; $('#treeOpening').textContent = op ? `· ${op.eco} ${op.name}` : '';
  el.querySelectorAll('[data-tog]').forEach(s => s.onclick = () => {
    const n = TR.ids.get(+s.dataset.tog); if (!n || n.loading) return;
    if (n.open) { n.open = false; renderTree(); } else expandTree(n);
  });
  el.querySelectorAll('[data-go]').forEach(s => s.onclick = () => {
    const n = TR.ids.get(+s.dataset.go); if (!n) return;
    setBuildPath(n.path.slice()); renderBuild();
    if (!n.open && !n.loading) expandTree(n);
  });
  el.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
    const n = TR.ids.get(+b.dataset.add); if (!n) return;
    setBuildPath(n.path.slice()); const k = addPathToRep(n.path.length); save(); renderRepSelect(); renderBuild();
    toast(k ? `${k} Zug/Züge ins Repertoire übernommen` : 'Schon im Repertoire');
  });
}
$('#treeFromStart').onclick = () => resetTree([]);
$('#treeFromHere').onclick = () => resetTree(B.path.slice(0, B.cursor));
$('#treeCollapse').onclick = () => { for (const n of TR.ids.values()) n.open = false; if (TR.root) TR.root.open = true; renderTree(); };
$('#treeAuto').onclick = async () => {
  if (TR.autoRunning || !TR.root) return; TR.autoRunning = true;
  const btn = $('#treeAuto'); btn.disabled = true;
  const MAX_REQ = 25, MAX_DEPTH = 5, MIN_SHARE = 12; let req = 0;
  try {
    let level = [TR.root];
    for (let d = 0; d < MAX_DEPTH && level.length && req < MAX_REQ; d++) {
      const next = [];
      for (const n of level) {
        if (req >= MAX_REQ) break;
        if (!n.children) { if (!exCache.has(explorerUrl(n.fen))) { req++; await sleep(120); } await expandTree(n, true); }
        n.open = true;
        if (n.err) break;
        for (const ch of n.children || []) { const g = ch.stats.white + ch.stats.draws + ch.stats.black; if (n.total && g / n.total * 100 >= MIN_SHARE) next.push(ch); }
        btn.textContent = `Lade… (${req})`; renderTree();
      }
      level = next;
    }
  } finally { TR.autoRunning = false; btn.disabled = false; btn.textContent = 'Hauptlinien aufklappen'; renderTree(); }
};

/* ================= PGN Import / Export ================= */
function afterImport(res) {
  save(); renderRepSelect(); renderBuild();
  toast(`${res.added} neue Züge aus ${res.games} Partie(n)/Kapitel(n) importiert` + (res.skipped ? `, ${res.skipped} mit eigener Startstellung übersprungen` : '') + (res.bad ? `, ${res.bad} ungültige Züge ignoriert` : ''), 5000);
}
$('#pgnImport').onclick = () => { const t = $('#pgnIn').value.trim(); if (!t) return; afterImport(importPgn(rep(), t)); $('#pgnIn').value = ''; };
$('#pgnFileBtn').onclick = () => $('#pgnFile').click();
$('#pgnFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; afterImport(importPgn(rep(), await f.text())); e.target.value = ''; };
$('#studyImport').onclick = async () => {
  const m = $('#studyUrl').value.match(/study\/([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/);
  if (!m) return toast('Keine gültige Lichess-Studien-URL.');
  const url = m[2] ? `https://lichess.org/api/study/${m[1]}/${m[2]}.pgn` : `https://lichess.org/api/study/${m[1]}.pgn`;
  try {
    const res = await fetch(url, { headers: S().token ? { Authorization: 'Bearer ' + S().token } : {} });
    if (!res.ok) throw new Error(res.status === 404 || res.status === 403 ? 'Studie nicht gefunden oder privat' : 'HTTP ' + res.status);
    afterImport(importPgn(rep(), await res.text()));
  } catch (e) { toast('Import fehlgeschlagen: ' + e.message, 5000); }
};
$('#pgnExport').onclick = () => download(rep().name.replace(/[^\wäöüÄÖÜß-]+/g, '_') + '.pgn', exportPgn(rep()));
$('#pgnCopy').onclick = async () => { try { await navigator.clipboard.writeText(exportPgn(rep())); toast('PGN kopiert'); } catch { toast('Kopieren nicht möglich'); } };

/* ================= Training und Kurse (training.js) ================= */
const training = globalThis.mountTraining({ db: () => DB, rep, save, setBoard, toast, askConfirm, showTab, tab: () => tab, changed: renderRepSelect });

/* ================= Partien-Check ================= */
$('#lUser').value = S().user || '';
$('#checkGames').onclick = async () => {
  const user = $('#lUser').value.trim(); if (!user) return toast('Benutzername eingeben');
  S().user = user; save();
  const out = $('#gameResults'); out.innerHTML = '<div class="panel muted">Lade Partien von Lichess…</div>';
  const p = new URLSearchParams({ max: $('#lMax').value, moves: 'true', clocks: 'false', evals: 'false', opening: 'true' });
  if ($('#lPerf').value) p.set('perfType', $('#lPerf').value);
  let games = [];
  try {
    const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${p}`, { headers: Object.assign({ Accept: 'application/x-ndjson' }, S().token ? { Authorization: 'Bearer ' + S().token } : {}) });
    if (res.status === 404) throw new Error('Benutzer nicht gefunden');
    if (res.status === 429) throw new Error('Zu viele Anfragen – bitte eine Minute warten');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    games = (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch (e) { out.innerHTML = `<div class="panel" style="color:var(--bad)">Fehler: ${esc(e.message)}</div>`; return; }
  const uid = user.toLowerCase(); const results = [];
  for (const g of games) {
    if (g.variant !== 'standard' || g.initialFen || !g.moves) continue;
    const color = g.players.white.user?.id === uid ? 'w' : g.players.black.user?.id === uid ? 'b' : null; if (!color) continue;
    const reps = DB.reps.filter(r => r.color === color); if (!reps.length) continue;
    const sans = g.moves.split(' ');
    let best = null;
    for (const r of reps) { const a = analyzeGame(r, sans); a.rep = r; if (!best || a.depth > best.depth) best = a; }
    const opp = color === 'w' ? g.players.black : g.players.white;
    results.push({ g, color, sans, a: best, opp: opp.user?.name || 'Anonym', oppRating: opp.rating });
  }
  renderGameResults(results, games.length);
};
function renderGameResults(results, total) {
  const out = $('#gameResults'); const hide = $('#hideOk').checked;
  const dev = results.filter(x => x.a.type === 'dev').length, gap = results.filter(x => x.a.type === 'gap').length;
  let html = `<div class="panel"><div class="stats"><div class="stat"><b>${results.length}</b><span>Partien mit passendem Repertoire</span></div><div class="stat"><b style="color:#ff6b6b">${dev}</b><span>eigene Abweichungen</span></div><div class="stat"><b style="color:var(--warn)">${gap}</b><span>unvorbereitete Gegnerzüge</span></div></div>${results.length < total ? `<p class="muted" style="font-size:12px">${total - results.length} Partie(n) ohne passendes Repertoire (Farbe) oder mit Sonderstartstellung ignoriert.</p>` : ''}</div>`;
  results.forEach((x, i) => {
    if (hide && x.a.type === 'end') return;
    const a = x.a; const plyTxt = a.played ? moveNumText(a.ply, a.played, true) : '';
    const exp = a.expected ? a.expected.map(s => moveNumText(a.ply, s, true)).join(', ') : '';
    const head = `<a href="https://lichess.org/${x.g.id}${x.color === 'b' ? '/black' : ''}#${a.ply + 1}" target="_blank" rel="noopener">vs. ${esc(x.opp)}${x.oppRating ? ' (' + x.oppRating + ')' : ''}</a> <span class="muted">· ${esc(x.g.opening?.name || '')} · ${esc(a.rep.name)} · ${new Date(x.g.createdAt).toLocaleDateString('de-DE')}</span>`;
    let body = '';
    if (a.type === 'dev') body = `<b style="color:#ff6b6b">Abweichung:</b> Du hast <b>${esc(plyTxt)}</b> gespielt, im Repertoire steht <b>${esc(exp)}</b>.`;
    else if (a.type === 'gap') body = `<b style="color:var(--warn)">Nicht vorbereitet:</b> Gegner spielte <b>${esc(plyTxt)}</b> (vorbereitet: ${esc(exp)}).`;
    else if (a.ply === 0) body = `<span class="muted">Dein Repertoire „${esc(a.rep.name)}“ ist noch leer.</span>`;
    else body = `<b style="color:#8fc94a">Repertoire eingehalten</b> – Vorbereitung endete nach ${esc(x.sans.slice(0, a.ply).map((s, j) => moveNumText(j, s)).join(' '))}.`;
    html += `<div class="res ${a.type === 'end' ? 'ok' : a.type}">${head}<div style="margin-top:4px">${body}</div><div class="row">
      ${a.type !== 'end' ? `<button class="small" data-open="${i}">Im Editor öffnen</button>` : ''}
      ${a.type === 'dev' ? `<button class="small" data-due="${i}">Stellung als fällig markieren</button>` : ''}</div></div>`;
  });
  out.innerHTML = html;
  out.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
    const x = results[+b.dataset.open]; DB.active = x.a.rep.id; save(); renderRepSelect();
    const c = new Chess(); const path = [];
    for (const s of x.sans) { const mv = tryMove(c, s); if (!mv) break; path.push({ uci: uciOf(mv), san: mv.san, fen: c.fen() }); }
    setBuildPath(path, x.a.ply); orientationFlip = false; showTab('build');
  });
  out.querySelectorAll('[data-due]').forEach(b => b.onclick = () => {
    const x = results[+b.dataset.due]; const card = x.a.rep.cards[x.a.key];
    if (card) { card.due = Date.now(); if (card.state === 'review') { card.state = 'learning'; card.interval = 0; } save(); renderRepSelect(); toast('Stellung ist jetzt fällig'); b.disabled = true; }
  });
  $('#hideOk').onchange = () => renderGameResults(results, total);
}

/* ================= Einstellungen ================= */
const RATINGS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];
const SPEEDS = [['ultraBullet', 'UltraBullet'], ['bullet', 'Bullet'], ['blitz', 'Blitz'], ['rapid', 'Rapid'], ['classical', 'Klassisch'], ['correspondence', 'Fernschach']];
function renderSettings() {
  styles?.apply();
  $('#sToken').value = S().token;
  $('#sRatings').innerHTML = RATINGS.map(v => `<label style="display:flex;gap:4px;align-items:center;margin:0;color:var(--text)"><input type="checkbox" value="${v}" ${S().ratings.includes(v) ? 'checked' : ''}>${v === 2500 ? '2500+' : v}</label>`).join('');
  $('#sSpeeds').innerHTML = SPEEDS.map(([v, l]) => `<label style="display:flex;gap:4px;align-items:center;margin:0;color:var(--text)"><input type="checkbox" value="${v}" ${S().speeds.includes(v) ? 'checked' : ''}>${l}</label>`).join('');
  $('#sRatings').querySelectorAll('input').forEach(i => i.onchange = () => { S().ratings = [...$('#sRatings').querySelectorAll('input:checked')].map(x => +x.value); if (!S().ratings.length) S().ratings = [1600]; exCache.clear(); save(); });
  $('#sSpeeds').querySelectorAll('input').forEach(i => i.onchange = () => { S().speeds = [...$('#sSpeeds').querySelectorAll('input:checked')].map(x => x.value); if (!S().speeds.length) S().speeds = ['blitz']; exCache.clear(); save(); });
  $('#sNew').value = S().newPerSession;
  $('#sMaxMove').value = ET.maxTrainMove(S());
  renderStudy();
}
$('#sMaxMove').onchange = e => { S().maxTrainMove = Math.max(0, Math.min(200, Math.floor(+e.target.value) || 0)); e.target.value = S().maxTrainMove; save(); renderRepSelect(); };
$('#sTokenSave').onclick = () => { S().token = $('#sToken').value.trim(); exCache.clear(); save(); toast(S().token ? 'Token gespeichert' : 'Token entfernt'); };
$('#sNew').onchange = e => { S().newPerSession = Math.max(1, Math.min(100, +e.target.value || 10)); save(); };
$('#backupExport').onclick = () => download(`eroeffnungstrainer-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ ...DB, settings: { ...DB.settings, token: '' } }, null, 1), 'application/json');
$('#backupImport').onclick = () => $('#backupFile').click();
$('#backupFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text()); if (!Array.isArray(d.reps)) throw new Error('kein gültiges Backup');
    if (!await askConfirm('Backup importieren? Die Züge werden mit deinem aktuellen Repertoire zusammengeführt – nichts geht verloren.', 'Importieren')) { e.target.value = ''; return; }
    DB = ET.mergeDB(DB, d);
    await ET.saveDB(DB); location.reload();
  } catch (err) { toast('Fehler: ' + err.message); }
  e.target.value = '';
};
$('#resetSrs').onclick = async () => {
  if (!await askConfirm(`Lernfortschritt für „${rep().name}“ zurücksetzen? Alle Züge gelten danach wieder als neu.`, 'Zurücksetzen')) return;
  for (const c of Object.values(rep().cards)) Object.assign(c, ET.newCard());
  save(); renderRepSelect(); toast('Zurückgesetzt');
};

/* ================= Lichess-Studie (Synchronisierung) ================= */
const STUDY_KEY = ET.LS + '.study';
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : `vor ${Math.round(m / 1440)} Tag(en)`; };
async function studyState() { return (await chrome.storage.local.get(STUDY_KEY))[STUDY_KEY] || {}; }
async function renderStudy() {
  const st = await studyState(); const on = !!st.studyId;
  $('#studyOff').classList.toggle('hidden', on); $('#studyOn').classList.toggle('hidden', !on);
  if (on) $('#studyLink').onclick = () => chrome.tabs.create({ url: `https://lichess.org/study/${st.studyId}` });
  let html;
  if (!on) html = st.lastError ? `<span style="color:var(--bad);user-select:text">⚠ Verbinden fehlgeschlagen: ${esc(st.lastError)}</span>` : `<span class="muted">Nicht verbunden.</span>`;
  else if (st.busy) html = `⟳ Synchronisiere …`;
  else if (st.lastError) html = `<span style="color:var(--bad);user-select:text">⚠ ${esc(st.lastError)}</span>${st.lastSync ? ` <span class="muted">· zuletzt erfolgreich ${ago(st.lastSync)}</span>` : ''}`;
  else html = `<span style="color:var(--good)">✓ Verbunden</span> <span class="muted">· ${st.lastSync ? ago(st.lastSync) + ': ' + esc(st.lastResult || '') : 'noch nicht synchronisiert'}</span>`;
  $('#studyStatus').innerHTML = html;
}
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[STUDY_KEY] && tab === 'settings') renderStudy(); });
async function studyCall(msg, busyBtn) {
  if (busyBtn) busyBtn.disabled = true;
  try {
    const r = await chrome.runtime.sendMessage(msg);
    if (!r || r.ok === false) {
      const err = (r && r.error) || 'Keine Antwort von der Erweiterung.';
      if (r && r.tokenUrl) { if (await askConfirm(err + ' Jetzt die Lichess-Seite zum Erstellen öffnen?', 'Token erstellen')) window.open(r.tokenUrl, '_blank'); }
      else toast('⚠ ' + err, 6000);
    } else if (r.text) toast(r.text);
    return r;
  } finally { if (busyBtn) busyBtn.disabled = false; renderStudy(); }
}
$('#studyConnect').onclick = async e => {
  if (!S().token) { toast('Bitte zuerst oben einen Lichess-Token eintragen und speichern.', 5000); return; }
  const r = await studyCall({ type: 'studyConnect', url: $('#studyUrl').value.trim() }, e.currentTarget);
  if (r && r.ok !== false) toast(r.created ? 'Private Studie angelegt und verbunden' : 'Mit Studie verbunden – ' + (r.text || ''), 4000);
};
$('#studySyncNow').onclick = e => studyCall({ type: 'studySync' }, e.currentTarget);
$('#studyDisconnect').onclick = async () => {
  if (!await askConfirm('Verbindung zur Lichess-Studie trennen? Die Studie und dein lokales Repertoire bleiben erhalten, es wird nur nicht mehr abgeglichen.', 'Trennen')) return;
  await studyCall({ type: 'studyDisconnect' });
};
// Beim Öffnen der Trainer-Seite frischen Stand holen
studyState().then(st => { if (st.studyId) chrome.runtime.sendMessage({ type: 'studySync' }).catch(() => {}); });

/* ================= Start ================= */
// Deep-Link aus dem Lichess-Panel: trainer.html#tab=train
const hashTab = new URLSearchParams(location.hash.slice(1)).get('tab');
renderRepSelect();
if (hashTab && document.querySelector(`#tabs [data-tab="${hashTab}"]`)) showTab(hashTab); else renderBuild();
window.__app = { get DB() { return DB; }, rep };
