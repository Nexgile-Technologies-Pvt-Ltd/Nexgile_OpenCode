import { describe, expect, it } from 'bun:test';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { followsFromPage, isNoSourceNamed, NO_SOURCE_NAMED, RULE_REASON_MAX_CHARS } from '../rule-certainty.ts';

describe('DPH-5: the reason beside a criterion that follows from the page', () => {
  it('names the words in every language of a document, in one line, and fits where a reason is kept', () => {
    expect(followsFromPage(' the clerk\n may approve ', 'en')).toBe('It follows from “the clerk may approve” on this page.');
    for (const language of SPEC_LANGUAGES) {
      const long = followsFromPage('ä'.repeat(1_000), language);
      expect([Array.from(long).length, long.includes('ä…')]).toEqual([RULE_REASON_MAX_CHARS, true]);
      expect(isNoSourceNamed(followsFromPage('x', language))).toBe(false);
    }
  });
});

describe('DPH-4: the reason beside a rule for which no source was named', () => {
  it('stands in every language of a document, each its own, and fits where a reason is kept', () => {
    const words = SPEC_LANGUAGES.map((language) => NO_SOURCE_NAMED[language]);
    expect(new Set(words).size).toBe(SPEC_LANGUAGES.length);
    for (const text of words) expect([isNoSourceNamed(text), text.length <= RULE_REASON_MAX_CHARS]).toEqual([true, true]);
  });

  it('is told from a reason that an agent gave, and from none', () => {
    for (const reason of ['The agent named no source for it, but the brief hints at it.', 'the agent named no source for it.', '', null, undefined]) expect(isNoSourceNamed(reason)).toBe(false);
  });
});
