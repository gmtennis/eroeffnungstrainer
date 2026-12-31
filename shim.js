/* Ersetzt in der Web-App die Teile der Browser-Erweiterung, die der Trainer benutzt:
   chrome.storage (hier IndexedDB) und die Nachrichten an den Hintergrundprozess (hier sync-worker.js).
   Läuft auf der Seite und im Worker. Änderungen meldet jede Seite nur den anderen, nicht sich selbst. */
(function () {
  let conn = null;
  const open = () => conn ||= new Promise((res, rej) => {
    const r = indexedDB.open('eroeffnungstrainer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { r.result.onclose = () => { conn = null; }; res(r.result); };
    r.onerror = () => rej(r.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode), out = fn(t.objectStore('kv'));
      t.oncomplete = () => res(out.result); t.onerror = t.onabort = () => rej(t.error);
    });
  };
  // iOS trennt die Verbindung manchmal, während die App im Hintergrund liegt: einmal neu öffnen
  const tx = (mode, fn) => run(mode, fn).catch(() => { conn = null; return run(mode, fn); });

  const channel = new BroadcastChannel('eroeffnungstrainer'), listeners = [];
  channel.onmessage = e => listeners.forEach(cb => cb({ [e.data.key]: { newValue: e.data.value } }, 'local'));
  const chrome = globalThis.chrome ||= {};
  chrome.storage = {
    local: {
      async get(key) { const v = await tx('readonly', s => s.get(key)); return v === undefined ? {} : { [key]: v }; },
      async set(obj) {
        for (const [key, v] of Object.entries(obj)) {
          const value = structuredClone(v);
          await tx('readwrite', s => s.put(value, key)); channel.postMessage({ key, value });
        }
      },
    },
    onChanged: { addListener: cb => listeners.push(cb) },
  };

  if (!globalThis.document) return; // ab hier nur auf der Seite
  const worker = new Worker('sync-worker.js'), waiting = new Map(); let seq = 0;
  worker.onmessage = e => { waiting.get(e.data.id)?.(e.data.reply); waiting.delete(e.data.id); };
  chrome.runtime = { sendMessage: msg => new Promise(res => { waiting.set(++seq, res); worker.postMessage({ id: seq, msg }); }) };
  chrome.tabs = { create: ({ url }) => window.open(url, '_blank') };
  if (!location.hash) history.replaceState(null, '', '#tab=train');
})();
