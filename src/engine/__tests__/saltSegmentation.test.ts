import { describe, expect, it } from 'vitest';
import { extractWhisperUtterances } from '../transcriptFormat';
import {
  ensureTerminal,
  formatSpeechStretch,
  mazeVerbatim,
  normalizeTimesAndPhones,
  segmentCUnits,
  SOFT_JOIN,
  spokenWords,
  validateSaltTranscript,
} from '../saltSegmentation';

const J = ` ${SOFT_JOIN} `;

describe('C-unit segmentation', () => {
  it('never splits mid-phrase at an ASR chunk seam or a misplaced period', () => {
    expect(segmentCUnits(`I went to the${J}store and bought some milk.`)).toEqual(['I went to the store and bought some milk.']);
    expect(segmentCUnits(`He wants the big red${J}Ball.`)).toEqual(['He wants the big red Ball.']);
    expect(segmentCUnits('I want to. Go home now.')).toEqual(['I want to. Go home now.']);
    expect(segmentCUnits(`We were playing with${J}my brother outside.`)).toEqual(['We were playing with my brother outside.']);
  });

  it('splits a disfluent run-on into one independent clause per utterance', () => {
    expect(segmentCUnits('um so I went to the park and uh he said we could go and then she ran home')).toEqual([
      'um so I went to the park',
      'and uh he said we could go',
      'and then she ran home',
    ]);
    expect(segmentCUnits('the dog was barking but I was not scared so we kept walking')).toEqual([
      'the dog was barking',
      'but I was not scared',
      'so we kept walking',
    ]);
  });

  it('keeps compound predicates and dependent clauses with their main clause', () => {
    expect(segmentCUnits('the dog ran and jumped over the log')).toEqual(['the dog ran and jumped over the log']);
    expect(segmentCUnits('When I got home, I ate dinner.')).toEqual(['When I got home, I ate dinner.']);
    expect(segmentCUnits('I ate because I was hungry.')).toEqual(['I ate because I was hungry.']);
    expect(segmentCUnits('Me and my brother went to the store.')).toEqual(['Me and my brother went to the store.']);
  });

  it('splits comma splices and a new clause after a chunk seam', () => {
    expect(segmentCUnits('I went home, he was there.')).toEqual(['I went home,', 'he was there.']);
    expect(segmentCUnits(`I like dogs${J}What do you like?`)).toEqual(['I like dogs', 'What do you like?']);
  });
});

describe('verbatim maze coding', () => {
  it('always mazes filled pauses', () => {
    expect(mazeVerbatim('um I want uh the ball.')).toBe('(um) I want (uh) the ball.');
    expect(mazeVerbatim('Um, I, I want, uh, the ball.')).toBe('(Um I) I want, (uh) the ball.');
  });

  it('mazes exact word and phrase repetitions but not emphasis', () => {
    expect(mazeVerbatim('that that one is mine.')).toBe('(that) that one is mine.');
    expect(mazeVerbatim('I went to I went to the park.')).toBe('(I went to) I went to the park.');
    expect(mazeVerbatim('It was very very big.')).toBe('It was very very big.');
    expect(mazeVerbatim('No no no.')).toBe('No no no.');
  });

  it('mazes false starts and revisions', () => {
    expect(mazeVerbatim('the meeting is at three sorry make that 3:15.')).toBe('(the meeting is at three) sorry make that 3:15.');
    expect(mazeVerbatim('I want the red, I mean the blue one.')).toBe('I want (the red) I mean the blue one.');
    expect(mazeVerbatim('I w- want it.')).toBe('I (w-) want it.');
    expect(mazeVerbatim("I'm sorry I broke it.")).toBe("I'm sorry I broke it.");
  });

  it('mazes like / you know only as fillers', () => {
    expect(mazeVerbatim('and, like, he went home.')).toBe('and, (like) he went home.');
    expect(mazeVerbatim('I like the dog.')).toBe('I like the dog.');
    expect(mazeVerbatim('It looks like a dog.')).toBe('It looks like a dog.');
    expect(mazeVerbatim('he was, you know, really tired.')).toBe('he was, (you know) really tired.');
    expect(mazeVerbatim('do you know where it is?')).toBe('do you know where it is?');
  });
});

describe('times and phone numbers', () => {
  it('uses colons in times', () => {
    expect(normalizeTimesAndPhones('We left at 10.45 a.m. and came back')).toBe('We left at 10:45 a.m. and came back');
    expect(normalizeTimesAndPhones('It starts 2.30pm sharp')).toBe('It starts 2:30 p.m. sharp');
    expect(normalizeTimesAndPhones('from 2.30 to 3.15')).toBe('from 2:30 to 3:15');
  });

  it('keeps phone numbers together', () => {
    expect(normalizeTimesAndPhones('call 555. 123. 4567 today')).toBe('call 555-123-4567 today');
    expect(normalizeTimesAndPhones('it is 555.123.4567')).toBe('it is 555-123-4567');
  });

  it('does not split an utterance at a time or phone number', () => {
    const lines = formatSpeechStretch('We left at 10.45 a.m. and then we called 555. 123. 4567 to say hi.').map((u) => u.text);
    expect(lines).toEqual(['We left at 10:45 a.m.', 'and then we called 555-123-4567 to say hi.']);
  });
});

describe('terminal punctuation and validation', () => {
  it('ends every utterance with . ? ! or >', () => {
    expect(ensureTerminal('he went home')).toBe('he went home.');
    expect(ensureTerminal('where did he go')).toBe('where did he go?');
    expect(ensureTerminal('and then he went to the')).toBe('and then he went to the>');
    expect(ensureTerminal('I was gonna...')).toBe('I was gonna>');
    expect(ensureTerminal('I went to the park...')).toBe('I went to the park.');
    expect(ensureTerminal('and then the dog—')).toBe('and then the dog>');
    expect(ensureTerminal('Wow!')).toBe('Wow!');
  });

  it('keeps every spoken word (zero deletion) including filler-only pieces', () => {
    const raw = 'um. so um I went to the park and uh he said we could go and then she ran home';
    const out = formatSpeechStretch(raw).map((u) => u.text);
    expect(out.every((l) => /[.!?>]$/.test(l))).toBe(true);
    expect(out.flatMap(spokenWords)).toEqual(spokenWords(raw));
    expect(out[0]).toMatch(/^\(um\)/);
  });

  it('fixes missing terminal punctuation and reports dropped words', () => {
    const v = validateSaltTranscript('I went to the park and um saw a dog', ['[0:01] I went to the park', '[0:03] and (um) saw a dog.']);
    expect(v.missingTerminal).toBe(1);
    expect(v.lines[0]).toBe('[0:01] I went to the park.');
    expect(v.warnings.some((w) => /dropped|missing from the SALT output/.test(w))).toBe(false);
    const dropped = validateSaltTranscript('I went to the um big park', ['[0:01] I went to the park.']);
    expect(dropped.warnings.some((w) => /2 word\(s\)/.test(w) && /um/.test(w))).toBe(true);
  });
});

describe('end to end: ASR chunks → SALT lines (issues from a 10-minute recording)', () => {
  const chunks: Array<{ timestamp: [number, number | null]; text: string }> = [
    // A clause split mid-phrase across two chunks
    { timestamp: [0, 2.4], text: ' So we were going to the' },
    { timestamp: [2.5, 4.8], text: ' big park near my house' },
    // A disfluent run-on with fillers and a repetition
    { timestamp: [5.0, 12.0], text: ' um and I I saw a dog and uh it was barking and my brother got scared so we ran home' },
    // A filler-only chunk after a pause
    { timestamp: [14.0, 14.6], text: ' Uh.' },
    // Times and a phone number written with periods
    { timestamp: [17.0, 22.0], text: ' The meeting is at 10.45 a.m. and you can call 555. 123. 4567 if you are late' },
    { timestamp: [22.4, 24.0], text: ' and then after 2.30pm we' },
  ];
  const lines = extractWhisperUtterances(chunks).map((u) => u.text);

  it('stitches the split clause and splits the run-on into C-units', () => {
    expect(lines[0]).toBe('So we were going to the big park near my house.');
    expect(lines.slice(1, 4)).toEqual(['(um) and (I) I saw a dog.', 'and (uh) it was barking.', 'and my brother got scared.']);
    expect(lines[4]).toMatch(/^so we ran home/);
  });

  it('keeps the filler-only chunk (zero deletion) as a maze', () => {
    expect(lines.join(' ')).toMatch(/\(Uh\)/);
  });

  it('normalizes times and keeps the phone number on one line', () => {
    expect(lines).toContain('The meeting is at 10:45 a.m.');
    expect(lines.some((l) => l.includes('555-123-4567'))).toBe(true);
    expect(lines).toContain('and you can call 555-123-4567 if you are late.');
    expect(lines).toContain('and then after 2:30 p.m. we>'); // trailed off: abandoned
  });

  it('ends every line with terminal punctuation and loses no word', () => {
    expect(lines.every((l) => /[.!?>]$/.test(l))).toBe(true);
    const v = validateSaltTranscript(chunks.map((c) => c.text).join(' '), lines);
    expect(v.missingTerminal).toBe(0);
    expect(v.warnings).toEqual([]);
  });
});

