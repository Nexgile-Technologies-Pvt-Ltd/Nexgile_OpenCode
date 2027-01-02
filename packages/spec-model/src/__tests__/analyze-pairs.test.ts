/**
 * SPC-08: `analyzeRequirements` compares only the pairs of criteria that can give an inconsistency
 * (`inconsistencyPairs`), since SPC-08's checks run it on every edit and pair by pair a 200 KB document took 13 s.
 * Here every generated document gets the same analysis as comparing every pair one by one (`allPairs`), and the
 * two large shapes that were slow are checked for time.
 */
import { describe, expect, it } from 'bun:test';
import { analyzeRequirements } from '../analyze.ts';
import type { ProjectVariants } from '../variant-marks.ts';

/** A seeded generator, so a failure names a document that can be made again. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const TRIGGERS = ['the user signs in', 'the user saves the form', 'a file uploads', 'the network fails', '', 'the user signs in quickly', 'the cart is empty', 'the cart is empty and the user pays', 'signs in'];
const RESPONSES = [
  'show the dashboard',
  'show the dashboard within 2 seconds',
  'show the dashboard within 2000 ms',
  'show the dashboard within 3 seconds',
  'save the form',
  'not save the form',
  'show an error',
  'retry 3 times',
  'retry 5 times',
  'show it',
  'log the event and notify the owner',
  'keep 10 items',
  'keep 12 items in the cart',
  'show',
];
const SYSTEMS = ['system', 'app', 'checkout service'];

const COUNTRIES: ProjectVariants = [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }, { code: 'FR', name: 'France' }] }];
const HOLDS = ['', '', '   _Variants: DE_', '   _Variants: AT, FR_', '   _Variants: not AT_', '   _Variants: FR, DE_'];

/** `lines`: of so many different ones at most, so that the same sentence stands in many places. */
function repeated(seed: number, lines: number, variants: boolean): string {
  const next = random(seed);
  const pool = document(seed).split('\n').filter((line) => /^\d+\. /.test(line)).map((line) => line.replace(/^\d+\. /, '')).slice(0, lines);
  const out = ['# Requirements Document', '', '## Introduction', '', 'A shop.', ''];
  for (let r = 1; r <= 6; r++) {
    out.push(`### Requirement ${r}: Part ${r}`, '', '#### Acceptance Criteria', '');
    for (let c = 1; c <= 5; c++) {
      out.push(`${c}. ${pool[Math.floor(next() * pool.length)]}`);
      const holds = variants ? HOLDS[Math.floor(next() * HOLDS.length)]! : '';
      if (holds) out.push(holds);
    }
    out.push('');
  }
  return out.join('\n');
}

function document(seed: number): string {
  const next = random(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const lines = ['# Requirements Document', '', '## Introduction', '', 'A shop.', ''];
  const requirements = 1 + Math.floor(next() * 4);
  for (let r = 0; r < requirements; r++) {
    lines.push(`### Requirement ${r + 1}: Part ${r + 1}`, '', '**User Story:** As a buyer, I want to pay, so that I get my order.', '', '#### Acceptance Criteria', '');
    const criteria = 1 + Math.floor(next() * 9);
    for (let c = 0; c < criteria; c++) {
      const trigger = pick(TRIGGERS);
      const response = pick(RESPONSES);
      const system = pick(SYSTEMS);
      const shapes = [
        `THE ${system} SHALL ${response}`,
        `WHEN ${trigger} THEN THE ${system} SHALL ${response}`,
        `IF ${trigger} THEN THE ${system} SHALL ${next() < 0.5 ? 'NOT ' : ''}${response}`,
        `WHILE ${trigger} THE ${system} SHALL ${response}`,
        `the ${system} should ${response}`,
        `WHERE ${trigger || 'dark mode'} is enabled THE ${system} SHALL ${response}`,
        `WHILE ${trigger} WHEN ${pick(TRIGGERS)} THEN THE ${system} SHALL ${response}`,
      ];
      lines.push(`${c + 1}. ${pick(shapes)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

describe('analyzeRequirements picks the pairs that can give an inconsistency', () => {
  it('gives the same analysis as comparing every pair, on 1,500 generated documents', () => {
    const seen = new Map<string, number>();
    for (let seed = 1; seed <= 1500; seed++) {
      const md = document(seed);
      const fast = analyzeRequirements(md);
      expect({ seed, analysis: fast }).toEqual({ seed, analysis: analyzeRequirements(md, { allPairs: true }) });
      for (const f of fast.findings) {
        if (f.category !== 'inconsistency') continue;
        const kind = /say the same thing|contradict|different limits|overlap almost entirely/.exec(f.message)?.[0] ?? 'other';
        seen.set(kind, (seen.get(kind) ?? 0) + 1);
      }
    }
    // the documents reach every kind of pair finding, so the comparison means something
    for (const kind of ['say the same thing', 'contradict', 'different limits', 'overlap almost entirely']) expect({ kind, found: (seen.get(kind) ?? 0) > 10 }).toEqual({ kind, found: true });
  });

  it('gives the same where a few sentences stand in many places, also with the variants of a project (#2551)', () => {
    let places = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const variants = seed % 2 === 0 ? COUNTRIES : undefined;
      const md = repeated(seed, 1 + (seed % 7), variants !== undefined);
      const fast = analyzeRequirements(md, { variants });
      expect({ seed, analysis: fast }).toEqual({ seed, analysis: analyzeRequirements(md, { variants, allPairs: true }) });
      places += fast.findings.filter((f) => /ame thing|contradict|different limits/.test(f.message)).length;
    }
    expect(places).toBeGreaterThan(5_000);
  });

  const inconsistencies = (criteria: readonly string[], variants?: ProjectVariants) =>
    analyzeRequirements(['# Requirements', ...criteria.map((c, i) => `### Requirement ${i + 1}: Part ${i + 1}\n\n#### Acceptance Criteria\n\n1. ${c}\n`)].join('\n\n'), { variants })
      .findings.filter((f) => f.category === 'inconsistency' && f.criterionId)
      .map((f) => `${f.criterionId}: ${f.message}`);

  it('a sentence in many places names the first of them, once for each (#2551)', () => {
    const saved = 'IF it cannot be saved THEN THE shop SHALL say so';
    const found = inconsistencies(Array.from({ length: 31 }, () => saved));
    expect(found).toHaveLength(30);
    expect(found.slice(0, 2)).toEqual(['2.1: Criteria 1.1 and 2.1 say the same thing.', '3.1: Criteria 1.1 and 3.1 say the same thing.']);
    expect(found.at(-1)).toBe('31.1: Criteria 1.1 and 31.1 say the same thing.');

    // both limits stand in several places: each place names the first one of the other limit
    const within = (days: number) => `WHEN a refund is asked for THEN THE shop SHALL pay it within ${days} days`;
    expect(inconsistencies([within(5), within(9), within(5), within(9)])).toEqual([
      '2.1: Criteria 1.1 and 2.1 give different limits for the same behaviour.',
      '3.1: Criteria 2.1 and 3.1 give different limits for the same behaviour.',
      '4.1: Criteria 1.1 and 4.1 give different limits for the same behaviour.',
      '3.1: Criteria 1.1 and 3.1 say the same thing.',
      '4.1: Criteria 2.1 and 4.1 say the same thing.',
    ]);
  });

  it('a further place is named when it adds a variant (#2551)', () => {
    const wait = (holds = '') => `THE shop SHALL wait${holds && `\n   _Variants: ${holds}_`}`;
    expect(inconsistencies([wait('DE'), wait('AT'), wait('FR'), wait('DE, AT'), wait()], COUNTRIES)).toEqual([
      '4.1: Criteria 1.1 and 4.1 say the same thing (in DE).',
      '4.1: Criteria 2.1 and 4.1 say the same thing (in AT).',
      '5.1: Criteria 1.1 and 5.1 say the same thing (in DE).',
      '5.1: Criteria 2.1 and 5.1 say the same thing (in AT).',
      '5.1: Criteria 3.1 and 5.1 say the same thing (in FR).',
    ]);
    // the first one holds everywhere: nothing is added after it
    expect(inconsistencies([wait(), wait('DE'), wait('DE, AT')], COUNTRIES)).toEqual(['2.1: Criteria 1.1 and 2.1 say the same thing (in DE).', '3.1: Criteria 1.1 and 3.1 say the same thing (in DE, AT).']);
  });

  it('one that clashes with very many others names the first twenty, and the pairs of a long list are not all made (#2551)', () => {
    const within = (seconds: number) => `WHEN a page is opened THEN THE shop SHALL answer within ${seconds} seconds`;
    const thirty = Array.from({ length: 30 }, (_, i) => within(i + 1));
    const last = inconsistencies(thirty).filter((message) => message.startsWith('30.1:'));
    expect(last).toHaveLength(20);
    expect(last[0]).toContain('Criteria 1.1 and 30.1');
    expect(last.at(-1)).toContain('Criteria 20.1 and 30.1');
    expect(inconsistencies(thirty.slice(0, 21)).filter((message) => message.startsWith('21.1:'))).toHaveLength(20);

    for (const [name, one] of Object.entries({ same: () => within(1), limits: within, refusals: (i: number) => `THE shop SHALL ${i % 2 ? 'NOT ' : ''}show the big red box ${i}` })) {
      const md = `# Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n${Array.from({ length: 2_500 }, (_, i) => `${i + 1}. ${one(i)}`).join('\n')}\n`;
      const started = performance.now();
      const { findings } = analyzeRequirements(md);
      // every pair: 3 million findings, and half a minute
      expect({ name, fast: performance.now() - started < 5_000, few: findings.length < 60_000 }).toEqual({ name, fast: true, few: true });
    }
  });

  it('a 200 KB document of 1,600 criteria is analysed in well under a second, with conditions or without', () => {
    const head = '# Requirements Document\n\n## Introduction\n\nItems.\n';
    const shapes = {
      conditions: (i: number) => [`WHEN the user opens item ${i} THEN THE system SHALL show it within 2 seconds`, `IF item ${i} is missing THEN THE system SHALL show an error`],
      ubiquitous: (i: number) => [`THE system SHALL show thing${i}`, `THE system SHALL store record${i} safely within 5 seconds`],
    };
    for (const [name, criteria] of Object.entries(shapes)) {
      const md =
        head +
        Array.from({ length: 800 }, (_, i) => {
          const [a, b] = criteria(i);
          return `\n### Requirement ${i + 1}: Item ${i}\n\n**User Story:** As a user, I want item ${i}, so that it works.\n\n#### Acceptance Criteria\n\n1. ${a}\n2. ${b}\n`;
        }).join('');
      const started = performance.now();
      const analysis = analyzeRequirements(md);
      const ms = performance.now() - started;
      expect(analysis.criterionCount).toBe(1600);
      expect({ name, fast: ms < 1000 }).toEqual({ name, fast: true });
    }
  });
});
