/** IMP-6 (#1029): what two specs' changes of one rule say about each other, and the files a design names. */
import { describe, expect, it } from 'bun:test';
import { compareRuleChanges, DESIGN_FILES_MAX, filesOfDesign, worstVerdict, type PlannedRuleChange } from '../spec-overlaps.ts';

const change = (wording: string, action: PlannedRuleChange['action'] = 'change'): PlannedRuleChange => ({ action, wording });
const both = (a: PlannedRuleChange, b: PlannedRuleChange, language: Parameters<typeof compareRuleChanges>[2] = 'en') => {
  const verdict = compareRuleChanges(a, b, language);
  // the order of the two specs says nothing
  expect(compareRuleChanges(b, a, language)).toBe(verdict);
  return verdict;
};

describe('compareRuleChanges', () => {
  it('agrees on the same words, whatever their case, spaces, marks and full stop', () => {
    expect(both(change('Refunds are paid within 14 days.'), change('refunds are paid  within **14** days'))).toBe('agree');
    expect(both(change('WHEN a refund is approved THE SYSTEM SHALL pay it within 5 days'), change('When a refund is approved, the system shall pay it within 5 days.', 'replace'))).toBe('agree');
  });

  it('contradicts when one says SHALL and the other SHALL NOT under the same condition', () => {
    expect(both(change('WHEN a refund is older than a year, THE SYSTEM SHALL pay the refund to the card'), change('WHEN a refund is older than a year, THE SYSTEM SHALL NOT pay the refund to the card'))).toBe('contradict');
  });

  it('contradicts when the two give another limit for one behaviour', () => {
    expect(both(change('WHEN a refund is approved, THE SYSTEM SHALL pay it to the card within 5 days'), change('WHEN a refund is approved, THE SYSTEM SHALL pay it to the card within 14 days'))).toBe('contradict');
  });

  it('contradicts when the limit stands in the condition, or without a unit', () => {
    const refuse = (items: string) => change(`IF an order has more than ${items} different items THEN THE shop SHALL refuse the order with the message "at most ${items} different items"`);
    expect(both(refuse('50'), refuse('60'))).toBe('contradict');
    expect(both(change('The shop accepts at most 50 different items'), change('The shop accepts at most 60 different items'))).toBe('contradict');
    expect(both(change('WENN eine Bestellung mehr als 50 Artikel hat, MUSS der Dienst sie ablehnen'), change('WENN eine Bestellung mehr als 60 Artikel hat, MUSS der Dienst sie ablehnen'), 'de')).toBe('contradict');
    // the same number, written in another way
    expect(both(refuse('1,000'), refuse('1000'))).not.toBe('contradict');
    // and more than the number is another one
    expect(both(refuse('50'), change('IF an order has more than 60 different items THEN THE shop SHALL split it into two orders'))).toBe('differ');
  });

  it('contradicts when one spec removes the rule and the other keeps it; two that remove it agree', () => {
    expect(both(change('Refunds are paid by cheque', 'remove'), change('Refunds are paid by cheque within 5 days'))).toBe('contradict');
    expect(both(change('No more cheques', 'remove'), change('Cheques are gone', 'remove'))).toBe('agree');
  });

  it('differs on anything else, also when one small word turns the sentence around', () => {
    expect(both(change('Refunds are allowed'), change('Refunds are not allowed'))).toBe('differ');
    expect(both(change('WHEN a refund is approved, THE SYSTEM SHALL send an email'), change('WHEN a customer signs in, THE SYSTEM SHALL show the open refunds'))).toBe('differ');
    expect(both(change(''), change('Refunds are allowed'))).toBe('differ');
  });

  it('reads another language, and English in a document of that language', () => {
    expect(both(change('WENN eine Erstattung genehmigt ist, MUSS DAS SYSTEM sie innerhalb von 5 Tagen auszahlen'), change('WENN eine Erstattung genehmigt ist, MUSS DAS SYSTEM sie innerhalb von 14 Tagen auszahlen'), 'de')).toBe('contradict');
    expect(both(change('WHEN a refund is approved, THE SYSTEM SHALL pay it to the card within 5 days'), change('WHEN a refund is approved, THE SYSTEM SHALL pay it to the card within 14 days'), 'de')).toBe('contradict');
  });

  it('the worst of several is the one that counts', () => {
    expect(worstVerdict(['agree', 'contradict', 'differ'])).toBe('contradict');
    expect(worstVerdict(['agree', 'differ'])).toBe('differ');
    expect(worstVerdict([])).toBe('agree');
  });
});

describe('filesOfDesign', () => {
  const design = (section: string, heading = 'Modules and Files') => `# Design Document\n\n## Overview\n\nSee \`src/overview.ts\`.\n\n## ${heading}\n\n${section}\n\n## Interfaces\n\n\`src/interfaces.ts\` stays.\n`;
  const paths = (markdown: string) => filesOfDesign(markdown).map((f) => (f.repository ? `${f.repository}//${f.path}` : f.path));

  it('reads the section only: code, plain text, links, references and tables, each file once', () => {
    const text = [
      '- `src/refunds.ts`: the limit',
      '- src/refunds.ts again, and apps/web/src/pages/[id]/page.tsx.',
      '- [the job](../../../src/jobs/refund-job.ts#L10-L20) and #[[file:src/mail/refund.ts]]',
      '- #[[file:acme/api//src/orders.ts#L3]]',
      '',
      '| File | What |',
      '| --- | --- |',
      '| `db/migrations/0004_refunds.sql` | new |',
      '',
      '### Tests',
      '',
      '```',
      'test/refunds.test.ts   # new',
      '```',
    ].join('\n');
    expect(paths(design(text)).sort()).toEqual(
      ['src/mail/refund.ts', 'acme/api//src/orders.ts', 'src/jobs/refund-job.ts', 'src/refunds.ts', 'apps/web/src/pages/[id]/page.tsx', 'db/migrations/0004_refunds.sql', 'test/refunds.test.ts'].sort(),
    );
  });

  it('leaves out folders, names without a folder, addresses, versions and links elsewhere', () => {
    expect(paths(design('`src/refunds/`, `order.total`, package.json, https://docs.cardway.test/v2/refunds.html, and/or, 1/2.5, #[[folder:src/pay]], [docs](https://docs.cardway.test/a/b.md), [above](#overview)'))).toEqual([]);
  });

  it('takes the code links of a design that has no such section, wherever they stand, and nothing else of it', () => {
    const highLevel = [
      '# Design Document', '', '## Architecture', '',
      '- the refund core (#[[file:crates/router/src/core/refunds.rs]]) checks the reason, as `src/named-only.rs` does',
      '- #[[file:acme/api//src/orders.ts#L3]], #[[folder:crates/router]] and [a page](../../../src/page.ts)',
      '', '## Data Models', '', '| Table | Where |', '| --- | --- |', '| refund | #[[file:crates/diesel_models/src/refund.rs]] |', '| refund | #[[file:/crates/router/src/core/refunds.rs]] |',
    ].join('\n');
    expect(paths(highLevel)).toEqual(['crates/router/src/core/refunds.rs', 'acme/api//src/orders.ts', 'crates/diesel_models/src/refund.rs']);
    // with the section, it alone says what changes
    expect(paths(design('- src/refunds.ts').replace('See `src/overview.ts`', 'See #[[file:src/overview.ts]]'))).toEqual(['src/refunds.ts']);
  });

  it('knows the section in every language, numbered or in bold', () => {
    expect(paths(design('- `src/a.ts`', '3. **Modules and Files**'))).toEqual(['src/a.ts']);
    expect(paths(design('- `src/a.ts`', 'Module und Dateien'))).toEqual(['src/a.ts']);
    expect(paths(design('- `src/a.ts`', 'Components'))).toEqual([]);
  });

  it('the same path is one file, whatever way it is written, and case counts', () => {
    expect(paths(design('`./src/a.ts` `/src/a.ts` [x](../../src/a.ts) `src/A.ts`'))).toEqual(['src/a.ts', 'src/A.ts']);
  });

  it(`reads at most ${DESIGN_FILES_MAX} files, and a long text quickly`, () => {
    expect(filesOfDesign(design(Array.from({ length: 700 }, (_, i) => `- src/f${i}.ts`).join('\n')))).toHaveLength(DESIGN_FILES_MAX);
    const started = performance.now();
    const long = `${'a/'.repeat(60_000)} ${'-'.repeat(100_000)} ${'(x)'.repeat(30_000)} ${'[a]('.repeat(20_000)}`;
    expect(filesOfDesign(design(`${long}\n${`${'a/'.repeat(200)} ${'(x)'.repeat(130)} `.repeat(300)}\n- src/last.ts`))).toEqual([{ repository: null, path: 'src/last.ts' }]);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
