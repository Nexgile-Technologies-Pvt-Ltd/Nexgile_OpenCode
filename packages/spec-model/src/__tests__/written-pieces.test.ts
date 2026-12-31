import { describe, expect, test } from 'bun:test';
import { builtInFeatureTemplate, featurePageHeadings, fitToFeatureTemplate } from '../feature-template.ts';
import { headingOver, isPartOfPage, isWholePageAgain, joinPieces, sameTitle, sectionsWithNothing, titleKeyOf, writtenTitles } from '../written-pieces.ts';

const requirement = (n: number, title: string, words = 'the system shall pay the invoice') => `### Requirement ${n}: ${title}\n\nAs a clerk, I want ${title.toLowerCase()}, so that I am quick.\n\n#### Acceptance criteria\n\n${n}.1 WHEN an invoice arrives, ${words}.`;

describe('a page that is written in pieces', () => {
  test('the first piece is the page, and the next requirement goes under the heading that is there', () => {
    const first = joinPieces('', `# Matching\n\n## Introduction\n\nWhat it is.\n\n## Requirements\n\n${requirement(1, 'Match an invoice')}\n`);
    const both = joinPieces(first, `## Requirements\n\n${requirement(2, 'Match in part')}\n`);
    expect(both).toBe(`# Matching\n\n## Introduction\n\nWhat it is.\n\n## Requirements\n\n${requirement(1, 'Match an invoice')}\n\n${requirement(2, 'Match in part')}\n`);
    expect(writtenTitles(both, 'spec')).toEqual({ unit: 'requirements', titles: ['Match an invoice', 'Match in part'], parts: [] });
  });

  test('the same piece a second time changes nothing', () => {
    let page = '';
    const pieces = [`## Requirements\n\n${requirement(1, 'One')}`, requirement(2, 'Two'), '## Open points\n\n- Who pays?'];
    for (const piece of pieces) page = joinPieces(page, piece);
    for (const piece of pieces) expect(joinPieces(page, piece)).toBe(page);
  });

  test('a requirement that comes again with better words takes the place of the first one', () => {
    const page = joinPieces(`## Requirements\n\n${requirement(1, 'One')}\n\n${requirement(2, 'Two')}`, requirement(1, 'One', 'the system shall hold it'));
    expect(page.match(/### Requirement/g)).toHaveLength(2);
    expect(page).toContain('1.1 WHEN an invoice arrives, the system shall hold it.');
    expect(page).not.toContain('1.1 WHEN an invoice arrives, the system shall pay');
    expect(page.indexOf('Requirement 1')).toBeLessThan(page.indexOf('Requirement 2'));
  });

  test('a requirement goes before the part that comes after the requirements, when the piece says where it belongs', () => {
    const page = joinPieces(`## Requirements\n\n${requirement(1, 'One')}\n\n## Open points\n\n- Who pays?`, `## Requirements\n\n${requirement(2, 'Two')}`);
    expect(page.indexOf('Requirement 2')).toBeLessThan(page.indexOf('## Open points'));
  });

  test('a line in a code block is no heading', () => {
    const page = joinPieces('## Setup\n\n```sh\n# not a heading\nrun\n```', '## Use\n\nPress it.');
    expect(page).toBe('## Setup\n\n```sh\n# not a heading\nrun\n```\n\n## Use\n\nPress it.\n');
    expect(writtenTitles(page, 'product').titles).toEqual(['Setup', 'Use']);
  });

  test('words without a heading are kept, once', () => {
    const page = joinPieces('## A\n\nOne.', 'A last word.');
    expect(page).toBe('## A\n\nOne.\n\nA last word.\n');
    expect(joinPieces(page, 'A last word.')).toBe(page);
  });

  test("a feature's page in the form of its template: a piece fills the sections that have only guidance, whichever words it has for them", () => {
    const template = builtInFeatureTemplate('en');
    const fit = (page: string) => fitToFeatureTemplate(page, template, { title: 'Refunds' }).markdown;
    const rule = (n: number, title: string) => `### REQ-REF-00${n}: ${title}\n\n**User story:** As a clerk, I want it, so that it is quick.\n\n#### Acceptance criteria\n\n1. WHEN it comes, the system SHALL do it.`;
    const first = fit(joinPieces('', '# Refunds\n\n## Introduction\n\nIt pays back.', 'feature'));
    const [overview, words, requirements, rules, outside] = featurePageHeadings('en');
    for (const heading of [overview, words, requirements, rules, outside]) expect(first).toContain(`## ${heading}`);
    expect(writtenTitles(first, 'feature', [requirements!, 'Behaviour and rules'])).toEqual({ unit: 'parts', titles: [overview!], parts: [] });

    // a requirement without the heading it goes under, and a section under the name it had before
    const second = fit(joinPieces(first, `${rule(1, 'Pay back in full')}\n\n${rule(2, 'Pay back in part')}`, 'feature'));
    const third = fit(joinPieces(second, `## Out of scope\n\n- Vouchers.\n\n## Requirements\n\n${rule(3, 'Say no')}`, 'feature'));
    expect(third.match(/^## /gm)).toHaveLength(5);
    expect(writtenTitles(third, 'feature').titles).toEqual(['Pay back in full', 'Pay back in part', 'Say no']);
    const at = (text: string) => third.indexOf(text);
    expect(at(`## ${requirements}`)).toBeLessThan(at('REQ-REF-001'));
    expect(at('REQ-REF-003')).toBeLessThan(at(`## ${outside}`));
    expect(at('- Vouchers.')).toBeGreaterThan(at(`## ${outside}`));
    // the guidance of what was written is gone, and of the rest it stands
    const guidance = (page: string) => page.split('\n').filter((line) => /^[_*][^_*].*[_*]\.?$/.test(line)).length;
    expect(guidance(first)).toBe(4);
    expect(guidance(third)).toBe(2);
    expect(fit(joinPieces(third, rule(3, 'Say no'), 'feature'))).toBe(third);
  });

  // #2288: a real model handed in the whole page again with each new requirement, and the page then left out what it asked for above
  test('a page that comes again with one requirement more: what it leaves out and what it is about are those of the new one, once', () => {
    const asked = (n: number, title: string) => `### REQ-ML-00${n}: ${title}\n\n**User story:** As a member, I want it, so that I keep the tool.\n\n1. WHEN I ask, the system SHALL move the day.`;
    const page = (o: { about: string; words: string[]; rules: string[]; asks: string[]; outside: string }) =>
      `# Make a loan longer\n\n## Overview\n\n${o.about}\n\n## Words\n\n${o.words.join('\n')}\n\n## Requirements\n\n${o.asks.join('\n\n')}\n\n## Rules\n\n${o.rules.join('\n') || '_What holds for all of them._'}\n\n## Not part of this\n\n${o.outside}\n`;
    const loan = '- **Loan**: a tool that a member has.';
    const first = page({ about: 'A member makes a loan longer.', words: [loan], rules: [], asks: [asked(1, 'My own loan')], outside: 'A volunteer making a loan longer for a member; a loan made longer more than once; an email to the member.' });
    const second = page({ about: 'A member makes a loan longer. At the counter, a volunteer can do it for them.', words: [loan, '- **Counter**: where tools are handed out.'], rules: ['- Twice in all.'], asks: [asked(1, 'My own loan'), asked(2, 'At the counter')], outside: 'An email to the member; a loan made longer more than twice.' });
    const both = joinPieces(joinPieces('', first, 'feature'), second, 'feature');
    expect(both).toBe(second);
    expect(isWholePageAgain(first, second)).toBe(true);

    // only the next requirement, with the parts around it for the page as it is by now: the same, and the first requirement stays
    const next = second.replace(`${asked(1, 'My own loan')}\n\n`, '');
    expect(isWholePageAgain(first, next)).toBe(false);
    expect(joinPieces(joinPieces('', first, 'feature'), next, 'feature')).toBe(second);
    for (const piece of [second, next]) expect(joinPieces(both, piece, 'feature')).toBe(both);
  });

  test('what a next piece adds to a part stays beside what is there, and nothing of it is written twice', () => {
    const page = `## Overview\n\nIt pays back.\n\n## Words\n\n- **Refund**: money that goes back.\n- **Voucher**: paper.\n\n## Rules\n\n- At most 30 days.\n\n## Out of scope\n\n- Vouchers.\n`;
    const added = joinPieces(page, '## Words\n\n- **Voucher**: a card with a value.\n- **Clerk**: who pays.\n\n## Rules\n\n- At most 30 days.\n- Only once.\n\n## Out of scope\n\n- Gift cards.\n\n## Overview\n\nA clerk does it.', 'feature');
    expect(added).toBe('## Overview\n\nIt pays back.\n\nA clerk does it.\n\n## Words\n\n- **Refund**: money that goes back.\n- **Voucher**: a card with a value.\n- **Clerk**: who pays.\n\n## Rules\n\n- At most 30 days.\n- Only once.\n\n## Out of scope\n\n- Vouchers.\n- Gift cards.\n');
    // guidance never stands beside what somebody wrote, and a page without requirements is never taken for all of itself
    expect(joinPieces(page, '## Rules\n\n_What holds for all of them._', 'feature')).toBe(page);
    expect(isWholePageAgain(page, page)).toBe(false);
  });

  test('random cuts of a page join to the page', () => {
    const parts = ['## Introduction\n\nWhat it is.', `## Requirements\n\n${requirement(1, 'One')}`, ...Array.from({ length: 12 }, (_, i) => requirement(i + 2, `Number ${['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen'][i]}`))];
    const whole = `${parts.join('\n\n')}\n`;
    for (let run = 0; run < 50; run++) {
      let page = '';
      let i = 0;
      while (i < parts.length) {
        const n = 1 + Math.floor(Math.random() * 4);
        page = joinPieces(page, parts.slice(i, i + n).join('\n\n'));
        // a part that was handed in and not acknowledged comes again
        i += Math.random() < 0.3 ? Math.max(1, n - 1) : n;
      }
      expect(page).toBe(whole);
    }
  });
});

describe('titles', () => {
  test('a title is the same with and without its number, marks and case', () => {
    expect(['Requirement 3: Pay in **parts**', 'REQ-CHK-003: pay in parts', '3. Pay in parts', '3.2 Pay in parts', 'Anforderung 3: Pay in parts', 'pay in parts.'].map(titleKeyOf)).toEqual(Array(6).fill('pay in parts'));
    // as an agent plans them, with the marks of the page
    expect(['### REQ-CHK-003: Pay in parts', '## 3. Pay in parts', '# Pay in parts'].map(titleKeyOf)).toEqual(Array(3).fill('pay in parts'));
    expect(titleKeyOf('#1 in the list')).toBe('1 in the list');
    expect(sameTitle('2026 plan', 'plan')).toBe(true);
    expect(sameTitle('請求書の照合', '請求書の照合')).toBe(true);
    expect(sameTitle('請求書の照合', '支払い')).toBe(false);
  });

  test('the parts of a page: its highest headings, and what was planned at any level', () => {
    const page = '# Steering\n\n## Goals\n\nBe quick.\n\n### For clerks\n\nLess typing.\n\n## Risks\n';
    expect(writtenTitles(page, 'steering')).toEqual({ unit: 'parts', titles: ['Goals'], parts: [] });
    expect(writtenTitles(page, 'steering', ['For clerks', 'Risks']).titles).toEqual(['Goals', 'For clerks']);
  });

  test("a section of a feature's page that was planned in other words is there under the heading that the page has", () => {
    const page = '# Pay\n\n## Overview\n\nPay it.\n\n## Requirements\n\n### REQ-PAY-001: Pay an invoice\n\nAs a clerk, I want to pay.\n\n## Not part of this\n\n- Reminders\n';
    for (const outline of [['Introduction', 'Pay an invoice', 'Out of scope'], ['## Introduction', '### REQ-PAY-001: Pay an invoice', '## Out of scope']])
      expect(writtenTitles(page, 'feature', outline)).toEqual({ unit: 'requirements', titles: ['Pay an invoice'], parts: [outline[0]!, outline[2]!] });
    // the page has both: each is itself
    expect(writtenTitles(`${page}\n## Out of scope\n\n- Paper\n`, 'feature', ['Pay an invoice', 'Out of scope']).parts).toEqual(['Out of scope']);
    expect(writtenTitles(page, 'steering', ['Out of scope']).parts).toEqual([]);
  });

  test('what was planned as a part of a page is one with its marks too, and which parts were handed in with nothing', () => {
    expect(['## Rules', 'Rules', '## Regeln', '## Open questions', '### REQ-PAY-001: Rules of paying', 'Pay an invoice'].map(isPartOfPage)).toEqual([true, true, true, true, false, false]);
    expect(sectionsWithNothing('# Pay\n\n## Words\n\n## Requirements\n\n## Rules\n\n_None._\n\n## Not part of this\n\n_Nothing._\n\n## Open questions\n\n_None._\n')).toEqual(['Words', 'Rules', 'Open questions']);
    expect(sectionsWithNothing('## Rules\n\nNone.\n')).toEqual([]);
  });

  test('the heading that words stand under, whatever marks they are quoted without; none where they stand twice, nowhere or above the first heading', () => {
    const page = '# Match\n\nA lead.\n\n## Overview\n\n_Who uses it, and **where** it starts._\n\n## Requirements\n\n_One part for each thing._\n\n### REQ-MAT-001: <title>\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n\n## Rules\n\nTwice.\n\n## Not part of this\n\nTwice.\n';
    expect(headingOver(page, '_Who uses it, and **where** it starts._')).toBe('## Overview');
    expect(headingOver(page, 'Who uses it, and where it starts.')).toBe('## Overview');
    expect(headingOver(page, '## Requirements')).toBe('## Requirements');
    // of several lines the last one counts: a text that is inserted goes after it
    expect(headingOver(page, '_One part for each thing._\n\n### REQ-MAT-001: <title>\n')).toBe('### REQ-MAT-001: <title>');
    expect(headingOver(page, 'A lead.')).toBe('# Match');
    for (const none of ['Twice.', 'Nowhere.', '', ' \n ', '**']) expect(headingOver(page, none)).toBe('');
    expect(headingOver('Words alone.', 'Words alone.')).toBe('');
  });

  test('an empty page has none', () => {
    expect(writtenTitles('', 'spec')).toEqual({ unit: 'parts', titles: [], parts: [] });
  });
});
