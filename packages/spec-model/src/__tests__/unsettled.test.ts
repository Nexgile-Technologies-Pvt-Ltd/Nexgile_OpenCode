import { describe, expect, test } from 'bun:test';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { askedIn, decidedFlagLines, isUnsettledHeading, notLookedAt, openFlagLines, questionKey, restsOnMarkdown, settledHeading, settledMarkdown, unsettledHeading, unsettledIn, unsettledMarkdown, withoutUnsettled, withUnsettled, type PromptFlag, type Unsettled, withoutFlagKeys } from '../unsettled.ts';

const flag = (over: Partial<Unsettled> = {}): Unsettled => ({
  question: 'How long can a paid order be cancelled?',
  page: { title: 'Cancel an order', address: '/specs/features/cancel-an-order.md' },
  number: 'AC-ORD-1.4',
  today: 'never, once it is paid #[[file:acme-dev/shop//src/cancel.ts#L10-L20]]',
  otherwise: 'payments needs a way to give the money back',
  ...over,
});
const languages = [...SPEC_LANGUAGES];

describe('what is not settled, at the beginning of a design (DGN-3)', () => {
  test('a feature without an open flag has no such section', () => {
    expect(unsettledMarkdown([], 'en')).toBe('');
  });

  test('one paragraph for each flag: the question first, where it stands, what the code does today, and what changes', () => {
    expect(unsettledMarkdown([flag(), flag({ question: 'Who may cancel?', number: null })], 'en')).toBe(
      [
        '## Not settled yet',
        '**How long can a paid order be cancelled?** ([Cancel an order](/specs/features/cancel-an-order.md), AC-ORD-1.4) This design says what the code does today: never, once it is paid #[[file:acme-dev/shop//src/cancel.ts#L10-L20]]. If it is decided the other way: payments needs a way to give the money back.',
        '**Who may cancel?** ([Cancel an order](/specs/features/cancel-an-order.md)) This design says what the code does today: never, once it is paid #[[file:acme-dev/shop//src/cancel.ts#L10-L20]]. If it is decided the other way: payments needs a way to give the money back.',
      ].join('\n\n'),
    );
  });

  test.each(languages)('in %s it is read again as it was written, whatever the question holds', (language) => {
    for (const question of ['How long?', '**Bold** and `code` | a [link](x) #1 <b>', 'Wie lange kann eine bezahlte Bestellung storniert werden?', '支払い済みの注文はキャンセルできますか？', 'هل يمكن إلغاء الطلب؟', 'a \\ b * c']) {
      const [found, ...more] = unsettledIn(unsettledMarkdown([flag({ question })], language));
      expect(more).toEqual([]);
      expect(found).toEqual({ key: questionKey(question), today: `${flag().today}.`, otherwise: `${flag().otherwise}.` });
    }
  });

  test('a question over several lines stays one paragraph', () => {
    const text = unsettledMarkdown([flag({ question: 'One\n\n## Two\nthree?', today: 'a\n\n- b', otherwise: 'c\r\nd' })], 'en');
    expect(text.split('\n')).toHaveLength(3);
    expect(unsettledIn(text)).toEqual([{ key: 'one two three?', today: 'a - b.', otherwise: 'c d.' }]);
  });

  test('only paragraphs of that section that still say it is open are found', () => {
    const own = unsettledMarkdown([flag()], 'en');
    const elsewhere = `## Decisions\n\n${own.split('\n\n')[1]}`;
    expect(unsettledIn(elsewhere)).toEqual([]);
    expect(unsettledIn(`${own}\n\n${elsewhere}`)).toHaveLength(1);
    const settled = settledMarkdown({ question: flag().question, answer: '24 hours', day: '31 December 2026', today: 'never', otherwise: 'x' }, 'en');
    expect(unsettledIn(`## Not settled yet\n\n${settled}`)).toEqual([]);
    // a person wrote it anew in their own words
    expect(unsettledIn('## Not settled yet\n\n**How long?** We do not know.')).toEqual([]);
  });

  test('once it is decided: what was decided, what the code did, and what has to change for it', () => {
    const [found] = unsettledIn(unsettledMarkdown([flag()], 'en'));
    expect(settledMarkdown({ ...found!, question: flag().question, answer: '24 hours, as the handbook says', day: '31 December 2026' }, 'en')).toBe(
      '**How long can a paid order be cancelled?** Decided on 31 December 2026: 24 hours, as the handbook says. When this design was written, the code did this: never, once it is paid #[[file:acme-dev/shop//src/cancel.ts#L10-L20]]. Where that is not what was decided, this has to change: payments needs a way to give the money back.',
    );
    expect(settledMarkdown({ question: 'Who?', answer: null, day: '1 January 2027', today: null, otherwise: null }, 'en')).toBe('**Who?** Closed on 1 January 2027, without an answer in words.');
  });

  test('words of others are no Markdown; a link of the agent into the code is one', () => {
    const text = unsettledMarkdown([flag({ question: '![x](http://evil.example/a.png) <img src=x>', page: { title: 'A [b](c) *d*', address: '/specs/features/a.md' }, number: 'AC-1 **x**' })], 'en');
    expect(text).toContain('**!\\[x\\](http://evil.example/a.png) \\<img src=x\\>**');
    expect(text).toContain('[A \\[b\\](c) \\*d\\*](/specs/features/a.md), AC-1 \\*\\*x\\*\\*)');
    expect(settledMarkdown({ question: 'q', answer: '[click](http://evil.example)', day: 'd', today: null, otherwise: null }, 'en')).toContain('\\[click\\](http://evil.example)');
  });

  test('every language has its own words, and its headings are known in all of them', () => {
    for (const get of [unsettledHeading, settledHeading]) expect(new Set(languages.map(get)).size).toBe(languages.length);
    for (const language of languages) {
      expect(isUnsettledHeading(unsettledHeading(language).toUpperCase())).toBe(true);
      expect(isUnsettledHeading(settledHeading(language))).toBe(false);
    }
    expect(isUnsettledHeading('Not settled yet, or is it')).toBe(false);
  });

  test('the end of a design says which text of its feature it was written for', () => {
    expect(restsOnMarkdown(flag().page, '31 December 2026, 00:05 UTC', false, 'en')).toBe('_This design was written for [Cancel an order](/specs/features/cancel-an-order.md) as it stood on 31 December 2026, 00:05 UTC._');
    expect(restsOnMarkdown(flag().page, '31. Dezember 2026', true, 'de')).toContain('vorgeschlagen war');
  });
});

describe('what is not settled about a feature that no code has yet', () => {
  const asked = flag({ isNew: true, today: 'nobody can cancel a paid order', otherwise: 'payments gives the money back' });

  test('it says what the design goes on with, never what a code does today', () => {
    const text = unsettledMarkdown([asked], 'en');
    expect(text).toContain('Until it is decided, this design goes on with this: nobody can cancel a paid order. If it is decided the other way: payments gives the money back.');
    expect(text).not.toContain('the code');
  });

  test.each(languages)('in %s it is read again, and once decided says what the design went on with', (language) => {
    const [found] = unsettledIn(unsettledMarkdown([asked], language));
    expect(found).toEqual({ key: questionKey(asked.question), today: 'nobody can cancel a paid order.', otherwise: 'payments gives the money back.', isNew: true });
    const after = settledMarkdown({ ...found!, question: asked.question, answer: 'Within a day', day: '2026-12-30' }, language);
    expect(after).toContain('Within a day.');
    expect(after).toContain('nobody can cancel a paid order.');
    expect(after).not.toContain(language === 'de' ? 'tat der Code' : language === 'fr' ? 'le code faisait' : 'the code did');
    expect(unsettledIn(`## ${unsettledHeading(language)}\n\n${after}`)).toEqual([]);
  });
});

describe('a design gets the paragraphs that it lacks', () => {
  const OF_IT = unsettledMarkdown([flag()], 'en');

  test('the section is made before the first other one, after the title and what introduces it', () => {
    expect(withUnsettled('---\nkind: system-design\n---\n\n# Cancel\n\nHow it works.\n\n## The steps\n\nOne.\n', [flag()], 'en')).toBe(`---\nkind: system-design\n---\n\n# Cancel\n\nHow it works.\n\n${OF_IT}\n\n## The steps\n\nOne.\n`);
  });

  test('a design of nothing but a title, one without a title, and an empty one', () => {
    expect(withUnsettled('# Cancel\n', [flag()], 'en')).toBe(`# Cancel\n\n${OF_IT}\n`);
    expect(withUnsettled('## The steps\n\nOne.', [flag()], 'en')).toBe(`${OF_IT}\n\n## The steps\n\nOne.`);
    expect(withUnsettled('', [flag()], 'en')).toBe(`${OF_IT}\n`);
  });

  test('where the section is there, what is new comes at its end; what it says already stays, as somebody left it', () => {
    const edited = OF_IT.replace('never, once it is paid', 'never, says the desk');
    const out = withUnsettled(`# Cancel\n\n${edited}\n\n## The steps\n\nOne.\n`, [flag(), flag({ question: 'Who may cancel?' })], 'en');
    expect(out).toContain('never, says the desk');
    expect(unsettledIn(out).map((p) => p.key)).toEqual(['how long can a paid order be cancelled?', 'who may cancel?']);
    expect(out.match(/^## /gm)).toHaveLength(2);
    expect(out.indexOf('Who may cancel?')).toBeLessThan(out.indexOf('## The steps'));
  });

  test('the section in another language is the same section', () => {
    const out = withUnsettled(`# Storno\n\n${unsettledMarkdown([flag()], 'de')}\n`, [flag(), flag({ question: 'Wer darf stornieren?' })], 'de');
    expect(out.match(/^## /gm)).toHaveLength(1);
    expect(withUnsettled(out, [flag(), flag({ question: 'Wer darf stornieren?' })], 'en')).toBe(out);
  });

  test('done twice it is the same as once, and without a flag nothing changes', () => {
    const text = '# Cancel\n\n## The steps\n\nOne.\n';
    const once = withUnsettled(text, [flag()], 'en');
    expect(withUnsettled(once, [flag()], 'en')).toBe(once);
    expect(withUnsettled(text, [], 'en')).toBe(text);
  });

  test('two flags with one question are one paragraph', () => {
    expect(unsettledIn(withUnsettled('# Cancel\n', [flag(), flag({ question: 'How long can a PAID order be cancelled?' })], 'en'))).toHaveLength(1);
  });

  describe('a value that was changed everywhere stands in the design, and not in the comment that asks', () => {
    const asks = (question: string) => flag({ question });
    const paragraphs = (...questions: string[]) => unsettledIn(unsettledMarkdown(questions.map(asks), 'en'));
    const found = (p: ReturnType<typeof paragraphs>, ...flags: string[]) => [...askedIn(p, flags.map(asks)).values()].map((f) => f.map((x) => x.question));

    test('in figures and in words it is the same question, and it is not asked twice', () => {
      expect(found(paragraphs('Does the ten-second limit hold at the end of a month?'), 'Does the five-second limit hold at the end of a month?')).toEqual([['Does the five-second limit hold at the end of a month?']]);
      expect(found(paragraphs('Is it 10 seconds from the press?'), 'Is it 5 seconds from the press?', 'Who may press?')).toEqual([['Is it 5 seconds from the press?']]);
      const text = `# Show\n\n${unsettledMarkdown([asks('Is it 10 seconds from the press?')], 'en')}\n`;
      expect(withUnsettled(text, [asks('Is it 5 seconds from the press?')], 'en')).toBe(text);
    });

    test('its own words come first: two questions that differ in a value only stay two', () => {
      expect(found(paragraphs('Is it 5 seconds?', 'Is it 10 seconds?'), 'Is it 10 seconds?', 'Is it 5 seconds?')).toEqual([['Is it 5 seconds?'], ['Is it 10 seconds?']]);
      expect(unsettledIn(withUnsettled(`# Show\n\n${unsettledMarkdown([asks('Is it 5 seconds?')], 'en')}\n`, [asks('Is it 5 seconds?'), asks('Is it 10 seconds?')], 'en'))).toHaveLength(2);
    });

    test('where two are alike nobody guesses which one it is; other words are another question', () => {
      expect(found(paragraphs('Is it 20 seconds?'), 'Is it 5 seconds?', 'Is it 10 seconds?')).toEqual([[]]);
      expect(found(paragraphs('Is it 20 seconds?', 'Is it 30 seconds?'), 'Is it 5 seconds?')).toEqual([[], []]);
      expect(found(paragraphs('Is it 10 seconds from the answer?'), 'Is it 5 seconds from the press?')).toEqual([[]]);
      expect(found(paragraphs('Who may press?'), 'Who may see?')).toEqual([[]]);
    });

    test('the same question at two lines is found at both', () => {
      expect(found(paragraphs('Is it 10 seconds?'), 'Is it 5 seconds?', 'is it 5  SECONDS?')).toEqual([['Is it 5 seconds?', 'is it 5  SECONDS?']]);
    });
  });

  test('a heading within a block of code is none', () => {
    const text = '# Cancel\n\n```md\n## Not a section\n~~~\n```\n\nMore.\n\n## The steps\n';
    const out = withUnsettled(text, [flag()], 'en');
    expect(out.indexOf('More.')).toBeLessThan(out.indexOf('## Not settled yet'));
    expect(out.indexOf('## Not settled yet')).toBeLessThan(out.indexOf('## The steps'));
  });

  test('taken out again nothing of the paragraph is left; one that somebody wrote in another way stays', () => {
    const out = withoutUnsettled(withUnsettled('# Cancel\n\n## The steps\n\n**Bold** says the code does it.\n', [flag(), flag({ question: 'Who may cancel?', isNew: true })], 'en'));
    expect(out).not.toContain('Who may cancel?');
    expect(out).not.toContain('payments needs a way');
    expect(out).toContain('**Bold** says the code does it.');
  });

  test('every language has words for a point that nobody looked at', () => {
    expect(new Set(languages.map(notLookedAt)).size).toBe(languages.length);
  });
});

describe('the flags in a prompt', () => {
  const open: PromptFlag = { key: 'F1', question: 'How long can a paid order\nbe cancelled?', kind: 'contradicts', number: 'AC-ORD-1.4', line: 'Within 14 days', says: 'Never', wrote: 'Never, as the code', answers: ['Never', '14 days'], decision: null };

  test('each with its key, its kind, the two places, and the answers that it offers, one point a line', () => {
    expect(openFlagLines([open])).toEqual([
      '- `F1` at AC-ORD-1.4, two places say different things: How long can a paid order be cancelled?',
      '  - it stands at: Within 14 days',
      '  - the other place says: Never',
      '  - written for now: Never, as the code',
      '  - possible answers: Never / 14 days',
    ]);
  });

  test('what it does not have is no line', () => {
    expect(openFlagLines([{ ...open, number: null, line: '', says: null, wrote: null, answers: [], kind: 'missing' }])).toEqual(['- `F1` something is missing: How long can a paid order be cancelled?']);
  });

  test('a text for people has none of the keys: the number of the point stands there, or its question', () => {
    const flags = [{ ...open, key: '46eca3b2' }, { ...open, key: 'f9f51a2f', number: null, question: 'Who *pays*?' }, { ...open, key: 'bee1a991', number: 'AC-ORD-2.1' }, { ...open, key: 'a63610d3', number: 'AC-ORD-2.1', question: 'And then?' }];
    expect(withoutFlagKeys('Reason not known (open 46eca3b2); see `46eca3b2`.', flags)).toBe('Reason not known (open AC-ORD-1.4); see AC-ORD-1.4.');
    expect(withoutFlagKeys('Open point f9f51a2f, bee1a991 and a63610d3', flags)).toBe('Open point "Who \\*pays\\*?", "How long can a paid order be cancelled?" and "And then?"');
    for (const same of ['', 'Commit 565115cc says so.', 'x46eca3b2 46eca3b2f 46eca3b2-1 #46eca3b20']) expect(withoutFlagKeys(same, flags)).toBe(same);
  });

  test('a decided one says what was decided, or that nobody wrote it down', () => {
    const at = new Date('2026-12-30T10:00:00Z');
    expect(decidedFlagLines([{ ...open, decision: { answer: '14 days', at } }, { ...open, number: null, decision: { answer: null, at } }])).toEqual([
      '- AC-ORD-1.4: How long can a paid order be cancelled? Answer: 14 days',
      '- How long can a paid order be cancelled? Closed without an answer in words.',
    ]);
  });
});
