// Speed numbers, the guided accuracy test, and the presenter text boxes.
import { PRESENTER_TEXT } from '../engine/presenter.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const engine = () => document.getElementById('memecam-engine-frame')?.contentWindow;
const tell = (msg) => engine()?.postMessage({ __memecam: 1, ...msg }, document.documentElement.getAttribute('data-memecam-origin'));

// ------------------------------------------------------------------ speed
let onEvent = null;
window.addEventListener('message', (e) => {
  if (e.source !== engine() || !e.data || e.data.__memecam !== 1) return;
  const d = e.data;
  if (d.type === 'ready') { tell({ type: 'stats', on: true }); $('test').disabled = false; }
  if (d.type === 'event' && onEvent) onEvent(d.name);
  if (d.type === 'stats') {
    $('sFps').textContent = d.fps.toFixed(0);
    $('sDelay').textContent = d.delay.toFixed(0) + ' ms';
    $('sWorst').textContent = d.worst.toFixed(0) + ' ms';
    $('sSplit').textContent = `hands ${d.hand.toFixed(1)} · body ${d.pose.toFixed(1)} · face ${d.face.toFixed(1)} · drawing ${d.other.toFixed(1)} ms at ${d.size}`;
  }
});

// --------------------------------------------------------------- accuracy
const GESTURES = {
  snap: { label: 'Snap', cue: 'Snap!', rest: 'Relax your hand' },
  cinema: { label: 'Both hands up', cue: 'Both hands up!', rest: 'Hands down' },
  facepalm: { label: 'Facepalm', cue: 'Hand over your eyes!', rest: 'Hand down' },
  fingers: { label: 'Finger count', rest: 'Hand down' },
};
const PLAN = [
  ...Array(5).fill(['snap', 'snap']), ...Array(3).fill(['cinema', 'cinema']), ...Array(3).fill(['facepalm', 'facepalm']),
  ...[1, 2, 3, 5].map((n) => ['fingers', 'fingers' + n]),
];
const TALK_S = 20;

function cue(text, sub = '', live = false) {
  $('cue').hidden = !text;
  $('cue').classList.toggle('live', live);
  $('cueText').textContent = text || '';
  $('cueSub').textContent = sub;
}

let stop = null;   // set while a test runs; ends it at once
async function runTest() {
  if (stop) { stop(); return; }
  let stopped = false;
  const halt = new Promise((_, reject) => { stop = () => { stopped = true; reject(new Error('stopped')); }; });
  const pause = (ms) => Promise.race([wait(ms), halt]);
  $('test').textContent = 'Stop test';
  $('results').hidden = true;
  const off = ['snap', 'cinema', 'facepalm'];
  const set = await chrome.storage.local.get({ snap: true, cinema: true, facepalm: true });
  const skipped = off.filter((k) => set[k] === false);
  const plan = PLAN.filter(([g]) => !skipped.includes(g));
  const res = Object.fromEntries(Object.keys(GESTURES).map((g) => [g, { n: 0, times: [] }]));
  const wrong = [];
  tell({ type: 'test', on: true });
  $('cue').scrollIntoView({ block: 'center' });
  try {
    for (const s of ['3', '2', '1']) { cue(s, 'Sit so your head and hands are in frame'); await pause(900); }
    for (const [i, [g, want]] of plan.entries()) {
      cue(GESTURES[g].rest, `${i + 1} of ${plan.length}`);
      onEvent = (name) => wrong.push(name);
      await pause(1700 + Math.random() * 900);
      const n = want.replace('fingers', '');
      cue(GESTURES[g].cue || `Hold up ${n} finger${n === '1' ? '' : 's'}!`, `${i + 1} of ${plan.length}`, true);
      const t0 = performance.now();
      const ms = await Promise.race([halt, new Promise((done) => {
        const timer = setTimeout(() => done(null), 4000);
        onEvent = (name) => {
          if (name === want) { clearTimeout(timer); done(performance.now() - t0); }
          // Finger counts pass through other numbers, and raised hands show fingers.
          else if (!name.startsWith('fingers')) wrong.push(name);
        };
      })]);
      onEvent = null;
      res[g].n++;
      if (ms !== null) res[g].times.push(ms);
      cue(ms === null ? 'Missed' : 'Got it', ms === null ? '' : (ms / 1000).toFixed(1) + ' s');
      await pause(800);
    }
    const talk = [];
    onEvent = (name) => { if (!name.startsWith('fingers')) talk.push(name); };
    for (let s = TALK_S; s > 0; s--) { cue('Talk normally, use your hands', `${s} s`); await pause(1000); }
    show(res, wrong.filter((n) => !n.startsWith('fingers')), talk, skipped);
  } catch (e) {
    if (!stopped) throw e;
  } finally {
    stop = null; onEvent = null;
    tell({ type: 'test', on: false });
    cue(null);
    $('test').textContent = 'Start test';
  }
}

function show(res, wrong, talk, skipped) {
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  $('rows').replaceChildren(...Object.entries(res).filter(([, r]) => r.n).map(([g, r]) => {
    const tr = document.createElement('tr');
    for (const t of [GESTURES[g].label, `${r.times.length} of ${r.n}`, r.times.length ? (median(r.times) / 1000).toFixed(1) + ' s' : '–']) {
      tr.append(Object.assign(document.createElement('td'), { textContent: t }));
    }
    return tr;
  }));
  const names = (a) => [...new Set(a)].map((n) => `${GESTURES[n].label.toLowerCase()} ×${a.filter((x) => x === n).length}`).join(', ');
  $('false').textContent = `False alarms while talking: ${talk.length ? names(talk) : 'none'}. Wrong effect between cues: ${wrong.length ? names(wrong) : 'none'}.`
    + (skipped.length ? ` Switched off in the popup, so not tested: ${skipped.join(', ')}.` : '');
  const snapFalse = [...wrong, ...talk].filter((n) => n === 'snap').length;
  const s = res.snap;
  $('advice').textContent = 'Times include your own reaction, usually a third of a second, plus a short hold for everything except snaps. '
    + (snapFalse > 1 ? 'Snap went off by accident: try sensitivity Low.'
      : s.n && s.times.length < 4 ? 'Snaps were missed: add light, keep your whole hand in frame, or try sensitivity High.'
        : 'These settings suit you.');
  $('results').hidden = false;
  $('results').scrollIntoView({ block: 'nearest' });
}
$('test').addEventListener('click', runTest);

// --------------------------------------------------------- presenter text
const saved = await chrome.storage.local.get(PRESENTER_TEXT);
for (const k of Object.keys(PRESENTER_TEXT)) {
  $(k).value = saved[k];
  let timer = 0;
  $(k).addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await chrome.storage.local.set({ [k]: $(k).value }); $('saved').textContent = 'Saved.'; }
      catch (e) { $('saved').textContent = 'Could not save: ' + ((e && e.message) || e); }
    }, 300);
  });
}
