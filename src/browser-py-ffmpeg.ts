import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

export interface PythonSceneAnalysisInput {
  id: string;
  sceneTitle: string;
  narrationText: string;
  visualQuery: string;
  sfxCue: string;
  sfxQuery?: string;
}

export interface PythonScenePacingResult {
  id: string;
  wordCount: number;
  estimatedSec: number;
  suggestedSfxQuery: string;
  matchedKeyword: string;
  pacingNote: string;
}

export interface PythonPacingReport {
  engine: 'pyodide-wasm' | 'local-js-fallback';
  totalWords: number;
  estimatedTotalSec: number;
  recommendedSpeed: number;
  shortsFitNote: string;
  scenes: PythonScenePacingResult[];
  customOutput?: string;
}

interface PyodideInstance {
  runPythonAsync: (code: string) => Promise<unknown>;
  globals: {
    set: (name: string, val: unknown) => void;
  };
}

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.4/full/';
const FFMPEG_CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd';

let pyodidePromise: Promise<PyodideInstance> | null = null;
let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadPromise: Promise<FFmpeg> | null = null;

// Bilingual Roman Urdu / Urdu / English SFX extraction dictionary for Openverse CC0 search
const SFX_KEYWORD_RULES: Array<{ patterns: RegExp; query: string; label: string }> = [
  { patterns: /\b(truck|lorry|truk|trala|diesel|highway truck)\b|ٹرک/i, query: 'truck engine', label: 'truck' },
  { patterns: /\b(car|gaari|gadi|traffic|horn|highway|road|sadak|kkh|karakoram)\b|گاڑی|سڑک/i, query: 'car traffic', label: 'car/road' },
  { patterns: /\b(mountain|pahar|pahad|landslide|rock|cliff|gir raha|collapse|earthquake)\b|پہاڑ|چٹان/i, query: 'rock crash', label: 'rock/mountain' },
  { patterns: /\b(crash|smash|boom|explosion|blast|takk?ar|dhama?ka)\b|دھماکہ|ٹکر/i, query: 'crash impact', label: 'crash' },
  { patterns: /\b(rain|barish|baarish|storm|thunder|toofan|bijli)\b|بارش|طوفان/i, query: 'rain thunder', label: 'rain' },
  { patterns: /\b(wind|hawa|breeze|desert|registan|glacier|baraf|snow)\b|ہوا|برف/i, query: 'wind howling', label: 'wind' },
  { patterns: /\b(water|pani|paani|river|darya|samandar|ocean|wave|waterfall)\b|پانی|دریا|سمندر/i, query: 'river water', label: 'water' },
  { patterns: /\b(crowd|bheed|bazaar|market|stadium|cheering|applause|taliyan)\b|بھیڑ|بازار/i, query: 'crowd ambience', label: 'crowd' },
  { patterns: /\b(rocket|space|spaceship|launch|mars|moon|nasa|sitara|khalai)\b|خلا|راکٹ/i, query: 'space drone', label: 'space' },
  { patterns: /\b(train|rail|station|railway)\b|ریل|ٹرین/i, query: 'train passing', label: 'train' },
  { patterns: /\b(fire|aag|flame|campfire)\b|آگ/i, query: 'fire crackle', label: 'fire' },
  { patterns: /\b(bird|chidiya|forest|jungle|jangal|trees|nature)\b|پرندے|جنگل/i, query: 'birds forest', label: 'forest' },
  { patterns: /\b(clock|waqt|time|countdown|ticking|watch)\b|وقت|گھڑی/i, query: 'clock ticking', label: 'clock' },
  { patterns: /\b(keyboard|typing|computer|laptop|coding|code|internet|ai)\b|کمپیوٹر/i, query: 'keyboard typing', label: 'typing' },
  { patterns: /\b(door|darwaza|knock|footstep|qadam|walk)\b|دروازہ/i, query: 'footsteps door', label: 'door/steps' },
  { patterns: /\b(whoosh|fast|tezi|zoom|fly|udna)\b|تیز/i, query: 'whoosh transition', label: 'whoosh' },
];

export function extractSfxKeywordLocally(text: string): { query: string; label: string } {
  const combined = text || '';
  for (const rule of SFX_KEYWORD_RULES) {
    if (rule.patterns.test(combined)) {
      return { query: rule.query, label: rule.label };
    }
  }
  return { query: '', label: '' };
}

export async function getPyodideEngine(): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      const mod = (await import(/* @vite-ignore */ `${PYODIDE_INDEX_URL}pyodide.mjs`)) as {
        loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstance>;
      };
      return await mod.loadPyodide({ indexURL: PYODIDE_INDEX_URL });
    })();
  }
  try {
    return await pyodidePromise;
  } catch (err) {
    pyodidePromise = null;
    throw err;
  }
}

const PYTHON_PACING_SCRIPT = `
import json, re

RULES = [
    (r"\\b(truck|lorry|truk|trala|diesel)\\b|ٹرک", "truck engine", "truck"),
    (r"\\b(car|gaari|gadi|traffic|horn|highway|road|sadak|kkh|karakoram)\\b|گاڑی|سڑک", "car traffic", "car/road"),
    (r"\\b(mountain|pahar|pahad|landslide|rock|cliff|gir raha|collapse)\\b|پہاڑ|چٹان", "rock crash", "rock/mountain"),
    (r"\\b(crash|smash|boom|explosion|blast|takk?ar|dhama?ka)\\b|دھماکہ|ٹکر", "crash impact", "crash"),
    (r"\\b(rain|barish|baarish|storm|thunder|toofan)\\b|بارش|طوفان", "rain thunder", "rain"),
    (r"\\b(wind|hawa|breeze|glacier|baraf|snow)\\b|ہوا|برف", "wind howling", "wind"),
    (r"\\b(water|pani|paani|river|darya|samandar|ocean|waterfall)\\b|پانی|دریا", "river water", "water"),
    (r"\\b(crowd|bheed|bazaar|market|applause|taliyan)\\b|بھیڑ", "crowd ambience", "crowd"),
    (r"\\b(rocket|space|launch|mars|moon|nasa)\\b|راکٹ", "space drone", "space"),
    (r"\\b(train|rail|railway)\\b|ٹرین", "train passing", "train"),
    (r"\\b(fire|aag|flame)\\b|آگ", "fire crackle", "fire"),
    (r"\\b(bird|chidiya|forest|jungle|jangal)\\b|جنگل", "birds forest", "forest"),
    (r"\\b(clock|waqt|countdown|ticking)\\b|گھڑی", "clock ticking", "clock"),
    (r"\\b(keyboard|typing|computer|laptop|coding)\\b", "keyboard typing", "typing"),
    (r"\\b(door|darwaza|footstep|qadam)\\b|دروازہ", "footsteps door", "door/steps"),
]

scenes_data = json.loads(SCENES_JSON)
out_scenes = []
total_words = 0
total_sec = 0.0

for idx, sc in enumerate(scenes_data):
    nar = (sc.get("narrationText") or "").strip()
    vis = (sc.get("visualQuery") or "").strip()
    existing_q = (sc.get("sfxQuery") or "").strip()
    combined = f"{sc.get('sceneTitle', '')} {nar} {vis}"
    words = [w for w in re.split(r"\\s+", nar) if w]
    wc = len(words)
    total_words += wc
    est_sec = round(max(2.6, wc / 3.25 + 0.55), 2)
    total_sec += est_sec

    matched_q = existing_q
    matched_label = "custom" if existing_q else ""
    if not matched_q:
        for pat, q_val, lbl in RULES:
            if re.search(pat, combined, flags=re.IGNORECASE):
                matched_q = q_val
                matched_label = lbl
                break

    note = f"{wc} words (~{est_sec}s @ 3.25 wps)"
    if matched_q:
        note += f" · SFX: {matched_q}"

    out_scenes.append({
        "id": sc.get("id", f"sc_{idx}"),
        "wordCount": wc,
        "estimatedSec": est_sec,
        "suggestedSfxQuery": matched_q,
        "matchedKeyword": matched_label,
        "pacingNote": note,
    })

rec_speed = 1.0
if TARGET_ASPECT == "9:16":
    if total_sec > 72:
        rec_speed = min(1.15, round(total_sec / 65.0, 2))
    elif total_sec < 48 and total_sec > 20:
        rec_speed = max(0.92, round(total_sec / 56.0, 2))

shorts_note = (
    f"9:16 Shorts target (55-70s): Python estimates ~{round(total_sec, 1)}s across {len(out_scenes)} scenes."
    if TARGET_ASPECT == "9:16"
    else f"Landscape pacing: Python estimates ~{round(total_sec, 1)}s across {len(out_scenes)} scenes."
)

RESULT_JSON = json.dumps({
    "engine": "pyodide-wasm",
    "totalWords": total_words,
    "estimatedTotalSec": round(total_sec, 2),
    "recommendedSpeed": rec_speed,
    "shortsFitNote": shorts_note,
    "scenes": out_scenes,
})
`;

/**
 * Runs scene pacing & Roman Urdu/English SFX analysis inside real browser Python (Pyodide),
 * transparently falling back to an identical pure-JS evaluator if offline.
 */
export async function analyzeAndPaceScenesWithPython(
  scenes: PythonSceneAnalysisInput[],
  targetAspect: string,
  customPythonSnippet?: string
): Promise<PythonPacingReport> {
  try {
    const pyodide = await getPyodideEngine();
    pyodide.globals.set('SCENES_JSON', JSON.stringify(scenes));
    pyodide.globals.set('TARGET_ASPECT', targetAspect);
    await pyodide.runPythonAsync(PYTHON_PACING_SCRIPT);

    let customOut = '';
    if (customPythonSnippet && customPythonSnippet.trim()) {
      const wrappedCustom = `
import io, contextlib, json
_buf = io.StringIO()
scenes = json.loads(SCENES_JSON)
with contextlib.redirect_stdout(_buf):
${customPythonSnippet
  .split('\n')
  .map((line) => `    ${line}`)
  .join('\n')}
_CUSTOM_OUT = _buf.getvalue().strip()
`;
      await pyodide.runPythonAsync(wrappedCustom);
      customOut = String((await pyodide.runPythonAsync('_CUSTOM_OUT')) || '');
    }

    const rawResult = String(await pyodide.runPythonAsync('RESULT_JSON'));
    const parsed = JSON.parse(rawResult) as PythonPacingReport;
    if (customOut) parsed.customOutput = customOut.slice(0, 1200);
    return parsed;
  } catch {
    // Pure JS fallback when offline or Pyodide blocked
    let totalWords = 0;
    let totalSec = 0;
    const outScenes: PythonScenePacingResult[] = scenes.map((sc) => {
      const nar = (sc.narrationText || '').trim();
      const words = nar ? nar.split(/\s+/).filter(Boolean) : [];
      const wc = words.length;
      totalWords += wc;
      const estSec = Number(Math.max(2.6, wc / 3.25 + 0.55).toFixed(2));
      totalSec += estSec;
      const existingQ = (sc.sfxQuery || '').trim();
      const ext = existingQ
        ? { query: existingQ, label: 'custom' }
        : extractSfxKeywordLocally(`${sc.sceneTitle} ${nar} ${sc.visualQuery}`);
      return {
        id: sc.id,
        wordCount: wc,
        estimatedSec: estSec,
        suggestedSfxQuery: ext.query,
        matchedKeyword: ext.label,
        pacingNote: `${wc} words (~${estSec}s)${ext.query ? ` · SFX: ${ext.query}` : ''}`,
      };
    });

    return {
      engine: 'local-js-fallback',
      totalWords,
      estimatedTotalSec: Number(totalSec.toFixed(2)),
      recommendedSpeed: 1.0,
      shortsFitNote: `Browser engine estimates ~${Math.round(totalSec)}s across ${outScenes.length} scenes.`,
      scenes: outScenes,
    };
  }
}

export async function getFfmpegWasm(): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (!ffmpegLoadPromise) {
    ffmpegLoadPromise = (async () => {
      const ffmpeg = new FFmpeg();
      const coreURL = await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, 'text/javascript');
      const wasmURL = await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm');
      await ffmpeg.load({ coreURL, wasmURL });
      ffmpegInstance = ffmpeg;
      return ffmpeg;
    })();
  }
  try {
    return await ffmpegLoadPromise;
  } catch (err) {
    ffmpegLoadPromise = null;
    throw err;
  }
}

/**
 * Remuxes or converts rendered browser video + mastered audio into a faststart H.264/AAC MP4
 * directly inside the browser using single-thread ffmpeg.wasm (zero COOP/COEP headers needed).
 */
export async function finalizeMp4WithFfmpegWasm(opts: {
  videoBlob: Blob;
  audioWavBlob?: Blob | null;
  sourceExt: 'mp4' | 'webm';
  applyLoudnorm?: boolean;
  onProgress?: (pct: number, msg: string) => void;
}): Promise<Blob> {
  opts.onProgress?.(5, 'Loading ffmpeg.wasm in browser…');
  const ffmpeg = await getFfmpegWasm();

  const progressHandler = ({ progress }: { progress: number }) => {
    const pct = Math.min(98, Math.max(10, Math.round(progress * 100)));
    opts.onProgress?.(pct, `ffmpeg.wasm mastering MP4 (${pct}%)…`);
  };
  ffmpeg.on('progress', progressHandler);

  const inVideoName = `input.${opts.sourceExt}`;
  const inAudioName = 'master_audio.wav';
  const outName = 'output_final.mp4';

  try {
    await ffmpeg.writeFile(inVideoName, new Uint8Array(await opts.videoBlob.arrayBuffer()));
    if (opts.audioWavBlob) {
      await ffmpeg.writeFile(inAudioName, new Uint8Array(await opts.audioWavBlob.arrayBuffer()));
    }

    const args: string[] = ['-i', inVideoName];
    if (opts.audioWavBlob) {
      args.push('-i', inAudioName, '-map', '0:v:0', '-map', '1:a:0');
    }

    if (opts.sourceExt === 'mp4') {
      args.push('-c:v', 'copy');
    } else {
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
    }

    if (opts.applyLoudnorm) {
      args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11');
    }
    if (opts.audioWavBlob || opts.sourceExt === 'webm' || opts.applyLoudnorm) {
      args.push('-c:a', 'aac', '-b:a', '128k');
    } else {
      args.push('-c:a', 'copy');
    }

    args.push('-movflags', '+faststart', '-shortest', '-y', outName);

    opts.onProgress?.(15, 'Muxing MP4 container in browser…');
    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      throw new Error(`ffmpeg.wasm exited with code ${exitCode}`);
    }

    const outData = (await ffmpeg.readFile(outName)) as Uint8Array;
    const copied = new Uint8Array(outData.byteLength);
    copied.set(outData);
    opts.onProgress?.(100, 'MP4 finalized with ffmpeg.wasm!');
    return new Blob([copied.buffer], { type: 'video/mp4' });
  } finally {
    ffmpeg.off('progress', progressHandler);
    await ffmpeg.deleteFile(inVideoName).catch(() => {});
    await ffmpeg.deleteFile(inAudioName).catch(() => {});
    await ffmpeg.deleteFile(outName).catch(() => {});
  }
}
