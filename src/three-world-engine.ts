import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { AutoRenderScene, AutoVisualMode, CartoonProp, CartoonSetting } from './auto-video-render';

export interface StoryShotPlanEntry {
  sceneNumber: number;
  id: string;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  startFrame: number;
  durationFrames: number;
  speakerRole: 'host' | 'companion';
  characterType: string;
  companionType: string;
  cameraShot: 'wide' | 'medium' | 'close-up' | 'two-shot';
  settingTheme: string;
  propIcon: string;
  sfxCue: string;
  sfxQuery?: string;
  characterMood: string;
  companionMood: string;
  wordsCount: number;
  wordsPerSec: number;
}

/**
 * Intelligent script-driven character archetype detector.
 * Adapts to ANY script: animal story, village elder, grandmother, chai dhaba, sports, school, etc.
 */
export function detectScriptCharacter(
  text: string,
  role: 'host' | 'companion',
  forcedType?: string
): string {
  if (forcedType && forcedType !== 'auto') return forcedType.toLowerCase();
  const lower = (text || '').toLowerCase();

  // Animals / Bakra / Livestock
  if (/(bakra|goat|sultan|meengni|singh|janwar|billi|kutta|animal)/i.test(lower)) {
    if (role === 'companion' || /(sultan|bakra|goat)/i.test(lower)) return 'bakra';
  }
  // Village elders / Chacha / Baba
  if (/(chacha|bashir|baba|buzurg|shaukat|uncle|grandfather|dada)/i.test(lower)) {
    return 'chacha-bashir';
  }
  // Dadi / Nani / Elderly women
  if (/(dadi|nani|ammi|mai|old woman|grandmother|amma)/i.test(lower)) {
    return 'dadi';
  }
  // Chai Dhaba / Tea stall / Hotel / Waiter
  if (/(dhaba|chai|thela|waiter|chhotu|hotel|cook|chef)/i.test(lower)) {
    return 'dhaba-wala';
  }
  // Driver / Mechanic / Trucker
  if (/(driver|trucker|mechanic|gadi|motor|road)/i.test(lower)) {
    return 'driver-mechanic';
  }
  // Youth / Student / Cricketer
  if (/(student|school|college|cricket|player|bacha|larka)/i.test(lower)) {
    return 'young-student';
  }

  return role === 'host' ? 'mentor-host' : 'companion';
}

/**
 * Intelligent script-driven 3D prop detector.
 * Maps exact narrative moments to physical objects (Lota, Chai Cup, Laathi, Rassi, Charpai, etc.).
 */
export function detectScriptProp(text: string, forcedProp?: string): CartoonProp {
  if (forcedProp && forcedProp !== 'auto') return forcedProp as CartoonProp;
  const lower = (text || '').toLowerCase();

  if (/(lota|wazu|toilet|wash|metal pot|ghara|bartan)/i.test(lower)) return 'lota';
  if (/(chai|thela|dhaba|cup|kettle|chaidaan|doodh|patti|tea)/i.test(lower)) return 'chai-cup';
  if (/(laathi|stick|danda|cane|chhari|wood)/i.test(lower)) return 'laathi';
  if (/(rassi|rope|bandha|toot|snap|dor)/i.test(lower)) return 'rassi';
  if (/(charpai|bistar|palang|bed|sleep|kamra|takiya)/i.test(lower)) return 'charpai';
  if (/(truck|highway|kkh|truk|trala|lorry|diesel)/i.test(lower)) return 'truck-art';
  if (/(cricket|ball|bat|six|match|stump)/i.test(lower)) return 'cricket-bat';
  if (/(biryani|khana|handi|daawat|deg|pulao|plate)/i.test(lower)) return 'biryani-plate';
  if (/(bakra|sultan|meengni|ghaas|grass|fodder|charagah)/i.test(lower)) return 'grass-tuft';
  if (/(rocket|space|sitara|khalai|launch)/i.test(lower)) return 'rocket';
  if (/(kitab|book|taleem|study|parhai)/i.test(lower)) return 'book';
  if (/(paisa|coin|rupiah|dolat|khazana)/i.test(lower)) return 'coin';
  if (/(waqt|time|ghari|clock|countdown)/i.test(lower)) return 'clock';
  if (/(trophy|inaam|cup|prize|jeet)/i.test(lower)) return 'trophy';
  if (/(mic|awaz|radio|podcast|bayan)/i.test(lower)) return 'mic';

  return 'lota';
}

/**
 * Intelligent script-driven 3D setting detector.
 * Chooses distinct Pakistani & global environments matching the story setting.
 */
export function detectScriptSetting(text: string, forcedSetting?: string): CartoonSetting {
  if (forcedSetting && forcedSetting !== 'auto') return forcedSetting as CartoonSetting;
  const lower = (text || '').toLowerCase();

  if (/(aangan|sehan|courtyard|ghar|house|dehleez|chhat)/i.test(lower)) return 'ghar-ka-aangan';
  if (/(gali|mohalla|street|kocha|chauraha|bazaar)/i.test(lower)) return 'gali-mohalla';
  if (/(mandi|market|dukan|shopping|bazaar|fruit|sabzi)/i.test(lower)) return 'bazaar';
  if (/(dhaba|hotel|chai thela|restaurant|cafe)/i.test(lower)) return 'chai-dhaba';
  if (/(kamra|bistar|bedroom|room|andar|diwan)/i.test(lower)) return 'bistar-kamra';
  if (/(highway|kkh|karakoram|pahar|mountain|valley|hunza)/i.test(lower)) return 'highway-kkh';
  if (/(khet|field|village|dehaat|fasal|tubewell)/i.test(lower)) return 'field-dehaat';
  if (/(space|khalai|chand|sitare|galaxy)/i.test(lower)) return 'space';
  if (/(city|sheher|karachi|lahore|traffic)/i.test(lower)) return 'city';
  if (/(jungle|forest|darakt|trees|greenery)/i.test(lower)) return 'forest';
  if (/(library|kutub khana|books|history|qila)/i.test(lower)) return 'ancient-street';

  return 'ghar-ka-aangan';
}

/**
 * Generates a Remotion + Three.js compatible `story.ts` shot plan following
 * the mromidev/claude-animated-shorts architecture for inspection or export.
 */
export function buildStoryTsSource(
  title: string,
  width: number,
  height: number,
  fps: number,
  scenes: AutoRenderScene[]
): string {
  const entries: StoryShotPlanEntry[] = scenes.map((sc, idx) => {
    const startSec = Number(sc.startSec.toFixed(2));
    const endSec = Number(sc.endSec.toFixed(2));
    const durationSec = Math.max(0.5, Number((endSec - startSec).toFixed(2)));
    const wordsCount = sc.narrationText.trim().split(/\s+/).filter(Boolean).length;
    const rawShot = (sc.cameraShot || 'two-shot').toLowerCase();
    const cameraShot: StoryShotPlanEntry['cameraShot'] =
      rawShot === 'wide' || rawShot === 'medium' || rawShot === 'close-up' ? rawShot : 'two-shot';

    const charType = detectScriptCharacter(sc.narrationText, 'host', sc.characterType);
    const compType = detectScriptCharacter(sc.narrationText, 'companion', sc.companionType);
    const prop = detectScriptProp(sc.narrationText, sc.propIcon);
    const setting = detectScriptSetting(sc.narrationText, sc.settingTheme);

    return {
      sceneNumber: idx + 1,
      id: sc.id,
      title: sc.sceneTitle,
      startSec,
      endSec,
      durationSec,
      startFrame: Math.round(startSec * fps),
      durationFrames: Math.max(12, Math.round(durationSec * fps)),
      speakerRole: sc.speakerRole === 'companion' ? 'companion' : 'host',
      characterType: charType,
      companionType: compType,
      cameraShot,
      settingTheme: setting,
      propIcon: prop,
      sfxCue: sc.sfxCue || 'pop',
      sfxQuery: sc.sfxQuery || sc.visualAltHint || '',
      characterMood: sc.characterMood || 'curious',
      companionMood: sc.companionMood || 'excited',
      wordsCount,
      wordsPerSec: Number((wordsCount / Math.max(0.5, sc.speechEndSec - sc.speechStartSec)).toFixed(2)),
    };
  });

  const totalSec = entries.length ? entries[entries.length - 1].endSec : 60;
  const totalFrames = Math.ceil(totalSec * fps);

  return [
    `// Generated by Voice Studio (/automation-studio) — 90s Mentor Cartoon Engine + Claude Animated Shorts Engine`,
    `export const STORY_CONFIG = ${JSON.stringify(
      {
        title,
        width,
        height,
        fps,
        totalDurationSec: Number(totalSec.toFixed(2)),
        totalFrames,
        style: 'painted-town-2.5d-ink-3px-script-driven',
        directorNote: 'All character cuts, props, sounds, and camera motions are 100% synchronized to narration words.',
      },
      null,
      2
    )} as const;`,
    ``,
    `export const SHOTS = ${JSON.stringify(entries, null, 2)} as const;`,
    ``,
  ].join('\n');
}

interface WorldPalette {
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  groundColor: string;
  accentA: string;
  accentB: string;
  keyLight: string;
  rimLight: string;
  hemiSky: string;
  hemiGround: string;
}

const WORLD_PALETTES: Record<string, WorldPalette> = {
  'ghar-ka-aangan': {
    skyTop: '#1e3a8a',
    skyHorizon: '#fdba74',
    fogColor: '#451a03',
    groundColor: '#78350f', // Clay earth courtyard
    accentA: '#f59e0b',
    accentB: '#ef4444',
    keyLight: '#fef08a',
    rimLight: '#60a5fa',
    hemiSky: '#fed7aa',
    hemiGround: '#451a03',
  },
  'gali-mohalla': {
    skyTop: '#0f172a',
    skyHorizon: '#f97316',
    fogColor: '#334155',
    groundColor: '#475569',
    accentA: '#fbbf24',
    accentB: '#06b6d4',
    keyLight: '#ffedd5',
    rimLight: '#38bdf8',
    hemiSky: '#bae6fd',
    hemiGround: '#1e293b',
  },
  'bazaar': {
    skyTop: '#1e1b4b',
    skyHorizon: '#fb923c',
    fogColor: '#312e81',
    groundColor: '#57534e',
    accentA: '#e11d48',
    accentB: '#facc15',
    keyLight: '#fef3c7',
    rimLight: '#fb7185',
    hemiSky: '#fed7aa',
    hemiGround: '#292524',
  },
  'chai-dhaba': {
    skyTop: '#064e3b',
    skyHorizon: '#fbbf24',
    fogColor: '#14532d',
    groundColor: '#3f2e1c',
    accentA: '#f59e0b',
    accentB: '#10b981',
    keyLight: '#fffbeb',
    rimLight: '#34d399',
    hemiSky: '#d1fae5',
    hemiGround: '#292524',
  },
  'bistar-kamra': {
    skyTop: '#18181b',
    skyHorizon: '#713f12',
    fogColor: '#27272a',
    groundColor: '#3f3f46',
    accentA: '#fbbf24',
    accentB: '#f43f5e',
    keyLight: '#fef3c7',
    rimLight: '#fb923c',
    hemiSky: '#fef08a',
    hemiGround: '#18181b',
  },
  'highway-kkh': {
    skyTop: '#0c4a6e',
    skyHorizon: '#e0f2fe',
    fogColor: '#0369a1',
    groundColor: '#334155',
    accentA: '#38bdf8',
    accentB: '#f59e0b',
    keyLight: '#ffffff',
    rimLight: '#7dd3fc',
    hemiSky: '#e0f2fe',
    hemiGround: '#1e293b',
  },
  'field-dehaat': {
    skyTop: '#1d4ed8',
    skyHorizon: '#fef08a',
    fogColor: '#ca8a04',
    groundColor: '#65a30d',
    accentA: '#eab308',
    accentB: '#84cc16',
    keyLight: '#fef9c3',
    rimLight: '#a3e635',
    hemiSky: '#fef08a',
    hemiGround: '#365314',
  },
  'ancient-street': {
    skyTop: '#1c1938',
    skyHorizon: '#f29e5b',
    fogColor: '#3a2c44',
    groundColor: '#3b333a',
    accentA: '#f59e0b',
    accentB: '#fb7185',
    keyLight: '#ffd9a8',
    rimLight: '#7dd3fc',
    hemiSky: '#f5b895',
    hemiGround: '#241b29',
  },
  studio: {
    skyTop: '#0b162a',
    skyHorizon: '#164e63',
    fogColor: '#0e2036',
    groundColor: '#1e293b',
    accentA: '#2dd4bf',
    accentB: '#fbbf24',
    keyLight: '#fff3e0',
    rimLight: '#38bdf8',
    hemiSky: '#7dd3fc',
    hemiGround: '#111827',
  },
  'neon-lab': {
    skyTop: '#07061a',
    skyHorizon: '#1d144f',
    fogColor: '#120e36',
    groundColor: '#111827',
    accentA: '#22d3ee',
    accentB: '#f472b6',
    keyLight: '#c4b5fd',
    rimLight: '#22d3ee',
    hemiSky: '#818cf8',
    hemiGround: '#090d1a',
  },
  sky: {
    skyTop: '#1d4ed8',
    skyHorizon: '#fde68a',
    fogColor: '#93c5fd',
    groundColor: '#4ade80',
    accentA: '#facc15',
    accentB: '#38bdf8',
    keyLight: '#fff7d6',
    rimLight: '#93c5fd',
    hemiSky: '#bae6fd',
    hemiGround: '#166534',
  },
  city: {
    skyTop: '#0f172a',
    skyHorizon: '#3b5998',
    fogColor: '#1e293b',
    groundColor: '#262b36',
    accentA: '#fbbf24',
    accentB: '#38bdf8',
    keyLight: '#ffe8cc',
    rimLight: '#60a5fa',
    hemiSky: '#93c5fd',
    hemiGround: '#18181b',
  },
  forest: {
    skyTop: '#0b2924',
    skyHorizon: '#6ee7b7',
    fogColor: '#143b33',
    groundColor: '#1f4d36',
    accentA: '#a3e635',
    accentB: '#fbbf24',
    keyLight: '#fef3c7',
    rimLight: '#6ee7b7',
    hemiSky: '#86efac',
    hemiGround: '#142e20',
  },
  space: {
    skyTop: '#020617',
    skyHorizon: '#311042',
    fogColor: '#0b0d24',
    groundColor: '#27293d',
    accentA: '#c084fc',
    accentB: '#38bdf8',
    keyLight: '#e0e7ff',
    rimLight: '#c084fc',
    hemiSky: '#818cf8',
    hemiGround: '#090b16',
  },
  library: {
    skyTop: '#1f1612',
    skyHorizon: '#7c4a2d',
    fogColor: '#2a1d17',
    groundColor: '#3b261d',
    accentA: '#fbbf24',
    accentB: '#fb923c',
    keyLight: '#ffe2b8',
    rimLight: '#fdba74',
    hemiSky: '#fed7aa',
    hemiGround: '#1c120d',
  },
};

/**
 * Draws character on high-res 600x1000 flat 2D canvas with 3px ink outlines.
 * Dynamically renders Sultan the Bakra, Chacha Bashir, Dadi, Dhaba Wala, Student, or Host.
 */
function drawInkCharacterCanvas(
  ctx: CanvasRenderingContext2D,
  archetype: string,
  role: 'host' | 'companion',
  mood: string,
  mouthOpen: number,
  sec: number,
  isSpeaking: boolean
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  const ink = '#09090b';
  const inkWidth = 7; // Crisp 3.5px line at target video resolution
  const cx = w * 0.5;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Continuous subtle idle sway so no character freezes
  const idleBob = Math.sin(sec * 3.1) * 3;
  const trotCycle = sec * 7.5;
  const isBlink = (sec % 3.4) > 3.25;

  // 1. SULTAN THE BAKRA (REAL 4-LEGGED GOAT WITH HORNS, FLOPPY EARS, BEARD & BELL)
  if (archetype === 'bakra') {
    const trot = isSpeaking ? Math.sin(trotCycle) * 7 : Math.sin(sec * 2.5) * 2;
    const bodyY = h * 0.56 + idleBob;

    // Soft ground contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.ellipse(cx, h * 0.94, w * 0.38, h * 0.04, 0, 0, Math.PI * 2);
    ctx.fill();

    // 4 goat legs with dark hooves
    const legOffsets = [-w * 0.24, -w * 0.12, w * 0.12, w * 0.24];
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = ink;
    ctx.lineWidth = inkWidth;

    legOffsets.forEach((lx, lIdx) => {
      const legBob = Math.sin(trotCycle + lIdx * 1.57) * (isSpeaking ? 9 : 2);
      const ly = bodyY + h * 0.12 + (lIdx % 2 === 0 ? legBob : -legBob);
      ctx.beginPath();
      ctx.roundRect(cx + lx - 14, ly, 28, h * 0.24, 10);
      ctx.fill();
      ctx.stroke();

      // Hoof
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.roundRect(cx + lx - 15, ly + h * 0.20, 30, h * 0.045, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
    });

    // Fluffy tail with happy wag
    const tailWag = Math.sin(sec * 12) * 14;
    ctx.beginPath();
    ctx.ellipse(cx - w * 0.32, bodyY - 10 + tailWag * 0.2, 22, 38, -0.6 + tailWag * 0.02, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Plump goat torso with painted spots
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.34, bodyY - h * 0.12, w * 0.68, h * 0.28, 48);
    ctx.fill();
    ctx.stroke();

    // Light brown Sultan spots
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.ellipse(cx - w * 0.10, bodyY - 8, 38, 26, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + w * 0.14, bodyY - 18, 46, 32, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Red festive Eid collar with golden bell
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx + w * 0.24, bodyY - h * 0.08, 38, -0.4, Math.PI * 0.7);
    ctx.stroke();

    // Golden tinkling bell
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx + w * 0.24, bodyY + 12, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Goat Head (raised alert pose)
    const headX = cx + w * 0.24;
    const headY = bodyY - h * 0.24 + trot * 0.5;
    const headR = w * 0.17;

    // Curved Horns (Singh)
    ctx.fillStyle = '#78350f';
    ctx.strokeStyle = ink;
    ctx.lineWidth = inkWidth;
    for (const hDir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(headX + hDir * 18, headY - headR * 0.6);
      ctx.quadraticCurveTo(headX + hDir * 64, headY - headR * 1.5, headX + hDir * 42, headY - headR * 1.85);
      ctx.quadraticCurveTo(headX + hDir * 18, headY - headR * 1.2, headX + hDir * 6, headY - headR * 0.65);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Floppy Drooping Ears (Kaan)
    const earFlap = isSpeaking ? Math.sin(sec * 10) * 12 : 0;
    ctx.fillStyle = '#fed7aa';
    for (const eDir of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(headX + eDir * headR * 1.05, headY - 10 + earFlap, 18, 55, eDir * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Head base ellipse
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(headX, headY, headR, headR * 1.15, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Goat Snout & muzzle
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.ellipse(headX + 16, headY + headR * 0.45, 34, 26, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Goatee Beard (Daadhi) that bobs when bleating
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(headX + 4, headY + headR * 0.7);
    ctx.lineTo(headX + 26, headY + headR * 0.7);
    ctx.lineTo(headX + 16, headY + headR * 1.15 + (isSpeaking ? mouthOpen * 18 : 0));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Caprine Eyes with horizontal slit pupils
    const eyeX = headX + 6;
    const eyeY = headY - 14;
    if (isBlink) {
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(eyeX - 16, eyeY);
      ctx.lineTo(eyeX + 16, eyeY);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.ellipse(eyeX, eyeY, 15, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Horizontal rectangular pupil (distinct goat gaze)
      ctx.fillStyle = '#09090b';
      ctx.beginPath();
      ctx.roundRect(eyeX - 9, eyeY - 3.5, 18, 7, 2);
      ctx.fill();
    }

    // Bleating / chewing mouth
    const mOpenH = Math.max(2, mouthOpen * 26);
    if (isSpeaking && mouthOpen > 0.1) {
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.ellipse(headX + 22, headY + headR * 0.52, 16, mOpenH * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(headX + 20, headY + headR * 0.48, 12, 0.2, Math.PI * 0.8);
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  // 2. CHACHA BASHIR (DHOTI KURTA, SADRI WAISTCOAT, TRADITIONAL TOPI, WHITE MUSTACHE)
  if (archetype === 'chacha-bashir') {
    const bob = isSpeaking ? Math.sin(sec * 8.5) * 5 : idleBob;
    const headY = h * 0.33 + bob;
    const headR = w * 0.20;

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, h * 0.94, w * 0.26, h * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dhoti / Pajama legs
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = ink;
    ctx.lineWidth = inkWidth;
    for (const lx of [-w * 0.08, w * 0.03]) {
      ctx.beginPath();
      ctx.roundRect(cx + lx, h * 0.74 + bob * 0.3, w * 0.075, h * 0.18, 14);
      ctx.fill();
      ctx.stroke();
    }
    // Leather khussa shoes
    ctx.fillStyle = '#78350f';
    for (const kx of [-w * 0.11, w * 0.02]) {
      ctx.beginPath();
      ctx.roundRect(cx + kx, h * 0.90 + bob * 0.3, w * 0.11, h * 0.045, 12);
      ctx.fill();
      ctx.stroke();
    }

    // White Kurta Body
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.18, h * 0.48 + bob * 0.6, w * 0.36, h * 0.34, 38);
    ctx.fill();
    ctx.stroke();

    // Traditional Maroon / Teal Sadri (Waistcoat)
    ctx.fillStyle = '#831843';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.17, h * 0.49 + bob * 0.6, w * 0.34, h * 0.24, 28);
    ctx.fill();
    ctx.stroke();

    // Gold waistcoat buttons
    ctx.fillStyle = '#facc15';
    for (let bIdx = 0; bIdx < 3; bIdx++) {
      ctx.beginPath();
      ctx.arc(cx, h * 0.53 + bob * 0.6 + bIdx * 24, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Expressive hands
    ctx.fillStyle = '#fed7aa';
    ctx.strokeStyle = ink;
    ctx.lineWidth = inkWidth;
    const handSwing = isSpeaking ? Math.sin(sec * 7) * 0.25 : 0;
    ctx.beginPath();
    ctx.roundRect(cx + w * 0.15, h * 0.58 + bob * 0.6 + handSwing * 18, 28, 52, 14);
    ctx.fill();
    ctx.stroke();

    // Head
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.ellipse(cx, headY, headR, headR * 1.08, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Traditional embroidered Topi (Prayer cap)
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.roundRect(cx - headR * 0.92, headY - headR * 1.15, headR * 1.84, headR * 0.58, [24, 24, 6, 6]);
    ctx.fill();
    ctx.stroke();
    // Topi green geometric border
    ctx.fillStyle = '#059669';
    ctx.beginPath();
    ctx.rect(cx - headR * 0.88, headY - headR * 0.72, headR * 1.76, 8);
    ctx.fill();

    // Wireframe spectacles
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 4.5;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    for (const sx of [-headR * 0.38, headR * 0.38]) {
      ctx.beginPath();
      ctx.arc(cx + sx, headY - 6, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - 14, headY - 6);
    ctx.lineTo(cx + 14, headY - 6);
    ctx.stroke();

    // Eyes
    ctx.fillStyle = '#0f172a';
    for (const sx of [-headR * 0.38, headR * 0.38]) {
      if (isBlink) {
        ctx.beginPath();
        ctx.moveTo(cx + sx - 10, headY - 6);
        ctx.lineTo(cx + sx + 10, headY - 6);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(cx + sx, headY - 6, 6.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Silver / white mustache and beard
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    // Mustache
    ctx.beginPath();
    ctx.ellipse(cx, headY + 16, headR * 0.55, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Neat goatee / beard
    ctx.beginPath();
    ctx.arc(cx, headY + headR * 0.72, 28, 0, Math.PI);
    ctx.fill();
    ctx.stroke();

    // Lip sync mouth behind mustache
    if (mouthOpen > 0.1 && isSpeaking) {
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.ellipse(cx, headY + 28, 16, Math.min(20, mouthOpen * 24), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  // 3. DADI (SILVER HAIR UNDER DUPATTA, SPECTACLES, HOLDING WOODEN LAATHI)
  if (archetype === 'dadi') {
    const bob = isSpeaking ? Math.sin(sec * 7.5) * 4 : idleBob;
    const headY = h * 0.34 + bob;
    const headR = w * 0.19;

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, h * 0.94, w * 0.26, h * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();

    // Wooden Laathi (walking cane) held in right hand
    ctx.fillStyle = '#92400e';
    ctx.strokeStyle = ink;
    ctx.lineWidth = inkWidth;
    const caneX = cx + w * 0.22;
    ctx.beginPath();
    ctx.roundRect(caneX, h * 0.44 + bob * 0.5, 16, h * 0.50, 8);
    ctx.fill();
    ctx.stroke();
    // Cane curved handle
    ctx.beginPath();
    ctx.arc(caneX - 8, h * 0.45 + bob * 0.5, 18, Math.PI * 0.8, Math.PI * 2.1);
    ctx.stroke();

    // Shalwar Kameez dress (soft lavender / sage)
    ctx.fillStyle = '#a7f3d0';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.20, h * 0.48 + bob * 0.6, w * 0.38, h * 0.42, 40);
    ctx.fill();
    ctx.stroke();

    // Silver hair
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(cx, headY, headR * 1.05, 0, Math.PI * 2);
    ctx.fill();

    // Head
    ctx.fillStyle = '#fed7aa';
    ctx.strokeStyle = ink;
    ctx.beginPath();
    ctx.ellipse(cx, headY + 4, headR * 0.96, headR * 1.02, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Soft draped floral Dupatta around head and shoulders
    ctx.fillStyle = '#fecdd3';
    ctx.beginPath();
    ctx.arc(cx, headY - 14, headR * 1.25, Math.PI * 0.88, Math.PI * 2.12);
    ctx.lineTo(cx + headR * 1.2, h * 0.65);
    ctx.quadraticCurveTo(cx, h * 0.60, cx - headR * 1.2, h * 0.65);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Spectacles
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    for (const sx of [-headR * 0.36, headR * 0.36]) {
      ctx.beginPath();
      ctx.arc(cx + sx, headY - 4, 18, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Eyes
    ctx.fillStyle = '#1e293b';
    for (const sx of [-headR * 0.36, headR * 0.36]) {
      if (isBlink) {
        ctx.beginPath();
        ctx.moveTo(cx + sx - 8, headY - 4);
        ctx.lineTo(cx + sx + 8, headY - 4);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(cx + sx, headY - 4, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Warm mouth
    const mOpen = Math.min(20, mouthOpen * 22);
    if (isSpeaking && mouthOpen > 0.1) {
      ctx.fillStyle = '#be123c';
      ctx.beginPath();
      ctx.ellipse(cx, headY + 28, 14, mOpen * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(cx, headY + 22, 12, 0.15, Math.PI - 0.15);
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  // 4. DHABA WALA / CHEF / WAITER (APRON, ROLLED SLEEVES, SHOULDER GAMCHA TOWEL)
  if (archetype === 'dhaba-wala') {
    const bob = isSpeaking ? Math.sin(sec * 8.5) * 6 : idleBob;
    const headY = h * 0.33 + bob;
    const headR = w * 0.20;

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, h * 0.94, w * 0.26, h * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();

    // Legs
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = ink;
    ctx.lineWidth = inkWidth;
    for (const lx of [-w * 0.08, w * 0.03]) {
      ctx.beginPath();
      ctx.roundRect(cx + lx, h * 0.74 + bob * 0.3, w * 0.075, h * 0.18, 14);
      ctx.fill();
      ctx.stroke();
    }

    // Shirt & Apron
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.18, h * 0.48 + bob * 0.6, w * 0.36, h * 0.32, 34);
    ctx.fill();
    ctx.stroke();

    // Dark service apron
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.14, h * 0.54 + bob * 0.6, w * 0.28, h * 0.26, 18);
    ctx.fill();
    ctx.stroke();

    // Red-checkered Gamcha towel on shoulder
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.roundRect(cx - w * 0.19, h * 0.46 + bob * 0.6, 26, 80, 10);
    ctx.fill();
    ctx.stroke();

    // Head
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.ellipse(cx, headY, headR, headR * 1.08, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Mustache
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.ellipse(cx, headY + 18, headR * 0.48, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Eyes
    ctx.fillStyle = '#0f172a';
    for (const sx of [-headR * 0.35, headR * 0.35]) {
      ctx.beginPath();
      ctx.arc(cx + sx, headY - 6, 6.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mouth
    if (mouthOpen > 0.1 && isSpeaking) {
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.ellipse(cx, headY + 30, 16, Math.min(22, mouthOpen * 25), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  // 5. STANDARD 90s MENTOR HOST / STUDENT / COMPANION (BEAN-HEAD STYLE FROM STYLE_BIBLE)
  const isHost = role === 'host';
  const skin = isHost ? '#fed7aa' : '#fde68a';
  const shirt = isHost ? '#0d9488' : '#7c3aed';
  const shirtDark = isHost ? '#0f766e' : '#5b21b6';
  const hair = isHost ? '#0f172a' : '#7c2d12';

  const bob = isSpeaking ? Math.sin(sec * 8.5) * 6 : idleBob;
  const headY = h * 0.34 + bob;
  const headR = w * 0.21;

  // Ground shadow oval
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.ellipse(cx, h * 0.93, w * 0.24, h * 0.032, 0, 0, Math.PI * 2);
  ctx.fill();

  // Legs
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = ink;
  ctx.lineWidth = inkWidth;
  for (const legX of [cx - w * 0.09, cx + w * 0.03]) {
    ctx.beginPath();
    ctx.roundRect(legX, h * 0.74 + bob * 0.3, w * 0.065, h * 0.16, 12);
    ctx.fill();
    ctx.stroke();
  }

  // Painted bean-style torso
  ctx.fillStyle = shirt;
  ctx.beginPath();
  ctx.roundRect(cx - w * 0.17, h * 0.49 + bob * 0.6, w * 0.34, h * 0.30, 44);
  ctx.fill();
  ctx.stroke();

  // Collar / scarf accent
  ctx.fillStyle = shirtDark;
  ctx.beginPath();
  ctx.ellipse(cx, h * 0.52 + bob * 0.6, w * 0.12, h * 0.045, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Expressive gesture arm
  const gestureAng = isSpeaking
    ? (isHost ? -0.35 : 0.35) + Math.sin(sec * 7.2) * 0.28
    : (isHost ? -0.08 : 0.08);
  ctx.save();
  const armPivotX = isHost ? cx + w * 0.15 : cx - w * 0.15;
  const armPivotY = h * 0.57 + bob * 0.6;
  ctx.translate(armPivotX, armPivotY);
  ctx.rotate(gestureAng);
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.roundRect(isHost ? -8 : -w * 0.13, -14, w * 0.14, 28, 14);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Head
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(cx, headY, headR * 1.03, headR * 1.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Hair cap
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.arc(cx, headY - headR * 0.15, headR * 1.04, Math.PI * 0.96, Math.PI * 2.04);
  ctx.quadraticCurveTo(cx + headR * 0.45, headY - headR * 0.42, cx - headR * 0.2, headY - headR * 0.28);
  ctx.quadraticCurveTo(cx - headR * 0.72, headY - headR * 0.48, cx - headR * 1.02, headY - headR * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Glasses for Host
  if (isHost) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    for (const ex of [cx - headR * 0.36, cx + headR * 0.36]) {
      ctx.beginPath();
      ctx.roundRect(ex - 28, headY - 18, 56, 40, 14);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - 10, headY);
    ctx.lineTo(cx + 10, headY);
    ctx.stroke();
  }

  // Eyes with blink
  const eyeY = headY - 2;
  for (const ex of [cx - headR * 0.36, cx + headR * 0.36]) {
    if (isBlink) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(ex - 14, eyeY);
      ctx.lineTo(ex + 14, eyeY);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, 15, mood === 'surprised' ? 19 : 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const lookOffset = isHost ? 4 : -4;
      ctx.fillStyle = '#09090b';
      ctx.beginPath();
      ctx.arc(ex + lookOffset, eyeY + 1, 7.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Mouth
  const mouthY = headY + headR * 0.48;
  const mouthH = Math.max(4, Math.min(34, 6 + mouthOpen * 30));
  if (mouthOpen > 0.12 && isSpeaking) {
    ctx.fillStyle = '#7f1d1d';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(cx, mouthY, 22, mouthH * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    if (mood === 'happy' || mood === 'excited') {
      ctx.arc(cx, mouthY - 4, 18, 0.15, Math.PI - 0.15);
    } else {
      ctx.moveTo(cx - 16, mouthY + 2);
      ctx.quadraticCurveTo(cx, mouthY + 8, cx + 16, mouthY + 2);
    }
    ctx.stroke();
  }

  ctx.restore();
}

function createSkyTexture(topHex: string, horizonHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, topHex);
    grad.addColorStop(0.65, horizonHex);
    grad.addColorStop(1, topHex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds authentic procedural 3D story props matching script requirements:
 * Lota, Chai Cup & Kettle, Laathi, Rassi, Charpai, Bedford Truck, Cricket Bat, Handi, Grass Tuft.
 */
function buildFloatingPropMesh(propIcon: string, accentA: string, accentB: string): THREE.Group {
  const g = new THREE.Group();

  const brassMat = new THREE.MeshStandardMaterial({
    color: '#d97706',
    emissive: accentA,
    emissiveIntensity: 0.25,
    roughness: 0.24,
    metalness: 0.85,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    roughness: 0.2,
    metalness: 0.9,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: '#78350f',
    roughness: 0.75,
    metalness: 0.05,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentB,
    emissive: accentB,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });

  // 1. LOTA (REAL METAL / BRASS WASH POT WITH CURVED NECK & SPOUT)
  if (propIcon === 'lota') {
    // Belly
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.38, 20, 16), brassMat);
    belly.scale.set(1.0, 0.85, 1.0);

    // Flared Neck
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.12, 0.28, 16), brassMat);
    neck.position.y = 0.36;

    // Rolled Rim Lip
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.20, 0.035, 10, 20), brassMat);
    rim.position.y = 0.50;
    rim.rotation.x = Math.PI / 2;

    // Curved Pouring Spout
    const spout = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 12), brassMat);
    spout.position.set(0.30, 0.18, 0);
    spout.rotation.z = -Math.PI / 3;

    // Handle loop
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.04, 8, 16), brassMat);
    handle.position.set(-0.30, 0.14, 0);
    handle.rotation.z = Math.PI / 2;

    g.add(belly, neck, rim, spout, handle);
    return g;
  }

  // 2. CHAI THELA / CHAI CUP (STEAMING MILK TEA IN GLASS + METAL KETTLE)
  if (propIcon === 'chai-cup') {
    // Stainless steel kettle (Chaidaan)
    const kettle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.38, 16), steelMat);
    kettle.position.set(-0.25, 0, 0);
    const lid = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.12, 16), steelMat);
    lid.position.set(-0.25, 0.24, 0);
    const kHandle = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.03, 8, 16), steelMat);
    kHandle.position.set(-0.25, 0.32, 0);
    kHandle.rotation.x = Math.PI / 2;

    // Glass cup with karak chai
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0.82,
      roughness: 0.1,
    });
    const teaCup = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.32, 14), glassMat);
    teaCup.position.set(0.25, -0.04, 0);

    // Liquid tea inside
    const teaLiquid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.11, 0.24, 14),
      new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.2 })
    );
    teaLiquid.position.set(0.25, -0.06, 0);

    g.add(kettle, lid, kHandle, teaCup, teaLiquid);
    return g;
  }

  // 3. LAATHI (WOODEN WALKING CANE WITH CURVED HANDLE)
  if (propIcon === 'laathi') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.95, 12), woodMat);
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.04, 10, 16, Math.PI), woodMat);
    hook.position.set(0.14, 0.46, 0);
    hook.rotation.z = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.08, 10), steelMat);
    tip.position.y = -0.48;
    g.add(shaft, hook, tip);
    return g;
  }

  // 4. RASSI (COILED JUTE ROPE WITH KNOT)
  if (propIcon === 'rassi') {
    const ropeMat = new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.92 });
    for (let c = 0; c < 3; c++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.065, 8, 20), ropeMat);
      coil.position.y = c * 0.08 - 0.08;
      coil.rotation.x = Math.PI / 2;
      g.add(coil);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), ropeMat);
    knot.position.set(0.24, 0.14, 0);
    g.add(knot);
    return g;
  }

  // 5. CHARPAI / BISTAR (WOVEN ROPE BED WITH WOODEN LEGS & BOLSTER PILLOW)
  if (propIcon === 'charpai') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.08, 0.55), woodMat);
    const weave = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.02, 0.45),
      new THREE.MeshStandardMaterial({ color: '#fde68a', roughness: 0.9 })
    );
    weave.position.y = 0.04;

    for (const lx of [-0.38, 0.38]) {
      for (const lz of [-0.22, 0.22]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.28, 8), woodMat);
        leg.position.set(lx, -0.16, lz);
        g.add(leg);
      }
    }
    // Round bolster pillow (Gao Takiya)
    const pillow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 0.42, 12),
      new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.4 })
    );
    pillow.position.set(-0.24, 0.12, 0);
    pillow.rotation.x = Math.PI / 2;

    g.add(frame, weave, pillow);
    return g;
  }

  // 6. PAKISTANI TRUCK ART (MINIATURE BEDFORD TRUCK WITH CROWN)
  if (propIcon === 'truck-art') {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 0.45), accentMat);
    const crown = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.22, 5),
      new THREE.MeshStandardMaterial({ color: '#facc15', metalness: 0.6 })
    );
    crown.position.set(0, 0.32, 0.1);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.10, 0.12), steelMat);
    bumper.position.set(0, -0.22, 0.24);

    g.add(cab, crown, bumper);
    return g;
  }

  // 7. CRICKET BAT & BALL
  if (propIcon === 'cricket-bat') {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.65, 0.06), woodMat);
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.26, 8),
      new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.8 })
    );
    handle.position.y = 0.45;

    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 14, 14),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.35 })
    );
    ball.position.set(0.24, -0.16, 0);

    g.add(blade, handle, ball);
    return g;
  }

  // 8. GRASS TUFT (FOR SULTAN THE BAKRA)
  if (propIcon === 'grass-tuft') {
    const grassMat = new THREE.MeshStandardMaterial({ color: '#65a30d', roughness: 0.8 });
    for (let b = 0; b < 6; b++) {
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.45, 4), grassMat);
      blade.position.set((b % 3 - 1) * 0.12, 0.15, Math.floor(b / 3) * 0.1 - 0.05);
      blade.rotation.z = (b % 3 - 1) * 0.2;
      g.add(blade);
    }
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.03, 6, 12), brassMat);
    tie.position.y = 0.06;
    tie.rotation.x = Math.PI / 2;
    g.add(tie);
    return g;
  }

  // 9. BIRYANI / HANDI CLAY POT
  if (propIcon === 'biryani-plate') {
    const handiMat = new THREE.MeshStandardMaterial({ color: '#9a3412', roughness: 0.85 });
    const pot = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 12), handiMat);
    pot.scale.set(1.1, 0.8, 1.1);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.04, 8, 16), handiMat);
    rim.position.y = 0.22;
    rim.rotation.x = Math.PI / 2;
    const lid = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.14, 12), handiMat);
    lid.position.y = 0.32;
    g.add(pot, rim, lid);
    return g;
  }

  // DEFAULT / TECH: LIGHTBULB / ORB
  const bulb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), brassMat);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.045, 10, 28), accentMat);
  ring.rotation.x = Math.PI / 3;
  g.add(bulb, ring);
  return g;
}

export interface ThreeWorldSession {
  renderFrame: (
    sec: number,
    scene: AutoRenderScene,
    sceneProgress: number,
    mouthOpen: number,
    isDialogue: boolean,
    targetCtx: CanvasRenderingContext2D,
    width: number,
    height: number
  ) => void;
  dispose: () => void;
}

/**
 * Creates a deterministic, frame-accurate Three.js 2.5D Painted Town + Ink-Outlined Character
 * offscreen rendering session following 90s Mentor Cartoon Engine + Claude Animated Shorts rules.
 */
export function createThreeWorldSession(
  width: number,
  height: number,
  visualMode: AutoVisualMode
): ThreeWorldSession | null {
  try {
    const webglCanvas = document.createElement('canvas');
    webglCanvas.width = width;
    webglCanvas.height = height;

    const renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const gl = renderer.getContext();
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const glRendererName = String(
      debugExt ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || ''
    );
    const isSoftwareGl = /SwiftShader|llvmpipe|Software/i.test(glRendererName);

    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 140);
    camera.position.set(0, 2.2, 8.6);
    camera.lookAt(0, 1.4, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const hemiLight = new THREE.HemisphereLight('#bae6fd', '#1e293b', 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff1d6', 2.0);
    keyLight.position.set(6, 10, 7);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 30;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 1.15);
    rimLight.position.set(-7, 5, -6);
    scene.add(rimLight);

    const outlineMat = new THREE.MeshBasicMaterial({ color: '#09090b', side: THREE.BackSide });

    // Ground stage
    const groundMat = new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.88, metalness: 0.05 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    scene.add(ground);

    // Environment world group (dynamically rebuilt per setting)
    const townGroup = new THREE.Group();
    scene.add(townGroup);

    // Floating prop anchor
    const propAnchor = new THREE.Group();
    scene.add(propAnchor);

    // Ambient floating bokeh particles
    const particleCount = isSoftwareGl ? 28 : 65;
    const pPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      pPositions[i * 3] = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 14 - 7;
      pPositions[i * 3 + 1] = 0.6 + Math.abs(Math.sin(i * 78.233)) * 5.2;
      pPositions[i * 3 + 2] = -2 - Math.abs(Math.cos(i * 39.11)) * 14;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const pMat = new THREE.PointsMaterial({ color: '#fde68a', size: 0.14, transparent: true, opacity: 0.72 });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // 2D Ink-Outlined Cartoon Characters in 3D space
    const hostCanvas = document.createElement('canvas');
    hostCanvas.width = 600;
    hostCanvas.height = 800;
    const hostCtx = hostCanvas.getContext('2d')!;
    const hostTex = new THREE.CanvasTexture(hostCanvas);
    hostTex.colorSpace = THREE.SRGBColorSpace;
    const hostMat = new THREE.MeshBasicMaterial({
      map: hostTex,
      transparent: true,
      alphaTest: 0.08,
      side: THREE.DoubleSide,
    });
    const hostMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 3.4), hostMat);
    hostMesh.position.set(-1.15, 1.7, 0.6);
    scene.add(hostMesh);

    const compCanvas = document.createElement('canvas');
    compCanvas.width = 600;
    compCanvas.height = 800;
    const compCtx = compCanvas.getContext('2d')!;
    const compTex = new THREE.CanvasTexture(compCanvas);
    compTex.colorSpace = THREE.SRGBColorSpace;
    const compMat = new THREE.MeshBasicMaterial({
      map: compTex,
      transparent: true,
      alphaTest: 0.08,
      side: THREE.DoubleSide,
    });
    const compMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 3.4), compMat);
    compMesh.position.set(1.15, 1.7, 0.45);
    compMesh.visible = visualMode === 'cartoon-dialogue';
    scene.add(compMesh);

    // Lens Blur (BokehPass)
    let composer: EffectComposer | null = null;
    let bokehPass: BokehPass | null = null;
    if (!isSoftwareGl) {
      try {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        bokehPass = new BokehPass(scene, camera, {
          focus: 8.2,
          aperture: 0.00018,
          maxblur: 0.006,
        });
        composer.addPass(bokehPass);
        composer.addPass(new OutputPass());
      } catch {
        composer = null;
        bokehPass = null;
      }
    }

    let currentTheme = '';
    let currentProp = '';
    let currentBgTex: THREE.Texture | null = null;

    const rebuildThemeWorld = (themeKey: string, propKey: string) => {
      const pal = WORLD_PALETTES[themeKey] || WORLD_PALETTES['ghar-ka-aangan'];
      if (currentTheme !== themeKey) {
        currentTheme = themeKey;
        currentBgTex?.dispose();
        currentBgTex = createSkyTexture(pal.skyTop, pal.skyHorizon);
        scene.background = currentBgTex;
        scene.fog = new THREE.FogExp2(pal.fogColor, 0.034);

        groundMat.color.set(pal.groundColor);
        keyLight.color.set(pal.keyLight);
        rimLight.color.set(pal.rimLight);
        hemiLight.color.set(pal.hemiSky);
        hemiLight.groundColor.set(pal.hemiGround);
        pMat.color.set(pal.accentA);

        while (townGroup.children.length) {
          townGroup.remove(townGroup.children[0]);
        }

        // Procedural 3D Environment matching script setting
        if (themeKey === 'ghar-ka-aangan') {
          // Clay brick courtyard walls
          const wallMat = new THREE.MeshStandardMaterial({ color: '#9a3412', roughness: 0.9 });
          const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.5, 14), wallMat);
          leftWall.position.set(-4.5, 1.75, -3);
          const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.5, 14), wallMat);
          rightWall.position.set(4.5, 1.75, -3);
          const backWall = new THREE.Mesh(new THREE.BoxGeometry(9.4, 3.5, 0.4), wallMat);
          backWall.position.set(0, 1.75, -9);
          townGroup.add(leftWall, rightWall, backWall);

          // Clothesline with colorful laundry
          const ropeMat = new THREE.MeshBasicMaterial({ color: '#e2e8f0' });
          const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 8.8, 4), ropeMat);
          rope.position.set(0, 2.6, -4.5);
          rope.rotation.z = Math.PI / 2;
          townGroup.add(rope);

          const laundryColors = ['#f43f5e', '#38bdf8', '#facc15', '#a855f7'];
          laundryColors.forEach((c, idx) => {
            const sheet = new THREE.Mesh(
              new THREE.BoxGeometry(0.9, 1.1, 0.04),
              new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 })
            );
            sheet.position.set(-3.2 + idx * 2.1, 2.05, -4.5);
            townGroup.add(sheet);
          });
        } else if (themeKey === 'gali-mohalla' || themeKey === 'bazaar') {
          // Multistory brick houses with wooden balconies & market awnings
          const bColors = ['#ea580c', '#0284c7', '#16a34a', '#ca8a04', '#9333ea'];
          for (let i = 0; i < 6; i++) {
            const z = -2.5 - i * 3.6;
            const xSide = i % 2 === 0 ? -4.4 : 4.4;
            const house = new THREE.Mesh(
              new THREE.BoxGeometry(2.4, 4.2 + (i % 2) * 1.5, 2.4),
              new THREE.MeshStandardMaterial({ color: bColors[i % bColors.length], roughness: 0.8 })
            );
            house.position.set(xSide, (4.2 + (i % 2) * 1.5) / 2, z);
            townGroup.add(house);

            // Jharoka wooden balcony
            const balcony = new THREE.Mesh(
              new THREE.BoxGeometry(1.6, 0.6, 0.8),
              new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.8 })
            );
            balcony.position.set(xSide < 0 ? -3.1 : 3.1, 2.6, z);
            townGroup.add(balcony);
          }
        } else if (themeKey === 'highway-kkh') {
          // Jagged rocky peaks and mountain slopes
          for (let m = -3; m <= 3; m++) {
            const peak = new THREE.Mesh(
              new THREE.ConeGeometry(6.5 + Math.abs(m) * 1.5, 11 + ((m + 3) % 3) * 3, 5),
              new THREE.MeshStandardMaterial({ color: pal.fogColor, roughness: 0.95 })
            );
            peak.position.set(m * 6.5, 5.2, -22 - Math.abs(m) * 2);
            townGroup.add(peak);
          }
          // Road asphalt strip
          const road = new THREE.Mesh(
            new THREE.BoxGeometry(6.4, 0.08, 48),
            new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 })
          );
          road.position.set(0, 0.04, -8);
          townGroup.add(road);
        } else {
          // Default stylized town houses & trees
          for (let i = 0; i < 4; i++) {
            const z = -3.5 - i * 4.2;
            const xSide = i % 2 === 0 ? -4.2 : 4.2;
            const house = new THREE.Mesh(
              new THREE.BoxGeometry(2.4, 3.6, 2.2),
              new THREE.MeshStandardMaterial({ color: pal.accentA, roughness: 0.75 })
            );
            house.position.set(xSide, 1.8, z);
            townGroup.add(house);
          }
        }
      }

      if (currentProp !== propKey) {
        currentProp = propKey;
        while (propAnchor.children.length) {
          propAnchor.remove(propAnchor.children[0]);
        }
        propAnchor.add(buildFloatingPropMesh(propKey, pal.accentA, pal.accentB));
      }
    };

    return {
      renderFrame: (sec, autoScene, sceneProgress, mouthOpen, isDialogue, targetCtx, w, h) => {
        // Automatically determine script-driven character archetypes, prop, and setting
        const charType = detectScriptCharacter(autoScene.narrationText, 'host', autoScene.characterType);
        const compType = detectScriptCharacter(autoScene.narrationText, 'companion', autoScene.companionType);
        const propKey = detectScriptProp(autoScene.narrationText, autoScene.propIcon);
        const themeKey = detectScriptSetting(autoScene.narrationText, autoScene.settingTheme);

        rebuildThemeWorld(themeKey, propKey);

        const activeSpeaker: 'host' | 'companion' =
          isDialogue && autoScene.speakerRole === 'companion' ? 'companion' : 'host';
        const inSpeech = sec >= autoScene.speechStartSec && sec <= autoScene.speechEndSec;
        const hostSpeaking = inSpeech && activeSpeaker === 'host';
        const compSpeaking = inSpeech && activeSpeaker === 'companion';

        drawInkCharacterCanvas(
          hostCtx,
          charType,
          'host',
          autoScene.characterMood || 'curious',
          hostSpeaking ? mouthOpen : 0,
          sec,
          hostSpeaking
        );
        hostTex.needsUpdate = true;

        if (compMesh.visible) {
          drawInkCharacterCanvas(
            compCtx,
            compType,
            'companion',
            autoScene.companionMood || 'excited',
            compSpeaking ? mouthOpen : 0,
            sec,
            compSpeaking
          );
          compTex.needsUpdate = true;
        }

        // Camera Motion: Gliding moves, continuous breathing hold (never 4+ frames static)
        const shot = (autoScene.cameraShot || 'two-shot').toLowerCase();
        const creep = Math.sin(sec * 1.8) * 0.08;

        if (shot === 'close-up') {
          const focusX = activeSpeaker === 'companion' ? 0.95 : -0.95;
          camera.position.set(focusX + creep * 0.5, 1.95, 4.4 - sceneProgress * 0.25);
          camera.lookAt(focusX, 1.7, 0.5);
        } else if (shot === 'medium') {
          const focusX = activeSpeaker === 'companion' ? 0.65 : -0.65;
          camera.position.set(focusX + creep, 2.05, 6.2 - sceneProgress * 0.35);
          camera.lookAt(focusX * 0.6, 1.6, 0.4);
        } else if (shot === 'wide') {
          camera.position.set(creep * 1.5, 2.65, 10.5 - sceneProgress * 0.6);
          camera.lookAt(0, 1.4, 0);
        } else {
          // Two-shot
          camera.position.set(creep, 2.15, 8.4 - sceneProgress * 0.45);
          camera.lookAt(0, 1.5, 0.4);
        }

        // Floating prop gentle animation
        const propX = activeSpeaker === 'companion' ? -1.65 : 1.65;
        propAnchor.position.set(propX, 2.3 + Math.sin(sec * 3.2) * 0.16, 1.2);
        propAnchor.rotation.y = sec * 0.85;

        // Render pass
        if (composer) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }

        targetCtx.drawImage(webglCanvas, 0, 0, w, h);
      },

      dispose: () => {
        scene.clear();
        renderer.dispose();
      },
    };
  } catch {
    return null;
  }
}
