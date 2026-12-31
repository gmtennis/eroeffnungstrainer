/* Stockfish im Opening Explorer (Trainer-Seite der Erweiterung und lokale HTML-Version).
   Die Engine liegt in lib/stockfish/ und läuft als Web Worker auf diesem Rechner. Sie wird erst beim Einschalten geladen. */
(function () {
  const DIR = new URL('lib/stockfish/', document.currentScript.src).href;
  const RELEASES = 'https://github.com/nmrugg/stockfish.js/releases';
  const LINES = 3, SECONDS = 20, PV_MOVES = 8;

  // Bewertung aus Sicht von Weiß, wie auf Lichess
  function scoreText(type, value, whiteToMove) {
    const v = whiteToMove ? value : -value;
    if (type === 'mate') return '#' + v;
    return (v > 0 ? '+' : '') + (v / 100).toFixed(1);
  }
  const isNewer = (a, b) => {
    const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
    return false;
  };
  async function getJson(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  globalThis.mountEngine = function (root, { Chess, tryMove, moveNumText, plyOfFen, onPlay }) {
    root.innerHTML = `<div class="row" style="margin-top:0">
        <label style="margin:0;display:flex;gap:6px;align-items:center;color:var(--text);font-size:13px"><input type="checkbox" class="enOn"> <span class="enName">Stockfish</span></label>
        <span class="muted enInfo" style="font-size:12px"></span>
        <button class="small enCheck" style="margin-left:auto">Auf neue Version prüfen</button>
      </div>
      <div class="enUpdate hidden" style="font-size:12px;margin:0 0 6px"></div>
      <div class="enLines" style="margin-bottom:8px"></div>`;
    const q = s => root.querySelector(s);
    const info = t => { q('.enInfo').textContent = t; };

    let worker = null, ready = false, searching = false;
    let shown = null;   // Stellung, die gerade angezeigt wird
    let pending = false; // shown muss noch an die Engine geschickt werden
    let lines = [];

    function pump() {
      if (!ready) return;
      if (searching) { worker.postMessage('stop'); return; } // weiter geht es nach „bestmove“
      if (!pending) return;
      pending = false; searching = true;
      worker.postMessage('position fen ' + shown);
      worker.postMessage(`go movetime ${SECONDS * 1000}`);
    }
    function analyse() {
      lines = []; pending = false; q('.enLines').innerHTML = '';
      if (!worker) return;
      if (ready) info('');
      if (shown) {
        const c = new Chess(shown);
        if (c.moves().length) pending = true; else info(c.inCheck() ? 'Matt' : 'Patt');
      }
      pump();
    }
    function render() {
      const start = plyOfFen(shown);
      q('.enLines').innerHTML = '<table><tbody>' + lines.filter(Boolean).map(l => {
        const c = new Chess(shown); const sans = [];
        for (const u of l.pv.slice(0, PV_MOVES)) { const m = tryMove(c, u); if (!m) break; sans.push(moveNumText(start + sans.length, m.san, !sans.length)); }
        return `<tr class="click" data-u="${l.pv[0]}"><td style="width:52px"><b>${l.score}</b></td><td><b>${sans[0]}</b> <span class="muted">${sans.slice(1).join(' ')}</span></td></tr>`;
      }).join('') + '</tbody></table>';
    }
    q('.enLines').onclick = e => { const tr = e.target.closest('tr[data-u]'); if (tr) onPlay(tr.dataset.u); };

    function onLine(line) {
      if (line === 'uciok') {
        worker.postMessage(`setoption name MultiPV value ${LINES}`);
        worker.postMessage('setoption name Hash value 64');
        worker.postMessage('isready');
      } else if (line === 'readyok') { ready = true; analyse(); }
      else if (line.startsWith('bestmove')) { searching = false; pump(); }
      else if (shown && !pending && searching) {
        const m = /^info depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).*? pv (.+)$/.exec(line);
        if (!m) return;
        lines[m[2] - 1] = { score: scoreText(m[3], +m[4], shown.split(' ')[1] === 'w'), pv: m[5].trim().split(' ') };
        info('Tiefe ' + m[1]); render();
      }
    }
    function stop(msg) {
      if (worker) worker.terminate();
      worker = null; ready = searching = pending = false; lines = [];
      q('.enOn').checked = false; q('.enLines').innerHTML = ''; info(msg);
    }
    function start() {
      const failed = () => stop(location.protocol === 'file:' ? 'Läuft nur über http://localhost („Trainer starten“) oder in der Erweiterung.' : 'Stockfish konnte nicht geladen werden.');
      info('Lade Engine …');
      try { worker = new Worker(DIR + 'stockfish.js'); } catch { failed(); return; }
      worker.onerror = failed;
      worker.onmessage = e => { if (typeof e.data === 'string') onLine(e.data); };
      worker.postMessage('uci');
      analyse();
    }
    q('.enOn').onchange = e => { if (e.target.checked) start(); else stop(''); };

    const installed = getJson(DIR + 'version.json').then(v => v.version);
    installed.then(v => { q('.enName').textContent = 'Stockfish ' + v; }, () => {});

    q('.enCheck').onclick = async e => {
      const btn = e.currentTarget, out = q('.enUpdate');
      btn.disabled = true; out.classList.remove('hidden'); out.textContent = 'Prüfe …';
      try {
        const [have, build, official] = await Promise.all([installed,
          getJson('https://registry.npmjs.org/stockfish/latest').then(d => d.version),
          getJson('https://api.github.com/repos/official-stockfish/Stockfish/releases/latest').then(d => d.tag_name.replace('sf_', ''))]);
        if (isNewer(build, have)) out.innerHTML = `<span style="color:var(--warn)">⚠ Neue Version ${build} verfügbar (installiert: ${have}).</span> <a href="${RELEASES}" target="_blank" rel="noopener">Herunterladen</a> – Schritte in ANLEITUNG.md, Abschnitt „Stockfish“.`;
        else if (parseInt(official) > parseInt(have)) out.innerHTML = `<span style="color:var(--warn)">Stockfish ${official} ist erschienen, für den Browser gibt es die Version aber noch nicht.</span> Installiert ist mit ${have} die neueste Browser-Version.`;
        else out.innerHTML = `<span style="color:#8fc94a">✓ ${have} ist die neueste Version.</span>`;
      } catch (err) { out.innerHTML = `<span style="color:var(--bad)">Prüfung fehlgeschlagen: ${err.message}</span>`; }
      btn.disabled = false;
    };

    // fen = null: nichts anzeigen (z. B. im Training). Dieselbe Stellung rechnet einfach weiter.
    return { show(fen) { if (fen === shown) return; shown = fen; analyse(); } };
  };
})();
