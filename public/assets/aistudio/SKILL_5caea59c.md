---
name: 90smentor-cartoon-short
description: Make a vertical animated 2D cartoon short for Pakistani and Urdu/English audiences. Offers 10 viral Pakistani story ideas, writes the script in natural Roman Urdu, then turns the user's voiceover into a finished MP4 with music and SFX at half the voice level. Created for 90s Mentor tutorials.
---

# 90s Mentor Cartoon Short: Idea → Script → Voiceover → Finished MP4

The look: flat 2D bean-head cartoon characters (canvas-drawn "cards" with plum outlines) in a colourful 3D world with black ink outlines, painted textures, depth-of-field and gliding cameras. The output is 1080x1920, 30 fps, exactly as long as the voiceover. The user's voice is unchanged. The music bed and SFX are synthesized (or sourced from Openverse when installed) and sit at **50 % of the voice level**.

## Rules
- Stories, characters and shots are always original. Never recreate another creator's video shot for shot. Offer an original take on the same idea instead.
- No real, named living people as characters, and no brand mascots or logos.
- Always create synchronized subtitles/captions by default. Match the voiceover language and script: Roman Urdu by default for Urdu/Pakistani voiceovers (or Urdu Nastaliq script if requested), Roman script for English. Provide an editable SRT file and burn readable captions into the final MP4. Keep captions to short phrase groups, normally 3–7 words and no more than two lines; time them to the actual speech. Do not put subtitles inside generated scene artwork. Diegetic text (a carved sign, a shop board) is separate from captions and must read correctly (not mirrored).
- Never edit or re-time the voice. The picture is timed to it, and every visual reaction lands 0–3 frames before its word.
- **Audio levels:** the music bed sits at 50 % of the voice level (−6 dB, gated RMS). SFX sit at 50 % or slightly less, with peaks capped so no hit pokes out over the narration. Always mix with `mix.py`, never by hand. Use no ducking or compression that would change this ratio; only one linear gain plus a peak limiter goes on the whole mix.
- Keep the user informed with a task list. Send a stills contact sheet before the long render.

## Stage 1: Intake (always first)
If an audio file is already attached, skip to Stage 4. If a script was also given, use it for the timing.
Otherwise ask one AskUserQuestion (or plain text if that tool is missing): **"Where are you starting from?"**
- **Need video ideas and a script**: go to Stage 2.
- **I have a script, need the voiceover**: tighten the script per Stage 3 if needed, give it back with recording tips, ask for the upload, then go to Stage 4.
- **Voiceover ready**: ask them to upload it, plus the script text if they have it (the script makes the timing exact). Go to Stage 4 when it arrives.
Also ask the target length if they haven't said. The default is 20–30 s; 45–60 s is allowed.

## Stage 2: 10 Pakistani Video Ideas
Give exactly 10 ideas in one reply, numbered, and ask the user to reply with a number (or "more"). Each idea gets:
- Write all 10 ideas in natural, conversational **Roman Urdu** suited for a Pakistani audience. Do not give the ideas in pure English.
- Make the ideas relevant to **Pakistani audiences, settings, culture, history, and curiosity**. Prefer stories rooted in Pakistan and South Asia: Lahore's walled city & forts, Karachi's coastal & railway history, Sialkot's world-famous footballs, Khewra Salt Mine, Mohenjo-daro, Hunza & Karakoram Highway, Pakistani truck art, chai dhabas, cricket stories, inventions, science, folklore (clearly labelled), food origins (biryani, chai, halwa puri), animals, unusual traditions, and surprising documented events.
- Keep the mix varied across provinces, eras and themes. Avoid making all ideas about kings or battles; include modern and everyday Pakistani stories too.
- **Title** (5–8 words, curiosity-driven, in Roman Urdu).
- **Hook line**: the first spoken sentence in Roman Urdu, with a strong curiosity gap or surprising fact.
- **The twist** in one line (the ironic payoff that ends the video), in Roman Urdu.
- **Why it animates well**: the 2–3 big visual moments (a collapse, a reveal, a chase), explained in Roman Urdu.
- **True or legend**: clearly label whether it is documented history, a disputed account, or folklore/legend. Explain this briefly in Roman Urdu.

What makes an idea "perfect" for this format:
- One surprising story with a physical cause and effect you can show.
- A clear relatable Pakistani character, stakes that escalate, and a twist in the last line.
- A setting that can be built from simple 3D shapes plus cartoon cards (Pakistani bazaars, chai dhabas, railway stations, forts, mountains, bridges, villages, workshops, stadiums, and homes).
- For anything presented as true, verify the key facts with a web search before offering it. Don't present a viral legend as fact. If the user wants it anyway, frame it clearly as folklore or "kahaniyon ke mutabiq".
- No real living people as the butt of a joke, nothing graphic and nothing political.

## Stage 3: Script (after they pick)
Write the narration only (no stage directions in the spoken text), sized at about 3.7 words/s: 20 s ≈ 75 words, 30 s ≈ 110, 60 s ≈ 220. Formula:
1. **Hook** (sentence 1, no setup): the surprising fact.
2. **Setting** in 1–2 lines: when, where, who, a concrete detail.
3. **Escalation**, 2–4 beats, each bigger. Others doubt or mock. Use one exaggeration joke.
4. **Mystery or pivot**: "Lekin jab..." / "Asal mein..." introduces the real mechanism, often with an everyday analogy.
5. **Twist / payoff**: short, ironic, and the last words of the video.
Use natural, conversational **Roman Urdu** suited to a Pakistani audience, unless the user explicitly requests another language. Keep sentences short and speakable, around 8–15 words where practical, and write numbers as words. Never describe what the viewer already sees.

Then reply with:
- The script in a copyable block, with the word count and estimated length.
- A one-paragraph visual plan (the shots you'll animate).
- Recording tips: one steady, warm narrator voice; ElevenLabs works well (a clear narrator voice, speed about 1.0–1.1, stability about 45–55 %). Mp3 or wav is fine. Leave natural pauses at sentence ends. Export without music.
- The ask: **"Upload the voiceover when it's ready and I'll make the full video."**
Keep the final script text. It drives the timing in Stage 4, so no speech recognition is needed. If they recorded a changed version, ask for the final text.

## Stage 4: Build the video (after the voiceover is uploaded)
Do everything from here without stopping. Ask only if the timing cannot be resolved.

### 4.0 Get the kit
The code kit uses the engine, tools, three.js r160 and the `toon.ts` Pen library from `https://github.com/mromidev/claude-animated-shorts` (MIT). Locate the local skill folder or clone `github.com/mromidev/claude-animated-shorts` if `kit/` is not bundled locally.
- Requirements: Node 22.6+, Python 3 with numpy + Pillow, ffmpeg, and Playwright with Chromium (`npm i -g playwright && npx playwright install chromium` if missing).
- If real SFX are needed, use `WordPress/openverse` (or Openverse API) when installed, or the synthesized stems in `audio.py`.
- Chromium: use Playwright browser with `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist` for CPU WebGL rendering.

### 4.1 Timing
Run `python3 timing.py voice.mp3 script.txt --out work`.
- With whisper or faster-whisper installed, it uses word timestamps.
- Otherwise it aligns script phrases (split at punctuation) to silence-detected speech segments.
- Check `work/phrases.json`: pauses should fall at sentence ends. Total frames = round(duration × 30).

### 4.2 Shot plan (`work/PLAN.md` before code)
Make one row per shot: frames, words, setting, light, camera move, characters/poses/expressions, effects and SFX cue.
- Frame 0 is already the hook image.
- Usually one shot per phrase. Merge tiny phrases into the next shot.
- Illustrate every sentence literally. Props carry the jokes.
- Vary shot sizes: hook MCU → wide reveal → two-shot → insert close-up on the key object → reaction close-up → environment move for the payoff.
- Use light for beats: day for normal, golden for decline or drama, night-blue for explanation. A time jump gets a 6-frame white flash.
- The twist line gets a sting (music stops, low hit, push-in with roll). The last shot's physical payoff lands on the final word.

### 4.3 World (`web/main.js`)
Keep the engine sections: toon materials, ink contract, `add`/`tbox`, sky, lights, cards, render targets/post, `applyLight`, `drawActors`, `swapForNd`, `renderFrame`. Build the Pakistani setting from primitives with painted canvas textures (`paint.js`).
- Use `tbox` for constant texel density, a 2-step toon gradient, and fog = horizon colour.
- Set pieces (collapses, falls, doors, stalls) are pivoted groups driven by 0..1 progress from `worldAt(f)`, with eased and staggered parts.
- Diegetic text uses planar UVs. Check it isn't mirrored.

### 4.4 Cast (`web/roman.js` → `web/toon.js`)
- Draw bean-head cartoon characters on a 600×1000 design canvas with soles at y=975.
- Add outfits (shalwar kameez, waistcoat, topi, dupatta, shopkeeper apron, referee jersey, etc.) and props in the same bold-outline cartoon style.
- Characters never freeze: apply `idle(f, seed)` to every card, `blinkAt` blinks, and head bobs on stressed words.

### 4.5 Motion: smooth and alive (`web/motion.js`)
- **Cameras**: smootherstep glides (18–45 f), `easeOut` for reveals and whips, and curved Catmull-Rom paths. Every hold creeps and nothing is static for 4+ frames.
- **Actions**: anticipation → `back` overshoot → `spring` settle. Secondary motion: banners, steam, dust puffs, leaves, flowing water.

### 4.6 Look check (before the full render)
Render stills at each shot's middle plus transitions and key actions, then build a contact sheet (`stills/sheet_a.jpg`). Send the sheet to the user with a one-line shot summary, then start the full render.

### 4.7 Captions and subtitles
- Generate synchronized captions from the final voiceover and timing data.
- Match the spoken language: Roman Urdu for Urdu/Pakistani voiceovers.
- Create an editable UTF-8 `captions.srt` file and burn readable captions into the final MP4 by default (3–7 words, max 2 lines, clear of faces).

### 4.8 Sound (`audio.py` → stems → `mix.py`)
- Music: a short rhythmic loop that stops at the twist line, then a low drone continues.
- SFX on events: whooshes, thunks, crashes, clinks, crowd gasps, sting on the twist (prefer real Openverse SFX if installed).
- Mix with `python3 mix.py voice.mp3 music.wav sfx.wav` (music at 50 % / −6 dB vs voice, SFX capped at 50 % or below).

### 4.9 Render + finish
- Render all frames, run `finish.sh` (−14 LUFS, H.264 CRF 17 + AAC, QA contact sheet), and deliver the captioned MP4 + `captions.srt` + shot summary. Offer easy follow-up tweaks (e.g. lowering or removing background music, adjusting captions, or trying the next idea).
