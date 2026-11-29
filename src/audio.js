// Tiny WebAudio synth: every sound is generated, no audio files.
let ctx = null, master = null, noiseBuf = null;
let muted = localStorage.getItem('gfr_muted') === '1';
const VOL = 0.5;

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOL;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem('gfr_muted', m ? '1' : '0');
  if (master) master.gain.value = m ? 0 : VOL;
}

function tone({ type = 'sine', f0, f1, dur, vol = 0.3, delay = 0 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.03);
}
function noise(dur, vol, f0 = 3000, f1 = 200) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass';
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(master);
  s.start(t); s.stop(t + dur);
}

export const sfx = {
  flip(up) { tone({ type: 'triangle', f0: up ? 330 : 660, f1: up ? 990 : 300, dur: 0.13, vol: 0.28 }); noise(0.08, 0.08, 6000, 1500); },
  land() { tone({ type: 'sine', f0: 140, f1: 70, dur: 0.07, vol: 0.18 }); },
  nearMiss() { tone({ type: 'sine', f0: 1046, dur: 0.09, vol: 0.2 }); tone({ type: 'sine', f0: 1568, dur: 0.16, vol: 0.2, delay: 0.07 }); },
  death() { noise(0.5, 0.55); tone({ type: 'sawtooth', f0: 260, f1: 35, dur: 0.55, vol: 0.28 }); },
  milestone() { [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'square', f0: f, dur: 0.1, vol: 0.07, delay: i * 0.06 })); },
  revive() { tone({ type: 'triangle', f0: 200, f1: 1200, dur: 0.4, vol: 0.25 }); },
  click() { tone({ type: 'sine', f0: 700, dur: 0.05, vol: 0.12 }); },
};
