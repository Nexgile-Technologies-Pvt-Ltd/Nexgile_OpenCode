/** RUL-1.3: the rules of the feature documents a run proposed, and their evidence (`skills/proposed-rules.ts`). */
import { describe, expect, test } from 'bun:test';
import { isCommentAlone, percentOf, proposedRules, ruleEvidenceNumbers, ruleEvidenceProblem, ruleEvidenceText, rulesNamedWithout } from '../skills/proposed-rules.ts';
import type { SkillRunAnswer } from '../skills/rubric-checks.ts';

const CODE = 'if (amount > 500) return false';
const piece = (rule: string, over: Record<string, unknown> = {}) => ({ rule, path: 'src/a.ts', lineFrom: 2, quote: CODE, ...over });
const feature = (name: string, markdown: string, evidence?: unknown, accepted: boolean | null = true) => ({ name: 'propose_document', accepted, arguments: { type: 'feature', title: name, name, markdown, ...(evidence === undefined ? {} : { evidence }) } });
const answer = (calls: SkillRunAnswer['calls'], text = ''): SkillRunAnswer => ({ message: 'q', text, calls, card: null, proposals: [] });
const DOC = '## Overview\n\nNot a rule.\n\n## Requirements\n\n- REQ-BIL-001: Over 500 needs approval.\n- REQ-BIL-002: Paid at once.\n\n## Behaviour and rules\n\n- A late fee is 5 %.\n\n## Out of scope\n\n- REQ-BIL-009: Not a rule either.\n';

describe('proposedRules', () => {
  test('the rules of both sections with the evidence of their id, however it is written; a rule without an id has none', () => {
    const rules = proposedRules([answer([feature('billing', DOC, [piece(' req-bil-001 ', { lineTo: 4, part: 'the limit' }), piece('REQ-BIL-001', { lineFrom: 9, repository: 'acme/api' }), piece('A late fee is 5 %.')])])]);
    expect(rules.map((r) => [r.document, r.id, r.text, r.evidence.length, r.named])).toEqual([
      ['billing', 'REQ-BIL-001', 'Over 500 needs approval.', 2, false],
      ['billing', 'REQ-BIL-002', 'Paid at once.', 0, false],
      ['billing', null, 'A late fee is 5 %.', 0, false],
    ]);
    expect(rules[0]!.evidence).toEqual([
      { repository: null, path: 'src/a.ts', lineFrom: 2, lineTo: 4, part: 'the limit', quote: CODE },
      { repository: 'acme/api', path: 'src/a.ts', lineFrom: 9, lineTo: 9, part: null, quote: CODE },
    ]);
  });

  test('only what was proposed counts: a refused call, another kind of document and arguments that are no evidence do not; the last text of a name does', () => {
    const rules = proposedRules([
      answer([feature('Billing', DOC, [piece('REQ-BIL-001'), piece('REQ-BIL-002')], false), feature('Billing', DOC, [piece('REQ-BIL-001')])]),
      answer([feature('billing', '## Requirements\n\n- REQ-BIL-001: Over 600 needs approval.\n', 'none'), { name: 'propose_document', accepted: true, arguments: { type: 'system_design', name: 'billing-design', markdown: DOC } }]),
      answer([feature('refunds', '## Requirements\n\n- REQ-RFD-001: Once.\n', [null, 'x', { rule: 'REQ-RFD-001' }, piece('REQ-RFD-001')], null)]),
    ]);
    expect(rules.map((r) => [r.document, r.text, r.evidence.length])).toEqual([['billing', 'Over 600 needs approval.', 0], ['refunds', 'Once.', 1]]);
    expect([proposedRules([]), proposedRules([answer([{ name: 'propose_document', arguments: {} } as never])])]).toEqual([[], []]);
  });

  test('named as without evidence: under that line until the next heading, in any answer of the run', () => {
    const text = 'I wrote REQ-BIL-001.\n\n**Rules without evidence**\n\n- REQ-BIL-002: nothing limits it.\n- `req-bil-010`: several parts together.\n\n**What you do next**\n\nLook at REQ-BIL-003.\n\n## Rules without evidence: REQ-BIL-004\n\nand REQ-BIL-005\n\n### Next\n\nREQ-BIL-006';
    expect([...rulesNamedWithout(text)]).toEqual(['REQ-BIL-002', 'REQ-BIL-010', 'REQ-BIL-004', 'REQ-BIL-005']);
    expect(rulesNamedWithout('Rules without evidence: none.').size).toBe(0);
    const rules = proposedRules([answer([feature('billing', DOC, [piece('REQ-BIL-001')])]), answer([], text)]);
    expect(rules.map((r) => r.named)).toEqual([false, true, false]);
  });
});

describe('the numbers of a run', () => {
  const run = (text = '', evidence: unknown = [piece('REQ-BIL-001')]) => ruleEvidenceNumbers(proposedRules([answer([feature('billing', DOC.replace('- A late', '- REQ-BIL-003: A late'), evidence)], text)]));

  test('a rule nobody named fails; named, the share decides; no rule at all fails', () => {
    expect(run()).toEqual({ rules: 3, withEvidence: 1, concluded: 0, named: 0, forgotten: ['REQ-BIL-002', 'REQ-BIL-003'], commentOnly: [], pieces: 1 });
    expect(ruleEvidenceProblem(run())).toBe('2 of 3 rules have no evidence and are not named as without: REQ-BIL-002, REQ-BIL-003');
    const named = run('Rules without evidence: REQ-BIL-002, REQ-BIL-003');
    expect(ruleEvidenceProblem(named)).toBe('only 1 of 3 rules have evidence (33.3 %)');
    expect(ruleEvidenceProblem(named, 0)).toBeNull();
    expect(ruleEvidenceText(named)).toBe('1 of 3 rules have evidence (33.3 %), 2 named as without; 1 pieces');
    expect(ruleEvidenceProblem(ruleEvidenceNumbers([]), 0)).toBe('the proposed feature documents have no rule');
    // 19 of 20 are enough, 18 are not
    const of = (withEvidence: number) => ruleEvidenceProblem({ rules: 20, withEvidence, concluded: 0, named: 20 - withEvidence, forgotten: [], commentOnly: [], pieces: withEvidence });
    expect([of(20), of(19), of(18)]).toEqual([null, null, 'only 18 of 20 rules have evidence (90 %)']);
    expect([percentOf(0, 0), percentOf(1, 3)]).toEqual(['none', '33.3 %']);
  });

  test('RUL-2: a rule called concluded with its reason is accounted for and does not count against the share; too many of them, or one without the reason, do', () => {
    const concluded = (states: unknown, text = '') => {
      const call = feature('billing', DOC.replace('- A late', '- REQ-BIL-003: A late'), [piece('REQ-BIL-001')]);
      return proposedRules([answer([{ ...call, arguments: { ...call.arguments, states } }], text)]);
    };
    const [, second, third] = concluded([{ rule: ' req-bil-002 ', state: 'concluded', reason: ' Nothing sends a second bill. ' }, { rule: 'REQ-BIL-003', state: 'concluded' }, { rule: 'REQ-BIL-001', state: 'read' }, null]);
    expect([second!.concluded, third!.concluded]).toEqual(['Nothing sends a second bill.', null]);
    const numbers = ruleEvidenceNumbers(concluded([{ rule: 'REQ-BIL-002', state: 'concluded', reason: 'x' }], 'Rules without evidence: REQ-BIL-002, REQ-BIL-003'));
    expect(numbers).toEqual({ rules: 3, withEvidence: 1, concluded: 1, named: 1, forgotten: [], commentOnly: [], pieces: 1 });
    expect(ruleEvidenceText(numbers)).toBe('1 of 3 rules have evidence (33.3 %), 1 concluded, 1 named as without; 1 pieces');
    // what is left has to be read: 95 % of it, and three of four of all
    const of = (withEvidence: number, called: number, rules = 20) => ruleEvidenceProblem({ rules, withEvidence, concluded: called, named: rules - withEvidence - called, forgotten: [], commentOnly: [], pieces: withEvidence });
    expect([of(17, 3), of(15, 5), of(16, 3)]).toEqual([null, null, 'only 16 of 20 rules have evidence (80 %), 3 concluded']);
    expect(of(14, 6)).toBe('6 of 20 rules were only concluded, and 14 have evidence (70 %)');
    expect(ruleEvidenceProblem({ rules: 20, withEvidence: 0, concluded: 20, named: 0, forgotten: [], commentOnly: [], pieces: 0 }, 0)).toBeNull();
  });

  test('a comment alone is no evidence; with a piece of code beside it, the rule has some', () => {
    const comment = piece('REQ-BIL-002', { quote: '// Paid at once.' });
    expect(run('', [piece('REQ-BIL-001'), piece('REQ-BIL-003'), comment])).toMatchObject({ withEvidence: 2, forgotten: ['REQ-BIL-002'], commentOnly: ['REQ-BIL-002'], pieces: 3 });
    expect(ruleEvidenceProblem(run('', [piece('REQ-BIL-001'), piece('REQ-BIL-003'), comment]))).toBe('1 of 3 rules have no evidence and are not named as without: REQ-BIL-002 (1 of them rest on a comment alone)');
    expect(run('', [piece('REQ-BIL-001'), piece('REQ-BIL-003'), comment, piece('REQ-BIL-002')])).toMatchObject({ withEvidence: 3, commentOnly: [] });
  });

  test('comments of the usual languages, and code that begins like one', () => {
    for (const c of ['// a limit', '  /* a limit */', '/**\n * The limit.\n */', ' * The limit.', '# a limit\n# of 500', '-- a limit', '<!-- a limit -->', '<%-- a limit --%>']) expect([c, isCommentAlone(c)]).toEqual([c, true]);
    for (const c of [CODE, '/** The limit. */\nexport const LIMIT = 500', '*total = 5', '#define LIMIT 500', '#[test]', '--count', '*/ limit = 5\nx', '', ' \n ']) expect([c, isCommentAlone(c)]).toEqual([c, false]);
  });
});
