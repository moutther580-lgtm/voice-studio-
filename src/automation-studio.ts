import type { User } from 'firebase/auth';
import {
  decodeAudioBlob,
  decodeCustomAudioFile,
  mixAutomationAudio,
  playCompletionChime,
  splitSinglePcmIntoScenes,
  type MusicMood,
  type SfxCue,
} from './audio-fx';
import {
  renderAutomatedDocumentaryVideo,
  renderYouTubeThumbnailBlob,
  type AutoRenderScene,
  type AutoVisualMode,
  type SceneMotion,
  type SceneTransition,
} from './auto-video-render';
import {
  CUSTOM_STYLE_ID,
  SPEAKING_STYLES,
  findSpeakingStyleByPromptOrLabel,
  mountSpeakingStyleCombobox,
  type StyleComboboxHandle,
} from './speaking-styles';
import {
  MODELS,
  VOICES,
  buildBody,
  formatSubtitles,
  getModelFallbackOrder,
  toPcm,
} from './tts-core';
import type { InlineAudioData, SubtitleSegment } from './types';
import type { VideoAspect } from './video-export';

export interface StockCandidate {
  id: string;
  source: string;
  type: 'image' | 'audio' | 'video';
  title: string;
  altText: string;
  thumbUrl: string;
  mediaUrl: string;
  proxyThumbUrl: string;
  proxyMediaUrl: string;
  license: string;
  author: string;
  sourceUrl: string;
  durationSec?: number;
}

interface AutomationSceneState {
  id: string;
  sceneTitle: string;
  calloutText: string;
  narrationText: string;
  visualQuery: string;
  visualAltHint: string;
  transition: SceneTransition;
  motion: SceneMotion;
  sfxCue: SfxCue;
  characterMood?: string;
  companionMood?: string;
  speakerRole?: 'host' | 'companion';
  cameraShot?: string;
  settingTheme?: string;
  propIcon?: string;
  candidates: StockCandidate[];
  selectedCandidateIdx: number;
  searching: boolean;
}

interface PresetConfig {
  label: string;
  visualMode: AutoVisualMode;
  styleId: string;
  voice: string;
  voice2?: string;
  sceneCount: string;
  musicMood: MusicMood;
  musicVol: string;
  sfxVol: string;
  transitionMode: string;
  aspect: VideoAspect;
}

const AUTOMATION_PRESETS: Record<string, PresetConfig> = {
  cartoon_dialogue_shorts: {
    label: '2-Character Cartoon Shorts (9:16)',
    visualMode: 'cartoon-dialogue',
    styleId: 'fast_energetic',
    voice: 'Puck',
    voice2: 'Kore',
    sceneCount: '6',
    musicMood: 'uplifting',
    musicVol: '0.4',
    sfxVol: '0.75',
    transitionMode: 'zoom-reveal',
    aspect: '9:16',
  },
  cartoon_dialogue_show: {
    label: '2-Character Cartoon Show (16:9)',
    visualMode: 'cartoon-dialogue',
    styleId: 'storyteller',
    voice: 'Charon',
    voice2: 'Aoede',
    sceneCount: '6',
    musicMood: 'uplifting',
    musicVol: '0.35',
    sfxVol: '0.5',
    transitionMode: '__auto__',
    aspect: '16:9',
  },
  cartoon_shorts: {
    label: 'Solo Cartoon Shorts (9:16)',
    visualMode: 'cartoon-story',
    styleId: 'fast_energetic',
    voice: 'Puck',
    sceneCount: '5',
    musicMood: 'uplifting',
    musicVol: '0.35',
    sfxVol: '0.75',
    transitionMode: 'zoom-reveal',
    aspect: '9:16',
  },
  cartoon_explainer: {
    label: 'Solo Cartoon Explainer (16:9)',
    visualMode: 'cartoon-story',
    styleId: 'storyteller',
    voice: 'Kore',
    sceneCount: '6',
    musicMood: 'uplifting',
    musicVol: '0.35',
    sfxVol: '0.5',
    transitionMode: '__auto__',
    aspect: '16:9',
  },
  rathee_explainer: {
    label: 'Explainer Documentary (16:9)',
    visualMode: 'documentary',
    styleId: 'documentary',
    voice: 'Charon',
    sceneCount: '6',
    musicMood: 'documentary',
    musicVol: '0.4',
    sfxVol: '0.5',
    transitionMode: '__auto__',
    aspect: '16:9',
  },
  shorts_reel: {
    label: 'Visual Shorts / Reels (9:16)',
    visualMode: 'documentary',
    styleId: 'fast_energetic',
    voice: 'Puck',
    sceneCount: '4',
    musicMood: 'uplifting',
    musicVol: '0.4',
    sfxVol: '0.75',
    transitionMode: 'zoom-reveal',
    aspect: '9:16',
  },
  history_mystery: {
    label: 'History & Mystery (16:9)',
    visualMode: 'documentary',
    styleId: 'mystery_detective',
    voice: 'Orus',
    sceneCount: '6',
    musicMood: 'mystery',
    musicVol: '0.4',
    sfxVol: '0.5',
    transitionMode: 'dip-black',
    aspect: '16:9',
  },
  science_space: {
    label: 'Science & Space (16:9)',
    visualMode: 'documentary',
    styleId: 'teacher_explainer',
    voice: 'Iapetus',
    sceneCount: '6',
    musicMood: 'uplifting',
    musicVol: '0.4',
    sfxVol: '0.5',
    transitionMode: 'zoom-reveal',
    aspect: '16:9',
  },
  calm_story: {
    label: 'Reflective Storyteller (16:9)',
    visualMode: 'documentary',
    styleId: 'storyteller',
    voice: 'Aoede',
    sceneCount: '6',
    musicMood: 'spiritual',
    musicVol: '0.2',
    sfxVol: '0.3',
    transitionMode: 'crossfade',
    aspect: '16:9',
  },
};

type PipelineStageId = 'plan' | 'media' | 'voice' | 'mix' | 'render';
type PipelineStageState = 'pending' | 'active' | 'done' | 'error';

export interface AutomationMountHooks {
  getCurrentUser: () => User | null;
  isByokActive: () => boolean;
  getByokKey: () => string;
  getOpenrouterKey?: () => string;
  navigateToPage: (pageId: string, moveFocus?: boolean) => void;
}

let activeUnmount: (() => void) | null = null;

function esc(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeSceneId(): string {
  return `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function ensureSentenceStop(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (/[.!?۔؟]$/.test(clean)) return clean;
  const isUrduOrArabic = /[\u0600-\u06FF\u0750-\u077F]/.test(clean);
  return `${clean}${isUrduOrArabic ? '۔' : '.'}`;
}

const AUTO_OPENROUTER_MODELS = [
  'google/gemini-2.5-flash',
  'openai/gpt-4o-mini',
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen-2.5-72b-instruct',
  'openrouter/free',
];

function stripAutoJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return trimmed;
}

async function fetchDirectByokStoryboard(opts: {
  apiKey: string;
  openrouterKey?: string;
  mode: 'topic' | 'script';
  visualMode: AutoVisualMode;
  topic: string;
  scriptText: string;
  targetLang: string;
  sceneCount: number;
  styleHint: string;
}) {
  const isCartoon = opts.visualMode === 'cartoon-story' || opts.visualMode === 'cartoon-dialogue';
  const isDialogue = opts.visualMode === 'cartoon-dialogue';
  const sys = [
    isDialogue
      ? 'You are a viral 2-character animated cartoon showrunner (Host and Companion characters discussing topics in snappy, natural turns).'
      : isCartoon
        ? 'You are a viral animated YouTube Shorts & 2.5D story director.'
        : 'You are a world-class YouTube documentary director, scriptwriter, and visual editor.',
    'CRITICAL RULE — STRICT TOPIC FIDELITY: Stay 100% faithful to the user\'s exact topic, premise, script, facts, and angle. Never drift off-topic or pad with generic filler.',
    'Create original, authentic, non-repetitive educational/story video storyboards compliant with 2026/2027 YouTube monetization policies (varied camera angles, real commentary, zero repetitive slideshow loops).',
    'For every scene return: sceneTitle, calloutText (2-6 razor-sharp words), narrationText (clean spoken text, ZERO speaker labels like "Host:", zero markdown or asterisks), visualQuery (2-5 concrete English keywords), visualAltHint (descriptive alt text for blind creators), transition (crossfade|slide-left|slide-right|zoom-reveal|dip-black), motion (zoom-in|zoom-out|pan-left|pan-right), sfxCue (whoosh|chime|impact|riser|pop|sparkle|boing|none), characterMood (curious|excited|surprised|determined|thinking|happy), companionMood (curious|excited|surprised|determined|thinking|happy), speakerRole (host|companion), cameraShot (wide|medium|close-up|two-shot), settingTheme (sky|city|forest|space|studio|library|neon-lab|ancient-street), propIcon (lightbulb|rocket|coin|book|mic|trophy|clock|shield|chart).',
  ].join('\n');

  const langRule =
    opts.targetLang === 'Auto'
      ? 'Match the language of the input strictly (Urdu Nastaliq script for Urdu input, English for English input).'
      : `Write scene narrationText, sceneTitle, calloutText, videoTitle, and youtubeDescription in ${opts.targetLang}. Keep visualQuery strictly in English.`;

  const prompt =
    opts.mode === 'script'
      ? `Split and structure ONLY this user script into ${opts.sceneCount} fast-paced ${isDialogue ? '2-character animated dialogue (alternating host and companion speakerRole)' : isCartoon ? 'animated cartoon story' : 'documentary'} scenes while preserving the user's exact facts and argument. Style: ${opts.styleHint}. ${langRule}\n\nScript:\n${opts.scriptText}`
      : isDialogue
        ? `Write a snappy ${opts.sceneCount}-scene 2-character animated cartoon dialogue strictly focused on "${opts.topic}". Style: ${opts.styleHint}. ${langRule} Alternate speakerRole naturally between "host" and "companion". Open Scene 1 with a bold 3-second hook, keep turns punchy (22-48 words), vary cameraShot (two-shot, close-up, medium, wide), and match characterMood, companionMood, settingTheme, and propIcon.`
        : isCartoon
          ? `Write a high-retention ${opts.sceneCount}-scene animated cartoon story/explainer strictly focused on "${opts.topic}". Style: ${opts.styleHint}. ${langRule} Open Scene 1 with an irresistible 3-second curiosity hook, keep each beat punchy (28-55 words), vary cameraShot, and match characterMood, settingTheme, and propIcon.`
          : `Write an absorbing, factual ${opts.sceneCount}-scene documentary script strictly focused on "${opts.topic}". Style: ${opts.styleHint}. ${langRule} Open Scene 1 with a strong hook directly on the topic; keep each scene tight (35-65 words).`;

  const schema = {
    type: 'OBJECT',
    properties: {
      videoTitle: { type: 'STRING' },
      youtubeDescription: { type: 'STRING' },
      suggestedStyle: { type: 'STRING' },
      suggestedMusicMood: { type: 'STRING' },
      scenes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            sceneTitle: { type: 'STRING' },
            calloutText: { type: 'STRING' },
            narrationText: { type: 'STRING' },
            visualQuery: { type: 'STRING' },
            visualAltHint: { type: 'STRING' },
            transition: { type: 'STRING' },
            motion: { type: 'STRING' },
            sfxCue: { type: 'STRING' },
            characterMood: { type: 'STRING' },
            companionMood: { type: 'STRING' },
            speakerRole: { type: 'STRING' },
            cameraShot: { type: 'STRING' },
            settingTheme: { type: 'STRING' },
            propIcon: { type: 'STRING' },
          },
          required: [
            'sceneTitle',
            'calloutText',
            'narrationText',
            'visualQuery',
            'visualAltHint',
            'transition',
            'motion',
            'sfxCue',
            'characterMood',
            'companionMood',
            'speakerRole',
            'cameraShot',
            'settingTheme',
            'propIcon',
          ],
        },
      },
    },
    required: ['videoTitle', 'youtubeDescription', 'suggestedStyle', 'suggestedMusicMood', 'scenes'],
  };

  type PlanShape = {
    videoTitle: string;
    youtubeDescription: string;
    suggestedStyle: string;
    suggestedMusicMood: string;
    scenes: Array<Record<string, string>>;
  };

  const candidates = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  let res: Response | null = null;
  let raw = '';
  let lastErrMsg = '';

  if (opts.apiKey.trim()) {
    for (const m of candidates) {
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': opts.apiKey.trim(),
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: schema,
            },
          }),
        });
      } catch {
        res = null;
        lastErrMsg = 'Network error reaching Google Gemini API.';
        continue;
      }
      raw = await res.text();
      if (res.ok) {
        try {
          const parsed = JSON.parse(raw) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const jsonText = (parsed.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
          if (jsonText) {
            return JSON.parse(stripAutoJsonFences(jsonText)) as PlanShape;
          }
        } catch {
          // Try next model on malformed output
        }
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } };
        if (parsed.error?.message) lastErrMsg = parsed.error.message;
      } catch {
        lastErrMsg = `Gemini API error (${res.status}).`;
      }
      if (![404, 429, 500, 502, 503, 504].includes(res.status)) {
        break;
      }
    }
  }

  const orKey = (opts.openrouterKey || '').trim();
  if (orKey) {
    let orErrMsg = '';
    for (const orModel of AUTO_OPENROUTER_MODELS) {
      try {
        const orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${orKey}`,
            'HTTP-Referer': window.location.origin,
            'X-Title': 'Voice Studio',
          },
          body: JSON.stringify({
            model: orModel,
            messages: [
              {
                role: 'system',
                content: `${sys}\n\nRespond ONLY with valid raw JSON matching this schema (no markdown fences): ${JSON.stringify(schema)}`,
              },
              { role: 'user', content: prompt },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.7,
          }),
        });
        const orRaw = await orRes.text();
        if (orRes.ok) {
          const orParsed = JSON.parse(orRaw) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const jsonText = (orParsed.choices?.[0]?.message?.content || '').trim();
          if (jsonText) {
            return JSON.parse(stripAutoJsonFences(jsonText)) as PlanShape;
          }
          continue;
        }
        try {
          const ep = JSON.parse(orRaw) as { error?: { message?: string } };
          orErrMsg = ep.error?.message || `OpenRouter HTTP ${orRes.status}`;
        } catch {
          orErrMsg = `OpenRouter HTTP ${orRes.status}`;
        }
        if (orRes.status === 401 || orRes.status === 403) break;
      } catch {
        orErrMsg = 'Network error reaching OpenRouter.';
      }
    }
    if (!lastErrMsg) lastErrMsg = orErrMsg;
  }

  throw new Error(lastErrMsg || `Storyboard planning failed (${res?.status || 503}).`);
}

async function synthesizeSceneVoice(opts: {
  token: string;
  byokKey: string;
  useByok: boolean;
  model: string;
  voice: string;
  style: string;
  text: string;
  signal?: AbortSignal;
}): Promise<{ pcm: Uint8Array; sampleRate: number }> {
  if (opts.useByok && opts.byokKey) {
    const models = getModelFallbackOrder(opts.model);
    let lastErr = 'TTS failed';
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      if (opts.signal?.aborted) throw new Error('Video build cancelled.');
      let res: Response;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: 'POST',
          signal: opts.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': opts.byokKey,
          },
          body: JSON.stringify(buildBody(m, opts.voice, opts.style, opts.text)),
        });
      } catch (e) {
        if (opts.signal?.aborted || (e instanceof Error && e.name === 'AbortError')) {
          throw new Error('Video build cancelled.');
        }
        lastErr = 'Network error reaching Google Gemini API.';
        continue;
      }
      const bodyText = await res.text();
      if (!res.ok) {
        lastErr = `Gemini TTS error (${res.status}).`;
        try {
          const p = JSON.parse(bodyText) as { error?: { message?: string } };
          if (p.error?.message) lastErr = p.error.message;
        } catch {
          // Ignore
        }
        if (res.status === 401 || res.status === 403 || res.status === 400) {
          throw new Error(lastErr);
        }
        if ([404, 429, 500, 502, 503, 504].includes(res.status)) {
          if (i + 1 < models.length && (res.status === 429 || res.status === 503)) {
            await new Promise((r) => window.setTimeout(r, 250));
          }
          continue;
        }
        throw new Error(lastErr);
      }
      const parsed = JSON.parse(bodyText) as {
        candidates?: Array<{ content?: { parts?: Array<{ inlineData?: InlineAudioData }> } }>;
      };
      const inline = (parsed.candidates?.[0]?.content?.parts || [])
        .map((p) => p.inlineData)
        .find((d) => d && d.data);
      if (!inline) {
        lastErr = 'Speech model returned no audio.';
        continue;
      }
      const dec = toPcm(inline);
      return { pcm: dec.pcm, sampleRate: dec.rate };
    }
    throw new Error(lastErr);
  }

  const res = await fetch('/api/tts', {
    method: 'POST',
    signal: opts.signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.token}`,
    },
    body: JSON.stringify({
      model: opts.model,
      voice: opts.voice,
      style: opts.style,
      text: opts.text,
    }),
  });
  const rawText = await res.text();
  let data: { audio?: InlineAudioData; error?: string } = {};
  try {
    data = JSON.parse(rawText) as { audio?: InlineAudioData; error?: string };
  } catch {
    throw new Error(`Speech server returned invalid response (${res.status}).`);
  }
  if (!res.ok || !data.audio) {
    throw new Error(data.error || `Speech generation failed (${res.status}).`);
  }
  const dec = toPcm(data.audio);
  return { pcm: dec.pcm, sampleRate: dec.rate };
}

function createSilentPcm(sampleRate: number, durationSec: number): Uint8Array {
  const samples = Math.max(1, Math.floor(sampleRate * durationSec));
  return new Uint8Array(samples * 2);
}

async function runConcurrentPool<T, R>(
  items: T[],
  concurrency: number,
  task: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await task(items[idx], idx);
    }
  }

  const workers = Array.from(
    { length: Math.min(items.length, Math.max(1, concurrency)) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

async function synthesizeSceneVoiceWithRetry(opts: {
  token: string;
  byokKey: string;
  useByok: boolean;
  model: string;
  voice: string;
  style: string;
  text: string;
  signal?: AbortSignal;
  maxRetries?: number;
  onRetry?: (attempt: number, maxRetries: number, errorMsg: string) => void;
}): Promise<{ pcm: Uint8Array; sampleRate: number }> {
  const maxRetries = opts.maxRetries ?? 2;
  let lastErr = 'Speech synthesis failed.';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) throw new Error('Video build cancelled.');
    try {
      return await synthesizeSceneVoice({
        token: opts.token,
        byokKey: opts.byokKey,
        useByok: opts.useByok,
        model: opts.model,
        voice: opts.voice,
        style: opts.style,
        text: opts.text,
        signal: opts.signal,
      });
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      if (opts.signal?.aborted) throw err;
      if (attempt < maxRetries) {
        opts.onRetry?.(attempt + 1, maxRetries, lastErr);
        const backoffMs = 500 * Math.pow(2, attempt) + Math.round(Math.random() * 200);
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(resolve, backoffMs);
          opts.signal?.addEventListener(
            'abort',
            () => {
              window.clearTimeout(timer);
              reject(new Error('Video build cancelled.'));
            },
            { once: true }
          );
        });
      }
    }
  }
  throw new Error(lastErr);
}

export interface BatchAudioProgressInfo {
  phase: 'synthesizing' | 'retrying' | 'decomposing' | 'done';
  completedBatches: number;
  totalBatches: number;
  completedScenes: number;
  totalScenes: number;
  activeBatchIdx?: number;
  detail?: string;
  pct: number;
}

/**
 * Combines all scene scripts into the fewest possible TTS calls (typically 1 single call for 3-8 scenes)
 * with concurrent batch execution, retry backoff, and robust scene-level decomposition fallback.
 */
async function synthesizeSceneGroupBatches(opts: {
  scenes: AutomationSceneState[];
  token: string;
  byokKey: string;
  useByok: boolean;
  model: string;
  voice: string;
  style: string;
  signal: AbortSignal;
  onBatchProgress?: (info: BatchAudioProgressInfo) => void;
}): Promise<Array<{ pcmBytes: Uint8Array; sampleRate: number }>> {
  const MAX_BATCH_CHARS = 3600;
  const batches: AutomationSceneState[][] = [];
  let currentBatch: AutomationSceneState[] = [];
  let currentLen = 0;

  for (const sc of opts.scenes) {
    const clean = ensureSentenceStop(sc.narrationText);
    const cleanChars = [...clean].length;
    if (cleanChars > MAX_BATCH_CHARS) {
      if (currentBatch.length) {
        batches.push(currentBatch);
        currentBatch = [];
        currentLen = 0;
      }
      batches.push([sc]);
      continue;
    }
    const separatorChars = currentBatch.length ? 2 : 0;
    if (currentBatch.length && currentLen + separatorChars + cleanChars > MAX_BATCH_CHARS) {
      batches.push(currentBatch);
      currentBatch = [sc];
      currentLen = cleanChars;
    } else {
      currentBatch.push(sc);
      currentLen += separatorChars + cleanChars;
    }
  }
  if (currentBatch.length) batches.push(currentBatch);

  const totalScenesCount = opts.scenes.length;
  let completedScenesCount = 0;
  let completedBatchesCount = 0;
  let realVoiceCount = 0;
  let lastVoiceErr = '';

  opts.onBatchProgress?.({
    phase: 'synthesizing',
    completedBatches: 0,
    totalBatches: batches.length,
    completedScenes: 0,
    totalScenes: totalScenesCount,
    pct: 8,
  });

  const batchConcurrency = opts.useByok ? 3 : 2;
  const batchOutputs = await runConcurrentPool(batches, batchConcurrency, async (group, bIdx) => {
    if (opts.signal.aborted) throw new Error('Video build cancelled.');

    const combinedText = group
      .map((s) => ensureSentenceStop(s.narrationText).slice(0, MAX_BATCH_CHARS))
      .join('\n\n');

    let groupSlices: Array<{ pcmBytes: Uint8Array; sampleRate: number }> | null = null;

    try {
      const { pcm, sampleRate } = await synthesizeSceneVoiceWithRetry({
        token: opts.token,
        byokKey: opts.byokKey,
        useByok: opts.useByok,
        model: opts.model,
        voice: opts.voice,
        style: opts.style,
        text: combinedText,
        signal: opts.signal,
        onRetry: (attempt, maxRetries, msg) => {
          opts.onBatchProgress?.({
            phase: 'retrying',
            completedBatches: completedBatchesCount,
            totalBatches: batches.length,
            completedScenes: completedScenesCount,
            totalScenes: totalScenesCount,
            activeBatchIdx: bIdx + 1,
            detail: `Batch ${bIdx + 1}: retry ${attempt}/${maxRetries} (${msg})`,
            pct: Math.min(96, Math.max(10, Math.round((completedScenesCount / totalScenesCount) * 100))),
          });
        },
      });

      const perSceneSlices = splitSinglePcmIntoScenes(
        pcm,
        sampleRate,
        group.map((s) => s.narrationText)
      );

      realVoiceCount += group.length;
      groupSlices = group.map((_, i) => ({
        pcmBytes: perSceneSlices[i] || new Uint8Array(0),
        sampleRate,
      }));
    } catch (batchErr) {
      if (opts.signal.aborted) throw new Error('Video build cancelled.');
      const batchMsg = batchErr instanceof Error ? batchErr.message : String(batchErr || 'Voice synthesis failed.');
      lastVoiceErr = batchMsg;
      if (/quota|balance|credit|invalid|permission|BACKEND_KEY_MISSING/i.test(batchMsg)) {
        throw new Error(batchMsg);
      }

      // Robust error recovery: decompose multi-scene batch into individual scene syntheses
      if (group.length > 1) {
        opts.onBatchProgress?.({
          phase: 'decomposing',
          completedBatches: completedBatchesCount,
          totalBatches: batches.length,
          completedScenes: completedScenesCount,
          totalScenes: totalScenesCount,
          activeBatchIdx: bIdx + 1,
          detail: `Decomposing batch ${bIdx + 1} into ${group.length} scene voiceovers for error recovery`,
          pct: Math.min(96, Math.max(10, Math.round((completedScenesCount / totalScenesCount) * 100))),
        });

        const decomposedSlices: Array<{ pcmBytes: Uint8Array; sampleRate: number }> = [];
        for (let sIdx = 0; sIdx < group.length; sIdx++) {
          if (opts.signal.aborted) throw new Error('Video build cancelled.');
          const sc = group[sIdx];
          const scText = ensureSentenceStop(sc.narrationText).slice(0, MAX_BATCH_CHARS);
          try {
            const single = await synthesizeSceneVoiceWithRetry({
              token: opts.token,
              byokKey: opts.byokKey,
              useByok: opts.useByok,
              model: opts.model,
              voice: opts.voice,
              style: opts.style,
              text: scText,
              signal: opts.signal,
            });
            realVoiceCount++;
            decomposedSlices.push({ pcmBytes: single.pcm, sampleRate: single.sampleRate });
          } catch (scErr) {
            lastVoiceErr = scErr instanceof Error ? scErr.message : String(scErr || lastVoiceErr);
            // Graceful fallback for single stubborn scene: 1.2s silent PCM so rendering succeeds
            decomposedSlices.push({ pcmBytes: createSilentPcm(24000, 1.2), sampleRate: 24000 });
          }
        }
        groupSlices = decomposedSlices;
      } else {
        // Single scene batch failed after retries: fallback to silent PCM rather than halting partial video
        groupSlices = [{ pcmBytes: createSilentPcm(24000, 1.2), sampleRate: 24000 }];
      }
    }

    completedBatchesCount++;
    completedScenesCount += group.length;
    const pct = Math.min(100, Math.max(12, Math.round((completedScenesCount / totalScenesCount) * 100)));

    opts.onBatchProgress?.({
      phase: completedBatchesCount >= batches.length ? 'done' : 'synthesizing',
      completedBatches: completedBatchesCount,
      totalBatches: batches.length,
      completedScenes: completedScenesCount,
      totalScenes: totalScenesCount,
      activeBatchIdx: bIdx + 1,
      pct,
    });

    return groupSlices;
  });

  if (totalScenesCount > 0 && realVoiceCount === 0) {
    throw new Error(lastVoiceErr || 'Voice synthesis failed for all scenes.');
  }

  const out: Array<{ pcmBytes: Uint8Array; sampleRate: number }> = [];
  for (const groupSlice of batchOutputs) {
    if (groupSlice) out.push(...groupSlice);
  }
  return out;
}

/**
 * Combines scene scripts into minimal TTS calls: 1 call for single-narrator/solo cartoon,
 * or 2 parallel character-grouped calls (Host + Companion) for 2-character cartoon dialogue.
 */
async function synthesizeAllScenesSingleBatch(opts: {
  scenes: AutomationSceneState[];
  token: string;
  byokKey: string;
  useByok: boolean;
  model: string;
  voice: string;
  voice2?: string;
  visualMode?: AutoVisualMode;
  style: string;
  signal: AbortSignal;
  onBatchProgress?: (info: BatchAudioProgressInfo) => void;
}): Promise<Array<{ pcmBytes: Uint8Array; sampleRate: number }>> {
  const isDualVoice =
    opts.visualMode === 'cartoon-dialogue' && Boolean(opts.voice2) && opts.voice2 !== opts.voice;

  if (!isDualVoice) {
    return synthesizeSceneGroupBatches(opts);
  }

  const hostEntries: Array<{ idx: number; scene: AutomationSceneState }> = [];
  const compEntries: Array<{ idx: number; scene: AutomationSceneState }> = [];
  opts.scenes.forEach((sc, idx) => {
    if (sc.speakerRole === 'companion') compEntries.push({ idx, scene: sc });
    else hostEntries.push({ idx, scene: sc });
  });

  if (!hostEntries.length || !compEntries.length) {
    const activeVoice = compEntries.length ? opts.voice2 || opts.voice : opts.voice;
    return synthesizeSceneGroupBatches({ ...opts, voice: activeVoice });
  }

  let hostDone = 0;
  let compDone = 0;
  const total = opts.scenes.length;
  const reportCombined = (info: BatchAudioProgressInfo, role: 'host' | 'companion') => {
    if (role === 'host') hostDone = info.completedScenes;
    else compDone = info.completedScenes;
    const completedScenes = hostDone + compDone;
    opts.onBatchProgress?.({
      ...info,
      completedBatches: (hostDone >= hostEntries.length ? 1 : 0) + (compDone >= compEntries.length ? 1 : 0),
      totalBatches: 2,
      completedScenes,
      totalScenes: total,
      pct: Math.min(100, Math.max(10, Math.round((completedScenes / Math.max(1, total)) * 100))),
    });
  };

  const [hostAudio, compAudio] = await Promise.all([
    synthesizeSceneGroupBatches({
      ...opts,
      scenes: hostEntries.map((e) => e.scene),
      voice: opts.voice,
      onBatchProgress: (info) => reportCombined(info, 'host'),
    }),
    synthesizeSceneGroupBatches({
      ...opts,
      scenes: compEntries.map((e) => e.scene),
      voice: opts.voice2 || opts.voice,
      style: `${opts.style ? `${opts.style}. ` : ''}Speak with lively conversational reactions as an expressive animated companion character.`,
      onBatchProgress: (info) => reportCombined(info, 'companion'),
    }),
  ]);

  const combined = new Array<{ pcmBytes: Uint8Array; sampleRate: number }>(total);
  hostEntries.forEach((entry, i) => {
    combined[entry.idx] = hostAudio[i];
  });
  compEntries.forEach((entry, i) => {
    combined[entry.idx] = compAudio[i];
  });
  return combined;
}

export async function mountVideoAutomation(hooks: AutomationMountHooks): Promise<void> {
  if (activeUnmount) {
    activeUnmount();
    activeUnmount = null;
  }

  const authPrompt = document.getElementById('autoAuthPromptCard');
  const workspace = document.getElementById('autoWorkspace');
  if (!workspace) return;

  const user = hooks.getCurrentUser();
  if (!user || !user.emailVerified) {
    if (authPrompt) authPrompt.hidden = false;
    workspace.hidden = true;
    const titleEl = document.getElementById('autoAuthTitle');
    const leadEl = document.getElementById('autoAuthLead');
    if (user && !user.emailVerified) {
      if (titleEl) titleEl.textContent = 'Verify your email to unlock Video Automation';
      if (leadEl) {
        leadEl.textContent =
          'Please verify your email address in Speech Studio (/app), then return here to generate free automated YouTube documentaries.';
      }
    } else {
      if (titleEl) titleEl.textContent = 'Sign in to open Video Automation Studio';
      if (leadEl) {
        leadEl.textContent =
          'Verified accounts get free daily automated documentaries, copyright-safe online stock media, procedural Content-ID-safe music & SFX, and MP4 browser rendering.';
      }
    }
    return;
  }

  if (authPrompt) authPrompt.hidden = true;
  workspace.hidden = false;

  const quotaTextEl = document.getElementById('autoQuotaText');
  const draftBar = document.getElementById('autoDraftBar');
  const draftTextEl = document.getElementById('autoDraftText');
  const restoreDraftBtn = document.getElementById('autoRestoreDraftBtn') as HTMLButtonElement | null;
  const discardDraftBtn = document.getElementById('autoDiscardDraftBtn') as HTMLButtonElement | null;
  const presetsBar = document.getElementById('autoPresetsBar');
  const modeSel = document.getElementById('autoInputMode') as HTMLSelectElement | null;
  const visualModeSel = document.getElementById('autoVisualMode') as HTMLSelectElement | null;
  const modeHintEl = document.getElementById('autoModeHint');
  const topicWrap = document.getElementById('autoTopicWrap');
  const scriptWrap = document.getElementById('autoScriptWrap');
  const topicInput = document.getElementById('autoTopicInput') as HTMLInputElement | null;
  const scriptInput = document.getElementById('autoScriptInput') as HTMLTextAreaElement | null;
  const langSel = document.getElementById('autoLangSelect') as HTMLSelectElement | null;
  const sceneCountSel = document.getElementById('autoSceneCount') as HTMLSelectElement | null;
  const voiceSel = document.getElementById('autoVoiceSelect') as HTMLSelectElement | null;
  const voice2Wrap = document.getElementById('autoVoice2Wrap');
  const voice2Sel = document.getElementById('autoVoice2Select') as HTMLSelectElement | null;
  const modelSel = document.getElementById('autoModelSelect') as HTMLSelectElement | null;
  const speechSpeedSel = document.getElementById('autoSpeechSpeed') as HTMLSelectElement | null;
  const styleMount = document.getElementById('autoStyleComboboxMount');
  const customStyleWrap = document.getElementById('autoCustomStyleWrap');
  const customStyleInput = document.getElementById('autoCustomStyleInput') as HTMLInputElement | null;

  const oneClickBuildBtn = document.getElementById('autoOneClickBuildBtn') as HTMLButtonElement | null;
  const planBtn = document.getElementById('autoPlanBtn') as HTMLButtonElement | null;
  const splitLocalBtn = document.getElementById('autoSplitLocalBtn') as HTMLButtonElement | null;
  const planStatus = document.getElementById('autoPlanStatus');
  const planErr = document.getElementById('autoPlanErr');

  const advancedScenesDetails = document.getElementById('autoAdvancedScenesDetails') as HTMLDetailsElement | null;
  const sceneBadgeCount = document.getElementById('autoSceneBadgeCount');
  const scenesContainer = document.getElementById('autoScenesList');
  const addSceneBtn = document.getElementById('autoAddSceneBtn') as HTMLButtonElement | null;

  const musicMoodSel = document.getElementById('autoMusicMood') as HTMLSelectElement | null;
  const musicVolSel = document.getElementById('autoMusicVol') as HTMLSelectElement | null;
  const sfxVolSel = document.getElementById('autoSfxVol') as HTMLSelectElement | null;
  const cc0AudioWrap = document.getElementById('autoCc0AudioWrap');
  const cc0AudioQuery = document.getElementById('autoCc0AudioQuery') as HTMLInputElement | null;
  const cc0AudioSearchBtn = document.getElementById('autoCc0AudioSearchBtn') as HTMLButtonElement | null;
  const cc0AudioResults = document.getElementById('autoCc0AudioResults');
  const customAudioWrap = document.getElementById('autoCustomAudioWrap');
  const customAudioFile = document.getElementById('autoCustomAudioFile') as HTMLInputElement | null;
  const customAudioInfo = document.getElementById('autoCustomAudioInfo');

  const transitionModeSel = document.getElementById('autoTransitionMode') as HTMLSelectElement | null;
  const aspectSel = document.getElementById('autoAspectSelect') as HTMLSelectElement | null;
  const includeStockVideoChk = document.getElementById('autoIncludeStockVideo') as HTMLInputElement | null;
  const showIntroCardChk = document.getElementById('autoShowIntroCard') as HTMLInputElement | null;
  const showOutroCardChk = document.getElementById('autoShowOutroCard') as HTMLInputElement | null;
  const showCaptionsChk = document.getElementById('autoShowCaptions') as HTMLInputElement | null;
  const kineticCaptionsChk = document.getElementById('autoKineticCaptions') as HTMLInputElement | null;
  const showLowerThirdsChk = document.getElementById('autoShowLowerThirds') as HTMLInputElement | null;
  const chimeEnabledChk = document.getElementById('autoChimeEnabled') as HTMLInputElement | null;

  const buildVideoBtn = document.getElementById('autoBuildVideoBtn') as HTMLButtonElement | null;
  const cancelVideoBtn = document.getElementById('autoCancelVideoBtn') as HTMLButtonElement | null;
  const renderProgress = document.getElementById('autoRenderProgress') as HTMLProgressElement | null;
  const renderStatus = document.getElementById('autoRenderStatus');
  const renderErr = document.getElementById('autoRenderErr');

  const stepEls: Record<PipelineStageId, HTMLLIElement | null> = {
    plan: document.getElementById('autoStepPlan') as HTMLLIElement | null,
    media: document.getElementById('autoStepMedia') as HTMLLIElement | null,
    voice: document.getElementById('autoStepVoice') as HTMLLIElement | null,
    mix: document.getElementById('autoStepMix') as HTMLLIElement | null,
    render: document.getElementById('autoStepRender') as HTMLLIElement | null,
  };

  const outputCard = document.getElementById('autoOutputCard');
  const previewVideo = document.getElementById('autoPreviewVideo') as HTMLVideoElement | null;
  const previewAudio = document.getElementById('autoPreviewAudio') as HTMLAudioElement | null;
  const thumbBox = document.getElementById('autoThumbBox');
  const thumbPreview = document.getElementById('autoThumbPreview') as HTMLImageElement | null;
  const dlVideoBtn = document.getElementById('autoDlVideoBtn') as HTMLButtonElement | null;
  const dlThumbBtn = document.getElementById('autoDlThumbBtn') as HTMLButtonElement | null;
  const dlAudioBtn = document.getElementById('autoDlAudioBtn') as HTMLButtonElement | null;
  const dlSrtBtn = document.getElementById('autoDlSrtBtn') as HTMLButtonElement | null;
  const dlVttBtn = document.getElementById('autoDlVttBtn') as HTMLButtonElement | null;
  const qualityChecklist = document.getElementById('autoQualityChecklist');
  const ytTitleInput = document.getElementById('autoYtTitle') as HTMLInputElement | null;
  const ytDescTextarea = document.getElementById('autoYtDesc') as HTMLTextAreaElement | null;
  const copyYtPackBtn = document.getElementById('autoCopyYtPackBtn') as HTMLButtonElement | null;

  const autoOrInp = document.getElementById('autoOpenrouterKey') as HTMLInputElement | null;
  const autoOrVisBtn = document.getElementById('autoOpenrouterToggleVis') as HTMLButtonElement | null;
  const autoOrClearBtn = document.getElementById('autoOpenrouterClear') as HTMLButtonElement | null;
  const autoOrStatus = document.getElementById('autoOpenrouterStatus');

  const getActiveOpenrouterKey = (): string => {
    const typed = autoOrInp?.value.trim() || '';
    if (typed) return typed;
    try {
      const storedRaw = localStorage.getItem('vs.openrouterKey') || '';
      if (storedRaw) {
        try {
          const parsed = JSON.parse(storedRaw);
          if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
        } catch {
          if (storedRaw.trim()) return storedRaw.trim();
        }
      }
    } catch {
      // Ignore
    }
    return (hooks.getOpenrouterKey?.() || '').trim();
  };

  if (autoOrInp) {
    autoOrInp.value = getActiveOpenrouterKey();
    autoOrInp.addEventListener('input', () => {
      const val = autoOrInp.value.trim();
      try {
        localStorage.setItem('vs.openrouterKey', JSON.stringify(val));
      } catch {
        // Ignore
      }
      if (autoOrStatus) {
        autoOrStatus.textContent = val
          ? 'OpenRouter key saved locally in browser. Active automatically if Gemini hits high demand.'
          : 'OpenRouter key cleared.';
      }
    });
  }
  if (autoOrVisBtn && autoOrInp) {
    autoOrVisBtn.onclick = () => {
      const show = autoOrInp.type === 'password';
      autoOrInp.type = show ? 'text' : 'password';
      autoOrVisBtn.setAttribute('aria-pressed', String(show));
      autoOrVisBtn.textContent = show ? 'Hide' : 'Show';
    };
  }
  if (autoOrClearBtn && autoOrInp) {
    autoOrClearBtn.onclick = () => {
      autoOrInp.value = '';
      try {
        localStorage.setItem('vs.openrouterKey', JSON.stringify(''));
      } catch {
        // Ignore
      }
      if (autoOrStatus) autoOrStatus.textContent = 'OpenRouter key removed from browser storage.';
    };
  }

  if (!scenesContainer) return;

  if (voiceSel && !voiceSel.options.length) {
    VOICES.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      voiceSel.appendChild(opt);
    });
    voiceSel.value = 'Puck';
  }
  if (voice2Sel && !voice2Sel.options.length) {
    VOICES.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      voice2Sel.appendChild(opt);
    });
    voice2Sel.value = 'Kore';
  }
  if (modelSel && !modelSel.options.length) {
    MODELS.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      modelSel.appendChild(opt);
    });
  }

  const getSelectedVisualMode = (): AutoVisualMode => {
    const raw = visualModeSel?.value;
    if (raw === 'cartoon-dialogue') return 'cartoon-dialogue';
    if (raw === 'cartoon-story') return 'cartoon-story';
    return 'documentary';
  };

  const syncVisualModeUi = () => {
    const vm = getSelectedVisualMode();
    if (voice2Wrap) voice2Wrap.hidden = vm !== 'cartoon-dialogue';
    if (modeHintEl) {
      if (vm === 'cartoon-dialogue') {
        modeHintEl.textContent =
          '2-Character Cartoon Dialogue: Host & Companion talk back and forth inside painted 2.5D worlds with 2 separate voices, Wide/Medium/Close-Up camera angles, real-time lip-sync & kinetic captions.';
      } else if (vm === 'cartoon-story') {
        modeHintEl.textContent =
          'Solo Animated Cartoon Story: One expressive ink-outlined cartoon host with 2.5D depth worlds, floating props, lip-sync & dynamic camera shots.';
      } else {
        modeHintEl.textContent =
          'Visual Documentary Mode: Multi-cut copyright-free Pixabay, Pexels, Wikimedia, NASA & Openverse photos and moving video B-roll with Ken Burns motion.';
      }
    }
  };
  syncVisualModeUi();

  let selectedStylePrompt = SPEAKING_STYLES.find((s) => s.id === 'documentary')?.prompt || '';
  let comboboxHandle: StyleComboboxHandle | null = null;
  if (styleMount) {
    comboboxHandle = mountSpeakingStyleCombobox({
      container: styleMount,
      inputId: 'autoStyleCombobox',
      labelText: 'Speaking style (39 searchable styles)',
      initialPrompt: selectedStylePrompt,
      onSelect: (opt) => {
        if (opt.id === CUSTOM_STYLE_ID) {
          if (customStyleWrap) customStyleWrap.hidden = false;
          customStyleInput?.focus();
        } else {
          if (customStyleWrap) customStyleWrap.hidden = true;
          selectedStylePrompt = opt.prompt;
        }
        scheduleDraftSave();
      },
      onAnnounce: (msg) => {
        if (planStatus) planStatus.textContent = msg;
      },
    });
  }

  const DRAFT_KEY = 'vs.autoDraft.v1';
  const ALL_SCENE_OPTIONS: Array<{ value: string; label: string }> = [
    { value: '3', label: '3 scenes (~30–45 sec)' },
    { value: '4', label: '4 scenes (~45–60 sec)' },
    { value: '5', label: '5 scenes (~60–75 sec)' },
    { value: '6', label: '6 scenes (~75–90 sec)' },
    { value: '8', label: '8 scenes (~2 min)' },
    { value: '10', label: '10 scenes (~2.5 min)' },
    { value: '12', label: '12 scenes (~3 min)' },
    { value: '16', label: '16 scenes (~4 min)' },
    { value: '20', label: '20 scenes (~5 min)' },
  ];

  let scenesState: AutomationSceneState[] = [];
  let maxAllowedScenes = 8;
  let customAudioBuffer: AudioBuffer | null = null;
  let selectedStockAudio: StockCandidate | null = null;
  let activeVideoUrl = '';
  let activeAudioUrl = '';
  let activeThumbUrl = '';
  let lastVideoBlob: Blob | null = null;
  let lastVideoExt: 'mp4' | 'webm' = 'mp4';
  let lastAudioBlob: Blob | null = null;
  let lastThumbBlob: Blob | null = null;
  let lastSubtitleSegments: SubtitleSegment[] = [];
  let activeRenderAbort: AbortController | null = null;
  let previewAudioEl: HTMLAudioElement | null = null;
  let draftSaveTimer = 0;
  let isBusy = false;

  const syncSceneCountOptions = (cap: number) => {
    if (!sceneCountSel) return;
    const clampedCap = Math.max(3, Math.min(20, cap));
    const prevVal = sceneCountSel.value || '6';
    const filtered = ALL_SCENE_OPTIONS.filter((opt) => Number(opt.value) <= clampedCap);
    sceneCountSel.innerHTML = '';
    filtered.forEach((opt) => {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      sceneCountSel.appendChild(o);
    });
    if (filtered.some((opt) => opt.value === prevVal)) {
      sceneCountSel.value = prevVal;
    } else if (filtered.length) {
      sceneCountSel.value = filtered[filtered.length - 1].value;
    }
  };

  interface AutoDraftPayload {
    savedAt: number;
    mode: string;
    visualMode: AutoVisualMode;
    topic: string;
    scriptText: string;
    lang: string;
    sceneCount: string;
    voice: string;
    voice2: string;
    model: string;
    speechSpeed: string;
    stylePrompt: string;
    customStyle: string;
    musicMood: string;
    musicVol: string;
    sfxVol: string;
    transitionMode: string;
    aspect: string;
    includeStockVideo: boolean;
    showIntroCard: boolean;
    showOutroCard: boolean;
    showLowerThirds: boolean;
    showCaptions: boolean;
    kineticCaptions: boolean;
    chimeEnabled: boolean;
    ytTitle: string;
    ytDesc: string;
    scenesState: AutomationSceneState[];
  }

  const persistDraftNow = () => {
    try {
      const topicVal = topicInput?.value.trim() || '';
      const scriptVal = scriptInput?.value.trim() || '';
      if (!topicVal && !scriptVal && scenesState.length === 0) return;
      const payload: AutoDraftPayload = {
        savedAt: Date.now(),
        mode: modeSel?.value || 'topic',
        visualMode: getSelectedVisualMode(),
        topic: topicInput?.value || '',
        scriptText: scriptInput?.value || '',
        lang: langSel?.value || 'Auto',
        sceneCount: sceneCountSel?.value || '6',
        voice: voiceSel?.value || 'Puck',
        voice2: voice2Sel?.value || 'Kore',
        model: modelSel?.value || MODELS[0].id,
        speechSpeed: speechSpeedSel?.value || '1',
        stylePrompt: selectedStylePrompt,
        customStyle: customStyleInput?.value || '',
        musicMood: musicMoodSel?.value || 'uplifting',
        musicVol: musicVolSel?.value || '0.4',
        sfxVol: sfxVolSel?.value || '0.75',
        transitionMode: transitionModeSel?.value || '__auto__',
        aspect: aspectSel?.value || '9:16',
        includeStockVideo: includeStockVideoChk ? includeStockVideoChk.checked : true,
        showIntroCard: showIntroCardChk ? showIntroCardChk.checked : true,
        showOutroCard: showOutroCardChk ? showOutroCardChk.checked : true,
        showLowerThirds: showLowerThirdsChk ? showLowerThirdsChk.checked : true,
        showCaptions: showCaptionsChk ? showCaptionsChk.checked : true,
        kineticCaptions: kineticCaptionsChk ? kineticCaptionsChk.checked : true,
        chimeEnabled: chimeEnabledChk ? chimeEnabledChk.checked : true,
        ytTitle: ytTitleInput?.value || '',
        ytDesc: ytDescTextarea?.value || '',
        scenesState: scenesState.map((s) => ({ ...s, searching: false })),
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  };

  const scheduleDraftSave = () => {
    if (draftSaveTimer) window.clearTimeout(draftSaveTimer);
    draftSaveTimer = window.setTimeout(() => {
      draftSaveTimer = 0;
      persistDraftNow();
    }, 450);
  };

  const setStepState = (stage: PipelineStageId, state: PipelineStageState, labelText?: string) => {
    const el = stepEls[stage];
    if (!el) return;
    el.dataset.state = state;
    const badge = el.querySelector('.auto-step-state');
    if (badge) {
      badge.textContent =
        labelText ||
        (state === 'pending'
          ? 'Waiting'
          : state === 'active'
            ? 'Working…'
            : state === 'done'
              ? 'Done'
              : 'Stopped');
    }
  };

  const resetPipelineSteps = () => {
    setStepState('plan', 'pending', 'Waiting');
    setStepState('media', 'pending', 'Waiting');
    setStepState('voice', 'pending', 'Waiting');
    setStepState('mix', 'pending', 'Waiting');
    setStepState('render', 'pending', 'Waiting');
  };

  const revokeOutputs = () => {
    if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    if (activeThumbUrl) URL.revokeObjectURL(activeThumbUrl);
    activeVideoUrl = '';
    activeAudioUrl = '';
    activeThumbUrl = '';
    if (thumbBox) thumbBox.hidden = true;
  };

  const announceMilestone = (msg: string) => {
    if (renderStatus) renderStatus.textContent = msg;
  };

  const setBusyState = (busy: boolean) => {
    isBusy = busy;
    if (oneClickBuildBtn) oneClickBuildBtn.disabled = busy;
    if (planBtn) planBtn.disabled = busy;
    if (buildVideoBtn) buildVideoBtn.disabled = busy;
    if (splitLocalBtn) splitLocalBtn.disabled = busy;
    if (cancelVideoBtn) cancelVideoBtn.hidden = !busy;
  };

  const refreshQuota = async () => {
    if (!quotaTextEl) return;
    if (hooks.isByokActive()) {
      maxAllowedScenes = 20;
      syncSceneCountOptions(20);
      quotaTextEl.textContent = 'Unlimited Mode active (using your browser-saved Gemini API key; up to 20 scenes).';
      return;
    }
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/automation-quota', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        quotaTextEl.textContent = 'Signed in. Free daily automated video quota active.';
        return;
      }
      const data = (await res.json()) as {
        remainingVideos: number;
        limitVideos: number;
        maxScenes: number;
        allowVideoAutomation: boolean;
      };
      maxAllowedScenes = Math.max(3, Math.min(20, data.maxScenes || 8));
      syncSceneCountOptions(maxAllowedScenes);
      if (!data.allowVideoAutomation) {
        quotaTextEl.textContent = 'Video Automation is currently paused by the site administrator.';
      } else {
        quotaTextEl.textContent = `Free automated documentaries remaining today: ${data.remainingVideos} of ${data.limitVideos} (max ${maxAllowedScenes} scenes · 1-call audio saves speech quota).`;
      }
    } catch {
      quotaTextEl.textContent = 'Ready to plan and render automated documentaries.';
    }
  };

  await refreshQuota();

  let lastStockDiagWarnings: string[] = [];

  const searchStockForScene = async (sceneId: string, query: string, signal?: AbortSignal) => {
    const target = scenesState.find((s) => s.id === sceneId);
    if (!target || query.trim().length < 2) return;
    target.searching = true;
    renderScenes();
    try {
      const token = await user.getIdToken();
      const aspectVal = aspectSel?.value || '16:9';
      const orientation =
        aspectVal === '9:16' ? 'portrait' : aspectVal === '1:1' ? 'square' : 'landscape';
      const incVid = includeStockVideoChk?.checked && getSelectedVisualMode() === 'documentary' ? '1' : '0';
      const res = await fetch(
        `/api/stock-search?type=image&q=${encodeURIComponent(query.trim())}&orientation=${orientation}&includeVideo=${incVid}`,
        {
          signal,
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          items?: StockCandidate[];
          diagnostics?: Array<{ provider: string; configured: boolean; ok: boolean; status?: number; error?: string }>;
        };
        if (Array.isArray(data.diagnostics)) {
          const errs = data.diagnostics
            .filter((d) => d.configured && !d.ok)
            .map((d) => `${d.provider}: ${d.error || `HTTP ${d.status || 'err'}`}`);
          if (errs.length) lastStockDiagWarnings = [...new Set([...lastStockDiagWarnings, ...errs])];
        }
        const sc = scenesState.find((s) => s.id === sceneId);
        if (sc) {
          sc.candidates = Array.isArray(data.items) ? data.items : [];
          sc.selectedCandidateIdx = 0;
          sc.searching = false;
          renderScenes();
          scheduleDraftSave();
        }
      } else {
        const sc = scenesState.find((s) => s.id === sceneId);
        if (sc) {
          sc.searching = false;
          renderScenes();
        }
      }
    } catch {
      const sc = scenesState.find((s) => s.id === sceneId);
      if (sc) {
        sc.searching = false;
        renderScenes();
      }
    }
  };

  const renderScenes = () => {
    if (advancedScenesDetails) advancedScenesDetails.hidden = scenesState.length === 0;
    if (sceneBadgeCount) sceneBadgeCount.textContent = String(scenesState.length);
    scenesContainer.innerHTML = '';

    scenesState.forEach((sc, idx) => {
      const card = document.createElement('article');
      card.className = 'card auto-scene-card';
      card.setAttribute('aria-label', `Scene ${idx + 1}: ${sc.sceneTitle}`);

      const selectedCand = sc.candidates[sc.selectedCandidateIdx] || null;
      const altDesc = selectedCand?.altText || sc.visualAltHint || 'High-contrast gradient documentary backdrop';

      const thumbHtml = selectedCand
        ? `<img src="${esc(selectedCand.proxyThumbUrl)}" alt="${esc(altDesc)}" class="auto-scene-thumb" loading="lazy">`
        : `<div class="auto-scene-thumb auto-scene-thumb-empty" role="img" aria-label="No stock photo selected; clean studio backdrop will be used">Studio Backdrop</div>`;

      const candButtonsHtml = sc.candidates.length
        ? `<div class="auto-cand-grid" role="group" aria-label="Alternative copyright-free visuals for scene ${idx + 1}">
            ${sc.candidates
              .slice(0, 6)
              .map(
                (c, cIdx) => `
              <button
                type="button"
                class="auto-cand-btn${cIdx === sc.selectedCandidateIdx ? ' is-selected' : ''}"
                data-action="pick-cand"
                data-cand-idx="${cIdx}"
                aria-pressed="${cIdx === sc.selectedCandidateIdx ? 'true' : 'false'}"
                aria-label="${c.type === 'video' ? 'Video Clip' : 'Photo'} ${cIdx + 1}: ${esc(c.altText)} from ${esc(c.source)} (${esc(c.license)})"
              >
                <img src="${esc(c.proxyThumbUrl)}" alt="" width="120" height="68" loading="lazy">
                <span class="auto-cand-meta">${c.type === 'video' ? 'Video Clip · ' : ''}${esc(c.source)} · ${esc(c.license)}</span>
              </button>`
              )
              .join('')}
          </div>`
        : `<p class="hint">${sc.searching ? 'Searching Wikimedia Commons, NASA, and Openverse…' : 'Stock visuals are matched automatically during build, or search custom English keywords below.'}</p>`;

      card.innerHTML = `
        <div class="auto-scene-head">
          <h3>Scene ${idx + 1} of ${scenesState.length}: ${esc(sc.sceneTitle)}</h3>
          <div class="btn-group compact-actions">
            <button type="button" class="sec" data-action="move-up" ${idx === 0 ? 'disabled' : ''} aria-label="Move Scene ${idx + 1} up">Move Up</button>
            <button type="button" class="sec" data-action="move-down" ${idx === scenesState.length - 1 ? 'disabled' : ''} aria-label="Move Scene ${idx + 1} down">Move Down</button>
            <button type="button" class="sec" data-action="preview-voice" aria-label="Preview voice narration for Scene ${idx + 1}">Test Voice</button>
            <button type="button" class="dng" data-action="remove-scene" ${scenesState.length <= 1 ? 'disabled' : ''} aria-label="Remove Scene ${idx + 1}">Remove</button>
          </div>
        </div>

        <div class="auto-scene-grid">
          <div class="auto-scene-visual-col">
            ${thumbHtml}
            <p class="hint"><strong>Visual description (Alt Text):</strong> ${esc(altDesc)}</p>
            <p class="hint"><strong>Source &amp; License:</strong> ${selectedCand ? `${selectedCand.type === 'video' ? 'Video Clip · ' : ''}${esc(selectedCand.source)} (${esc(selectedCand.license)} · ${esc(selectedCand.author)})` : 'Built-in Voice Studio Gradient'}</p>
          </div>

          <div class="auto-scene-fields-col">
            <div class="row">
              <div>
                <label for="sc-title-${sc.id}">Scene chapter title (lower-third bar)</label>
                <input id="sc-title-${sc.id}" type="text" dir="auto" maxlength="80" data-field="sceneTitle" value="${esc(sc.sceneTitle)}">
              </div>
              <div>
                <label for="sc-callout-${sc.id}">On-screen highlight badge (2–6 key words)</label>
                <input id="sc-callout-${sc.id}" type="text" dir="auto" maxlength="60" data-field="calloutText" value="${esc(sc.calloutText)}" placeholder="e.g. 98% Faster · Key Stat">
              </div>
            </div>

            <label for="sc-text-${sc.id}">Narration script for Scene ${idx + 1}</label>
            <textarea id="sc-text-${sc.id}" rows="3" dir="auto" data-field="narrationText">${esc(sc.narrationText)}</textarea>

            <div class="row">
              <div>
                <label for="sc-trans-${sc.id}">Scene transition</label>
                <select id="sc-trans-${sc.id}" data-field="transition">
                  <option value="crossfade" ${sc.transition === 'crossfade' ? 'selected' : ''}>Smooth Crossfade</option>
                  <option value="slide-left" ${sc.transition === 'slide-left' ? 'selected' : ''}>Slide Left</option>
                  <option value="slide-right" ${sc.transition === 'slide-right' ? 'selected' : ''}>Slide Right</option>
                  <option value="zoom-reveal" ${sc.transition === 'zoom-reveal' ? 'selected' : ''}>Zoom Reveal</option>
                  <option value="dip-black" ${sc.transition === 'dip-black' ? 'selected' : ''}>Dip to Black</option>
                  <option value="cut" ${sc.transition === 'cut' ? 'selected' : ''}>Hard Cut</option>
                </select>
              </div>
              <div>
                <label for="sc-motion-${sc.id}">Camera motion (Ken Burns)</label>
                <select id="sc-motion-${sc.id}" data-field="motion">
                  <option value="zoom-in" ${sc.motion === 'zoom-in' ? 'selected' : ''}>Slow Zoom In</option>
                  <option value="zoom-out" ${sc.motion === 'zoom-out' ? 'selected' : ''}>Slow Zoom Out</option>
                  <option value="pan-left" ${sc.motion === 'pan-left' ? 'selected' : ''}>Pan Left</option>
                  <option value="pan-right" ${sc.motion === 'pan-right' ? 'selected' : ''}>Pan Right</option>
                </select>
              </div>
              <div>
                <label for="sc-sfx-${sc.id}">Sound effect on entry</label>
                <select id="sc-sfx-${sc.id}" data-field="sfxCue">
                  <option value="whoosh" ${sc.sfxCue === 'whoosh' ? 'selected' : ''}>Soft Whoosh</option>
                  <option value="pop" ${sc.sfxCue === 'pop' ? 'selected' : ''}>Cartoon Comic Pop</option>
                  <option value="sparkle" ${sc.sfxCue === 'sparkle' ? 'selected' : ''}>Magic Sparkle</option>
                  <option value="boing" ${sc.sfxCue === 'boing' ? 'selected' : ''}>Playful Boing</option>
                  <option value="chime" ${sc.sfxCue === 'chime' ? 'selected' : ''}>Warm Chime</option>
                  <option value="impact" ${sc.sfxCue === 'impact' ? 'selected' : ''}>Cinematic Hit</option>
                  <option value="riser" ${sc.sfxCue === 'riser' ? 'selected' : ''}>Suspense Riser</option>
                  <option value="none" ${sc.sfxCue === 'none' ? 'selected' : ''}>No SFX</option>
                </select>
              </div>
            </div>

            <div class="row">
              <div>
                <label for="sc-role-${sc.id}">Speaking character (Dialogue mode)</label>
                <select id="sc-role-${sc.id}" data-field="speakerRole">
                  <option value="host" ${(sc.speakerRole || 'host') === 'host' ? 'selected' : ''}>Host (Character 1 · Left)</option>
                  <option value="companion" ${sc.speakerRole === 'companion' ? 'selected' : ''}>Companion (Character 2 · Right)</option>
                </select>
              </div>
              <div>
                <label for="sc-shot-${sc.id}">2.5D Camera angle</label>
                <select id="sc-shot-${sc.id}" data-field="cameraShot">
                  <option value="two-shot" ${(sc.cameraShot || 'two-shot') === 'two-shot' ? 'selected' : ''}>Two-Shot (Both Characters)</option>
                  <option value="wide" ${sc.cameraShot === 'wide' ? 'selected' : ''}>Wide World View</option>
                  <option value="medium" ${sc.cameraShot === 'medium' ? 'selected' : ''}>Medium Speaker Framing</option>
                  <option value="close-up" ${sc.cameraShot === 'close-up' ? 'selected' : ''}>Dramatic Face Close-Up</option>
                </select>
              </div>
              <div>
                <label for="sc-mood-${sc.id}">Host expression</label>
                <select id="sc-mood-${sc.id}" data-field="characterMood">
                  <option value="curious" ${(sc.characterMood || 'curious') === 'curious' ? 'selected' : ''}>Curious</option>
                  <option value="excited" ${sc.characterMood === 'excited' ? 'selected' : ''}>Excited</option>
                  <option value="surprised" ${sc.characterMood === 'surprised' ? 'selected' : ''}>Surprised</option>
                  <option value="determined" ${sc.characterMood === 'determined' ? 'selected' : ''}>Determined</option>
                  <option value="thinking" ${sc.characterMood === 'thinking' ? 'selected' : ''}>Thinking</option>
                  <option value="happy" ${sc.characterMood === 'happy' ? 'selected' : ''}>Happy</option>
                </select>
              </div>
              <div>
                <label for="sc-cmood-${sc.id}">Companion expression</label>
                <select id="sc-cmood-${sc.id}" data-field="companionMood">
                  <option value="excited" ${(sc.companionMood || 'excited') === 'excited' ? 'selected' : ''}>Excited</option>
                  <option value="curious" ${sc.companionMood === 'curious' ? 'selected' : ''}>Curious</option>
                  <option value="surprised" ${sc.companionMood === 'surprised' ? 'selected' : ''}>Surprised</option>
                  <option value="thinking" ${sc.companionMood === 'thinking' ? 'selected' : ''}>Thinking</option>
                  <option value="determined" ${sc.companionMood === 'determined' ? 'selected' : ''}>Determined</option>
                  <option value="happy" ${sc.companionMood === 'happy' ? 'selected' : ''}>Happy</option>
                </select>
              </div>
            </div>

            <div class="row">
              <div>
                <label for="sc-world-${sc.id}">Cartoon backdrop world</label>
                <select id="sc-world-${sc.id}" data-field="settingTheme">
                  <option value="studio" ${(sc.settingTheme || 'studio') === 'studio' ? 'selected' : ''}>Studio Desk</option>
                  <option value="neon-lab" ${sc.settingTheme === 'neon-lab' ? 'selected' : ''}>Neon Future Lab</option>
                  <option value="ancient-street" ${sc.settingTheme === 'ancient-street' ? 'selected' : ''}>Lantern Heritage Street</option>
                  <option value="sky" ${sc.settingTheme === 'sky' ? 'selected' : ''}>Daylight Sky</option>
                  <option value="city" ${sc.settingTheme === 'city' ? 'selected' : ''}>City Skyline</option>
                  <option value="forest" ${sc.settingTheme === 'forest' ? 'selected' : ''}>Green Valley</option>
                  <option value="space" ${sc.settingTheme === 'space' ? 'selected' : ''}>Cosmic Space</option>
                  <option value="library" ${sc.settingTheme === 'library' ? 'selected' : ''}>Warm Library</option>
                </select>
              </div>
              <div>
                <label for="sc-prop-${sc.id}">Animated floating prop</label>
                <select id="sc-prop-${sc.id}" data-field="propIcon">
                  <option value="lightbulb" ${(sc.propIcon || 'lightbulb') === 'lightbulb' ? 'selected' : ''}>Idea Bulb</option>
                  <option value="rocket" ${sc.propIcon === 'rocket' ? 'selected' : ''}>Rocket</option>
                  <option value="coin" ${sc.propIcon === 'coin' ? 'selected' : ''}>Gold Coin</option>
                  <option value="book" ${sc.propIcon === 'book' ? 'selected' : ''}>Open Book</option>
                  <option value="chart" ${sc.propIcon === 'chart' ? 'selected' : ''}>Growth Chart</option>
                  <option value="clock" ${sc.propIcon === 'clock' ? 'selected' : ''}>Clock</option>
                  <option value="trophy" ${sc.propIcon === 'trophy' ? 'selected' : ''}>Trophy</option>
                  <option value="shield" ${sc.propIcon === 'shield' ? 'selected' : ''}>Shield</option>
                  <option value="mic" ${sc.propIcon === 'mic' ? 'selected' : ''}>Microphone</option>
                </select>
              </div>
            </div>

            <div class="auto-search-row">
              <div style="flex:1 1 220px">
                <label for="sc-vq-${sc.id}">Optional: change stock photo keywords (English)</label>
                <input id="sc-vq-${sc.id}" type="text" maxlength="120" data-field="visualQuery" value="${esc(sc.visualQuery)}">
              </div>
              <button type="button" class="sec" data-action="search-visuals" aria-label="Search alternative stock photos for Scene ${idx + 1}">Swap Photo</button>
            </div>
            ${candButtonsHtml}
          </div>
        </div>
      `;

      card.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-field]').forEach((el) => {
        const evtName = el.tagName === 'SELECT' ? 'change' : 'input';
        el.addEventListener(evtName, () => {
          const field = el.dataset.field as keyof AutomationSceneState;
          if (field === 'sceneTitle') sc.sceneTitle = el.value;
          else if (field === 'calloutText') sc.calloutText = el.value;
          else if (field === 'narrationText') sc.narrationText = el.value;
          else if (field === 'visualQuery') sc.visualQuery = el.value;
          else if (field === 'transition') sc.transition = el.value as SceneTransition;
          else if (field === 'motion') sc.motion = el.value as SceneMotion;
          else if (field === 'sfxCue') sc.sfxCue = el.value as SfxCue;
          else if (field === 'speakerRole') sc.speakerRole = el.value === 'companion' ? 'companion' : 'host';
          else if (field === 'cameraShot') sc.cameraShot = el.value;
          else if (field === 'characterMood') sc.characterMood = el.value;
          else if (field === 'companionMood') sc.companionMood = el.value;
          else if (field === 'settingTheme') sc.settingTheme = el.value;
          else if (field === 'propIcon') sc.propIcon = el.value;
          scheduleDraftSave();
        });
      });

      card.addEventListener('click', async (ev) => {
        const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;

        if (action === 'move-up' && idx > 0) {
          const tmp = scenesState[idx - 1];
          scenesState[idx - 1] = scenesState[idx];
          scenesState[idx] = tmp;
          renderScenes();
          scheduleDraftSave();
          announceMilestone(`Moved Scene ${idx + 1} up to position ${idx}.`);
        } else if (action === 'move-down' && idx < scenesState.length - 1) {
          const tmp = scenesState[idx + 1];
          scenesState[idx + 1] = scenesState[idx];
          scenesState[idx] = tmp;
          renderScenes();
          scheduleDraftSave();
          announceMilestone(`Moved Scene ${idx + 1} down to position ${idx + 2}.`);
        } else if (action === 'remove-scene' && scenesState.length > 1) {
          scenesState.splice(idx, 1);
          renderScenes();
          scheduleDraftSave();
          announceMilestone(`Removed scene. ${scenesState.length} scenes remaining.`);
        } else if (action === 'search-visuals') {
          await searchStockForScene(sc.id, sc.visualQuery);
          announceMilestone(`Updated stock visual options for Scene ${idx + 1}.`);
        } else if (action === 'pick-cand') {
          const candIdx = Number(btn.dataset.candIdx);
          if (Number.isFinite(candIdx) && sc.candidates[candIdx]) {
            sc.selectedCandidateIdx = candIdx;
            renderScenes();
            scheduleDraftSave();
            announceMilestone(`Selected ${sc.candidates[candIdx].altText} for Scene ${idx + 1}.`);
          }
        } else if (action === 'preview-voice') {
          const snippet = sc.narrationText.trim().slice(0, 220);
          if (!snippet) return;
          btn.disabled = true;
          btn.textContent = 'Loading…';
          try {
            const token = await user.getIdToken();
            const activeStyle =
              comboboxHandle?.getSelectedOption().id === CUSTOM_STYLE_ID
                ? customStyleInput?.value.trim() || ''
                : selectedStylePrompt;
            const activeVoice =
              getSelectedVisualMode() === 'cartoon-dialogue' && sc.speakerRole === 'companion'
                ? voice2Sel?.value || 'Kore'
                : voiceSel?.value || 'Puck';
            const { pcm, sampleRate } = await synthesizeSceneVoiceWithRetry({
              token,
              byokKey: hooks.getByokKey(),
              useByok: hooks.isByokActive(),
              model: modelSel?.value || MODELS[0].id,
              voice: activeVoice,
              style: activeStyle,
              text: snippet,
            });
            const mixedPreview = await mixAutomationAudio({
              scenes: [{ pcmBytes: pcm, sampleRate, pauseAfterSec: 0.2, sfxCue: 'none' }],
              musicMood: 'none',
              musicVolume: 0,
              sfxVolume: 0,
              introPadSec: 0.05,
              outroPadSec: 0.1,
            });
            const url = URL.createObjectURL(mixedPreview.wavBlob);
            if (previewAudioEl) previewAudioEl.pause();
            previewAudioEl = new Audio(url);
            previewAudioEl.onended = () => URL.revokeObjectURL(url);
            await previewAudioEl.play();
            announceMilestone(`Playing voice preview for Scene ${idx + 1}.`);
          } catch (err) {
            if (renderErr) renderErr.textContent = err instanceof Error ? err.message : 'Preview failed.';
          } finally {
            btn.disabled = false;
            btn.textContent = 'Test Voice';
          }
        }
      });

      scenesContainer.appendChild(card);
    });
  };

  presetsBar?.addEventListener('click', (ev) => {
    if (isBusy) return;
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-preset]');
    if (!btn) return;
    const key = btn.dataset.preset || '';
    const preset = AUTOMATION_PRESETS[key];
    if (!preset) return;

    presetsBar.querySelectorAll<HTMLButtonElement>('button[data-preset]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b === btn));
    });

    if (visualModeSel) visualModeSel.value = preset.visualMode;
    if (voiceSel && VOICES.includes(preset.voice)) voiceSel.value = preset.voice;
    if (voice2Sel && preset.voice2 && VOICES.includes(preset.voice2)) voice2Sel.value = preset.voice2;
    if (sceneCountSel) sceneCountSel.value = preset.sceneCount;
    if (musicMoodSel) {
      musicMoodSel.value = preset.musicMood;
      if (cc0AudioWrap) cc0AudioWrap.hidden = true;
      if (customAudioWrap) customAudioWrap.hidden = true;
    }
    if (musicVolSel) musicVolSel.value = preset.musicVol;
    if (sfxVolSel) sfxVolSel.value = preset.sfxVol;
    if (transitionModeSel) transitionModeSel.value = preset.transitionMode;
    if (aspectSel) aspectSel.value = preset.aspect;
    syncVisualModeUi();

    const matchedStyle = findSpeakingStyleByPromptOrLabel(preset.styleId);
    if (matchedStyle) {
      selectedStylePrompt = matchedStyle.prompt;
      comboboxHandle?.setSelectedByPrompt(preset.styleId);
      if (customStyleWrap) customStyleWrap.hidden = true;
    }

    const note = `Applied template: ${preset.label}. Enter your topic or script and click Create & Render Complete Video.`;
    if (planStatus) planStatus.textContent = note;
    announceMilestone(note);
    scheduleDraftSave();
  });

  // Check for previously saved local browser draft
  try {
    const rawDraft = localStorage.getItem(DRAFT_KEY);
    if (rawDraft && draftBar) {
      const parsed = JSON.parse(rawDraft) as Partial<AutoDraftPayload>;
      const hasContent =
        Boolean(parsed.topic?.trim()) ||
        Boolean(parsed.scriptText?.trim()) ||
        (Array.isArray(parsed.scenesState) && parsed.scenesState.length > 0);
      if (hasContent) {
        draftBar.hidden = false;
        const whenStr = parsed.savedAt ? new Date(parsed.savedAt).toLocaleString() : 'earlier';
        const sceneLen = Array.isArray(parsed.scenesState) ? parsed.scenesState.length : 0;
        if (draftTextEl) {
          draftTextEl.textContent = sceneLen
            ? `Saved draft found (${sceneLen} scenes · ${whenStr}). Restore it or discard to start fresh.`
            : `Saved topic/script draft found (${whenStr}). Restore it or start fresh.`;
        }
      }
    }
  } catch {
    // Ignore corrupt local draft
  }

  restoreDraftBtn?.addEventListener('click', () => {
    try {
      const rawDraft = localStorage.getItem(DRAFT_KEY);
      if (!rawDraft) {
        if (draftBar) draftBar.hidden = true;
        return;
      }
      const d = JSON.parse(rawDraft) as Partial<AutoDraftPayload>;
      if (modeSel && (d.mode === 'topic' || d.mode === 'script')) {
        modeSel.value = d.mode;
        if (topicWrap) topicWrap.hidden = d.mode === 'script';
        if (scriptWrap) scriptWrap.hidden = d.mode !== 'script';
      }
      if (
        visualModeSel &&
        (d.visualMode === 'documentary' ||
          d.visualMode === 'cartoon-story' ||
          d.visualMode === 'cartoon-dialogue')
      ) {
        visualModeSel.value = d.visualMode;
        syncVisualModeUi();
      }
      if (topicInput && typeof d.topic === 'string') topicInput.value = d.topic;
      if (scriptInput && typeof d.scriptText === 'string') scriptInput.value = d.scriptText;
      if (langSel && d.lang) langSel.value = d.lang;
      if (sceneCountSel && d.sceneCount) {
        if (Array.from(sceneCountSel.options).some((o) => o.value === d.sceneCount)) {
          sceneCountSel.value = d.sceneCount;
        }
      }
      if (voiceSel && d.voice && VOICES.includes(d.voice)) voiceSel.value = d.voice;
      if (voice2Sel && d.voice2 && VOICES.includes(d.voice2)) voice2Sel.value = d.voice2;
      if (modelSel && d.model) modelSel.value = d.model;
      if (speechSpeedSel && d.speechSpeed) speechSpeedSel.value = d.speechSpeed;
      if (d.stylePrompt) {
        selectedStylePrompt = d.stylePrompt;
        comboboxHandle?.setSelectedByPrompt(d.stylePrompt);
      }
      if (customStyleInput && typeof d.customStyle === 'string') {
        customStyleInput.value = d.customStyle;
        if (d.customStyle.trim() && customStyleWrap && !findSpeakingStyleByPromptOrLabel(d.stylePrompt || '')) {
          customStyleWrap.hidden = false;
        }
      }
      if (musicMoodSel && d.musicMood) {
        musicMoodSel.value = d.musicMood;
        if (cc0AudioWrap) cc0AudioWrap.hidden = d.musicMood !== '__stock_cc0__';
        if (customAudioWrap) customAudioWrap.hidden = d.musicMood !== '__custom_upload__';
      }
      if (musicVolSel && d.musicVol) musicVolSel.value = d.musicVol;
      if (sfxVolSel && d.sfxVol) sfxVolSel.value = d.sfxVol;
      if (transitionModeSel && d.transitionMode) transitionModeSel.value = d.transitionMode;
      if (aspectSel && d.aspect) aspectSel.value = d.aspect;
      if (includeStockVideoChk && typeof d.includeStockVideo === 'boolean') includeStockVideoChk.checked = d.includeStockVideo;
      if (showIntroCardChk && typeof d.showIntroCard === 'boolean') showIntroCardChk.checked = d.showIntroCard;
      if (showOutroCardChk && typeof d.showOutroCard === 'boolean') showOutroCardChk.checked = d.showOutroCard;
      if (showLowerThirdsChk && typeof d.showLowerThirds === 'boolean') showLowerThirdsChk.checked = d.showLowerThirds;
      if (showCaptionsChk && typeof d.showCaptions === 'boolean') showCaptionsChk.checked = d.showCaptions;
      if (kineticCaptionsChk && typeof d.kineticCaptions === 'boolean') kineticCaptionsChk.checked = d.kineticCaptions;
      if (chimeEnabledChk && typeof d.chimeEnabled === 'boolean') chimeEnabledChk.checked = d.chimeEnabled;
      if (ytTitleInput && typeof d.ytTitle === 'string') ytTitleInput.value = d.ytTitle;
      if (ytDescTextarea && typeof d.ytDesc === 'string') ytDescTextarea.value = d.ytDesc;
      if (Array.isArray(d.scenesState) && d.scenesState.length) {
        scenesState = d.scenesState.map((s) => ({ ...s, searching: false }));
        renderScenes();
      }
      if (draftBar) draftBar.hidden = true;
      announceMilestone('Restored saved project draft cleanly.');
    } catch {
      if (draftBar) draftBar.hidden = true;
    }
  });

  discardDraftBtn?.addEventListener('click', () => {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // Ignore
    }
    if (draftBar) draftBar.hidden = true;
    announceMilestone('Saved draft cleared.');
  });

  const draftTrackedEls: Array<HTMLElement | null> = [
    modeSel,
    visualModeSel,
    topicInput,
    scriptInput,
    langSel,
    sceneCountSel,
    voiceSel,
    voice2Sel,
    modelSel,
    speechSpeedSel,
    customStyleInput,
    musicMoodSel,
    musicVolSel,
    sfxVolSel,
    transitionModeSel,
    aspectSel,
    includeStockVideoChk,
    showIntroCardChk,
    showOutroCardChk,
    showLowerThirdsChk,
    showCaptionsChk,
    kineticCaptionsChk,
    chimeEnabledChk,
    ytTitleInput,
    ytDescTextarea,
  ];
  draftTrackedEls.forEach((el) => {
    if (!el) return;
    const evt = el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'text' ? 'input' : el.tagName === 'TEXTAREA' ? 'input' : 'change';
    el.addEventListener(evt, scheduleDraftSave);
  });

  visualModeSel?.addEventListener('change', () => {
    syncVisualModeUi();
  });

  modeSel?.addEventListener('change', () => {
    const isScript = modeSel.value === 'script';
    if (topicWrap) topicWrap.hidden = isScript;
    if (scriptWrap) scriptWrap.hidden = !isScript;
  });

  musicMoodSel?.addEventListener('change', () => {
    const v = musicMoodSel.value;
    if (cc0AudioWrap) cc0AudioWrap.hidden = v !== '__stock_cc0__';
    if (customAudioWrap) customAudioWrap.hidden = v !== '__custom_upload__';
  });

  customAudioFile?.addEventListener('change', async () => {
    const file = customAudioFile.files?.[0];
    if (!file) return;
    try {
      if (customAudioInfo) customAudioInfo.textContent = `Decoding "${file.name}"…`;
      customAudioBuffer = await decodeCustomAudioFile(file);
      if (customAudioInfo) {
        customAudioInfo.textContent = `Loaded "${file.name}" (${Math.round(customAudioBuffer.duration)}s). Auto-ducking will dip music whenever narration speaks.`;
      }
    } catch {
      customAudioBuffer = null;
      if (customAudioInfo) customAudioInfo.textContent = 'Could not decode this audio file. Try MP3 or WAV.';
    }
  });

  cc0AudioSearchBtn?.addEventListener('click', async () => {
    const q = cc0AudioQuery?.value.trim() || 'ambient documentary';
    if (!cc0AudioResults) return;
    cc0AudioSearchBtn.disabled = true;
    cc0AudioResults.textContent = 'Searching Openverse & Freesound CC0 public domain tracks…';
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/stock-search?type=audio&q=${encodeURIComponent(q)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { items?: StockCandidate[]; error?: string };
      if (!res.ok || !data.items?.length) {
        cc0AudioResults.textContent = data.error || 'No CC0 tracks matched. Try "ambient", "piano", or use built-in procedural music (0% Content ID risk).';
        return;
      }
      cc0AudioResults.innerHTML = '';
      data.items.slice(0, 5).forEach((track) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sec';
        btn.style.marginRight = '8px';
        btn.style.marginTop = '6px';
        btn.textContent = `${track.title} (${track.license}${track.durationSec ? ` · ${track.durationSec}s` : ''})`;
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const audioRes = await fetch(track.proxyMediaUrl);
            const blob = await audioRes.blob();
            customAudioBuffer = await decodeAudioBlob(blob);
            selectedStockAudio = track;
            cc0AudioResults.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
            btn.setAttribute('aria-pressed', 'true');
            announceMilestone(`Loaded CC0 background track: ${track.title}`);
          } catch {
            if (renderErr) renderErr.textContent = 'Could not load that remote track. Procedural music remains ready.';
          } finally {
            btn.disabled = false;
          }
        };
        cc0AudioResults.appendChild(btn);
      });
    } finally {
      cc0AudioSearchBtn.disabled = false;
    }
  });

  const validateInputBeforeBuild = (): { mode: 'topic' | 'script'; topic: string; scriptText: string } | null => {
    const mode = modeSel?.value === 'script' ? 'script' : 'topic';
    const topic = topicInput?.value.trim() || '';
    const scriptText = scriptInput?.value.trim() || '';
    if (mode === 'topic' && topic.length < 3) {
      const msg = 'Enter a documentary topic (at least 3 characters).';
      if (planErr) planErr.textContent = msg;
      if (renderErr) renderErr.textContent = msg;
      topicInput?.focus();
      return null;
    }
    if (mode === 'script' && scriptText.length < 20) {
      const msg = 'Paste at least 20 characters of script text.';
      if (planErr) planErr.textContent = msg;
      if (renderErr) renderErr.textContent = msg;
      scriptInput?.focus();
      return null;
    }
    return { mode, topic, scriptText };
  };

  const runStoryboardAndStockPipeline = async (
    signal: AbortSignal,
    preserveMusicChoice: boolean
  ): Promise<void> => {
    const validated = validateInputBeforeBuild();
    if (!validated) throw new Error('Input required.');

    const activeStyleLabel = comboboxHandle?.getSelectedOption().label || 'Documentary';
    const visualMode = getSelectedVisualMode();
    const isCartoonMode = visualMode === 'cartoon-story' || visualMode === 'cartoon-dialogue';
    const sceneCount = Number(sceneCountSel?.value) || 6;
    const targetLang = langSel?.value || 'Auto';
    const forcedTrans = transitionModeSel?.value || '__auto__';
    lastStockDiagWarnings = [];

    setStepState('plan', 'active', 'Writing…');
    if (renderProgress) {
      renderProgress.hidden = false;
      renderProgress.value = 6;
    }
    announceMilestone(
      visualMode === 'cartoon-dialogue'
        ? 'Step 1 of 5: Writing 2-character cartoon dialogue, camera angles & moods…'
        : visualMode === 'cartoon-story'
          ? 'Step 1 of 5: Writing animated cartoon story beats, character moods & pacing…'
          : 'Step 1 of 5: Writing documentary script, callout cards & pacing…'
    );

    let plan: {
      videoTitle: string;
      youtubeDescription: string;
      suggestedStyle: string;
      suggestedMusicMood: string;
      scenes: Array<Record<string, string>>;
    };

    try {
      const activeOrKey = getActiveOpenrouterKey();
      if (hooks.isByokActive() && hooks.getByokKey()) {
        plan = await fetchDirectByokStoryboard({
          apiKey: hooks.getByokKey(),
          openrouterKey: activeOrKey,
          mode: validated.mode,
          visualMode,
          topic: validated.topic,
          scriptText: validated.scriptText,
          targetLang,
          sceneCount,
          styleHint: activeStyleLabel,
        });
      } else {
        const token = await user.getIdToken();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };
        if (activeOrKey) {
          headers['x-user-openrouter-key'] = activeOrKey;
        }
        const res = await fetch('/api/automation-plan', {
          method: 'POST',
          signal,
          headers,
          body: JSON.stringify({
            mode: validated.mode,
            visualMode,
            topic: validated.topic,
            scriptText: validated.scriptText,
            targetLang,
            sceneCount,
            speakingStyle: activeStyleLabel,
            userOpenrouterKey: activeOrKey || undefined,
          }),
        });
        const rawText = await res.text();
        let data: { ok?: boolean; error?: string; plan?: typeof plan } = {};
        try {
          data = JSON.parse(rawText) as { ok?: boolean; error?: string; plan?: typeof plan };
        } catch {
          data = { error: `Storyboard server returned invalid response (HTTP ${res.status}).` };
        }
        if (!res.ok || !data.plan) {
          if (activeOrKey && !signal.aborted) {
            plan = await fetchDirectByokStoryboard({
              apiKey: '',
              openrouterKey: activeOrKey,
              mode: validated.mode,
              visualMode,
              topic: validated.topic,
              scriptText: validated.scriptText,
              targetLang,
              sceneCount,
              styleHint: activeStyleLabel,
            });
          } else {
            throw new Error(data.error || `Storyboard generation failed (${res.status}).`);
          }
        } else {
          plan = data.plan;
          await refreshQuota();
        }
      }
    } catch (err) {
      setStepState('plan', 'error', 'Stopped');
      const rawMsg = err instanceof Error ? err.message : 'Storyboard creation failed.';
      throw new Error(rawMsg.startsWith('Step ') ? rawMsg : `Step 1 (Storyboard & Script): ${rawMsg}`);
    }

    if (signal.aborted) {
      setStepState('plan', 'error', 'Stopped');
      throw new Error('Video build cancelled.');
    }

    if (ytTitleInput) ytTitleInput.value = plan.videoTitle || validated.topic || 'Documentary Video';
    if (ytDescTextarea) ytDescTextarea.value = plan.youtubeDescription || '';
    if (
      !preserveMusicChoice &&
      musicMoodSel &&
      ['documentary', 'calm', 'mystery', 'uplifting', 'spiritual', 'dramatic'].includes(plan.suggestedMusicMood)
    ) {
      musicMoodSel.value = plan.suggestedMusicMood;
    }

    scenesState = (plan.scenes || []).map((s, idx) => {
      const plannedTrans = ['crossfade', 'slide-left', 'slide-right', 'zoom-reveal', 'dip-black', 'cut'].includes(
        s.transition
      )
        ? (s.transition as SceneTransition)
        : 'crossfade';
      const rawRole = (s.speakerRole || '').toLowerCase();
      const speakerRole: 'host' | 'companion' =
        rawRole === 'companion' || (visualMode === 'cartoon-dialogue' && rawRole !== 'host' && idx % 2 === 1)
          ? 'companion'
          : 'host';
      return {
        id: makeSceneId(),
        sceneTitle: s.sceneTitle || `Scene ${idx + 1}`,
        calloutText: (s.calloutText || '').slice(0, 60),
        narrationText: s.narrationText || '',
        visualQuery: s.visualQuery || 'nature sky science',
        visualAltHint: s.visualAltHint || s.sceneTitle || `Scene ${idx + 1}`,
        transition:
          forcedTrans !== '__auto__' ? (forcedTrans as SceneTransition) : plannedTrans,
        motion: (['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(s.motion)
          ? s.motion
          : 'zoom-in') as SceneMotion,
        sfxCue: ([
          'whoosh',
          'chime',
          'impact',
          'riser',
          'pop',
          'sparkle',
          'boing',
          'none',
        ].includes(s.sfxCue)
          ? s.sfxCue
          : isCartoonMode
            ? 'pop'
            : 'whoosh') as SfxCue,
        speakerRole,
        cameraShot: s.cameraShot || (visualMode === 'cartoon-dialogue' ? 'two-shot' : 'medium'),
        characterMood: s.characterMood || 'curious',
        companionMood: s.companionMood || 'excited',
        settingTheme: s.settingTheme || 'studio',
        propIcon: s.propIcon || 'lightbulb',
        candidates: [],
        selectedCandidateIdx: 0,
        searching: true,
      };
    });

    setStepState('plan', 'done', `${scenesState.length} scenes`);
    setStepState('media', 'active', 'Searching…');
    if (renderProgress) renderProgress.value = 18;
    renderScenes();

    announceMilestone(
      isCartoonMode
        ? `Step 2 of 5: Setting up 2.5D animated cartoon worlds & camera rig for ${scenesState.length} scenes…`
        : `Step 2 of 5: Auto-matching copyright-free Pixabay, Wikimedia, NASA & Openverse visuals for ${scenesState.length} scenes…`
    );
    await Promise.all(scenesState.map((sc) => searchStockForScene(sc.id, sc.visualQuery, signal)));

    if (signal.aborted) {
      setStepState('media', 'error', 'Stopped');
      throw new Error('Video build cancelled.');
    }

    const matchedCount = scenesState.filter((s) => s.candidates.length > 0).length;
    setStepState(
      'media',
      'done',
      isCartoonMode
        ? `${scenesState.length} cartoon beats`
        : `${matchedCount}/${scenesState.length} matched`
    );
    if (lastStockDiagWarnings.length && planStatus) {
      planStatus.textContent = `Stock API notice (${lastStockDiagWarnings.join('; ')}) — Openverse/Wikimedia/NASA covered remaining scenes.`;
    }
    persistDraftNow();
  };

  const renderScenesToVideoPipeline = async (signal: AbortSignal): Promise<void> => {
    const validScenes = scenesState.filter((s) => s.narrationText.trim().length > 0);
    if (!validScenes.length) {
      throw new Error('Add narration text to at least one scene before rendering.');
    }

    const visualMode = getSelectedVisualMode();
    const isCartoonMode = visualMode === 'cartoon-story' || visualMode === 'cartoon-dialogue';
    const activeStyle =
      comboboxHandle?.getSelectedOption().id === CUSTOM_STYLE_ID
        ? customStyleInput?.value.trim() || ''
        : selectedStylePrompt;
    const voice = voiceSel?.value || 'Puck';
    const voice2 = voice2Sel?.value || 'Kore';
    const model = modelSel?.value || MODELS[0].id;
    const speechSpeed = Number(speechSpeedSel?.value || '1');
    const aspect = (aspectSel?.value || '9:16') as VideoAspect;
    const moodVal = musicMoodSel?.value || 'uplifting';
    const musicVol = Number(musicVolSel?.value ?? '0.4');
    const sfxVol = Number(sfxVolSel?.value ?? '0.75');
    const showLt = showLowerThirdsChk ? showLowerThirdsChk.checked : true;
    const showCap = showCaptionsChk ? showCaptionsChk.checked : true;
    const kineticCap = kineticCaptionsChk ? kineticCaptionsChk.checked : true;
    const showIntro = showIntroCardChk ? showIntroCardChk.checked : true;
    const showOutro = showOutroCardChk ? showOutroCardChk.checked : true;
    const forcedTrans = transitionModeSel?.value || '__auto__';

    setStepState('voice', 'active', 'Synthesizing…');
    if (renderProgress) {
      renderProgress.hidden = false;
      renderProgress.value = 30;
    }
    announceMilestone(
      visualMode === 'cartoon-dialogue'
        ? `Step 3 of 5: Generating dual Host (${voice}) & Companion (${voice2}) cartoon voices for ${validScenes.length} scenes…`
        : `Step 3 of 5: Generating expressive voiceover for all ${validScenes.length} scenes…`
    );

    const token = await user.getIdToken();
    let perSceneAudio: Array<{ pcmBytes: Uint8Array; sampleRate: number }>;
    try {
      perSceneAudio = await synthesizeAllScenesSingleBatch({
        scenes: validScenes,
        token,
        byokKey: hooks.getByokKey(),
        useByok: hooks.isByokActive(),
        model,
        voice,
        voice2,
        visualMode,
        style: activeStyle,
        signal,
        onBatchProgress: (info) => {
          const voiceProgress = 30 + Math.round((info.pct / 100) * 19);
          if (renderProgress) renderProgress.value = voiceProgress;

          if (info.phase === 'retrying') {
            setStepState('voice', 'active', 'Retrying…');
            announceMilestone(
              `Step 3 of 5: Voice server busy, retrying audio generation (${info.detail || 'reconnecting'})…`
            );
          } else if (info.phase === 'decomposing') {
            setStepState('voice', 'active', 'Scene fallback');
            announceMilestone(
              `Step 3 of 5: Decomposing audio batch into individual scenes for robust error recovery…`
            );
          } else {
            const badgeText =
              info.totalBatches > 1
                ? `${info.completedBatches}/${info.totalBatches} batches (${info.completedScenes}/${info.totalScenes})`
                : `${info.completedScenes}/${info.totalScenes} scenes`;
            setStepState('voice', 'active', badgeText);
            if (info.totalBatches > 1) {
              announceMilestone(
                `Step 3 of 5: Voiceover in progress (${info.completedScenes} of ${info.totalScenes} scenes generated, ${voiceProgress}%)…`
              );
            } else {
              announceMilestone(
                `Step 3 of 5: Generating voiceover for ${info.totalScenes} scenes (${voiceProgress}%)…`
              );
            }
          }
        },
      });
      setStepState('voice', 'done', `${validScenes.length} scenes synced`);
    } catch (err) {
      setStepState('voice', 'error', 'Stopped');
      const rawMsg = err instanceof Error ? err.message : 'Voiceover synthesis failed.';
      throw new Error(rawMsg.startsWith('Step ') ? rawMsg : `Step 3 (Voiceover): ${rawMsg}`);
    }

    if (signal.aborted) {
      setStepState('mix', 'error', 'Stopped');
      throw new Error('Video build cancelled.');
    }

    setStepState('mix', 'active', 'Mastering…');
    if (renderProgress) renderProgress.value = 50;
    announceMilestone('Step 4 of 5: Mastering broadcast EQ, sound effects & auto-ducked background music…');

    let mixed: Awaited<ReturnType<typeof mixAutomationAudio>>;
    try {
      const sceneAudios = validScenes.map((scItem, i) => {
        const chosenCand = scItem.candidates[scItem.selectedCandidateIdx];
        const extraImgCands = scItem.candidates.filter((c) => c.type === 'image' && c !== chosenCand);
        const audioItem = perSceneAudio[i] || { pcmBytes: createSilentPcm(24000, 1.0), sampleRate: 24000 };
        return {
          pcmBytes: audioItem.pcmBytes,
          sampleRate: audioItem.sampleRate,
          pauseAfterSec: i === validScenes.length - 1 ? 0.6 : 0.42,
          sfxCue: scItem.sfxCue,
          hasCallout: showLt && scItem.calloutText.trim().length > 0,
          hasSecondaryCutaway: !isCartoonMode && extraImgCands.length > 0,
          hasSpeakerSwitch:
            visualMode === 'cartoon-dialogue' && i > 0 && validScenes[i - 1].speakerRole !== scItem.speakerRole,
        };
      });

      const useCustomBuf =
        moodVal === '__custom_upload__' || moodVal === '__stock_cc0__' ? customAudioBuffer : null;
      const effectiveMood: MusicMood =
        moodVal === '__custom_upload__' || moodVal === '__stock_cc0__'
          ? useCustomBuf
            ? 'documentary'
            : 'none'
          : (moodVal as MusicMood);

      mixed = await mixAutomationAudio({
        scenes: sceneAudios,
        musicMood: effectiveMood,
        musicVolume: musicVol,
        sfxVolume: sfxVol,
        speechSpeed,
        outroPadSec: showOutro ? 2.2 : 1.0,
        customMusicBuffer: useCustomBuf,
      });
      setStepState('mix', 'done', `${Math.round(mixed.totalDurationSec)}s Mix`);
    } catch (err) {
      setStepState('mix', 'error', 'Stopped');
      const rawMsg = err instanceof Error ? err.message : 'Audio mastering failed.';
      throw new Error(rawMsg.startsWith('Step ') ? rawMsg : `Step 4 (Audio Mix): ${rawMsg}`);
    }

    if (signal.aborted) {
      setStepState('render', 'error', 'Stopped');
      throw new Error('Video build cancelled.');
    }

    const activeEffectiveMood: MusicMood =
      moodVal === '__custom_upload__' || moodVal === '__stock_cc0__'
        ? customAudioBuffer
          ? 'documentary'
          : 'none'
        : (moodVal as MusicMood);

    let videoClipsUsed = 0;
    const renderScenesPayload: AutoRenderScene[] = validScenes.map((sc, idx) => {
      const tm = mixed.timeline[idx];
      const chosen = sc.candidates[sc.selectedCandidateIdx];
      const imageCandidates = sc.candidates.filter((c) => c.type === 'image');
      const secondaryCand =
        imageCandidates.find((c) => c !== chosen) || (imageCandidates.length > 1 ? imageCandidates[1] : null);
      const isChosenVideo = !isCartoonMode && chosen?.type === 'video';
      if (isChosenVideo) videoClipsUsed++;

      return {
        id: sc.id,
        sceneTitle: sc.sceneTitle,
        calloutText: sc.calloutText,
        narrationText: sc.narrationText,
        startSec: tm.startSec,
        endSec: tm.endSec,
        speechStartSec: tm.speechStartSec,
        speechEndSec: tm.speechEndSec,
        transition: forcedTrans !== '__auto__' ? (forcedTrans as SceneTransition) : sc.transition,
        motion: sc.motion,
        sfxCue: sc.sfxCue,
        videoSourceUrl: isChosenVideo ? chosen.proxyMediaUrl : undefined,
        imageSourceUrl:
          chosen?.type === 'image'
            ? chosen.proxyMediaUrl
            : chosen?.proxyThumbUrl || imageCandidates[0]?.proxyMediaUrl || undefined,
        secondaryImageSourceUrl: secondaryCand?.proxyMediaUrl || undefined,
        visualAltHint: chosen?.altText || sc.visualAltHint,
        speakerRole: sc.speakerRole || 'host',
        cameraShot: sc.cameraShot || (visualMode === 'cartoon-dialogue' ? 'two-shot' : 'medium'),
        characterMood: sc.characterMood || 'curious',
        companionMood: sc.companionMood || 'excited',
        settingTheme: sc.settingTheme || 'studio',
        propIcon: sc.propIcon || 'lightbulb',
      };
    });

    lastSubtitleSegments = renderScenesPayload.map((s) => ({
      text: s.narrationText,
      startSec: s.speechStartSec,
      endSec: s.speechEndSec,
    }));

    setStepState('render', 'active', '0%');
    let lastMilestone = -1;
    let rendered;
    try {
      rendered = await renderAutomatedDocumentaryVideo({
        title: ytTitleInput?.value.trim() || topicInput?.value.trim() || 'Voice Studio Video',
        aspect,
        visualMode,
        scenes: renderScenesPayload,
        audioBuffer: mixed.buffer,
        showCaptions: showCap,
        kineticCaptions: kineticCap,
        showLowerThirds: showLt,
        showIntroTitle: showIntro,
        showOutroCard: showOutro,
        signal,
        onProgress: (pct, label) => {
          const totalPct = 55 + Math.round(pct * 0.45);
          if (renderProgress) renderProgress.value = totalPct;
          setStepState('render', 'active', `${pct}%`);
          const bucket = Math.floor(pct / 25);
          if (bucket !== lastMilestone) {
            lastMilestone = bucket;
            announceMilestone(`Step 5 of 5: ${label}`);
          }
        },
      });
    } catch (err) {
      setStepState('render', 'error', 'Stopped');
      const rawMsg = err instanceof Error ? err.message : 'MP4 rendering failed.';
      throw new Error(rawMsg.startsWith('Step ') ? rawMsg : `Step 5 (MP4 Render): ${rawMsg}`);
    }

    setStepState('render', 'done', `${rendered.ext.toUpperCase()} Ready`);
    lastVideoBlob = rendered.blob;
    lastVideoExt = rendered.ext;
    lastAudioBlob = mixed.wavBlob;

    activeVideoUrl = URL.createObjectURL(rendered.blob);
    activeAudioUrl = URL.createObjectURL(mixed.wavBlob);

    if (previewVideo) previewVideo.src = activeVideoUrl;
    if (previewAudio) previewAudio.src = activeAudioUrl;

    // Generate matching HD YouTube Thumbnail (.PNG)
    const docTitle = ytTitleInput?.value.trim() || topicInput?.value.trim() || 'Voice Studio Documentary';
    let thumbBgUrl: string | undefined;
    for (const sc of validScenes) {
      const c = sc.candidates[sc.selectedCandidateIdx];
      if (c?.type === 'image') {
        thumbBgUrl = c.proxyMediaUrl;
        break;
      }
      const firstImg = sc.candidates.find((cand) => cand.type === 'image');
      if (firstImg) {
        thumbBgUrl = firstImg.proxyMediaUrl;
        break;
      }
      if (c?.proxyThumbUrl) {
        thumbBgUrl = c.proxyThumbUrl;
        break;
      }
    }

    try {
      lastThumbBlob = await renderYouTubeThumbnailBlob({
        title: docTitle,
        calloutText: validScenes[0]?.calloutText || '',
        imageUrl: thumbBgUrl,
        aspect,
        visualMode,
        characterMood: validScenes[0]?.characterMood,
        settingTheme: validScenes[0]?.settingTheme,
        propIcon: validScenes[0]?.propIcon,
      });
      activeThumbUrl = URL.createObjectURL(lastThumbBlob);
      if (thumbPreview) thumbPreview.src = activeThumbUrl;
      if (thumbBox) thumbBox.hidden = false;
    } catch {
      lastThumbBlob = null;
      if (thumbBox) thumbBox.hidden = true;
    }

    if (ytDescTextarea) {
      const baseDesc = ytDescTextarea.value.split('\n\n--- Chapters & Credits ---')[0].trim();
      const chaptersLines = renderScenesPayload.map((sc, idx) => {
        const m = Math.floor(sc.startSec / 60);
        const sec = Math.floor(sc.startSec % 60);
        const stamp = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
        return `${stamp} ${idx + 1}. ${sc.sceneTitle}`;
      });
      const creditsLines = validScenes
        .map((sc, idx) => {
          const c = sc.candidates[sc.selectedCandidateIdx];
          return c
            ? `Scene ${idx + 1}: "${c.title}" by ${c.author} (${c.license}) via ${c.source} - ${c.sourceUrl}`
            : '';
        })
        .filter(Boolean);
      if (selectedStockAudio) {
        creditsLines.push(
          `Music: "${selectedStockAudio.title}" by ${selectedStockAudio.author} (${selectedStockAudio.license}) - ${selectedStockAudio.sourceUrl}`
        );
      } else if (activeEffectiveMood !== 'none') {
        creditsLines.push('Music & SFX: Original royalty-free procedural soundtrack generated in Voice Studio');
      }
      ytDescTextarea.value = [
        baseDesc,
        '--- Chapters & Credits ---',
        'Chapters:',
        ...chaptersLines,
        '',
        'Visual & Audio Credits:',
        ...creditsLines,
      ]
        .filter(Boolean)
        .join('\n');
    }

    // Factual YouTube Readiness & Deliverable Verification List
    if (qualityChecklist) {
      const matchedVisualCount = validScenes.filter((s) => s.candidates.length > 0).length;
      const audioSummary = selectedStockAudio
        ? `CC0 background track ("${selectedStockAudio.title}")`
        : moodVal === '__custom_upload__' && customAudioBuffer
          ? 'Custom uploaded background track'
          : activeEffectiveMood === 'none'
            ? 'Original voice + procedural SFX (0% Content ID risk)'
            : 'Original voice + procedural soundtrack & SFX (0% Content ID risk)';
      const modeSummary =
        visualMode === 'cartoon-dialogue'
          ? '2-Character Cartoon Dialogue (Dual Voices + 2.5D Camera)'
          : visualMode === 'cartoon-story'
            ? 'Animated 2.5D Cartoon Story (Lip-Sync)'
            : 'Visual Documentary';
      const summaryLines = [
        `Format & Pacing: ${aspect} ${rendered.ext.toUpperCase()} · ${modeSummary} · ${Math.round(mixed.totalDurationSec)}s (${rendered.engine === 'webcodecs-mp4' ? 'WebCodecs MP4' : 'Browser Recorder'}) at ${speechSpeed}× speech speed`,
        isCartoonMode
          ? `Visuals & YPP Safety: Original 2.5D animated worlds, multi-shot camera framing (Wide/Medium/Close-Up) & lip-sync across ${validScenes.length} scenes`
          : `Visual Matching: ${matchedVisualCount}/${validScenes.length} scenes matched to copyright-free stock (${videoClipsUsed} moving video clip${videoClipsUsed === 1 ? '' : 's'})`,
        `Audio & Licensing: ${audioSummary}, auto-ducked & broadcast normalized`,
        `YouTube Pack Ready: ${showCap ? (kineticCap ? 'Kinetic highlighted captions + ' : 'Burned-in captions + ') : ''}.SRT/.VTT files, ${lastThumbBlob ? 'HD .PNG thumbnail, ' : ''}${showOutro ? 'closing Subscribe & Credits outro, ' : ''}timestamps & credits ready`,
      ];
      qualityChecklist.innerHTML = summaryLines.map((line) => `<li>${esc(line)}</li>`).join('');
    }

    persistDraftNow();

    if (outputCard) {
      outputCard.hidden = false;
      outputCard.scrollIntoView({ block: 'nearest' });
    }
    if (chimeEnabledChk?.checked) {
      playCompletionChime('done');
    }
    announceMilestone(
      `Complete! Rendered ${Math.round(mixed.totalDurationSec)}s ${rendered.ext.toUpperCase()} documentary (${rendered.engine === 'webcodecs-mp4' ? 'Fast WebCodecs MP4' : 'Browser Recorder'}). Ready to preview or download.`
    );
  };

  oneClickBuildBtn?.addEventListener('click', async () => {
    if (isBusy) return;
    if (planErr) planErr.textContent = '';
    if (planStatus) planStatus.textContent = '';
    if (renderErr) renderErr.textContent = '';
    if (!validateInputBeforeBuild()) return;

    if (outputCard) outputCard.hidden = true;
    revokeOutputs();
    resetPipelineSteps();

    activeRenderAbort = new AbortController();
    const signal = activeRenderAbort.signal;
    setBusyState(true);

    try {
      await runStoryboardAndStockPipeline(signal, true);
      await renderScenesToVideoPipeline(signal);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Automated build failed.';
      if (renderErr) renderErr.textContent = errMsg;
      if (planErr && stepEls.plan?.dataset.state === 'error') planErr.textContent = errMsg;
      announceMilestone(`Build stopped — ${errMsg}`);
      if (!signal.aborted && chimeEnabledChk?.checked) {
        playCompletionChime('error');
      }
    } finally {
      activeRenderAbort = null;
      setBusyState(false);
      if (renderProgress) renderProgress.hidden = true;
    }
  });

  planBtn?.addEventListener('click', async () => {
    if (isBusy) return;
    if (planErr) planErr.textContent = '';
    if (planStatus) planStatus.textContent = '';
    if (renderErr) renderErr.textContent = '';
    if (!validateInputBeforeBuild()) return;

    resetPipelineSteps();
    activeRenderAbort = new AbortController();
    const signal = activeRenderAbort.signal;
    setBusyState(true);

    try {
      await runStoryboardAndStockPipeline(signal, false);
      if (advancedScenesDetails) advancedScenesDetails.open = true;
      const doneMsg = `Storyboard & visuals ready (${scenesState.length} scenes). Inspect scenes below or click Re-Render Edited Scenes to build MP4.`;
      if (planStatus) planStatus.textContent = doneMsg;
      announceMilestone(doneMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Storyboard creation failed.';
      if (planErr) planErr.textContent = msg;
      if (renderErr) renderErr.textContent = msg;
    } finally {
      activeRenderAbort = null;
      setBusyState(false);
      if (renderProgress) renderProgress.hidden = true;
    }
  });

  splitLocalBtn?.addEventListener('click', async () => {
    if (isBusy) return;
    const raw = (scriptInput?.value || '').trim();
    if (planErr) planErr.textContent = '';
    if (renderErr) renderErr.textContent = '';
    if (raw.length < 20) {
      if (planErr) planErr.textContent = 'Paste at least 20 characters of your script first.';
      scriptInput?.focus();
      return;
    }

    resetPipelineSteps();
    setStepState('plan', 'active', 'Splitting…');
    const paras = raw
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p.length > 5);
    const pieces =
      paras.length >= 2
        ? paras
        : raw.split(/(?<=[.!?۔])\s+/).reduce<string[]>((acc, s) => {
            if (!acc.length || acc[acc.length - 1].length > 180) acc.push(s);
            else acc[acc.length - 1] += ` ${s}`;
            return acc;
          }, []);

    const forcedTrans = transitionModeSel?.value || '__auto__';
    const vm = getSelectedVisualMode();
    scenesState = pieces.slice(0, maxAllowedScenes).map((text, idx) => ({
      id: makeSceneId(),
      sceneTitle: `Chapter ${idx + 1}`,
      calloutText: '',
      narrationText: text,
      visualQuery: topicInput?.value.trim() || 'education documentary nature science',
      visualAltHint: `Visual background for Chapter ${idx + 1}`,
      transition: (forcedTrans !== '__auto__' ? forcedTrans : 'crossfade') as SceneTransition,
      motion: idx % 2 === 0 ? 'zoom-in' : 'pan-right',
      sfxCue: idx === 0 ? 'chime' : vm !== 'documentary' ? 'pop' : 'whoosh',
      speakerRole: vm === 'cartoon-dialogue' && idx % 2 === 1 ? 'companion' : 'host',
      cameraShot: vm === 'cartoon-dialogue' ? (idx === 0 ? 'two-shot' : idx % 3 === 1 ? 'close-up' : 'medium') : 'medium',
      characterMood: 'curious',
      companionMood: 'excited',
      settingTheme: 'studio',
      propIcon: 'lightbulb',
      candidates: [],
      selectedCandidateIdx: 0,
      searching: true,
    }));

    setStepState('plan', 'done', `${scenesState.length} scenes`);
    setStepState('media', 'active', 'Searching…');
    renderScenes();
    if (advancedScenesDetails) advancedScenesDetails.open = true;
    announceMilestone(`Split script into ${scenesState.length} scenes and matching copyright-safe visuals…`);
    await Promise.all(scenesState.map((s) => searchStockForScene(s.id, s.visualQuery)));
    setStepState('media', 'done', 'Matched');
    persistDraftNow();
    const msg = `Ready: ${scenesState.length} scenes loaded with copyright-safe visuals. Click Re-Render Edited Scenes to MP4 below.`;
    if (planStatus) planStatus.textContent = msg;
    announceMilestone(msg);
  });

  addSceneBtn?.addEventListener('click', () => {
    if (scenesState.length >= 20) return;
    const vm = getSelectedVisualMode();
    const nextIdx = scenesState.length;
    scenesState.push({
      id: makeSceneId(),
      sceneTitle: `Scene ${nextIdx + 1}`,
      calloutText: '',
      narrationText: '',
      visualQuery: 'documentary background light',
      visualAltHint: 'Additional scene visual',
      transition: 'crossfade',
      motion: 'zoom-in',
      sfxCue: vm !== 'documentary' ? 'pop' : 'whoosh',
      speakerRole: vm === 'cartoon-dialogue' && nextIdx % 2 === 1 ? 'companion' : 'host',
      cameraShot: vm === 'cartoon-dialogue' ? 'medium' : 'wide',
      characterMood: 'curious',
      companionMood: 'excited',
      settingTheme: 'studio',
      propIcon: 'lightbulb',
      candidates: [],
      selectedCandidateIdx: 0,
      searching: false,
    });
    renderScenes();
    scheduleDraftSave();
    announceMilestone(`Added Scene ${scenesState.length}.`);
  });

  cancelVideoBtn?.addEventListener('click', () => {
    activeRenderAbort?.abort();
  });

  buildVideoBtn?.addEventListener('click', async () => {
    if (isBusy || !scenesState.length) return;
    const emptyScenes = scenesState.filter((s) => !s.narrationText.trim());
    if (emptyScenes.length === scenesState.length) {
      if (renderErr) renderErr.textContent = 'Add narration text to at least one scene before building video.';
      return;
    }

    if (renderErr) renderErr.textContent = '';
    if (outputCard) outputCard.hidden = true;
    revokeOutputs();
    setStepState('voice', 'pending', 'Waiting');
    setStepState('mix', 'pending', 'Waiting');
    setStepState('render', 'pending', 'Waiting');

    activeRenderAbort = new AbortController();
    const signal = activeRenderAbort.signal;
    setBusyState(true);

    try {
      await renderScenesToVideoPipeline(signal);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Video rendering failed.';
      if (renderErr) renderErr.textContent = errMsg;
      announceMilestone(`Build stopped — ${errMsg}`);
      if (!signal.aborted && chimeEnabledChk?.checked) {
        playCompletionChime('error');
      }
    } finally {
      activeRenderAbort = null;
      setBusyState(false);
      if (renderProgress) renderProgress.hidden = true;
    }
  });

  const triggerDownload = (blob: Blob | null, filename: string) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const slugTitle = () =>
    (ytTitleInput?.value.trim() || 'voice-studio-documentary')
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'voice-studio-documentary';

  dlVideoBtn?.addEventListener('click', () => triggerDownload(lastVideoBlob, `${slugTitle()}.${lastVideoExt}`));
  dlThumbBtn?.addEventListener('click', () => triggerDownload(lastThumbBlob, `${slugTitle()}-thumbnail.png`));
  dlAudioBtn?.addEventListener('click', () => triggerDownload(lastAudioBlob, `${slugTitle()}-mixed.wav`));
  dlSrtBtn?.addEventListener('click', () => {
    const srt = formatSubtitles(lastSubtitleSegments, 'srt');
    triggerDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${slugTitle()}.srt`);
  });
  dlVttBtn?.addEventListener('click', () => {
    const vtt = formatSubtitles(lastSubtitleSegments, 'vtt');
    triggerDownload(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }), `${slugTitle()}.vtt`);
  });

  copyYtPackBtn?.addEventListener('click', async () => {
    const pack = `Title:\n${ytTitleInput?.value.trim() || ''}\n\nDescription:\n${ytDescTextarea?.value.trim() || ''}`;
    try {
      await navigator.clipboard.writeText(pack);
      announceMilestone('Copied YouTube Title, Chapters & Credits to clipboard.');
    } catch {
      announceMilestone('Select and copy the title and description fields above.');
    }
  });

  activeUnmount = () => {
    if (draftSaveTimer) window.clearTimeout(draftSaveTimer);
    activeRenderAbort?.abort();
    previewAudioEl?.pause();
    comboboxHandle?.destroy();
    revokeOutputs();
  };
}

export function unmountVideoAutomation(): void {
  activeUnmount?.();
  activeUnmount = null;
}
