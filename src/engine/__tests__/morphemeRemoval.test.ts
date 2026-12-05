import { describe, expect, it } from 'vitest';
import { addInflectionalMorphemes } from '../saltConventions';
import {
  buildMorphemeOriginals,
  hasMorphemeCodes,
  joinMorpheme,
  removeInflectionalMorphemes,
} from '../morphemeRemoval';

describe('removing bound morpheme coding', () => {
  it('restores the exact original text after Morphemes was applied', () => {
    const before = [
      "[0:01] C The babies were crying and the dogs stopped.",
      "[0:04] C He goes home, it's John's car.",
      "[0:07] C I'm sure they didn't see the boxes.",
    ].join('\n');
    const coded = addInflectionalMorphemes(before, ['C', 'E']);
    expect(hasMorphemeCodes(coded)).toBe(true);
    const originals = buildMorphemeOriginals(before, coded);
    expect(removeInflectionalMorphemes(coded, originals)).toBe(before);
  });

  it('rejoins hand-coded morphemes with regular spelling', () => {
    expect(joinMorpheme('dog', 's')).toBe('dogs');
    expect(joinMorpheme('baby', 's')).toBe('babies');
    expect(joinMorpheme('box', 's')).toBe('boxes');
    expect(joinMorpheme('go', '3s')).toBe('goes');
    expect(joinMorpheme('walk', 'ed')).toBe('walked');
    expect(joinMorpheme('stop', 'ed')).toBe('stopped');
    expect(joinMorpheme('like', 'ed')).toBe('liked');
    expect(joinMorpheme('cry', 'ed')).toBe('cried');
    expect(joinMorpheme('run', 'ing')).toBe('running');
    expect(joinMorpheme('make', 'ing')).toBe('making');
    expect(joinMorpheme('play', 'ing')).toBe('playing');
    expect(joinMorpheme('John', 'z')).toBe("John's");
    expect(joinMorpheme('can', "'t")).toBe("can't");
    expect(removeInflectionalMorphemes("C I/'m walk/ing to Mom/z house.")).toBe("C I'm walking to Mom's house.");
  });

  it('keeps every other SALT code', () => {
    const line = '[0:02] C (the dog/s) the dog/s[N] walk/*3s home [EW:goed] and eat/ed[V] {laughs}.';
    expect(removeInflectionalMorphemes(line)).toBe('[0:02] C (the dogs) the dogs[N] walk/*3s home [EW:goed] and eated[V] {laughs}.');
    expect(hasMorphemeCodes('C he walk/*3s home [EW:went/goed].')).toBe(false);
  });
});
