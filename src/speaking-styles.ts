export interface SpeakingStyleOption {
  id: string;
  label: string;
  prompt: string;
  category: 'Core' | 'Broadcast & Video' | 'Story & Drama' | 'Education & Calm' | 'Custom';
}

export const CUSTOM_STYLE_ID = '__custom__';

export const SPEAKING_STYLES: readonly SpeakingStyleOption[] = [
  { id: 'natural', label: 'Natural', prompt: '', category: 'Core' },
  { id: 'warm_friendly', label: 'Warm & Friendly', prompt: 'warm, friendly, approachable, and welcoming tone', category: 'Core' },
  { id: 'news_anchor', label: 'News Anchor', prompt: 'clear, crisp, authoritative broadcast news anchor', category: 'Broadcast & Video' },
  { id: 'storyteller', label: 'Storyteller', prompt: 'engaging, expressive narrative storyteller with natural pacing', category: 'Story & Drama' },
  { id: 'audiobook_narrator', label: 'Audiobook Narrator', prompt: 'warm, steady, expressive audiobook narrator', category: 'Story & Drama' },
  { id: 'documentary', label: 'Documentary', prompt: 'measured, calm, insightful documentary narrator', category: 'Broadcast & Video' },
  { id: 'calm_slow', label: 'Calm & Slow', prompt: 'slowly, clearly, and calmly with gentle pauses', category: 'Education & Calm' },
  { id: 'fast_energetic', label: 'Fast & Energetic', prompt: 'brisk, upbeat, energetic, lively delivery', category: 'Broadcast & Video' },
  { id: 'cheerful', label: 'Cheerful', prompt: 'bright, cheerful, optimistic, and pleasant tone', category: 'Core' },
  { id: 'excited', label: 'Excited', prompt: 'enthusiastic, excited, high-energy delivery', category: 'Broadcast & Video' },
  { id: 'serious_formal', label: 'Serious & Formal', prompt: 'serious, formal, composed, and professional tone', category: 'Core' },
  { id: 'sad_emotional', label: 'Sad & Emotional', prompt: 'soft, heartfelt, empathetic, and emotional tone', category: 'Story & Drama' },
  { id: 'whisper', label: 'Whisper', prompt: 'quiet, intimate, gentle whispered delivery', category: 'Story & Drama' },
  { id: 'teacher_explainer', label: 'Teacher / Explainer', prompt: 'patient, clear, encouraging classroom teacher explaining step by step', category: 'Education & Calm' },
  { id: 'kids_story', label: 'Kids Story', prompt: 'playful, gentle, expressive children storybook narrator', category: 'Story & Drama' },
  { id: 'poetry_recitation', label: 'Poetry Recitation', prompt: 'rhythmic, lyrical, expressive poetry recitation', category: 'Story & Drama' },
  { id: 'motivational_speaker', label: 'Motivational Speaker', prompt: 'inspiring, confident, uplifting motivational speaker', category: 'Broadcast & Video' },
  { id: 'radio_host', label: 'Radio Host', prompt: 'smooth, charismatic, rhythmic radio host', category: 'Broadcast & Video' },
  { id: 'religious_respectful', label: 'Religious & Respectful', prompt: 'reverent, humble, serene, and respectful tone', category: 'Education & Calm' },
  { id: 'advertisement', label: 'Advertisement', prompt: 'persuasive, punchy, polished commercial announcer', category: 'Broadcast & Video' },
  { id: 'customer_support', label: 'Customer Support', prompt: 'polite, reassuring, helpful customer care voice', category: 'Core' },
  { id: 'meditation_relaxing', label: 'Meditation & Relaxing', prompt: 'soothing, unhurried, peaceful meditation guide', category: 'Education & Calm' },
  { id: 'spooky', label: 'Spooky', prompt: 'eerie, hushed, atmospheric spooky storyteller', category: 'Story & Drama' },
  { id: 'sports_commentator', label: 'Sports Commentator', prompt: 'fast-paced, thrilling, dynamic sports commentator', category: 'Broadcast & Video' },
  { id: 'breaking_news', label: 'Breaking News', prompt: 'urgent, crisp, serious breaking news bulletin', category: 'Broadcast & Video' },
  { id: 'movie_trailer', label: 'Movie Trailer', prompt: 'deep, cinematic, dramatic movie trailer narrator', category: 'Broadcast & Video' },
  { id: 'bedtime_story', label: 'Bedtime Story', prompt: 'soft, gentle, soothing bedtime storyteller', category: 'Education & Calm' },
  { id: 'romantic_soft', label: 'Romantic & Soft', prompt: 'tender, warm, gentle, affectionate tone', category: 'Story & Drama' },
  { id: 'dramatic', label: 'Dramatic', prompt: 'intense, theatrical, dramatic delivery with strong emphasis', category: 'Story & Drama' },
  { id: 'mystery_detective', label: 'Mystery / Detective', prompt: 'intriguing, observant, suspenseful detective narrator', category: 'Story & Drama' },
  { id: 'funny_comic', label: 'Funny & Comic', prompt: 'lighthearted, witty, playful comedic timing', category: 'Story & Drama' },
  { id: 'wise_elder', label: 'Wise Elder', prompt: 'calm, seasoned, thoughtful wise elder voice', category: 'Story & Drama' },
  { id: 'strict_angry', label: 'Strict & Angry', prompt: 'firm, stern, intense authoritative tone', category: 'Story & Drama' },
  { id: 'shy_nervous', label: 'Shy & Nervous', prompt: 'hesitant, soft-spoken, slightly nervous delivery', category: 'Story & Drama' },
  { id: 'public_speech', label: 'Public Speech', prompt: 'resonant, commanding, clear podium orator', category: 'Broadcast & Video' },
  { id: 'game_show_host', label: 'Game Show Host', prompt: 'lively, sparkling, high-spirited game show host', category: 'Broadcast & Video' },
  { id: 'casual_chat', label: 'Casual Chat', prompt: 'relaxed, everyday, informal conversational chat', category: 'Core' },
  { id: 'presentation', label: 'Presentation', prompt: 'confident, structured, articulate keynote presenter', category: 'Broadcast & Video' },
  { id: CUSTOM_STYLE_ID, label: 'Custom (write your own)', prompt: CUSTOM_STYLE_ID, category: 'Custom' },
];

export function findSpeakingStyleByPromptOrLabel(value: string): SpeakingStyleOption | undefined {
  const clean = value.trim().toLowerCase();
  if (!clean) return SPEAKING_STYLES[0];
  return SPEAKING_STYLES.find(
    (s) =>
      s.id !== CUSTOM_STYLE_ID &&
      (s.prompt.toLowerCase() === clean || s.label.toLowerCase() === clean || s.id.toLowerCase() === clean)
  );
}

export interface StyleComboboxHandle {
  setSelectedByPrompt(promptValue: string): void;
  getSelectedOption(): SpeakingStyleOption;
  destroy(): void;
}

export function mountSpeakingStyleCombobox(opts: {
  container: HTMLElement;
  inputId: string;
  labelText: string;
  initialPrompt?: string;
  onSelect: (option: SpeakingStyleOption) => void;
  onAnnounce?: (msg: string) => void;
}): StyleComboboxHandle {
  const { container, inputId, labelText, onSelect, onAnnounce } = opts;
  const listboxId = `${inputId}-listbox`;
  const toggleBtnId = `${inputId}-toggle`;
  const statusId = `${inputId}-status`;

  container.innerHTML = `
    <div class="a11y-combobox-wrap">
      <label for="${inputId}">${labelText}</label>
      <div class="a11y-combobox-row">
        <input
          id="${inputId}"
          type="text"
          class="a11y-combobox-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="false"
          aria-controls="${listboxId}"
          aria-haspopup="listbox"
          autocomplete="off"
          placeholder="Search 39 speaking styles (e.g. Documentary, Storyteller, Calm)..."
        >
        <button
          id="${toggleBtnId}"
          type="button"
          class="sec a11y-combobox-toggle"
          aria-label="Toggle all 39 speaking styles list"
          aria-expanded="false"
          aria-controls="${listboxId}"
        >Styles (39)</button>
      </div>
      <p id="${statusId}" class="hint a11y-combobox-hint" role="status" aria-live="polite"></p>
      <ul
        id="${listboxId}"
        class="a11y-combobox-listbox"
        role="listbox"
        aria-label="${labelText}"
        hidden
      ></ul>
    </div>
  `;

  const input = container.querySelector<HTMLInputElement>(`#${inputId}`)!;
  const toggleBtn = container.querySelector<HTMLButtonElement>(`#${toggleBtnId}`)!;
  const listbox = container.querySelector<HTMLUListElement>(`#${listboxId}`)!;
  const statusEl = container.querySelector<HTMLParagraphElement>(`#${statusId}`)!;

  let selected = findSpeakingStyleByPromptOrLabel(opts.initialPrompt || '') || SPEAKING_STYLES[0];
  let filtered: SpeakingStyleOption[] = [...SPEAKING_STYLES];
  let activeIndex = Math.max(0, filtered.findIndex((s) => s.id === selected.id));
  let isOpen = false;
  let filterMode = false;

  input.value = selected.label;
  statusEl.textContent = `Selected style: ${selected.label}`;

  const renderOptions = () => {
    listbox.innerHTML = '';
    if (!filtered.length) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'a11y-combobox-empty';
      emptyLi.textContent = 'No matching style found. Select "Custom (write your own)" or clear search.';
      listbox.appendChild(emptyLi);
      input.removeAttribute('aria-activedescendant');
      return;
    }

    if (activeIndex < 0 || activeIndex >= filtered.length) activeIndex = 0;

    filtered.forEach((opt, idx) => {
      const li = document.createElement('li');
      const optId = `${inputId}-opt-${opt.id}`;
      li.id = optId;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(opt.id === selected.id));
      li.className = 'a11y-combobox-option' + (idx === activeIndex ? ' is-active' : '');
      li.dataset.index = String(idx);

      const titleSpan = document.createElement('strong');
      titleSpan.textContent = opt.label;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'a11y-combobox-meta';
      metaSpan.textContent = opt.id === CUSTOM_STYLE_ID ? 'Write your own tone instruction' : opt.category;

      li.appendChild(titleSpan);
      li.appendChild(metaSpan);

      li.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        chooseIndex(idx);
      });
      listbox.appendChild(li);
    });

    const activeOpt = filtered[activeIndex];
    if (activeOpt) {
      const activeId = `${inputId}-opt-${activeOpt.id}`;
      input.setAttribute('aria-activedescendant', activeId);
      const activeEl = document.getElementById(activeId);
      activeEl?.scrollIntoView({ block: 'nearest' });
    }
  };

  const openList = (showAll = false) => {
    if (showAll) {
      filterMode = false;
      filtered = [...SPEAKING_STYLES];
      activeIndex = Math.max(0, filtered.findIndex((s) => s.id === selected.id));
    }
    isOpen = true;
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    toggleBtn.setAttribute('aria-expanded', 'true');
    renderOptions();
  };

  const closeList = (restoreLabel = true) => {
    isOpen = false;
    filterMode = false;
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    toggleBtn.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    if (restoreLabel) {
      input.value = selected.label;
    }
  };

  const chooseIndex = (idx: number) => {
    const chosen = filtered[idx];
    if (!chosen) return;
    selected = chosen;
    input.value = chosen.label;
    statusEl.textContent = `Selected style: ${chosen.label}`;
    closeList(true);
    onSelect(chosen);
    onAnnounce?.(`Speaking style changed to ${chosen.label}`);
  };

  const handleInput = () => {
    filterMode = true;
    const q = input.value.trim().toLowerCase();
    filtered = !q
      ? [...SPEAKING_STYLES]
      : SPEAKING_STYLES.filter(
          (s) =>
            s.label.toLowerCase().includes(q) ||
            s.prompt.toLowerCase().includes(q) ||
            s.category.toLowerCase().includes(q)
        );
    activeIndex = 0;
    if (!isOpen) openList(false);
    else renderOptions();
    statusEl.textContent = filtered.length
      ? `${filtered.length} speaking style${filtered.length === 1 ? '' : 's'} shown.`
      : 'No matching style found.';
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        openList(!filterMode);
      } else if (filtered.length) {
        activeIndex = (activeIndex + 1) % filtered.length;
        renderOptions();
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        openList(!filterMode);
      } else if (filtered.length) {
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        renderOptions();
      }
      return;
    }
    if (e.key === 'Home' && isOpen && filtered.length) {
      e.preventDefault();
      activeIndex = 0;
      renderOptions();
      return;
    }
    if (e.key === 'End' && isOpen && filtered.length) {
      e.preventDefault();
      activeIndex = filtered.length - 1;
      renderOptions();
      return;
    }
    if (e.key === 'Enter') {
      if (isOpen && filtered.length) {
        e.preventDefault();
        chooseIndex(activeIndex);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        closeList(true);
      }
      return;
    }
    if (e.key === 'Tab' && isOpen) {
      closeList(true);
    }
  };

  const handleToggle = () => {
    if (isOpen) {
      closeList(true);
    } else {
      openList(true);
      input.focus();
      input.select();
    }
  };

  const handleFocus = () => {
    if (!filterMode) {
      input.select();
    }
  };

  const handleDocClick = (ev: MouseEvent) => {
    if (!container.contains(ev.target as Node) && isOpen) {
      closeList(true);
    }
  };

  input.addEventListener('input', handleInput);
  input.addEventListener('keydown', handleKeyDown);
  input.addEventListener('focus', handleFocus);
  toggleBtn.addEventListener('click', handleToggle);
  document.addEventListener('mousedown', handleDocClick);

  return {
    setSelectedByPrompt(promptValue: string) {
      const match = findSpeakingStyleByPromptOrLabel(promptValue);
      if (match) {
        selected = match;
      } else if (promptValue.trim()) {
        selected = SPEAKING_STYLES[SPEAKING_STYLES.length - 1];
      } else {
        selected = SPEAKING_STYLES[0];
      }
      input.value = selected.label;
      statusEl.textContent = `Selected style: ${selected.label}`;
    },
    getSelectedOption() {
      return selected;
    },
    destroy() {
      input.removeEventListener('input', handleInput);
      input.removeEventListener('keydown', handleKeyDown);
      input.removeEventListener('focus', handleFocus);
      toggleBtn.removeEventListener('click', handleToggle);
      document.removeEventListener('mousedown', handleDocClick);
    },
  };
}
