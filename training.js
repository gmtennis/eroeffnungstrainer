/* Oberfläche für MoveTrainer und Kurse – gemeinsam für die Trainer-Seite der Erweiterung und die lokale HTML-Version.
   Die Lernlogik steckt in movetrainer.js. */
(function () {
  const ET = globalThis.ET; const { esc, uciOf, moveNumText, plyOfFen } = ET;
  const $ = s => document.querySelector(s);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const TITLES = { review: 'Wiederholung', new: 'Neue Linien lernen', all: 'Üben' };

  // app: { db(), rep(), save(), setBoard(fen, opts), toast, askConfirm, showTab, tab(), changed() }
  globalThis.mountTraining = function (app) {
    let T = null;                                // laufende Einheit
    const C = { open: null, view: null, i: 0 };  // Kurse: geöffneter Kurs, gelesene Linie, Zug darin
    const S = () => app.db().settings;
    const courses = () => app.db().courses ||= [];
    const course = id => courses().find(c => c.id === id);
    const allLines = c => ET.courseChapters(c).flatMap(ch => ch.lines);
    const bn = color => color === 'w' ? 'white' : 'black';
    const stats = list => `<div class="stats">${list.map(([v, l, col]) => `<div class="stat"><b${col ? ` style="color:${col}"` : ''}>${v}</b><span>${l}</span></div>`).join('')}</div>`;

    $('#tab-train').innerHTML = `
      <div class="panel" id="trainStart">
        <h2>MoveTrainer · Repertoire</h2>
        <div id="trainStats"></div>
        <div class="row" style="margin-top:12px">
          <button class="primary" id="startReview"></button><button class="good" id="startNew"></button><button id="startAll">Alles üben</button>
        </div>
        <p id="depthInfo" class="muted" style="font-size:12px;margin:10px 0 0"></p>
        <p class="muted" style="font-size:12px">Du lernst Linie für Linie: Zuerst zeigt ein Pfeil jeden neuen Zug, danach spielst du die ganze Linie ohne Hilfe. Falsche Züge fragt der Trainer am Ende der Linie nochmal ab. Richtige Züge kommen in wachsenden Abständen wieder: nach 4 Stunden, 1, 3, 7 und 14 Tagen, dann nach 1, 3 und 6 Monaten. Ein Fehler setzt den Zug auf Stufe 1 zurück.</p>
      </div>
      <div class="panel hidden" id="trainRun">
        <h2 id="trainTitle"></h2>
        <div id="trainProgress" class="muted"></div>
        <div id="trainFeedback" class="feedback" style="margin:8px 0" aria-live="polite"></div>
        <div id="trainLine" class="line"></div>
      </div>
      <div class="panel hidden" id="trainDone"></div>`;
    $('#trainControls').innerHTML = `<button id="trainNext" class="primary hidden">Weiter (Enter)</button><button id="trainHint">Lösung zeigen</button><button id="trainSkip">Linie überspringen</button><button id="trainStop">Training beenden</button>`;

    /* ---------- Zugliste mit Kommentaren ---------- */
    // upto: Anzahl gezeigter Züge; notes: Kommentare zeigen; cur: hervorgehobener Zug
    function lineHtml(line, upto, notes, cur) {
      const base = plyOfFen(line.start); const note = t => `<div style="font-family:system-ui,sans-serif;line-height:1.45;margin:2px 0 8px;user-select:text">${esc(t)}</div>`;
      let h = notes && line.intro ? note(line.intro) : '', force = true;
      line.moves.slice(0, upto).forEach((m, i) => {
        h += `<span class="mv ${i === cur ? 'cur' : ''}" data-i="${i}">${esc(moveNumText(base + i, m.san, force) + (m.nag || ''))}</span> `; force = false;
        if (notes && m.text) { h += note(m.text); force = true; }
        if (notes && m.side?.length) { h += `<div class="muted" style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.45;margin:2px 0 8px;user-select:text">Alternative: ${m.side.map(esc).join('<br>Alternative: ')}</div>`; force = true; }
      });
      return h || '<span class="muted">Ausgangsstellung</span>';
    }

    /* ---------- Einheit ---------- */
    const repSource = r => ({ name: r.name, lines: ET.repLines(r), cards: () => app.db().reps.find(x => x.id === r.id)?.cards || {},
      // mehrere eigene Züge im Repertoire: jeder zählt als richtig
      other: (m, uci) => !!r.nodes[m.key]?.moves[uci] && 'right',
      // Repertoires speichern keine Pfeile: Pläne aus einem Kurs, in dem dieselbe Stellung kommentiert ist
      plan: m => {
        const k = ET.fkey(m.fen);
        for (const c of courses()) for (const l of allLines(c)) {
          const hit = l.moves.find(x => (x.shapes?.length || x.text) && ET.fkey(x.fen) === k);
          if (hit) return { shapes: hit.shapes, text: hit.text, from: c.name };
        }
        return null;
      } });
    function courseSource(c, lines) {
      const own = ET.lineKeys(allLines(c));
      return { name: c.name, courseId: c.id, lines, cards: () => course(c.id)?.cards || {}, other: (m, uci) => own.has(m.key.split('|')[0] + '|' + uci) && 'alt' };
    }
    function begin(src, mode, keys, title) {
      if (!keys.size) return app.toast('Hier gibt es gerade nichts zu üben.');
      stop(true);
      const session = ET.makeSession({
        lines: src.lines, keys, limit: mode === 'new' ? S().newPerSession : Infinity,
        isNew: k => (src.cards()[k]?.state || 'new') === 'new',
        onGrade: (k, ok, failedBefore) => { ET.gradeCard(src.cards()[k] ||= ET.newCard(), ok, { failedBefore, cram: mode === 'all' }); app.save(); },
      });
      if (!session.lines) return app.toast('Hier gibt es gerade nichts zu üben.');
      T = { s: session, src, mode, token: 0, step: null, busy: true, next: null };
      app.showTab('train');
      $('#trainDone').classList.add('hidden'); $('#trainDone').innerHTML = '';
      $('#trainTitle').textContent = title;
      render(); run();
    }
    // Repertoire: mode review | new | all; underKey = nur ab dieser Stellung
    function startRep(mode, underKey) {
      const r = app.rep(); const { keys } = ET.selectCards(r, mode, underKey, Infinity, S());
      begin(repSource(r), mode, new Set(keys), underKey ? 'Training ab Stellung' : TITLES[mode]);
    }
    function startCourse(c, lines, mode) {
      const now = Date.now();
      const keys = [...ET.lineKeys(lines)].filter(k => { const x = c.cards[k], fresh = !x || x.state === 'new'; return mode === 'all' || (mode === 'new' ? fresh : !fresh && x.due <= now); });
      begin(courseSource(c, lines), mode, new Set(keys), `${TITLES[mode]} · ${c.name}`);
    }
    function stop(silent) {
      if (!T) return; const t = T; T = null;
      if (!silent) {
        const c = t.src.courseId;
        $('#trainDone').classList.remove('hidden');
        $('#trainDone').innerHTML = `<h2>Einheit beendet</h2>${stats([[t.s.done, 'Züge geschafft'], [t.s.ok, 'auf Anhieb richtig', '#8fc94a'], [t.s.bad, 'Fehler', '#ff6b6b']])}${c ? '<div class="row" style="margin-top:12px"><button class="primary" id="backToCourse">Zurück zum Kurs</button></div>' : ''}`;
        if (c) $('#backToCourse').onclick = () => { C.open = c; app.showTab('courses'); };
      }
      app.changed(); render();
    }
    function say(text, cls) { $('#trainFeedback').className = 'feedback ' + cls; $('#trainFeedback').textContent = text; }
    function waitNext(label) {
      const b = $('#trainNext'); b.textContent = label + ' (Enter)'; b.classList.remove('hidden');
      return new Promise(res => { T.next = () => { T.next = null; b.classList.add('hidden'); res(); }; });
    }
    async function run() {
      const t = T, tok = ++t.token; const gone = () => T !== t || tok !== t.token;
      t.busy = true; t.step = null; t.next = null; $('#trainNext').classList.add('hidden');
      for (;;) {
        const st = t.s.step(); if (!st) return stop();
        const { line, ply } = st;
        $('#trainProgress').textContent = `Linie ${t.s.lineNo + 1} von ${t.s.lines} · ${line.name} · ✓ ${t.s.ok} · ✗ ${t.s.bad}`;
        if (st.kind === 'end') {
          $('#trainLine').innerHTML = lineHtml(line, line.moves.length, st.round === 'show' || st.lineDone, -1);
          if (st.round === 'show') { say('Linie gesehen – jetzt spielst du sie ohne Hilfe.', 'info'); await waitNext('Abfrage starten'); }
          else if (!st.lineDone) { say('Die falschen Züge kommen jetzt nochmal.', 'info'); await sleep(1100); }
          else { await showPlan(st, gone); if (gone()) return; await waitNext(t.s.lineNo + 1 < t.s.lines ? 'Nächste Variante' : 'Fertig'); }
          if (gone()) return;
          t.s.next(); continue;
        }
        const show = st.round === 'show';
        if (!ply) { app.setBoard(line.start, { movable: 'none' }); say(show ? 'Neue Linie – schau zu und spiel die Pfeile nach.' : 'Die Linie läuft ab …', 'info'); await sleep(350); if (gone()) return; }
        $('#trainLine').innerHTML = lineHtml(line, ply, show, ply - 1);
        if (st.kind === 'auto') {
          // kurz vor der nächsten eigenen Aufgabe langsamer, sonst zügig
          let near = false; for (let i = ply + 1; i <= ply + 3; i++) if (line.moves[i]?.key) near = true;
          await sleep(st.move.key ? 200 : near ? 350 : 200); if (gone()) return;
          app.setBoard(st.move.fen, { movable: 'none', lastMove: st.move.uci, shapes: show ? st.move.shapes || [] : [] });
          t.s.advance(); continue;
        }
        t.step = st; t.busy = false;
        ask(st, show);
        if (show) {
          $('#trainLine').innerHTML = lineHtml(line, ply + 1, true, ply);
          say(`Neuer Zug: ${st.move.san} – spiel ihn nach.`, 'info');
        } else say(st.retry ? 'Nochmal: dein Zug!' : 'Dein Zug!', 'info');
        return;
      }
    }
    // Variante geschafft: bis zur Endstellung weiterspielen und dort die Pläne (Pfeile, Kommentar) stehen lassen
    async function showPlan({ line, ply }, gone) {
      const last = line.moves.length - 1, m = line.moves[last], plan = T.src.plan?.(m) || m, shapes = plan.shapes || [];
      if (ply <= last) say('Die Variante läuft bis zum Ende …', 'info');
      for (let i = ply; i <= last; i++) {
        await sleep(250); if (gone()) return;
        app.setBoard(line.moves[i].fen, { movable: 'none', lastMove: line.moves[i].uci });
      }
      app.setBoard(m.fen, { movable: 'none', lastMove: m.uci, shapes });
      const box = $('#trainLine');
      box.innerHTML = lineHtml(line, last + 1, true, last) + (plan.from && plan.text ? `<div style="font-family:system-ui,sans-serif;line-height:1.45;margin:2px 0 8px;user-select:text">${esc(plan.text)} <span class="muted">(${esc(plan.from)})</span></div>` : '');
      box.scrollTop = box.querySelector('.cur').offsetTop - box.offsetTop - 12; // Kommentar zur Endstellung ins Bild
      say(shapes.length || plan.text ? '✓ Variante geschafft! So geht es im Mittelspiel weiter:' : '✓ Variante geschafft!', 'good');
    }
    // Pfeile des Autors blass, damit der grüne Lernpfeil eindeutig bleibt
    const pale = shapes => (shapes || []).map(s => ({ ...s, brush: { green: 'paleGreen', red: 'paleRed', blue: 'paleBlue' }[s.brush] || s.brush }));
    const arrow = m => ({ orig: m.uci.slice(0, 2), dest: m.uci.slice(2, 4), brush: 'green' });
    function ask(st, help) {
      const before = st.ply ? st.line.moves[st.ply - 1] : null;
      app.setBoard(before ? before.fen : st.line.start, { movable: bn(st.line.color), lastMove: before?.uci, shapes: help ? [...pale(before ? before.shapes : st.line.introShapes), arrow(st.move)] : [] });
    }
    function solution(prefix = '') {
      const st = T.step; T.s.wrong(); ask(st, true);
      $('#trainLine').innerHTML = lineHtml(st.line, st.ply, false, -1) + (st.move.text ? `<div style="font-family:system-ui,sans-serif;line-height:1.45">${esc(st.move.text)}</div>` : '');
      say(`${prefix}Richtig ist ${st.move.san} – spiel den Zug jetzt.`, 'bad');
    }
    async function onMove(mv) {
      const t = T; if (!t || t.busy || !t.step) return;
      const st = t.step, uci = uciOf(mv), exact = uci === st.move.uci;
      const other = !exact && st.kind === 'ask' && t.src.other(st.move, uci);
      const c = new ET.Chess(st.ply ? st.line.moves[st.ply - 1].fen : st.line.start); ET.tryMove(c, uci);
      const drawn = exact && st.kind === 'show' ? st.move.shapes || [] : []; // Pfeile zur Stellung nach dem Zug
      app.setBoard(c.fen(), { movable: 'none', lastMove: uci, shapes: drawn });
      t.busy = true; const tok = t.token;
      if (exact || other === 'right') {
        t.s.right(); t.s.advance();
        $('#trainLine').innerHTML = lineHtml(st.line, st.ply + 1, st.round === 'show', st.ply);
        say(exact ? `✓ ${mv.san}` : `✓ ${mv.san} steht auch im Repertoire. Diese Linie geht mit ${st.move.san} weiter.`, 'good');
        await sleep(drawn.length ? 1200 : exact ? 350 : 1400); if (T !== t || tok !== t.token) return;
        if (!exact) app.setBoard(st.move.fen, { movable: 'none', lastMove: st.move.uci });
        run(); return;
      }
      await sleep(450); if (T !== t || tok !== t.token) return;
      t.busy = false;
      if (st.kind === 'show') { ask(st, true); say(`Nicht ganz – folge dem grünen Pfeil: ${st.move.san}.`, 'bad'); }
      else if (other === 'alt') { ask(st, false); say(`${mv.san} kommt im Kurs auch vor. In dieser Linie ist ein anderer Zug gesucht.`, 'info'); }
      else solution(`✗ ${mv.san} ist falsch. `);
    }
    $('#trainNext').onclick = () => T?.next?.();
    $('#trainHint').onclick = () => { if (T?.step && !T.busy) solution(); };
    $('#trainSkip').onclick = () => { if (T) { T.s.skipLine(); run(); } };
    $('#trainStop').onclick = () => stop();
    $('#startReview').onclick = () => startRep('review');
    $('#startNew').onclick = () => startRep('new');
    $('#startAll').onclick = () => startRep('all');

    function render() {
      const c = ET.repCounts(app.rep(), S()), max = ET.maxTrainMove(S());
      $('#trainStats').innerHTML = stats([[c.due, 'fällig'], [c.fresh, 'neu'], [c.learned, 'gelernt'], [ET.nextDueText(app.rep()), 'nächste Fälligkeit']]);
      $('#depthInfo').innerHTML = `Trainingstiefe: ${max ? `bis Zug ${max}${c.beyond ? ` · ${c.beyond} tiefere Stellung(en) ausgelassen` : ''}` : 'unbegrenzt'} · <a href="#" class="goSet">ändern</a>`;
      $('#startReview').textContent = `Wiederholen (${c.due})`; $('#startReview').disabled = !c.due;
      $('#startNew').textContent = `Neue Linien lernen (${c.fresh} Züge neu)`; $('#startNew').disabled = !c.fresh;
      $('#startAll').disabled = !(c.fresh + c.learned);
      $('#trainStart').classList.toggle('hidden', !!T);
      $('#trainRun').classList.toggle('hidden', !T);
      $('#trainControls').classList.toggle('hidden', !T);
      if (!T) { if (!$('#trainDone').innerHTML) $('#trainDone').classList.add('hidden'); app.setBoard(ET.START, { movable: 'none' }); }
    }

    /* ---------- Kurse ---------- */
    async function fetchStudy(study, chapter) {
      const res = await fetch(`https://lichess.org/api/study/${study}${chapter ? '/' + chapter : ''}.pgn?orientation=true&clocks=false`, { headers: S().token ? { Authorization: 'Bearer ' + S().token } : {} });
      if (res.status === 403 || res.status === 404) throw new Error('Studie nicht gefunden, privat oder Export gesperrt. Für eigene private Studien brauchst du einen Token (Einstellungen).');
      if (res.status === 429) throw new Error('Zu viele Anfragen – bitte eine Minute warten.');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }
    function addCourse(pgn, source) {
      const old = source && courses().find(c => c.study === source.study && (c.chapter || '') === (source.chapter || ''));
      const c = old || { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), color: '', cards: {}, ...source };
      const probe = { ...c, pgn };
      if (!allLines(probe).length) throw new Error('Keine trainierbaren Züge gefunden.');
      c.updated = Date.now(); c.pgn = pgn; c.name = ET.courseTitle(pgn) + (source?.chapter ? ' – ' + ET.courseChapters(probe)[0].name : '');
      if (!old) courses().push(c);
      app.save(); C.open = c.id; C.view = null; renderCourses();
      app.toast(old ? 'Kurs aktualisiert – dein Lernstand bleibt erhalten.' : `Kurs „${c.name}“ angelegt`);
    }
    const attempt = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { app.toast('Kurs: ' + e.message, 6000); } finally { btn.disabled = false; } };
    const bar = n => `<div class="bar" style="height:8px;margin:6px 0"><div style="background:var(--good);width:${n.total ? n.learned / n.total * 100 : 0}%"></div><div style="background:var(--panel2);flex:1"></div></div>`;
    const buttons = (n, attr, small) => `<button class="${small ? 'small' : ''} ${n.due ? 'primary' : ''}" data-go="review" ${attr} ${n.due ? '' : 'disabled'}>Wiederholen (${n.due})</button><button class="${small ? 'small' : ''} ${n.fresh ? 'good' : ''}" data-go="new" ${attr} ${n.fresh ? '' : 'disabled'}>Lernen (${n.fresh} neu)</button>`;

    function renderCourses() {
      const el = $('#tab-courses'), c = course(C.open);
      if (!c) { C.open = C.view = null; return renderList(el); }
      const chapters = ET.courseChapters(c);
      if (C.view && !chapters[C.view[0]]?.lines[C.view[1]]) C.view = null;
      const n = ET.lineCounts(allLines(c), c.cards);
      const opened = new Set([...el.querySelectorAll('details[open]')].map(d => d.dataset.ch));
      el.innerHTML = `<div class="panel">
          <div class="row" style="margin-top:0"><button class="small" data-act="list">← Alle Kurse</button></div>
          <h2 style="text-transform:none;font-size:17px;color:var(--text)">${esc(c.name)}</h2>
          ${stats([[n.due, 'fällig'], [n.fresh, 'neu'], [`${n.learned}/${n.total}`, 'Züge gelernt']])}${bar(n)}
          <div class="row">${buttons(n, '')}<button data-go="all">Alles üben</button></div>
          <div class="row"><span class="muted">Ich spiele:</span><select id="courseColor">${[['', 'wie in der Studie'], ['w', 'Weiß'], ['b', 'Schwarz']].map(([v, l]) => `<option value="${v}" ${v === c.color ? 'selected' : ''}>${l}</option>`).join('')}</select>
            ${c.study ? `<button class="small" data-act="update">Studie neu laden</button><a href="https://lichess.org/study/${c.study}${c.chapter ? '/' + c.chapter : ''}" target="_blank" rel="noopener">Auf Lichess öffnen</a>` : ''}<button class="small" data-act="delete" style="margin-left:auto">Kurs löschen</button></div>
        </div>
        <div class="panel ${C.view ? '' : 'hidden'}" id="courseView"></div>
        <div class="panel"><h2>Kapitel</h2>${chapters.map((ch, ci) => {
          const m = ET.lineCounts(ch.lines, c.cards);
          return `<details data-ch="${ci}" ${opened.has(String(ci)) || chapters.length === 1 ? 'open' : ''}><summary style="color:var(--text)"><b>${esc(ch.name)}</b> <span class="muted">${ch.lines.length ? `· ${ch.lines.length} Linie(n) · ${m.learned}/${m.total} gelernt${m.due ? ` · ${m.due} fällig` : ''}` : '· nur Text'}</span></summary>
            ${ch.lines.length ? `<div class="row">${buttons(m, `data-ch="${ci}"`, true)}</div>` : `<p style="user-select:text">${esc(ch.intro)}</p>`}
            ${ch.lines.map((l, li) => { const x = ET.lineCounts([l], c.cards); return `<div class="row" style="border-top:1px solid var(--line);padding-top:6px"><span title="${x.learned}/${x.total} gelernt">${x.total && !x.fresh ? '✅' : x.learned ? '◐' : '○'}</span><span style="flex:1;min-width:120px">${esc(l.name)}${x.due ? ' <span class="badge">' + x.due + '</span>' : ''}</span>
              <button class="small" data-view="${ci},${li}">Lesen</button><button class="small" data-go="${x.fresh ? 'new' : x.due ? 'review' : 'all'}" data-ch="${ci}" data-line="${li}" ${x.total ? '' : 'disabled'}>${x.fresh ? 'Lernen' : x.due ? 'Wiederholen' : 'Üben'}</button></div>`; }).join('')}</details>`;
        }).join('')}</div>`;
      $('#courseColor').onchange = e => { c.color = e.target.value; c.updated = Date.now(); app.save(); C.view = null; renderCourses(); app.changed(); };
      renderView();
    }
    function renderList(el) {
      el.innerHTML = `<div class="panel"><h2>Neuer Kurs</h2>
          <p class="muted" style="margin-top:0">Jede Lichess-Studie lässt sich wie ein Chessable-Kurs lernen: Kapitel bleiben Kapitel, jede Variante des Gegners wird eine Linie, Kommentare und Pfeile erscheinen beim Lernen.</p>
          <div class="row"><input type="text" id="courseUrl" placeholder="https://lichess.org/study/abcd1234" style="flex:1;min-width:200px"><button class="primary" data-act="add">Studie als Kurs laden</button></div>
          <div class="row"><input type="file" id="courseFile" accept=".pgn,.txt" class="hidden"><button data-act="file">PGN-Datei als Kurs laden…</button></div></div>` +
        (courses().map(c => { const n = ET.lineCounts(allLines(c), c.cards);
          return `<div class="panel"><div class="row" style="margin-top:0"><b style="flex:1;font-size:15px">${esc(c.name)}</b><button data-open="${c.id}">Öffnen</button></div><div class="muted">${ET.courseChapters(c).length} Kapitel · ${allLines(c).length} Linien · ${n.learned}/${n.total} Züge gelernt</div>${bar(n)}<div class="row">${buttons(n, `data-course="${c.id}"`)}</div></div>`; }).join('') || '<div class="panel muted">Noch keine Kurse.</div>');
      $('#courseFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; const text = await f.text(); attempt(e.target, async () => addCourse(text)); };
      app.setBoard(ET.START, { movable: 'none' });
    }
    function renderView() {
      const c = course(C.open); if (!c) return;
      if (!C.view) { app.setBoard(ET.START, { movable: 'none' }); return; }
      const ch = ET.courseChapters(c)[C.view[0]], line = ch.lines[C.view[1]]; const m = line.moves[C.i - 1];
      const el = $('#courseView');
      el.innerHTML = `<h2>${esc(ch.name)} · ${esc(line.name)}</h2><div class="line">${lineHtml(line, line.moves.length, true, C.i - 1)}</div>
        <div class="row"><button data-act="prev" ${C.i ? '' : 'disabled'}>◀</button><button data-act="next" ${C.i < line.moves.length ? '' : 'disabled'}>▶</button><button data-act="close">Schließen</button><span class="kbd">Pfeiltasten ← →</span></div>`;
      app.setBoard(m ? m.fen : line.start, { movable: 'none', lastMove: m?.uci, shapes: (m ? m.shapes : line.introShapes) || [] });
    }
    const viewTo = i => { const l = ET.courseChapters(course(C.open))[C.view[0]].lines[C.view[1]]; C.i = Math.max(0, Math.min(l.moves.length, i)); renderView(); };

    $('#tab-courses').addEventListener('click', async e => {
      const mv = e.target.closest('#courseView .mv'); if (mv) return viewTo(+mv.dataset.i + 1);
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.open) { C.open = d.open; C.view = null; return renderCourses(); }
      if (d.view) { C.view = d.view.split(',').map(Number); C.i = 0; renderCourses(); $('#courseView').scrollIntoView({ block: 'nearest' }); return; }
      const c = course(d.course || C.open);
      if (d.go) { const chs = ET.courseChapters(c); const lines = d.ch === undefined ? allLines(c) : d.line === undefined ? chs[d.ch].lines : [chs[d.ch].lines[d.line]]; return startCourse(c, lines, d.go); }
      if (d.act === 'list') { C.open = null; renderCourses(); }
      if (d.act === 'prev') viewTo(C.i - 1);
      if (d.act === 'next') viewTo(C.i + 1);
      if (d.act === 'close') { C.view = null; renderCourses(); }
      if (d.act === 'file') $('#courseFile').click();
      if (d.act === 'add') {
        const m = $('#courseUrl').value.match(/study\/([A-Za-z0-9]{8})(?:\/([A-Za-z0-9]{8}))?/);
        if (!m) return app.toast('Keine gültige Lichess-Studien-URL.');
        attempt(b, async () => addCourse(await fetchStudy(m[1], m[2]), { study: m[1], ...(m[2] ? { chapter: m[2] } : {}) }));
      }
      if (d.act === 'update') attempt(b, async () => addCourse(await fetchStudy(c.study, c.chapter), { study: c.study, chapter: c.chapter }));
      if (d.act === 'delete' && await app.askConfirm(`Kurs „${c.name}“ mit deinem Lernstand löschen? Die Studie auf Lichess bleibt erhalten.`)) {
        app.db().courses = courses().filter(x => x.id !== c.id); app.save(); C.open = C.view = null; renderCourses(); app.changed();
      }
    });
    document.addEventListener('keydown', e => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      if (app.tab() === 'train' && e.key === 'Enter' && T?.next) { e.preventDefault(); T.next(); }
      if (app.tab() === 'courses' && C.view && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); viewTo(C.i + (e.key === 'ArrowLeft' ? -1 : 1)); }
    });

    return {
      active: () => !!T, startRep, stop, onMove, render, renderCourses,
      // Brettfarbe, solange eine Linie trainiert oder gelesen wird (sonst null = Repertoire)
      color() {
        if (T) return T.s.step()?.line.color || null;
        const c = app.tab() === 'courses' && course(C.open); if (!c) return null;
        const v = C.view && ET.courseChapters(c)[C.view[0]]?.lines[C.view[1]];
        return (v || allLines(c)[0])?.color || null;
      },
      dueCourses: () => courses().reduce((a, c) => a + ET.lineCounts(allLines(c), c.cards).due, 0),
    };
  };
})();
