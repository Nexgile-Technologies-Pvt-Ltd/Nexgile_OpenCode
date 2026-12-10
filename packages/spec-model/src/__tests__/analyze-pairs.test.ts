/**
 * SPC-08: `analyzeRequirements` compares only the pairs of criteria that can give an inconsistency
 * (`inconsistencyPairs`), since SPC-08's checks run it on every edit and pair by pair a 200 KB document took 13 s.
 * Here every generated document gets the same analysis as comparing every pair one by one (`allPairs`), and the
 * two large shapes that were slow are checked for time.
 */
import { describe, expect, it } from 'bun:test';
import { analyzeRequirements } from '../analyze.ts';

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
