import { VOICES, renderCall } from './calls.ts';
import { renderHail, renderNoise, renderThunder } from './weatherSounds.ts';

interface Vec { x: number; y: number; z: number }

const TAKES = 3, MAX_PLAYING = 14, RATE = 32000;

/**
 * Plays calls at places in the world. Browsers allow sound only after a click or key press, so
 * the audio context starts with the first one. Calls get weaker and duller with distance,
 * arrive late (speed of sound) and leave a faint echo.
 */
export class Soundscape {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private echo!: ConvolverNode;
  private takes = new Map<string, AudioBuffer>();
  private playing = 0;
  private level = 0.6;
  /** Endless weather sounds: loudness and tone of each. */
  private loops: { gain: GainNode; tone: BiquadFilterNode }[] = [];
  private ears: Vec = { x: 0, y: 0, z: 0 };
  /** Calls started so far (for tests). */
  played = 0;

  constructor() {
    const start = () => { this.start(); if (this.ctx) for (const e of ['pointerdown', 'keydown']) window.removeEventListener(e, start); };
    for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, start);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.ctx?.suspend(); else if (this.level > 0) this.ctx?.resume(); });
  }

  private start(): void {
    if (this.ctx) return;
    try { this.ctx = new AudioContext(); } catch { return; } // no audio device
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.level;
    const limit = c.createDynamicsCompressor();
    this.master.connect(limit).connect(c.destination);
    // Echo: two seconds of fading noise.
    const ir = c.createBuffer(2, c.sampleRate * 2, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / c.sampleRate) * 3.2) * (i < c.sampleRate * 0.03 ? 0 : 1); }
    this.echo = c.createConvolver();
    this.echo.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.22;
    this.echo.connect(wet).connect(this.master);
    // Rain (hiss), rain (deep, for downpours), wind, hail.
    const noise = c.createBuffer(1, RATE * 5, RATE), knocks = c.createBuffer(1, RATE * 4, RATE);
    noise.getChannelData(0).set(renderNoise(RATE, 5, Math.random));
    knocks.getChannelData(0).set(renderHail(RATE, 4, Math.random));
    this.loops = ([[noise, 'highpass', 1800, 0.3], [noise, 'lowpass', 900, 0.3], [noise, 'bandpass', 300, 0.9], [knocks, 'highpass', 500, 0.3]] as const).map(([buf, type, f, q], i) => {
      const src = c.createBufferSource(), tone = c.createBiquadFilter(), gain = c.createGain();
      src.buffer = buf; src.loop = true;
      tone.type = type; tone.frequency.value = f; tone.Q.value = q;
      gain.gain.value = 0;
      src.connect(tone).connect(gain).connect(this.master);
      src.start(0, i * 1.1);
      return { gain, tone };
    });
    if (this.level === 0) c.suspend(); else c.resume();
  }

  /** Loudness (0..1) of rain, hail and wind around the camera. Call often: gusts come from here. */
  weather(rain: number, hail: number, wind: number, time: number): void {
    const c = this.ctx;
    if (!c || !this.loops.length) return;
    const gust = 0.65 + 0.35 * Math.sin(time * 0.7) * Math.sin(time * 0.23 + 1);
    const [hiss, deep, air, ice] = this.loops, t = c.currentTime;
    hiss.gain.gain.setTargetAtTime(0.055 * Math.sqrt(rain), t, 0.3);
    deep.gain.gain.setTargetAtTime(0.11 * rain * rain, t, 0.3);
    air.gain.gain.setTargetAtTime(0.3 * wind * wind * gust, t, 0.6);
    air.tone.frequency.setTargetAtTime(180 + 420 * wind * gust, t, 0.8);
    ice.gain.gain.setTargetAtTime(0.35 * hail, t, 0.3);
  }

  /** Thunder of a strike `distance` meters away, heard after the light. */
  thunder(distance: number): void {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const data = renderThunder(16000, distance, Math.random), buf = c.createBuffer(1, data.length, 16000);
    buf.getChannelData(0).set(data);
    const src = c.createBufferSource(), vol = c.createGain();
    src.buffer = buf;
    vol.gain.value = Math.min(0.95, 0.25 + 900 / (distance + 500));
    src.connect(vol).connect(this.master);
    src.onended = () => vol.disconnect();
    src.start(c.currentTime + distance / 343);
    this.played++;
  }

  get volume(): number { return this.level; }
  set volume(v: number) {
    this.level = v;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    if (v === 0) this.ctx.suspend(); else this.ctx.resume();
  }

  /** Move the ears to the camera. */
  listen(p: Vec, forward: Vec): void {
    this.ears.x = p.x; this.ears.y = p.y; this.ears.z = p.z;
    const l = this.ctx?.listener;
    if (!l) return;
    // Positions are relative to the ears: world coordinates are too large for smooth panning.
    if (l.forwardX) { l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z; l.upY.value = 1; } else l.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
  }

  play(name: string, at: Vec, gain = 1): void {
    const c = this.ctx, voice = VOICES[name];
    if (!c || !voice || c.state !== 'running' || this.playing >= MAX_PLAYING) return;
    const x = at.x - this.ears.x, y = at.y - this.ears.y, z = at.z - this.ears.z, d = Math.hypot(x, y, z);
    const loud = gain * Math.min(1, voice.reach / Math.max(d, 1));
    if (loud < 0.02) return;
    const take = `${name}/${Math.floor(Math.random() * TAKES)}`;
    let buf = this.takes.get(take);
    if (!buf) {
      const data = renderCall(voice.make(Math.random), RATE, Math.random);
      buf = c.createBuffer(1, data.length, RATE);
      buf.copyToChannel(data, 0);
      this.takes.set(take, buf);
    }
    const src = c.createBufferSource(), air = c.createBiquadFilter(), vol = c.createGain(), pan = c.createPanner();
    src.buffer = buf;
    src.playbackRate.value = 0.94 + Math.random() * 0.12; // no two individuals sound alike
    air.type = 'lowpass';
    air.frequency.value = Math.max(900, 15000 * Math.exp(-d / 220));
    vol.gain.value = loud * 0.5;
    pan.panningModel = 'equalpower';
    pan.rolloffFactor = 0; // loudness is set above; only the direction is needed
    const k = 1 / Math.max(d, 0.01);
    pan.positionX.value = x * k; pan.positionY.value = y * k; pan.positionZ.value = z * k;
    src.connect(air).connect(vol);
    vol.connect(pan).connect(this.master);
    vol.connect(this.echo);
    this.playing++; this.played++;
    src.onended = () => { this.playing--; vol.disconnect(); pan.disconnect(); };
    src.start(c.currentTime + Math.min(1.5, d / 343));
  }
}
