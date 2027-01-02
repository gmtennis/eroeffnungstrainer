/* MoveTrainer nach dem Vorbild von Chessable: gelernt wird linienweise.
   Neue Linie: erst mit Pfeilen und Kommentaren durchspielen, dann ohne Hilfe; falsche Züge kommen am Linienende nochmal.
   Wiederholung: die Linie läuft ab, gefragt wird nur an den fälligen Zügen.
   Ohne Oberfläche – benutzt von training.js (Trainer-Seite, HTML-Version) und content.js (Lichess-Panel).

   Linie = { name, start, intro, color, moves: [{ uci, san, fen, key?, text?, shapes?, nag?, side? }] }
   key steht nur an eigenen Zügen und zeigt auf die Lernkarte. */
(function () {
  const ET = globalThis.ET; const { Chess, fkey } = ET;

  /* ---------- Linien eines Repertoires ---------- */
  // Jede Stellung wird einmal durchlaufen; mündet eine Linie in eine bekannte Stellung, endet sie dort.
  ET.repLines = function (r) {
    const lines = [], seen = new Set();
    (function walk(fen, path) {
      const k = fkey(fen); const ms = Object.entries(r.nodes[k]?.moves || {});
      if (!ms.length || seen.has(k)) { if (path.length) lines.push({ name: r.name, start: ET.START, color: r.color, moves: path }); return; }
      seen.add(k); const own = ET.isMyTurn(r, k);
      for (const [uci, m] of ms) {
        const c = new Chess(fen); if (!ET.tryMove(c, uci)) continue;
        walk(c.fen(), [...path, { uci, san: m.san, fen: c.fen(), ...(own ? { key: k } : {}) }]);
      }
    })(ET.START, []);
    return lines;
  };

  /* ---------- Kurse: Lichess-Studie bzw. PGN -> Kapitel mit Linien ---------- */
  const NAGS = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' };
  const BRUSH = { G: 'green', R: 'red', B: 'blue', Y: 'yellow' };
  function readComment(raw) {
    const shapes = [];
    const text = raw.replace(/\[%(\w+)\s*([^\]]*)\]/g, (_, cmd, arg) => {
      if (cmd === 'cal' || cmd === 'csl') for (const s of arg.split(',')) {
        const m = /^\s*([GRBY])([a-h][1-8])([a-h][1-8])?/.exec(s);
        if (m) shapes.push({ orig: m[2], ...(m[3] ? { dest: m[3] } : {}), brush: BRUSH[m[1]] });
      }
      return '';
    }).replace(/\s+/g, ' ').trim();
    return { text, shapes };
  }
  function parseGames(pgn) {
    const re = /\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]|\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|1-0|0-1|1\/2-1\/2|\*|\d+\.+|[^\s(){}\[\];]+/g;
    const games = []; let g = null, cur, stack, dead, body;
    const begin = () => { g = { tags: {}, root: null }; games.push(g); body = false; };
    const root = () => {
      if (g.root) return;
      let fen = ET.START; if (g.tags.FEN) { try { fen = new Chess(g.tags.FEN).fen(); } catch { fen = null; } }
      g.root = cur = { fen: fen || ET.START, kids: [], text: '', shapes: [] }; stack = [];
      dead = !fen || !/^(standard|from position|chess)$/i.test(g.tags.Variant || 'standard');
    };
    let m;
    while ((m = re.exec(pgn))) {
      const t = m[0];
      if (m[1]) { if (!g || body) begin(); g.tags[m[1]] = m[2].replace(/\\(.)/g, '$1'); continue; }
      if (!g) begin();
      body = true; root();
      if (t === '1-0' || t === '0-1' || t === '1/2-1/2' || t === '*') { g = null; continue; }
      if (t === '(') { stack.push({ cur, dead }); if (cur.parent) cur = cur.parent; else dead = true; continue; }
      if (t === ')') { const s = stack.pop(); if (s) { cur = s.cur; dead = s.dead; } continue; }
      if (dead) continue;
      if (t[0] === '{') { const c = readComment(t.slice(1, -1)); cur.text = [cur.text, c.text].filter(Boolean).join(' '); cur.shapes.push(...c.shapes); continue; }
      if (t[0] === '$') { const s = NAGS[t.slice(1)]; if (s) cur.nag = s; continue; }
      if (t[0] === ';' || /^\d+\.+$/.test(t)) continue;
      const nag = (/[!?]+$/.exec(t) || [])[0]; const c = new Chess(cur.fen);
      const mv = ET.tryMove(c, t.replace(/[!?]+$/, '').replace(/^\d+\.+/, ''));
      if (!mv) { dead = true; continue; }
      const uci = ET.uciOf(mv);
      let kid = cur.kids.find(k => k.uci === uci);
      if (!kid) { kid = { parent: cur, uci, san: mv.san, fen: c.fen(), kids: [], text: '', shapes: [] }; cur.kids.push(kid); }
      if (nag) kid.nag = nag;
      cur = kid;
    }
    return games.filter(x => x.root);
  }
  const plyAt = fen => ET.plyOfFen(fen);
  // Nebenvariante an meinem Zug: nur Text, wird nicht abgefragt
  function sideText(node) {
    const out = []; let n = node;
    while (n && out.length < 8) { out.push(ET.moveNumText(plyAt(n.parent.fen), n.san, !out.length) + (n.nag || '')); n = n.kids[0]; }
    return out.join(' ') + (n ? ' …' : '') + (node.text ? ' – ' + node.text : '');
  }
  function linesOfGame(root, color) {
    const lines = [];
    (function walk(node, path, name) {
      if (!node.kids.length) { if (path.length) lines.push({ name, start: root.fen, intro: root.text, introShapes: root.shapes, color, moves: path }); return; }
      const own = node.fen.split(' ')[1] === color;
      // An meinem Zug gilt der Hauptzug; Alternativen stehen als Anmerkung dabei. Gegnerzüge ergeben eigene Linien.
      (own ? node.kids.slice(0, 1) : node.kids).forEach((k, i) => {
        const mv = { uci: k.uci, san: k.san, fen: k.fen, text: k.text, shapes: k.shapes, nag: k.nag };
        if (own) { mv.key = fkey(node.fen) + '|' + k.uci; mv.side = node.kids.slice(1).map(sideText); }
        walk(k, [...path, mv], i ? ET.moveNumText(plyAt(node.fen), k.san, true) : name);
      });
    })(root, [], 'Hauptvariante');
    return lines;
  }
  const cache = new Map();
  // course = { id, name, pgn, color: ''|'w'|'b', cards }; color '' = Brettausrichtung der Studienkapitel
  ET.courseChapters = function (course) {
    const hit = cache.get(course.id);
    if (hit && hit.pgn === course.pgn && hit.color === course.color) return hit.chapters;
    const chapters = parseGames(course.pgn).map((g, i) => ({
      name: g.tags.ChapterName || g.tags.Event || `Kapitel ${i + 1}`, intro: g.root.text,
      lines: linesOfGame(g.root, course.color || (/^black$/i.test(g.tags.Orientation || '') ? 'b' : 'w')),
    }));
    cache.set(course.id, { pgn: course.pgn, color: course.color, chapters });
    return chapters;
  };
  ET.courseTitle = pgn => { const tag = n => new RegExp(`^\\[${n} "(.*)"\\]`, 'm').exec(pgn)?.[1].replace(/\\(.)/g, '$1'); return tag('StudyName') || tag('Event') || 'Kurs'; };
  ET.lineKeys = lines => new Set(lines.flatMap(l => l.moves.map(m => m.key).filter(Boolean)));
  ET.lineCounts = function (lines, cards) {
    const now = Date.now(); let fresh = 0, learned = 0, due = 0;
    for (const k of ET.lineKeys(lines)) { const c = cards[k]; if (!c || c.state === 'new') fresh++; else { learned++; if (c.due <= now) due++; } }
    return { fresh, learned, due, total: fresh + learned };
  };

  /* ---------- Trainingseinheit ----------
     keys: abzufragende Lernkarten; jede wird in der ersten Linie abgefragt, in der sie vorkommt.
     limit: keine weitere Linie beginnen, sobald so viele Züge eingeplant sind (Linien werden nie zerteilt).
     onGrade(key, ok, failedBefore) */
  ET.makeSession = function ({ lines, keys, isNew, limit = Infinity, onGrade }) {
    const left = new Set(keys), plan = []; let planned = 0;
    for (const line of lines) {
      const asks = line.moves.flatMap((m, i) => m.key && left.has(m.key) ? [i] : []);
      if (!asks.length) continue;
      asks.forEach(i => left.delete(line.moves[i].key));
      plan.push({ line, asks, fresh: asks.filter(i => isNew(line.moves[i].key)) });
      planned += asks.length; if (planned >= limit) break;
    }
    const s = { ok: 0, bad: 0, done: 0, lines: plan.length, lineNo: 0 };
    const failed = new Set(); let round, ply;
    const begin = (kind, plies) => { round = { kind, plies: new Set(plies), wrong: new Set(), end: kind === 'show' ? plan[s.lineNo].line.moves.length : Math.max(...plies) + 1 }; ply = 0; };
    const open = () => { const p = plan[s.lineNo]; if (p) begin(p.fresh.length ? 'show' : 'ask', p.fresh.length ? p.fresh : p.asks); };
    open();
    // Was ist jetzt dran? auto = Zug vorspielen, show = mit Pfeil nachspielen, ask = abfragen, end = Durchgang zu Ende
    s.step = () => {
      const p = plan[s.lineNo]; if (!p) return null;
      if (ply >= round.end) return { kind: 'end', line: p.line, ply, round: round.kind, lineDone: round.kind === 'ask' && !round.wrong.size, learned: p.fresh.length > 0 };
      return { kind: round.plies.has(ply) ? round.kind : 'auto', round: round.kind, line: p.line, ply, move: p.line.moves[ply], retry: round.wrong.has(ply) };
    };
    s.advance = () => { ply++; };
    s.next = () => {
      if (round.kind === 'show') begin('ask', plan[s.lineNo].asks);
      else if (round.wrong.size) begin('ask', [...round.wrong]);
      else { s.lineNo++; open(); }
    };
    s.right = () => {
      if (round.kind === 'show' || round.wrong.has(ply)) return;
      const key = plan[s.lineNo].line.moves[ply].key;
      onGrade(key, true, failed.has(key)); s.done++; if (!failed.has(key)) s.ok++;
    };
    s.wrong = () => {
      if (round.kind === 'show' || round.wrong.has(ply)) return;
      const key = plan[s.lineNo].line.moves[ply].key;
      round.wrong.add(ply); onGrade(key, false, failed.has(key)); if (!failed.has(key)) s.bad++; failed.add(key);
    };
    s.skipLine = () => { s.lineNo++; open(); };
    return s;
  };
})();
