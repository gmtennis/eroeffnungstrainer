/* Handy-Oberfläche über dem Trainer, aufgebaut wie der Woodpecker-Trainer: Leiste unten, Einrichtung,
   Trainings-Vollbild. Die Logik bleibt in trainer.js/training.js; hier wird nur gespiegelt und weitergeklickt. */
import './trainer.js';

const ET = globalThis.ET, { esc } = ET;
const STUDY_KEY = ET.LS + '.study';
const $ = s => document.querySelector(s);
const el = (tag, id, html = '') => Object.assign(document.createElement(tag), { id, innerHTML: html });
const svg = d => `<svg viewBox="0 0 24 24">${d}</svg>`;
const state = async () => (await chrome.storage.local.get(STUDY_KEY))[STUDY_KEY] || {};
const sync = () => chrome.runtime.sendMessage({ type: 'studySync' });

/* ---------- Vibration ---------- */
// iOS: nur über einen Schalter möglich; echte Tipper darauf gehen immer (die Knöpfe unten sind Schalter)
const hapticLabel = el('label', '', '<input type="checkbox" switch tabindex="-1">'); hapticLabel.hidden = true;
document.body.append(hapticLabel);
function haptic() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  if (navigator.vibrate) navigator.vibrate(12); else hapticLabel.click();
}

/* ---------- Leiste unten ---------- */
const TABS = {
  train: ['Training', '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>'],
  courses: ['Kurse', '<path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14"/>'],
  build: ['Repertoire', '<path d="M4 4h16v16H4zM12 4v16M4 12h16"/>'],
  tree: ['Baum', '<path d="M6 4v16M6 8h6M6 16h6"/><circle cx="15" cy="8" r="2.5"/><circle cx="15" cy="16" r="2.5"/>'],
  games: ['Partien', '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'],
  settings: ['Mehr', '<path d="M4 7h16M4 12h16M4 17h16"/>'],
};
for (const [name, [label, icon]] of Object.entries(TABS)) {
  const b = $(`#tabs [data-tab="${name}"]`);
  b.insertAdjacentHTML('afterbegin', `<span class="m-tab">${svg(icon)}<i>${label}</i></span>`);
  b.addEventListener('click', () => window.scrollTo(0, 0));
}

/* ---------- Sync-Anzeige ---------- */
const pill = el('button', 'm-sync'); $('header h1').after(pill);
function renderPill(st) {
  pill.className = st.lastError ? 'bad' : '';
  pill.textContent = st.busy ? 'Lichess ⟳' : st.lastError ? 'Lichess ⚠' : 'Lichess ✓';
  pill.classList.toggle('hidden', !st.studyId);
}
chrome.storage.onChanged.addListener(ch => { if (ch[STUDY_KEY]) renderPill(ch[STUDY_KEY].newValue); });
pill.onclick = () => $('#studySyncNow').click();
state().then(renderPill);
// Beim Weglegen hochladen, beim Zurückkommen holen
document.addEventListener('visibilitychange', () => sync());

/* ---------- Repertoire-Auswahl auf der Startseite ---------- */
const reps = el('div', 'm-reps'); $('#trainStart').before(reps);
function renderReps() {
  const { DB } = window.__app;
  reps.innerHTML = DB.reps.map(r => {
    const c = ET.repCounts(r, DB.settings);
    return `<button data-id="${r.id}" class="${r.id === window.__app.rep().id ? 'sel' : ''}"><i class="${r.color}"></i><span><b>${esc(r.name)}</b><small>${c.learned} gelernt · ${c.fresh} neu</small></span>${c.due ? `<em>${c.due}</em>` : ''}</button>`;
  }).join('');
}
reps.onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  $('#repSelect').value = b.dataset.id; $('#repSelect').dispatchEvent(new Event('change'));
};
new MutationObserver(renderReps).observe($('#repSelect'), { childList: true });
renderReps();

/* ---------- Training: Kopf, Rückmeldung, Knöpfe ---------- */
const top = el('div', 'm-top', `<button aria-label="Training beenden">${svg('<path d="M15 5l-7 7 7 7"/>')}</button><b></b><span></span>`);
const tile = el('div', 'm-tile'), bar = el('div', 'm-bar');
$('main').prepend(top, tile); $('main').append(bar);
top.querySelector('button').onclick = () => $('#trainStop').click();
const BAR = {
  skip: ['Überspringen', '#trainSkip', '<path d="M5 5l9 7-9 7zM18 5v14"/>'],
  hint: ['Lösung', '#trainHint', '<path d="M6 21V4h11l-2 4 2 4H6"/>'],
  next: ['Weiter', '#trainNext', '<path d="M7 5l12 7-12 7z" fill="currentColor"/>'],
};
for (const [name, [label, target, icon]] of Object.entries(BAR)) {
  const l = el('label', 'mb-' + name, `<input type="checkbox" switch aria-label="${label}">${svg(icon)}<span>${label}</span>`);
  l.firstChild.onclick = e => { e.target.blur(); navigator.vibrate?.(12); $(target).click(); };
  bar.append(l);
}
let lastFeedback = '';
function renderTraining() {
  const fb = $('#trainFeedback'), kind = ['good', 'bad'].find(c => fb.classList.contains(c)) || 'info';
  const [, no = '', of = '', rest = ''] = /^Linie (\d+) von (\d+) · (.*)$/.exec($('#trainProgress').textContent) || [];
  const waiting = !$('#trainNext').classList.contains('hidden');
  const color = $('#board').classList.contains('orientation-black') ? 'black' : 'white';
  top.querySelector('b').textContent = $('#trainTitle').textContent;
  top.querySelector('span').textContent = no && `${no}/${of}`;
  tile.className = kind;
  tile.innerHTML = `${kind === 'info' ? `<span class="ic king cg-wrap"><piece class="king ${color}"></piece></span>` : `<span class="ic">${kind === 'good' ? '✓' : '✕'}</span>`}
    <div><b>${esc(fb.textContent.replace(/^[✓✗]\s*/, ''))}</b><span>${esc(rest)}</span></div>`;
  $('#mb-next input').disabled = !waiting;
  $('#mb-next span').textContent = waiting ? $('#trainNext').textContent.replace(' (Enter)', '') : 'Weiter';
  $('#mb-next').classList.toggle('on', waiting);
  $('#mb-hint input').disabled = waiting;
  const now = kind + fb.textContent;
  if (now !== lastFeedback && kind !== 'info') haptic();
  lastFeedback = now;
}

/* ---------- Ansicht an den Zustand des Trainers anpassen ---------- */
let layout = '';
function update() {
  const tab = $('#tabs .on').dataset.tab, training = tab === 'train' && !$('#trainRun').classList.contains('hidden');
  const reading = tab === 'courses' && !!$('#courseView:not(.hidden)');
  if (training) renderTraining();
  const now = [tab, training, reading].join(); if (now === layout) return;
  const ended = layout.startsWith('train,true') && !training; layout = now;
  document.body.dataset.tab = tab;
  document.body.classList.toggle('training', training);
  document.body.classList.toggle('reading', reading);
  document.body.classList.toggle('no-board', !training && !reading && tab !== 'build' && tab !== 'tree');
  if (!training) $('#trainLine').scrollTop = 0;
  window.scrollTo(0, 0);
  document.body.dispatchEvent(new Event('chessground.resize'));
  if (ended) sync(); // Einheit fertig: gleich hochladen
}
let queued = false;
new MutationObserver(() => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; update(); }); } })
  .observe($('#side'), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
new MutationObserver(update).observe($('#trainNext'), { attributes: true, attributeFilter: ['class'] });
update();

/* ---------- Einrichtung beim ersten Start ---------- */
function setup() {
  const box = el('div', 'm-setup', `<div class="panel">
    <h1>iPhone verbinden</h1>
    <p>Repertoire, Kurse und Lernstand liegen in privaten Studien auf deinem Lichess-Konto. Diese App gleicht sie mit
      einem <b>Lichess-Token</b> ab, der nur auf diesem Gerät gespeichert wird.</p>
    <ol>
      <li>Leg die App zuerst auf den Home-Bildschirm und öffne sie dort: Safari und die App auf dem Home-Bildschirm speichern getrennt.</li>
      <li><a href="https://lichess.org/account/oauth/token/create?scopes[]=study:read&scopes[]=study:write&description=Eroeffnungstrainer+iPhone" target="_blank" rel="noopener">Token auf Lichess erstellen</a>
        (die Rechte sind schon angekreuzt), kopieren und hier einfügen.</li>
    </ol>
    <div class="err"></div>
    <label for="m-token">Token</label><input id="m-token" type="password" autocomplete="off" placeholder="lip_…">
    <button class="primary">Verbinden</button></div>`);
  document.body.append(box); document.body.classList.add('setup');
  const btn = box.querySelector('button'), err = box.querySelector('.err');
  btn.onclick = async () => {
    const token = $('#m-token').value.trim(); if (!token) { err.textContent = 'Bitte den Token einfügen.'; return; }
    btn.disabled = true; btn.textContent = 'Verbinde …'; err.textContent = '';
    navigator.storage?.persist?.(); // iOS soll die Daten nicht aufräumen
    let db = await ET.loadDB(); db.settings.token = token; await ET.saveDB(db);
    const r = await chrome.runtime.sendMessage({ type: 'studyConnect' });
    if (!r.ok) { err.textContent = r.error; btn.disabled = false; btn.textContent = 'Verbinden'; return; }
    // die leeren Start-Repertoires braucht es nicht mehr, sobald eigene da sind
    db = await ET.loadDB(); const own = db.reps.filter(x => Object.values(x.nodes).some(n => Object.keys(n.moves).length));
    if (own.length) { db.reps = own; db.active = own[0].id; await ET.saveDB(db); }
    location.reload();
  };
}
state().then(st => { if (!st.studyId) setup(); });
