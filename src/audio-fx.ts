export type MusicMood = 'none' | 'documentary' | 'calm' | 'mystery' | 'uplifting' | 'spiritual' | 'dramatic';
export type SfxCue = 'none' | 'whoosh' | 'chime' | 'impact' | 'riser';

export interface SceneAudioInput {
  pcmBytes: Uint8Array;
  sampleRate: number;
  pauseAfterSec: number;
  sfxCue: SfxCue;
  hasCallout?: boolean;
  hasSecondaryCutaway?: boolean;
}

export interface MixedTimelineScene {
  startSec: number;
  endSec: number;
  speechStartSec: number;
  speechEndSec: number;
  durationSec: number;
}

export interface MixedAutomationAudio {
  buffer: AudioBuffer;
  wavBlob: Blob;
  totalDurationSec: number;
  timeline: MixedTimelineScene[];
}

const TARGET_SAMPLE_RATE = 48000;

function resampleMonoPcmToFloat32(pcmBytes: Uint8Array, srcRate: number, dstRate: number): Float32Array {
  const sampleCount = Math.floor(pcmBytes.length / 2);
  if (sampleCount <= 0) return new Float32Array(0);
  const dv = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
  const src = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    src[i] = dv.getInt16(i * 2, true) / 32768;
  }
  if (srcRate === dstRate) return src;
  const outLen = Math.max(1, Math.round((sampleCount * dstRate) / srcRate));
  const out = new Float32Array(outLen);
  const ratio = (sampleCount - 1) / Math.max(1, outLen - 1);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = src[idx] || 0;
    const s1 = src[Math.min(sampleCount - 1, idx + 1)] || s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

function encodeAudioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numCh = buffer.numberOfChannels;
  const len = buffer.length;
  const rate = buffer.sampleRate;
  const dataBytes = len * numCh * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(out);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  dv.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, numCh, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * numCh * 2, true);
  dv.setUint16(32, numCh * 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, 'data');
  dv.setUint32(40, dataBytes, true);

  const channels = Array.from({ length: numCh }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      dv.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let prev = 0;
    for (let i = 0; i < len; i++) {
      // Gentle pink-ish noise
      const white = Math.random() * 2 - 1;
      prev = prev * 0.72 + white * 0.28;
      data[i] = prev;
    }
  }
  return buf;
}

function scheduleSfxCue(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuf: AudioBuffer,
  cue: SfxCue,
  atSec: number,
  gainAmount: number
) {
  if (cue === 'none' || gainAmount <= 0.01) return;
  const t = Math.max(0, atSec);

  if (cue === 'whoosh') {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(240, t);
    filter.frequency.exponentialRampToValueAtTime(1700, t + 0.22);
    filter.frequency.exponentialRampToValueAtTime(320, t + 0.55);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.28 * gainAmount, t + 0.18);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + 0.62);
    return;
  }

  if (cue === 'chime') {
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      const noteStart = t + idx * 0.07;
      g.gain.setValueAtTime(0.0001, noteStart);
      g.gain.linearRampToValueAtTime(0.11 * gainAmount, noteStart + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, noteStart + 1.25);
      osc.connect(g);
      g.connect(dest);
      osc.start(noteStart);
      osc.stop(noteStart + 1.3);
    });
    return;
  }

  if (cue === 'impact') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, t);
    osc.frequency.exponentialRampToValueAtTime(36, t + 0.58);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.38 * gainAmount, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.88);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + 0.92);

    // Crisp transient click layer so deep sub-hit cuts cleanly on phone speakers
    const click = ctx.createBufferSource();
    click.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.linearRampToValueAtTime(0.14 * gainAmount, t + 0.008);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    click.connect(hp);
    hp.connect(cg);
    cg.connect(dest);
    click.start(t);
    click.stop(t + 0.12);
    return;
  }

  if (cue === 'riser') {
    const startT = Math.max(0, t - 0.68);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(130, startT);
    osc.frequency.exponentialRampToValueAtTime(540, startT + 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startT);
    g.gain.exponentialRampToValueAtTime(0.18 * gainAmount, startT + 0.64);
    g.gain.exponentialRampToValueAtTime(0.0001, startT + 0.8);
    osc.connect(g);
    g.connect(dest);
    osc.start(startT);
    osc.stop(startT + 0.82);

    // Airy shimmer sweep on top of the riser
    const air = ctx.createBufferSource();
    air.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.setValueAtTime(600, startT);
    bp.frequency.exponentialRampToValueAtTime(3400, startT + 0.68);
    const ag = ctx.createGain();
    ag.gain.setValueAtTime(0.0001, startT);
    ag.gain.exponentialRampToValueAtTime(0.11 * gainAmount, startT + 0.64);
    ag.gain.exponentialRampToValueAtTime(0.0001, startT + 0.78);
    air.connect(bp);
    bp.connect(ag);
    ag.connect(dest);
    air.start(startT);
    air.stop(startT + 0.82);
  }
}

function scheduleMicroPop(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  atSec: number,
  pitchStart: number,
  pitchEnd: number,
  gainLevel: number
) {
  const t = Math.max(0.05, atSec);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(pitchStart, t);
  osc.frequency.exponentialRampToValueAtTime(pitchEnd, t + 0.085);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gainLevel, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  osc.connect(g);
  g.connect(dest);
  osc.start(t);
  osc.stop(t + 0.16);
}

function scheduleProceduralMusic(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  mood: MusicMood,
  totalSec: number
) {
  if (mood === 'none') return;

  const chordsByMood: Record<Exclude<MusicMood, 'none'>, number[][]> = {
    documentary: [
      [146.83, 220.0, 261.63, 329.63], // Dm9 feel
      [130.81, 196.0, 246.94, 293.66], // Cmaj9
      [116.54, 174.61, 220.0, 261.63], // Bbmaj7
      [110.0, 164.81, 196.0, 261.63], // Am7
    ],
    calm: [
      [130.81, 196.0, 261.63, 329.63],
      [174.61, 220.0, 261.63, 349.23],
      [146.83, 220.0, 293.66, 349.23],
      [196.0, 246.94, 293.66, 392.0],
    ],
    mystery: [
      [110.0, 164.81, 233.08, 293.66],
      [103.83, 155.56, 220.0, 277.18],
      [98.0, 146.83, 207.65, 261.63],
      [110.0, 164.81, 220.0, 277.18],
    ],
    uplifting: [
      [146.83, 220.0, 277.18, 329.63],
      [196.0, 246.94, 293.66, 369.99],
      [164.81, 246.94, 293.66, 392.0],
      [220.0, 277.18, 329.63, 440.0],
    ],
    spiritual: [
      [130.81, 196.0, 261.63, 392.0],
      [116.54, 174.61, 233.08, 349.23],
      [130.81, 196.0, 261.63, 392.0],
      [146.83, 220.0, 293.66, 440.0],
    ],
    dramatic: [
      [98.0, 146.83, 196.0, 233.08],
      [87.31, 130.81, 174.61, 207.65],
      [77.78, 116.54, 155.56, 196.0],
      [73.42, 110.0, 146.83, 185.0],
    ],
  };

  const masterFilter = ctx.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.value = mood === 'uplifting' ? 1400 : mood === 'mystery' ? 720 : 980;
  masterFilter.Q.value = 0.7;
  masterFilter.connect(dest);

  const chordLen = mood === 'calm' || mood === 'spiritual' ? 5.2 : 4.0;
  const chords = chordsByMood[mood];
  let chordIdx = 0;

  for (let t = 0; t < totalSec; t += chordLen) {
    const chord = chords[chordIdx % chords.length];
    chordIdx++;
    const endT = Math.min(totalSec, t + chordLen + 0.6);
    const dur = endT - t;

    chord.forEach((freq, voiceIdx) => {
      const osc = ctx.createOscillator();
      osc.type = voiceIdx === 0 ? 'triangle' : 'sine';
      osc.frequency.value = freq;
      osc.detune.value = voiceIdx % 2 === 0 ? -4 : 4;

      const g = ctx.createGain();
      const baseLevel = voiceIdx === 0 ? 0.14 : 0.085;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(baseLevel, t + Math.min(0.85, dur * 0.25));
      g.gain.setValueAtTime(baseLevel, Math.max(t + 0.2, endT - 0.8));
      g.gain.exponentialRampToValueAtTime(0.0001, endT);

      osc.connect(g);
      g.connect(masterFilter);
      osc.start(t);
      osc.stop(endT + 0.05);
    });

    // Subtle arpeggio / pulse for documentary & uplifting pacing
    if (mood === 'documentary' || mood === 'uplifting' || mood === 'dramatic') {
      const stepSec = mood === 'uplifting' ? 0.5 : 0.66;
      for (let st = t + 0.25, n = 0; st < Math.min(totalSec - 0.2, t + chordLen); st += stepSec, n++) {
        const noteFreq = chord[(n % (chord.length - 1)) + 1] * 2;
        const pOsc = ctx.createOscillator();
        pOsc.type = 'sine';
        pOsc.frequency.value = noteFreq;
        const pGain = ctx.createGain();
        pGain.gain.setValueAtTime(0.0001, st);
        pGain.gain.linearRampToValueAtTime(mood === 'dramatic' ? 0.045 : 0.06, st + 0.03);
        pGain.gain.exponentialRampToValueAtTime(0.0001, st + 0.45);
        pOsc.connect(pGain);
        pGain.connect(masterFilter);
        pOsc.start(st);
        pOsc.stop(st + 0.5);
      }
    }
  }
}

export async function decodeCustomAudioFile(file: File): Promise<AudioBuffer> {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) throw new Error('Web Audio API unavailable.');
  const ctx = new Ctx({ sampleRate: TARGET_SAMPLE_RATE });
  try {
    const arr = await file.arrayBuffer();
    return await ctx.decodeAudioData(arr);
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer> {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) throw new Error('Web Audio API unavailable.');
  const ctx = new Ctx({ sampleRate: TARGET_SAMPLE_RATE });
  try {
    const arr = await blob.arrayBuffer();
    return await ctx.decodeAudioData(arr);
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function mixAutomationAudio(opts: {
  scenes: SceneAudioInput[];
  musicMood: MusicMood;
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
  customMusicBuffer?: AudioBuffer | null;
  introPadSec?: number;
  outroPadSec?: number;
}): Promise<MixedAutomationAudio> {
  const introPadSec = Math.max(0.2, opts.introPadSec ?? 0.55);
  const outroPadSec = Math.max(0.4, opts.outroPadSec ?? 1.0);
  const timeline: MixedTimelineScene[] = [];
  const resampledScenes: Float32Array[] = [];

  let cursorSec = introPadSec;
  for (let i = 0; i < opts.scenes.length; i++) {
    const sc = opts.scenes[i];
    const samples = resampleMonoPcmToFloat32(sc.pcmBytes, sc.sampleRate || 24000, TARGET_SAMPLE_RATE);
    resampledScenes.push(samples);
    const speechDur = samples.length / TARGET_SAMPLE_RATE;
    const startSec = i === 0 ? 0 : cursorSec;
    const speechStartSec = cursorSec;
    const speechEndSec = cursorSec + speechDur;
    const endSec = speechEndSec + Math.max(0.15, sc.pauseAfterSec);
    timeline.push({
      startSec,
      endSec,
      speechStartSec,
      speechEndSec,
      durationSec: endSec - startSec,
    });
    cursorSec = endSec;
  }

  const totalDurationSec = Math.max(1.5, cursorSec + outroPadSec);
  if (timeline.length) {
    timeline[timeline.length - 1].endSec = totalDurationSec;
    timeline[timeline.length - 1].durationSec = totalDurationSec - timeline[timeline.length - 1].startSec;
  }

  const totalFrames = Math.ceil(totalDurationSec * TARGET_SAMPLE_RATE);
  const voiceBuf = new AudioBuffer({ length: totalFrames, numberOfChannels: 1, sampleRate: TARGET_SAMPLE_RATE });
  const voiceData = voiceBuf.getChannelData(0);

  for (let i = 0; i < resampledScenes.length; i++) {
    const samples = resampledScenes[i];
    const offset = Math.floor(timeline[i].speechStartSec * TARGET_SAMPLE_RATE);
    for (let j = 0; j < samples.length && offset + j < voiceData.length; j++) {
      voiceData[offset + j] = samples[j];
    }
  }

  const offline = new OfflineAudioContext(2, totalFrames, TARGET_SAMPLE_RATE);

  // Master gentle limiter / compressor to keep loudness broadcast-safe
  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.15;
  compressor.connect(offline.destination);

  // 1. Voice track (clean center with subtle broadcast presence EQ & sub-rumble filter)
  const voiceSrc = offline.createBufferSource();
  voiceSrc.buffer = voiceBuf;
  const voiceHp = offline.createBiquadFilter();
  voiceHp.type = 'highpass';
  voiceHp.frequency.value = 82;
  const voicePresence = offline.createBiquadFilter();
  voicePresence.type = 'peaking';
  voicePresence.frequency.value = 3100;
  voicePresence.Q.value = 1.1;
  voicePresence.gain.value = 2.4;
  const voiceGain = offline.createGain();
  voiceGain.gain.value = 1.04;
  voiceSrc.connect(voiceHp);
  voiceHp.connect(voicePresence);
  voicePresence.connect(voiceGain);
  voiceGain.connect(compressor);
  voiceSrc.start(0);

  // 2. Music bed + automatic voice-over ducking
  const userMusicVol = Math.max(0, Math.min(1, opts.musicVolume));
  if (userMusicVol > 0.005 && (opts.customMusicBuffer || opts.musicMood !== 'none')) {
    const musicBus = offline.createGain();
    const baseMusicGain = userMusicVol * 0.42;
    const duckedMusicGain = baseMusicGain * 0.24;

    musicBus.gain.setValueAtTime(0.0001, 0);
    musicBus.gain.linearRampToValueAtTime(baseMusicGain, Math.min(0.6, totalDurationSec * 0.2));

    for (const seg of timeline) {
      const duckStart = Math.max(0, seg.speechStartSec - 0.18);
      const duckEnd = Math.min(totalDurationSec, seg.speechEndSec + 0.12);
      musicBus.gain.setValueAtTime(baseMusicGain, duckStart);
      musicBus.gain.linearRampToValueAtTime(duckedMusicGain, seg.speechStartSec + 0.08);
      musicBus.gain.setValueAtTime(duckedMusicGain, seg.speechEndSec);
      musicBus.gain.linearRampToValueAtTime(baseMusicGain, duckEnd);
    }

    const fadeStart = Math.max(0.2, totalDurationSec - 1.2);
    musicBus.gain.setValueAtTime(baseMusicGain, fadeStart);
    musicBus.gain.linearRampToValueAtTime(0.0001, totalDurationSec);
    musicBus.connect(compressor);

    if (opts.customMusicBuffer) {
      const customSrc = offline.createBufferSource();
      customSrc.buffer = opts.customMusicBuffer;
      customSrc.loop = true;
      customSrc.connect(musicBus);
      customSrc.start(0);
      customSrc.stop(totalDurationSec);
    } else {
      scheduleProceduralMusic(offline, musicBus, opts.musicMood, totalDurationSec);
    }
  }

  // 3. SFX cues (intro chime / scene transitions / kinetic callout pop / B-roll cutaway whoosh)
  const userSfxVol = Math.max(0, Math.min(1, opts.sfxVolume));
  if (userSfxVol > 0.01) {
    const noiseBuf = createNoiseBuffer(offline, 1.0);
    const sfxBus = offline.createGain();
    sfxBus.gain.value = userSfxVol * 0.65;
    sfxBus.connect(compressor);

    for (let i = 0; i < opts.scenes.length; i++) {
      const sc = opts.scenes[i];
      const seg = timeline[i];
      const cueTime = i === 0 ? 0.06 : Math.max(0.05, seg.startSec - 0.12);
      scheduleSfxCue(offline, sfxBus, noiseBuf, sc.sfxCue, cueTime, 1.0);

      // Subtle tactile pop synced when Vox/Rathee-style highlight callout card enters
      if (sc.hasCallout && seg.durationSec > 2.2) {
        scheduleMicroPop(offline, sfxBus, seg.startSec + 0.68, 520, 880, 0.13);
      }
      // Ultra-soft air transition synced with mid-scene B-roll cutaway
      if (sc.hasSecondaryCutaway && seg.durationSec > 3.5) {
        scheduleSfxCue(offline, sfxBus, noiseBuf, 'whoosh', seg.startSec + seg.durationSec * 0.48 - 0.12, 0.42);
      }
    }
  }

  const renderedBuffer = await offline.startRendering();
  const wavBlob = encodeAudioBufferToWavBlob(renderedBuffer);

  return {
    buffer: renderedBuffer,
    wavBlob,
    totalDurationSec,
    timeline,
  };
}
