/**
 * SALT utterance segmentation, verbatim maze coding and output validation.
 *
 * Rule-based and dependency-free (no POS lexicon), so it runs inside the transcription Web
 * Worker on every platform. The pipeline is:
 *
 *   raw ASR chunks → stitch a speaker's continuous speech (soft joins at chunk boundaries)
 *     → normalize times / phone numbers → segment into C-units → maze verbatim (zero deletion)
 *     → attach filler-only pieces → ensure terminal punctuation (. ? ! or > for abandoned)
 *
 * Zero-deletion rule: no spoken word is removed, reordered or "cleaned"; disfluencies are kept
 * and wrapped in SALT maze parentheses. Only punctuation is added, moved or normalized.
 */

// ── Word classes ─────────────────────────────────────────────────────────────────────────────

/** SALT filled pauses (always mazed). */
export const FILLED_PAUSES = new Set(['um', 'uh', 'uhm', 'umm', 'uhh', 'er', 'erm', 'ah', 'eh', 'hmm', 'hm', 'mm', 'mmm']);

const SUBJECT_PRONOUNS = new Set(['i', 'you', 'he', 'she', 'it', 'we', 'they']);
/** Nominative-only pronouns: an utterance cannot end on one (that thought was abandoned). */
const SUBJECT_ONLY_PRONOUNS = new Set(['i', 'he', 'she', 'we', 'they']);
/** Contracted subject + verb ("I'm", "he's", "we'll", "they'd", "that's", "there's"). */
const SUBJECT_CONTRACTION = /^(i|you|he|she|it|we|they|that|there|here|what|who|where|let)('|’)(m|re|s|ve|ll|d)$/i;
const COORDINATORS = new Set(['and', 'but', 'so']);
const SUBORDINATORS = new Set([
  'when', 'if', 'because', 'cause', "'cause", 'since', 'while', 'after', 'before', 'until', 'till',
  'although', 'though', 'unless', 'whenever', 'whereas', 'once', 'whether',
]);
/** A phrase cannot end on these: a break after them would split mid-phrase. */
const CONTINUATION_WORDS = new Set([
  'the', 'a', 'an', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'some', 'any', 'every', 'each',
  'to', 'of', 'in', 'on', 'at', 'with', 'for', 'from', 'into', 'onto', 'about', 'by', 'under', 'over',
  'is', 'are', 'was', 'were', 'am', 'be', 'been', 'being', 'very', 'really', 'and', 'but', 'or', 'so',
  'because', 'if', 'when', 'than', 'gonna', 'wanna', 'gotta', 'kind', 'sort',
]);
const AUX_VERBS = new Set([
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'have', 'has', 'had',
  'will', 'would', 'can', 'could', 'should', 'shall', 'may', 'might', 'must', 'gonna', 'wanna', 'gotta',
  "don't", "doesn't", "didn't", "can't", "won't", "isn't", "aren't", "wasn't", "weren't", "couldn't",
  "wouldn't", "shouldn't", "haven't", "hasn't", "ain't",
]);
const COMMON_VERBS = new Set([
  'go', 'goes', 'went', 'gone', 'get', 'gets', 'got', 'want', 'wants', 'like', 'likes', 'see', 'sees', 'saw',
  'say', 'says', 'said', 'tell', 'tells', 'told', 'make', 'makes', 'made', 'take', 'takes', 'took', 'come',
  'comes', 'came', 'play', 'plays', 'eat', 'eats', 'ate', 'look', 'looks', 'think', 'thinks', 'thought',
  'know', 'knows', 'knew', 'need', 'needs', 'put', 'puts', 'give', 'gives', 'gave', 'run', 'runs', 'ran',
  'find', 'finds', 'found', 'fall', 'falls', 'fell', 'jump', 'jumps', 'walk', 'walks', 'sit', 'sits', 'sat',
  'stand', 'stands', 'stood', 'try', 'tries', 'call', 'calls', 'love', 'loves', 'feel', 'feels', 'felt',
  'keep', 'keeps', 'kept', 'let', 'lets', 'help', 'helps', 'live', 'lives', 'buy', 'buys', 'bought',
  'bring', 'brings', 'brought', 'build', 'builds', 'built', 'fly', 'flies', 'flew', 'hit', 'hits', 'hold',
  'holds', 'held', 'hear', 'hears', 'heard', 'read', 'reads', 'ride', 'rides', 'rode', 'sleep', 'sleeps',
  'slept', 'swim', 'swims', 'swam', 'throw', 'throws', 'threw', 'wake', 'wakes', 'woke', 'win', 'wins',
  'won', 'lose', 'loses', 'lost', 'cry', 'cries', 'draw', 'draws', 'drew', 'drink', 'drinks', 'drank',
  'drive', 'drives', 'drove', 'mean', 'means', 'meant', 'start', 'starts', 'stop', 'stops', 'turn', 'turns',
  'open', 'opens', 'close', 'closes', 'show', 'shows', 'ask', 'asks', 'work', 'works', 'move', 'moves',
  'use', 'uses', 'pick', 'picks', 'push', 'pushes', 'pull', 'pulls', 'wait', 'waits', 'watch', 'watches',
  'sing', 'sings', 'sang', 'dance', 'dances', 'hide', 'hides', 'hid', 'catch', 'catches', 'caught', 'kick',
  'kicks', 'climb', 'climbs', 'break', 'breaks', 'broke', 'cut', 'cuts', 'leave', 'leaves', 'left', 'meet',
  'meets', 'met', 'pay', 'pays', 'paid', 'send', 'sends', 'sent', 'spend', 'spends', 'spent', 'talk', 'talks',
  'remember', 'remembers', 'forget', 'forgets', 'forgot', 'guess', 'guesses', 'hope', 'hopes', 'wish',
  'wishes', 'seem', 'seems', 'become', 'becomes', 'became', 'begin', 'begins', 'began', 'goed', 'runned',
  'eated', 'falled', 'catched', 'telled', 'bringed', 'buyed', 'thinked', 'maked', 'taked', 'sayed',
]);
const QUESTION_START = new Set([
  'what', 'where', 'when', 'why', 'who', 'whose', 'which', 'how', 'is', 'are', 'am', 'was', 'were', 'do',
  'does', 'did', 'can', 'could', 'will', 'would', 'should', 'shall', 'may', 'might', 'have', 'has', 'had',
  "isn't", "aren't", "don't", "doesn't", "didn't", "can't", "won't", "wasn't", "weren't",
]);
/** Words whose immediate repetition is usually intentional emphasis, not a disfluency. */
const EMPHATIC_REPEATS = new Set([
  'very', 'really', 'so', 'too', 'no', 'yes', 'yeah', 'yay', 'bye', 'hi', 'ha', 'haha', 'more', 'again',
  'please', 'go', 'now', 'oh', 'wow', 'okay', 'ok', 'up', 'down', 'round', 'over', 'far', 'many', 'much',
  'big', 'little', 'tiny', 'long', 'fast', 'slow', 'night', 'knock', 'tick', 'tock', 'choo', 'beep',
]);
/** Interjections / responses that can open a new utterance after a soft join. */
const RESPONSE_OPENERS = new Set(['yes', 'yeah', 'no', 'nope', 'okay', 'ok', 'oh', 'wow', 'hey', 'hi', 'bye', 'mhm', 'uh-huh', 'mm-hmm', 'sure', 'right', 'well']);
const NON_TERMINAL_ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Mt|vs|etc|e\.g|i\.e)\.$/i;
/** Soft boundary token placed where two ASR chunks were stitched together. */
export const SOFT_JOIN = '‖';

export function wordCore(token: string): string {
  return token.toLowerCase().replace(/[“”"]/g, '').replace(/^[^a-z0-9']+|[^a-z0-9'-]+$/g, '').replace(/-+$/, '');
}

function isMazed(token: string): boolean {
  return /^\(/.test(token) || /\)[.,!?>]*$/.test(token);
}

function isVerbish(token: string): boolean {
  const w = wordCore(token);
  if (!w) return false;
  if (AUX_VERBS.has(w) || COMMON_VERBS.has(w)) return true;
  if (SUBJECT_CONTRACTION.test(w)) return true;
  if (/n't$/.test(w)) return true;
  if (w.length > 4 && /(ed|ing)$/.test(w)) return true;
  return false;
}

function hasVerb(tokens: string[]): boolean {
  return tokens.some((t) => t !== SOFT_JOIN && !isMazed(t) && isVerbish(t));
}

/** Index of the next spoken (non-filler, non-maze, non-soft-join) token at or after `i`. */
function nextContent(tokens: string[], i: number): number {
  for (let k = i; k < tokens.length; k++) {
    const t = tokens[k];
    if (t === SOFT_JOIN || isMazed(t)) continue;
    if (FILLED_PAUSES.has(wordCore(t))) continue;
    return k;
  }
  return -1;
}

/** True when tokens[k...] starts a new clause with an explicit subject: "he went", "I'm", "there was". */
function startsSubjectClause(tokens: string[], k: number): boolean {
  if (k < 0) return false;
  const w = wordCore(tokens[k]);
  if (SUBJECT_CONTRACTION.test(w)) return true;
  // Skip a repeated subject ("I I saw", "he he went"): the repetition is a maze
  let n = nextContent(tokens, k + 1);
  while (n >= 0 && wordCore(tokens[n]) === w) n = nextContent(tokens, n + 1);
  const next = n >= 0 ? tokens[n] : '';
  if (SUBJECT_PRONOUNS.has(w)) return n >= 0 && isVerbish(next);
  if (w === 'there' || w === 'this' || w === 'that') return n >= 0 && /^(is|was|are|were|'s)$/.test(wordCore(next));
  // "the dog ran", "my mom said": determiner + noun + verb
  if (/^(the|my|your|his|her|our|their|a|an)$/.test(w) && n >= 0) {
    const m = nextContent(tokens, n + 1);
    return m >= 0 && isVerbish(tokens[m]) && !CONTINUATION_WORDS.has(wordCore(tokens[m]));
  }
  // Name + verb ("Elijah said")
  if (/^[A-Z][a-z]+$/.test(tokens[k].replace(/[^A-Za-z]/g, '')) && k > 0 && n >= 0) return isVerbish(next) && /(ed|s)$|said|went|got|was|is/.test(wordCore(next));
  return false;
}

/**
 * True when a coordinator at `k` opens a new clause: "and he went", "but I didn't", and also
 * "and then after dinner we went" (a short fronted adverbial before the subject).
 */
function coordinatedClauseAt(tokens: string[], k: number): boolean {
  let j = nextContent(tokens, k + 1);
  if (j < 0) return false;
  if (startsSubjectClause(tokens, j)) return true;
  if (wordCore(tokens[j]) !== 'then') return false;
  // "and then …": look a few words ahead for the subject (or an unfinished subject at the end)
  for (let look = 0; look < 6 && j >= 0; look++) {
    j = nextContent(tokens, j + 1);
    if (j < 0) return false;
    if (startsSubjectClause(tokens, j)) return true;
    if (SUBJECT_ONLY_PRONOUNS.has(wordCore(tokens[j])) && nextContent(tokens, j + 1) < 0) return true;
  }
  return false;
}

function firstContentWord(tokens: string[]): string {
  for (const t of tokens) {
    if (t === SOFT_JOIN || isMazed(t)) continue;
    const w = wordCore(t);
    if (!w || FILLED_PAUSES.has(w) || COORDINATORS.has(w)) continue;
    return w;
  }
  return '';
}

// ── Times and phone numbers ──────────────────────────────────────────────────────────────────

/**
 * "10.45 a.m." → "10:45 a.m.", "2.30pm" → "2:30 p.m.", "at 3.15" → "at 3:15";
 * "555. 123. 4567" / "555.123.4567" → "555-123-4567" so a number is never split into lines.
 */
export function normalizeTimesAndPhones(text: string): string {
  let t = text;
  // Phone numbers first (their dots would otherwise look like times or sentence ends)
  t = t.replace(/\b(1)[.\s-]+(\d{3})[.\s-]+\s*(\d{3})[.\s-]+\s*(\d{4})\b/g, '$1-$2-$3-$4');
  t = t.replace(/\b(\d{3})[.-]\s?(\d{3})[.-]\s?(\d{4})\b/g, '$1-$2-$3');
  t = t.replace(/\b(\d{3})\.\s(\d{3})\.\s(\d{4})\b/g, '$1-$2-$3');
  t = t.replace(/\b(\d{3})\.\s?(\d{4})\b(?!\.\d)/g, '$1-$2');
  // Times with a.m./p.m.
  t = t.replace(/\b(\d{1,2})[.:](\d{2})\s?([ap])\.?\s?m\b\.?/gi, (m, h: string, mm: string, ap: string) =>
    Number(h) >= 1 && Number(h) <= 12 && Number(mm) <= 59 ? `${Number(h)}:${mm} ${ap.toLowerCase()}.m.` : m
  );
  t = t.replace(/\b(\d{1,2})\s?([ap])\.?\s?m\b\.?/gi, (m, h: string, ap: string) =>
    Number(h) >= 1 && Number(h) <= 12 ? `${Number(h)} ${ap.toLowerCase()}.m.` : m
  );
  // Times after a time preposition ("at 3.15", "from 2.30 to 3.45")
  t = t.replace(/\b(at|by|around|about|until|till|before|after|from|to)\s+(\d{1,2})\.(\d{2})\b(?!\.\d)/gi, (m, p: string, h: string, mm: string) =>
    Number(h) <= 23 && Number(mm) <= 59 ? `${p} ${Number(h)}:${mm}` : m
  );
  return t;
}

// ── C-unit segmentation ──────────────────────────────────────────────────────────────────────

function isSentenceEnd(tokens: string[], i: number): boolean {
  const tok = tokens[i];
  if (!/[.!?]["')\]]*$/.test(tok)) return false;
  if (NON_TERMINAL_ABBREVIATIONS.test(tok)) return false;
  const next = nextContent(tokens, i + 1);
  // "10:45 a.m. at the park" — a.m./p.m. only ends a sentence before a capitalized word
  if (/^[ap]\.m\.$/i.test(tok) && next >= 0 && /^[a-z]/.test(tokens[next])) return false;
  // "555. 1234" — digits continue
  if (/^\d+\.$/.test(tok) && next >= 0 && /^\d/.test(tokens[next])) return false;
  if (/[?!]["')\]]*$/.test(tok)) return true;
  // A period after a word a phrase cannot end on is a mis-placed ASR period: keep going
  return !CONTINUATION_WORDS.has(wordCore(tok));
}

/**
 * Splits a stretch of continuous speech into SALT C-units: one independent clause with its
 * dependent clauses per utterance. Coordinated independent clauses (and / but / so + an explicit
 * subject) and comma splices become separate utterances; compound predicates ("ran and jumped")
 * and phrases stay whole. SOFT_JOIN tokens (ASR chunk seams) only break when a complete clause is
 * followed by a new one.
 */
export function segmentCUnits(text: string): string[] {
  const tokens = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const units: string[][] = [];
  let cur: string[] = [];
  /** Whether the current unit already contains an independent clause (vs only a dependent one). */
  let independent = false;
  let openedBySubordinator = false;

  const flush = () => {
    const spoken = cur.filter((t) => t !== SOFT_JOIN);
    if (spoken.length > 0) units.push(spoken);
    cur = [];
    independent = false;
    openedBySubordinator = false;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const curSpoken = cur.filter((t) => t !== SOFT_JOIN);

    if (curSpoken.length === 0 && tok !== SOFT_JOIN) {
      openedBySubordinator = SUBORDINATORS.has(wordCore(tok));
    }

    // Chunk seam: break only between a complete clause and the start of a new one
    if (tok === SOFT_JOIN) {
      const k = nextContent(tokens, i + 1);
      if (k >= 0 && curSpoken.length > 0) {
        const nw = wordCore(tokens[k]);
        const newStart =
          startsSubjectClause(tokens, k) ||
          (QUESTION_START.has(nw) && hasVerb(tokens.slice(k, k + 4))) ||
          RESPONSE_OPENERS.has(nw) ||
          (COORDINATORS.has(nw) && coordinatedClauseAt(tokens, k));
        const lastCore = wordCore(curSpoken[curSpoken.length - 1]);
        if (newStart && hasVerb(curSpoken) && !CONTINUATION_WORDS.has(lastCore) && !(openedBySubordinator && !independent)) {
          flush();
        }
      }
      continue;
    }

    // Coordinated independent clause: "… and he said", "… but I didn't", "… so we went"
    const w = wordCore(tok);
    if (COORDINATORS.has(w) && curSpoken.length >= 2 && hasVerb(curSpoken)) {
      if (coordinatedClauseAt(tokens, i) && (independent || !openedBySubordinator)) {
        flush();
      }
    }

    // Comma splice: "I went home, he was there" (not after a fronted dependent clause)
    const prev = curSpoken[curSpoken.length - 1];
    if (prev && /,$/.test(prev) && !COORDINATORS.has(w) && curSpoken.length >= 2) {
      const k = nextContent(tokens, i);
      if (startsSubjectClause(tokens, k) && hasVerb(curSpoken)) {
        if (openedBySubordinator && !independent) {
          independent = true; // "When I got home, I ate": the main clause attaches
        } else {
          flush();
        }
      }
    }

    cur.push(tok);
    if (!openedBySubordinator && hasVerb(cur)) independent = true;

    if (isSentenceEnd(tokens, i)) flush();
  }
  flush();
  return units.map((u) => u.join(' '));
}

// ── Verbatim maze coding ─────────────────────────────────────────────────────────────────────

const REPAIR_MARKERS: string[][] = [
  ['i', 'mean'],
  ['i', 'meant'],
  ['no', 'wait'],
  ['wait', 'no'],
  ['make', 'that'],
  ['or', 'rather'],
  ['sorry'],
];

/**
 * Codes SALT mazes without removing or reordering any word:
 *  - filled pauses: "(um)", "(uh)";
 *  - partial words / false starts ending in "-": "(w-) want";
 *  - exact word and phrase repetitions: "(that) that", "(I went) I went" (emphatic "very very" kept);
 *  - revisions before a repair marker: "(the meeting is at three) sorry make that 3:15",
 *    "I want (the red) I mean the blue one";
 *  - "like" / "you know" only when used as non-syntactic fillers.
 * Lines that already contain parentheses (hand-coded) are returned unchanged.
 */
export function mazeVerbatim(utterance: string): string {
  if (!utterance.trim() || utterance.includes('(')) return utterance;
  const tokens = utterance.split(/\s+/).filter(Boolean);
  const cores = tokens.map(wordCore);
  const maze = tokens.map(() => false);
  const n = tokens.length;

  for (let i = 0; i < n; i++) {
    if (FILLED_PAUSES.has(cores[i])) maze[i] = true;
    // Partial word ("w-", "gr-") that is not a hyphenated compound or a number range
    if (/^[A-Za-z']{1,6}-[,.]?$/.test(tokens[i])) maze[i] = true;
  }

  // Exact repetitions, longest phrase first: "(I went to) I went to the park", "(I I) I want"
  for (let size = 4; size >= 1; size--) {
    for (let i = 0; i + 2 * size <= n; i++) {
      if (maze.slice(i, i + size).some(Boolean)) continue;
      let same = true;
      for (let k = 0; k < size; k++) {
        if (!cores[i + k] || cores[i + k] !== cores[i + size + k] || FILLED_PAUSES.has(cores[i + k])) same = false;
      }
      // A comma or sentence punctuation inside the first copy means separate phrases, not a repeat
      if (same && size > 1 && tokens.slice(i, i + size - 1).some((t) => /[.!?]$/.test(t))) same = false;
      if (!same) continue;
      if (size === 1 && EMPHATIC_REPEATS.has(cores[i])) continue;
      for (let k = 0; k < size; k++) maze[i + k] = true;
    }
  }

  // Revisions: maze the reparandum before a repair marker. Back-to-back markers ("sorry make
  // that") form one editing phrase, which itself stays unmazed.
  const markerAt = (i: number): number => {
    for (const marker of REPAIR_MARKERS) {
      if (!marker.every((m, k) => cores[i + k] === m)) continue;
      if (marker[0] === 'sorry') {
        const before = i > 0 ? cores[i - 1] : '';
        if (i < 2 || /^(i'm|am|so|very|be|i|im|feel|was|is|are|were|really|it's|me)$/.test(before)) continue;
      }
      if (marker[0] === 'i' && i > 0 && /^(what|do|did)$/.test(cores[i - 1])) continue;
      return marker.length;
    }
    return 0;
  };
  for (let i = 1; i < n; i++) {
    const len = markerAt(i);
    if (!len) continue;
    let chainEnd = i + len;
    for (let more = markerAt(chainEnd); more > 0; more = markerAt(chainEnd)) chainEnd += more;
    const after = nextContent(tokens, chainEnd);
    if (after < 0) continue;
    const repairWord = cores[after];
    let start = -1;
    for (let p = i - 1; p >= 0; p--) {
      if (cores[p] === repairWord) {
        start = p;
        break;
      }
    }
    if (start < 0) {
      start = 0;
      while (start < i && COORDINATORS.has(cores[start])) start++;
    }
    for (let p = start; p < i; p++) maze[p] = true;
    i = chainEnd - 1;
  }

  // Discourse "like" and "you know" (fillers only)
  const NOT_FILLER_BEFORE_LIKE = /^(i|you|we|they|he|she|would|i'd|you'd|we'd|they'd|look|looks|looked|feel|feels|felt|seem|seems|sound|sounds|just|really|don't|didn't|do|does|did|not|it's|that's|is|was|be)$/;
  for (let i = 0; i < n; i++) {
    if (cores[i] === 'like') {
      const prev = i > 0 ? tokens[i - 1] : '';
      const prevCore = i > 0 ? cores[i - 1] : '';
      const commaAfter = /,$/.test(tokens[i]);
      const commaBefore = i === 0 || /,$/.test(prev) || maze[i - 1];
      if ((commaAfter && (commaBefore || i === 0)) || (commaBefore && i > 0 && FILLED_PAUSES.has(cores[i + 1] ?? ''))) {
        if (!NOT_FILLER_BEFORE_LIKE.test(prevCore)) maze[i] = true;
      }
    }
    if (cores[i] === 'you' && cores[i + 1] === 'know') {
      const prevCore = i > 0 ? cores[i - 1] : '';
      const end = i + 2 >= n || /[,.!?]$/.test(tokens[i + 1]) || FILLED_PAUSES.has(cores[i + 2] ?? '');
      if (end && !/^(do|did|does|don't|didn't|if|would|will|can|could|you'd|what|how)$/.test(prevCore)) {
        maze[i] = true;
        maze[i + 1] = true;
      }
    }
  }

  if (!maze.some(Boolean)) return utterance;

  // Group adjacent maze words; keep sentence-final punctuation for the utterance
  const out: string[] = [];
  let group: string[] = [];
  const flush = () => {
    if (group.length > 0) {
      out.push(`(${group.join(' ')})`);
      group = [];
    }
  };
  for (let i = 0; i < n; i++) {
    const tok = tokens[i];
    if (maze[i]) {
      const terminal = /[.!?>]+$/.exec(tok)?.[0] ?? '';
      group.push(tok.replace(/[,;:.!?>]+$/, ''));
      if (i === n - 1) {
        flush();
        if (terminal) out[out.length - 1] += terminal;
      }
      continue;
    }
    flush();
    out.push(tok);
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

// ── Terminal punctuation ─────────────────────────────────────────────────────────────────────

/** True for a line that is only mazes (e.g. "(um)."), which is not a countable utterance. */
export function isMazeOnly(utterance: string): boolean {
  const stripped = utterance.replace(/\([^)]*\)/g, '').replace(/[.,!?>\s]/g, '');
  return stripped.length === 0 && /\(/.test(utterance);
}

/**
 * Ends an utterance with terminal punctuation: keeps ., ?, !; marks abandoned / trailed-off
 * thoughts with ">" (ending on a word a phrase cannot end on, a cut-off word, or "..."/"—");
 * otherwise adds "?" for question-shaped utterances and "." for the rest.
 */
export function ensureTerminal(utterance: string, abandonedHint = false): string {
  let u = utterance.replace(/\s+/g, ' ').trim();
  if (!u) return u;
  if (/(\.\.\.|…|—|--)$/.test(u)) {
    // Trailing off: abandoned (">") only when the thought is unfinished, else a normal end
    const body = u.replace(/(\.\.\.|…|—|--)$/, '').replace(/[,;:\s]+$/, '');
    const bodyTokens = body.split(' ');
    const lastWord = wordCore(bodyTokens[bodyTokens.length - 1] ?? '');
    const unfinished = CONTINUATION_WORDS.has(lastWord) || !hasVerb(bodyTokens) || /—|--$/.test(u);
    if (unfinished) return `${body}>`;
    return QUESTION_START.has(firstContentWord(bodyTokens)) ? `${body}?` : `${body}.`;
  }
  if (/[.!?>]["')\]]*$/.test(u)) return u;
  u = u.replace(/[,;:]+$/, '');
  const tokens = u.split(' ');
  const last = wordCore(tokens[tokens.length - 1]);
  if (
    abandonedHint ||
    /-$/.test(tokens[tokens.length - 1]) ||
    (CONTINUATION_WORDS.has(last) && tokens.length > 1) ||
    (SUBJECT_ONLY_PRONOUNS.has(last) && tokens.length > 1)
  ) {
    return `${u}>`;
  }
  return QUESTION_START.has(firstContentWord(tokens)) ? `${u}?` : `${u}.`;
}

/**
 * Full formatting of one stretch of continuous speech into SALT utterances. Returns each
 * utterance with the index (in the normalized stretch's word list) of its first word, so the
 * caller can time it.
 */
export function formatSpeechStretch(text: string): Array<{ text: string; firstWord: number; wordCount: number }> {
  const normalized = normalizeTimesAndPhones(text.replace(/`/g, "'").replace(/\s+/g, ' ').trim());
  const units = segmentCUnits(normalized);
  const out: Array<{ text: string; firstWord: number; wordCount: number }> = [];
  let wordIndex = 0;
  let pendingMaze: { text: string; firstWord: number } | null = null;
  for (const unit of units) {
    const count = unit.split(' ').filter(Boolean).length;
    const mazed = mazeVerbatim(unit);
    if (isMazeOnly(mazed)) {
      // Zero deletion: a filler-only piece ("(um).") attaches to the next utterance
      const bare = mazed.replace(/[.!?>]+$/, '');
      pendingMaze = pendingMaze ? { text: `${pendingMaze.text} ${bare}`, firstWord: pendingMaze.firstWord } : { text: bare, firstWord: wordIndex };
      wordIndex += count;
      continue;
    }
    const withPending = pendingMaze ? `${pendingMaze.text} ${mazed}` : mazed;
    out.push({
      text: ensureTerminal(withPending),
      firstWord: pendingMaze ? pendingMaze.firstWord : wordIndex,
      wordCount: count,
    });
    pendingMaze = null;
    wordIndex += count;
  }
  if (pendingMaze) {
    if (out.length > 0) {
      const last = out[out.length - 1];
      const term = /[.!?>]$/.exec(last.text)?.[0] ?? '.';
      last.text = `${last.text.replace(/[.!?>]$/, '')} ${pendingMaze.text}${term}`;
    } else {
      // Only fillers in the whole stretch: keep them as a maze-only line rather than dropping words
      out.push({ text: `${pendingMaze.text}.`, firstWord: pendingMaze.firstWord, wordCount: 0 });
    }
  }
  return out;
}

// ── Validation ───────────────────────────────────────────────────────────────────────────────

export interface SaltValidation {
  /** Lines with terminal punctuation enforced. */
  lines: string[];
  /** Human-readable warnings (missing punctuation fixed, words dropped, …). */
  warnings: string[];
  rawWordCount: number;
  finalWordCount: number;
  /** Lines that had no terminal punctuation before the fix. */
  missingTerminal: number;
}

/** Spoken words in a SALT line: timestamps, speaker codes and [codes] removed, maze words kept. */
export function spokenWords(text: string): string[] {
  return text
    .replace(/^\s*\[\d+:\d{2}\]\s*/, '')
    .replace(/^\s*[A-Z]{1,3}\s+(?=\S)/, (m) => (/^\s*(I|A)\s/.test(m) ? m : ''))
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/[.,!?;:>"“”]/g, ' ')
    .split(/\s+/)
    .map((w) => w.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, ''))
    .filter(Boolean);
}

/**
 * Final SALT validator: every utterance line must end with ., ?, ! or > (missing ones are
 * fixed and counted), and the words of the final transcript (maze parentheses stripped) are
 * compared with the raw ASR text so any word lost during formatting is reported.
 */
export function validateSaltTranscript(rawAsrText: string, transcriptLines: string[]): SaltValidation {
  const warnings: string[] = [];
  let missingTerminal = 0;
  const lines = transcriptLines.map((line) => {
    const body = line.replace(/^\s*(\[\d+:\d{2}\]\s*)?/, '');
    if (!body.trim() || /^[+=$]/.test(body.trim())) return line;
    if (/[.!?>]["')\]]*\s*$/.test(body)) return line;
    missingTerminal++;
    return `${line.replace(/[,;:\s]+$/, '')}.`;
  });
  if (missingTerminal > 0) {
    warnings.push(`${missingTerminal} utterance line(s) had no terminal punctuation; "." was added.`);
  }
  const raw = spokenWords(rawAsrText);
  const final = lines.flatMap((l) => spokenWords(l));
  if (final.length < raw.length) {
    const remaining = new Map<string, number>();
    for (const w of final) remaining.set(w, (remaining.get(w) ?? 0) + 1);
    const lost: string[] = [];
    for (const w of raw) {
      const c = remaining.get(w) ?? 0;
      if (c > 0) remaining.set(w, c - 1);
      else lost.push(w);
    }
    warnings.push(
      `${raw.length - final.length} word(s) from the raw transcription are missing from the SALT output${
        lost.length ? ` (e.g. ${lost.slice(0, 8).join(', ')})` : ''
      }.`
    );
  }
  return { lines, warnings, rawWordCount: raw.length, finalWordCount: final.length, missingTerminal };
}

/**
 * Initial prompt that keeps Whisper verbatim. Whisper was trained mostly on cleaned-up captions
 * and drops filled pauses and repetitions unless its context contains them; a prompt written in
 * that style makes it transcribe "um", "uh", repetitions and restarts as spoken.
 */
export const VERBATIM_ASR_PROMPT = 'Um, so, uh, I was, I was gonna say, like, you know, um, the, the dog went, uh, went home.';

/** Combines the verbatim prompt with the session's expected words (names, story vocabulary). */
export function buildAsrPrompt(verbatim: boolean, vocabulary?: string): string {
  return [verbatim ? VERBATIM_ASR_PROMPT : '', (vocabulary ?? '').trim()].filter(Boolean).join(' ');
}

/**
 * Closes an utterance that the user split off by hand: keeps existing terminal punctuation,
 * otherwise adds "?" for question-shaped utterances and "." for the rest (never ">": the user
 * decided the utterance is complete).
 */
export function closeUtterance(utterance: string): string {
  const u = utterance.replace(/\s+/g, ' ').trim().replace(/[,;:]+$/, '');
  if (!u || /[.!?>]["')\]]*$/.test(u)) return u;
  return QUESTION_START.has(firstContentWord(u.split(' '))) ? `${u}?` : `${u}.`;
}
