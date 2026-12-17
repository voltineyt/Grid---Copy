import { backend, isTauri } from './bridge.js';

let ctx = null;
const soundCache = new Map();

function audioContext() {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return ctx;
  } catch { return null; }
}

/** Small synthesized mechanical cue used when no mod supplies a sound file. */
function synth(event, volume) {
  const ac = audioContext();
  if (!ac) return;
  const now = ac.currentTime;
  if (event === 'block') {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.linearRampToValueAtTime(72, now + 0.13);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume * 0.22), now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(gain).connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.17);
    return;
  }
  const duration = 0.035;
  const frames = Math.floor(ac.sampleRate * duration);
  const buffer = ac.createBuffer(1, frames, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / frames, 2.4);
  const noise = ac.createBufferSource();
  noise.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = event === 'open' ? 1900 : 1250;
  filter.Q.value = 2.2;
  const noiseGain = ac.createGain();
  noiseGain.gain.value = Math.max(0.001, volume * (event === 'open' ? 0.6 : 0.42));
  noise.connect(filter).connect(noiseGain).connect(ac.destination);
  noise.start(now);
  noise.stop(now + duration + 0.01);
  const tick = ac.createOscillator();
  const tickGain = ac.createGain();
  tick.type = 'triangle';
  tick.frequency.setValueAtTime(event === 'open' ? 2460 : 1560, now);
  tick.frequency.exponentialRampToValueAtTime(event === 'open' ? 3300 : 900, now + 0.03);
  tickGain.gain.setValueAtTime(Math.max(0.0001, volume * 0.12), now);
  tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
  tick.connect(tickGain).connect(ac.destination);
  tick.start(now);
  tick.stop(now + 0.05);
}

function playDataUrl(src, volume) {
  try {
    const audio = new Audio(src);
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.play().catch(() => {});
  } catch { /* ignore */ }
}

async function findModSound(event, state) {
  const settings = state.settings;
  if (!isTauri || !settings.folderModsEnabled) return null;
  const catalog = state.modCatalog;
  if (!catalog) return null;
  const mod = catalog.mods.find((m) => m.enabled && !m.error && m.sounds.includes(event));
  if (!mod) return null;
  const key = `${mod.id}:${event}`;
  if (soundCache.has(key)) return soundCache.get(key);
  try {
    const dataUrl = await backend.getModSound(mod.id, event);
    soundCache.set(key, dataUrl);
    return dataUrl;
  } catch {
    soundCache.set(key, null);
    return null;
  }
}

/** Play a tab open/close/shield-block cue, honouring sound effects and volume. */
export function playCue(event, settings, modCatalog) {
  if (!settings || !settings.soundEffects || settings.soundVolume <= 0) return;
  if (event === 'open' && !settings.soundOnOpen) return;
  if (event === 'close' && !settings.soundOnClose) return;
  if (event === 'block' && !settings.soundOnBlock) return;
  const volume = Math.min(1, Math.max(0, settings.soundVolume / 100));
  void findModSound(event, { settings, modCatalog })
    .then((src) => { if (src) playDataUrl(src, volume); else synth(event, volume); })
    .catch(() => synth(event, volume));
}
