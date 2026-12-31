/* Eröffnungstrainer – gemeinsamer Kern für Trainer-Seite und Lichess-Panel.
   Repertoire-Modell: Stellungen (FEN ohne Zugzähler) -> erlaubte Züge (erkennt Zugumstellungen).
   Lernkarte = Stellung, in der ich am Zug bin und mindestens einen Repertoire-Zug habe. */
(function () {
  const { Chess } = globalThis.ETChess;
  const ET = { Chess };
  const DAY = 864e5, HOUR = 36e5;
  ET.DAY = DAY; ET.HOUR = HOUR;
  ET.LS = 'eroeffnungstrainer.v1';
  ET.START = new Chess().fen();
  ET.fkey = fen => fen.split(' ').slice(0, 4).join(' ');
  ET.START_KEY = ET.fkey(ET.START);
  ET.esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  ET.uciOf = m => m.from + m.to + (m.promotion || '');
  ET.tryMove = function (chess, mv) {
    try {
      if (typeof mv === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(mv)) {
        const o = { from: mv.slice(0, 2), to: mv.slice(2, 4) };
        if (mv[4]) o.promotion = mv[4];
        return chess.move(o);
      }
      return chess.move(mv);
    } catch { return null; }
  };
  ET.moveNumText = function (ply, san, force) {
    const n = Math.floor(ply / 2) + 1;
    if (ply % 2 === 0) return `${n}. ${san}`;
    return force ? `${n}… ${san}` : san;
  };
  // Lichess notiert die Rochade intern als „König schlägt Turm“ (e1h1 / e1a1). Repertoire und chess.js
  // verwenden die Standard-Schreibweise (e1g1 / e1c1). Diese Funktion bringt alles auf Standard.
  ET.stdCastleUci = function (uci, san) {
    if (!uci || !/^O-O/.test(san || '')) return uci;
    const long = /^O-O-O/.test(san);
    return uci.slice(0, 2) + (long ? 'c' : 'g') + uci[1];
  };
  // Repariert gespeicherte Rochaden in Lichess-Schreibweise (aus „Linie übernehmen“ vor dem Fix)
  ET.repairCastling = function (db) {
    let fixed = 0;
    for (const r of db.reps || []) for (const n of Object.values(r.nodes || {})) {
      for (const [u, m] of Object.entries(n.moves || {})) {
        const std = ET.stdCastleUci(u, m.san);
        if (std !== u) { delete n.moves[u]; if (!n.moves[std]) n.moves[std] = m; fixed++; }
      }
    }
    return fixed;
  };
  ET.plyOfFen = fen => { const p = fen.split(' '); return (parseInt(p[5]) - 1) * 2 + (p[1] === 'b' ? 1 : 0); };

  /* ---------- Speicher (chrome.storage in der Erweiterung, sonst localStorage) ---------- */
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  ET.defaultSettings = () => ({ token: '', db: 'lichess', speeds: ['blitz', 'rapid', 'classical'], ratings: [1600, 1800, 2000, 2200], newPerSession: 10, maxTrainMove: 10, user: '', arrows: true, hideLichessArrows: true, panelCollapsed: false });
  ET.newRep = (name, color) => ({ id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, color, nodes: {}, cards: {} });
  ET.normalize = function (s) {
    if (!s || !Array.isArray(s.reps)) s = { reps: [], active: null, settings: {} };
    s.settings = Object.assign(ET.defaultSettings(), s.settings || {});
    s.courses ||= [];
    if (!s.reps.length) { s.reps.push(ET.newRep('Weiß-Repertoire', 'w'), ET.newRep('Schwarz-Repertoire', 'b')); s.active = s.reps[0].id; }
    if (!s.reps.find(r => r.id === s.active)) s.active = s.reps[0].id;
    ET.repairCastling(s);
    return s;
  };
  // Kurse: fehlende übernehmen, beim Inhalt gewinnt die jüngere Änderung, beim Lernstand der weiter fortgeschrittene
  ET.mergeCourses = function (out, src) {
    out.courses ||= [];
    for (const lc of src.courses || []) {
      const c = out.courses.find(x => x.id === lc.id);
      if (!c) { out.courses.push(lc); continue; }
      if ((lc.updated || 0) > (c.updated || 0)) Object.assign(c, { name: lc.name, color: lc.color, pgn: lc.pgn, updated: lc.updated });
      for (const [k, v] of Object.entries(lc.cards)) { const t = c.cards[k]; if (!t || v.reps + v.lapses > t.reps + t.lapses) c.cards[k] = v; }
    }
  };
  // Führt zwei Datenstände zusammen: alle Züge aus beiden, beim Lernstand gewinnt der weiter fortgeschrittene.
  // Repertoires werden über ihre id zugeordnet, sonst über Name + Farbe.
  ET.mergeDB = function (base, add) {
    const out = ET.normalize(JSON.parse(JSON.stringify(base)));
    const src = ET.normalize(JSON.parse(JSON.stringify(add)));
    const isEmpty = r => !Object.values(r.nodes).some(n => Object.keys(n.moves).length);
    for (const lr of src.reps) {
      if (isEmpty(lr) && out.reps.some(r => r.name === lr.name && r.color === lr.color)) continue;
      const r = out.reps.find(x => x.id === lr.id) || out.reps.find(x => x.name === lr.name && x.color === lr.color);
      if (!r) { out.reps.push(lr); continue; }
      for (const [k, n] of Object.entries(lr.nodes)) {
        const t = r.nodes[k] ||= { fen: n.fen, moves: {} };
        for (const [u, m] of Object.entries(n.moves)) if (!t.moves[u]) t.moves[u] = m;
      }
      for (const [k, c] of Object.entries(lr.cards)) {
        const t = r.cards[k];
        if (!t || (c.reps + c.lapses) > (t.reps + t.lapses)) r.cards[k] = c;
      }
    }
    ET.mergeCourses(out, src);
    if (!out.settings.token && src.settings.token) out.settings.token = src.settings.token;
    return out;
  };

  let lastWritten = null;
  ET.loadDB = async function () {
    let raw = null;
    try {
      if (hasChrome) raw = (await chrome.storage.local.get(ET.LS))[ET.LS];
      else raw = JSON.parse(localStorage.getItem(ET.LS));
    } catch {}
    return ET.normalize(raw);
  };
  ET.saveDB = async function (db) {
    lastWritten = JSON.stringify(db);
    if (hasChrome) await chrome.storage.local.set({ [ET.LS]: db });
    else localStorage.setItem(ET.LS, lastWritten);
  };
  // Änderungen aus anderen Tabs / vom Panel / von der Trainer-Seite
  ET.onExternalChange = function (cb) {
    const handle = nv => { if (!nv) return; if (JSON.stringify(nv) === lastWritten) return; cb(ET.normalize(nv)); };
    if (hasChrome) chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[ET.LS]) handle(ch[ET.LS].newValue); });
    else window.addEventListener('storage', e => { if (e.key === ET.LS) { try { handle(JSON.parse(e.newValue)); } catch {} } });
  };

  /* ---------- Repertoire-Modell ---------- */
  ET.isMyTurn = (r, key) => key.split(' ')[1] === r.color;
  ET.newCard = () => ({ state: 'new', due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 });
  ET.ensureNode = function (r, fen) { const k = ET.fkey(fen); return r.nodes[k] ||= { fen, moves: {} }; };
  ET.addEdge = function (r, fen, uci, san) {
    const n = ET.ensureNode(r, fen); const k = ET.fkey(fen);
    let added = false;
    if (!n.moves[uci]) { n.moves[uci] = { san }; added = true; }
    const c = new Chess(fen); ET.tryMove(c, uci); ET.ensureNode(r, c.fen());
    if (ET.isMyTurn(r, k) && !r.cards[k]) r.cards[k] = ET.newCard();
    return added;
  };
  // fügt eine Zugfolge [{uci,san,fen}] ab Grundstellung hinzu, liefert Anzahl neuer Züge
  ET.addLine = function (r, moves) {
    let fen = ET.START, n = 0;
    for (const m of moves) { if (ET.addEdge(r, fen, m.uci, m.san)) n++; fen = m.fen; }
    return n;
  };
  ET.computePaths = function (r) {
    const prev = new Map([[ET.START_KEY, null]]);
    const q = [ET.START];
    while (q.length) {
      const fen = q.shift(); const k = ET.fkey(fen);
      const n = r.nodes[k]; if (!n) continue;
      for (const [uci, m] of Object.entries(n.moves)) {
        const c = new Chess(fen); if (!ET.tryMove(c, uci)) continue;
        const f2 = c.fen(), k2 = ET.fkey(f2);
        if (!prev.has(k2)) { prev.set(k2, { parent: k, uci, san: m.san, fen: f2 }); q.push(f2); }
      }
    }
    return prev;
  };
  ET.pathFrom = function (prev, key) {
    if (!prev.has(key)) return null;
    const out = []; let k = key;
    while (prev.get(k)) { const p = prev.get(k); out.unshift({ uci: p.uci, san: p.san, fen: p.fen }); k = p.parent; }
    return out;
  };
  ET.preorder = function (r) {
    const idx = new Map(); let i = 0; const seen = new Set();
    (function walk(fen) {
      const k = ET.fkey(fen); if (seen.has(k)) return; seen.add(k); idx.set(k, i++);
      const n = r.nodes[k]; if (!n) return;
      for (const uci of Object.keys(n.moves)) { const c = new Chess(fen); if (ET.tryMove(c, uci)) walk(c.fen()); }
    })(ET.START);
    return idx;
  };
  ET.prune = function (r) {
    const prev = ET.computePaths(r);
    for (const k of Object.keys(r.nodes)) if (!prev.has(k)) delete r.nodes[k];
    for (const k of Object.keys(r.cards)) if (!r.nodes[k] || !Object.keys(r.nodes[k].moves).length || !ET.isMyTurn(r, k)) delete r.cards[k];
  };
  ET.rebuildCards = function (r) {
    r.cards = {};
    for (const k of Object.keys(r.nodes)) if (Object.keys(r.nodes[k].moves).length && ET.isMyTurn(r, k)) r.cards[k] = ET.newCard();
  };
  /* ---------- Trainingstiefe ----------
     Entscheidet, ob eine Stellung (Lernkarte) ins Training kommt.
     Anfangsversion: feste Grenze „bis Zug N“ (settings.maxTrainMove, 0 = unbegrenzt).
     Später soll hier die „intelligente“ Regel sitzen (häufige Hauptvarianten aus der Datenbank
     priorisieren und tiefer trainieren) – alle Trainings- und Zählfunktionen fragen nur diese Stelle. */
  ET.cardDepth = function (prev, key) { let d = 0, k = key; while (prev.get(k)) { d++; k = prev.get(k).parent; } return d; };
  ET.moveNumberOfPly = ply => Math.floor(ply / 2) + 1;
  ET.maxTrainMove = settings => Math.max(0, Math.floor(+(settings && settings.maxTrainMove) || 0));
  ET.inTrainRange = function (prev, key, settings) {
    const max = ET.maxTrainMove(settings);
    if (!max) return true;
    return ET.moveNumberOfPly(ET.cardDepth(prev, key)) <= max;
  };

  // settings optional: mit settings zählen fällig/neu/gelernt nur Stellungen innerhalb der Trainingstiefe
  ET.repCounts = function (r, settings) {
    const prev = ET.computePaths(r); const now = Date.now();
    let moves = 0, mine = 0;
    for (const [k, n] of Object.entries(r.nodes)) { if (!prev.has(k)) continue; const c = Object.keys(n.moves).length; moves += c; if (ET.isMyTurn(r, k)) mine += c; }
    let due = 0, fresh = 0, learned = 0, beyond = 0;
    for (const [k, c] of Object.entries(r.cards)) {
      if (!prev.has(k)) continue;
      if (settings && !ET.inTrainRange(prev, k, settings)) { beyond++; continue; }
      if (c.state === 'new') fresh++; else { learned++; if (c.due <= now) due++; }
    }
    return { moves, mine, due, fresh, learned, beyond, positions: prev.size };
  };
  ET.nextDueText = function (r) {
    const now = Date.now(); let min = Infinity;
    for (const c of Object.values(r.cards)) if (c.state !== 'new' && c.due > now) min = Math.min(min, c.due);
    if (min === Infinity) return '–';
    const h = (min - now) / HOUR;
    return h < 1 ? 'in < 1 Std.' : h < 24 ? `in ${Math.round(h)} Std.` : `in ${Math.round(h / 24)} Tag(en)`;
  };

  /* ---------- Spaced Repetition ---------- */
  // mode: 'review' (fällig), 'new' (neu), 'all' (alles); underKey: nur Stellungen unterhalb dieser Stellung.
  // settings: Trainingstiefe (gilt nicht für „Ab hier“ – das wählt man bewusst aus).
  ET.selectCards = function (r, mode, underKey, newLimit, settings) {
    const prev = ET.computePaths(r); const order = ET.preorder(r); const now = Date.now();
    let keys = Object.entries(r.cards).filter(([k, c]) => prev.has(k) && (
      mode === 'review' ? c.state !== 'new' && c.due <= now : mode === 'new' ? c.state === 'new' : true)).map(([k]) => k);
    if (underKey) keys = keys.filter(k => { let x = k; while (x) { if (x === underKey) return true; x = prev.get(x)?.parent; } return false; });
    else if (settings) keys = keys.filter(k => ET.inTrainRange(prev, k, settings));
    keys.sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
    if (mode === 'new') keys = keys.slice(0, newLimit || 10);
    return { keys, prev };
  };
  /* Stufen wie bei Chessable: 4 Stunden, 1, 3, 7, 14 Tage, 1, 3, 6 Monate. Jeder Zug hat seine eigene Stufe,
     gespeichert als interval in Tagen (0 = 4 Stunden). Ältere Zwischenwerte zählen zur nächstkleineren Stufe. */
  ET.STEPS = [0, 1, 3, 7, 14, 30, 90, 180];
  ET.level = c => (c && c.state === 'review' ? ET.STEPS.filter(s => s <= c.interval).length : 0);
  // failedBefore: in dieser Einheit schon falsch; cram: „Alles durchgehen“ ändert den Plan nicht
  ET.gradeCard = function (c, ok, { failedBefore = false, cram = false } = {}) {
    if (!c) return; const now = Date.now();
    if (ok) {
      if (cram && c.state === 'review' && !failedBefore) return;
      if (failedBefore || c.state !== 'review') c.interval = 0;
      else c.interval = ET.STEPS.find(s => s > c.interval) ?? ET.STEPS.at(-1);
      c.state = 'review'; c.reps++; c.due = now + (c.interval ? c.interval * DAY - 3 * HOUR : 4 * HOUR);
    } else {
      c.lapses++; c.interval = 0;
      c.state = c.state === 'new' ? 'new' : 'learning'; c.due = now;
    }
  };

  /* ---------- Partie gegen Repertoire prüfen ---------- */
  ET.analyzeGame = function (r, sans) {
    const c = new Chess();
    for (let i = 0; i < sans.length; i++) {
      const fen = c.fen(); const k = ET.fkey(fen); const n = r.nodes[k]; const mine = c.turn() === r.color;
      const mv = ET.tryMove(c, sans[i]); if (!mv) return { type: 'end', depth: i, ply: i };
      if (!n || !Object.keys(n.moves).length) return { type: 'end', depth: i, ply: i };
      if (n.moves[ET.uciOf(mv)]) continue;
      return { type: mine ? 'dev' : 'gap', depth: i, ply: i, fen, key: k, played: mv.san, expected: Object.values(n.moves).map(m => m.san) };
    }
    return { type: 'end', depth: sans.length, ply: sans.length };
  };

  /* ---------- PGN ---------- */
  // opts.onComment(key, text): Kommentare nach einem Zug gehören zur Stellung danach (für die Studien-Synchronisation)
  ET.importPgn = function (r, text, opts = {}) {
    const re = /\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]|\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|1-0|0-1|1\/2-1\/2|\*|\d+\.+|[^\s(){}\[\];]+/g;
    let cur = new Chess(), prevFen = null, stack = [], dead = false, hadMoves = false;
    let added = 0, games = 0, skipped = 0, bad = 0;
    const reset = () => { cur = new Chess(); prevFen = null; stack = []; dead = false; hadMoves = false; };
    let m;
    while ((m = re.exec(text))) {
      const t = m[0];
      if (m[1]) {
        if (hadMoves) { games++; reset(); }
        if (m[1] === 'FEN' && ET.fkey(m[2]) !== ET.START_KEY) { dead = true; skipped++; }
        if (m[1] === 'Variant' && !/^(standard|from position)$/i.test(m[2])) { dead = true; skipped++; }
        continue;
      }
      if (t[0] === '{') { if (opts.onComment && !dead && !(prevFen === null && stack.length)) opts.onComment(ET.fkey(cur.fen()), t.slice(1, -1).trim()); continue; }
      if (t[0] === ';' || t[0] === '$' || /^\d+\.+$/.test(t)) continue;
      if (t === '1-0' || t === '0-1' || t === '1/2-1/2' || t === '*') { if (hadMoves) games++; reset(); continue; }
      if (t === '(') { stack.push({ fen: cur.fen(), prevFen, dead }); if (prevFen) cur = new Chess(prevFen); else dead = true; prevFen = null; continue; }
      if (t === ')') { const s = stack.pop(); if (s) { cur = new Chess(s.fen); prevFen = s.prevFen; dead = s.dead; } continue; }
      if (dead) continue;
      const san = t.replace(/[!?]+$/, '').replace(/^\d+\.+/, '');
      if (!san || san === '--') { dead = true; continue; }
      const before = cur.fen(); const mv = ET.tryMove(cur, san);
      if (!mv) { bad++; dead = true; continue; }
      if (ET.addEdge(r, before, ET.uciOf(mv), mv.san)) added++;
      prevFen = before; hadMoves = true;
    }
    if (hadMoves) games++;
    return { added, games, skipped, bad };
  };
  // opts.comment(key) -> Text: Kommentar zur Stellung (wird beim ersten Zug dorthin angehängt)
  ET.exportPgn = function (r, opts = {}) {
    const seen = new Set(), commented = new Set();
    const com = k => {
      if (!opts.comment || commented.has(k)) return '';
      const t = opts.comment(k); if (!t) return '';
      commented.add(k); return ` {${String(t).replace(/[{}]/g, '')}}`;
    };
    function line(fen, forceNum) {
      const k = ET.fkey(fen); const n = r.nodes[k];
      if (!n || seen.has(k)) return '';
      const ms = Object.entries(n.moves); if (!ms.length) return '';
      seen.add(k);
      const ply = ET.plyOfFen(fen);
      const after = ([u]) => { const c = new Chess(fen); ET.tryMove(c, u); return c.fen(); };
      const after0 = after(ms[0]);
      const c0 = com(ET.fkey(after0));
      let s = ET.moveNumText(ply, ms[0][1].san, forceNum).replace('…', '...') + c0;
      for (const alt of ms.slice(1)) {
        const fa = after(alt); const ca = com(ET.fkey(fa));
        const rest = line(fa, !!ca);
        s += ` (${ET.moveNumText(ply, alt[1].san, true).replace('…', '...')}${ca}${rest ? ' ' + rest : ''})`;
      }
      const rest0 = line(after0, ms.length > 1 || !!c0);
      return s + (rest0 ? ' ' + rest0 : '');
    }
    const root = com(ET.START_KEY).trim();
    const body = line(ET.START, !!root);
    return `[Event "${r.name.replace(/"/g, "'")}"]\n[Site "Eröffnungstrainer"]\n[Result "*"]\n\n${[root, body].filter(Boolean).join(' ')} *\n`;
  };

  globalThis.ET = ET;
})();
