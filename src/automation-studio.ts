import type { User } from 'firebase/auth';
import {
  decodeAudioBlob,
  decodeCustomAudioFile,
  mixAutomationAudio,
  type MusicMood,
  type SfxCue,
} from './audio-fx';
import {
  renderAutomatedDocumentaryVideo,
  type AutoRenderScene,
  type SceneMotion,
  type SceneTransition,
} from './auto-video-render';
import {
  CUSTOM_STYLE_ID,
  SPEAKING_STYLES,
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
  candidates: StockCandidate[];
  selectedCandidateIdx: number;
  searching: boolean;
}

export interface AutomationMountHooks {
  getCurrentUser: () => User | null;
  isByokActive: () => boolean;
  getByokKey: () => string;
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

async function fetchDirectByokStoryboard(opts: {
  apiKey: string;
  mode: 'topic' | 'script';
  topic: string;
  scriptText: string;
  targetLang: string;
  sceneCount: number;
  styleHint: string;
}) {
  const sys = [
    'You are a world-class YouTube documentary director, scriptwriter, and visual editor.',
    'CRITICAL RULE — STRICT TOPIC FIDELITY: Stay 100% faithful to the user\'s exact topic, premise, script, facts, and angle. Never drift off-topic or pad with generic filler.',
    'Create original, authentic, non-repetitive educational/documentary video storyboards compliant with YouTube monetization policies.',
    'For every scene return: sceneTitle, calloutText (2-6 razor-sharp words highlighting the key stat/year/term shown on screen), narrationText (clean spoken text, zero markdown or asterisks), visualQuery (2-5 concrete English stock photo keywords), visualAltHint (descriptive alt text for blind creators), transition (crossfade|slide-left|slide-right|zoom-reveal|dip-black), motion (zoom-in|zoom-out|pan-left|pan-right), sfxCue (whoosh|chime|impact|riser|none).',
  ].join('\n');

  const langRule =
    opts.targetLang === 'Auto'
      ? 'Match the language of the input strictly (Urdu Nastaliq script for Urdu input, English for English input).'
      : `Write scene narrationText, sceneTitle, calloutText, videoTitle, and youtubeDescription in ${opts.targetLang}. Keep visualQuery strictly in English.`;

  const prompt =
    opts.mode === 'script'
      ? `Split and structure ONLY this user script into ${opts.sceneCount} fast-paced documentary scenes while preserving the user's exact facts and argument. Style: ${opts.styleHint}. ${langRule}\n\nScript:\n${opts.scriptText}`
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
          ],
        },
      },
    },
    required: ['videoTitle', 'youtubeDescription', 'suggestedStyle', 'suggestedMusicMood', 'scenes'],
  };

  const candidates = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];
  let res: Response | null = null;
  let raw = '';
  for (const m of candidates) {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': opts.apiKey,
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
    raw = await res.text();
    if (res.ok || res.status !== 404) break;
  }

  if (!res || !res.ok) {
    let msg = `Gemini API error (${res?.status || 500}).`;
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string } };
      if (parsed.error?.message) msg = parsed.error.message;
    } catch {
      // Ignore
    }
    throw new Error(msg);
  }

  const parsed = JSON.parse(raw) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const jsonText = (parsed.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  return JSON.parse(jsonText) as {
    videoTitle: string;
    youtubeDescription: string;
    suggestedStyle: string;
    suggestedMusicMood: string;
    scenes: Array<Record<string, string>>;
  };
}

async function synthesizeSceneVoice(opts: {
  token: string;
  byokKey: string;
  useByok: boolean;
  model: string;
  voice: string;
  style: string;
  text: string;
}): Promise<{ pcm: Uint8Array; sampleRate: number }> {
  if (opts.useByok && opts.byokKey) {
    const models = getModelFallbackOrder(opts.model);
    let lastErr = 'TTS failed';
    for (const m of models) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': opts.byokKey,
        },
        body: JSON.stringify(buildBody(m, opts.voice, opts.style, opts.text)),
      });
      if (res.status === 404) continue;
      const bodyText = await res.text();
      if (!res.ok) {
        lastErr = `Gemini TTS error (${res.status}).`;
        try {
          const p = JSON.parse(bodyText) as { error?: { message?: string } };
          if (p.error?.message) lastErr = p.error.message;
        } catch {
          // Ignore
        }
        throw new Error(lastErr);
      }
      const parsed = JSON.parse(bodyText) as {
        candidates?: Array<{ content?: { parts?: Array<{ inlineData?: InlineAudioData }> } }>;
      };
      const inline = (parsed.candidates?.[0]?.content?.parts || [])
        .map((p) => p.inlineData)
        .find((d) => d && d.data);
      if (!inline) throw new Error('Speech model returned no audio for scene.');
      const dec = toPcm(inline);
      return { pcm: dec.pcm, sampleRate: dec.rate };
    }
    throw new Error(lastErr);
  }

  const res = await fetch('/api/tts', {
    method: 'POST',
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
  const data = (await res.json()) as { audio?: InlineAudioData; error?: string };
  if (!res.ok || !data.audio) {
    throw new Error(data.error || `Speech generation failed (${res.status}).`);
  }
  const dec = toPcm(data.audio);
  return { pcm: dec.pcm, sampleRate: dec.rate };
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
  const modeSel = document.getElementById('autoInputMode') as HTMLSelectElement | null;
  const topicWrap = document.getElementById('autoTopicWrap');
  const scriptWrap = document.getElementById('autoScriptWrap');
  const topicInput = document.getElementById('autoTopicInput') as HTMLInputElement | null;
  const scriptInput = document.getElementById('autoScriptInput') as HTMLTextAreaElement | null;
  const langSel = document.getElementById('autoLangSelect') as HTMLSelectElement | null;
  const sceneCountSel = document.getElementById('autoSceneCount') as HTMLSelectElement | null;
  const voiceSel = document.getElementById('autoVoiceSelect') as HTMLSelectElement | null;
  const modelSel = document.getElementById('autoModelSelect') as HTMLSelectElement | null;
  const styleMount = document.getElementById('autoStyleComboboxMount');
  const customStyleWrap = document.getElementById('autoCustomStyleWrap');
  const customStyleInput = document.getElementById('autoCustomStyleInput') as HTMLInputElement | null;

  const planBtn = document.getElementById('autoPlanBtn') as HTMLButtonElement | null;
  const splitLocalBtn = document.getElementById('autoSplitLocalBtn') as HTMLButtonElement | null;
  const planStatus = document.getElementById('autoPlanStatus');
  const planErr = document.getElementById('autoPlanErr');

  const scenesContainer = document.getElementById('autoScenesList');
  const addSceneBtn = document.getElementById('autoAddSceneBtn') as HTMLButtonElement | null;
  const storyboardSection = document.getElementById('autoStoryboardCard');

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

  const aspectSel = document.getElementById('autoAspectSelect') as HTMLSelectElement | null;
  const showCaptionsChk = document.getElementById('autoShowCaptions') as HTMLInputElement | null;
  const showLowerThirdsChk = document.getElementById('autoShowLowerThirds') as HTMLInputElement | null;

  const buildVideoBtn = document.getElementById('autoBuildVideoBtn') as HTMLButtonElement | null;
  const cancelVideoBtn = document.getElementById('autoCancelVideoBtn') as HTMLButtonElement | null;
  const renderProgress = document.getElementById('autoRenderProgress') as HTMLProgressElement | null;
  const renderStatus = document.getElementById('autoRenderStatus');
  const renderErr = document.getElementById('autoRenderErr');

  const outputCard = document.getElementById('autoOutputCard');
  const previewVideo = document.getElementById('autoPreviewVideo') as HTMLVideoElement | null;
  const previewAudio = document.getElementById('autoPreviewAudio') as HTMLAudioElement | null;
  const dlVideoBtn = document.getElementById('autoDlVideoBtn') as HTMLButtonElement | null;
  const dlAudioBtn = document.getElementById('autoDlAudioBtn') as HTMLButtonElement | null;
  const dlSrtBtn = document.getElementById('autoDlSrtBtn') as HTMLButtonElement | null;
  const dlVttBtn = document.getElementById('autoDlVttBtn') as HTMLButtonElement | null;
  const ytTitleInput = document.getElementById('autoYtTitle') as HTMLInputElement | null;
  const ytDescTextarea = document.getElementById('autoYtDesc') as HTMLTextAreaElement | null;
  const copyYtPackBtn = document.getElementById('autoCopyYtPackBtn') as HTMLButtonElement | null;

  if (!scenesContainer) return;

  // Populate Voices & Models
  if (voiceSel && !voiceSel.options.length) {
    VOICES.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      voiceSel.appendChild(opt);
    });
    voiceSel.value = 'Charon';
  }
  if (modelSel && !modelSel.options.length) {
    MODELS.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      modelSel.appendChild(opt);
    });
  }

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
      },
      onAnnounce: (msg) => {
        if (planStatus) planStatus.textContent = msg;
      },
    });
  }

  let scenesState: AutomationSceneState[] = [];
  let maxAllowedScenes = 8;
  let customAudioBuffer: AudioBuffer | null = null;
  let selectedStockAudio: StockCandidate | null = null;
  let activeVideoUrl = '';
  let activeAudioUrl = '';
  let lastVideoBlob: Blob | null = null;
  let lastVideoExt: 'mp4' | 'webm' = 'mp4';
  let lastAudioBlob: Blob | null = null;
  let lastSubtitleSegments: SubtitleSegment[] = [];
  let activeRenderAbort: AbortController | null = null;
  let previewAudioEl: HTMLAudioElement | null = null;

  const revokeOutputs = () => {
    if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    activeVideoUrl = '';
    activeAudioUrl = '';
  };

  const announceMilestone = (msg: string) => {
    if (renderStatus) renderStatus.textContent = msg;
  };

  const refreshQuota = async () => {
    if (!quotaTextEl) return;
    if (hooks.isByokActive()) {
      quotaTextEl.textContent = 'Unlimited Mode active (using your browser-saved Gemini API key).';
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
      if (!data.allowVideoAutomation) {
        quotaTextEl.textContent = 'Video Automation is currently paused by the site administrator.';
      } else {
        quotaTextEl.textContent = `Free automated documentaries remaining today: ${data.remainingVideos} of ${data.limitVideos} (or use your own Gemini API key in Speech Studio for unlimited).`;
      }
    } catch {
      quotaTextEl.textContent = 'Ready to plan and render automated documentaries.';
    }
  };

  await refreshQuota();

  const searchStockForScene = async (sceneId: string, query: string) => {
    const target = scenesState.find((s) => s.id === sceneId);
    if (!target || query.trim().length < 2) return;
    target.searching = true;
    renderScenes();
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/stock-search?type=image&q=${encodeURIComponent(query.trim())}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { items?: StockCandidate[] };
        const sc = scenesState.find((s) => s.id === sceneId);
        if (sc) {
          sc.candidates = Array.isArray(data.items) ? data.items : [];
          sc.selectedCandidateIdx = 0;
          sc.searching = false;
          renderScenes();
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
    if (storyboardSection) storyboardSection.hidden = scenesState.length === 0;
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
                aria-label="Visual ${cIdx + 1}: ${esc(c.altText)} from ${esc(c.source)} (${esc(c.license)})"
              >
                <img src="${esc(c.proxyThumbUrl)}" alt="" width="120" height="68" loading="lazy">
                <span class="auto-cand-meta">${esc(c.source)} · ${esc(c.license)}</span>
              </button>`
              )
              .join('')}
          </div>`
        : `<p class="hint">${sc.searching ? 'Searching Wikimedia Commons, NASA, and Openverse…' : 'Search keywords below to load free copyright-safe visuals, or use the clean documentary gradient backdrop.'}</p>`;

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
            <p class="hint"><strong>Source &amp; License:</strong> ${selectedCand ? `${esc(selectedCand.source)} (${esc(selectedCand.license)} · ${esc(selectedCand.author)})` : 'Built-in Voice Studio Gradient'}</p>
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
                  <option value="chime" ${sc.sfxCue === 'chime' ? 'selected' : ''}>Warm Chime</option>
                  <option value="impact" ${sc.sfxCue === 'impact' ? 'selected' : ''}>Cinematic Hit</option>
                  <option value="riser" ${sc.sfxCue === 'riser' ? 'selected' : ''}>Suspense Riser</option>
                  <option value="none" ${sc.sfxCue === 'none' ? 'selected' : ''}>No SFX</option>
                </select>
              </div>
            </div>

            <div class="auto-search-row">
              <div style="flex:1 1 220px">
                <label for="sc-vq-${sc.id}">Stock visual search keywords (English)</label>
                <input id="sc-vq-${sc.id}" type="text" maxlength="120" data-field="visualQuery" value="${esc(sc.visualQuery)}">
              </div>
              <button type="button" class="sec" data-action="search-visuals" aria-label="Search free stock photos for Scene ${idx + 1}">Find Photos</button>
            </div>
            ${candButtonsHtml}
          </div>
        </div>
      `;

      // Bind inputs & actions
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
          announceMilestone(`Moved Scene ${idx + 1} up to position ${idx}.`);
        } else if (action === 'move-down' && idx < scenesState.length - 1) {
          const tmp = scenesState[idx + 1];
          scenesState[idx + 1] = scenesState[idx];
          scenesState[idx] = tmp;
          renderScenes();
          announceMilestone(`Moved Scene ${idx + 1} down to position ${idx + 2}.`);
        } else if (action === 'remove-scene' && scenesState.length > 1) {
          scenesState.splice(idx, 1);
          renderScenes();
          announceMilestone(`Removed scene. ${scenesState.length} scenes remaining.`);
        } else if (action === 'search-visuals') {
          await searchStockForScene(sc.id, sc.visualQuery);
          announceMilestone(`Updated stock visual options for Scene ${idx + 1}.`);
        } else if (action === 'pick-cand') {
          const candIdx = Number(btn.dataset.candIdx);
          if (Number.isFinite(candIdx) && sc.candidates[candIdx]) {
            sc.selectedCandidateIdx = candIdx;
            renderScenes();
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
            const { pcm, sampleRate } = await synthesizeSceneVoice({
              token,
              byokKey: hooks.getByokKey(),
              useByok: hooks.isByokActive(),
              model: modelSel?.value || MODELS[0].id,
              voice: voiceSel?.value || 'Charon',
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
            if (previewAudioEl) {
              previewAudioEl.pause();
            }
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

  splitLocalBtn?.addEventListener('click', async () => {
    const raw = (scriptInput?.value || '').trim();
    if (planErr) planErr.textContent = '';
    if (raw.length < 20) {
      if (planErr) planErr.textContent = 'Switch Input Mode to "Paste Your Script" and enter at least 20 characters first.';
      return;
    }
    const paras = raw
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p.length > 5);
    const chunks = paras.length >= 2 ? paras : raw.split(/(?<=[.!?۔])\s+/).reduce<string[]>((acc, s) => {
      if (!acc.length || acc[acc.length - 1].length > 180) acc.push(s);
      else acc[acc.length - 1] += ` ${s}`;
      return acc;
    }, []);
    scenesState = chunks.slice(0, maxAllowedScenes).map((text, idx) => ({
      id: makeSceneId(),
      sceneTitle: `Chapter ${idx + 1}`,
      calloutText: '',
      narrationText: text,
      visualQuery: topicInput?.value.trim() || 'education documentary nature science',
      visualAltHint: `Visual background for Chapter ${idx + 1}`,
      transition: 'crossfade',
      motion: idx % 2 === 0 ? 'zoom-in' : 'pan-right',
      sfxCue: idx === 0 ? 'chime' : 'whoosh',
      candidates: [],
      selectedCandidateIdx: 0,
      searching: true,
    }));
    renderScenes();
    if (planStatus) planStatus.textContent = `Split script into ${scenesState.length} scenes and searching free visuals…`;
    await Promise.all(scenesState.map((s) => searchStockForScene(s.id, s.visualQuery)));
    if (planStatus) planStatus.textContent = `Ready: ${scenesState.length} scenes loaded with copyright-safe visuals.`;
  });

  planBtn?.addEventListener('click', async () => {
    if (planErr) planErr.textContent = '';
    if (planStatus) planStatus.textContent = '';
    const mode = modeSel?.value === 'script' ? 'script' : 'topic';
    const topic = topicInput?.value.trim() || '';
    const scriptText = scriptInput?.value.trim() || '';
    if (mode === 'topic' && topic.length < 3) {
      if (planErr) planErr.textContent = 'Enter a documentary topic (at least 3 characters).';
      topicInput?.focus();
      return;
    }
    if (mode === 'script' && scriptText.length < 20) {
      if (planErr) planErr.textContent = 'Paste at least 20 characters of script text.';
      scriptInput?.focus();
      return;
    }

    const activeStyleLabel = comboboxHandle?.getSelectedOption().label || 'Documentary';
    const sceneCount = Number(sceneCountSel?.value) || 6;
    const targetLang = langSel?.value || 'Auto';

    if (planBtn) planBtn.disabled = true;
    if (planStatus) planStatus.textContent = 'Step 1 of 2: Writing documentary script & visual storyboard…';

    try {
      let plan: {
        videoTitle: string;
        youtubeDescription: string;
        suggestedStyle: string;
        suggestedMusicMood: string;
        scenes: Array<Record<string, string>>;
      };

      if (hooks.isByokActive() && hooks.getByokKey()) {
        plan = await fetchDirectByokStoryboard({
          apiKey: hooks.getByokKey(),
          mode,
          topic,
          scriptText,
          targetLang,
          sceneCount,
          styleHint: activeStyleLabel,
        });
      } else {
        const token = await user.getIdToken();
        const res = await fetch('/api/automation-plan', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            mode,
            topic,
            scriptText,
            targetLang,
            sceneCount,
            speakingStyle: activeStyleLabel,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          plan?: typeof plan;
        };
        if (!res.ok || !data.plan) {
          throw new Error(data.error || `Storyboard generation failed (${res.status}).`);
        }
        plan = data.plan;
        await refreshQuota();
      }

      if (ytTitleInput) ytTitleInput.value = plan.videoTitle || topic || 'Documentary Video';
      if (ytDescTextarea) ytDescTextarea.value = plan.youtubeDescription || '';
      if (
        musicMoodSel &&
        ['documentary', 'calm', 'mystery', 'uplifting', 'spiritual', 'dramatic'].includes(plan.suggestedMusicMood)
      ) {
        musicMoodSel.value = plan.suggestedMusicMood;
      }

      scenesState = (plan.scenes || []).map((s, idx) => ({
        id: makeSceneId(),
        sceneTitle: s.sceneTitle || `Scene ${idx + 1}`,
        calloutText: (s.calloutText || '').slice(0, 60),
        narrationText: s.narrationText || '',
        visualQuery: s.visualQuery || 'nature sky science',
        visualAltHint: s.visualAltHint || s.sceneTitle || `Scene ${idx + 1}`,
        transition: (['crossfade', 'slide-left', 'slide-right', 'zoom-reveal', 'dip-black', 'cut'].includes(s.transition)
          ? s.transition
          : 'crossfade') as SceneTransition,
        motion: (['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(s.motion)
          ? s.motion
          : 'zoom-in') as SceneMotion,
        sfxCue: (['whoosh', 'chime', 'impact', 'riser', 'none'].includes(s.sfxCue) ? s.sfxCue : 'whoosh') as SfxCue,
        candidates: [],
        selectedCandidateIdx: 0,
        searching: true,
      }));

      renderScenes();
      if (planStatus) {
        planStatus.textContent = `Step 2 of 2: Searching Wikimedia Commons, NASA & Openverse for ${scenesState.length} scenes…`;
      }
      await Promise.all(scenesState.map((sc) => searchStockForScene(sc.id, sc.visualQuery)));
      if (planStatus) {
        planStatus.textContent = `Storyboard ready with ${scenesState.length} scenes and copyright-safe visuals. Review scenes below and click Build Complete MP4 Video.`;
      }
    } catch (err) {
      if (planErr) planErr.textContent = err instanceof Error ? err.message : 'Storyboard creation failed.';
    } finally {
      if (planBtn) planBtn.disabled = false;
    }
  });

  addSceneBtn?.addEventListener('click', () => {
    if (scenesState.length >= 20) return;
    scenesState.push({
      id: makeSceneId(),
      sceneTitle: `Scene ${scenesState.length + 1}`,
      calloutText: '',
      narrationText: '',
      visualQuery: 'documentary background light',
      visualAltHint: 'Additional scene visual',
      transition: 'crossfade',
      motion: 'zoom-in',
      sfxCue: 'whoosh',
      candidates: [],
      selectedCandidateIdx: 0,
      searching: false,
    });
    renderScenes();
    announceMilestone(`Added Scene ${scenesState.length}.`);
  });

  cancelVideoBtn?.addEventListener('click', () => {
    activeRenderAbort?.abort();
  });

  buildVideoBtn?.addEventListener('click', async () => {
    if (!scenesState.length) return;
    const emptyScenes = scenesState.filter((s) => !s.narrationText.trim());
    if (emptyScenes.length === scenesState.length) {
      if (renderErr) renderErr.textContent = 'Add narration text to at least one scene before building video.';
      return;
    }

    const activeStyle =
      comboboxHandle?.getSelectedOption().id === CUSTOM_STYLE_ID
        ? customStyleInput?.value.trim() || ''
        : selectedStylePrompt;
    const voice = voiceSel?.value || 'Charon';
    const model = modelSel?.value || MODELS[0].id;
    const aspect = (aspectSel?.value || '16:9') as VideoAspect;
    const moodVal = musicMoodSel?.value || 'documentary';
    const musicVol = Number(musicVolSel?.value ?? '0.4');
    const sfxVol = Number(sfxVolSel?.value ?? '0.5');

    if (renderErr) renderErr.textContent = '';
    if (outputCard) outputCard.hidden = true;
    revokeOutputs();

    activeRenderAbort = new AbortController();
    const signal = activeRenderAbort.signal;
    if (buildVideoBtn) buildVideoBtn.disabled = true;
    if (cancelVideoBtn) cancelVideoBtn.hidden = false;
    if (renderProgress) {
      renderProgress.hidden = false;
      renderProgress.value = 2;
    }

    try {
      const token = await user.getIdToken();
      const validScenes = scenesState.filter((s) => s.narrationText.trim().length > 0);
      const sceneAudios: Array<{
        pcmBytes: Uint8Array;
        sampleRate: number;
        pauseAfterSec: number;
        sfxCue: SfxCue;
        hasCallout: boolean;
        hasSecondaryCutaway: boolean;
      }> = [];

      let lastPctAnnounced = -1;
      for (let i = 0; i < validScenes.length; i++) {
        if (signal.aborted) throw new Error('Video build cancelled.');
        const pct = Math.round(((i + 0.5) / validScenes.length) * 45);
        if (renderProgress) renderProgress.value = pct;
        const quarter = Math.floor((i / validScenes.length) * 4);
        if (quarter !== lastPctAnnounced) {
          lastPctAnnounced = quarter;
          announceMilestone(`Generating expressive narration for scene ${i + 1} of ${validScenes.length}…`);
        }

        const scItem = validScenes[i];
        const { pcm, sampleRate } = await synthesizeSceneVoice({
          token,
          byokKey: hooks.getByokKey(),
          useByok: hooks.isByokActive(),
          model,
          voice,
          style: activeStyle,
          text: scItem.narrationText.trim(),
        });
        const showLt = showLowerThirdsChk ? showLowerThirdsChk.checked : true;
        sceneAudios.push({
          pcmBytes: pcm,
          sampleRate,
          pauseAfterSec: i === validScenes.length - 1 ? 0.6 : 0.45,
          sfxCue: scItem.sfxCue,
          hasCallout: showLt && scItem.calloutText.trim().length > 0,
          hasSecondaryCutaway: scItem.candidates.length > 1,
        });
      }

      if (signal.aborted) throw new Error('Video build cancelled.');
      if (renderProgress) renderProgress.value = 50;
      announceMilestone('Mixing narration, auto-ducked background music & sound effects…');

      const useCustomBuf =
        moodVal === '__custom_upload__' || moodVal === '__stock_cc0__' ? customAudioBuffer : null;
      const effectiveMood: MusicMood =
        moodVal === '__custom_upload__' || moodVal === '__stock_cc0__'
          ? useCustomBuf
            ? 'documentary'
            : 'none'
          : (moodVal as MusicMood);

      const mixed = await mixAutomationAudio({
        scenes: sceneAudios,
        musicMood: effectiveMood,
        musicVolume: musicVol,
        sfxVolume: sfxVol,
        customMusicBuffer: useCustomBuf,
      });

      const renderScenesPayload: AutoRenderScene[] = validScenes.map((sc, idx) => {
        const tm = mixed.timeline[idx];
        const chosen = sc.candidates[sc.selectedCandidateIdx];
        const secondaryCand =
          sc.candidates.length > 1
            ? sc.candidates[(sc.selectedCandidateIdx + 1) % sc.candidates.length]
            : null;
        return {
          id: sc.id,
          sceneTitle: sc.sceneTitle,
          calloutText: sc.calloutText,
          narrationText: sc.narrationText,
          startSec: tm.startSec,
          endSec: tm.endSec,
          speechStartSec: tm.speechStartSec,
          speechEndSec: tm.speechEndSec,
          transition: sc.transition,
          motion: sc.motion,
          imageSourceUrl: chosen?.proxyMediaUrl || undefined,
          secondaryImageSourceUrl: secondaryCand?.proxyMediaUrl || undefined,
          visualAltHint: chosen?.altText || sc.visualAltHint,
        };
      });

      lastSubtitleSegments = renderScenesPayload.map((s) => ({
        text: s.narrationText,
        startSec: s.speechStartSec,
        endSec: s.speechEndSec,
      }));

      let lastMilestone = -1;
      const rendered = await renderAutomatedDocumentaryVideo({
        title: ytTitleInput?.value.trim() || 'Voice Studio Documentary',
        aspect,
        scenes: renderScenesPayload,
        audioBuffer: mixed.buffer,
        showCaptions: showCaptionsChk ? showCaptionsChk.checked : true,
        showLowerThirds: showLowerThirdsChk ? showLowerThirdsChk.checked : true,
        signal,
        onProgress: (pct, label) => {
          const totalPct = 55 + Math.round(pct * 0.45);
          if (renderProgress) renderProgress.value = totalPct;
          const bucket = Math.floor(pct / 25);
          if (bucket !== lastMilestone) {
            lastMilestone = bucket;
            announceMilestone(label);
          }
        },
      });

      lastVideoBlob = rendered.blob;
      lastVideoExt = rendered.ext;
      lastAudioBlob = mixed.wavBlob;

      activeVideoUrl = URL.createObjectURL(rendered.blob);
      activeAudioUrl = URL.createObjectURL(mixed.wavBlob);

      if (previewVideo) previewVideo.src = activeVideoUrl;
      if (previewAudio) previewAudio.src = activeAudioUrl;

      // Append timeline chapters & copyright credits into YouTube description box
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
        } else if (effectiveMood !== 'none') {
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

      if (outputCard) {
        outputCard.hidden = false;
        outputCard.scrollIntoView({ block: 'nearest' });
      }
      announceMilestone(
        `Complete! Rendered ${Math.round(mixed.totalDurationSec)}s ${rendered.ext.toUpperCase()} documentary (${rendered.engine === 'webcodecs-mp4' ? 'Fast WebCodecs MP4' : 'Browser Recorder'}). Ready to download and upload to YouTube.`
      );
    } catch (err) {
      if (renderErr) renderErr.textContent = err instanceof Error ? err.message : 'Video rendering failed.';
    } finally {
      activeRenderAbort = null;
      if (buildVideoBtn) buildVideoBtn.disabled = false;
      if (cancelVideoBtn) cancelVideoBtn.hidden = true;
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
