/* =====================================================================
   Shadow Quay — sound
   ---------------------------------------------------------------------
   Every sound here is synthesised at runtime. Nothing is sampled and no
   audio is shipped, which keeps the bundle small and the rights simple.

     · a small jazz combo: walking bass, swung ride, brushed hats and a
       Rhodes comping an eight-bar turnaround, all synthesised, all looping
     · surf that actually breaks — swell, break, then a long wash
     · gulls crying now and then from somewhere off to one side
     · short dry taps for the interface, and a wooden knock for the boxes

   The combo plays a ii–V–I turnaround in C with a swung eighth feel. It is
   mixed well under the game so it reads as a room the quay happens to be
   in, not as a soundtrack. Everything it plays sits below middle C's octave
   and has its top rolled off, which leaves the whole upper register clear
   for the interface and the boxes.

   Browsers will not let audio start on its own, so nothing is built until
   the first real gesture. Until then every call here is a no-op.
   ===================================================================== */

/** D major pentatonic, two and a bit octaves. Used for plucks, not the pad. */
const MELODY = [146.83, 164.81, 185.0, 220.0, 246.94, 293.66, 329.63, 369.99, 440.0, 493.88, 587.33];

let ctx = null;
let master = null; // everything
let musicBus = null; // the pad
let ambBus = null; // sea and gulls
let sfxBus = null; // interface and gameplay
let wetBus = null; // reverb send
let muted = false;
let running = false;
let noiseBuf = null;
const pluckCache = new Map();
let gullTimer = 0;
let waveTimer = 0;
let analyser = null;
let probe = null;

/* ---------- building blocks ------------------------------------------ */

/** Exponentially decaying noise makes a serviceable room without a file. */
function impulseResponse(seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    for (let q = 0; q < len; q++) {
      data[q] = (Math.random() * 2 - 1) * Math.pow(1 - q / len, decay);
    }
  }
  return buf;
}

/** Brown-ish noise: softer and more water-like than white. */
function noiseBuffer(seconds) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let q = 0; q < len; q++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[q] = last * 3.5;
  }
  return buf;
}

/**
 * Karplus-Strong: a burst of noise fed through a short delay that averages
 * and damps as it recirculates. The cheapest honest plucked string there is,
 * and rendering it once per pitch costs nothing afterwards.
 */
function pluckBuffer(freq) {
  const cached = pluckCache.get(freq);
  if (cached) return cached;

  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 3.2);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);

  const N = Math.max(2, Math.round(sr / freq));
  const line = new Float32Array(N);
  let prev = 0;
  for (let q = 0; q < N; q++) {
    const white = Math.random() * 2 - 1;
    prev = prev * 0.6 + white * 0.4;
    line[q] = prev;
  }

  let idx = 0;
  let last = 0;
  for (let q = 0; q < len; q++) {
    const cur = line[idx];
    line[idx] = (cur + last) * 0.5 * 0.9965;
    out[q] = cur;
    last = cur;
    idx = (idx + 1) % N;
  }

  const fade = Math.floor(sr * 0.25);
  for (let q = 0; q < fade; q++) out[len - 1 - q] *= q / fade;

  pluckCache.set(freq, buf);
  return buf;
}

const panner = (value) => {
  if (!ctx.createStereoPanner) return null;
  const p = ctx.createStereoPanner();
  p.pan.value = value;
  return p;
};

function noiseSource(loop) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = !!loop;
  // Detuning the playback keeps repeated waves from sounding identical.
  src.playbackRate.value = 0.85 + Math.random() * 0.3;
  return src;
}

/* ---------- the sea ---------------------------------------------------- */

/**
 * One wave, in three parts.
 *
 * A swell that rises slowly and darkly, a break where the filter opens and
 * the noise turns bright and crashy, then a long wash that drains away. It is
 * that shape over time — not the noise itself — that makes water sound like
 * water rather than like static.
 */
function playWave(at, size) {
  const swell = 1.6 + Math.random() * 1.4;
  const wash = 3.4 + Math.random() * 2.6;
  const peak = at + swell;
  const end = peak + wash;

  const src = noiseSource(true);

  // Body of the wave: opens up as it breaks, closes as it drains.
  const body = ctx.createBiquadFilter();
  body.type = 'lowpass';
  body.Q.value = 0.9;
  body.frequency.setValueAtTime(260, at);
  body.frequency.linearRampToValueAtTime(1500 * size, peak);
  body.frequency.exponentialRampToValueAtTime(240, end);

  // Rolling off the very bottom stops a wave sounding like a rumble.
  const trim = ctx.createBiquadFilter();
  trim.type = 'highpass';
  trim.frequency.value = 110;

  const amp = ctx.createGain();
  const level = 0.1 * size;
  amp.gain.setValueAtTime(0.0001, at);
  // Slow in, because a wave gathers before it lands.
  amp.gain.linearRampToValueAtTime(level, peak);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);

  // A little foam on top of the break, gone almost at once.
  const foam = ctx.createBiquadFilter();
  foam.type = 'bandpass';
  foam.frequency.value = 2600;
  foam.Q.value = 0.8;
  const foamAmp = ctx.createGain();
  foamAmp.gain.setValueAtTime(0.0001, at);
  foamAmp.gain.setValueAtTime(0.0001, peak - 0.35);
  foamAmp.gain.linearRampToValueAtTime(level * 0.42, peak + 0.15);
  foamAmp.gain.exponentialRampToValueAtTime(0.0001, peak + wash * 0.65);

  const pan = panner(Math.random() * 1.2 - 0.6);

  src.connect(trim);
  trim.connect(body).connect(amp);
  trim.connect(foam).connect(foamAmp);
  if (pan) {
    amp.connect(pan);
    foamAmp.connect(pan);
    pan.connect(ambBus);
  } else {
    amp.connect(ambBus);
    foamAmp.connect(ambBus);
  }
  amp.connect(wetBus);

  src.start(at);
  src.stop(end + 0.2);
}

/** Waves arrive unevenly, and every so often a bigger one comes in. */
function scheduleWaves() {
  if (!running) return;
  const gap = 4200 + Math.random() * 4800;
  waveTimer = setTimeout(() => {
    if (!running) return;
    playWave(ctx.currentTime + 0.05, Math.random() < 0.25 ? 1.25 : 0.7 + Math.random() * 0.4);
    scheduleWaves();
  }, gap);
}

/** Water further out, well under the waves, so the gaps are never empty. */
function buildSeaBed() {
  const src = noiseSource(true);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 420;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 130;

  const amp = ctx.createGain();
  amp.gain.value = 0.016;

  const drift = ctx.createOscillator();
  drift.type = 'sine';
  drift.frequency.value = 0.045;
  const driftAmt = ctx.createGain();
  driftAmt.gain.value = 0.008;
  drift.connect(driftAmt).connect(amp.gain);

  src.connect(hp).connect(lp).connect(amp).connect(ambBus);
  src.start();
  drift.start();
}

/* ---------- gulls ------------------------------------------------------ */

/** One cry: a reedy tone bent up and let fall, the way a gull actually goes. */
function gullCry(at, pitch, length, level) {
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';

  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = pitch * 2.2;
  band.Q.value = 5;

  const amp = ctx.createGain();
  amp.gain.value = 0;

  const pan = panner(Math.random() * 1.6 - 0.8);
  osc.connect(band).connect(amp);
  if (pan) amp.connect(pan).connect(ambBus);
  else amp.connect(ambBus);
  amp.connect(wetBus);

  osc.frequency.setValueAtTime(pitch * 0.72, at);
  osc.frequency.exponentialRampToValueAtTime(pitch * 1.18, at + length * 0.22);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.62, at + length);

  amp.gain.setValueAtTime(0.0001, at);
  amp.gain.exponentialRampToValueAtTime(level, at + length * 0.14);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + length);

  osc.start(at);
  osc.stop(at + length + 0.05);
}

/** Gulls call in little bursts, then leave a long and unpredictable gap. */
function scheduleGulls() {
  if (!running) return;
  gullTimer = setTimeout(
    () => {
      if (!running) return;
      const at = ctx.currentTime + 0.1;
      const pitch = 760 + Math.random() * 420;
      const level = 0.018 + Math.random() * 0.02;
      const cries = 2 + Math.floor(Math.random() * 3);
      let t = at;
      for (let q = 0; q < cries; q++) {
        const length = 0.2 + Math.random() * 0.16;
        gullCry(t, pitch * (1 - q * 0.04), length, level * (1 - q * 0.12));
        t += length + 0.1 + Math.random() * 0.14;
      }
      scheduleGulls();
    },
    11000 + Math.random() * 22000,
  );
}

/* ---------- the combo ---------------------------------------------------- */

/**
 * The music. A four-piece that never stops playing: upright bass walking
 * quarter notes, a ride cymbal in swung eighths, a brushed hat on two and
 * four, and a Rhodes comping an eight-bar turnaround.
 *
 * Nothing is sequenced ahead of time. A lookahead scheduler wakes every few
 * dozen milliseconds, works out which bars start inside the next fifth of a
 * second, and books their notes directly on the audio clock — which is the
 * only clock steady enough to swing. setTimeout jitter never reaches the ear.
 */

const BPM = 124;
const SPB = 60 / BPM; // one beat
const SWING = 0.165; // how late the off-beat eighth lands, in beats
const LOOKAHEAD = 0.22; // how far ahead notes are booked

/** MIDI note to hertz. */
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

/**
 * Eight bars of a ii–V–I turnaround in C, which is about as friendly as
 * harmony gets: every chord leans on the next and the last leans back to
 * the first, so the loop has no seam.
 *
 *   voice — rootless Rhodes voicing, left for the bass to anchor
 *   walk  — four walking quarter notes, the last a step from the next root
 */
const CHART = [
  { voice: [65, 69, 72, 76], walk: [38, 41, 45, 42] }, // Dm9
  { voice: [65, 69, 71, 76], walk: [43, 47, 50, 49] }, // G13
  { voice: [64, 67, 71, 74], walk: [48, 52, 55, 58] }, // Cmaj9
  { voice: [61, 64, 67, 72], walk: [45, 49, 52, 51] }, // A7#9
  { voice: [65, 69, 72, 76], walk: [38, 41, 45, 42] }, // Dm9
  { voice: [65, 69, 71, 76], walk: [43, 47, 50, 49] }, // G13
  { voice: [64, 67, 71, 74], walk: [48, 52, 55, 53] }, // Cmaj9
  { voice: [65, 69, 71, 76], walk: [43, 45, 47, 49] }, // G13, walking home to D
];

/** Where the Rhodes lands. Eighth-note slots, 0..7. Picked a bar at a time. */
const COMPS = [
  [0, 3],
  [3, 6],
  [2, 5],
  [0, 3, 6],
  [1, 4],
  [3],
  [2, 6],
  [0, 5],
];

let barAt = 0; // audio-clock time of the next bar to book
let bar = 0; // which bar of the chart that is
let clock = 0; // the scheduler's interval handle
let swingBright = 1; // the theme's tilt: 1 is the quay, lower is softer

/** Swung eighths: the off-beats sit late, which is the whole feel. */
const eighth = (at, e) => at + (Math.floor(e / 2) + (e % 2 ? 0.5 + SWING : 0)) * SPB;

/** Upright bass. Short, round, and gone before the next one lands. */
function bassNote(midi, at, dur, level) {
  const f = mtof(midi);
  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.value = f;
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.value = f * 0.5;

  // The filter closing is what turns a synth tone into a plucked string.
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 1.1;
  lp.frequency.setValueAtTime(1800, at);
  lp.frequency.exponentialRampToValueAtTime(240, at + dur * 0.85);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, at);
  amp.gain.linearRampToValueAtTime(level, at + 0.016);
  amp.gain.setValueAtTime(level, at + dur * 0.4);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + dur * 0.96);

  const subAmp = ctx.createGain();
  subAmp.gain.value = 0.5;
  body.connect(lp);
  sub.connect(subAmp).connect(lp);
  lp.connect(amp).connect(musicBus);

  body.start(at);
  sub.start(at);
  body.stop(at + dur + 0.05);
  sub.stop(at + dur + 0.05);
}

/**
 * Rhodes. One sine for the note and one ringing far above it, folded into
 * the first and decaying fast — the cheap trick that makes an electric piano
 * sound struck rather than switched on.
 */
function rhodes(midi, at, dur, level) {
  const f = mtof(midi);
  const car = ctx.createOscillator();
  car.type = 'sine';
  car.frequency.value = f;

  const bell = ctx.createOscillator();
  bell.type = 'sine';
  bell.frequency.value = f * 13;
  const bellAmt = ctx.createGain();
  bellAmt.gain.setValueAtTime(f * 2.4 * swingBright, at);
  bellAmt.gain.exponentialRampToValueAtTime(0.001, at + 0.11);
  bell.connect(bellAmt).connect(car.frequency);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, at);
  amp.gain.linearRampToValueAtTime(level, at + 0.014);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + dur);

  const soften = ctx.createBiquadFilter();
  soften.type = 'lowpass';
  soften.frequency.value = 2600 * swingBright;

  car.connect(soften).connect(amp);
  amp.connect(musicBus);
  amp.connect(wetBus);

  car.start(at);
  bell.start(at);
  car.stop(at + dur + 0.05);
  bell.stop(at + dur + 0.05);
}

/** Ride cymbal. Noise opened right up, with a touch of ring under it. */
function ride(at, level, length) {
  const src = noiseSource(false);
  src.playbackRate.value = 3.4;

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 5200;
  const shimmer = ctx.createBiquadFilter();
  shimmer.type = 'peaking';
  shimmer.frequency.value = 8200;
  shimmer.Q.value = 0.8;
  shimmer.gain.value = 6;

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(level, at);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + length);

  src.connect(hp).connect(shimmer).connect(amp);
  amp.connect(musicBus);
  amp.connect(wetBus);
  src.start(at);
  src.stop(at + length + 0.05);
}

/** The hat closing under the heel of two and four. */
function hat(at, level) {
  const src = noiseSource(false);
  src.playbackRate.value = 4.2;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7600;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(level, at);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.055);
  src.connect(hp).connect(amp).connect(musicBus);
  src.start(at);
  src.stop(at + 0.09);
}

/** One bar, booked whole. */
function playBar(at, n) {
  const c = CHART[n % CHART.length];

  // bass: four to the bar, walking
  for (let b = 0; b < 4; b++) {
    bassNote(c.walk[b], at + b * SPB, SPB * 0.9, 0.17);
  }

  // ride: the standard swung figure — 1, 2, 2&, 3, 4, 4&
  [0, 2, 3, 4, 6, 7].forEach((e) => {
    const t = eighth(at, e);
    const downbeat = e % 2 === 0;
    ride(t, downbeat ? 0.05 : 0.032, downbeat ? 0.3 : 0.17);
  });

  // hat: two and four
  hat(at + SPB, 0.04);
  hat(at + 3 * SPB, 0.04);

  // Rhodes: a different rhythm every bar, so the loop never announces itself
  const comp = COMPS[(n * 3 + ((n / 8) | 0)) % COMPS.length];
  comp.forEach((e, q) => {
    const t = eighth(at, e);
    const long = q === 0 ? 1.15 : 0.62;
    c.voice.forEach((m, v) => {
      // Spreading the voices by a few milliseconds is what a hand does.
      rhodes(m, t + v * 0.006, long, 0.052 - v * 0.004);
    });
  });
}

/** Wake, book whatever starts soon, sleep. */
function tick() {
  if (!running || !ctx) return;
  const now = ctx.currentTime;
  // Coming back from a suspended tab leaves the bar line in the past.
  if (barAt < now) barAt = now + 0.08;
  while (barAt < now + LOOKAHEAD) {
    playBar(barAt, bar);
    bar++;
    barAt += SPB * 4;
  }
}

function startCombo() {
  bar = 0;
  // A couple of bars of room before the band comes in.
  barAt = ctx.currentTime + 1.4;
  clearInterval(clock);
  clock = setInterval(tick, 45);
  tick();
}

/* ---------- gameplay and interface --------------------------------------- */

function playPluck(freq, at, level) {
  const src = ctx.createBufferSource();
  src.buffer = pluckBuffer(freq);
  const soften = ctx.createBiquadFilter();
  soften.type = 'lowpass';
  soften.frequency.value = 2400;
  const amp = ctx.createGain();
  amp.gain.value = level;
  src.connect(soften).connect(amp);
  amp.connect(sfxBus);
  amp.connect(wetBus);
  src.start(at);
  src.stop(at + 3.3);
}

/** A dry, short tap. Not a beep — more like a fingertip on wood. */
function tap(level, pitch, bright) {
  if (!ready()) return;
  const at = ctx.currentTime;

  const src = noiseSource(false);
  src.playbackRate.value = 1.6;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = bright;
  band.Q.value = 1.1;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(level, at);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
  src.connect(band).connect(amp).connect(sfxBus);
  src.start(at);
  src.stop(at + 0.08);

  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(pitch, at);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.7, at + 0.05);
  const oamp = ctx.createGain();
  oamp.gain.setValueAtTime(level * 0.5, at);
  oamp.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
  osc.connect(oamp).connect(sfxBus);
  osc.start(at);
  osc.stop(at + 0.09);
}

/* ---------- lifecycle ---------------------------------------------------- */

const ready = () => !!ctx && !muted && ctx.state !== 'closed';

function build() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();

  master = ctx.createGain();
  master.gain.value = muted ? 0 : 1;
  master.connect(ctx.destination);

  const verb = ctx.createConvolver();
  verb.buffer = impulseResponse(3.8, 2.4);
  const verbLevel = ctx.createGain();
  verbLevel.gain.value = 0.45;
  verb.connect(verbLevel).connect(master);

  wetBus = ctx.createGain();
  wetBus.gain.value = 0.4;
  wetBus.connect(verb);

  musicBus = ctx.createGain();
  musicBus.gain.value = 0.62;
  musicBus.connect(master);

  ambBus = ctx.createGain();
  ambBus.gain.value = 0.5;
  ambBus.connect(master);

  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.85;
  sfxBus.connect(master);

  noiseBuf = noiseBuffer(6);
  return true;
}

export const audio = {
  /** Called from a real gesture. Safe to call as often as you like. */
  start() {
    try {
      if (!ctx && !build()) return;
      if (ctx.state === 'suspended') ctx.resume();
      if (running) return;
      running = true;
      startCombo();
      buildSeaBed();
      playWave(ctx.currentTime + 1.2, 0.8);
      scheduleWaves();
      scheduleGulls();
    } catch (err) {
      console.error('audio failed to start', err);
    }
  },

  get muted() {
    return muted;
  },

  setMuted(next) {
    muted = !!next;
    if (!master) return;
    // Ramp rather than jump, so muting is not itself a click.
    const at = ctx.currentTime;
    master.gain.cancelScheduledValues(at);
    master.gain.setValueAtTime(master.gain.value, at);
    master.gain.linearRampToValueAtTime(muted ? 0 : 1, at + 0.15);
  },

  /**
   * Peak level currently leaving the master bus, 0..1. Exists so automated
   * tests can prove the quay is actually making a sound rather than merely
   * having built a graph that looks right.
   */
  level() {
    if (!ctx || !master) return -1;
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      probe = new Float32Array(analyser.fftSize);
      master.connect(analyser);
    }
    analyser.getFloatTimeDomainData(probe);
    let peak = 0;
    for (let q = 0; q < probe.length; q++) {
      const v = Math.abs(probe[q]);
      if (v > peak) peak = v;
    }
    return peak;
  },

  debug() {
    return { state: ctx ? ctx.state : 'none', running, muted };
  },

  /** Pause everything while the post is off screen. */
  setAwake(awake) {
    if (!ctx) return;
    if (awake) ctx.resume().catch(() => {});
    else ctx.suspend().catch(() => {});
  },

  /**
   * Lean the band towards the day's theme: the quay gets the brighter,
   * barkier Rhodes, the blossom grove a softer one with its top rolled off.
   */
  setMood(bright) {
    swingBright = Math.max(0.45, Math.min(1.4, Number(bright) || 1));
  },

  /** For the test harness: land a wave on demand. */
  wave() {
    if (ready()) playWave(ctx.currentTime + 0.02, 1.2);
  },

  /* ---- interface ---- */
  click() {
    tap(0.1, 420, 2600);
  },
  clickPrimary() {
    tap(0.14, 300, 1900);
  },

  /* ---- gameplay ---- */
  /**
   * Placing a box. A crate landing on a deck is two sounds at once: the
   * knuckle of the impact, which is noise and over in a blink, and the body
   * of the box ringing under it. Pitch creeps up a little with the stack so
   * a tall tower still feels different from the ground, but only a little —
   * this is a sound effect now, not a note.
   */
  place(height) {
    if (!ready()) return;
    const at = ctx.currentTime;
    const h = Math.min(height || 0, 7);

    // body: a short pitched thud that falls as it lands
    const f0 = 168 + h * 9;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0 * 2.0, at);
    osc.frequency.exponentialRampToValueAtTime(f0 * 0.72, at + 0.085);
    const oamp = ctx.createGain();
    oamp.gain.setValueAtTime(0.0001, at);
    oamp.gain.exponentialRampToValueAtTime(0.3, at + 0.006);
    oamp.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
    osc.connect(oamp).connect(sfxBus);
    osc.start(at);
    osc.stop(at + 0.19);

    // knock: the wood itself, bandpassed so it reads as a box and not a drum
    const src = noiseSource(false);
    src.playbackRate.value = 2.6;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1500 + h * 110;
    band.Q.value = 1.4;
    const namp = ctx.createGain();
    namp.gain.setValueAtTime(0.26, at);
    namp.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
    src.connect(band).connect(namp);
    namp.connect(sfxBus);
    namp.connect(wetBus);
    src.start(at);
    src.stop(at + 0.09);
  },
  /** Taking one away: a soft wooden knock. */
  remove() {
    tap(0.12, 170, 900);
  },
  /** A wrong submit. Low and brief, never a buzzer. */
  reject() {
    if (!ready()) return;
    const at = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, at);
    osc.frequency.exponentialRampToValueAtTime(120, at + 0.26);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(0.11, at + 0.02);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
    osc.connect(amp).connect(sfxBus);
    osc.start(at);
    osc.stop(at + 0.32);
  },
  /** Solved: the pentatonic walked up and left ringing. */
  win() {
    if (!ready()) return;
    const at = ctx.currentTime;
    [0, 2, 4, 7, 9, 10].forEach((n, q) => {
      playPluck(MELODY[n] * 2, at + q * 0.13, 0.34 - q * 0.02);
    });
  },
};

/** Browsers suspend audio in hidden tabs anyway; be explicit about it. */
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    audio.setAwake(!document.hidden);
  });
}
