import { describe, expect, test } from 'bun:test';
import {
  KnownFacts,
  linesWithDates,
  notDecided,
  partOfHeading,
  readSummary,
  saysNotDecided,
  sentencesOf,
  statementOf,
  SUMMARY_PARTS,
  summaryHeading,
  summaryLanguage,
  summaryMarkdown,
  summaryPartMarkdown,
  summaryPlainText,
  summaryTitle,
  summaryWords,
  withoutSources,
  type SummaryPart,
  type SummaryStatement,
} from '../one-page-summary.ts';
import { SPEC_LANGUAGES } from '../ears-languages.ts';

const overview = { label: 'Product overview', href: 'product.md#what-it-is' };
const basket = { label: 'Saved basket: Requirements', href: '../specs/saved-basket/requirements.md' };
const none: Record<SummaryPart, SummaryStatement[]> = { what: [], why_now: [], included: [], not_included: [], when: [], needs: [], decisions: [], risk: [] };

describe('writing a summary down', () => {
  test('has the eight parts in their order, one statement as a sentence and several as a list', () => {
    const text = summaryMarkdown({
      title: 'Storefront checkout on one page',
      language: 'en',
      parts: { ...none, what: [{ text: 'Customers find their basket\n again on every device.', sources: [overview] }], included: [{ text: 'Saved baskets.', sources: [basket] }, { text: 'Merging two baskets.', sources: [basket, overview] }] },
    });
    expect(readSummary(text).parts.map((p) => p.part)).toEqual([...SUMMARY_PARTS]);
    expect(text).toStartWith('# Storefront checkout on one page\n\n## What and for whom\n\nCustomers find their basket again on every device. [Product overview](product.md#what-it-is)\n\n## Why now\n\nNot decided yet.\n');
    expect(text).toContain('## What is in\n\n- Saved baskets. [Saved basket: Requirements](../specs/saved-basket/requirements.md)\n- Merging two baskets. [Saved basket: Requirements](../specs/saved-basket/requirements.md) [Product overview](product.md#what-it-is)\n');
  });

  test('a name with brackets and an address with spaces are still one link', () => {
    const text = summaryMarkdown({ title: 'A', language: 'en', parts: { ...none, risk: [{ text: 'The provider is slow.', sources: [{ label: 'Pay [EU]', href: 'https://app.example.test/o/a/specs/NEX/knowledge?file=a b(1)' }] }] } });
    const line = readSummary(text).parts.at(-1)!.lines[0]!;
    expect(line).toBe('The provider is slow. [Pay \\[EU\\]](<https://app.example.test/o/a/specs/NEX/knowledge?file=a b(1)>)');
    expect(withoutSources(line)).toBe('The provider is slow.');
  });

  test('every language has a heading of its own for each part, and is understood again', () => {
    for (const language of SPEC_LANGUAGES) {
      const words = SUMMARY_PARTS.map((part) => summaryHeading(part, language));
      expect(new Set(words).size).toBe(SUMMARY_PARTS.length);
      expect(words.map(partOfHeading)).toEqual([...SUMMARY_PARTS]);
      expect(saysNotDecided(notDecided(language))).toBe(true);
      expect(summaryTitle('Shop', language)).toContain('Shop');
    }
    expect(partOfHeading('Ce qui n\'est pas inclus')).toBe('not_included');
    expect(partOfHeading('Our team')).toBeNull();
    expect(saysNotDecided('Not decided yet: no page names a budget.')).toBe(true);
    expect(saysNotDecided('Decided on 3 March.')).toBe(false);
  });
});

describe('counting words', () => {
  test('counts headings and sentences, not the title, the signs or the names of the sources', () => {
    const text = '# A long title that counts nothing\n\n## When\n\nSaved baskets on **16 January**. [Phase Payments and more](x) [Two](y)\n\n## Why now\n\n- 60 % start on a phone. [A](z)\n- It is [linked in the text](q) here.\n';
    // When 1, Saved baskets on 16 January 5, Why now 2, 60 start on a phone 5, It is linked in the text here 7
    expect(summaryWords(text)).toBe(20);
  });

  test('front matter is no part of the page, and words over the first heading are', () => {
    expect(summaryWords('---\ninclusion: manual\n---\n\n# Title\n\nHello there.\n\n## When\n\nToday.')).toBe(4);
    expect(summaryWords('')).toBe(0);
    expect(summaryWords("l'été d’avant 1,000.5 PAY-12")).toBe(4);
  });

  test('counts sentences', () => {
    expect(sentencesOf('Customers find their basket again. It is for the 60 % who start on a phone.')).toBe(2);
    expect(sentencesOf('One sentence without an end')).toBe(1);
    expect(sentencesOf('')).toBe(0);
  });
});

describe('as plain text', () => {
  test('has the headings and the sentences, no signs and no sources', () => {
    const text = '---\ninclusion: manual\n---\n# Shop on one page\n\n## What is in\n\n- **Saved** baskets. [A](x)\n- `Merge` of [two](y) baskets. [B](z)\n\n## When\n\nNot decided yet.\n';
    expect(summaryPlainText(text)).toBe('Shop on one page\n\nWhat is in\n- Saved baskets.\n- Merge of two baskets.\n\nWhen\nNot decided yet.');
  });
});

describe('numbers and dates that no source has', () => {
  const missing = (statement: string, ...sources: string[]) => new KnownFacts(sources).missingIn(statement);

  test('a number of the source is known however it is written', () => {
    expect(missing('It costs 12,500 euros for 7 people.', 'Budget: 12.500 € and seven people')).toEqual([]);
    expect(missing('It costs 12 500 € and 1.5 days.', 'Budget 12500, 1,5 Tage')).toEqual([]);
    expect(missing('It costs 13,000 euros.', 'Budget: 12.500 €')).toEqual(['13,000']);
  });

  test('a share needs a share', () => {
    expect(missing('60 % start on a phone.', '60% start on a phone')).toEqual([]);
    expect(missing('60 % start on a phone.', '60 Prozent beginnen am Telefon')).toEqual([]);
    expect(missing('60 % start on a phone.', 'A basket is kept for 60 days')).toEqual(['60 %']);
  });

  test('a date is the same day in any language and form', () => {
    for (const written of ['Go-live on 2027-03-01.', 'Start: 1. März 2027', 'on March 1st, 2027', 'le 1er mars 2027', 'am 01.03.2027', 'on 1/3/2027', 'on 3/1/2027']) {
      expect(missing('Payments go live on 1 March 2027.', written)).toEqual([]);
      expect(missing('Payments go live in March 2027.', written)).toEqual([]);
    }
    expect(missing('Payments go live on 1 March 2027.', 'Go-live on 2027-04-01.')).toEqual(['1 March 2027']);
    expect(missing('Payments go live on 2 March.', 'Go-live on 2027-03-01, 2 weeks later the rest')).toEqual(['2 March']);
    expect(missing('Payments go live in May 2028.', 'In May we start.')).toEqual(['May 2028']);
    expect(missing('Payments go live in May 2028.', 'In 2028: 3 May.')).toEqual([]);
  });

  test('the parts of a date prove no other number, and no name of a thing is a number of its own', () => {
    expect(missing('It takes 3 weeks.', 'Start on 2027-03-01')).toEqual(['3']);
    expect(missing('PAY-12 is the biggest risk.', 'A slow provider (PAY-12)')).toEqual([]);
    expect(missing('Requirement 1.2 is open.', '1.2 WHEN a card fails')).toEqual([]);
    expect(missing('Nobody knows it yet.', '')).toEqual([]);
  });

  test('finds the lines that say a date', () => {
    expect(linesWithDates('# Plan\n\n- Go-live **1 March 2027**. [x](y)\n- Nothing here, only 12 things\n\n## Until 2027-04-01\n', 10)).toEqual(['Go-live 1 March 2027. x', 'Until 2027-04-01']);
    expect(linesWithDates('1 May\n2 May\n3 May', 2)).toEqual(['1 May', '2 May']);
  });
});

describe('reading a statement again', () => {
  const written = (s: SummaryStatement) => summaryMarkdown({ title: 'T', language: 'en', parts: { ...none, what: [s, basket_] } });
  const basket_: SummaryStatement = { text: 'A second one.', sources: [basket] };

  test('its words and its sources are those that were written', () => {
    for (const s of [
      { text: 'Shoppers pay without an account.', sources: [overview, basket] },
      { text: 'It costs **€4,000** (net).', sources: [{ label: 'Costs [draft]', href: '../specs/a b/requirements.md' }] },
      { text: 'Nothing behind it.', sources: [] },
      { text: '1. März 2027: Der Verkauf beginnt.', sources: [basket] },
      { text: '- none of it', sources: [basket] },
      { text: '# of orders', sources: [] },
    ]) {
      const [line] = readSummary(written(s)).parts[0]!.lines;
      expect(statementOf(line!)).toEqual(s);
    }
  });

  test('one that begins with a day is no list of its own', () => {
    const markdown = summaryMarkdown({ title: 'T', language: 'de', parts: { ...none, when: [{ text: '1. März 2027: Der Verkauf beginnt.', sources: [basket] }] } });
    expect(markdown).toContain('\n1\\. März 2027: Der Verkauf beginnt. [');
    expect(summaryPlainText(markdown)).toContain('\n1. März 2027: Der Verkauf beginnt.\n');
    expect(['- none of it', '# of orders', '-5 degrees', '#1 of all shops'].map((text) => summaryPartMarkdown([{ text, sources: [] }], 'en'))).toEqual(['\\- none of it', '\\# of orders', '-5 degrees', '#1 of all shops']);
  });

  test('a link inside the sentence is a word of it', () => {
    expect(statementOf('See [the plan](plan.md) first. [Costs](costs.md)')).toEqual({ text: 'See [the plan](plan.md) first.', sources: [{ label: 'Costs', href: 'costs.md' }] });
    // a person went on writing behind the sources, as one does with the caret at the end of the line
    const [costs, plan] = [{ label: 'Costs', href: 'costs.md' }, { label: 'Plan', href: 'plan.md' }];
    expect(statementOf('It is paid for. [Costs](costs.md) [Plan](plan.md) They need no account.')).toEqual({ text: 'It is paid for. They need no account.', sources: [costs, plan] });
    expect(statementOf('- **Paid.** [Costs](costs.md) **Now.** [Plan](plan.md)')).toEqual({ text: '**Paid.** **Now.**', sources: [costs, plan] });
    expect(withoutSources('It is paid for. [Costs](costs.md) They need none.')).toBe('It is paid for. They need none.');
    // these are words of a sentence
    for (const line of ['It is paid for. [The plan](plan.md) says how.', 'See [the plan](plan.md) Then go.', 'As [Costs](costs.md), so [Plan](plan.md) are clear.']) expect(statementOf(line)).toEqual({ text: line, sources: [] });
  });
});

describe('the language of a summary', () => {
  test('is that of its headings, whatever the project writes in now', () => {
    for (const language of SPEC_LANGUAGES) {
      const { parts } = readSummary(summaryMarkdown({ title: 'T', language, parts: none }));
      expect(summaryLanguage(parts.map((p) => p.heading))).toBe(language);
      expect(summaryLanguage([parts[4]!.heading.toUpperCase(), 'Something else'])).toBe(language);
    }
  });
  test('is not known without one of its headings', () => {
    expect(summaryLanguage(['Something else'])).toBeNull();
    expect(summaryLanguage([])).toBeNull();
  });
});
