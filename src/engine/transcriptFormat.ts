import type { ClientInfo, SpeakerAliases, UtteranceLine } from '../types/saltify';
import { closeUtterance, formatSpeechStretch, isMazeOnly, mazeVerbatim, SOFT_JOIN } from './saltSegmentation';

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatDurationPadded(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function parseTimestampToSeconds(timestamp: string): number | null {
  const clean = timestamp.replace(/[[\]]/g, '').trim();
  const match = clean.match(/^(\d+):(\d{2})$/);
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

/** Abbreviations that end in "." but do not end a sentence. */
const NON_TERMINAL_ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|Mt|vs|etc|e\.g|i\.e)\.$/i;


/**
 * Codes disfluencies as SALT mazes without deleting words (see saltSegmentation.mazeVerbatim):
 * fillers, repetitions, false starts / revisions and filler "like" / "you know".
 * Text already containing parentheses (hand-coded) is returned unchanged.
 */
export function applyAutoMazes(sentence: string): string {
  return mazeVerbatim(sentence);
}

/**
 * Splits text into sentences on . ! ? without breaking after abbreviations like "Mr." or "Dr.".
 */
export function splitIntoUtterances(text: string): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const sentences: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    current.push(word);
    if (/[.!?]["')\]]*$/.test(word) && !NON_TERMINAL_ABBREVIATIONS.test(word)) {
      sentences.push(current.join(' '));
      current = [];
    }
  }
  if (current.length > 0) sentences.push(current.join(' '));
  return sentences;
}

export interface FormattedWhisperUtterance {
  startSec: number;
  endSec: number;
  timestampStr: string;
  text: string;
}

/** Gap (s) between ASR chunks that ends a stretch of continuous speech (likely a turn change). */
export const STITCH_GAP_SEC = 1.0;

/**
 * Extracts SALT utterances from ASR chunks.
 *
 * Utterance breaks are decoupled from ASR chunk boundaries: consecutive chunks are first
 * stitched into stretches of continuous speech (a pause of STITCH_GAP_SEC or more ends a
 * stretch), each stretch is segmented into complete C-units with verbatim maze coding and
 * terminal punctuation (see saltSegmentation), and each utterance is then timed from the
 * chunk timestamps by word position. Start times snap to a nearby detected speech region.
 */
export function extractWhisperUtterances(
  chunks: Array<{ timestamp: [number, number | null]; text: string }>,
  /** Detected speech regions (seconds); utterance starts snap to them for accurate timestamps. */
  speechRegions?: Array<{ start: number; end: number }>
): FormattedWhisperUtterance[] {
  // 1) Clean chunks and resolve missing end times
  const clean = chunks
    .map((chunk, ci) => {
      const startSec = Math.max(0, chunk.timestamp?.[0] ?? 0);
      const nextStart = ci + 1 < chunks.length ? (chunks[ci + 1].timestamp?.[0] ?? null) : null;
      const rawEnd = chunk.timestamp?.[1] ?? nextStart ?? startSec + 3.0;
      const text = chunk.text
        .replace(/`/g, "'")
        .replace(/\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|Mt)\.(?=\s+[A-Za-z])/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
      return { startSec, endSec: Math.max(startSec + 0.4, rawEnd), text };
    })
    .filter((c) => c.text.length > 0);

  // 2) Stitch continuous speech (soft joins at chunk seams)
  const stretches: Array<typeof clean> = [];
  for (const c of clean) {
    const last = stretches[stretches.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && c.startSec - prev.endSec < STITCH_GAP_SEC) last.push(c);
    else stretches.push([c]);
  }

  const utterances: FormattedWhisperUtterance[] = [];
  for (const stretch of stretches) {
    const text = stretch.map((c) => c.text).join(` ${SOFT_JOIN} `);
    const formatted = formatSpeechStretch(text);
    if (formatted.length === 0) continue;

    // Zero deletion: a stretch that is only fillers ("Uh.") joins the previous utterance
    // instead of becoming an uncountable maze-only line (or being dropped)
    if (formatted.length === 1 && isMazeOnly(formatted[0].text) && utterances.length > 0) {
      const prevU = utterances[utterances.length - 1];
      const term = /[.!?>]$/.exec(prevU.text)?.[0] ?? '.';
      prevU.text = `${prevU.text.replace(/[.!?>]$/, '')} ${formatted[0].text.replace(/[.!?>]$/, '')}${term}`;
      continue;
    }

    // 3) Time each utterance by word position across the stretch's chunks
    const counts = stretch.map((c) => c.text.split(' ').filter(Boolean).length);
    const totalRaw = counts.reduce((a, b) => a + b, 0);
    const totalNorm = Math.max(
      1,
      formatted.reduce((n, u) => Math.max(n, u.firstWord + u.wordCount), 0)
    );
    const timeAtWord = (normIndex: number) => {
      const rawIndex = Math.min(totalRaw, (normIndex * totalRaw) / totalNorm);
      let acc = 0;
      for (let k = 0; k < stretch.length; k++) {
        if (rawIndex < acc + counts[k] || k === stretch.length - 1) {
          const frac = counts[k] > 0 ? Math.min(1, Math.max(0, (rawIndex - acc) / counts[k])) : 0;
          return stretch[k].startSec + frac * (stretch[k].endSec - stretch[k].startSec);
        }
        acc += counts[k];
      }
      return stretch[stretch.length - 1].endSec;
    };
    const stretchStart = stretch[0].startSec;
    const stretchEnd = stretch[stretch.length - 1].endSec;
    const inside = (speechRegions ?? []).filter(
      (r) => Math.min(r.end, stretchEnd) - Math.max(r.start, stretchStart) > 0.1
    );

    // One detected speech region per utterance: each utterance takes its region's timing
    const oneRegionEach = formatted.length > 1 && inside.length === formatted.length;

    formatted.forEach((u, ui) => {
      let start = ui === 0 ? stretchStart : oneRegionEach ? Math.max(stretchStart, inside[ui].start) : timeAtWord(u.firstWord);
      if (ui > 0 && !oneRegionEach && inside.length > 0) {
        const near = inside
          .map((r) => r.start)
          .filter((t) => t > stretchStart + 0.1 && t < stretchEnd)
          .sort((a, b) => Math.abs(a - start) - Math.abs(b - start))[0];
        if (near !== undefined && Math.abs(near - start) <= 1) start = near;
      }
      const prevStart = utterances.length > 0 ? utterances[utterances.length - 1].startSec : -1;
      start = Math.max(start, prevStart + 0.01);
      const end =
        ui === formatted.length - 1
          ? stretchEnd
          : oneRegionEach
            ? Math.min(stretchEnd, inside[ui].end)
            : timeAtWord(formatted[ui + 1].firstWord);
      utterances.push({
        startSec: start,
        endSec: Math.max(start + 0.25, end),
        timestampStr: formatTimestamp(start),
        text: u.text,
      });
    });
  }
  return utterances;
}

/**
 * Formats Whisper segments into Saltify's standard `[M:SS] utterance` line format,
 * matching diarizationAndTranscription.formatTranscriptionWithTimestamps().
 * Splits multi-sentence segments into utterances and codes fillers/repetitions as SALT mazes.
 */
export function formatWhisperChunks(
  chunks: Array<{ timestamp: [number, number | null]; text: string }>,
  speechRegions?: Array<{ start: number; end: number }>
): string {
  return extractWhisperUtterances(chunks, speechRegions)
    .map((u) => `[${u.timestampStr}] ${u.text}`)
    .join('\n');
}

/**
 * True when an utterance body can be split before word `wordIndex`: not at the first word, and
 * not inside a maze "( … )" or a bracket code "[ … ]" (those must stay whole).
 */
export function canSplitBefore(body: string, wordIndex: number): boolean {
  const tokens = body.split(/\s+/).filter(Boolean);
  if (wordIndex <= 0 || wordIndex >= tokens.length) return false;
  const left = tokens.slice(0, wordIndex).join(' ');
  const open = (ch: string, close: string) => (left.split(ch).length - 1) - (left.split(close).length - 1);
  return open('(', ')') <= 0 && open('[', ']') <= 0 && open('{', '}') <= 0;
}

/**
 * Splits utterance line `lineIndex` into two utterances before word `wordIndex` (whitespace
 * tokens of its body). Both lines keep the speaker label; the first gets terminal punctuation;
 * the second gets a timestamp estimated from the word's position between this line's time and the
 * next timestamped line. Returns the new transcript text, or null when the split is not possible.
 */
export function splitUtteranceLine(
  text: string,
  aliases: SpeakerAliases,
  lineIndex: number,
  wordIndex: number
): string | null {
  const lines = parseUtteranceLines(text, aliases);
  const line = lines[lineIndex];
  if (!line || !canSplitBefore(line.body, wordIndex)) return null;
  const tokens = line.body.split(/\s+/).filter(Boolean);
  const first = closeUtterance(tokens.slice(0, wordIndex).join(' '));
  const second = tokens.slice(wordIndex).join(' ');
  const speakerPart = line.speaker ? `${line.speaker} ` : '';

  let secondTs = '';
  if (line.timestampSec !== null) {
    const next = lines.slice(lineIndex + 1).find((l) => l.timestampSec !== null && l.timestampSec >= (line.timestampSec ?? 0));
    const span = next?.timestampSec != null ? next.timestampSec - line.timestampSec : tokens.length * 0.4;
    const t = line.timestampSec + (span * wordIndex) / tokens.length;
    secondTs = `[${formatTimestamp(t)}] `;
  }
  const firstTs = line.timestampStr ? `[${line.timestampStr}] ` : '';
  const rawLines = text.split(/\r?\n/);
  rawLines.splice(lineIndex, 1, `${firstTs}${speakerPart}${first}`, `${secondTs}${speakerPart}${second}`);
  return rawLines.join('\n');
}

/**
 * Parses a transcript into structured utterance lines with timestamps & speaker labels.
 */
export function parseUtteranceLines(
  text: string,
  aliases: SpeakerAliases
): UtteranceLine[] {
  const rawLines = text.split(/\r?\n/);
  const s1 = aliases.speaker1.trim() || 'C';
  const s2 = aliases.speaker2.trim() || 'E';

  const s1Candidates = [...new Set([s1, 'Speaker 1', 'C'])].sort((a, b) => b.length - a.length);
  const s2Candidates = [...new Set([s2, 'Speaker 2', 'E'])].sort((a, b) => b.length - a.length);

  return rawLines.map((raw, index) => {
    let remaining = raw.trim();
    let timestampStr: string | null = null;
    let timestampSec: number | null = null;
    let speaker: string | null = null;
    let speakerSlot: 'speaker1' | 'speaker2' | null = null;

    const tsMatch = remaining.match(/^\[(\d+:\d{2})\]\s*/);
    if (tsMatch) {
      timestampStr = tsMatch[1];
      timestampSec = parseTimestampToSeconds(tsMatch[1]);
      remaining = remaining.slice(tsMatch[0].length);
    }

    const matchCandidate = (candidates: string[], slot: 'speaker1' | 'speaker2'): boolean => {
      for (const candidate of candidates) {
        const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`^(${escaped})(?:\\s+|$)`);
        const m = remaining.match(re);
        if (m) {
          speaker = m[1];
          speakerSlot = slot;
          remaining = remaining.slice(m[0].length).trimStart();
          return true;
        }
      }
      return false;
    };

    if (!matchCandidate(s1Candidates, 'speaker1')) {
      matchCandidate(s2Candidates, 'speaker2');
    }

    return {
      index,
      raw,
      timestampStr,
      timestampSec,
      speaker,
      speakerSlot,
      body: remaining,
    };
  });
}

/**
 * Applies a speaker label (or clears it if null) to specific 0-based line indices.
 * Replaces any previous speaker label cleanly while keeping timestamps intact.
 */
export function applySpeakerLabelsToLines(
  text: string,
  lineIndices: ReadonlySet<number>,
  targetSpeaker: string | null,
  aliases: SpeakerAliases
): string {
  const parsed = parseUtteranceLines(text, aliases);
  return parsed
    .map((line) => {
      if (!lineIndices.has(line.index) || !line.raw.trim()) {
        return line.raw;
      }
      const tsPart = line.timestampStr ? `[${line.timestampStr}] ` : '';
      const spkPart = targetSpeaker ? `${targetSpeaker} ` : '';
      return `${tsPart}${spkPart}${line.body}`.trimEnd();
    })
    .join('\n');
}

/**
 * Rewrites existing speaker prefixes across a transcript when speaker aliases change,
 * matching components/audio_menu.py customizeSpeakerAliases().
 */
export function remapSpeakerAliases(
  text: string,
  previousAliases: SpeakerAliases,
  nextAliases: SpeakerAliases
): string {
  if (!text.trim()) return text;
  const parsed = parseUtteranceLines(text, previousAliases);
  const next1 = nextAliases.speaker1.trim() || 'C';
  const next2 = nextAliases.speaker2.trim() || 'E';

  return parsed
    .map((line) => {
      if (!line.raw.trim() || !line.speakerSlot) {
        return line.raw;
      }
      const tsPart = line.timestampStr ? `[${line.timestampStr}] ` : '';
      const newSpeaker = line.speakerSlot === 'speaker1' ? next1 : next2;
      return `${tsPart}${newSpeaker} ${line.body}`.trimEnd();
    })
    .join('\n');
}

/**
 * Swaps Speaker 1 and Speaker 2 labels across all labeled utterances in a transcript.
 */
export function swapSpeakersInTranscript(
  text: string,
  aliases: SpeakerAliases
): string {
  if (!text.trim()) return text;
  const parsed = parseUtteranceLines(text, aliases);
  const s1 = aliases.speaker1.trim() || 'C';
  const s2 = aliases.speaker2.trim() || 'E';

  return parsed
    .map((line) => {
      if (!line.raw.trim() || !line.speakerSlot) {
        return line.raw;
      }
      const tsPart = line.timestampStr ? `[${line.timestampStr}] ` : '';
      const swapped = line.speakerSlot === 'speaker1' ? s2 : s1;
      return `${tsPart}${swapped} ${line.body}`.trimEnd();
    })
    .join('\n');
}

/**
 * Strips leading `[M:SS] ` timestamps from every line (for Word/SALT export).
 */
export function stripTimestamps(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\[\d+:\d{2}\]\s*/, ''))
    .join('\n')
    .trim();
}

/**
 * Builds standard SALT Software transcript header lines from ClientInfo and speaker aliases.
 */
export function buildSaltHeader(
  clientInfo: ClientInfo,
  aliases: SpeakerAliases
): string {
  const s1 = aliases.speaker1.trim() || 'C';
  const s2 = aliases.speaker2.trim() || 'E';
  const lines: string[] = [`$ ${s1 === 'C' ? 'Child' : s1}, ${s2 === 'E' ? 'Examiner' : s2}`];

  if (clientInfo.name.trim()) lines.push(`+ Name: ${clientInfo.name.trim()}`);
  if (clientInfo.gender.trim()) lines.push(`+ Gender: ${clientInfo.gender.trim()}`);
  if (clientInfo.dateOfBirth.trim()) lines.push(`+ DOB: ${clientInfo.dateOfBirth.trim()}`);
  if (clientInfo.dateOfSample.trim()) lines.push(`+ DOE: ${clientInfo.dateOfSample.trim()}`);
  if (clientInfo.age.trim()) lines.push(`+ CA: ${clientInfo.age.trim()}`);
  if (clientInfo.examinerName.trim()) lines.push(`+ Examiner: ${clientInfo.examinerName.trim()}`);
  if (clientInfo.samplingContext.trim()) lines.push(`+ Context: ${clientInfo.samplingContext.trim()}`);

  return lines.join('\n');
}

/**
 * Builds plain readable Client Info header lines (matching client_info.py __str__).
 */
export function buildReadableClientHeader(clientInfo: ClientInfo): string {
  const pairs: Array<[string, string]> = [
    ['Name', clientInfo.name],
    ['Age', clientInfo.age],
    ['Gender', clientInfo.gender],
    ['Date of Birth', clientInfo.dateOfBirth],
    ['Date of Sample', clientInfo.dateOfSample],
    ['Examiner Name', clientInfo.examinerName],
    ['Sampling Context', clientInfo.samplingContext],
  ];
  return pairs
    .filter(([, v]) => v.trim().length > 0)
    .map(([k, v]) => `${k}: ${v.trim()}`)
    .join('\n');
}
