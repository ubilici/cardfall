// All sounds are synthesised with the Web Audio API — no audio files.
//
// Price tiers (spec §3): the number is used as-is in its own currency, no conversion.
//   TCGplayer USD (foil price for foils) → else Cardmarket EUR → else neutral blip.
//   < 1 → coin clink · 1–10 → cash register · > 10 → jackpot

import type { Site } from './inventory';
import type { Finish, ScryCard } from './scryfall';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;
let volume = 0.8;

export type PriceTier = 'none' | 'coin' | 'cash' | 'jackpot';

export function configureSound(o: { enabled?: boolean; volume?: number }) {
  if (o.enabled !== undefined) enabled = o.enabled;
  if (o.volume !== undefined) volume = o.volume;
  if (master) master.gain.value = volume;
}

/** Must be called from a user gesture once (iOS/Safari keep audio locked until then). */
export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    // Gentle limiter so stacked jackpot layers never clip.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 6;
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

function ready(): AudioContext | null {
  if (!enabled || !ctx || !master) return null;
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Price that drives the sound, with its currency (for display/debug). */
/**
 * The price that sets the sound: TCGplayer (USD, the finish's own price), else Cardmarket (EUR), else Card Kingdom
 * (USD, from the daily extract when it is already known) — only stores enabled in Settings → Price sources.
 */
export function soundPrice(
  card: ScryCard,
  finish: Finish,
  sites: readonly Site[] = ['cardmarket', 'tcgplayer', 'cardkingdom'],
  ck?: number | null,
): { value: number; currency: 'USD' | 'EUR' } | null {
  const p = card.prices;
  const usd = finish === 'foil' ? p.usd_foil : finish === 'etched' ? p.usd_etched : p.usd;
  const eur = finish === 'foil' ? p.eur_foil : finish === 'etched' ? (p.eur_etched ?? null) : p.eur;
  if (sites.includes('tcgplayer') && usd != null && usd !== '') return { value: Number(usd), currency: 'USD' };
  if (sites.includes('cardmarket') && eur != null && eur !== '') return { value: Number(eur), currency: 'EUR' };
  if (sites.includes('cardkingdom') && ck != null) return { value: ck, currency: 'USD' };
  return null;
}

export function priceTier(value: number | null | undefined): PriceTier {
  if (value == null || !Number.isFinite(value)) return 'none';
  if (value < 1) return 'coin';
  if (value <= 10) return 'cash';
  return 'jackpot';
}

// ---- building blocks -----------------------------------------------------------------

function tone(at: number, freq: number, dur: number, gain: number, type: OscillatorType = 'sine', attack = 0.003) {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master!);
  o.start(at);
  o.stop(at + dur + 0.05);
}

let noiseBuf: AudioBuffer | null = null;
function noise(at: number, dur: number, gain: number, filter: BiquadFilterType, freq: number, q = 1) {
  const c = ctx!;
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = filter;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(master!);
  src.start(at, Math.random() * 0.5);
  src.stop(at + dur + 0.02);
}

/** Metallic strike: inharmonic partials with fast decay (a coin / small bell). */
function clink(at: number, base: number, gain: number, dur = 0.35) {
  const partials = [1, 2.76, 5.4, 8.93];
  partials.forEach((r, i) => tone(at, base * r, dur / (1 + i * 0.6), gain / (1 + i * 1.2), 'sine', 0.001));
  noise(at, 0.02, gain * 0.5, 'highpass', 6000);
}

// ---- sounds --------------------------------------------------------------------------

export function playShutter() {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + 0.01;
  noise(t, 0.035, 0.5, 'bandpass', 2500, 0.8);
  tone(t, 180, 0.04, 0.25, 'square');
  noise(t + 0.07, 0.03, 0.35, 'bandpass', 3500, 0.8);
}

/** Recognition failed: two soft descending tones. */
export function playFail() {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + 0.02;
  tone(t, 392, 0.18, 0.22, 'triangle');
  tone(t + 0.12, 294, 0.28, 0.22, 'triangle');
}

function playBlip(t: number) {
  tone(t, 660, 0.12, 0.25, 'sine', 0.005);
  tone(t + 0.06, 520, 0.14, 0.18, 'sine', 0.005);
}

function playCoin(t: number) {
  // A coin dropped on a table: strike + two smaller bounces.
  clink(t, 2093, 0.35, 0.4);
  clink(t + 0.11, 2120, 0.18, 0.25);
  clink(t + 0.18, 2150, 0.09, 0.18);
}

function playCash(t: number) {
  // "Ka-" (drawer mechanism) …
  noise(t, 0.06, 0.6, 'bandpass', 1200, 1.5);
  tone(t, 90, 0.08, 0.3, 'triangle');
  noise(t + 0.07, 0.05, 0.4, 'bandpass', 1800, 2);
  // … "-ching" (register bell, two bright tones).
  const b = t + 0.13;
  [1568, 2093, 2637].forEach((f, i) => tone(b, f, 0.9 - i * 0.2, 0.22 / (i + 1), 'sine', 0.002));
  clink(b, 3136, 0.12, 0.5);
}

function playJackpot(t: number) {
  // Rising arpeggio …
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093];
  notes.forEach((f, i) => {
    tone(t + i * 0.06, f, 0.25, 0.2, 'triangle');
    tone(t + i * 0.06, f * 2, 0.15, 0.05, 'sine');
  });
  // … a bright major chord …
  const chord = t + notes.length * 0.06;
  [1046.5, 1318.5, 1568, 2093].forEach((f) => tone(chord, f, 1.2, 0.12, 'triangle', 0.01));
  // … and a shower of coins.
  for (let i = 0; i < 18; i++) {
    clink(chord + 0.05 + Math.random() * 1.1, 1800 + Math.random() * 1400, 0.06 + Math.random() * 0.08, 0.3);
  }
}

/** Plays the sound for a price tier. */
export function playTier(tier: PriceTier) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + 0.02;
  if (tier === 'coin') playCoin(t);
  else if (tier === 'cash') playCash(t);
  else if (tier === 'jackpot') playJackpot(t);
  else playBlip(t);
}

export function playForCard(card: ScryCard, finish: Finish, sites?: readonly Site[], ck?: number | null): PriceTier {
  const tier = priceTier(soundPrice(card, finish, sites, ck)?.value);
  playTier(tier);
  return tier;
}
