import type { SubtitleSegment } from './types';
import type { VideoAspect } from './video-export';

export type SceneTransition = 'crossfade' | 'slide-left' | 'slide-right' | 'zoom-reveal' | 'dip-black' | 'cut';
export type SceneMotion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';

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
  imageSourceUrl?: string; // Proxied canvas-safe primary image URL
  secondaryImageSourceUrl?: string; // Optional mid-scene B-roll cutaway URL
  visualAltHint?: string;
}

export interface AutoRenderOptions {
  title: string;
  aspect: VideoAspect;
  scenes: AutoRenderScene[];
  audioBuffer: AudioBuffer;
  showCaptions: boolean;
  showLowerThirds: boolean;
  showIntroTitle?: boolean;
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

function findActiveCaption(segments: SubtitleSegment[], sec: number): string {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (sec >= s.startSec && sec <= s.endSec + 0.08) return s.text;
  }
  return '';
}

async function loadImageBitmapSafe(url?: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = objUrl;
    });
    if (!img) URL.revokeObjectURL(objUrl);
    return img;
  } catch {
    return null;
  }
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

function drawKenBurnsImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number,
  motion: SceneMotion,
  progress01: number,
  extraScale = 1
) {
  const iw = img.naturalWidth || width;
  const ih = img.naturalHeight || height;
  const coverScale = Math.max(width / iw, height / ih);

  let zoom = 1.06;
  let offsetX = 0;
  let offsetY = 0;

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

  const finalScale = coverScale * zoom * extraScale;
  const drawW = iw * finalScale;
  const drawH = ih * finalScale;
  const dx = (width - drawW) / 2 + offsetX;
  const dy = (height - drawH) / 2 + offsetY;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function drawSceneVisualLayer(
  ctx: CanvasRenderingContext2D,
  scene: AutoRenderScene,
  sceneIdx: number,
  img: HTMLImageElement | null,
  width: number,
  height: number,
  progress01: number,
  extraScale = 1
) {
  if (img) {
    drawKenBurnsImage(ctx, img, width, height, scene.motion, progress01, extraScale);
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

  opts.onProgress?.(4, 'Loading copyright-safe stock visuals into canvas...');
  const loadedImages: Array<HTMLImageElement | null> = [];
  const loadedSecondaryImages: Array<HTMLImageElement | null> = [];
  for (let i = 0; i < opts.scenes.length; i++) {
    if (opts.signal?.aborted) throw new Error('Video render cancelled.');
    loadedImages.push(await loadImageBitmapSafe(opts.scenes[i].imageSourceUrl));
    const secUrl = opts.scenes[i].secondaryImageSourceUrl;
    loadedSecondaryImages.push(
      secUrl && secUrl !== opts.scenes[i].imageSourceUrl ? await loadImageBitmapSafe(secUrl) : null
    );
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

    const drawActiveVisualWithCutaway = (
      targetScene: AutoRenderScene,
      targetIdx: number,
      targetProg: number,
      targetElapsed: number,
      targetDur: number,
      extraScale = 1
    ) => {
      const primaryImg = loadedImages[targetIdx];
      const secondaryImg = loadedSecondaryImages[targetIdx];
      const cutAt = targetDur * 0.48;
      if (!secondaryImg || targetDur < 3.5 || targetElapsed < cutAt) {
        drawSceneVisualLayer(ctx, targetScene, targetIdx, primaryImg, width, height, targetProg, extraScale);
        return;
      }
      const cutFadeDur = 0.45;
      const cutElapsed = targetElapsed - cutAt;
      const altMotion: SceneMotion = targetScene.motion === 'zoom-in' ? 'pan-left' : 'zoom-in';
      const subProg = Math.min(1, cutElapsed / Math.max(0.5, targetDur - cutAt));
      if (cutElapsed < cutFadeDur) {
        drawSceneVisualLayer(ctx, targetScene, targetIdx, primaryImg, width, height, targetProg, extraScale);
        ctx.save();
        ctx.globalAlpha = Math.min(1, cutElapsed / cutFadeDur);
        drawKenBurnsImage(ctx, secondaryImg, width, height, altMotion, subProg, extraScale);
        ctx.restore();
      } else {
        drawKenBurnsImage(ctx, secondaryImg, width, height, altMotion, subProg, extraScale);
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

    // Burned-in RTL Urdu / LTR English captions
    if (opts.showCaptions) {
      const activeText = findActiveCaption(captionSegments, clamped);
      if (activeText) {
        const isRtl = /[\u0600-\u06FF\u0750-\u077F]/.test(activeText);
        ctx.font = `600 ${fontSize}px system-ui, -apple-system, 'Noto Nastaliq Urdu', sans-serif`;
        const lines = wrapCaptionLines(ctx, activeText, maxCaptionWidth - 44, maxLines);
        const boxHeight = lines.length * lineHeight + 34;
        const boxY = height - 88 - boxHeight;

        ctx.fillStyle = 'rgba(8, 13, 24, 0.84)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(padX, boxY, maxCaptionWidth, boxHeight, 14);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.direction = isRtl ? 'rtl' : 'ltr';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        lines.forEach((line, idx) => {
          const y = boxY + 18 + lineHeight * idx + lineHeight / 2;
          ctx.fillText(line, width / 2, y, maxCaptionWidth - 36);
        });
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
    // Attempt super-fast offline WebCodecs MP4 export first
    if (
      typeof VideoEncoder !== 'undefined' &&
      typeof AudioEncoder !== 'undefined' &&
      typeof VideoFrame !== 'undefined' &&
      typeof AudioData !== 'undefined'
    ) {
      const videoConfig: VideoEncoderConfig = {
        codec: 'avc1.42001f',
        width,
        height,
        bitrate: 2_600_000,
        framerate: FPS,
      };
      const audioConfig: AudioEncoderConfig = {
        codec: 'mp4a.40.2',
        numberOfChannels: 2,
        sampleRate: opts.audioBuffer.sampleRate,
        bitrate: 128_000,
      };

      const [vSupport, aSupport] = await Promise.all([
        VideoEncoder.isConfigSupported(videoConfig).catch(() => ({ supported: false })),
        AudioEncoder.isConfigSupported(audioConfig).catch(() => ({ supported: false })),
      ]);

      if (vSupport.supported && aSupport.supported) {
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

        videoEncoder.configure(videoConfig);
        audioEncoder.configure(audioConfig);

        // Encode audio in planar f32 chunks (1 sec each)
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
        videoEncoder.close();
        audioEncoder.close();
        if (encoderErr) throw encoderErr;

        muxer.finalize();
        opts.onProgress?.(100, 'MP4 video ready!');
        return {
          blob: new Blob([target.buffer], { type: 'video/mp4' }),
          ext: 'mp4',
          engine: 'webcodecs-mp4',
        };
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
    for (const img of loadedImages) {
      if (img?.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    }
    for (const img of loadedSecondaryImages) {
      if (img?.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    }
  }
}
