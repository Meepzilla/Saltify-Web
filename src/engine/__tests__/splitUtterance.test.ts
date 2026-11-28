import { describe, expect, it } from 'vitest';
import { canSplitBefore, splitUtteranceLine } from '../transcriptFormat';
import { splitFlagsInMap } from '../wordConfidence';

const aliases = { speaker1: 'C', speaker2: 'E' };

describe('splitting one utterance into two', () => {
  it('splits before the chosen word, keeping speaker and closing the first part', () => {
    const text = '[0:10] C I saw a dog and he was barking at me.\n[0:20] E Oh wow!';
    const out = splitUtteranceLine(text, aliases, 0, 5); // before "he"
    expect(out).toBe('[0:10] C I saw a dog and.\n[0:15] C he was barking at me.\n[0:20] E Oh wow!');
    // More natural: split before "and" — the conjunction starts the new C-unit
    expect(splitUtteranceLine(text, aliases, 0, 4)).toBe(
      '[0:10] C I saw a dog.\n[0:14] C and he was barking at me.\n[0:20] E Oh wow!'
    );
  });

  it('adds a question mark when the first part is a question', () => {
    const out = splitUtteranceLine('[1:00] E what did you see the dog ran away.', aliases, 0, 4);
    expect(out?.split('\n')[0]).toBe('[1:00] E what did you see?');
  });

  it('works without timestamps or speaker labels', () => {
    expect(splitUtteranceLine('I like cats I like dogs.', aliases, 0, 3)).toBe('I like cats.\nI like dogs.');
  });

  it('does not split at the first word or inside a maze or code', () => {
    expect(canSplitBefore('(um I) I want it.', 1)).toBe(false); // inside "(um I)"
    expect(canSplitBefore('(um I) I want it.', 2)).toBe(true);
    expect(canSplitBefore('He goed[EW:went] home.', 1)).toBe(true);
    expect(canSplitBefore('I want it.', 0)).toBe(false);
    expect(splitUtteranceLine('[0:01] C (um I) I want it.', aliases, 0, 1)).toBeNull();
  });

  it('moves uncertain-word flags to the new lines', () => {
    const map = { 'i saw a dog and he was barking': [{ i: 3, w: 'dog', p: 0.4 }, { i: 7, w: 'barking', p: 0.5 }] };
    const next = splitFlagsInMap(map, 'I saw a dog and he was barking.', 'I saw a dog.', 'and he was barking.', 4);
    expect(next?.['i saw a dog']).toEqual([{ i: 3, w: 'dog', p: 0.4 }]);
    expect(next?.['and he was barking']).toEqual([{ i: 3, w: 'barking', p: 0.5 }]);
  });
});
