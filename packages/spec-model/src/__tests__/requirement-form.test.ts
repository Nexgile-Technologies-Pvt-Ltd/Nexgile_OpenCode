/** DPH-1: a requirement in full depth on the page of a feature: title, user story, numbered criteria, beside rules of one line. */
import { describe, expect, test } from 'bun:test';
import { parseRequirementsMd } from '../ears.ts';
import { changedRuleId, replaceRuleIds, ruleIdsOf, rulesWithoutId, settleCriterionNumbers, settleRuleIds, writeCriterionNumbers, writeRuleIds } from '../feature-rule-ids.ts';
import { keepUnlinkedRules, matchFeatureRules, parseFeatureRules, statementsOf, type FeatureRule } from '../feature-rules.ts';
import { parseRequirements } from '../grammar/spec/requirements.ts';
import { numbersToGive } from '../feature-numbers.ts';
import { countedCriteria } from '../requirement-form.ts';
import { buildSpecAgentJobPrompt } from '../agent-jobs.ts';
import { documentPartsOf } from '../document-parts.ts';
import { compareRequirements, requirementItemsOf } from '../requirement-changes.ts';
import { withRuleText } from '../rule-verdicts.ts';
import { proposedRules, ruleEvidenceNumbers } from '../skills/proposed-rules.ts';
import { applyUrgentFixChanges, type UrgentFixChange } from '../urgent-fix.ts';
import { variantUnits } from '../variant-view.ts';
import { exchangeInHeadings, headingTexts } from '../word-changes.ts';
import { changedPlaces, followSourceAnchors, resolveSourceAnchor, sourceAnchorsOf } from '../source-anchors.ts';
import * as before from './fixtures/feature-rules-before-dph1.ts';

/** `# REQ-MAT-001 Title (story)`, `  AC-MAT-001.1 words`, `- REQ-MAT-002 words`; `?` for a rule without a number. */
const shown = (rules: readonly FeatureRule[]): string[] =>
  rules.map((r) => {
    const mark = r.kind === 'requirement' ? '#' : r.kind === 'criterion' ? ' ' : '-';
    return `${mark} ${r.ref ?? '?'} ${r.text}${r.story ? ` (${r.story})` : ''}`;
  });
const read = (body: string) => shown(parseFeatureRules(`# Match\n\n## Requirements\n\n${body}\n`));

const MATCH = [
  '### REQ-MAT-001: Match a line to an order',
  '',
  '**User Story:** As a clerk, I want each line matched to its order, so that I only look at the ones left over.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a line has the number of an order THEN THE system SHALL match the two',
  '2. IF no order has the number THEN THE system SHALL list the line as left over',
  '3. WHILE an order is closed THE system SHALL refuse a line for it',
].join('\n');
const MATCH_READ = [
  '# REQ-MAT-001 Match a line to an order (As a clerk, I want each line matched to its order, so that I only look at the ones left over.)',
  '  AC-MAT-001.1 WHEN a line has the number of an order THEN THE system SHALL match the two',
  '  AC-MAT-001.2 IF no order has the number THEN THE system SHALL list the line as left over',
  '  AC-MAT-001.3 WHILE an order is closed THE system SHALL refuse a line for it',
];

describe('the grammar: small pages in both forms, three languages, broken ones too', () => {
  const PAGES: Array<[name: string, page: string, rules: string[]]> = [
    ['title, story, criteria', MATCH, MATCH_READ],
    ['rules of one line alone', '- REQ-MAT-001: One.\n- Two.', ['- REQ-MAT-001 One.', '- ? Two.']],
    ['both forms on one page, a line first', `- REQ-MAT-009: One line stays.\n\n${MATCH}`, ['- REQ-MAT-009 One line stays.', ...MATCH_READ]],
    ['a line with its own id after the criteria', `${MATCH}\n\nREQ-MAT-009: One line stays.`, [...MATCH_READ, '- REQ-MAT-009 One line stays.']],
    ['a bullet with its own id after numbered criteria is a rule of one line', `${MATCH}\n\n- REQ-MAT-009: One line stays.`, [...MATCH_READ, '- REQ-MAT-009 One line stays.']],
    ['a line in another group after it', `${MATCH}\n\n### Limits\n\n- At most 5 a day.`, [...MATCH_READ, '- ? At most 5 a day.']],
    ['a requirement without a story', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\n2. Two', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '  AC-MAT-001.2 Two']],
    ['a story without criteria', '### REQ-MAT-001: T\n\n**User Story:** As a clerk, I want X', ['# REQ-MAT-001 T (As a clerk, I want X)']],
    ['a story without criteria: its other lines are rules as before', '### REQ-MAT-001: T\n\n**User Story:** As a clerk, I want X\n\n- One.\n\nTwo.', ['# REQ-MAT-001 T (As a clerk, I want X)', '- ? One.', '- ? Two.']],
    ['the heading of the criteria with nothing below it', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n### REQ-MAT-002: U', ['# REQ-MAT-001 T', '- REQ-MAT-002 U']],
    ['a criterion without a requirement above it is a rule of one line', '### Acceptance Criteria\n\n1. One\n2. Two', ['- ? One', '- ? Two']],
    ['a story without a requirement above it is no rule', '**User Story:** As a clerk, I want X\n\n- One.', ['- ? One.']],
    ['no number yet', '### Match a line\n\n**User Story:** As a clerk, I want X\n\n#### Acceptance Criteria\n\n1. One', ['# ? Match a line (As a clerk, I want X)', '  ? One']],
    ['the number of a change is none of a feature', '### Requirement 3: Match a line\n\n#### Acceptance Criteria\n\n1. One', ['# ? Match a line', '  ? One']],
    ['the word Requirement before the id', '### Requirement REQ-MAT-003: Match\n\n#### Acceptance Criteria\n\n1. One', ['# REQ-MAT-003 Match', '  AC-MAT-003.1 One']],
    ['a bold label in place of the heading', '### REQ-MAT-001: T\n\n**Acceptance Criteria:**\n\n1. One', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One']],
    ['a plain label with a colon', '### REQ-MAT-001: T\n\nUser story: As a clerk, I want X\n\nAcceptance criteria:\n\n1. One', ['# REQ-MAT-001 T (As a clerk, I want X)', '  AC-MAT-001.1 One']],
    ['the story as an item of a list, over two lines', '### REQ-MAT-001: T\n\n- **User Story**: As a clerk,\\\n  I want X\n\n#### Acceptance Criteria\n\n1. One', ['# REQ-MAT-001 T (As a clerk, I want X)', '  AC-MAT-001.1 One']],
    ['the label of the story alone, the story below it', '### REQ-MAT-001: T\n\n**User Story:**\n\nAs a clerk, I want X\n\n#### Acceptance Criteria\n\n1. One', ['# REQ-MAT-001 T (As a clerk, I want X)', '  AC-MAT-001.1 One']],
    ['a note before the criteria is no rule', '### REQ-MAT-001: T\n\nThis comes from the old system.\n\n#### Acceptance Criteria\n\n1. One\n\nAnd this is a note as well.', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One']],
    ['the numbers that are written count, not the places', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n2. Two\n5. Five\n12) Twelve', ['# REQ-MAT-001 T', '  AC-MAT-001.2 Two', '  AC-MAT-001.5 Five', '  AC-MAT-001.12 Twelve']],
    ['a criterion that writes its number', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n- **AC-MAT-001.4:** Four\n1. ac-mat-001.7: Seven', ['# REQ-MAT-001 T', '  AC-MAT-001.4 Four', '  AC-MAT-001.7 Seven']],
    ['a criterion that kept the id of its rule', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\n2. REQ-MAT-004: It was a rule.', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '  REQ-MAT-004 It was a rule.']],
    ['bullets are criteria without a number', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n- One\n- [ ] Two', ['# REQ-MAT-001 T', '  ? One', '  ? Two']],
    ['a list inside a criterion belongs to it', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. It shows:\n   - the name\n   - the price\n2. Two', ['# REQ-MAT-001 T', '  AC-MAT-001.1 It shows: - the name - the price', '  AC-MAT-001.2 Two']],
    ['a table, a picture and code inside a criterion are none of its words', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. As in the table:\n\n   | a | b |\n   | - | - |\n   | 1 | 2 |\n\n   ![A screen](x.png)\n\n   ```\n   1. code\n   ```\n2. Two', ['# REQ-MAT-001 T', '  AC-MAT-001.1 As in the table:', '  AC-MAT-001.2 Two']],
    ['a criterion that goes on in the next line and the next paragraph', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\ngoes on\n\n   and on\n2. Two', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One goes on and on', '  AC-MAT-001.2 Two']],
    ['what differs between products is no word of a criterion', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\n\n   _Variants: DE_\n\n   _Quality target: Answer time. Measured by: load test_\n2. Two', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '  AC-MAT-001.2 Two']],
    ['a line in italics is no criterion', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. _What must hold?_', ['# REQ-MAT-001 T']],
    ['a group above, requirements one level below', `### Group\n\n#### REQ-MAT-001: T\n\n##### Acceptance Criteria\n\n1. One\n\n#### REQ-MAT-002: U\n\n##### Acceptance Criteria\n\n1. One`, ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '# REQ-MAT-002 U', '  AC-MAT-002.1 One']],
    ['the criteria at the level of the requirement', '### REQ-MAT-001: T\n\n### Acceptance Criteria\n\n1. One\n\n### REQ-MAT-002: U\n\n### Acceptance Criteria\n\n1. One', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '# REQ-MAT-002 U', '  AC-MAT-002.1 One']],
    ['notes below a heading of their own', '### REQ-MAT-001: T\n\n#### Notes\n\nA note.\n\n#### Acceptance Criteria\n\n1. One\n\n#### Later\n\n- Not now.', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One']],
    ['the same number twice after a paste', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\n\n### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '# REQ-MAT-001 T', '  AC-MAT-001.1 One']],
    ['a prefix with two parts, a title with marks', '### **REQ-AUTH-PR-001:** Reset a `password`\n\n#### Acceptance Criteria\n\n1. **One** [two](https://a.test)', ['# REQ-AUTH-PR-001 Reset a password', '  AC-AUTH-PR-001.1 One two']],
    ['German', '### Anforderung REQ-ABG-001: Zeile zuordnen\n\n**User Story:** Als Sachbearbeiterin möchte ich X, damit Y\n\n#### Akzeptanzkriterien\n\n1. WENN eine Zeile kommt, MUSS das System sie zuordnen', ['# REQ-ABG-001 Zeile zuordnen (Als Sachbearbeiterin möchte ich X, damit Y)', '  AC-ABG-001.1 WENN eine Zeile kommt, MUSS das System sie zuordnen']],
    ['German, a label in place of the heading', '### REQ-ABG-001: Zeile\n\n**Nutzergeschichte:** Als Sachbearbeiterin möchte ich X\n\n**Akzeptanzkriterien:**\n\n1. Eins', ['# REQ-ABG-001 Zeile (Als Sachbearbeiterin möchte ich X)', '  AC-ABG-001.1 Eins']],
    ['French', "### Exigence REQ-RAP-001 : Rapprocher une ligne\n\n**Récit utilisateur :** En tant que comptable, je veux X, afin de Y\n\n#### Critères d'acceptation\n\n1. QUAND une ligne arrive, le système DOIT la rapprocher", ['# REQ-RAP-001 Rapprocher une ligne (En tant que comptable, je veux X, afin de Y)', '  AC-RAP-001.1 QUAND une ligne arrive, le système DOIT la rapprocher']],
    ['code between the criteria is no criterion', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n```\n1. code\n```\n\n1. One', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One']],
    ['a table between the criteria', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\n\n| a |\n| - |\n\n2. Two', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One', '  AC-MAT-001.2 Two']],
    ['nothing below Not live', `### Not live\n\n#### REQ-MAT-001: T\n\n##### Acceptance Criteria\n\n1. One\n\n### REQ-MAT-002: U\n\n#### Acceptance Criteria\n\n1. Two`, ['# REQ-MAT-002 U', '  AC-MAT-002.1 Two']],
    ['words that only sound like the form', '### Acceptance of parcels\n\n- Acceptance criteria are checked by a clerk.\n- User stories are shown on the board.\n- The user story has a number: 3.\n\n### Acceptance criteria of the import\n\n- One.', ['- ? Acceptance criteria are checked by a clerk.', '- ? User stories are shown on the board.', '- ? The user story has a number: 3.', '- ? One.']],
    ['an empty criterion that somebody begins to write', '### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. One\n2. ', ['# REQ-MAT-001 T', '  AC-MAT-001.1 One']],
  ];
  test(`${PAGES.length} pages`, () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(40);
    for (const [name, page, rules] of PAGES) expect(read(page), name).toEqual(rules);
  });
  test('the same with the line ends of Windows', () => {
    for (const [name, page] of PAGES) {
      const md = `# Match\n\n## Requirements\n\n${page}\n`;
      expect(parseFeatureRules(md.replaceAll('\n', '\r\n')), name).toEqual(parseFeatureRules(md));
    }
  });
  test('the page of a change reads the same requirements, stories and criteria', () => {
    const change = `# Requirements: Match\n\n## Requirements\n\n${MATCH}\n`;
    const own = parseFeatureRules(change);
    const [grammar] = parseRequirements(change).requirements;
    const [ears] = parseRequirementsMd(change).requirements;
    for (const read of [grammar!, ears!]) {
      expect({ id: read.id, title: read.title, story: read.userStory }).toEqual({ id: own[0]!.ref!, title: own[0]!.text, story: own[0]!.story });
      expect(read.criteria.map((c) => [c.id, c.text])).toEqual(own.slice(1).map((r) => [r.ref!, r.text]));
    }
  });
  test('where it stands: the heading, all of it, the criteria with what is below them', () => {
    const rules = parseFeatureRules(`## Requirements\n\n### Group\n\n#### REQ-MAT-001: T\n\n##### Acceptance Criteria\n\n1. One\n\n   | a |\n   | - |\n2. Two\n\n### Next\n`);
    expect(rules.map(({ line, endLine, blockEnd, heading, of }) => ({ line, endLine, blockEnd, heading, of }))).toEqual([
      { line: 4, endLine: 5, blockEnd: 13, heading: 'Group', of: undefined },
      { line: 8, endLine: 9, blockEnd: 12, heading: 'REQ-MAT-001: T', of: 0 },
      { line: 12, endLine: 13, blockEnd: undefined, heading: 'REQ-MAT-001: T', of: 0 },
    ]);
  });
  test('what counts as said: the criteria, a requirement without any, a rule of one line', () => {
    const rules = parseFeatureRules(`## Requirements\n\n- One line.\n\n${MATCH}\n\n### REQ-MAT-002: Later\n\n**User Story:** As a clerk, I want X\n`);
    expect(shown(statementsOf(rules)).map((r) => r.slice(0, 14))).toEqual(['- ? One line.', '  AC-MAT-001.1', '  AC-MAT-001.2', '  AC-MAT-001.3', '# REQ-MAT-002 ']);
  });
  test('200 criteria below one requirement, and 60 requirements with 10 each, in a moment', () => {
    const many = `## Requirements\n\n### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n${Array.from({ length: 200 }, (_, i) => `${i + 1}. WHEN case ${i} comes THEN THE system SHALL answer ${i}`).join('\n')}\n`;
    expect(parseFeatureRules(many).at(-1)).toMatchObject({ ref: 'AC-MAT-001.200', of: 0 });
    const all = `## Requirements\n\n${Array.from({ length: 60 }, (_, r) => `### REQ-MAT-${String(r + 1).padStart(3, '0')}: T${r}\n\n**User Story:** As a clerk, I want ${r}\n\n#### Acceptance Criteria\n\n${Array.from({ length: 10 }, (_, i) => `${i + 1}. WHEN ${r}.${i} THEN THE system SHALL answer`).join('\n')}`).join('\n\n')}\n`;
    const from = performance.now();
    expect(parseFeatureRules(all)).toHaveLength(660);
    expect(performance.now() - from).toBeLessThan(250);
  });
});

// ── pages from before ──────────────────────────────────────────────────────

/** Always the same numbers, so that a page that fails can be looked at again. */
function numbers(seed: number): (max: number) => number {
  let a = seed >>> 0;
  return (max) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
}

function oldPage(seed: number): string {
  const n = numbers(seed);
  const pick = <T>(list: readonly T[]): T => list[n(list.length)]!;
  let id = 0;
  const ref = () => (n(3) === 0 ? '' : pick([`REQ-OLD-${String(++id).padStart(3, '0')}: `, `**REQ-OLD-${String(++id).padStart(3, '0')}:** `, `REQ-OLD-${++id} `]));
  const words = () =>
    pick([
      'Refunds over 500 EUR need an approval.',
      'WHEN a customer pays twice THEN THE shop SHALL give one payment back.',
      'Acceptance criteria are checked by the clerk who sent the parcel.',
      'The user story of a board has a title and a colour.',
      'Ein Kunde kann seine Bestellung bis zum Versand ändern.',
      'La critique d’un article reste visible pendant 30 jours.',
      'The history shows the last `20` entries, [the older ones](https://a.test/x) on request.',
      'A story without a title is not shown: it waits.',
      'These limits hold:',
      '_What is it for?_',
    ]) + (n(4) === 0 ? ` It holds for ${n(90)} days.` : '');
  const block = (): string =>
    pick([
      () => Array.from({ length: 1 + n(5) }, () => `- ${ref()}${words()}`).join('\n'),
      () => Array.from({ length: 1 + n(4) }, (_, i) => `${i + 1}. ${ref()}${words()}`).join('\n'),
      () => `- ${ref()}${words()}\n  goes on here\n  - ${ref()}${words()}\n    - ${words()}`,
      () => `${ref()}${words()}`,
      () => `${words()}\\\n${words()}`,
      () => `- [${pick(['x', ' '])}] ${ref()}${words()}`,
      () => `- ${ref()}${words()}\n\n  _Variants: DE, not CH_\n\n- ${words()}`,
      () => '| a | b |\n| - | - |\n| 1 | 2 |',
      () => '```\n- no rule\n```',
      () => `> ${words()}`,
      () => '![A screen](x.png)',
    ])();
  const heading = () => `${pick(['###', '####'])} ${pick([ref(), ''])}${pick(['Limits', 'Stories', 'Acceptance of parcels', 'Critical cases', 'Not live', 'Benutzer', 'Criteria for the import'])}`;
  const section = (name: string) => [`## ${name}`, ...Array.from({ length: 1 + n(6) }, () => (n(4) === 0 ? heading() : block()))].join('\n\n');
  return [
    ...(n(5) === 0 ? ['---\nlanguage: de\n---'] : []),
    '# An old page',
    section('Overview'),
    section(pick(['Requirements', 'Anforderungen', 'Exigences'])),
    section(pick(['Behaviour and rules', 'Verhalten und Regeln', 'Feature Behavior & Rules'])),
    section('Open questions'),
  ].join('\n\n') + '\n';
}

describe('a page from before', () => {
  const pages = Array.from({ length: 200 }, (_, i) => oldPage(i + 1));
  test('200 made-up pages have the rules that they had', () => {
    let rules = 0;
    let differ = 0;
    pages.forEach((page, i) => {
      const [was, is] = [before.parseFeatureRules(page), parseFeatureRules(page)];
      rules += was.length;
      if (JSON.stringify(was) !== JSON.stringify(is)) differ++;
      expect(is, `page ${i + 1}`).toEqual(was);
    });
    expect(differ).toBe(0);
    expect(rules).toBeGreaterThan(1_000);
  });
  test('and each rule is found again as it was found', () => {
    pages.slice(1).forEach((page, i) => {
      const [a, b] = [before.parseFeatureRules(pages[i]!), before.parseFeatureRules(page)];
      expect(matchFeatureRules(a, b), `pages ${i + 1} and ${i + 2}`).toEqual(before.matchFeatureRules(a, b));
    });
  });
});

// ── the same rule in other words, in another place, in the other form ──────

const page = (...blocks: string[]) => `# Match\n\n## Requirements\n\n${blocks.join('\n\n')}\n`;
const requirement = (ref: string, title: string, criteria: string[], first = 1) => `### ${ref}: ${title}\n\n**User Story:** As a clerk, I want ${title}\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${first + i}. ${c}`).join('\n')}`;
/** For each rule of `after`: the number of the rule it was. */
const was = (a: string, b: string) => {
  const [x, y] = [parseFeatureRules(a), parseFeatureRules(b)];
  return Object.fromEntries(matchFeatureRules(x, y).map((at, i) => [`${y[i]!.ref ?? y[i]!.text}`, at < 0 ? null : (x[at]!.ref ?? x[at]!.text)]));
};
const A = 'WHEN a line has the number of an order THEN THE system SHALL match the two';
const B = 'IF no order has the number THEN THE system SHALL list the line as left over';
const C = 'WHILE an order is closed THE system SHALL refuse a line for it';

describe('a rule stays the same rule', () => {
  test('a list that is numbered anew: each criterion goes with its words', () => {
    expect(was(page(requirement('REQ-MAT-001', 'T', [A, B, C])), page(requirement('REQ-MAT-001', 'T', [A, 'WHEN two orders have the number THEN THE system SHALL ask', B, C])))).toEqual({
      'REQ-MAT-001': 'REQ-MAT-001',
      'AC-MAT-001.1': 'AC-MAT-001.1',
      'AC-MAT-001.2': null,
      'AC-MAT-001.3': 'AC-MAT-001.2',
      'AC-MAT-001.4': 'AC-MAT-001.3',
    });
  });
  test('a criterion written anew under its number is the same one; two that share only WHEN and SHALL are not', () => {
    expect(was(page(requirement('REQ-MAT-001', 'T', [A, B])), page(requirement('REQ-MAT-001', 'T', [A, 'WHEN the printer is off THEN THE system SHALL wait'])))['AC-MAT-001.2']).toBe('AC-MAT-001.2');
    expect(was(page(requirement('REQ-MAT-001', 'T', [A, B])), page(requirement('REQ-MAT-001', 'T', [A]), requirement('REQ-MAT-002', 'U', ['WHEN the printer is off THEN THE system SHALL wait'])))['AC-MAT-002.1']).toBeNull();
  });
  test('a requirement that moves up, and one before it that goes, change nothing', () => {
    const [one, two, three] = [requirement('REQ-MAT-001', 'One', [A]), requirement('REQ-MAT-002', 'Two', [B, C]), requirement('REQ-MAT-003', 'Three', ['WHEN x THEN THE system SHALL y'])];
    expect(was(page(one, two, three), page(three, two))).toEqual({ 'REQ-MAT-003': 'REQ-MAT-003', 'AC-MAT-003.1': 'AC-MAT-003.1', 'REQ-MAT-002': 'REQ-MAT-002', 'AC-MAT-002.1': 'AC-MAT-002.1', 'AC-MAT-002.2': 'AC-MAT-002.2' });
  });
  test('a criterion that moves to another requirement goes with its words', () => {
    expect(was(page(requirement('REQ-MAT-001', 'One', [A, B]), requirement('REQ-MAT-002', 'Two', [C])), page(requirement('REQ-MAT-001', 'One', [A]), requirement('REQ-MAT-002', 'Two', [C, B])))['AC-MAT-002.2']).toBe('AC-MAT-001.2');
  });
  test('a line that becomes a requirement: what was said of its words goes to the criterion that says them, and back', () => {
    const line = page('- REQ-MAT-003: Lines without an order number are listed for a clerk.\n- REQ-MAT-004: A closed order takes no line.');
    const deep = page(requirement('REQ-MAT-003', 'Lines left over', ['WHEN a line has no order number THEN THE system SHALL list it for a clerk', C]), '- REQ-MAT-004: A closed order takes no line.');
    expect(was(line, deep)).toEqual({ 'REQ-MAT-003': null, 'AC-MAT-003.1': 'REQ-MAT-003', 'AC-MAT-003.2': null, 'REQ-MAT-004': 'REQ-MAT-004' });
    expect(was(deep, line)).toEqual({ 'REQ-MAT-003': 'AC-MAT-003.1', 'REQ-MAT-004': 'REQ-MAT-004' });
  });
  test('a line whose words are the title: the title is the rule', () => {
    expect(was(page('- REQ-MAT-003: Lines left over are listed'), page(requirement('REQ-MAT-003', 'Lines left over are listed', ['WHEN the printer is off THEN THE system SHALL wait'])))).toEqual({ 'REQ-MAT-003': 'REQ-MAT-003', 'AC-MAT-003.1': null });
  });
  test('a line that becomes a criterion of another requirement, with its id and without', () => {
    const line = page('- REQ-MAT-004: A closed order takes no line.');
    expect(was(line, page(requirement('REQ-MAT-001', 'T', [A, 'REQ-MAT-004: A closed order takes no line.'])))).toMatchObject({ 'REQ-MAT-001': null, 'REQ-MAT-004': 'REQ-MAT-004' });
    expect(was(line, page(requirement('REQ-MAT-001', 'T', [A, 'A closed order takes no line.'])))).toMatchObject({ 'AC-MAT-001.2': 'REQ-MAT-004' });
  });
});

describe('what a source, a comment or a link is attached to', () => {
  const ids = (markdown: string) => sourceAnchorsOf(markdown, 'feature').filter((a) => a.kind !== 'heading').map((a) => `${a.kind} ${a.id}`);
  const moved = (a: string, b: string) => Object.fromEntries([...followSourceAnchors(sourceAnchorsOf(a, 'feature'), sourceAnchorsOf(b, 'feature'))].flatMap(([from, to]) => (from.startsWith('#') ? [] : [[from, to?.id ?? null]])));
  test('the requirement, each criterion, a criterion with the id of its rule', () => {
    const md = page(requirement('REQ-MAT-001', 'T', [A, `REQ-MAT-004: ${C}`]), '- REQ-MAT-009: One line.');
    expect(ids(md)).toEqual(['requirement REQ-MAT-001', 'criterion AC-MAT-001.1', 'requirement REQ-MAT-004', 'requirement REQ-MAT-009']);
    const anchors = sourceAnchorsOf(md, 'feature');
    expect(resolveSourceAnchor('ac-mat-001.1', anchors)?.text).toBe(A);
    // all that stands below its heading, as on the page of a change
    expect(anchors.find((a) => a.id === 'REQ-MAT-001')).toMatchObject({ line: 5, endLine: 14 });
    // the heading of the criteria is a place too, the heading of the requirement is the requirement
    expect(anchors.filter((a) => a.kind === 'heading').map((a) => a.id)).toEqual(['#match', '#requirements', '#acceptance-criteria']);
  });
  test('a requirement that waits for its number is still a heading', () => {
    expect(sourceAnchorsOf(page('### Match\n\n#### Acceptance Criteria\n\n1. One'), 'feature').map((a) => a.id)).toContain('#match-1');
  });
  test('they go with the words: numbered anew, moved, and between the two forms', () => {
    expect(moved(page(requirement('REQ-MAT-001', 'T', [A, B])), page(requirement('REQ-MAT-001', 'T', [C, A, B])))).toEqual({ 'REQ-MAT-001': 'REQ-MAT-001', 'AC-MAT-001.1': 'AC-MAT-001.2', 'AC-MAT-001.2': 'AC-MAT-001.3' });
    const line = page('- REQ-MAT-003: Lines without an order number are listed for a clerk.\n- REQ-MAT-004: A closed order takes no line.');
    const deep = page(requirement('REQ-MAT-003', 'Lines left over', ['WHEN a line has no order number THEN THE system SHALL list it for a clerk', 'A closed order takes no line.']));
    expect(moved(line, deep)).toEqual({ 'REQ-MAT-003': 'AC-MAT-003.1', 'REQ-MAT-004': 'AC-MAT-003.2' });
    expect(moved(deep, line)).toEqual({ 'REQ-MAT-003': null, 'AC-MAT-003.1': 'REQ-MAT-003', 'AC-MAT-003.2': 'REQ-MAT-004' });
  });
  test('the row of a rule and the place of its sources always go the same way', () => {
    const line = page('- REQ-MAT-003: Lines without an order number are listed for a clerk.\n- REQ-MAT-004: A closed order takes no line.\n- REQ-MAT-005: Two orders with one number: a clerk chooses.');
    const deep = page(requirement('REQ-MAT-003', 'Lines left over', ['WHEN a line has no order number THEN THE system SHALL list it for a clerk', C]), requirement('REQ-MAT-004', 'A closed order takes no line', ['WHEN the printer is off THEN THE system SHALL wait']), requirement('REQ-MAT-005', 'Two orders', ['WHEN two orders have one number THEN THE system SHALL let a clerk choose']));
    for (const [a, b] of [[line, deep], [deep, line]] as const) {
      const rows = Object.entries(was(a, b)).flatMap(([now, from]) => (from ? [[from, now]] : [])).sort();
      const places = Object.entries(moved(a, b)).flatMap(([from, now]) => (now ? [[from, now]] : [])).sort();
      expect(places).toEqual(rows);
    }
  });
  test('which places a change wrote', () => {
    const [a, b] = [page(requirement('REQ-MAT-001', 'T', [A, B])), page(requirement('REQ-MAT-001', 'T', [A, `${B} in red`]))];
    expect([...changedPlaces(a, b, 'feature', sourceAnchorsOf(b, 'feature'))].filter((id) => !id.startsWith('#'))).toEqual(['REQ-MAT-001', 'AC-MAT-001.2']);
  });
});

// ── ids and numbers ────────────────────────────────────────────────────────

describe('ids and numbers', () => {
  test('a requirement waits for an id in its heading, a criterion for none', () => {
    const md = page('- One line.', '### Match a line\n\n#### Acceptance Criteria\n\n1. One', '### Requirement 2: Two lines\n\n#### Acceptance Criteria\n\n1. One');
    const waiting = rulesWithoutId(md);
    expect(waiting.map((r) => r.text)).toEqual(['One line.', 'Match a line', 'Two lines']);
    const numbered = writeRuleIds(md, new Map(waiting.map((r, i) => [r.line, `REQ-MAT-00${i + 1}`])));
    expect(shown(parseFeatureRules(numbered))).toEqual(['- REQ-MAT-001 One line.', '# REQ-MAT-002 Match a line', '  AC-MAT-002.1 One', '# REQ-MAT-003 Two lines', '  AC-MAT-003.1 One']);
    expect(numbered).toContain('### REQ-MAT-003: Two lines\n');
    expect(ruleIdsOf(numbered)).toEqual(['REQ-MAT-001', 'REQ-MAT-002', 'REQ-MAT-003']);
  });
  test('an answer that numbers the list anew: what was there keeps its number, the new one gets the next', () => {
    const base = page(requirement('REQ-MAT-001', 'T', [A, B, C]));
    const reply = page(requirement('REQ-MAT-001', 'T', [A, 'WHEN two orders have the number THEN THE system SHALL ask', B, C]));
    expect(shown(parseFeatureRules(settleCriterionNumbers(base, reply))).slice(1)).toEqual([`  AC-MAT-001.1 ${A}`, '  AC-MAT-001.4 WHEN two orders have the number THEN THE system SHALL ask', `  AC-MAT-001.2 ${B}`, `  AC-MAT-001.3 ${C}`]);
    expect(settleCriterionNumbers(base, base)).toBe(base);
    // one that is gone leaves its number free, and nobody takes it over
    expect(shown(parseFeatureRules(settleCriterionNumbers(base, page(requirement('REQ-MAT-001', 'T', [A, C])))))).toEqual(['# REQ-MAT-001 T (As a clerk, I want T)', `  AC-MAT-001.1 ${A}`, `  AC-MAT-001.3 ${C}`]);
  });
  test('a number with a digit more moves what stands below the item', () => {
    const md = page(requirement('REQ-MAT-001', 'T', ['One\n   - a\n\n   | a |\n   | - |', 'Two']));
    const wide = writeCriterionNumbers(md, new Map([[10, 12]]));
    expect(wide).toContain('12. One\n    - a\n\n    | a |\n    | - |\n2. Two');
    expect(writeCriterionNumbers(wide, new Map([[10, 1]]))).toBe(md);
  });
  test('the ids of an answer: a new requirement gets a new one, an old rule that became a criterion keeps its own', () => {
    const base = page('- REQ-MAT-001: A closed order takes no line.', requirement('REQ-MAT-002', 'T', [A]));
    const reply = page(requirement('REQ-MAT-002', 'T', [A, 'A closed order takes no line.']), requirement('REQ-NEW-001', 'New', [B]));
    const settled = settleRuleIds(base, reply);
    expect(settled.fresh).toHaveLength(1);
    const text = writeRuleIds(settled.markdown, new Map([[settled.fresh[0]!, 'REQ-MAT-003']]));
    expect(shown(parseFeatureRules(text)).map((r) => r.slice(0, 14))).toEqual(['# REQ-MAT-002 ', '  AC-MAT-002.1', '  REQ-MAT-001 ', '# REQ-MAT-003 ', '  AC-MAT-003.1']);
  });
  test('a requirement waits for an id also on a page that has none; its lines do not', () => {
    const settled = settleRuleIds(page('- One.'), page('- One.\n- Two.', requirement('REQ-X-001', 'New', [B])));
    expect(settled.fresh).toHaveLength(1);
    expect(settled.markdown).toContain('### New\n');
  });
});

describe('rules that nobody linked to a change come back word for word', () => {
  const [ONE, TWO] = [requirement('REQ-MAT-001', 'One', [A, B, C]), requirement('REQ-MAT-002', 'Two', ['WHEN x THEN THE system SHALL y'])];
  const base = page('- REQ-MAT-009: One line.', ONE, TWO);
  const kept = (reply: string, linked: string[]) => keepUnlinkedRules(base, reply, linked.map((ref) => ({ ref, text: '' })));
  test('a criterion that was changed or left out, a story, a title', () => {
    const { markdown, kept: count } = kept(page('- REQ-MAT-009: One line.', requirement('REQ-MAT-001', 'Other', [A, `${B} today`]), TWO.replace('As a clerk, I want Two', 'As a boss, I want it')), ['REQ-MAT-002']);
    expect(shown(parseFeatureRules(markdown)).slice(1, 5)).toEqual(['# REQ-MAT-001 One (As a clerk, I want One)', `  AC-MAT-001.1 ${A}`, `  AC-MAT-001.2 ${B}`, `  AC-MAT-001.3 ${C}`]);
    expect(markdown).toContain('As a boss');
    expect(count).toBe(3);
  });
  test('a requirement that was left out comes back with its story and its criteria, where it was', () => {
    expect(kept(page('- REQ-MAT-009: One line.', TWO), []).markdown.trim()).toBe(base.trim());
    expect(shown(parseFeatureRules(kept(page('- REQ-MAT-009: One line.', ONE), []).markdown))).toEqual(shown(parseFeatureRules(base)));
  });
  test('who may change a requirement may change its criteria', () => {
    expect(kept(page('- REQ-MAT-009: One line.', requirement('REQ-MAT-001', 'One', [A]), TWO), ['REQ-MAT-001']).kept).toBe(0);
  });
});

// ── whoever reads and writes rules knows both levels ───────────────────────

describe('what reads and writes the rules of a feature', () => {
  const md = page('- REQ-MAT-009: One line.', requirement('REQ-MAT-001', 'One', [A, `${B}\n   - in red\n\n   | a |\n   | - |`, C]), requirement('REQ-MAT-002', 'Two', ['WHEN x THEN THE system SHALL y']));
  const rules = parseFeatureRules(md);
  const of = (ref: string) => rules.find((r) => r.ref === ref)!;
  const after = (...changes: Array<Partial<UrgentFixChange> & { action: string }>) => applyUrgentFixChanges(md, changes.map((c) => ({ feature: 0, why: '', ...c })) as UrgentFixChange[]);

  test('a change of a rule: a criterion and a title keep their numbers, a requirement leaves with its criteria', () => {
    expect(shown(parseFeatureRules(after({ action: 'change', rule: of('AC-MAT-001.1'), text: 'Other words' }, { action: 'change', rule: of('REQ-MAT-002'), text: 'New title' })))).toEqual([
      '- REQ-MAT-009 One line.',
      '# REQ-MAT-001 One (As a clerk, I want One)',
      '  AC-MAT-001.1 Other words',
      `  AC-MAT-001.2 ${B} - in red`,
      `  AC-MAT-001.3 ${C}`,
      '# REQ-MAT-002 New title (As a clerk, I want Two)',
      '  AC-MAT-002.1 WHEN x THEN THE system SHALL y',
    ]);
    const without = after({ action: 'remove', rule: of('REQ-MAT-001'), why: 'nobody uses it' }, { action: 'remove', rule: of('AC-MAT-002.1'), why: 'the same' });
    expect(shown(parseFeatureRules(without))).toEqual(['- REQ-MAT-009 One line.', '# REQ-MAT-002 Two (As a clerk, I want Two)']);
    expect(without).toContain('*Removed: nobody uses it.*');
    expect(without).toContain('1. *Removed: the same.*');
  });
  test('a new rule goes to the rules of one line, never into the criteria of a requirement', () => {
    expect(shown(parseFeatureRules(after({ action: 'add', section: 'requirements', text: 'A new one.' }))).slice(0, 3)).toEqual(['- REQ-MAT-009 One line.', '- ? A new one.', '# REQ-MAT-001 One (As a clerk, I want One)']);
    const alone = page(requirement('REQ-MAT-001', 'One', [A]));
    const added = applyUrgentFixChanges(alone, [{ action: 'add', feature: 0, section: 'requirements', text: 'A new one.', why: '' }]);
    expect(shown(parseFeatureRules(added))).toEqual(['- ? A new one.', '# REQ-MAT-001 One (As a clerk, I want One)', `  AC-MAT-001.1 ${A}`]);
  });
  test('the words that an expert says are right take the place of a criterion', () => {
    expect(withRuleText(md, of('AC-MAT-001.3'), 'A closed order takes no line')).toContain('3. A closed order takes no line\n');
    const written = page('### Requirement 4: Old title\n\n#### Acceptance Criteria\n\n- AC-MAT-004.1: One');
    const [title, criterion] = parseFeatureRules(written);
    expect(withRuleText(written, title!, 'New title')).toContain('### Requirement 4: New title\n');
    expect(withRuleText(written, criterion!, 'Two')).toContain('- AC-MAT-004.1: Two\n');
  });
  test('two versions: what became of a requirement, by its story and each criterion', () => {
    const items = requirementItemsOf(md, 'feature');
    expect(items.map((i) => [i.id, i.title, i.criteria.map((c) => c.id)])).toEqual([
      ['REQ-MAT-009', '', []],
      ['REQ-MAT-001', 'One', ['AC-MAT-001.1', 'AC-MAT-001.2', 'AC-MAT-001.3']],
      ['REQ-MAT-002', 'Two', ['AC-MAT-002.1']],
    ]);
    const now = requirementItemsOf(after({ action: 'change', rule: of('AC-MAT-001.3'), text: `${C} at night` }), 'feature');
    expect(compareRequirements(items, now).map((c) => [c.id, c.change, c.textChanged, c.criteria.map((k) => [k.id, k.change])])).toEqual([['REQ-MAT-001', 'changed', false, [['AC-MAT-001.3', 'changed']]]]);
  });
  test('the parts of the document in the tree are its requirements and lines, not their criteria', () => {
    const parts = documentPartsOf(page(requirement('REQ-MAT-001', 'One', [A, 'REQ-MAT-004: It was a rule.']), '- REQ-MAT-009: One line.'), 'feature');
    expect(parts.parts.map((p) => [p.number, p.title])).toEqual([['001', 'One'], ['009', 'One line.']]);
    expect([parts.withAnchor('AC-MAT-001.1'), parts.withAnchor('REQ-MAT-004'), parts.withAnchor('REQ-MAT-009'), parts.withAnchor('AC-MAT-001.7')]).toEqual([0, 0, 1, 0]);
  });
  test('what differs between products: a line under the title is the requirement\'s, one under a criterion the criterion\'s', () => {
    const units = variantUnits(page('### REQ-MAT-001: T\n\n_Variants: DE_\n\n#### Acceptance Criteria\n\n1. One\n\n   _Variants: CH_'), 'feature');
    expect(units.filter((u) => u.mark).map((u) => u.id)).toEqual(['REQ-MAT-001', 'AC-MAT-001.1']);
  });
  test('evidence of a run: asked for each criterion, not for a title', () => {
    const markdown = page(requirement('REQ-MAT-001', 'One', [A, B]));
    const evidence = [{ rule: 'ac-mat-001.1', path: 'a.ts', lineFrom: 1, lineTo: 1, quote: 'match(line)' }];
    const numbers = ruleEvidenceNumbers(proposedRules([{ text: '**Rules without evidence**\n- AC-MAT-001.2', calls: [{ name: 'propose_document', arguments: { type: 'feature', title: 'Match', markdown, evidence } }] }] as never));
    expect(numbers).toMatchObject({ rules: 2, withEvidence: 1, named: 1, forgotten: [] });
  });
  test('a title is a rule and no heading besides, also while it waits for a number', () => {
    const waiting = page('### Group', '#### Match a line\n\n##### Acceptance Criteria\n\n1. One');
    expect(headingTexts(waiting)).toEqual(['Match', 'Requirements', 'Group', 'Acceptance Criteria']);
    const upper = (text: string) => ({ text: text.toUpperCase(), places: text.includes('line') ? [{}] : [], isBoth: false, left: 0 }) as never;
    expect(exchangeInHeadings(waiting, upper)).toEqual([]);
  });
  test('an agent that is told the rules is told what belongs to what, only where there is such a requirement', () => {
    const prompt = (kind?: 'criterion') =>
      buildSpecAgentJobPrompt({ kind: 'draft', specName: 'Limits', specType: 'feature', flow: 'quick', target: 'requirements', documents: [], repositoryAvailable: false, featureRules: [{ feature: 'Match', ref: kind ? 'AC-MAT-001.1' : 'REQ-MAT-001', text: 'One', ...(kind ? { kind } : {}) }] } as never);
    expect(prompt('criterion')).toContain('is a criterion of the requirement listed above it');
    expect(prompt()).not.toContain('is a criterion of the requirement listed above it');
  });
});

describe('ids that change', () => {
  test('a criterion goes with its requirement, where it is written and where it is named; others stay', () => {
    const ids = new Map([['REQ-MAT-001', 'REQ-MAT-014'], ['REQ-MAT-002', 'REQ-MAT-001']]);
    const page = `## Requirements\n\n### REQ-MAT-001: T\n\n#### Acceptance Criteria\n\n1. As ac-mat-001.2 says, and AC-MAT-002.1.\n- **AC-MAT-001.2:** Two, see docs/AC-MAT-001.2 and AC-MAT-0010.2.\n`;
    expect(replaceRuleIds(page, ids)).toBe(`## Requirements\n\n### REQ-MAT-014: T\n\n#### Acceptance Criteria\n\n1. As AC-MAT-014.2 says, and AC-MAT-001.1.\n- **AC-MAT-014.2:** Two, see docs/AC-MAT-001.2 and AC-MAT-0010.2.\n`);
    expect(['AC-MAT-001.12', 'req-mat-001', 'AC-MAT-003.1', '#prices', '1.2'].map((id) => changedRuleId(id, ids))).toEqual(['AC-MAT-014.12', 'REQ-MAT-014', 'AC-MAT-003.1', '#prices', '1.2']);
  });
});

describe('criteria that carry the number of their requirement (`1.1.`)', () => {
  const page = (criteria: string, label = '#### Acceptance Criteria') => `# Bills\n\n## Requirements\n\n### Requirement 1: Compare the amount\n\n${label}\n${criteria}\n`;
  const list = page('1. WHEN a bill is read THEN THE system SHALL compare it\n2. WHEN it is higher THEN THE system SHALL mark it');

  test.each([
    ['as a model wrote them', '1.1. WHEN a bill is read THEN THE system SHALL compare it\n1.2. WHEN it is higher THEN THE system SHALL mark it'],
    ['bold', '**1.1.** WHEN a bill is read THEN THE system SHALL compare it\n**1.2.** WHEN it is higher THEN THE system SHALL mark it'],
    ['bold, with the dot after it', '**1.1**. WHEN a bill is read THEN THE system SHALL compare it\n**1.2**. WHEN it is higher THEN THE system SHALL mark it'],
    ['bullets', '- 1.1 WHEN a bill is read THEN THE system SHALL compare it\n- 1.2 WHEN it is higher THEN THE system SHALL mark it'],
    ['without a sign', '1.1 WHEN a bill is read THEN THE system SHALL compare it\n1.2 WHEN it is higher THEN THE system SHALL mark it'],
    ['with a bracket and a colon', '1.1) WHEN a bill is read THEN THE system SHALL compare it\n1.2: WHEN it is higher THEN THE system SHALL mark it'],
  ])('%s: they are the numbered list that they are meant to be', (_, criteria) => {
    expect(countedCriteria(page(criteria))).toBe(list);
    expect(parseRequirementsMd(page(criteria)).requirements[0]!.criteria.map((c) => [c.id, c.text, c.line])).toEqual(parseRequirementsMd(list).requirements[0]!.criteria.map((c) => [c.id, c.text, c.line]));
    expect(parseRequirements(page(criteria))).toEqual(parseRequirements(list));
    expect(sourceAnchorsOf(page(criteria), 'requirements').map((a) => a.id)).toEqual(sourceAnchorsOf(list, 'requirements').map((a) => a.id));
  });

  test('below a label, in German and French, with empty lines, lines that go on and `\\r\\n`, and for each requirement', () => {
    expect(countedCriteria('**Akzeptanzkriterien:**\r\n\r\n3.1. WENN a\r\n   oder b\r\n\r\n3.2. WENN c\r\n')).toBe('**Akzeptanzkriterien:**\r\n\r\n1. WENN a\r\n   oder b\r\n\r\n2. WENN c\r\n');
    expect(countedCriteria(`#### Critères d'acceptation\n2.1. QUAND a\n\n### Exigence 3 : B\n\n#### Critères d’acceptation\n3.1. QUAND b`)).toBe(`#### Critères d'acceptation\n1. QUAND a\n\n### Exigence 3 : B\n\n#### Critères d’acceptation\n1. QUAND b`);
  });

  test.each([
    ['a sentence that begins with a number', page('1. The fee is\n1.1. EUR a day')],
    ['an amount at the start', page('1.1 EUR are paid for each day')],
    ['a list that does not begin with one', page('1.2. WHEN a\n1.3. WHEN b')],
    ['prose, and a table of contents', '# Bills\n\n1.1. Scope\n1.2. Terms\n\n## 1.1. Scope'],
    ['code', page('```\n1.1. a\n1.2. b\n```')],
    ['three levels', page('1.1.1. a\n1.1.2. b')],
    ['a list of today', list],
  ])('%s stays as it is', (_, markdown) => {
    expect(countedCriteria(markdown)).toBe(markdown);
  });

  test('the count ends where it breaks: what does not go on is not changed', () => {
    expect(countedCriteria(page('1.1. WHEN a\n1.2. WHEN b\n1.5. EUR\n2.3. EUR'))).toBe(page('1. WHEN a\n2. WHEN b\n1.5. EUR\n2.3. EUR'));
  });

  test('on the page of a feature they are its criteria, with their numbers', () => {
    const rules = parseFeatureRules('# Bills\n\n## Requirements\n\n### REQ-BIL-004: Compare\n\n#### Acceptance Criteria\n4.1. WHEN a bill is read THEN THE system SHALL compare it\n4.2. WHEN it is higher THEN THE system SHALL mark it\n');
    expect(rules.map((r) => [r.kind, r.ref, r.text])).toEqual([
      ['requirement', 'REQ-BIL-004', 'Compare'],
      ['criterion', 'AC-BIL-004.1', 'WHEN a bill is read THEN THE system SHALL compare it'],
      ['criterion', 'AC-BIL-004.2', 'WHEN it is higher THEN THE system SHALL mark it'],
    ]);
    const given = numbersToGive('# Bills\n\n## Requirements\n\n### REQ-BIL-004: Compare\n\n#### Acceptance Criteria\n4.1. WHEN a\n4.2. WHEN b\n', { rules: [], elsewhere: new Map(), now: 0 });
    expect([given.requirements, [...given.criteria]]).toEqual([[], []]);
  });
});
