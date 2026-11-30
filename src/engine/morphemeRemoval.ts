/**
 * Removes SALT bound-morpheme slash coding added by "Morphemes" (dog/s → dogs, walk/ed → walked,
 * go/3s → goes, run/ing → running, John/z → John's, it/'s → it's, did/n't → didn't).
 *
 * When morphemes are added, the original spelling of every coded word is remembered
 * (`buildMorphemeOriginals`), so removal restores the exact word that was there ("babies",
 * "stopped", "ran" stays "ran"). Words coded by hand, or added later, are rejoined with regular
 * English spelling rules. Grammar-check omission codes (walk/*3s), mazes, bracket codes, part-
 * of-speech codes and everything else are left untouched.
 */

/** Coded word (lowercase, e.g. "baby/s") → original spelling (lowercase, e.g. "babies"). */
export type MorphemeOriginals = Record<string, string>;

const SUFFIX = "(?:s|z|ed|3s|ing|'s|n't|'t|'ll|'m|'d|'re|'ve)";
/** A morpheme-coded word; never an omission code (walk/*3s) or a longer slash run. */
const CODED_WORD_RE = new RegExp(`(?<![A-Za-z0-9'/*])([A-Za-z][A-Za-z0-9']*)\\/(${SUFFIX})(?![A-Za-z0-9'*/])`, 'g');
const WHOLE_CODED_WORD_RE = new RegExp(`^[A-Za-z][A-Za-z0-9']*\\/${SUFFIX}$`);

/** Splits text into parts outside [...] (even indexes) and bracket codes (odd indexes). */
function splitBrackets(text: string): string[] {
  return text.split(/(\[[^\]\n]*\])/);
}

export function hasMorphemeCodes(text: string): boolean {
  return splitBrackets(text).some((part, i) => i % 2 === 0 && new RegExp(CODED_WORD_RE.source).test(part));
}

/** One-syllable consonant–vowel–consonant words double their last letter: stop → stopped. */
function doublesFinal(stem: string): boolean {
  const s = stem.toLowerCase();
  if (!/^[^aeiou]*[aeiou][bdgklmnprtv]$/.test(s)) return false;
  return (s.match(/[aeiou]+/g) ?? []).length === 1;
}

function addS(stem: string, verb: boolean): string {
  const s = stem.toLowerCase();
  if (verb) {
    if (s === 'have') return `${stem.slice(0, -2)}s`;
    if (s === 'go' || s === 'do') return `${stem}es`;
  }
  if (/[^aeiou]y$/.test(s)) return `${stem.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/.test(s)) return `${stem}es`;
  return `${stem}s`;
}

function addEd(stem: string): string {
  const s = stem.toLowerCase();
  if (s.endsWith('e')) return `${stem}d`;
  if (/[^aeiou]y$/.test(s)) return `${stem.slice(0, -1)}ied`;
  if (doublesFinal(s)) return `${stem}${stem.slice(-1)}ed`;
  return `${stem}ed`;
}

function addIng(stem: string): string {
  const s = stem.toLowerCase();
  if (s.endsWith('ie')) return `${stem.slice(0, -2)}ying`;
  if (s.endsWith('e') && !/(?:ee|ye|oe)$/.test(s) && s.length > 2) return `${stem.slice(0, -1)}ing`;
  if (doublesFinal(s)) return `${stem}${stem.slice(-1)}ing`;
  return `${stem}ing`;
}

/** Regular English spelling of stem + suffix. */
export function joinMorpheme(stem: string, suffix: string): string {
  switch (suffix) {
    case 's':
      return addS(stem, false);
    case '3s':
      return addS(stem, true);
    case 'z':
      return `${stem}'s`;
    case 'ed':
      return addEd(stem);
    case 'ing':
      return addIng(stem);
    default:
      return `${stem}${suffix}`; // contractions: it/'s → it's, did/n't → didn't, can/'t → can't
  }
}

/** Gives `word` the capitalization of `model` (first letter / all caps). */
function matchCase(model: string, word: string): string {
  if (!word) return word;
  if (model.length > 1 && model === model.toUpperCase() && model !== model.toLowerCase()) return word.toUpperCase();
  if (model[0] !== model[0].toLowerCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

/** Strips punctuation around a whitespace token, keeping inner apostrophes and slashes. */
function core(token: string): string {
  return token.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '').replace(/\[[^\]]*\]$/, '');
}

/**
 * Remembers the original spelling of each word "Morphemes" coded, by comparing the text before
 * and after coding line by line (lines whose word count changed are skipped).
 */
export function buildMorphemeOriginals(before: string, after: string, previous: MorphemeOriginals = {}): MorphemeOriginals {
  const out: MorphemeOriginals = { ...previous };
  const beforeLines = before.split(/\r?\n/).filter((l) => l.trim());
  const afterLines = after.split(/\r?\n/).filter((l) => l.trim());
  if (beforeLines.length !== afterLines.length) return out;
  beforeLines.forEach((line, li) => {
    const a = line.trim().split(/\s+/);
    const b = afterLines[li].trim().split(/\s+/);
    if (a.length !== b.length) return;
    a.forEach((orig, wi) => {
      const coded = core(b[wi].replace(/\[[^\]]*\]/g, ''));
      const original = core(orig.replace(/\[[^\]]*\]/g, ''));
      if (original.includes('/') || !original) return;
      if (!WHOLE_CODED_WORD_RE.test(coded)) return;
      const key = coded.toLowerCase();
      if (!(key in out)) out[key] = original.toLowerCase();
    });
  });
  return out;
}

/** Removes bound-morpheme slash coding from a transcript, keeping all other SALT coding. */
export function removeInflectionalMorphemes(text: string, originals: MorphemeOriginals = {}): string {
  return text
    .split(/\r?\n/)
    .map((line) =>
      splitBrackets(line)
        .map((part, i) =>
          i % 2 === 1
            ? part
            : part.replace(CODED_WORD_RE, (match, stem: string, suffix: string) => {
                const known = originals[match.toLowerCase()];
                return known ? matchCase(stem, known) : joinMorpheme(stem, suffix);
              })
        )
        .join('')
    )
    .join('\n');
}
