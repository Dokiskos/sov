// SOV Wrapped's music, made on the spot with Web Audio (no file, no licence): a warm four-chord
// loop with a soft beat and an arpeggio, and a chime on each new slide.

const BPM = 96;
const BEAT = 60 / BPM;
/** I–V–vi–IV in C, as MIDI notes. */
const CHORDS = [
  [48, 55, 60, 64],
  [43, 55, 59, 62],
  [45, 57, 60, 64],
  [41, 53, 57, 60],
];
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

export interface Music {
  chime: () => void;
  setMuted: (m: boolean) => void;
  stop: () => void;
}

/** The step a note falls on, for the bar and beat: 16 steps a bar, a chord a bar. */
export function noteAt(step: number): { chord: number[]; arp: number | null; kick: boolean; hat: boolean } {
  const bar = Math.floor(step / 16) % CHORDS.length;
  const chord = CHORDS[bar];
  const s = step % 16;
  return { chord, arp: s % 2 === 0 ? chord[(s / 2) % chord.length] + 12 : null, kick: s % 4 === 0, hat: s % 4 === 2 };
}

export function startMusic(): Music | null {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  const master = ctx.createGain();
  master.gain.value = 0;
  master.gain.linearRampToValueAtTime(0.32, ctx.currentTime + 2.5); // fades in
  const verb = ctx.createDelay();
  verb.delayTime.value = BEAT * 0.75;
  const fb = ctx.createGain();
  fb.gain.value = 0.28;
  verb.connect(fb).connect(verb);
  verb.connect(master);
  master.connect(ctx.destination);

  const tone = (f: number, at: number, len: number, type: OscillatorType, vol: number, echo = false) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g).connect(master);
    if (echo) g.connect(verb);
    o.start(at);
    o.stop(at + len + 0.05);
  };
  const kick = (at: number) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(120, at);
    o.frequency.exponentialRampToValueAtTime(40, at + 0.18);
    g.gain.setValueAtTime(0.55, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
    o.connect(g).connect(master);
    o.start(at);
    o.stop(at + 0.3);
  };
  const noise = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, a) => (a[i] = Math.random() * 2 - 1));
  const hat = (at: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.value = 0.08;
    s.connect(f).connect(g).connect(master);
    s.start(at);
  };

  // schedules a little ahead, the usual way to keep Web Audio in time
  const step = BEAT / 4;
  let next = ctx.currentTime + 0.1;
  let n = 0;
  const tick = setInterval(() => {
    while (next < ctx.currentTime + 0.3) {
      const s = noteAt(n);
      if (n % 16 === 0) for (const m of s.chord) tone(hz(m), next, BEAT * 4, "triangle", 0.06);
      if (s.arp !== null) tone(hz(s.arp), next, BEAT * 0.9, "sine", 0.07, true);
      if (s.kick && n >= 32) kick(next); // the beat comes in after two bars
      if (s.hat && n >= 64) hat(next);
      next += step;
      n++;
    }
  }, 50);

  return {
    chime: () => {
      const at = ctx.currentTime;
      [84, 88, 91].forEach((m, i) => tone(hz(m), at + i * 0.07, 1.2, "sine", 0.09, true));
    },
    setMuted: (m) => master.gain.setTargetAtTime(m ? 0 : 0.32, ctx.currentTime, 0.1),
    stop: () => {
      clearInterval(tick);
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
      setTimeout(() => void ctx.close(), 1200);
    },
  };
}
