/* Abgleich mit der privaten Lichess-Studie, im Hintergrund wie in der Erweiterung (dort background.js).
   Eigener Worker, damit study.js und die Trainer-Seite ihre Schreibvorgänge gegenseitig bemerken. */
importScripts('shim.js', 'lib/chess.classic.js', 'core.js', 'study.js');
const { Study } = ET;
const active = async () => !!(await Study.getState()).studyId;
const ready = Study.setState({ busy: false }); // falls die App mitten im Abgleich beendet wurde

// Lag die App im Hintergrund, ist die laufende Anfrage oft tot: dann einmal wiederholen
async function sync() { const r = await Study.sync(); return r.ok ? r : Study.sync(); }

let timer = null;
ET.onExternalChange(() => { clearTimeout(timer); timer = setTimeout(async () => { if (await active()) sync(); }, 10000); });
setInterval(async () => { if (await active()) sync(); }, 6e5);

const handlers = {
  studySync: async () => { clearTimeout(timer); return (await active()) ? sync() : { ok: true }; },
  studyConnect: async msg => {
    try { const r = await Study.connect({ url: msg.url }); return { ...r, ok: r.ok !== false }; }
    catch (e) { await Study.setState({ lastError: e.message, busy: false }); return { ok: false, error: e.message, tokenUrl: e.tokenUrl }; }
  },
  studyDisconnect: async () => { await Study.disconnect(); return { ok: true }; },
};
onmessage = async e => {
  const { id, msg } = e.data; let reply;
  try { await ready; reply = await handlers[msg.type]?.(msg); } catch (err) { reply = { ok: false, error: err.message || String(err) }; }
  postMessage({ id, reply });
};
