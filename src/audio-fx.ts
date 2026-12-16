export type MusicMood = 'none' | 'documentary' | 'calm' | 'mystery' | 'uplifting' | 'spiritual' | 'dramatic' | 'march';
export type SfxCue = 'none' | 'whoosh' | 'chime' | 'impact' | 'riser' | 'pop' | 'sparkle' | 'boing' | 'bleat' | 'pot-clang' | 'splash' | 'wood-hit' | 'snap' | 'door-bell' | 'crowd-gasp' | 'crash' | 'thunk' | 'clink';

export interface SceneAudioInput {
  pcmBytes: Uint8Array;
  sampleRate: number;
  pauseAfterSec: number;
  sfxCue: SfxCue;
  sfxAudioBuffer?: AudioBuffer | null;
  hasCallout?: boolean;
  hasSecondaryCutaway?: boolean;
  hasSpeakerSwitch?: boolean;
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

/**
 * Pitch-preserving WSOLA speech time-scaler for clean YouTube pacing (e.g. 0.92x..1.15x).
 */
function timeStretchFloat32(input: Float32Array, sampleRate: number, speed: number): Float32Array {
  const winSize = Math.round(sampleRate * 0.044); // 44ms window
  if (input.length <= winSize || Math.abs(speed - 1.0) < 0.015) return input;
  const clampedSpeed = Math.max(0.8, Math.min(1.3, speed));
  const halfWin = winSize >> 1;
  const synHop = halfWin;
  const searchRadius = Math.round(sampleRate * 0.012);
  const outLen = Math.max(winSize, Math.round(input.length / clampedSpeed));
  const out = new Float32Array(outLen);
  const weightSum = new Float32Array(outLen);

  // Raised-cosine Hann window
  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
  }

  let outPos = 0;
  let prevBestOffset = 0;

  while (outPos + winSize <= outLen) {
    const nominalIn = Math.round(outPos * clampedSpeed);
    let bestIn = Math.max(0, Math.min(input.length - winSize, nominalIn));

    if (outPos > 0) {
      const targetStart = prevBestOffset + synHop;
      const minCand = Math.max(0, nominalIn - searchRadius);
      const maxCand = Math.min(input.length - winSize, nominalIn + searchRadius);
      let bestCorr = -Infinity;

      // Subsampled cross-correlation against natural continuation for phase-locked splice
      const refStart = Math.max(0, Math.min(input.length - winSize, targetStart));
      for (let cand = minCand; cand <= maxCand; cand += 4) {
        let num = 0;
        let denA = 0;
        let denB = 0;
        for (let k = 0; k < halfWin; k += 4) {
          const a = input[refStart + k];
          const b = input[cand + k];
          num += a * b;
          denA += a * a;
          denB += b * b;
        }
        const corr = denA > 1e-6 && denB > 1e-6 ? num / Math.sqrt(denA * denB) : 0;
        if (corr > bestCorr) {
          bestCorr = corr;
          bestIn = cand;
        }
      }
    }

    prevBestOffset = bestIn;
    for (let i = 0; i < winSize; i++) {
      const w = hann[i];
      out[outPos + i] += input[bestIn + i] * w;
      weightSum[outPos + i] += w;
    }
    outPos += synHop;
  }

  for (let i = 0; i < outLen; i++) {
    if (weightSum[i] > 1e-5) out[i] /= weightSum[i];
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
    return;
  }

  if (cue === 'pop') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(980, t + 0.065);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.28 * gainAmount, t + 0.009);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + 0.16);
    return;
  }

  if (cue === 'sparkle') {
    const notes = [880, 1174.66, 1567.98, 2093.0];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const g = ctx.createGain();
      const nt = t + idx * 0.055;
      g.gain.setValueAtTime(0.0001, nt);
      g.gain.linearRampToValueAtTime(0.11 * gainAmount, nt + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, nt + 0.42);
      osc.connect(g);
      g.connect(dest);
      osc.start(nt);
      osc.stop(nt + 0.45);
    });
    return;
  }

  if (cue === 'boing') {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(185, t);
    osc.frequency.exponentialRampToValueAtTime(490, t + 0.12);
    osc.frequency.exponentialRampToValueAtTime(260, t + 0.28);
    osc.frequency.exponentialRampToValueAtTime(340, t + 0.42);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.24 * gainAmount, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.52);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + 0.55);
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

  if (mood === 'march') {
    const marchFilter = ctx.createBiquadFilter();
    marchFilter.type = 'lowpass';
    marchFilter.frequency.value = 1100;
    marchFilter.connect(dest);

    const stepSec = 0.52; // ~115 BPM military cadence
    for (let t = 0.2; t < totalSec; t += stepSec) {
      const kick = ctx.createOscillator();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(85, t);
      kick.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.0001, t);
      kg.gain.linearRampToValueAtTime(0.16, t + 0.008);
      kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      kick.connect(kg);
      kg.connect(marchFilter);
      kick.start(t);
      kick.stop(t + 0.24);

      const marchNote = [146.83, 174.61, 220.0, 261.63][Math.floor((t / stepSec) % 4)];
      const brass = ctx.createOscillator();
      brass.type = 'triangle';
      brass.frequency.value = marchNote;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.0001, t);
      bg.gain.linearRampToValueAtTime(0.09, t + 0.04);
      bg.gain.exponentialRampToValueAtTime(0.0001, t + stepSec * 0.88);
      brass.connect(bg);
      bg.connect(marchFilter);
      brass.start(t);
      brass.stop(t + stepSec);
    }
    return;
  }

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
    march: [
      [146.83, 220.0, 261.63, 329.63],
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
  speechSpeed?: number; // 0.85..1.25
  customMusicBuffer?: AudioBuffer | null;
  introPadSec?: number;
  outroPadSec?: number;
}): Promise<MixedAutomationAudio> {
  const introPadSec = Math.max(0.2, opts.introPadSec ?? 0.55);
  const outroPadSec = Math.max(0.4, opts.outroPadSec ?? 1.0);
  const speechSpeed = Math.max(0.85, Math.min(1.25, opts.speechSpeed ?? 1.0));
  const timeline: MixedTimelineScene[] = [];
  const resampledScenes: Float32Array[] = [];

  let cursorSec = introPadSec;
  for (let i = 0; i < opts.scenes.length; i++) {
    const sc = opts.scenes[i];
    const baseSamples = resampleMonoPcmToFloat32(sc.pcmBytes, sc.sampleRate || 24000, TARGET_SAMPLE_RATE);
    const samples = timeStretchFloat32(baseSamples, TARGET_SAMPLE_RATE, speechSpeed);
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

      // Layer matched CC0 Openverse Audio SFX cleanly behind scene onset (ducked below voice)
      if (sc.sfxAudioBuffer && sc.sfxAudioBuffer.duration > 0.1) {
        const sfxStart = Math.max(0.05, seg.speechStartSec - 0.08);
        const maxClipDur = Math.min(2.6, seg.durationSec * 0.68, sc.sfxAudioBuffer.duration);
        if (maxClipDur > 0.25) {
          const clipSrc = offline.createBufferSource();
          clipSrc.buffer = sc.sfxAudioBuffer;
          const clipGain = offline.createGain();
          clipGain.gain.setValueAtTime(0.0001, sfxStart);
          clipGain.gain.linearRampToValueAtTime(0.32, sfxStart + 0.09);
          clipGain.gain.setValueAtTime(0.24, Math.max(sfxStart + 0.12, sfxStart + maxClipDur - 0.35));
          clipGain.gain.exponentialRampToValueAtTime(0.0001, sfxStart + maxClipDur);
          clipSrc.connect(clipGain);
          clipGain.connect(sfxBus);
          clipSrc.start(sfxStart, 0, maxClipDur + 0.02);
        }
      }

      // Subtle tactile pop synced when Vox/Rathee-style highlight callout card enters
      if (sc.hasCallout && seg.durationSec > 2.2) {
        scheduleMicroPop(offline, sfxBus, seg.startSec + 0.68, 520, 880, 0.13);
      }
      // Subtle character-turn comic pop in 2-character cartoon dialogue
      if (sc.hasSpeakerSwitch && i > 0) {
        scheduleMicroPop(offline, sfxBus, seg.speechStartSec - 0.05, 420, 740, 0.12);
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

function computeSceneSpeechWeight(text: string): number {
  const clean = text.trim();
  if (!clean) return 10;
  const spokenMatches = clean.match(/[\p{L}\p{N}]/gu);
  const spokenCount = spokenMatches ? spokenMatches.length : clean.length;
  const stopMatches = clean.match(/[.!?۔؟\n]/g);
  const stopBonus = stopMatches ? stopMatches.length * 6 : 0;
  return Math.max(10, spokenCount + stopBonus);
}

function applyBoundaryMicroFade(pcmSlice: Uint8Array, sampleRate: number, fadeLeft: boolean, fadeRight: boolean): Uint8Array {
  const out = pcmSlice.slice();
  const sampleCount = out.byteLength >> 1;
  if (sampleCount < 32) return out;
  const dv = new DataView(out.buffer, out.byteOffset, sampleCount * 2);
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.012), sampleCount >> 2);
  for (let i = 0; i < fadeSamples; i++) {
    const g = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, fadeSamples)));
    if (fadeLeft) {
      dv.setInt16(i * 2, Math.round(dv.getInt16(i * 2, true) * g), true);
    }
    if (fadeRight) {
      const rightIdx = sampleCount - 1 - i;
      dv.setInt16(rightIdx * 2, Math.round(dv.getInt16(rightIdx * 2, true) * g), true);
    }
  }
  return out;
}

/**
 * Splits a single multi-scene PCM audio recording into per-scene PCM slices by anchoring
 * on natural inter-paragraph silence pauses near each scene's character-weighted timestamp.
 */
export function splitSinglePcmIntoScenes(
  pcmBytes: Uint8Array,
  sampleRate: number,
  sceneTexts: string[]
): Uint8Array[] {
  const count = sceneTexts.length;
  if (count <= 0) return [];
  const alignedLen = pcmBytes.byteLength - (pcmBytes.byteLength % 2);
  if (count === 1) return [pcmBytes.subarray(0, alignedLen)];

  const totalSamples = alignedLen >> 1;
  const weights = sceneTexts.map(computeSceneSpeechWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || count * 10;

  // Fallback for very brief audio clips
  if (totalSamples < Math.max(200, Math.floor(sampleRate * 0.45))) {
    const slices: Uint8Array[] = [];
    let prevSample = 0;
    let acc = 0;
    for (let i = 0; i < count; i++) {
      acc += weights[i];
      const endSample =
        i === count - 1
          ? totalSamples
          : Math.min(totalSamples, Math.max(prevSample + 1, Math.round((acc / totalWeight) * totalSamples)));
      slices.push(pcmBytes.subarray(prevSample * 2, endSample * 2));
      prevSample = endSample;
    }
    return slices;
  }

  const dv = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, alignedLen);
  const hopSamples = Math.max(80, Math.round(sampleRate * 0.01)); // 10ms hop
  const winSamples = hopSamples * 2; // 20ms window
  const frameCount = Math.max(1, Math.floor((totalSamples - hopSamples) / hopSamples));
  const frameRms = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    const end = Math.min(totalSamples, start + winSamples);
    let sumSq = 0;
    for (let s = start; s < end; s++) {
      const v = dv.getInt16(s * 2, true);
      sumSq += v * v;
    }
    frameRms[f] = Math.sqrt(sumSq / Math.max(1, end - start));
  }

  const sortedRms = Array.from(frameRms).sort((a, b) => a - b);
  const p65 = sortedRms[Math.floor(sortedRms.length * 0.65)] || 1200;
  const silenceThresh = Math.max(85, Math.min(900, p65 * 0.1));

  // Precompute run length of contiguous quiet frames around each frame to prefer wide paragraph pauses
  const isQuiet = frameRms.map((r) => (r <= silenceThresh ? 1 : 0));
  const quietRun = new Uint16Array(frameCount);
  let i = 0;
  while (i < frameCount) {
    if (!isQuiet[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < frameCount && isQuiet[j]) j++;
    const runLen = j - i;
    for (let k = i; k < j; k++) quietRun[k] = runLen;
    i = j;
  }

  const minSceneSamples = Math.max(Math.floor(sampleRate * 0.35), Math.floor(totalSamples / (count * 4.5)));
  const cutSamples: number[] = [0];
  let cumWeight = 0;
  let prevCutSample = 0;

  for (let sIdx = 0; sIdx < count - 1; sIdx++) {
    cumWeight += weights[sIdx];
    const remainingScenes = count - 1 - sIdx;
    const targetSample = Math.round((cumWeight / totalWeight) * totalSamples);
    const estSceneSamples = Math.round((weights[sIdx] / totalWeight) * totalSamples);
    const estNextSamples = Math.round((weights[sIdx + 1] / totalWeight) * totalSamples);
    const searchRadius = Math.max(
      Math.floor(sampleRate * 1.15),
      Math.round(Math.min(estSceneSamples, estNextSamples) * 0.38)
    );

    const minAllowedSample = Math.min(totalSamples - remainingScenes * 16, prevCutSample + minSceneSamples);
    const maxAllowedSample = Math.max(minAllowedSample, totalSamples - remainingScenes * minSceneSamples);

    const lowSample = Math.max(minAllowedSample, targetSample - searchRadius);
    const highSample = Math.min(maxAllowedSample, targetSample + searchRadius);

    const lowFrame = Math.max(1, Math.min(frameCount - 2, Math.floor(lowSample / hopSamples)));
    const highFrame = Math.max(lowFrame, Math.min(frameCount - 2, Math.ceil(highSample / hopSamples)));
    const targetFrame = targetSample / hopSamples;
    const spanFrames = Math.max(1, (highFrame - lowFrame) * 0.5);

    // Track quiet runs to prefer selecting the center frame of the best silence pause
    let bestFrame = Math.round(Math.max(lowFrame, Math.min(highFrame, targetFrame)));
    let bestScore = -Infinity;

    for (let f = lowFrame; f <= highFrame; f++) {
      const distPenalty = Math.abs(f - targetFrame) / spanFrames;
      const rmsNorm = frameRms[f] / Math.max(1, p65);
      const silenceBonus = isQuiet[f] ? 3.5 + Math.min(5.0, quietRun[f] * 0.14) : 0;

      // Center preference within a quiet run so cut sits cleanly between phrases
      let centerBonus = 0;
      if (isQuiet[f] && quietRun[f] >= 3) {
        let left = f;
        while (left > 0 && isQuiet[left - 1]) left--;
        let right = f;
        while (right < frameCount - 1 && isQuiet[right + 1]) right++;
        const mid = (left + right) / 2;
        centerBonus = 1.0 - Math.min(1.0, Math.abs(f - mid) / Math.max(1, (right - left) / 2));
      }

      const score = silenceBonus + centerBonus - distPenalty * 1.15 - rmsNorm * 2.2;
      if (score > bestScore) {
        bestScore = score;
        bestFrame = f;
      }
    }

    const cutSample = Math.max(
      minAllowedSample,
      Math.min(maxAllowedSample, bestFrame * hopSamples + (hopSamples >> 1))
    );
    cutSamples.push(cutSample);
    prevCutSample = cutSample;
  }

  cutSamples.push(totalSamples);

  const slices: Uint8Array[] = [];
  for (let sIdx = 0; sIdx < count; sIdx++) {
    const startByte = cutSamples[sIdx] * 2;
    const endByte = cutSamples[sIdx + 1] * 2;
    const rawSlice = pcmBytes.subarray(startByte, endByte);
    slices.push(applyBoundaryMicroFade(rawSlice, sampleRate, sIdx > 0, sIdx < count - 1));
  }
  return slices;
}

/** Plays a soft non-intrusive audio chime for screen-reader / blind creators on completion or error. */
export function playCompletionChime(kind: 'done' | 'error'): void {
  try {
    const Ctx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = kind === 'done' ? [523.25, 659.25, 783.99] : [330, 246.94];
    const now = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      const t0 = now + idx * 0.11;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.09, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.5);
    });
    window.setTimeout(() => void ctx.close().catch(() => {}), 1400);
  } catch {
    // Ignore audio context block before gesture
  }
}
