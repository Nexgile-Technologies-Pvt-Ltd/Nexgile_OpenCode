/** DPH-7: one page made of a feature and its second page (`feature-pair.ts`): nothing of either is lost, nothing is said twice, and each line is found again. */
import { describe, expect, test } from 'bun:test';
import { requirementsOfChange } from '../change-requirements.ts';
import { parseFeatureRules, requirementBlocksOf, ruleKey } from '../feature-rules.ts';
import { builtInFeatureTemplate, renderFeatureTemplate } from '../feature-template.ts';
import { builtInTemplate, renderTemplate } from '../templates.ts';
import { pairedPage, planPair, quoteThere, withoutPointer } from '../feature-pair.ts';

/** As version 11 of Get started wrote the two. */
const PAGE = `# Matching

## Overview

Finds the order that an invoice belongs to. A clerk uses it.

## Terminology

- **Match**: an invoice and the order it belongs to.

## Requirements

REQ-MAT-001: The requirements come from its spec once it is done.

## Behaviour and rules

- REQ-MAT-002: An invoice belongs to one order at most.

## Out of scope

- Credit notes.
`;
const SPEC = `# Matching

## Introduction

An invoice comes in by mail. The product finds its order.

## Glossary

- **Tolerance**: how far the sums may differ.

## Requirements

These hold for every invoice.

### Requirement 1: Find the order

**User Story:** As a clerk, I want the order found, so that I need not search.

#### Acceptance Criteria

1. WHEN an invoice names an order THE SYSTEM SHALL show that order.
2. IF no order fits THEN THE SYSTEM SHALL ask the clerk.
   - with the three that are nearest

### Requirement 2: Sums that differ

**User Story:** As a clerk, I want small differences accepted, so that I look at the big ones only.

#### Acceptance Criteria

1. WHEN the sums differ by at most 2 EUR THE SYSTEM SHALL accept the match of Requirement 1.
2. IF they differ by more THEN THE SYSTEM SHALL do what Requirement 1.2 says.

_Measured on the invoices of March._

## Open questions

- Which currency?
`;
const input = (page: string, requirements: string, more: Partial<Parameters<typeof planPair>[0]> = {}) => ({ page, requirements, taken: new Set<string>(), given: new Set<string>(), ...more });
const join = (page: string, requirements: string, { from = 3, prefix = 'MAT', language = 'en' as const, ...more }: { from?: number; prefix?: string; language?: 'en' | 'de' | 'fr' } & Partial<Parameters<typeof planPair>[0]> = {}) => {
  const plan = planPair(input(page, requirements, more));
  return { plan, ...pairedPage(plan, plan.fresh.map((_, i) => `REQ-${prefix}-${String(from + i).padStart(3, '0')}`), language) };
};
const wordsIn = (text: string) => new Set(text.split('\n').map((line) => ruleKey(line.replace(/^#+ /, ''))).filter(Boolean));

describe('two pages of one name become one', () => {
  test('each requirement in full below the page\'s own words, the rest under its heading, and the line that pointed to the spec is gone', () => {
    const { markdown, ids, plan } = join(PAGE, SPEC);
    expect(plan.fresh).toEqual(['1', '2']);
    expect(markdown).toBe(`# Matching

## Overview

Finds the order that an invoice belongs to. A clerk uses it.

An invoice comes in by mail. The product finds its order.

## Terminology

- **Match**: an invoice and the order it belongs to.

- **Tolerance**: how far the sums may differ.

## Requirements

These hold for every invoice.

### REQ-MAT-003: Find the order

**User Story:** As a clerk, I want the order found, so that I need not search.

#### Acceptance Criteria

1. WHEN an invoice names an order THE SYSTEM SHALL show that order.
2. IF no order fits THEN THE SYSTEM SHALL ask the clerk.
   - with the three that are nearest

### REQ-MAT-004: Sums that differ

**User Story:** As a clerk, I want small differences accepted, so that I look at the big ones only.

#### Acceptance Criteria

1. WHEN the sums differ by at most 2 EUR THE SYSTEM SHALL accept the match of REQ-MAT-003.
2. IF they differ by more THEN THE SYSTEM SHALL do what AC-MAT-003.2 says.

_Measured on the invoices of March._

## Behaviour and rules

- REQ-MAT-002: An invoice belongs to one order at most.

## Out of scope

- Credit notes.

## Open questions

- Which currency?
`);
    expect(ids).toEqual({
      '#matching': { id: '#matching', text: 'Matching' },
      '#introduction': { id: '#overview', text: 'Overview' },
      '#glossary': { id: '#terminology', text: 'Terminology' },
      '#requirements': { id: '#requirements', text: 'Requirements' },
      '#acceptance-criteria': { id: '#acceptance-criteria', text: 'Acceptance Criteria' },
      '#acceptance-criteria-1': { id: '#acceptance-criteria', text: 'Acceptance Criteria' },
      '#open-questions': { id: '#open-questions', text: 'Open questions' },
      1: { id: 'REQ-MAT-003', was: 'Requirement 1' },
      '1.1': { id: 'AC-MAT-003.1' },
      '1.2': { id: 'AC-MAT-003.2' },
      2: { id: 'REQ-MAT-004', was: 'Requirement 2' },
      '2.1': { id: 'AC-MAT-004.1' },
      '2.2': { id: 'AC-MAT-004.2' },
    });
  });

  test('every id leads to the words it had', () => {
    const { markdown, ids } = join(PAGE, SPEC);
    const rules = new Map(parseFeatureRules(markdown).map((r) => [r.ref, r.text]));
    for (const own of requirementsOfChange(SPEC)) {
      expect(rules.get(ids[own.id]!.id)).toBe(own.title);
      for (const c of own.criteria) expect(ruleKey(rules.get(ids[c.id]!.id)!).slice(0, 20)).toBe(ruleKey(c.text).slice(0, 20));
    }
  });

  test('joined again it says nothing more: what is there is not said twice', () => {
    const { markdown } = join(PAGE, SPEC);
    const again = join(markdown, SPEC);
    expect(again.plan.fresh).toEqual([]);
    expect(requirementBlocksOf(again.markdown).map((b) => b.ref)).toEqual(['REQ-MAT-003', 'REQ-MAT-004']);
  });

  test('a second try that knows where the first one put everything changes no letter, whether the page has it yet or not', () => {
    const first = join(PAGE, SPEC);
    const second = join(first.markdown, SPEC, { ids: first.ids, from: 9 });
    expect(second.plan.fresh).toEqual([]);
    expect(second.markdown).toBe(first.markdown);
    expect(second.ids).toEqual(first.ids);
    const before = planPair({ page: PAGE, requirements: SPEC, taken: new Set(), given: new Set(), ids: first.ids });
    expect(before.fresh).toEqual(['1', '2']);
    expect(pairedPage(before, ['REQ-MAT-003', 'REQ-MAT-004'], 'en')).toEqual({ markdown: first.markdown, ids: first.ids });
    // what somebody wrote in the spec in between comes along
    const more = join(first.markdown, SPEC.replace('## Open questions', '### Requirement 3: Print\n\n**User Story:** As a clerk, I want a print.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL print what Requirement 1 found.\n\n## Open questions'), { ids: first.ids, from: 5 });
    expect(more.plan.fresh).toEqual(['3']);
    expect(more.markdown).toContain('### REQ-MAT-005: Print');
    expect(more.markdown).toContain('print what REQ-MAT-003 found');
    expect(more.markdown.match(/Sums that differ/g)).toHaveLength(1);
  });

  test('the words of a comment follow the number of their requirement, there and back', () => {
    const { ids } = join(PAGE, SPEC);
    for (const [quote, there] of [['Requirement 1: Find', 'REQ-MAT-003: Find'], ['Requirement 12', 'Requirement 12'], ['as Requirement 2 says', 'as REQ-MAT-004 says'], ['no number', 'no number']] as const) {
      expect(quoteThere(quote, ids)).toBe(there);
      expect(quoteThere(there, ids, true)).toBe(quote);
    }
  });

  test('joined again without that knowledge: the numbers of the first time are found by their words', () => {
    const again = join(join(PAGE, SPEC).markdown, SPEC);
    expect(again.ids['1.2']!.id).toBe('AC-MAT-003.2');
  });

  test('a requirement that both have stands there once: the page keeps its words, gets the criteria it lacks and a story when it has none', () => {
    const page = `# Matching\n\n## Requirements\n\n### REQ-MAT-001: Find the order\n\n#### Acceptance Criteria\n\n1. WHEN an invoice names an order THE SYSTEM SHALL show that order.\n2. WHEN two orders fit THE SYSTEM SHALL show both.\n`;
    const { markdown, ids } = join(page, SPEC, { from: 2 });
    expect(requirementBlocksOf(markdown).map((b) => [b.ref, b.title])).toEqual([['REQ-MAT-001', 'Find the order'], ['REQ-MAT-002', 'Sums that differ']]);
    expect(markdown).toContain('### REQ-MAT-001: Find the order\n\n**User Story:** As a clerk, I want the order found, so that I need not search.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice names an order THE SYSTEM SHALL show that order.\n2. WHEN two orders fit THE SYSTEM SHALL show both.\n3. IF no order fits');
    expect([ids['1']!.id, ids['1.1']!.id, ids['1.2']!.id]).toEqual(['REQ-MAT-001', 'AC-MAT-001.1', 'AC-MAT-001.3']);
  });

  test('two wordings of one criterion: both stand there, and a person decides', () => {
    const page = '# Matching\n\n## Requirements\n\n### REQ-MAT-001: Sums that differ\n\n**User Story:** As a clerk, I want it.\n\n#### Acceptance Criteria\n\n1. WHEN the sums differ by at most 5 EUR THE SYSTEM SHALL accept the match.\n';
    const spec = '# Matching\n\n## Requirements\n\n### REQ-MAT-001: Sums that differ\n\n**User Story:** As a clerk, I want it.\n\n#### Acceptance Criteria\n\n1. WHEN the sums differ by at most 2 EUR THE SYSTEM SHALL accept the match.\n';
    const { markdown, ids } = join(page, spec, { given: new Set(['AC-MAT-001.4', 'AC-MAT-0012.9']) });
    expect(markdown).toContain('at most 5 EUR');
    expect(markdown).toContain('\n5. WHEN the sums differ by at most 2 EUR');
    expect(ids['AC-MAT-001.1']!.id).toBe('AC-MAT-001.5');
  });

  test('a requirement with a lasting number of its own keeps it, unless another one of the project has it', () => {
    const spec = SPEC.replaceAll('Requirement 1:', 'REQ-INV-007:').replaceAll('Requirement 2:', 'REQ-INV-008:');
    const { markdown, plan, ids } = join(PAGE, spec, { taken: new Set(['REQ-INV-008']) });
    expect(plan.fresh).toEqual(['REQ-INV-008']);
    expect(requirementBlocksOf(markdown).map((b) => b.ref)).toEqual(['REQ-INV-007', 'REQ-MAT-003']);
    expect(ids['AC-INV-008.2']!.id).toBe('AC-MAT-003.2');
  });

  test('a page whose template nobody filled in: the example and the lines of guidance go', () => {
    const page = renderFeatureTemplate(builtInFeatureTemplate(), { title: 'Matching', prefix: 'MAT' });
    const { markdown } = join(page, SPEC, { from: 1 });
    expect(requirementBlocksOf(markdown).map((b) => b.title)).toEqual(['Find the order', 'Sums that differ']);
    expect(markdown).toContain('## Overview\n\nAn invoice comes in by mail. The product finds its order.\n');
    expect(markdown).toContain('- **Tolerance**: how far the sums may differ.');
    // what nobody wrote still says what belongs there
    expect(markdown).toMatch(/## Rules\n\n_.+_\n/);
  });

  test('a spec that nobody wrote in, and one without its form', () => {
    const empty = '# Matching\n\n## Introduction\n\n_What this is for._\n\n## Requirements\n\n### Requirement 1: <requirement title>\n';
    expect(join(PAGE, empty).markdown).toBe(withoutPointer(PAGE));
    expect(join(PAGE, '').markdown).toBe(withoutPointer(PAGE));
    for (const type of ['spec-requirements', 'spec-ai-requirements'] as const) {
      const { markdown, plan } = join(PAGE, renderTemplate(builtInTemplate(type), { title: 'Matching', description: '' }));
      expect(plan.fresh).toEqual([]);
      expect([type, markdown.replace(withoutPointer(PAGE).trimEnd(), '').trim()]).toEqual([type, '']);
    }
    const table = '# Matching\n\n| Case | Result |\n| --- | --- |\n| Two orders | ask |\n';
    expect(join(PAGE, table).markdown).toContain('A clerk uses it.\n\n| Case | Result |\n| --- | --- |\n| Two orders | ask |\n\n## Terminology');
  });

  test('in German, with umlauts, emoji and marks', () => {
    const page = '# Kasse\n\n## Überblick\n\nHier wird bezahlt.\n\n## Anforderungen\n\nDie Anforderungen kommen aus der Spec.\n';
    const spec = '# Kasse\n\n## Einleitung\n\nZahlen mit Karte 💳 oder <b>bar</b>.\n\n## Anforderungen\n\n### Anforderung 1: Größe prüfen\n\n**User Story:** Als Kundin möchte ich zahlen, damit ich gehen kann.\n\n#### Akzeptanzkriterien\n\n1. WENN die Karte gültig ist, MUSS DAS SYSTEM die Zahlung annehmen.\n2. FALLS nicht, MUSS DAS SYSTEM tun, was Anforderung 1.1 nicht sagt.\n';
    const { markdown } = join(page, spec, { prefix: 'KAS', from: 1, language: 'de' });
    expect(markdown).toContain('Hier wird bezahlt.\n\nZahlen mit Karte 💳 oder <b>bar</b>.');
    expect(markdown).toContain('### REQ-KAS-001: Größe prüfen');
    expect(markdown).toContain('was AC-KAS-001.1 nicht sagt');
    expect(markdown).not.toContain('kommen aus der Spec');
  });

  test('the line about the spec goes only where it is all that stands there', () => {
    expect(withoutPointer(PAGE)).not.toContain('come from its spec');
    for (const own of ['The spec of the printer holds the margins.\n\n- An invoice is printed.', '- See the spec.\n- An invoice is printed.', 'Each invoice is printed.']) {
      const page = `# A\n\n## Requirements\n\n${own}\n`;
      expect(withoutPointer(page)).toBe(page);
    }
  });

  test('two requirements of one title, code with a heading in it, Windows lines, and 60 requirements of 10 criteria', () => {
    const twice = '# A\n\n## Requirements\n\n### Requirement 1: Print\n\n**User Story:** As a clerk, I want it.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL print in A4.\n\n```\n## Requirements\n### Requirement 9: none\n```\n\n### Requirement 2: Print\n\n**User Story:** As a boss, I want it.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL print in A3.\n';
    const { markdown, ids } = join(PAGE, twice);
    expect(requirementBlocksOf(markdown).map((b) => b.ref)).toEqual(['REQ-MAT-003', 'REQ-MAT-004']);
    expect(markdown).toContain('```\n## Requirements\n### Requirement 9: none\n```');
    expect([ids['1.1']!.id, ids['2.1']!.id]).toEqual(['AC-MAT-003.1', 'AC-MAT-004.1']);

    const crlf = join(PAGE.replaceAll('\n', '\r\n'), SPEC.replaceAll('\n', '\r\n'));
    expect(crlf.markdown).toBe(join(PAGE, SPEC).markdown);

    const many = `# A\n\n## Requirements\n\n${Array.from({ length: 60 }, (_, r) => `### Requirement ${r + 1}: Part ${r + 1}\n\n**User Story:** As a clerk, I want part ${r + 1}, so that it works.\n\n#### Acceptance Criteria\n\n${Array.from({ length: 10 }, (_, c) => `${c + 1}. WHEN step ${r + 1}-${c + 1} comes THE SYSTEM SHALL do part ${r + 1} of line ${c + 1}.`).join('\n')}\n`).join('\n')}`;
    const started = performance.now();
    const big = join(PAGE, many);
    expect(performance.now() - started).toBeLessThan(3_000);
    expect([requirementBlocksOf(big.markdown).length, Object.keys(big.ids).filter((id) => /^\d/.test(id)).length]).toEqual([60, 660]);
    expect(big.ids['60.10']!.id).toBe('AC-MAT-062.10');
  });

  test('no line that says something is lost, whatever the two look like', () => {
    const pages = [PAGE, '', '# Matching', '# Matching\n\nOnly a line.\n', '# Matching\n\n## Requirements\n', '# Matching\n\n## Our own part\n\nText.\n\n## Requirements\n\n- REQ-MAT-001: One rule.\n- REQ-MAT-002: Another rule.\n'];
    const specs = [SPEC, '# Matching\n\nNo heading at all.\n', SPEC.replace('## Requirements\n', '## Requirements\n\n### Notes\n\nA note that is no requirement.\n'), SPEC.replace('## Glossary', '## Non-functional requirements')];
    for (const page of pages) {
      for (const spec of specs) {
        const { markdown } = join(page, spec);
        const now = wordsIn(markdown);
        const has = (line: string) => now.has(line) || [...now].some((other) => other.includes(line));
        const missing = [...wordsIn(withoutPointer(page)), ...wordsIn(spec.replace(/Requirement 1\.2/, 'AC-MAT-003.2').replace(/of Requirement 1/, 'of REQ-MAT-003').replace(/^### Requirement \d: /gm, '### '))].filter((line) => !has(line) && !/^(?:introduction|glossary|acceptance criteria)$/.test(line));
        expect(missing).toEqual([]);
      }
    }
  });
});
