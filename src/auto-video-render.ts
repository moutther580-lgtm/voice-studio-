import type { SubtitleSegment } from './types';
import type { VideoAspect } from './video-export';
import { createThreeWorldSession, type ThreeWorldSession } from './three-world-engine';

export type SceneTransition = 'crossfade' | 'slide-left' | 'slide-right' | 'zoom-reveal' | 'dip-black' | 'cut';
export type SceneMotion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';

export type AutoVisualMode = 'documentary' | 'cartoon-story' | 'cartoon-dialogue';
export type CartoonMood = 'curious' | 'excited' | 'surprised' | 'determined' | 'thinking' | 'happy';
export type CartoonSpeakerRole = 'host' | 'companion';
export type CameraShot = 'wide' | 'medium' | 'close-up' | 'two-shot';
export type CartoonSetting =
  | 'ghar-ka-aangan'
  | 'gali-mohalla'
  | 'bazaar'
  | 'chai-dhaba'
  | 'bistar-kamra'
  | 'highway-kkh'
  | 'field-dehaat'
  | 'sky'
  | 'city'
  | 'forest'
  | 'space'
  | 'studio'
  | 'library'
  | 'neon-lab'
  | 'ancient-street';

export type CartoonProp =
  | 'lota'
  | 'chai-cup'
  | 'laathi'
  | 'rassi'
  | 'charpai'
  | 'truck-art'
  | 'cricket-bat'
  | 'biryani-plate'
  | 'grass-tuft'
  | 'lightbulb'
  | 'rocket'
  | 'coin'
  | 'book'
  | 'mic'
  | 'trophy'
  | 'clock'
  | 'shield'
  | 'chart';

export interface AutoRenderScene {
  id: string;
  sceneTitle: string;
  calloutText?: string;
  narrationText: string;
  startSec: number;
  endSec: number;
  speechStartSec: number;
  speechEndSec: number;
  transition: SceneTransition;
  motion: SceneMotion;
  sfxCue?: string;
  sfxQuery?: string;
  imageSourceUrl?: string; // Proxied canvas-safe primary image URL
  videoSourceUrl?: string; // Optional proxied stock MP4 video clip URL
  secondaryImageSourceUrl?: string; // Optional mid-scene B-roll cutaway URL
  visualAltHint?: string;
  characterMood?: CartoonMood | string;
  companionMood?: CartoonMood | string;
  characterType?: string;
  companionType?: string;
  speakerRole?: CartoonSpeakerRole | string;
  cameraShot?: CameraShot | string;
  settingTheme?: CartoonSetting | string;
  propIcon?: CartoonProp | string;
}

export interface AutoRenderOptions {
  title: string;
  aspect: VideoAspect;
  visualMode?: AutoVisualMode;
  scenes: AutoRenderScene[];
  audioBuffer: AudioBuffer;
  showCaptions: boolean;
  kineticCaptions?: boolean;
  showLowerThirds: boolean;
  showIntroTitle?: boolean;
  showOutroCard?: boolean;
  useThreeWorld?: boolean;
  attributionLines?: string[];
  signal?: AbortSignal;
  onProgress?: (pct: number, stageLabel: string) => void;
}

const FPS = 24;
const TRANSITION_SEC = 0.55;

function getCanvasSize(aspect: VideoAspect): { width: number; height: number } {
  if (aspect === '9:16') return { width: 720, height: 1280 };
  if (aspect === '1:1') return { width: 720, height: 720 };
  return { width: 1280, height: 720 };
}

function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function wrapCaptionLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function buildSceneCaptionSegments(scenes: AutoRenderScene[]): SubtitleSegment[] {
  const segments: SubtitleSegment[] = [];
  for (const sc of scenes) {
    const raw = sc.narrationText.replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    const words = raw.split(' ');
    const chunkWordTarget = 11;
    const chunks: string[] = [];
    for (let i = 0; i < words.length; i += chunkWordTarget) {
      chunks.push(words.slice(i, i + chunkWordTarget).join(' '));
    }
    const speechSpan = Math.max(0.5, sc.speechEndSec - sc.speechStartSec);
    const totalWords = Math.max(1, words.length);
    let cursor = sc.speechStartSec;
    for (const c of chunks) {
      const cWords = c.split(' ').length;
      const dur = (cWords / totalWords) * speechSpan;
      segments.push({
        text: c,
        startSec: cursor,
        endSec: cursor + dur,
      });
      cursor += dur;
    }
  }
  return segments;
}

function findActiveCaptionSegment(segments: SubtitleSegment[], sec: number): SubtitleSegment | null {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (sec >= s.startSec && sec <= s.endSec + 0.08) return s;
  }
  return null;
}

async function fetchWithAbortTimeout(url: string, timeoutMs = 10_500): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { signal: controller.signal }).finally(() => window.clearTimeout(timer));
}

async function loadImageBitmapSafe(url?: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const res = await fetchWithAbortTimeout(url, 10_500);
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      const t = window.setTimeout(() => resolve(null), 5000);
      el.onload = () => {
        window.clearTimeout(t);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(t);
        resolve(null);
      };
      el.src = objUrl;
    });
    if (!img) URL.revokeObjectURL(objUrl);
    return img;
  } catch {
    return null;
  }
}

async function loadVideoElementSafe(url?: string): Promise<HTMLVideoElement | null> {
  if (!url) return null;
  try {
    const res = await fetchWithAbortTimeout(url, 12_500);
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const vid = document.createElement('video');
    vid.muted = true;
    vid.loop = true;
    vid.playsInline = true;
    vid.preload = 'auto';

    const loaded = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 7500);
      vid.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve(vid.videoWidth > 0 && vid.videoHeight > 0);
      };
      vid.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
      vid.src = objUrl;
    });
    if (!loaded) {
      URL.revokeObjectURL(objUrl);
      return null;
    }
    return vid;
  } catch {
    return null;
  }
}

async function seekVideoBounded(vid: HTMLVideoElement, targetSec: number): Promise<void> {
  const dur = Number.isFinite(vid.duration) && vid.duration > 0.2 ? vid.duration : 6;
  const wrapped = Math.max(0, targetSec % dur);
  const delta = Math.abs(vid.currentTime - wrapped);
  if (delta < 0.035 && vid.readyState >= 2) return;
  const waitMs = delta > 0.5 ? 180 : 110;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, waitMs);
    vid.onseeked = () => {
      window.clearTimeout(timer);
      resolve();
    };
    try {
      vid.currentTime = wrapped;
    } catch {
      window.clearTimeout(timer);
      resolve();
    }
  });
}

function drawFallbackBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sceneIndex: number,
  progress01: number
) {
  const palettes = [
    ['#0b192c', '#103b4d', '#07111d'],
    ['#162238', '#1e425e', '#0c1524'],
    ['#182924', '#16534a', '#0a1513'],
    ['#221a36', '#332b5e', '#0d0b1a'],
  ];
  const pal = palettes[sceneIndex % palettes.length];
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, pal[0]);
  grad.addColorStop(0.55, pal[1]);
  grad.addColorStop(1, pal[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle slow ambient glow drift
  const cx = width * (0.3 + 0.4 * progress01);
  const cy = height * (0.42 - 0.1 * Math.sin(progress01 * Math.PI));
  const rad = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(width, height) * 0.55);
  rad.addColorStop(0, 'rgba(138, 180, 248, 0.22)');
  rad.addColorStop(1, 'rgba(138, 180, 248, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, width, height);
}

function drawKenBurnsMedia(
  ctx: CanvasRenderingContext2D,
  media: HTMLImageElement | HTMLVideoElement,
  width: number,
  height: number,
  motion: SceneMotion,
  progress01: number,
  extraScale = 1
) {
  const isVideo = media instanceof HTMLVideoElement;
  const iw = (isVideo ? media.videoWidth : media.naturalWidth) || width;
  const ih = (isVideo ? media.videoHeight : media.naturalHeight) || height;
  const coverScale = Math.max(width / iw, height / ih);

  let zoom = isVideo ? 1.02 : 1.06;
  let offsetX = 0;
  let offsetY = 0;

  if (!isVideo) {
    if (motion === 'zoom-in') {
      zoom = 1.0 + 0.12 * progress01;
    } else if (motion === 'zoom-out') {
      zoom = 1.14 - 0.12 * progress01;
    } else if (motion === 'pan-left') {
      zoom = 1.12;
      offsetX = (0.5 - progress01) * width * 0.08;
    } else if (motion === 'pan-right') {
      zoom = 1.12;
      offsetX = (progress01 - 0.5) * width * 0.08;
    }
  }

  const finalScale = coverScale * zoom * extraScale;
  const drawW = iw * finalScale;
  const drawH = ih * finalScale;
  const dx = (width - drawW) / 2 + offsetX;
  const dy = (height - drawH) / 2 + offsetY;
  ctx.drawImage(media, dx, dy, drawW, drawH);
}

function computeRmsEnvelopePerFrame(audioBuffer: AudioBuffer, fps: number): Float32Array {
  const totalFrames = Math.max(1, Math.ceil(audioBuffer.duration * fps));
  const out = new Float32Array(totalFrames);
  const ch0 = audioBuffer.getChannelData(0);
  const samplesPerFrame = Math.max(1, Math.floor(audioBuffer.sampleRate / fps));
  for (let f = 0; f < totalFrames; f++) {
    const start = f * samplesPerFrame;
    const end = Math.min(ch0.length, start + samplesPerFrame);
    let sumSq = 0;
    const step = Math.max(1, Math.floor((end - start) / 120));
    let count = 0;
    for (let i = start; i < end; i += step) {
      const s = ch0[i];
      sumSq += s * s;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    out[f] = Math.min(1, rms * 4.2);
  }
  return out;
}

function drawCartoonPropVector(
  ctx: CanvasRenderingContext2D,
  prop: string,
  cx: number,
  cy: number,
  size: number,
  tSec: number
) {
  ctx.save();
  ctx.translate(cx, cy + Math.sin(tSec * 2.7) * 8);
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#141926';

  // Glowing halo card behind prop
  const halo = ctx.createRadialGradient(0, 0, size * 0.15, 0, 0, size * 0.95);
  halo.addColorStop(0, 'rgba(250, 204, 21, 0.34)');
  halo.addColorStop(1, 'rgba(250, 204, 21, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.95, 0, Math.PI * 2);
  ctx.fill();

  const p = (prop || 'lightbulb').toLowerCase();
  if (p === 'rocket') {
    ctx.rotate(-0.35 + Math.sin(tSec * 4) * 0.05);
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.moveTo(-size * 0.14, size * 0.32);
    ctx.lineTo(0, size * 0.62 + Math.sin(tSec * 22) * 8);
    ctx.lineTo(size * 0.14, size * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.24, size * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(0, -size * 0.08, size * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (p === 'coin') {
    const squash = 0.65 + 0.35 * Math.abs(Math.cos(tSec * 2.3));
    ctx.scale(squash, 1);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#b45309';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.29, 0, Math.PI * 2);
    ctx.stroke();
  } else if (p === 'book') {
    ctx.fillStyle = '#60a5fa';
    ctx.beginPath();
    ctx.roundRect(-size * 0.42, -size * 0.3, size * 0.84, size * 0.62, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fefce8';
    ctx.fillRect(-size * 0.33, -size * 0.22, size * 0.66, size * 0.46);
    ctx.strokeRect(-size * 0.33, -size * 0.22, size * 0.66, size * 0.46);
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.22);
    ctx.lineTo(0, size * 0.24);
    ctx.stroke();
  } else if (p === 'chart') {
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(-size * 0.45, -size * 0.36, size * 0.9, size * 0.72, 12);
    ctx.fill();
    ctx.stroke();
    const bars = [0.24, 0.42, 0.34, 0.56];
    const colors = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6'];
    bars.forEach((h, i) => {
      const bx = -size * 0.3 + i * size * 0.17;
      const bh = size * h * (0.85 + 0.15 * Math.sin(tSec * 3 + i));
      ctx.fillStyle = colors[i];
      ctx.fillRect(bx, size * 0.24 - bh, size * 0.11, bh);
    });
  } else if (p === 'clock') {
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(tSec * 1.4) * size * 0.25, Math.sin(tSec * 1.4) * size * 0.25);
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -size * 0.28);
    ctx.stroke();
  } else if (p === 'trophy') {
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.roundRect(-size * 0.3, -size * 0.36, size * 0.6, size * 0.42, [6, 6, 26, 26]);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(-size * 0.08, size * 0.06, size * 0.16, size * 0.2);
    ctx.fillRect(-size * 0.24, size * 0.26, size * 0.48, size * 0.12);
  } else if (p === 'shield') {
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.42);
    ctx.lineTo(size * 0.34, -size * 0.26);
    ctx.quadraticCurveTo(size * 0.32, size * 0.18, 0, size * 0.44);
    ctx.quadraticCurveTo(-size * 0.32, size * 0.18, -size * 0.34, -size * 0.26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (p === 'mic') {
    ctx.fillStyle = '#a78bfa';
    ctx.beginPath();
    ctx.roundRect(-size * 0.18, -size * 0.38, size * 0.36, size * 0.52, 22);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, size * 0.14);
    ctx.lineTo(0, size * 0.36);
    ctx.moveTo(-size * 0.2, size * 0.36);
    ctx.lineTo(size * 0.2, size * 0.36);
    ctx.stroke();
  } else {
    // Lightbulb default
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(0, -size * 0.08, size * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.roundRect(-size * 0.14, size * 0.18, size * 0.28, size * 0.18, 5);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawInkBeanCharacter(
  ctx: CanvasRenderingContext2D,
  optsChar: {
    cx: number;
    cy: number;
    scale: number;
    bodyColor: string;
    accentColor: string;
    mood: string;
    speechLevel: number;
    tSec: number;
    facing?: 1 | -1;
    variant?: 'host' | 'companion';
    isActiveSpeaker?: boolean;
  }
) {
  const { cx, cy, scale, bodyColor, accentColor, mood, speechLevel, tSec } = optsChar;
  const facing = optsChar.facing ?? 1;
  const variant = optsChar.variant || 'host';
  const isActiveSpeaker = optsChar.isActiveSpeaker !== false;
  const activeLevel = isActiveSpeaker ? speechLevel : 0;
  const listenerNod = !isActiveSpeaker ? Math.sin(tSec * 3.6) * 2.5 : 0;
  const bobY = Math.sin(tSec * 4.2 + (variant === 'companion' ? 1.4 : 0)) * (3 + activeLevel * 8) + listenerNod;
  const breathScaleY = 1 + Math.sin(tSec * 3.1 + (variant === 'companion' ? 0.9 : 0)) * 0.02 + activeLevel * 0.035;
  const tilt = Math.sin(tSec * 2.1) * (isActiveSpeaker ? 0.035 : 0.018);

  ctx.save();
  ctx.translate(cx, cy + bobY);
  ctx.scale(scale * facing, scale * breathScaleY);
  ctx.rotate(tilt);

  // Volumetric rim aura behind active speaker
  if (isActiveSpeaker) {
    const aura = ctx.createRadialGradient(0, -10, 24, 0, -10, 145);
    aura.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    aura.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -10, 145, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft ground shadow
  ctx.fillStyle = 'rgba(8, 12, 22, 0.38)';
  ctx.beginPath();
  ctx.ellipse(0, 128, 66, 15, 0, 0, Math.PI * 2);
  ctx.fill();

  // Back hand gesture wave
  const waveAngle = -0.3 + Math.sin(tSec * (2.5 + activeLevel * 5)) * (0.14 + activeLevel * 0.35);
  ctx.save();
  ctx.translate(-56, 22);
  ctx.rotate(waveAngle);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-28, -22);
  ctx.stroke();
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.arc(-32, -26, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  // Legs
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-22, 92);
  ctx.lineTo(-26, 122);
  ctx.moveTo(22, 92);
  ctx.lineTo(26, 122);
  ctx.stroke();

  // Companion playful antenna tuft on top for instant silhouette distinction
  if (variant === 'companion') {
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-6, -90);
    ctx.quadraticCurveTo(-18, -124, 6, -126);
    ctx.stroke();
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(8, -126, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Rounded ink-outlined cartoon bean torso/head
  ctx.fillStyle = bodyColor;
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.roundRect(-62, -92, 124, 188, [60, 60, 48, 48]);
  ctx.fill();

  // Painted cel-shading highlight & rim light
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.beginPath();
  ctx.ellipse(-26, -54, 30, 56, -0.25, 0, Math.PI * 2);
  ctx.fill();
  // Scarf / hoodie collar accent
  ctx.fillStyle = accentColor;
  ctx.fillRect(-70, 26, 140, 72);
  // Subtle collar stripe
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(-70, 26, 140, 10);
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(-62, -92, 124, 188, [60, 60, 48, 48]);
  ctx.stroke();

  // Front arm pointing / expressive
  ctx.save();
  ctx.translate(56, 28);
  ctx.rotate(Math.sin(tSec * 3.4) * 0.22 - activeLevel * 0.42);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(26, -16);
  ctx.stroke();
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.arc(30, -19, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  // Eyes (natural blink every ~3.2s, offset between host and companion)
  const blinkCycle = (tSec + (variant === 'companion' ? 1.5 : 0)) % 3.2;
  const isBlinking = blinkCycle > 3.04;
  const eyeY = -36;
  const eyeOffsets = [-18, 22];

  eyeOffsets.forEach((ex) => {
    if (isBlinking) {
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(ex - 11, eyeY);
      ctx.lineTo(ex + 11, eyeY);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, 13, mood === 'surprised' ? 17 : 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const lookX = Math.sin(tSec * 1.1) * 3;
      const lookY = mood === 'thinking' ? -4 : 0;
      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.arc(ex + lookX, eyeY + lookY, mood === 'surprised' ? 4.5 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex + lookX + 2, eyeY + lookY - 2, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Eyebrows based on characterMood / companionMood
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  const m = (mood || 'curious').toLowerCase();
  if (m === 'determined') {
    ctx.beginPath();
    ctx.moveTo(-30, -58);
    ctx.lineTo(-8, -51);
    ctx.moveTo(34, -58);
    ctx.lineTo(12, -51);
    ctx.stroke();
  } else if (m === 'surprised' || m === 'excited') {
    ctx.beginPath();
    ctx.arc(-18, -56, 12, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(22, -56, 12, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (m === 'curious' || m === 'thinking') {
    ctx.beginPath();
    ctx.moveTo(-29, -56);
    ctx.lineTo(-9, -58);
    ctx.moveTo(11, -54);
    ctx.lineTo(33, -60);
    ctx.stroke();
  }

  // Cheeks blush
  ctx.fillStyle = 'rgba(244, 114, 182, 0.42)';
  ctx.beginPath();
  ctx.ellipse(-34, -14, 9, 5, 0, 0, Math.PI * 2);
  ctx.ellipse(38, -14, 9, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Lip-synced mouth driven by audio RMS envelope ONLY when active speaker
  const mouthOpen = Math.max(0.06, activeLevel);
  ctx.fillStyle = '#7f1d1d';
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 3.5;
  if (activeLevel > 0.14) {
    ctx.beginPath();
    ctx.ellipse(2, -4, 13, 5 + mouthOpen * 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.ellipse(2, 2 + mouthOpen * 4, 7, 3 + mouthOpen * 3, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (m === 'surprised') {
    ctx.beginPath();
    ctx.arc(2, -3, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(2, -9, 13, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
  }

  if (!isActiveSpeaker) {
    ctx.fillStyle = 'rgba(7, 11, 22, 0.16)';
    ctx.beginPath();
    ctx.roundRect(-62, -92, 124, 188, [60, 60, 48, 48]);
    ctx.fill();
  }

  ctx.restore();
}

function drawComicTurnBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  mood: string,
  progress01: number
) {
  if (progress01 > 0.48) return;
  const popScale = progress01 < 0.08 ? progress01 / 0.08 : 1 - Math.max(0, progress01 - 0.34) / 0.14;
  if (popScale <= 0.05) return;

  const glyph =
    mood === 'surprised' ? '!' : mood === 'curious' || mood === 'thinking' ? '?' : mood === 'excited' ? '★' : '•••';

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(popScale, popScale);
  ctx.fillStyle = '#fef08a';
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(-34, -24, 68, 44, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#111827';
  ctx.font = '800 24px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, 0, -1);
  ctx.restore();
}

function drawCartoonStoryScene(
  ctx: CanvasRenderingContext2D,
  scene: AutoRenderScene,
  sceneIdx: number,
  bgMedia: HTMLImageElement | null,
  width: number,
  height: number,
  tSec: number,
  progress01: number,
  speechLevel: number,
  isDialogueMode: boolean
) {
  const theme = (scene.settingTheme || 'studio').toLowerCase();
  const isPortrait = height > width;
  const activeRole: CartoonSpeakerRole =
    isDialogueMode && (scene.speakerRole || '').toLowerCase() === 'companion' ? 'companion' : 'host';
  const cameraShot = (scene.cameraShot || (isDialogueMode ? 'two-shot' : 'medium')).toLowerCase();

  // Virtual 2.5D camera rig (smooth ease-in-out framing + subtle impact spring)
  const ease = 0.5 - 0.5 * Math.cos(Math.min(1, progress01 * 1.15) * Math.PI);
  let targetZoom = 1.04;
  let targetPanX = 0;
  let targetPanY = 0;

  if (cameraShot === 'close-up') {
    targetZoom = isPortrait ? 1.34 : 1.38;
    targetPanY = -height * 0.05;
    if (isDialogueMode) {
      targetPanX = activeRole === 'host' ? width * 0.21 : -width * 0.21;
    } else {
      targetPanX = isPortrait ? width * 0.06 : width * 0.14;
    }
  } else if (cameraShot === 'medium') {
    targetZoom = 1.16 + 0.04 * ease;
    targetPanY = -height * 0.02;
    if (isDialogueMode) {
      targetPanX = activeRole === 'host' ? width * 0.11 : -width * 0.11;
    } else {
      targetPanX = (0.5 - ease) * width * 0.03;
    }
  } else if (cameraShot === 'two-shot') {
    targetZoom = 1.03 + 0.05 * ease;
    targetPanX = 0;
  } else {
    // wide
    targetZoom = 1.0 + 0.03 * ease;
    targetPanX = (ease - 0.5) * width * 0.025;
  }

  // Impact micro-impulse on dramatic SFX cues
  const isImpulseCue = scene.sfxCue === 'impact' || scene.sfxCue === 'boing';
  const impulseT = isImpulseCue && progress01 < 0.14 ? Math.sin((progress01 / 0.14) * Math.PI) : 0;
  const camZoom = targetZoom + impulseT * 0.035;
  const camShakeX = impulseT * Math.sin(tSec * 45) * 6;
  const camShakeY = impulseT * Math.cos(tSec * 38) * 4;

  const themeGrads: Record<string, [string, string, string]> = {
    sky: ['#0ea5e9', '#38bdf8', '#e0f2fe'],
    city: ['#1e1b4b', '#312e81', '#4338ca'],
    forest: ['#064e3b', '#047857', '#6ee7b7'],
    space: ['#050816', '#1e1b4b', '#3b0764'],
    studio: ['#0f172a', '#1e293b', '#334155'],
    library: ['#29180d', '#4a2c18', '#78350f'],
    'neon-lab': ['#070b1e', '#171547', '#31105c'],
    'ancient-street': ['#2b130c', '#5e2817', '#a65127'],
  };
  const pal = themeGrads[theme] || themeGrads.studio;
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
  skyGrad.addColorStop(0, pal[0]);
  skyGrad.addColorStop(0.65, pal[1]);
  skyGrad.addColorStop(1, pal[2]);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle painted stock photo texture blended softly behind the cartoon stage if matched
  if (bgMedia) {
    ctx.save();
    ctx.globalAlpha = 0.2;
    drawKenBurnsMedia(ctx, bgMedia, width, height, scene.motion, progress01, 1.06);
    ctx.restore();
  }

  // Far Parallax Layer (0.35x camera offset)
  ctx.save();
  ctx.translate(targetPanX * 0.35, targetPanY * 0.25);

  if (theme === 'space') {
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    for (let i = 0; i < 28; i++) {
      const sx = (i * 197 + tSec * 10) % width;
      const sy = (i * 131) % (height * 0.68);
      const r = (i % 3) + 1.1;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (theme === 'sky' || theme === 'forest') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
    for (let i = 0; i < 4; i++) {
      const cx = ((i * 340 + tSec * 18) % (width + 240)) - 120;
      const cy = height * (0.16 + (i % 2) * 0.09);
      ctx.beginPath();
      ctx.ellipse(cx, cy, 88, 28, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + 42, cy - 12, 54, 24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (theme === 'city') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
    const cols = 10;
    const bw = width / cols;
    for (let i = 0; i < cols; i++) {
      const bh = height * (0.22 + ((i * 37) % 5) * 0.06);
      ctx.fillRect(i * bw - ((progress01 * 20) % bw), height * 0.72 - bh, bw - 6, bh + 40);
    }
  } else if (theme === 'neon-lab') {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const gx = (i / 7) * width;
      ctx.beginPath();
      ctx.moveTo(gx, height * 0.58);
      ctx.lineTo(gx + (gx - width / 2) * 0.65, height);
      ctx.stroke();
    }
  } else if (theme === 'ancient-street') {
    ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
    for (let i = 0; i < 4; i++) {
      const lx = width * (0.16 + i * 0.23);
      const ly = height * (0.2 + (i % 2) * 0.05) + Math.sin(tSec * 1.8 + i) * 4;
      ctx.beginPath();
      ctx.arc(lx, ly, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.roundRect(lx - 8, ly - 12, 16, 24, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
    }
  }

  // Depth-of-field atmospheric bokeh orbs across all painted worlds
  for (let b = 0; b < 9; b++) {
    const bx = ((b * 183 + tSec * (8 + (b % 3) * 4)) % (width + 120)) - 60;
    const by = height * (0.14 + ((b * 29) % 55) / 100);
    const br = 24 + (b % 4) * 14;
    const bok = ctx.createRadialGradient(bx, by, 2, bx, by, br);
    bok.addColorStop(0, theme === 'neon-lab' ? 'rgba(56, 189, 248, 0.16)' : 'rgba(255, 255, 255, 0.12)');
    bok.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = bok;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Camera Rig Transform for Midground Stage, Characters & Props
  ctx.save();
  ctx.translate(width / 2 + camShakeX, height / 2 + camShakeY);
  ctx.scale(camZoom, camZoom);
  ctx.translate(-width / 2 + targetPanX, -height / 2 + targetPanY);

  // Stage horizon hill/floor
  const floorY = height * 0.72;
  ctx.fillStyle =
    theme === 'forest'
      ? '#065f46'
      : theme === 'sky'
        ? '#15803d'
        : theme === 'neon-lab'
          ? '#0f172a'
          : theme === 'ancient-street'
            ? '#451a03'
            : '#111827';
  ctx.beginPath();
  ctx.moveTo(-width * 0.3, floorY + 28);
  ctx.quadraticCurveTo(width * 0.5, floorY - 22, width * 1.3, floorY + 28);
  ctx.lineTo(width * 1.3, height * 1.4);
  ctx.lineTo(-width * 0.3, height * 1.4);
  ctx.closePath();
  ctx.fill();

  const bodyColors = ['#fbbf24', '#38bdf8', '#fb7185', '#34d399'];
  const accentColors = ['#0f766e', '#7c3aed', '#b45309', '#1d4ed8'];

  if (isDialogueMode) {
    // 2-Character Animated Cartoon Dialogue Stage
    const hostX = isPortrait ? width * 0.27 : width * 0.26;
    const compX = isPortrait ? width * 0.73 : width * 0.74;
    const baseY = isPortrait ? height * 0.56 : height * 0.58;
    const baseScale = isPortrait ? 0.88 : 0.84;

    const hostActive = activeRole === 'host';
    const compActive = activeRole === 'companion';

    // Volumetric overhead spotlight beam aimed at active speaker
    const spotX = hostActive ? hostX : compX;
    const spotGrad = ctx.createLinearGradient(spotX, 0, spotX, height * 0.78);
    spotGrad.addColorStop(0, 'rgba(255, 255, 255, 0.20)');
    spotGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = spotGrad;
    ctx.beginPath();
    ctx.moveTo(spotX - 45, 0);
    ctx.lineTo(spotX + 45, 0);
    ctx.lineTo(spotX + 170, height * 0.78);
    ctx.lineTo(spotX - 170, height * 0.78);
    ctx.closePath();
    ctx.fill();

    // Floating prop sits cleanly between both characters
    const propX = width * 0.5;
    const propY = isPortrait ? height * 0.3 : height * 0.36;
    drawCartoonPropVector(ctx, scene.propIcon || 'lightbulb', propX, propY, isPortrait ? 82 : 96, tSec);

    // Character 1: Host (left, facing right)
    drawInkBeanCharacter(ctx, {
      cx: hostX,
      cy: baseY,
      scale: hostActive ? baseScale * 1.07 : baseScale * 0.96,
      bodyColor: '#fbbf24',
      accentColor: '#0f766e',
      mood: scene.characterMood || 'curious',
      speechLevel,
      tSec,
      facing: 1,
      variant: 'host',
      isActiveSpeaker: hostActive,
    });

    // Character 2: Companion (right, facing left)
    drawInkBeanCharacter(ctx, {
      cx: compX,
      cy: baseY,
      scale: compActive ? baseScale * 1.07 : baseScale * 0.96,
      bodyColor: '#38bdf8',
      accentColor: '#6d28d9',
      mood: scene.companionMood || 'excited',
      speechLevel,
      tSec,
      facing: -1,
      variant: 'companion',
      isActiveSpeaker: compActive,
    });

    drawComicTurnBadge(
      ctx,
      spotX + (hostActive ? 54 : -54),
      baseY - 125 * baseScale,
      hostActive ? scene.characterMood || 'curious' : scene.companionMood || 'excited',
      progress01
    );
  } else {
    // Solo Host Cartoon Story Stage
    const charScale = isPortrait ? 1.06 : 0.92;
    const charX = isPortrait ? width * 0.4 : width * 0.34;
    const charY = isPortrait ? height * 0.56 : height * 0.57;

    const spotGrad = ctx.createLinearGradient(charX, 0, charX, height * 0.78);
    spotGrad.addColorStop(0, 'rgba(255, 255, 255, 0.20)');
    spotGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = spotGrad;
    ctx.beginPath();
    ctx.moveTo(charX - 45, 0);
    ctx.lineTo(charX + 45, 0);
    ctx.lineTo(charX + 175, height * 0.78);
    ctx.lineTo(charX - 175, height * 0.78);
    ctx.closePath();
    ctx.fill();

    drawInkBeanCharacter(ctx, {
      cx: charX,
      cy: charY,
      scale: charScale,
      bodyColor: bodyColors[sceneIdx % bodyColors.length],
      accentColor: accentColors[sceneIdx % accentColors.length],
      mood: scene.characterMood || 'curious',
      speechLevel,
      tSec,
      facing: 1,
      variant: 'host',
      isActiveSpeaker: true,
    });

    const propX = isPortrait ? width * 0.74 : width * 0.7;
    const propY = isPortrait ? height * 0.36 : height * 0.44;
    drawCartoonPropVector(ctx, scene.propIcon || 'lightbulb', propX, propY, isPortrait ? 94 : 112, tSec);

    drawComicTurnBadge(
      ctx,
      charX + 64,
      charY - 128 * charScale,
      scene.characterMood || 'curious',
      progress01
    );
  }

  ctx.restore();
}

function drawSceneVisualLayer(
  ctx: CanvasRenderingContext2D,
  scene: AutoRenderScene,
  sceneIdx: number,
  media: HTMLImageElement | HTMLVideoElement | null,
  width: number,
  height: number,
  progress01: number,
  extraScale = 1
) {
  if (media) {
    drawKenBurnsMedia(ctx, media, width, height, scene.motion, progress01, extraScale);
  } else {
    drawFallbackBackdrop(ctx, width, height, sceneIdx, progress01);
  }
}

export async function renderAutomatedDocumentaryVideo(
  opts: AutoRenderOptions
): Promise<{ blob: Blob; ext: 'mp4' | 'webm'; engine: 'webcodecs-mp4' | 'mediarecorder' }> {
  const { width, height } = getCanvasSize(opts.aspect);
  const totalDurationSec = Math.max(1, opts.audioBuffer.duration);
  const captionSegments = buildSceneCaptionSegments(opts.scenes);
  const isCartoonMode = opts.visualMode === 'cartoon-story' || opts.visualMode === 'cartoon-dialogue';
  const isDialogueMode = opts.visualMode === 'cartoon-dialogue';
  const envelope = computeRmsEnvelopePerFrame(opts.audioBuffer, FPS);

  opts.onProgress?.(
    4,
    isDialogueMode
      ? 'Preparing 2-character 2.5D animated world, camera rig & dual lip-sync...'
      : isCartoonMode
        ? 'Preparing 2.5D animated cartoon world & character lip-sync...'
        : 'Loading copyright-safe stock photos & video clips into canvas...'
  );
  const loadedImages: Array<HTMLImageElement | null> = [];
  const loadedVideos: Array<HTMLVideoElement | null> = [];
  const loadedSecondaryImages: Array<HTMLImageElement | null> = [];
  for (let i = 0; i < opts.scenes.length; i++) {
    if (opts.signal?.aborted) throw new Error('Video render cancelled.');
    loadedImages.push(await loadImageBitmapSafe(opts.scenes[i].imageSourceUrl));
    loadedVideos.push(
      !isCartoonMode && opts.scenes[i].videoSourceUrl
        ? await loadVideoElementSafe(opts.scenes[i].videoSourceUrl)
        : null
    );
    const secUrl = opts.scenes[i].secondaryImageSourceUrl;
    loadedSecondaryImages.push(
      secUrl && secUrl !== opts.scenes[i].imageSourceUrl
        ? await loadImageBitmapSafe(secUrl)
        : null
    );
  }

  let threeSession: ThreeWorldSession | null = null;
  if (isCartoonMode && opts.useThreeWorld !== false) {
    threeSession = createThreeWorldSession(width, height, opts.visualMode || 'cartoon-dialogue');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not initialize 2D video canvas.');

  const cleanTitle = (opts.title || 'Voice Studio Documentary').trim().slice(0, 80);
  const fontSize = opts.aspect === '16:9' ? 34 : 30;
  const lineHeight = Math.round(fontSize * 1.42);
  const padX = Math.round(width * 0.07);
  const maxCaptionWidth = width - padX * 2;
  const maxLines = opts.aspect === '9:16' ? 5 : 3;

  const drawFrame = (sec: number) => {
    const clamped = Math.max(0, Math.min(totalDurationSec, sec));
    let activeIdx = opts.scenes.findIndex((s) => clamped >= s.startSec && clamped <= s.endSec);
    if (activeIdx < 0) activeIdx = opts.scenes.length - 1;
    const sc = opts.scenes[activeIdx];
    const sceneDur = Math.max(0.5, sc.endSec - sc.startSec);
    const localElapsed = Math.max(0, clamped - sc.startSec);
    const sceneProgress = Math.min(1, localElapsed / sceneDur);

    ctx.fillStyle = '#070c16';
    ctx.fillRect(0, 0, width, height);

    const prevIdx = activeIdx > 0 ? activeIdx - 1 : -1;
    const inTransition = prevIdx >= 0 && localElapsed < TRANSITION_SEC && sc.transition !== 'cut';
    const transT = inTransition ? Math.min(1, localElapsed / TRANSITION_SEC) : 1;

    const frameIdx = Math.min(envelope.length - 1, Math.max(0, Math.floor(clamped * FPS)));
    const speechLevel = envelope[frameIdx] || 0;

    const drawActiveVisualWithCutaway = (
      targetScene: AutoRenderScene,
      targetIdx: number,
      targetProg: number,
      targetElapsed: number,
      targetDur: number,
      extraScale = 1
    ) => {
      const primaryVideo = loadedVideos[targetIdx];
      const primaryImg = loadedImages[targetIdx];
      const secondaryImg = loadedSecondaryImages[targetIdx];
      if (isCartoonMode) {
        if (threeSession) {
          threeSession.renderFrame(
            clamped,
            targetScene,
            targetProg,
            speechLevel,
            isDialogueMode,
            ctx,
            width,
            height
          );
        } else {
          drawCartoonStoryScene(
            ctx,
            targetScene,
            targetIdx,
            primaryImg,
            width,
            height,
            clamped,
            targetProg,
            speechLevel,
            isDialogueMode
          );
        }
        // Subtle framed stock cutaway card in the second half of scene when matched stock image exists
        const cutawayAsset = secondaryImg || primaryImg;
        if (cutawayAsset && targetDur > 3.6 && targetElapsed >= targetDur * 0.5 && targetElapsed <= targetDur * 0.88) {
          const cutW = Math.round(width * (width < height ? 0.42 : 0.3));
          const cutH = Math.round(cutW * 0.62);
          const cutX = width - padX - cutW;
          const cutY = width < height ? 168 : 96;
          const enterCut = Math.min(1, (targetElapsed - targetDur * 0.5) / 0.28);
          const exitCut = Math.min(1, (targetDur * 0.88 - targetElapsed) / 0.24);
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(0.95, enterCut * exitCut));
          ctx.fillStyle = '#0f172a';
          ctx.strokeStyle = '#111827';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.roundRect(cutX, cutY, cutW, cutH, 12);
          ctx.fill();
          ctx.clip();
          drawKenBurnsMedia(ctx, cutawayAsset, cutW, cutH, 'zoom-in', targetProg, 1.0);
          ctx.restore();
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(0.95, enterCut * exitCut));
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.roundRect(cutX, cutY, cutW, cutH, 12);
          ctx.stroke();
          ctx.restore();
        }
        return;
      }
      const primaryMedia: HTMLImageElement | HTMLVideoElement | null =
        primaryVideo && primaryVideo.readyState >= 2 ? primaryVideo : primaryImg;
      const cutAt = targetDur * 0.48;
      if (!secondaryImg || targetDur < 3.5 || targetElapsed < cutAt) {
        drawSceneVisualLayer(ctx, targetScene, targetIdx, primaryMedia, width, height, targetProg, extraScale);
        return;
      }
      const cutFadeDur = 0.45;
      const cutElapsed = targetElapsed - cutAt;
      const altMotion: SceneMotion = targetScene.motion === 'zoom-in' ? 'pan-left' : 'zoom-in';
      const subProg = Math.min(1, cutElapsed / Math.max(0.5, targetDur - cutAt));
      if (cutElapsed < cutFadeDur) {
        drawSceneVisualLayer(ctx, targetScene, targetIdx, primaryMedia, width, height, targetProg, extraScale);
        ctx.save();
        ctx.globalAlpha = Math.min(1, cutElapsed / cutFadeDur);
        drawKenBurnsMedia(ctx, secondaryImg, width, height, altMotion, subProg, extraScale);
        ctx.restore();
      } else {
        drawKenBurnsMedia(ctx, secondaryImg, width, height, altMotion, subProg, extraScale);
      }
    };

    if (inTransition && prevIdx >= 0) {
      const prevScene = opts.scenes[prevIdx];
      const prevDur = Math.max(0.5, prevScene.endSec - prevScene.startSec);
      const prevElapsed = Math.max(0, clamped - prevScene.startSec);
      const prevProg = Math.min(1, prevElapsed / prevDur);

      if (sc.transition === 'crossfade') {
        drawActiveVisualWithCutaway(prevScene, prevIdx, prevProg, prevElapsed, prevDur);
        ctx.save();
        ctx.globalAlpha = transT;
        drawActiveVisualWithCutaway(sc, activeIdx, sceneProgress, localElapsed, sceneDur);
        ctx.restore();
      } else if (sc.transition === 'slide-left' || sc.transition === 'slide-right') {
        const dir = sc.transition === 'slide-left' ? -1 : 1;
        const ease = 1 - Math.pow(1 - transT, 3);
        ctx.save();
        ctx.translate(dir * width * ease, 0);
        drawActiveVisualWithCutaway(prevScene, prevIdx, prevProg, prevElapsed, prevDur);
        ctx.restore();
        ctx.save();
        ctx.translate(-dir * width * (1 - ease), 0);
        drawActiveVisualWithCutaway(sc, activeIdx, sceneProgress, localElapsed, sceneDur);
        ctx.restore();
      } else if (sc.transition === 'zoom-reveal') {
        drawActiveVisualWithCutaway(prevScene, prevIdx, prevProg, prevElapsed, prevDur);
        ctx.save();
        ctx.globalAlpha = transT;
        drawActiveVisualWithCutaway(
          sc,
          activeIdx,
          sceneProgress,
          localElapsed,
          sceneDur,
          1.12 - 0.12 * transT
        );
        ctx.restore();
      } else if (sc.transition === 'dip-black') {
        if (transT < 0.5) {
          drawActiveVisualWithCutaway(prevScene, prevIdx, prevProg, prevElapsed, prevDur);
          ctx.fillStyle = `rgba(0,0,0,${transT * 2})`;
          ctx.fillRect(0, 0, width, height);
        } else {
          drawActiveVisualWithCutaway(sc, activeIdx, sceneProgress, localElapsed, sceneDur);
          ctx.fillStyle = `rgba(0,0,0,${(1 - transT) * 2})`;
          ctx.fillRect(0, 0, width, height);
        }
      }
    } else {
      drawActiveVisualWithCutaway(sc, activeIdx, sceneProgress, localElapsed, sceneDur);
    }

    // Subtle cinematic radial vignette + dark edge gradients for crisp documentary legibility
    const vignette = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.3,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(4, 8, 16, 0.52)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    const topGrad = ctx.createLinearGradient(0, 0, 0, 150);
    topGrad.addColorStop(0, 'rgba(6, 10, 18, 0.74)');
    topGrad.addColorStop(1, 'rgba(6, 10, 18, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, width, 150);

    const botGrad = ctx.createLinearGradient(0, height - 290, 0, height);
    botGrad.addColorStop(0, 'rgba(6, 10, 18, 0)');
    botGrad.addColorStop(1, 'rgba(6, 10, 18, 0.88)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, height - 290, width, 290);

    // Top documentary chapter header / lower-third pill
    let chapIsRtl = false;
    if (opts.showLowerThirds) {
      const labelAlpha = Math.min(1, localElapsed / 0.35);
      ctx.save();
      ctx.globalAlpha = labelAlpha;
      const chapText = `${activeIdx + 1}/${opts.scenes.length} · ${sc.sceneTitle || cleanTitle}`;
      chapIsRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(chapText);
      ctx.font = `700 ${opts.aspect === '9:16' ? 24 : 22}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
      const measuredW = Math.min(maxCaptionWidth - 28, ctx.measureText(chapText).width);
      const pillW = measuredW + 36;
      const pillX = chapIsRtl ? width - padX - pillW : padX;
      ctx.fillStyle = 'rgba(11, 107, 99, 0.90)';
      ctx.beginPath();
      ctx.roundRect(pillX, 32, pillW, 46, 10);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.direction = chapIsRtl ? 'rtl' : 'ltr';
      ctx.textAlign = chapIsRtl ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(chapText, chapIsRtl ? pillX + pillW - 18 : pillX + 18, 55, pillW - 36);
      ctx.restore();
    }

    // Vox / Dhruv Rathee animated highlight callout card (key stat / takeaway)
    const callout = (sc.calloutText || '').trim();
    if (callout && opts.showLowerThirds && localElapsed >= 0.65 && localElapsed <= sceneDur - 0.35) {
      const enterT = Math.min(1, (localElapsed - 0.65) / 0.35);
      const exitT = Math.min(1, (sceneDur - 0.35 - localElapsed) / 0.25);
      const alpha = Math.max(0, Math.min(1, enterT * exitT));
      const easeIn = 1 - Math.pow(1 - enterT, 3);
      const slideY = (1 - easeIn) * 14;
      const isCalloutRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(callout);

      ctx.save();
      ctx.globalAlpha = alpha;
      const cFont = opts.aspect === '9:16' ? 25 : 23;
      ctx.font = `700 ${cFont}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
      const maxBadgeW = opts.aspect === '9:16' ? maxCaptionWidth : Math.round(width * 0.44);
      const textW = Math.min(maxBadgeW - 44, ctx.measureText(callout).width);
      const boxW = textW + 46;
      const boxH = 54;
      const boxY = (opts.aspect === '9:16' ? 96 : 30) + slideY;
      const boxX = opts.aspect === '9:16'
        ? (isCalloutRtl ? width - padX - boxW : padX)
        : (chapIsRtl ? padX : width - padX - boxW);

      ctx.fillStyle = 'rgba(13, 19, 34, 0.90)';
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 10);
      ctx.fill();
      ctx.stroke();

      // Glowing amber accent stripe (left for LTR, right for RTL)
      ctx.fillStyle = '#f59e0b';
      const barW = 6;
      const barX = isCalloutRtl ? boxX + boxW - barW - 4 : boxX + 4;
      ctx.beginPath();
      ctx.roundRect(barX, boxY + 8, barW, boxH - 16, 3);
      ctx.fill();

      ctx.fillStyle = '#fef3c7';
      ctx.direction = isCalloutRtl ? 'rtl' : 'ltr';
      ctx.textAlign = isCalloutRtl ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        callout,
        isCalloutRtl ? boxX + boxW - 22 : boxX + 22,
        boxY + boxH / 2,
        boxW - 40
      );
      ctx.restore();
    }

    // Burned-in RTL Urdu / LTR English synced captions with optional Karaoke Kinetic Word Highlight
    if (opts.showCaptions) {
      const activeSeg = findActiveCaptionSegment(captionSegments, clamped);
      if (activeSeg) {
        const activeText = activeSeg.text;
        const isRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(activeText);
        ctx.font = `700 ${fontSize}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
        const lines = wrapCaptionLines(ctx, activeText, maxCaptionWidth - 44, maxLines);
        const boxHeight = lines.length * lineHeight + 34;
        const boxY = height - 88 - boxHeight;

        ctx.fillStyle = 'rgba(8, 13, 24, 0.86)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(padX, boxY, maxCaptionWidth, boxHeight, 14);
        ctx.fill();
        ctx.stroke();

        const useKinetic = opts.kineticCaptions !== false;
        const segDur = Math.max(0.2, activeSeg.endSec - activeSeg.startSec);
        const segProg01 = Math.max(0, Math.min(1, (clamped - activeSeg.startSec) / segDur));

        if (isRtl) {
          // Preserve joined Nastaliq ligatures with full-line RTL draw + animated progress bar
          ctx.fillStyle = '#ffffff';
          ctx.direction = 'rtl';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          lines.forEach((line, idx) => {
            const y = boxY + 18 + lineHeight * idx + lineHeight / 2;
            ctx.fillText(line, width / 2, y, maxCaptionWidth - 36);
          });
          if (useKinetic) {
            const barW = Math.max(24, (maxCaptionWidth - 48) * segProg01);
            ctx.fillStyle = '#facc15';
            ctx.beginPath();
            ctx.roundRect(width - padX - 24 - barW, boxY + boxHeight - 9, barW, 4, 2);
            ctx.fill();
          }
        } else if (useKinetic) {
          // LTR Karaoke word-by-word active pill highlight
          const allWords = lines.flatMap((l) => l.split(' ')).filter(Boolean);
          const activeWordGlobal = Math.min(
            Math.max(0, allWords.length - 1),
            Math.floor(segProg01 * allWords.length)
          );
          let wordCursor = 0;
          ctx.direction = 'ltr';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const spaceW = ctx.measureText(' ').width;

          lines.forEach((line, lineIdx) => {
            const words = line.split(' ').filter(Boolean);
            const totalLineW = Math.min(maxCaptionWidth - 40, ctx.measureText(line).width);
            let drawX = width / 2 - totalLineW / 2;
            const y = boxY + 18 + lineHeight * lineIdx + lineHeight / 2;

            words.forEach((w) => {
              const ww = ctx.measureText(w).width;
              const isSpoken = wordCursor === activeWordGlobal;
              if (isSpoken) {
                ctx.fillStyle = '#facc15';
                ctx.beginPath();
                ctx.roundRect(drawX - 6, y - fontSize * 0.58, ww + 12, fontSize * 1.18, 7);
                ctx.fill();
                ctx.fillStyle = '#090f1d';
              } else {
                ctx.fillStyle = wordCursor < activeWordGlobal ? '#e2e8f0' : '#ffffff';
              }
              ctx.fillText(w, drawX, y);
              drawX += ww + spaceW;
              wordCursor++;
            });
          });
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.direction = 'ltr';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          lines.forEach((line, idx) => {
            const y = boxY + 18 + lineHeight * idx + lineHeight / 2;
            ctx.fillText(line, width / 2, y, maxCaptionWidth - 36);
          });
        }
      }
    }

    // Optional opening cinematic documentary title bumper (first 2.0s)
    if (opts.showIntroTitle && clamped < 2.05) {
      const fadeIn = Math.min(1, clamped / 0.35);
      const fadeOut = Math.min(1, (2.05 - clamped) / 0.4);
      const titleAlpha = Math.max(0, Math.min(1, fadeIn * fadeOut));
      if (titleAlpha > 0.02) {
        const isTitleRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(cleanTitle);
        ctx.save();
        ctx.globalAlpha = titleAlpha;
        ctx.fillStyle = 'rgba(6, 10, 18, 0.56)';
        ctx.fillRect(0, 0, width, height);

        const tFont = opts.aspect === '9:16' ? 40 : 44;
        ctx.font = `800 ${tFont}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
        const titleLines = wrapCaptionLines(ctx, cleanTitle, maxCaptionWidth - 60, 2);
        const titleLh = Math.round(tFont * 1.32);
        const cardH = titleLines.length * titleLh + 52;
        const cardY = Math.round(height * 0.36 - cardH / 2);

        ctx.fillStyle = 'rgba(13, 19, 34, 0.90)';
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(padX, cardY, maxCaptionWidth, cardH, 14);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.direction = isTitleRtl ? 'rtl' : 'ltr';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        titleLines.forEach((line, idx) => {
          ctx.fillText(line, width / 2, cardY + 26 + titleLh * idx + titleLh / 2, maxCaptionWidth - 52);
        });
        ctx.restore();
      }
    }

    // Optional closing documentary outro card (last 2.1s)
    if (opts.showOutroCard && totalDurationSec > 4.5 && clamped > totalDurationSec - 2.1) {
      const remaining = totalDurationSec - clamped;
      const fadeIn = Math.min(1, (2.1 - remaining) / 0.35);
      const fadeOut = Math.min(1, remaining / 0.3);
      const outAlpha = Math.max(0, Math.min(1, fadeIn * fadeOut));
      if (outAlpha > 0.02) {
        ctx.save();
        ctx.globalAlpha = outAlpha;
        ctx.fillStyle = 'rgba(7, 11, 20, 0.86)';
        ctx.fillRect(0, 0, width, height);

        const credLines = (opts.attributionLines || []).slice(0, 3);
        const cardW = Math.min(maxCaptionWidth, width - padX * 2);
        const cardH = credLines.length
          ? (opts.aspect === '9:16' ? 300 : 265)
          : (opts.aspect === '9:16' ? 240 : 210);
        const cardX = (width - cardW) / 2;
        const cardY = (height - cardH) / 2;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.78)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, 16);
        ctx.fill();
        ctx.stroke();

        ctx.direction = 'ltr';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#34d399';
        ctx.font = `700 ${opts.aspect === '9:16' ? 24 : 22}px system-ui, -apple-system, sans-serif`;
        ctx.fillText('Thanks for Watching · Subscribe for More', width / 2, cardY + 52, cardW - 44);

        const isTitleRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(cleanTitle);
        ctx.direction = isTitleRtl ? 'rtl' : 'ltr';
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 ${opts.aspect === '9:16' ? 30 : 32}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
        ctx.fillText(cleanTitle, width / 2, cardY + 114, cardW - 48);

        ctx.direction = 'ltr';
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '500 16px system-ui, -apple-system, sans-serif';
        if (credLines.length) {
          ctx.fillText('Credits (CC0 / Public Domain & Original Narration):', width / 2, cardY + 162, cardW - 44);
          ctx.font = '400 14px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = '#94a3b8';
          credLines.forEach((line, cIdx) => {
            ctx.fillText(line.slice(0, 72), width / 2, cardY + 188 + cIdx * 22, cardW - 44);
          });
        } else {
          ctx.fillText('Produced with copyright-free visuals & original narration', width / 2, cardY + cardH - 36, cardW - 44);
        }
        ctx.restore();
      }
    }

    // Progress bar & clock
    const pct = Math.min(1, clamped / totalDurationSec);
    const barY = height - 48;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.beginPath();
    ctx.roundRect(padX, barY, maxCaptionWidth, 6, 3);
    ctx.fill();

    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.roundRect(padX, barY, Math.max(6, maxCaptionWidth * pct), 6, 3);
    ctx.fill();

    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${formatClock(clamped)} / ${formatClock(totalDurationSec)}`, padX, barY + 12);
  };

  try {
    // Attempt super-fast offline WebCodecs MP4 export first (with resilient codec negotiation & MediaRecorder fallback)
    if (
      typeof VideoEncoder !== 'undefined' &&
      typeof AudioEncoder !== 'undefined' &&
      typeof VideoFrame !== 'undefined' &&
      typeof AudioData !== 'undefined'
    ) {
      try {
        const audioConfig: AudioEncoderConfig = {
          codec: 'mp4a.40.2',
          numberOfChannels: 2,
          sampleRate: opts.audioBuffer.sampleRate,
          bitrate: 128_000,
        };
        const aSupport = await AudioEncoder.isConfigSupported(audioConfig).catch(() => ({ supported: false }));

        let chosenVideoConfig: VideoEncoderConfig | null = null;
        if (aSupport.supported) {
          const avcCodecs = ['avc1.420028', 'avc1.4d0028', 'avc1.640028', 'avc1.42001f'];
          const accelModes: Array<'no-preference' | 'prefer-software'> = ['no-preference', 'prefer-software'];
          outer: for (const hardwareAcceleration of accelModes) {
            for (const codec of avcCodecs) {
              const cfg: VideoEncoderConfig = {
                codec,
                width,
                height,
                bitrate: 2_600_000,
                framerate: FPS,
                hardwareAcceleration,
              };
              const res = await VideoEncoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
              if (res.supported) {
                chosenVideoConfig = cfg;
                break outer;
              }
            }
          }
        }

        if (chosenVideoConfig && aSupport.supported) {
          opts.onProgress?.(10, 'Encoding MP4 video using fast hardware WebCodecs...');
          const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
          const target = new ArrayBufferTarget();
          const muxer = new Muxer({
            target,
            video: { codec: 'avc', width, height },
            audio: {
              codec: 'aac',
              numberOfChannels: 2,
              sampleRate: opts.audioBuffer.sampleRate,
            },
            fastStart: 'in-memory',
          });

          let encoderErr: Error | null = null;
          const videoEncoder = new VideoEncoder({
            output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
            error: (err) => {
              encoderErr = err instanceof Error ? err : new Error(String(err));
            },
          });
          const audioEncoder = new AudioEncoder({
            output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
            error: (err) => {
              encoderErr = err instanceof Error ? err : new Error(String(err));
            },
          });

          try {
            videoEncoder.configure(chosenVideoConfig);
            audioEncoder.configure(audioConfig);

            const sr = opts.audioBuffer.sampleRate;
            const totalSamples = opts.audioBuffer.length;
            const ch0 = opts.audioBuffer.getChannelData(0);
            const ch1 = opts.audioBuffer.numberOfChannels > 1 ? opts.audioBuffer.getChannelData(1) : ch0;
            const audioBlockSize = sr;
            for (let offset = 0; offset < totalSamples; offset += audioBlockSize) {
              if (opts.signal?.aborted) throw new Error('Video render cancelled.');
              if (encoderErr) throw encoderErr;
              const count = Math.min(audioBlockSize, totalSamples - offset);
              const planar = new Float32Array(count * 2);
              planar.set(ch0.subarray(offset, offset + count), 0);
              planar.set(ch1.subarray(offset, offset + count), count);
              const audioData = new AudioData({
                format: 'f32-planar',
                sampleRate: sr,
                numberOfFrames: count,
                numberOfChannels: 2,
                timestamp: Math.round((offset / sr) * 1_000_000),
                data: planar,
              });
              audioEncoder.encode(audioData);
              audioData.close();
            }

            const totalVideoFrames = Math.ceil(totalDurationSec * FPS);
            let lastBucket = -1;
            for (let frameIdx = 0; frameIdx < totalVideoFrames; frameIdx++) {
              if (opts.signal?.aborted) throw new Error('Video render cancelled.');
              if (encoderErr) throw encoderErr;

              const sec = frameIdx / FPS;
              let activeVidIdx = opts.scenes.findIndex((s) => sec >= s.startSec && sec <= s.endSec);
              if (activeVidIdx < 0) activeVidIdx = opts.scenes.length - 1;
              const activeVid = loadedVideos[activeVidIdx];
              if (activeVid && !isCartoonMode) {
                await seekVideoBounded(activeVid, Math.max(0, sec - opts.scenes[activeVidIdx].startSec));
              }
              drawFrame(sec);
              const timestampUs = Math.round((frameIdx * 1_000_000) / FPS);
              const durationUs = Math.round(1_000_000 / FPS);
              const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
              videoEncoder.encode(frame, { keyFrame: frameIdx % (FPS * 2) === 0 });
              frame.close();

              if (videoEncoder.encodeQueueSize > 8) {
                await videoEncoder.flush();
              }

              const pct = Math.min(96, 12 + Math.floor((frameIdx / totalVideoFrames) * 84));
              const bucket = Math.floor(pct / 5);
              if (bucket !== lastBucket) {
                lastBucket = bucket;
                opts.onProgress?.(pct, `Rendering video frames (${pct}%)...`);
                await new Promise((r) => setTimeout(r, 0));
              }
            }

            await videoEncoder.flush();
            await audioEncoder.flush();
            if (encoderErr) throw encoderErr;

            muxer.finalize();
            opts.onProgress?.(100, 'MP4 video ready!');
            return {
              blob: new Blob([target.buffer], { type: 'video/mp4' }),
              ext: 'mp4',
              engine: 'webcodecs-mp4',
            };
          } finally {
            try {
              if (videoEncoder.state !== 'closed') videoEncoder.close();
            } catch {
              // Ignore
            }
            try {
              if (audioEncoder.state !== 'closed') audioEncoder.close();
            } catch {
              // Ignore
            }
          }
        }
      } catch (webcodecsErr) {
        if (opts.signal?.aborted) throw webcodecsErr;
        console.warn('[voice-studio] WebCodecs MP4 encode fell back to MediaRecorder:', webcodecsErr);
      }
    }

    // Fallback: Real-time MediaRecorder (works on browsers without WebCodecs H.264/AAC)
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('This browser does not support client-side video export.');
    }

    opts.onProgress?.(10, 'Using real-time browser recorder fallback...');
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx();
    const audioDest = audioCtx.createMediaStreamDestination();
    const srcNode = audioCtx.createBufferSource();
    srcNode.buffer = opts.audioBuffer;
    srcNode.connect(audioDest);

    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const canvasStream = canvas.captureStream(FPS);
    const combined = new MediaStream([...canvasStream.getVideoTracks(), ...audioDest.stream.getAudioTracks()]);

    const candidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
      { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
      { mime: 'video/mp4', ext: 'mp4' },
      { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
      { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
      { mime: 'video/webm', ext: 'webm' },
    ];
    const picked = candidates.find((c) => MediaRecorder.isTypeSupported(c.mime)) || { mime: '', ext: 'webm' as const };
    const recorder = new MediaRecorder(combined, picked.mime ? { mimeType: picked.mime, videoBitsPerSecond: 2_200_000 } : undefined);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const blob = await new Promise<Blob>((resolve, reject) => {
      let timerId = 0;
      let settled = false;
      const cleanup = () => {
        if (timerId) window.clearInterval(timerId);
        try {
          srcNode.disconnect();
        } catch {
          // Ignore
        }
        canvasStream.getTracks().forEach((t) => t.stop());
        audioDest.stream.getTracks().forEach((t) => t.stop());
        void audioCtx.close().catch(() => {});
      };
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
      };

      recorder.onerror = () => done(new Error('Real-time video recorder failed.'));
      recorder.onstop = () => done(opts.signal?.aborted ? new Error('Video render cancelled.') : undefined);

      opts.signal?.addEventListener(
        'abort',
        () => {
          try {
            srcNode.stop();
          } catch {
            // Ignore
          }
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {
            // Ignore
          }
        },
        { once: true }
      );

      drawFrame(0);
      loadedVideos.forEach((v) => {
        if (v) void v.play().catch(() => {});
      });
      recorder.start(250);
      const t0 = audioCtx.currentTime;
      srcNode.start(t0);
      srcNode.onended = () => {
        drawFrame(totalDurationSec);
        opts.onProgress?.(100, 'Video ready!');
        window.setTimeout(() => {
          if (recorder.state !== 'inactive') recorder.stop();
        }, 120);
      };
      timerId = window.setInterval(() => {
        const elapsed = audioCtx.currentTime - t0;
        drawFrame(elapsed);
        const pct = Math.min(98, 10 + Math.floor((elapsed / totalDurationSec) * 88));
        opts.onProgress?.(pct, `Recording video in real time (${pct}%)...`);
      }, 42);
    });

    return { blob, ext: picked.ext, engine: 'mediarecorder' };
  } finally {
    threeSession?.dispose();
    for (const img of loadedImages) {
      if (img?.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    }
    for (const vid of loadedVideos) {
      if (vid?.src.startsWith('blob:')) {
        vid.pause();
        URL.revokeObjectURL(vid.src);
      }
    }
    for (const img of loadedSecondaryImages) {
      if (img?.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    }
  }
}

/**
 * Generates an instant high-contrast 1280x720 (or vertical 720x1280) YouTube Thumbnail PNG.
 */
export async function renderYouTubeThumbnailBlob(opts: {
  title: string;
  calloutText?: string;
  imageUrl?: string;
  aspect?: VideoAspect;
  visualMode?: AutoVisualMode;
  characterMood?: string;
  settingTheme?: string;
  propIcon?: string;
}): Promise<Blob> {
  const aspect = opts.aspect || '16:9';
  const width = aspect === '9:16' ? 720 : aspect === '1:1' ? 1080 : 1280;
  const height = aspect === '9:16' ? 1280 : aspect === '1:1' ? 1080 : 720;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Thumbnail canvas unavailable.');

  const bgImg = await loadImageBitmapSafe(opts.imageUrl);
  try {
    if (opts.visualMode === 'cartoon-story' || opts.visualMode === 'cartoon-dialogue') {
      drawCartoonStoryScene(
        ctx,
        {
          id: 'thumb',
          sceneTitle: opts.title,
          narrationText: '',
          startSec: 0,
          endSec: 1,
          speechStartSec: 0,
          speechEndSec: 1,
          transition: 'cut',
          motion: 'zoom-in',
          cameraShot: opts.visualMode === 'cartoon-dialogue' ? 'two-shot' : 'medium',
          speakerRole: 'host',
          characterMood: opts.characterMood || 'excited',
          companionMood: 'surprised',
          settingTheme: opts.settingTheme || 'studio',
          propIcon: opts.propIcon || 'lightbulb',
        },
        0,
        bgImg,
        width,
        height,
        0.5,
        0.35,
        0.45,
        opts.visualMode === 'cartoon-dialogue'
      );
    } else if (bgImg) {
      drawKenBurnsMedia(ctx, bgImg, width, height, 'zoom-in', 0.35, 1.0);
    } else {
      drawFallbackBackdrop(ctx, width, height, 0, 0.45);
    }

    // High-contrast cinematic vignette + bottom-heavy readability scrim
    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, 'rgba(6, 10, 18, 0.32)');
    scrim.addColorStop(0.45, 'rgba(6, 10, 18, 0.56)');
    scrim.addColorStop(1, 'rgba(6, 10, 18, 0.94)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);

    const pad = Math.round(width * 0.065);
    const maxW = width - pad * 2;
    const cleanTitle = (opts.title || 'Documentary Video').trim().slice(0, 90);
    const isRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(cleanTitle);

    // Optional top highlight hook pill
    const badge = (opts.calloutText || '').trim().slice(0, 50);
    if (badge) {
      const bFont = aspect === '9:16' ? 30 : 28;
      ctx.font = `800 ${bFont}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
      const bw = Math.min(maxW, ctx.measureText(badge).width + 52);
      const bx = isRtl ? width - pad - bw : pad;
      const by = aspect === '9:16' ? Math.round(height * 0.22) : Math.round(height * 0.14);

      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 58, 10);
      ctx.fill();

      ctx.fillStyle = '#0b1322';
      ctx.direction = /[\u0600-\u06FF\u0750-\u077F]/.test(badge) ? 'rtl' : 'ltr';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, bx + bw / 2, by + 29, bw - 32);
    }

    const tSize = aspect === '9:16' ? 62 : 68;
    const lineH = Math.round(tSize * 1.24);
    ctx.font = `800 ${tSize}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
    const lines = wrapCaptionLines(ctx, cleanTitle, maxW - 16, 3);
    const startY = height - pad - lines.length * lineH;

    ctx.direction = isRtl ? 'rtl' : 'ltr';
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#ffffff';
    lines.forEach((line, idx) => {
      ctx.fillText(line, isRtl ? width - pad : pad, startY + idx * lineH, maxW);
    });
    ctx.shadowColor = 'transparent';

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export thumbnail PNG.'));
      }, 'image/png');
    });
  } finally {
    if (bgImg?.src.startsWith('blob:')) URL.revokeObjectURL(bgImg.src);
  }
}
