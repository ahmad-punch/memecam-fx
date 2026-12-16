// Presenter tools: effects for teaching and talks. All are off until you turn
// them on with a key or the remote, so they never surprise anyone in a call.
//   headline  big text behind you          points  fingers 1-5 show a card
//   vision    shows what the AI tracks     pen     draw in the air
//   prompt    a prompt that types itself   zoom    punch in on your face
//   orb       energy between your hands
import { FaceLandmarker, HandLandmarker, PoseLandmarker } from '../lib/vision_bundle.mjs';

export const PRESENTER_TEXT = {
  headlines: 'AI IS YOUR TEAMMATE\nASK. CHECK. REFINE.\nYOUR TURN',
  points: 'Give it context\nShow an example\nSay what format you want\nCheck the answer\nRefine and go again',
  prompts: 'Write an email to a client.\nWrite a 5-line email to a client whose delivery is a week late. Be warm, give the new date (Friday), and make no excuses.',
};

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const HEAVY = '"Arial Black", "Helvetica Neue", Impact, system-ui, sans-serif';
const PEN_LIFE = 8000;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
const backOut = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);
const toward = (v, target, step) => v + Math.sign(target - v) * Math.min(Math.abs(target - v), step);

// ---------------------------------------------------------------- hand shapes
// Works on one hand's 21 landmarks, in frame-height units so that sideways and
// upright distances compare fairly (aspect = width / height).
const dist = (lm, a, b, asp) => Math.hypot((lm[a].x - lm[b].x) * asp, lm[a].y - lm[b].y);

export function fingersUp(lm, asp) {
  const size = dist(lm, 0, 9, asp) || 1e-6;
  const long = [8, 12, 16, 20].map((t) => dist(lm, t, 0, asp) > dist(lm, t - 2, 0, asp) * 1.12);
  const thumb = dist(lm, 4, 17, asp) > dist(lm, 3, 17, asp) * 1.08 && dist(lm, 4, 5, asp) > size * 0.42;
  return [thumb, ...long];
}
export const isPointing = (lm, asp) => { const f = fingersUp(lm, asp); return f[1] && !f[2] && !f[3] && !f[4]; };
const isUpright = (lm, asp) => lm[0].y - lm[9].y > dist(lm, 0, 9, asp) * 0.6;
const palm = (lm) => ({ x: (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3 });

// Total fingers held up on purpose: upright hands only, 1 to 5.
export function countFingers(hands, asp) {
  let n = 0;
  for (const lm of hands) if (isUpright(lm, asp)) n += fingersUp(lm, asp).filter(Boolean).length;
  return n >= 1 && n <= 5 ? n : 0;
}

function wrap(g, text, maxW) {
  const out = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    const next = cur ? cur + ' ' + word : word;
    if (cur && g.measureText(next).width > maxW) { out.push(cur); cur = word; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

export function createPresenter(text) {
  const on = { vision: false, points: false, pen: false, zoom: false, orb: false };
  let W = 1, H = 1, asp = 16 / 9, accent = '#ffcf4a', ink = '#1a1520';

  // ------------------------------------------------------------- actions
  let headIdx = -1, headAt = 0, headLayout = null;
  let promptIdx = -1, promptAt = 0;

  function action(name, now) {
    if (name === 'headline') {
      headIdx++; headAt = now; headLayout = null;
      if (headIdx >= lines(text.headlines).length) headIdx = -1;
    } else if (name === 'prompt') {
      promptIdx++; promptAt = now;
      if (promptIdx >= lines(text.prompts).length) promptIdx = -1;
    } else if (name in on) {
      on[name] = !on[name];
      if (name === 'points') card = null;
      if (name === 'pen') strokes = [];
      if (name === 'orb') orbC = 0;
    } else return false;
    return true;
  }
  function clear() {
    for (const k of Object.keys(on)) on[k] = false;
    headIdx = promptIdx = -1; card = null; strokes = []; orbC = 0;
  }

  // -------------------------------------------------------------- updates
  let stableN = 0, stableSince = 0, stableAt = null, reported = 0, countLast = -1e9;
  let card = null;                 // { n, text, at, seen }
  let strokes = [], penDown = false, penLast = -1e9, tip = null;
  let orbC = 0, orbL = null, orbR = null, orbSeen = -1e9, sparks = [], orbT = 0;
  let z = 1, zx = 0.5, zy = 0.4;
  let hands = [], body = null, face = null;

  // A count has to be held still for a moment, so talking with your hands
  // doesn't set it off. Returns the number once, when it locks in.
  function updateCount(now) {
    const n = countFingers(hands, asp);
    const up = hands.find((lm) => isUpright(lm, asp));
    const at = up ? palm(up) : null;
    const moved = at && stableAt ? Math.hypot((at.x - stableAt.x) * asp, at.y - stableAt.y) > 0.09 : false;
    if (!n) { if (now - countLast > 300) { stableN = 0; reported = 0; } return 0; }
    countLast = now;
    if (n !== stableN || moved) { if (n !== stableN) reported = 0; stableN = n; stableSince = now; stableAt = at; return 0; }
    if (now - stableSince < 450 || reported === n) return 0;
    reported = n;
    return n;
  }

  function update(f) {
    ({ W, H } = f); asp = W / H;
    if (f.theme) { accent = f.theme.accent; ink = f.theme.accentInk; }
    hands = f.hands; body = f.body; face = f.face;
    const { now, dt } = f;

    const n = updateCount(now);
    if (on.points && !on.pen && !on.orb) {
      const t = n && lines(text.points)[n - 1];
      if (t) card = { n, text: t, at: now, seen: now };
      if (card && stableN === card.n) card.seen = now;
      if (card && now - card.seen > 3000) card = null;
    } else card = null;

    if (on.pen) updatePen(now);
    if (on.orb) updateOrb(now, dt);

    const target = on.zoom ? 1.6 : 1;
    z += (target - z) * (1 - Math.exp(-dt * 11));
    if (Math.abs(z - target) < 0.002) z = target;
    if (body) {
      const k = 1 - Math.exp(-dt * 4);
      zx += (body[0].x - zx) * k; zy += (body[0].y - zy) * k;
    }
    return n;
  }

  function updatePen(now) {
    const lm = hands.find((h) => isPointing(h, asp));
    strokes = strokes.filter((s) => now - s[s.length - 1].t < PEN_LIFE);
    if (!lm) { if (now - penLast > 140) { penDown = false; tip = null; } return; }
    const p = lm[8];
    tip = tip ? { x: tip.x + (p.x - tip.x) * 0.55, y: tip.y + (p.y - tip.y) * 0.55 } : { x: p.x, y: p.y };
    if (!penDown) { strokes.push([]); penDown = true; }
    penLast = now;
    const s = strokes[strokes.length - 1];
    if (!s) { penDown = false; return; }
    s.push({ x: tip.x, y: tip.y, t: now });
    if (s.length > 1200) s.shift();
  }

  function updateOrb(now, dt) {
    orbT += dt;
    if (hands.length === 2) {
      const [a, b] = hands.map(palm).sort((p, q) => p.x - q.x);
      const mix = (o, p) => (o ? { x: o.x + (p.x - o.x) * 0.5, y: o.y + (p.y - o.y) * 0.5 } : p);
      orbL = mix(orbL, a); orbR = mix(orbR, b); orbSeen = now;
    }
    const live = now - orbSeen < 350;
    orbC = toward(orbC, live ? 1 : 0, dt * 4);
    if (!orbC && !live) orbL = orbR = null;
    if (orbL && orbC > 0.2 && sparks.length < 140) {
      for (let i = 0; i < 3; i++) sparks.push({ a: Math.random() * 6.283, r: 1.1 + Math.random() * 1.5, v: 1 + Math.random() * 3, l: 1, s: Math.random() });
    }
    for (const s of sparks) { s.l -= dt * 1.5; s.r -= dt * 1.1; s.a += dt * s.v; }
    sparks = sparks.filter((s) => s.l > 0 && s.r > 0.1);
  }

  // ------------------------------------------------------------- headline
  function layoutHeadline(g, str) {
    const words = str.split(/\s+/);
    let rows = [str];
    if (str.length > 12 && words.length > 1) {
      let best = 1e9;
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
        const m = Math.max(a.length, b.length);
        if (m < best) { best = m; rows = [a, b]; }
      }
    }
    g.font = `900 100px ${HEAVY}`;
    const widest = Math.max(...rows.map((r) => g.measureText(r).width));
    const fs = Math.min(W * 0.94 / widest * 100, H * 0.46 / (rows.length * 0.95));
    const h = fs * 0.95 * rows.length;
    // Sit just above the eyes so your head overlaps the letters, not your face.
    let bottom = H * 0.52;
    if (body) {
      const eyes = (body[2].y + body[5].y) / 2 * H;
      const gap = Math.hypot((body[2].x - body[5].x) * W, (body[2].y - body[5].y) * H);
      bottom = eyes - gap * 0.2;
    }
    return { rows, fs, top: clamp(bottom - h, H * 0.04, H * 0.92 - h) };
  }

  function drawHeadline(g, now) {
    const str = lines(text.headlines)[headIdx];
    if (!str) return;
    if (!headLayout || headLayout.w !== W) headLayout = Object.assign(layoutHeadline(g, str), { w: W });
    const { rows, fs, top } = headLayout;
    const t = clamp((now - headAt) / 450, 0, 1);
    g.save();
    g.fillStyle = `rgba(0,0,0,${0.38 * t})`;
    g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${fs}px ${HEAVY}`;
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = fs * 0.12; g.shadowOffsetY = fs * 0.04;
    rows.forEach((r, i) => {
      const k = clamp(t * 1.6 - i * 0.35, 0, 1);
      if (!k) return;
      g.save();
      g.globalAlpha = k;
      g.translate(W / 2, top + fs * 0.95 * (i + 0.5));
      const s = 0.7 + 0.3 * backOut(k);
      g.scale(s, s);
      g.fillStyle = i === rows.length - 1 && rows.length > 1 ? accent : '#fff';
      g.fillText(r, 0, 0);
      g.restore();
    });
    g.restore();
  }

  // ------------------------------------------------------------ AI vision
  function edges(g, lm, conns) {
    g.beginPath();
    for (const c of conns) {
      const a = lm[c.start], b = lm[c.end];
      if (!a || !b) continue;
      g.moveTo(a.x * W, a.y * H); g.lineTo(b.x * W, b.y * H);
    }
    g.stroke();
  }
  function tag(g, lm, label, pad) {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of lm) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const x = x0 * W - pad, y = y0 * H - pad, w = (x1 - x0) * W + pad * 2, h = (y1 - y0) * H + pad * 2;
    const c = Math.min(w, h) * 0.22, fs = Math.round(H * 0.03);
    g.strokeStyle = accent; g.lineWidth = Math.max(2, H / 260);
    g.beginPath();
    for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
      g.moveTo(cx + sx * c, cy); g.lineTo(cx, cy); g.lineTo(cx, cy + sy * c);
    }
    g.stroke();
    g.font = `700 ${fs}px ${SANS}`;
    const tw = g.measureText(label).width + fs;
    const tx = clamp(x, 4, W - tw - 4), ty = clamp(y - fs * 1.7, 4, H - fs * 2);
    g.fillStyle = accent; g.beginPath(); g.roundRect(tx, ty, tw, fs * 1.5, fs * 0.3); g.fill();
    g.fillStyle = ink; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(label, tx + fs / 2, ty + fs * 0.78);
  }

  function drawVision(g, now, fps) {
    g.save();
    g.fillStyle = 'rgba(0,8,20,0.42)'; g.fillRect(0, 0, W, H);
    g.lineCap = 'round';
    if (body) {
      g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = Math.max(2, H / 240);
      edges(g, body, PoseLandmarker.POSE_CONNECTIONS.filter((c) => c.start > 10 && c.end > 10 &&
        (body[c.start].visibility ?? 1) > 0.5 && (body[c.end].visibility ?? 1) > 0.5));
    }
    if (face) {
      g.globalAlpha = 0.55; g.strokeStyle = accent; g.lineWidth = Math.max(0.6, H / 1100);
      edges(g, face, FaceLandmarker.FACE_LANDMARKS_TESSELATION);
      g.globalAlpha = 1;
      const open = Math.abs(face[13].y - face[14].y) > Math.abs(face[10].y - face[152].y) * 0.05;
      tag(g, face, `FACE · mouth ${open ? 'open' : 'closed'}`, H * 0.02);
    }
    for (const lm of hands) {
      g.strokeStyle = '#fff'; g.lineWidth = Math.max(2, H / 200);
      edges(g, lm, HandLandmarker.HAND_CONNECTIONS);
      g.fillStyle = accent;
      for (const p of lm) { g.beginPath(); g.arc(p.x * W, p.y * H, H / 130, 0, 7); g.fill(); }
      const n = fingersUp(lm, asp).filter(Boolean).length;
      tag(g, lm, `HAND · ${n} finger${n === 1 ? '' : 's'} up`, H * 0.025);
    }
    const y = ((now / 2600) % 1) * H;
    const sg = g.createLinearGradient(0, y - H * 0.09, 0, y);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(1, 'rgba(255,255,255,0.22)');
    g.fillStyle = sg; g.fillRect(0, y - H * 0.09, W, H * 0.09);
    const fs = Math.round(H * 0.03);
    g.font = `600 ${fs}px ${SANS}`; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillStyle = '#fff';
    g.shadowColor = '#000'; g.shadowBlur = fs * 0.4;
    g.fillText(`What the AI sees · 3 models on this laptop · ${fps.toFixed(0)} fps`, W * 0.025, H * 0.97);
    g.restore();
  }

  // ------------------------------------------------------------- air pen
  function drawPen(g, now) {
    g.save();
    g.lineCap = g.lineJoin = 'round';
    for (const s of strokes) {
      if (s.length < 2) continue;
      g.globalAlpha = clamp((PEN_LIFE - (now - s[s.length - 1].t)) / 1200, 0, 1);
      g.beginPath();
      g.moveTo(s[0].x * W, s[0].y * H);
      for (let i = 1; i < s.length - 1; i++) {
        g.quadraticCurveTo(s[i].x * W, s[i].y * H, (s[i].x + s[i + 1].x) / 2 * W, (s[i].y + s[i + 1].y) / 2 * H);
      }
      const e = s[s.length - 1];
      g.lineTo(e.x * W, e.y * H);
      g.strokeStyle = accent; g.lineWidth = H * 0.018; g.shadowColor = accent; g.shadowBlur = H * 0.03; g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = H * 0.006; g.shadowBlur = 0; g.stroke();
    }
    g.globalAlpha = 1;
    if (tip) {
      g.fillStyle = '#fff'; g.shadowColor = accent; g.shadowBlur = H * 0.04;
      g.beginPath(); g.arc(tip.x * W, tip.y * H, H * 0.012, 0, 7); g.fill();
    }
    g.restore();
  }

  // ----------------------------------------------------------------- orb
  function bolt(g, x0, y0, x1, y1, jag) {
    g.beginPath(); g.moveTo(x0, y0);
    for (let i = 1; i < 7; i++) {
      const k = i / 7;
      g.lineTo(x0 + (x1 - x0) * k + (Math.random() - 0.5) * jag, y0 + (y1 - y0) * k + (Math.random() - 0.5) * jag);
    }
    g.lineTo(x1, y1); g.stroke();
  }
  function drawOrb(g) {
    if (!orbL || !orbR || orbC <= 0) return;
    const ax = orbL.x * W, ay = orbL.y * H, bx = orbR.x * W, by = orbR.y * H;
    const cx = (ax + bx) / 2, cy = (ay + by) / 2;
    const r = clamp(Math.hypot(bx - ax, by - ay) * 0.27, H * 0.03, H * 0.3) * orbC * (1 + 0.04 * Math.sin(orbT * 9));
    g.save();
    g.globalCompositeOperation = 'lighter';
    const halo = g.createRadialGradient(cx, cy, 0, cx, cy, r * 2.3);
    halo.addColorStop(0, '#ffffff'); halo.addColorStop(0.22, accent); halo.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.85 * orbC; g.fillStyle = halo;
    g.beginPath(); g.arc(cx, cy, r * 2.3, 0, 7); g.fill();
    g.globalAlpha = orbC; g.strokeStyle = '#fff'; g.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      g.save(); g.translate(cx, cy); g.rotate(orbT * (0.8 + i * 0.5) * (i % 2 ? -1 : 1) + i);
      g.lineWidth = Math.max(1.5, r * 0.035); g.globalAlpha = 0.75 * orbC;
      g.beginPath(); g.ellipse(0, 0, r * 1.15, r * (0.3 + i * 0.2), 0, 0.3, 4.6); g.stroke();
      g.restore();
    }
    g.lineWidth = Math.max(1.5, H / 320); g.shadowColor = accent; g.shadowBlur = H * 0.02;
    for (const [x, y] of [[ax, ay], [bx, by]]) { bolt(g, x, y, cx, cy, r * 0.35); bolt(g, x, y, cx, cy, r * 0.5); }
    g.shadowBlur = 0; g.fillStyle = '#fff';
    for (const s of sparks) {
      g.globalAlpha = s.l * orbC;
      g.beginPath(); g.arc(cx + Math.cos(s.a) * s.r * r, cy + Math.sin(s.a) * s.r * r, H * (0.002 + 0.004 * s.s), 0, 7); g.fill();
    }
    g.restore();
  }

  // ---------------------------------------------------------------- cards
  function drawCard(g, now) {
    if (!card) return;
    const t = clamp((now - card.at) / 380, 0, 1);
    const out = clamp((3000 - (now - card.seen)) / 300, 0, 1);
    const fs = H * 0.062, R = H * 0.095, pad = H * 0.035;
    g.save();
    g.font = `800 ${fs}px ${SANS}`;
    const rows = wrap(g, card.text, W * 0.3).slice(0, 3);
    const tw = Math.max(...rows.map((r) => g.measureText(r).width));
    const bw = R * 1.25 + tw + pad * 1.6, bh = Math.max(R * 1.35, rows.length * fs * 1.15 + pad * 1.4);
    const left = !body || body[0].x > 0.5;   // the side you're not standing on
    const x = left ? W * 0.04 + R : W * 0.96 - bw, y = H * 0.68;
    g.globalAlpha = Math.min(1, t * 2) * out;
    g.translate((left ? -1 : 1) * W * 0.12 * Math.pow(1 - t, 3), 0);
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = H * 0.03; g.shadowOffsetY = H * 0.008;
    g.fillStyle = '#fff'; g.beginPath(); g.roundRect(x, y - bh / 2, bw, bh, H * 0.025); g.fill();
    g.shadowColor = 'transparent';
    g.fillStyle = '#111'; g.textAlign = 'left'; g.textBaseline = 'middle';
    rows.forEach((r, i) => g.fillText(r, x + R * 1.25, y + (i - (rows.length - 1) / 2) * fs * 1.15));
    const s = backOut(t);
    g.translate(x, y); g.scale(s, s);
    g.fillStyle = accent; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
    g.fillStyle = ink; g.textAlign = 'center'; g.font = `900 ${R * 1.25}px ${HEAVY}`;
    g.fillText(String(card.n), 0, R * 0.06);
    g.restore();
  }

  function drawPrompt(g, now) {
    const all = lines(text.prompts), str = all[promptIdx];
    if (!str) return;
    const el = now - promptAt, t = clamp(el / 300, 0, 1);
    const fs = H * 0.048, pad = H * 0.034, bw = W * 0.78;
    g.save();
    g.font = `600 ${fs}px ${SANS}`;
    const rows = wrap(g, str, bw - pad * 2).slice(0, 5);
    const bh = rows.length * fs * 1.3 + pad * 2 + fs * 0.85;
    const x = (W - bw) / 2, y = H * 0.95 - bh + H * 0.1 * Math.pow(1 - t, 3);
    g.globalAlpha = t;
    g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = H * 0.04;
    g.fillStyle = 'rgba(18,18,24,0.94)'; g.beginPath(); g.roundRect(x, y, bw, bh, H * 0.035); g.fill();
    g.shadowColor = 'transparent';
    g.strokeStyle = accent; g.lineWidth = Math.max(2, H / 300); g.stroke();
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillStyle = accent; g.font = `700 ${fs * 0.62}px ${SANS}`;
    g.fillText(`PROMPT ${promptIdx + 1} OF ${all.length}`, x + pad, y + pad * 0.8);
    g.font = `600 ${fs}px ${SANS}`; g.fillStyle = '#fff';
    let left = Math.floor(Math.max(0, el - 350) / 1000 * 34);
    for (let i = 0; i < rows.length; i++) {
      const part = rows[i].slice(0, left);
      const ty = y + pad + fs * 0.85 + i * fs * 1.3;
      g.fillText(part, x + pad, ty);
      const last = left <= rows[i].length || i === rows.length - 1;
      if (last) {
        if (now % 900 < 520) { g.fillStyle = accent; g.fillRect(x + pad + g.measureText(part).width + fs * 0.1, ty, fs * 0.1, fs); }
        break;
      }
      left -= rows[i].length + 1;
    }
    g.restore();
  }

  return {
    on, action, clear, update, drawHeadline, drawVision, drawPen, drawOrb, drawCard, drawPrompt,
    get headline() { return headIdx >= 0; },
    get active() {
      return headIdx >= 0 || promptIdx >= 0 || on.vision || on.pen || on.orb || on.zoom || z > 1 || !!card;
    },
    // Crop of the frame to show while punched in, or null.
    zoomRect() {
      if (z <= 1) return null;
      const w = W / z, h = H / z;
      return { x: clamp(zx * W - w / 2, 0, W - w), y: clamp(zy * H - h * 0.42, 0, H - h), w, h };
    },
  };
}
