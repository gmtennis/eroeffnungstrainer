/* Eröffnungstrainer – Synchronisierung über eine private Lichess-Studie.
   Läuft im Hintergrund-Service-Worker (background.js) und braucht ET aus core.js.

   Format in der Studie: ein Kapitel pro Repertoire (Kapitelname = Repertoirename, Brettausrichtung = Farbe).
   Die Züge stehen als Hauptlinie + Varianten im Kapitel, der Lernstand als kurzer Kommentar an der Stellung:
     {ET review r3 l0 i7 e2.60 d2026-12-11T09:00Z}
   (Zustand, Wiederholungen, Fehler, Intervall in Tagen, Leichtigkeit, nächste Fälligkeit in UTC)

   Abgleich = Drei-Wege-Vergleich gegen den Stand der letzten erfolgreichen Synchronisierung („Basis“):
   – ein Zug, der auf einer Seite neu ist, kommt dazu,
   – ein Zug, der auf einer Seite gelöscht wurde (in der Basis, dort aber nicht mehr), wird überall gelöscht,
   – beim Lernstand einer Stellung gewinnt der weiter fortgeschrittene (mehr Wiederholungen + Fehler). */
(function () {
  const ET = globalThis.ET;
  const API = 'https://lichess.org';
  const STATE_KEY = ET.LS + '.study';
  const STUDY_NAME = 'Eröffnungstrainer – Repertoire';
  const SCOPES = ['study:read', 'study:write'];
  const TOKEN_URL = 'https://lichess.org/account/oauth/token/create?scopes[]=study:read&scopes[]=study:write&description=Eroeffnungstrainer';

  const Study = { STATE_KEY, STUDY_NAME, TOKEN_URL };

  /* ---------- Zustand (Studien-ID, Basis, letzter Status) ---------- */
  Study.getState = async () => Object.assign({ studyId: '', base: {}, courseStudyId: '', courseBase: {}, lastSync: 0, lastError: '', lastResult: '', busy: false }, (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] || {});
  Study.setState = async patch => { const s = Object.assign(await Study.getState(), patch); await chrome.storage.local.set({ [STATE_KEY]: s }); return s; };
  Study.parseId = text => { const m = String(text || '').trim().match(/(?:study\/)?([A-Za-z0-9]{8})(?:[/?#]|$)/); return m ? m[1] : ''; };

  /* ---------- Lichess-API ---------- */
  async function api(token, path, { method = 'GET', form } = {}) {
    const headers = { Authorization: 'Bearer ' + token };
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    let res;
    // credentials: 'omit' – keine Browser-Cookies mitschicken, Lichess soll nur den Token sehen
    try { res = await fetch(API + path, { method, headers, cache: 'no-store', credentials: 'omit', body: form ? new URLSearchParams(form) : undefined }); }
    catch { throw new Error('Lichess nicht erreichbar (offline?).'); }
    if (res.ok) return res;
    let detail = '';
    try { const t = await res.text(); try { const j = JSON.parse(t); detail = typeof j.error === 'string' ? j.error : JSON.stringify(j.error || j); } catch { detail = t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200); } } catch {}
    // Technische Angaben für die Fehlersuche: welche Anfrage, Antwort von Lichess, Token-Rechte laut Lichess
    const have = res.headers.get('x-oauth-scopes'), need = res.headers.get('x-accepted-oauth-scopes');
    const tech = ` [${method} ${path.split('?')[0]} → ${res.status}${detail ? ': ' + detail : ''}${have !== null ? ` · Token-Rechte: ${have || 'keine'}` : ''}${need ? ` · nötig: ${need}` : ''}]`;
    if (res.status === 401) throw new Error('Lichess-Token ungültig oder abgelaufen.' + tech);
    if (res.status === 403 && /now private/i.test(detail)) throw new Error('Lichess erlaubt den Export dieser Studie nicht. Auf Lichess in der Studie ⚙ Einstellungen → „Teilen & Exportieren“ auf „Nur ich“ (bzw. „Besitzer“) stellen und speichern.' + tech);
    if (res.status === 403) throw new Error('Lichess verweigert den Zugriff.' + tech);
    if (res.status === 404) throw Object.assign(new Error('Studie nicht gefunden (gelöscht, oder dem Token fehlt „study:read“).' + tech), { code: 404 });
    if (res.status === 429) throw new Error('Lichess bremst gerade (zu viele Anfragen) – in einer Minute erneut versuchen.' + tech);
    throw new Error(`Lichess-Fehler.${tech}`);
  }
  Study.tokenInfo = async function (token) {
    const res = await fetch(API + '/api/token/test', { method: 'POST', body: token, headers: { 'Content-Type': 'text/plain' } });
    if (!res.ok) throw new Error('Token-Prüfung fehlgeschlagen (' + res.status + ').');
    const info = (await res.json())[token];
    if (!info) throw new Error('Lichess-Token ungültig oder abgelaufen.');
    const scopes = (info.scopes || '').split(',').filter(Boolean);
    return { userId: info.userId, scopes, missing: SCOPES.filter(s => !scopes.includes(s)) };
  };

  /* ---------- Lernstand <-> Kommentar ---------- */
  const isFresh = c => !c || (c.state === 'new' && !c.reps && !c.lapses);
  Study.cardComment = function (c) {
    if (isFresh(c)) return '';
    const due = new Date(Math.round((c.due || 0) / 6e4) * 6e4).toISOString().slice(0, 16) + 'Z';
    return `ET ${c.state} r${c.reps | 0} l${c.lapses | 0} i${c.interval | 0} e${(+c.ease || 2.5).toFixed(2)} d${due}`;
  };
  Study.parseCardComment = function (text) {
    const m = /\bET (new|learning|review) r(\d+) l(\d+) i(\d+) e([\d.]+) d(\d{4}-\d\d-\d\dT\d\d:\d\dZ)/.exec(text || '');
    if (!m) return null;
    return { state: m[1], reps: +m[2], lapses: +m[3], interval: +m[4], ease: +m[5], due: Date.parse(m[6]) };
  };
  const cardScore = c => (c ? (c.reps | 0) + (c.lapses | 0) : -1);

  /* ---------- Repertoire <-> Kapitel-PGN ---------- */
  Study.chapterPgn = r => ET.exportPgn(r, { comment: k => Study.cardComment(r.cards[k]) });
  // Zerlegt den Studien-Export in Kapitel: { id, name, color, rep }
  Study.parseStudyPgn = function (text) {
    const games = String(text || '').replace(/\r/g, '').split(/\n\s*\n(?=\[Event )/).filter(g => g.trim());
    return games.map(g => {
      const tag = n => { const m = new RegExp(`^\\[${n} "((?:[^"\\\\]|\\\\.)*)"\\]`, 'm').exec(g); return m ? m[1].replace(/\\(.)/g, '$1') : ''; };
      const url = tag('ChapterURL'); const id = (url.match(/\/([A-Za-z0-9]{8})\/?$/) || [])[1] || '';
      const name = tag('ChapterName') || tag('Event') || 'Kapitel';
      const color = tag('Orientation') === 'black' ? 'b' : 'w';
      const rep = { id: 'tmp', name, color, nodes: {}, cards: {} };
      const notes = new Map();
      ET.importPgn(rep, g, { onComment: (k, t) => { const c = Study.parseCardComment(t); if (c) notes.set(k, c); } });
      for (const [k, c] of notes) if (rep.cards[k]) rep.cards[k] = Object.assign(ET.newCard(), c);
      return { id, name, color, rep };
    }).filter(c => c.id);
  };

  /* ---------- Kanten (Züge) ---------- */
  function edgesOf(r) {
    const out = new Map();
    for (const [k, n] of Object.entries(r.nodes)) for (const [u, m] of Object.entries(n.moves)) out.set(k + '|' + u, { fen: n.fen, uci: u, san: m.san });
    return out;
  }
  const hasMoves = r => Object.values(r.nodes).some(n => Object.keys(n.moves).length);
  function tidy(r) {
    ET.prune(r);
    for (const [k, n] of Object.entries(r.nodes)) if (Object.keys(n.moves).length && ET.isMyTurn(r, k) && !r.cards[k]) r.cards[k] = ET.newCard();
  }
  // Fingerabdruck: Züge + Lernstand in der Form, wie er in der Studie steht
  Study.signature = function (r) {
    const e = [...edgesOf(r).keys()].sort();
    const c = Object.entries(r.cards).map(([k, c]) => [k, Study.cardComment(c)]).filter(x => x[1]).map(x => x.join('#')).sort();
    return e.join(';') + '//' + c.join(';');
  };
  // Drei-Wege-Abgleich eines lokalen Repertoires mit seinem Kapitel
  function merge3(local, remote, baseEdges) {
    tidy(local);
    const L = edgesOf(local), R = edgesOf(remote);
    let removed = 0, added = 0;
    for (const [e, v] of L) if (baseEdges.has(e) && !R.has(e)) { delete local.nodes[ET.fkey(v.fen)].moves[v.uci]; removed++; }
    for (const [e, v] of R) if (!baseEdges.has(e) && !L.has(e)) { ET.addEdge(local, v.fen, v.uci, v.san); added++; }
    tidy(local);
    for (const [k, c] of Object.entries(remote.cards)) if (local.cards[k] && cardScore(c) > cardScore(local.cards[k])) local.cards[k] = { ...c };
    return { added, removed };
  }

  /* ---------- Studie finden oder anlegen ---------- */
  async function findStudy(token, userId, name) {
    const res = await api(token, `/api/study/by/${encodeURIComponent(userId)}`);
    const list = (await res.text()).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return list.filter(s => s.name === name).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id || '';
  }
  async function createStudy(token, name) {
    const r = await api(token, '/api/study', { method: 'POST', form: { name, visibility: 'private', computer: 'everyone', explorer: 'everyone', cloneable: 'owner', shareable: 'owner', chat: 'nobody', sticky: 'false' } });
    return (await r.json()).id;
  }
  Study.connect = async function ({ url } = {}) {
    const db = await ET.loadDB(); const token = db.settings.token;
    if (!token) throw new Error('Bitte zuerst einen Lichess-Token eintragen.');
    const info = await Study.tokenInfo(token);
    if (info.missing.length) throw Object.assign(new Error(`Dem Token fehlen die Rechte: ${info.missing.join(', ')}. Bitte einen neuen Token mit diesen Rechten erstellen.`), { tokenUrl: TOKEN_URL });
    let studyId = Study.parseId(url), created = false;
    if (url && !studyId) throw new Error('Das sieht nicht wie ein Studien-Link aus (lichess.org/study/…).');
    if (!studyId) {
      studyId = await findStudy(token, info.userId, STUDY_NAME);
      if (!studyId) { studyId = await createStudy(token, STUDY_NAME); created = true; }
    }
    await api(token, `/api/study/${studyId}.pgn?clocks=false&comments=false&variations=false&_=${Date.now()}`); // Zugriff prüfen
    const prev = await Study.getState();
    await Study.setState({ studyId, base: prev.studyId === studyId ? prev.base : {}, lastError: '', user: info.userId });
    const result = await Study.sync({ reason: 'connect' });
    return { studyId, created, ...result };
  };
  Study.disconnect = async () => Study.setState({ studyId: '', base: {}, courseStudyId: '', courseBase: {}, lastError: '', lastResult: '' });

  /* ---------- Synchronisieren ---------- */
  let running = null;
  Study.sync = function (opts = {}) {
    if (running) return running;
    running = (async () => {
      await Study.setState({ busy: true });
      try {
        let r;
        for (let attempt = 0; attempt < 3; attempt++) { r = await syncOnce(opts); if (!r.retry) break; }
        if (!r.retry) r.courses = await syncCourses();
        const text = r.retry ? 'Abgleich übersprungen (gleichzeitige Änderung) – folgt gleich.' : summary(r);
        await Study.setState({ busy: false, lastSync: Date.now(), lastError: '', lastResult: text });
        return { ok: true, text, ...r };
      } catch (e) {
        await Study.setState({ busy: false, lastError: e.message || String(e) });
        return { ok: false, error: e.message || String(e) };
      }
    })().finally(() => { running = null; });
    return running;
  };
  function summary(r) {
    const parts = [];
    if (r.pulledAdd) parts.push(`${r.pulledAdd} Zug/Züge von Lichess übernommen`);
    if (r.pulledDel) parts.push(`${r.pulledDel} gelöscht`);
    if (r.pushed) parts.push(`${r.pushed} Kapitel hochgeladen`);
    if (r.newReps) parts.push(`${r.newReps} Repertoire(s) neu`);
    if (r.courses?.pulled) parts.push(`${r.courses.pulled} Kurs(e) von Lichess übernommen`);
    if (r.courses?.pushed) parts.push(`${r.courses.pushed} Kurs(e) hochgeladen`);
    if (r.courses?.deleted) parts.push(`${r.courses.deleted} Kurs(e) gelöscht`);
    return (parts.length ? parts.join(', ') : 'Alles aktuell') + (r.courses?.problems || []).map(p => ' · ⚠ ' + p).join('');
  }

  async function syncOnce() {
    const st = await Study.getState();
    if (!st.studyId) return { skipped: true };
    const db = await ET.loadDB();
    const startJson = JSON.stringify(db);
    const token = db.settings.token;
    if (!token) throw new Error('Kein Lichess-Token eingetragen.');
    const sid = st.studyId;

    const text = await (await api(token, `/api/study/${sid}.pgn?clocks=false&comments=true&variations=true&orientation=true&_=${Date.now()}`)).text();
    const remote = Study.parseStudyPgn(text);
    const remoteById = new Map(remote.map(c => [c.id, c]));
    const base = st.base || {};
    const newBase = {};
    const out = { pulledAdd: 0, pulledDel: 0, pushed: 0, newReps: 0 };
    const links = new Map(); // repId -> chapterId
    const usedChapters = new Set();
    const toDelete = [];

    // 1) Bekannte Paare (aus der letzten Synchronisierung)
    for (const [cid, b] of Object.entries(base)) {
      const rep = db.reps.find(r => r.id === b.repId);
      const ch = remoteById.get(cid);
      const bEdges = new Set(b.edges || []);
      if (rep && ch) {
        const m = merge3(rep, ch.rep, bEdges); out.pulledAdd += m.added; out.pulledDel += m.removed;
        if (ch.name !== b.name && rep.name === b.name) rep.name = ch.name; // auf Lichess umbenannt
        links.set(rep.id, cid); usedChapters.add(cid);
      } else if (rep && !ch) {
        // Kapitel auf Lichess gelöscht: lokal löschen, außer es gibt seitdem neue Züge
        tidy(rep);
        const neu = [...edgesOf(rep).keys()].some(e => !bEdges.has(e));
        if (!neu) { db.reps = db.reps.filter(r => r !== rep); out.pulledDel++; }
      } else if (!rep && ch) {
        usedChapters.add(cid);
        const neu = [...edgesOf(ch.rep).keys()].some(e => !bEdges.has(e));
        if (neu) { const nr = adopt(db, ch); links.set(nr.id, cid); out.newReps++; }
        else toDelete.push(cid); // lokal gelöscht -> auf Lichess löschen
      }
    }
    // 2) Neue Kapitel (z. B. vom anderen Rechner): gleichnamiges, noch nicht verbundenes Repertoire übernehmen
    for (const ch of remote) {
      if (usedChapters.has(ch.id)) continue;
      const linkedReps = new Set(links.keys());
      const twin = db.reps.find(r => !linkedReps.has(r.id) && r.name === ch.name && r.color === ch.color);
      if (twin) {
        const m = merge3(twin, ch.rep, new Set()); out.pulledAdd += m.added;
        links.set(twin.id, ch.id); usedChapters.add(ch.id);
      } else if (hasMoves(ch.rep)) {
        const nr = adopt(db, ch); links.set(nr.id, ch.id); usedChapters.add(ch.id); out.newReps++;
      } else toDelete.push(ch.id); // leeres fremdes Kapitel (z. B. „Chapter 1“ beim Anlegen)
    }
    if (!db.reps.length) { const n = ET.normalize({ reps: [] }); db.reps = n.reps; }
    if (!db.reps.find(r => r.id === db.active)) db.active = db.reps[0].id;
    for (const r of db.reps) tidy(r);

    // 3) Lokal speichern – aber nur, wenn sich in der Zwischenzeit nichts geändert hat
    const now = await ET.loadDB();
    if (JSON.stringify(now) !== startJson) return { retry: true };
    if (JSON.stringify(db) !== startJson) await ET.saveDB(db);

    // 4) Hochladen
    for (const rep of db.reps) {
      let cid = links.get(rep.id);
      const sig = Study.signature(rep);
      if (cid) {
        const ch = remoteById.get(cid);
        if (!ch || Study.signature(ch.rep) !== sig) {
          try { await api(token, `/api/study/${sid}/${cid}/moves`, { method: 'POST', form: { pgn: Study.chapterPgn(rep) } }); out.pushed++; }
          catch (e) { await Study.setState({ base: { ...base, ...newBase } }); throw e; }
        }
      } else {
        if (!hasMoves(rep)) continue; // leere Repertoires erst hochladen, wenn sie Züge haben
        const res = await api(token, `/api/study/${sid}/import-pgn`, { method: 'POST', form: { pgn: Study.chapterPgn(rep), name: rep.name.slice(0, 100) || 'Repertoire', orientation: rep.color === 'b' ? 'black' : 'white' } });
        const j = await res.json();
        cid = j.chapters && j.chapters[0] && j.chapters[0].id;
        if (!cid) throw new Error('Kapitel konnte nicht angelegt werden' + (j.error ? ': ' + j.error : '.'));
        out.pushed++;
      }
      newBase[cid] = { repId: rep.id, name: rep.name, color: rep.color, edges: [...edgesOf(rep).keys()] };
    }
    // 5) Gelöschte / leere Kapitel entfernen (nie das letzte Kapitel)
    const keep = Object.keys(newBase).length;
    for (const cid of toDelete) {
      if (!keep) break;
      try { await api(token, `/api/study/${sid}/${cid}`, { method: 'DELETE' }); } catch (e) { if (e.code !== 404) console.warn(e); }
    }
    await Study.setState({ base: newBase });
    return out;
  }
  function adopt(db, ch) {
    const nr = ET.newRep(ch.name, ch.color);
    nr.nodes = ch.rep.nodes; nr.cards = ch.rep.cards;
    db.reps.push(nr);
    return nr;
  }

  /* ---------- Kurse ----------
     Eigene private Studie, ein Kapitel pro Kurs. Der Kurs steht gepackt (JSON, deflate, base64url) in den Kommentaren
     einer festen Zugfolge: {ETK 1/3 …}. Bei Kursen aus Lichess-Studien stehen darin nur Link und Lernstand, die Züge holt
     sich jeder Rechner aus der Original-Studie; bei Kursen aus PGN-Dateien ist das PGN enthalten.
     Name, Farbe und Inhalt: die jüngere Änderung (updated) gewinnt. Lernstand: pro Zug der weiter fortgeschrittene. */
  const COURSE_STUDY = 'Eröffnungstrainer – Kurse';
  const CHUNK = 3000;
  const CARRIER = [[3, 6], [4, 5]].flatMap(([w, b]) => [...'abcdefgh'].flatMap(f => [f + w, f + b])); // 32 Bauernzüge
  const pipe = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
  async function pack(text) {
    let bin = ''; for (const b of await pipe(text, new CompressionStream('deflate-raw'))) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const unpack = async s => new TextDecoder().decode(await pipe(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), new DecompressionStream('deflate-raw')));

  // Einheitliche Form eines Kurses; gleicher Text = gleicher Stand
  function courseText(c) {
    const cards = Object.keys(c.cards).sort().filter(k => !isFresh(c.cards[k]))
      .map(k => { const x = c.cards[k]; return [k, x.state, x.reps | 0, x.lapses | 0, x.interval | 0, Math.round((x.due || 0) / 6e4)]; });
    return JSON.stringify({ id: c.id, name: c.name, color: c.color || '', study: c.study || '', chapter: c.chapter || '', updated: c.updated || 0, pgn: c.study ? '' : c.pgn, cards });
  }
  function courseFromText(text) {
    const d = JSON.parse(text); const { study, chapter, cards, ...rest } = d;
    return { ...rest, ...(study ? { study } : {}), ...(chapter ? { chapter } : {}),
      cards: Object.fromEntries(cards.map(([k, state, reps, lapses, interval, due]) => [k, Object.assign(ET.newCard(), { state, reps, lapses, interval, due: due * 6e4 })])) };
  }
  Study.coursePgn = async function (c) {
    const data = await pack(courseText(c)); const n = Math.ceil(data.length / CHUNK);
    if (n > CARRIER.length) throw new Error(`Der Kurs „${c.name}“ ist zu groß für den Abgleich.`);
    const moves = CARRIER.slice(0, n).map((san, i) => `${i % 2 ? `${(i + 1) / 2}...` : `${i / 2 + 1}.`} ${san} {ETK ${i + 1}/${n} ${data.slice(i * CHUNK, (i + 1) * CHUNK)}}`);
    return `[Event "Kurs"]\n[Result "*"]\n\n{Kursdaten des Eröffnungstrainers – bitte nicht bearbeiten.} ${moves.join(' ')} *\n`;
  };
  // Kapitel der Kurs-Studie: { id, course } | { id, broken } | { id, empty }
  Study.parseCourses = async function (text) {
    const out = [];
    for (const g of text.replace(/\r/g, '').split(/\n\s*\n(?=\[Event )/)) {
      const id = (/^\[ChapterURL ".*\/([A-Za-z0-9]{8})\/?"\]/m.exec(g) || [])[1]; if (!id) continue;
      const parts = [...g.matchAll(/\{\s*ETK (\d+)\/(\d+) ([^}]*)\}/g)];
      if (!parts.length) { out.push({ id, empty: true }); continue; }
      try {
        if (parts.length !== +parts[0][2]) throw new Error('unvollständig');
        out.push({ id, course: courseFromText(await unpack(parts.sort((a, b) => a[1] - b[1]).map(p => p[3].replace(/\s+/g, '')).join(''))) });
      } catch { out.push({ id, broken: true }); }
    }
    return out;
  };
  const sameCourse = (a, b) => a.study ? a.study === b.study && (a.chapter || '') === (b.chapter || '') : a.id === b.id;
  const further = (a, b) => cardScore(a) - cardScore(b) || (a?.due || 0) - (b?.due || 0); // bei Gleichstand auf allen Rechnern gleich

  async function syncCourses() {
    const st = await Study.getState(); let db = await ET.loadDB(); const token = db.settings.token;
    const out = { pulled: 0, pushed: 0, deleted: 0, problems: [] };
    let sid = st.courseStudyId, base = st.courseBase || {}, text;
    const read = () => api(token, `/api/study/${sid}.pgn?clocks=false&comments=true&variations=false&_=${Date.now()}`).then(r => r.text());
    if (sid) {
      // Studie auf Lichess gelöscht: Kurse behalten und neu hochladen
      try { text = await read(); } catch (e) { if (e.code !== 404) throw e; sid = ''; base = {}; }
    }
    if (!sid) {
      const user = st.user || (await Study.tokenInfo(token)).userId;
      sid = await findStudy(token, user, COURSE_STUDY);
      if (!sid && !db.courses.length) return out;
      if (!sid) sid = await createStudy(token, COURSE_STUDY);
      text = await read(); base = {};
      await Study.setState({ courseStudyId: sid, courseBase: base });
    }
    const remote = await Study.parseCourses(text);

    // 1) Fehlende oder geänderte Studien-Inhalte vorab laden, damit der Abgleich danach ohne Wartezeit läuft
    const pgns = new Map();
    for (const { id, course } of remote) {
      if (!course) continue;
      if (!course.study) { pgns.set(id, course.pgn); continue; }
      const mine = db.courses.find(c => sameCourse(c, course));
      if (mine ? (mine.updated || 0) >= course.updated : base[id]) continue;
      try { pgns.set(id, await (await api(token, `/api/study/${course.study}${course.chapter ? '/' + course.chapter : ''}.pgn?orientation=true&clocks=false`)).text()); }
      catch { out.problems.push(`Kurs „${course.name}“: Studie nicht abrufbar`); }
    }

    // 2) Abgleich mit dem aktuellen lokalen Stand
    db = await ET.loadDB(); const before = JSON.stringify(db);
    const links = new Map(), toDelete = [], newBase = {}; // links: Kurs-ID -> Kapitel
    const merge = (c, r, id) => {
      const newer = r.updated - (c.updated || 0);
      if (newer > 0 && pgns.has(id)) Object.assign(c, { name: r.name, color: r.color, updated: r.updated, pgn: pgns.get(id) });
      else if (!newer) Object.assign(c, { name: r.name, color: r.color });
      for (const [k, v] of Object.entries(r.cards)) if (further(v, c.cards[k]) > 0) c.cards[k] = v;
    };
    for (const r of remote) {
      const known = base[r.id];
      if (r.broken) { out.problems.push('Ein Kurs-Kapitel auf Lichess ist beschädigt. Lösch es dort, dann wird es neu angelegt.'); if (known) { newBase[r.id] = known; links.set(known, null); } continue; }
      if (r.empty) { toDelete.push(r.id); continue; }
      const mine = db.courses.find(c => known ? c.id === known : sameCourse(c, r.course));
      if (mine) {
        merge(mine, r.course, r.id);
        if (links.has(mine.id)) toDelete.push(r.id); else links.set(mine.id, r.id); // doppelt angelegt -> zusammenlegen
      } else if (known) { toDelete.push(r.id); newBase[r.id] = known; out.deleted++; } // hier gelöscht
      else if (pgns.has(r.id)) {
        const c = { ...r.course, pgn: pgns.get(r.id) }; db.courses.push(c); links.set(c.id, r.id); out.pulled++;
      }
    }
    const present = new Set(remote.map(r => r.id));
    for (const [cid, courseId] of Object.entries(base)) {
      if (present.has(cid) || links.has(courseId)) continue;
      const n = db.courses.length; db.courses = db.courses.filter(c => c.id !== courseId); out.deleted += n - db.courses.length; // auf anderem Rechner gelöscht
    }
    if (JSON.stringify(db) !== before) await ET.saveDB(db);

    // 3) Hochladen und aufräumen
    for (const c of db.courses) {
      let cid = links.get(c.id); if (cid === null) continue;
      const r = cid && remote.find(x => x.id === cid).course;
      // unterschiedliche IDs auf zwei Rechnern sind kein Unterschied
      if (!r || courseText({ ...r, id: '' }) !== courseText({ ...c, id: '' })) {
        const pgn = await Study.coursePgn(c);
        if (cid) await api(token, `/api/study/${sid}/${cid}/moves`, { method: 'POST', form: { pgn } });
        else {
          const j = await (await api(token, `/api/study/${sid}/import-pgn`, { method: 'POST', form: { pgn, name: c.name.slice(0, 80) || 'Kurs' } })).json();
          cid = j.chapters?.[0]?.id; if (!cid) throw new Error('Kurs konnte nicht angelegt werden' + (j.error ? ': ' + j.error : '.'));
        }
        out.pushed++;
      }
      newBase[cid] = c.id;
    }
    await Study.setState({ courseBase: { ...newBase } });
    for (const cid of toDelete) {
      // Das letzte Kapitel ersetzt Lichess durch ein leeres – leere deshalb nur neben echten Kursen löschen
      if (remote.find(r => r.id === cid).empty && !Object.keys(newBase).length) continue;
      try { await api(token, `/api/study/${sid}/${cid}`, { method: 'DELETE' }); } catch (e) { if (e.code !== 404) throw e; }
      delete newBase[cid];
    }
    await Study.setState({ courseBase: newBase });
    return out;
  }

  ET.Study = Study;
})();
