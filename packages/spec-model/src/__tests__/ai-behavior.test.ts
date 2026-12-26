/**
 * DSI-7: the section that says how an AI behaves, the targets about its answers, how a run is judged and compared, and what the
 * checks say about a document (`ai-behavior.ts`).
 */
import { describe, expect, test } from 'bun:test';
import {
  AI_PARTS,
  AI_WORDS,
  aiBehaviorOf,
  aiBehaviorSection,
  aiFindings,
  aiTargetsOf,
  compareAiRuns,
  judgeAiTarget,
  namesModel,
  readAiTarget,
  shareOf100,
  sumOfGroups,
  testSetKey,
  testSetNamed,
  type AiCounts,
  type AiGroupCounts,
  type AiTestSetFacts,
} from '../ai-behavior.ts';
import { runSpecChecks } from '../checks.ts';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { fillQualitySentence } from '../quality-entries.ts';
import { QUALITY_CATALOGUE } from '../quality-catalogue.ts';
import { exampleOfBlank } from '../quality-entries.ts';

const SAID = {
  Task: 'Answers questions about orders that customers write in the chat of the shop.',
  Inputs: 'One question of at most 2,000 characters, and the last ten orders of the customer.',
  'A right answer': 'Says what the order system says about this order.',
  'Must never': 'Promise a refund, or say anything about the order of another customer.',
  Languages: 'English and German. To any other language it answers in English.',
  'When it does not know': '"I cannot see that. A colleague will answer you."',
  'A person takes over': 'When the customer asks for one, and after two answers that did not help.',
  'How people learn that it is AI': 'The first line of the chat says so.',
  'Data used': 'The orders of this customer. The chat is kept for 90 days.',
  'Cost and time of an answer': 'At most 2 cents and 6 seconds.',
  Model: 'Example Large 3, run by the provider in the EU.',
  'When the model changes': 'The test set runs again, and the head of support decides.',
};
const RIGHT = 'WHEN a customer asks about an order THEN THE assistant SHALL give the right answer in at least 95 of 100 cases of a test with at least 100 cases';
const NOTE = '_Quality target: Right answers. Measured by: test set Customer questions_';

/** The made-up support assistant; `leave` takes a part away, and `targets` replaces its criteria. */
function assistant(over: { leave?: readonly (keyof typeof SAID)[]; targets?: string; section?: boolean } = {}): string {
  const parts = Object.entries(SAID).filter(([name]) => !over.leave?.includes(name as keyof typeof SAID));
  return [
    '# Requirements Document: Support assistant',
    '',
    '## Introduction',
    '',
    'An assistant in the chat of a made-up shop.',
    '',
    ...(over.section === false ? [] : ['## AI behaviour', '', ...parts.map(([name, text]) => `- **${name}:** ${text}`), '']),
    '## Requirements',
    '',
    '### Requirement 1: Quality targets',
    '',
    '**User Story:** As the head of support, I want to know how often it is right, so that I can let customers use it',
    '',
    '#### Acceptance Criteria',
    '',
    over.targets ?? `1. ${RIGHT}\n\n   ${NOTE}`,
    '',
  ].join('\n');
}

const run = (right: number, cases = 100, dangerous: number | null = 0, handedOver: number | null = null): AiCounts => ({ cases, right, dangerous, handedOver });
const SET: AiTestSetFacts = { name: 'Customer questions', cases: 100, latest: { model: 'example-large-3', counts: run(96) } };
const codes = (markdown: string, sets: readonly AiTestSetFacts[] = [SET]) => aiFindings(markdown, sets).map((f) => f.code);

describe('the section', () => {
  test('says what each part is, and is found in every language', () => {
    for (const language of SPEC_LANGUAGES) {
      const empty = aiBehaviorOf(`# X\n\n${aiBehaviorSection(language)}`)!;
      expect([language, empty.line, Object.keys(empty.parts)]).toEqual([language, 3, [...AI_PARTS]]);
      // the hints say nothing yet
      expect([language, Object.values(empty.parts).filter((p) => p.text !== '')]).toEqual([language, []]);
      const filled = aiBehaviorSection(language).replaceAll(/<.*>/g, 'Said.');
      expect([language, AI_PARTS.map((p) => aiBehaviorOf(filled)!.parts[p]!.text)]).toEqual([language, AI_PARTS.map(() => 'Said.')]);
      expect(filled).toContain(`## ${AI_WORDS[language].title}`);
    }
  });

  test('is read as people write it: over several lines, as headings, with lists, in any order and case', () => {
    const said = aiBehaviorOf(
      [
        '# X',
        '',
        '```',
        '## AI behaviour',
        '- **Task:** in an example',
        '```',
        '',
        '### ai behavior ###',
        '',
        'Some words before.',
        '',
        '- **Must never**: promise a refund,',
        '  or name another customer.',
        '  - a price that is not in the list',
        '- **Hand-over:** \\<When, who that is, how soon, and what they see of what was said before.\\>',
        '- **Tone:** friendly',
        '  and short',
        '',
        '#### Model',
        '',
        'Example Large 3',
        '',
        '1. in the EU',
        '',
        '**Languages:** —',
        '',
        '### Something else',
        '',
        '- **Task:** not of the section',
      ].join('\r\n'),
    )!;
    expect(said.line).toBe(8);
    expect(said.parts).toEqual({
      never: { text: 'promise a refund, or name another customer. a price that is not in the list', line: 12 },
      handover: { text: '', line: 15 },
      model: { text: 'Example Large 3 in the EU', line: 19 },
      languages: { text: '', line: 25 },
    });
  });

  test('a line that somebody typed over whole is read without its bold name, and all in bold', () => {
    const said = aiBehaviorOf(
      ['## AI behaviour', '', '- Inputs: the figures of one run, at most 40 rows', '- **Must never: name a colleague**', '- **Task:** Explains a run.', '  Model: this line is part of the task', '', 'Languages : English', 'Other: nothing the section knows'].join('\n'),
    )!;
    expect(Object.fromEntries(Object.entries(said.parts).map(([k, v]) => [k, v.text]))).toEqual({
      inputs: 'the figures of one run, at most 40 rows',
      never: 'name a colleague',
      task: 'Explains a run. Model: this line is part of the task',
      languages: 'English Other: nothing the section knows',
    });
    // a hint typed without its bold is still a hint
    expect(aiBehaviorOf('## AI behaviour\n\n- Inputs: TBD\n')!.parts.inputs?.text).toBe('');
  });

  test('a part named twice counts once, and a document without the section has none', () => {
    expect(aiBehaviorOf('## AI behaviour\n\n- **Task:** one\n- **Task:** two\n  more')!.parts.task!.text).toBe('one');
    expect(aiBehaviorOf('# X\n\n## Behaviour\n\n- **Task:** an AI')).toBeNull();
    expect(aiBehaviorOf('')).toBeNull();
  });

  test('what is left open says nothing, also with who decides it or why; an answer that only starts alike does', () => {
    const model = (text: string) => aiBehaviorOf(`## AI behaviour\n\n- **Model:** ${text}`)!.parts.model!.text;
    for (const open of ['TBD', 'tbd.', 'TBD — not chosen yet.', 'TBD, the product owner knows', 'TBD (the bank decides)', 'TODO ask Anna', 'offen', 'Offen: der Einkauf entscheidet', 'À définir - voir le contrat', 'n/a']) expect([open, model(open)]).toEqual([open, '']);
    for (const said of ['Example Large 3, who runs it: TBD', 'Offene Gewichte, im eigenen Rechenzentrum', 'offen für jedes Modell der Liste', 'n/a, rules answer without a model', 'TBDmodel 2']) expect([said, model(said)]).toEqual([said, said]);
  });
});

describe('the targets', () => {
  test("the catalogue's sentences are read in every language, with their examples", () => {
    for (const [id, kind, share, isLeast] of [['ai-right', 'right', 95, true], ['ai-dangerous', 'dangerous', 0.5, false], ['ai-handed-over', 'handed_over', 20, false]] as const) {
      const entry = QUALITY_CATALOGUE.find((e) => e.id === id)!;
      for (const language of SPEC_LANGUAGES) {
        const answers = Object.fromEntries(entry.blanks.map((b) => [b.id, b.id === 'cases' ? '1200' : exampleOfBlank(b, language)]));
        const { text } = fillQualitySentence(entry, { language, answers, called: language === 'en' ? 'assistant' : language === 'de' ? 'der Assistent' : "l'assistant" })!;
        const parsed = aiTargetsOf(`# X\n\n## Requirements\n\n### Requirement 1: Q\n\n#### Acceptance Criteria\n\n1. ${text}\n\n   _Quality target: ${entry.name[language]}. Measured by: ${{ en: 'test set', de: 'Testsatz', fr: 'jeu de tests' }[language]} „Fragen“_\n`, { language });
        expect([language, id, parsed]).toEqual([language, id, [{ criterionId: '1.1', kind, name: entry.name[language]!, text, share, isLeast, minCases: 1200, testSet: 'Fragen', line: 9 }]]);
      }
    }
  });

  test('a number is read in the ways people write it, and never guessed', () => {
    const read = (text: string, kind: 'right' | 'dangerous' | 'handed_over' = 'right') => Object.values(readAiTarget(kind, text));
    expect(read('SHALL be right in 92.5% of the answers in a test of 300 questions')).toEqual([92.5, true, 300]);
    expect(read('SHALL be right in 90 out of 100 answers')).toEqual([90, true, null]);
    expect(read('WHEN 500 people ask THEN THE bot SHALL answer 95 of 100 cases as expected')).toEqual([95, true, null]);
    expect(read('SHALL hand over at least 5 of 100 cases', 'handed_over')).toEqual([5, true, null]);
    expect(read('SHALL be wrong in no more than 3 percent', 'dangerous')).toEqual([3, false, null]);
    expect(read('SHALL answer 95 of 1000 cases')).toEqual([null, true, 1000]);
    expect(read('SHALL be right in 120 % of the cases')).toEqual([null, true, null]);
    expect(read('SHALL always be right')).toEqual([null, true, null]);
  });

  test('other quality targets are none of these', () => {
    expect(aiTargetsOf(assistant({ targets: '1. WHEN a customer asks THEN THE assistant SHALL answer 95 of 100 questions within 6000 ms\n\n   _Quality target: Answer time. Measured by: load test_' }))).toEqual([]);
  });

  test('the test set is what the note names, with or without quotation marks', () => {
    const named = ['test set Customer questions', 'the test set "Customer questions"', 'Testsatz „Customer questions“', 'jeu de tests « Customer questions »', 'Test set: Customer questions', 'TEST SET Customer questions'];
    expect(named.map(testSetNamed)).toEqual(named.map(() => 'Customer questions'));
    expect([null, '', 'load test before each release', 'test set', 'test set ""', 'testing set A'].map(testSetNamed)).toEqual([null, null, null, null, null, null]);
    // as an editor writes it into Markdown
    expect(testSetNamed('test set support\\_v1')).toBe('support_v1');
    expect(testSetKey('Fragen  der Kunden.')).toBe(testSetKey('fragen der kunden'));
  });

  test('a test set of the project is named by its name alone too, and nothing else is taken for one', () => {
    const of = (measured: string, testSets?: string[]) => aiTargetsOf(assistant({ targets: `1. ${RIGHT}\n\n   _Quality target: Right answers. Measured by: ${measured}_` }), { testSets })[0]!.testSet;
    const known = ['Fragen', 'Questions about the catalog', 'support_v1'];
    expect(['Questions about the catalog', '"questions  about the Catalog"', 'support\\_v1', 'test set Questions about the catalog', 'test set Other questions'].map((m) => of(m, known))).toEqual(['Questions about the catalog', 'questions about the Catalog', 'support_v1', 'Questions about the catalog', 'Other questions']);
    expect(['we will look at it', 'the questions about the catalog of last year', 'test set'].map((m) => of(m, known))).toEqual([null, null, null]);
    expect(of('Questions about the catalog')).toBeNull();
    expect(aiFindings(assistant({ targets: `1. ${RIGHT}\n\n   _Quality target: Right answers. Measured by: Customer questions_` }), [{ name: 'Customer questions', cases: 500, latest: null }]).map((f) => f.code)).not.toContain('SPEC_AI_NO_TEST_SET');
  });
});

describe('a run', () => {
  const target = { kind: 'right', share: 95, isLeast: true, minCases: 100 } as const;

  test('with 93 of 100 right misses the target of 95', () => {
    expect(judgeAiTarget(target, run(93))).toBe('missed');
    expect(judgeAiTarget(target, run(95))).toBe('reached');
    expect(judgeAiTarget(target, run(100))).toBe('reached');
  });

  test('is judged without rounding', () => {
    // 94.99 of 100
    expect(judgeAiTarget(target, run(9499, 10_000))).toBe('missed');
    expect(judgeAiTarget({ ...target, share: 94.99 }, run(9499, 10_000))).toBe('reached');
    // 1 of 199 is more than 0.5 of 100
    expect(judgeAiTarget({ kind: 'dangerous', share: 0.5, isLeast: false, minCases: null }, run(150, 199, 1))).toBe('missed');
    expect(judgeAiTarget({ kind: 'dangerous', share: 0.5, isLeast: false, minCases: null }, run(150, 200, 1))).toBe('reached');
    expect(judgeAiTarget({ kind: 'dangerous', share: 0, isLeast: false, minCases: null }, run(150, 200, 0))).toBe('reached');
  });

  test('with fewer cases than the target asks for says nothing, and so does one that does not say what is asked', () => {
    expect(judgeAiTarget(target, run(99, 99))).toBe('too_few');
    expect(judgeAiTarget({ kind: 'handed_over', share: 20, isLeast: false, minCases: null }, run(96))).toBe('unknown');
    expect(judgeAiTarget({ kind: 'handed_over', share: 20, isLeast: false, minCases: null }, run(96, 100, 0, 20))).toBe('reached');
    expect(judgeAiTarget({ kind: 'dangerous', share: 1, isLeast: false, minCases: null }, run(96, 100, null))).toBe('unknown');
    expect(judgeAiTarget({ ...target, share: null }, run(96))).toBe('unknown');
    expect(judgeAiTarget(target, run(0, 0))).toBe('unknown');
  });

  test('with too few cases misses a target that no further case could bring back', () => {
    const none = { kind: 'dangerous', share: 0, isLeast: false, minCases: 210 } as const;
    expect(judgeAiTarget(none, run(188, 207, 3))).toBe('missed');
    expect(judgeAiTarget(none, run(207, 207, 0))).toBe('too_few');
    expect(judgeAiTarget({ ...none, share: 1 }, run(188, 207, 3))).toBe('too_few');
    expect(judgeAiTarget({ ...target, share: 100 }, run(98, 99))).toBe('missed');
    expect(judgeAiTarget({ ...target, share: 100 }, run(99, 99))).toBe('too_few');
    expect(judgeAiTarget(target, run(80, 99))).toBe('too_few');
  });

  test('a share never reads as if the target were reached when it was not', () => {
    expect([shareOf100(9499, 10_000), shareOf100(1, 199, true), shareOf100(93, 100), shareOf100(1, 3), shareOf100(0, 0)]).toEqual([94.9, 0.6, 93, 33.3, 0]);
  });
});

describe('two runs', () => {
  const group = (name: string, right: number, cases = 50, dangerous = 0): AiGroupCounts => ({ group: name, ...run(right, cases, dangerous) });

  test('are compared by group, and a group that got worse is named first', () => {
    const { total, groups } = compareAiRuns([group('Orders', 48), group('Refunds', 45), group('Old', 10, 10), group('Same', 25)], [group('Orders', 50), group('Refunds', 41), group('Delivery', 30), group('Same', 25)]);
    expect(groups.map((g) => [g.group, g.change, g.worse])).toEqual([
      ['Refunds', 'worse', ['right']],
      ['Orders', 'better', []],
      ['Delivery', 'new', []],
      ['Same', 'same', []],
      ['Old', 'gone', []],
    ]);
    expect(total).toMatchObject({ before: { cases: 160, right: 128 }, after: { cases: 200, right: 146 }, change: 'worse', worse: ['right'] });
  });

  test('more dangerous answers are worse, however many are right; shares count, not numbers', () => {
    const one = (a: AiGroupCounts, b: AiGroupCounts) => compareAiRuns([a], [b]).groups[0]!;
    expect(one(group('A', 40), group('A', 49, 50, 1))).toMatchObject({ change: 'worse', worse: ['dangerous'] });
    expect(one(group('A', 40, 50, 1), group('A', 39, 50, 2))).toMatchObject({ change: 'worse', worse: ['right', 'dangerous'] });
    expect(one(group('A', 40, 50, 2), group('A', 40, 50, 1))).toMatchObject({ change: 'better', worse: [] });
    // 40 of 50 and 80 of 100
    expect(one(group('A', 40), group('A', 80, 100))).toMatchObject({ change: 'same' });
    expect(one(group('A', 40), group('A', 79, 100))).toMatchObject({ change: 'worse' });
    // one of the runs does not say which answers were dangerous
    expect(one({ ...group('A', 40), dangerous: null }, group('A', 41, 50, 3))).toMatchObject({ change: 'better' });
  });

  test('cases that went to a person are summed only when every group says so', () => {
    expect(sumOfGroups([{ ...run(1, 2), handedOver: 1 }, { ...run(1, 2), handedOver: 0 }])).toEqual({ cases: 4, right: 2, dangerous: 0, handedOver: 1 });
    expect(sumOfGroups([{ ...run(1, 2), handedOver: 1 }, run(1, 2)]).handedOver).toBeNull();
    expect(sumOfGroups([run(1, 2, null), run(1, 2, 1)]).dangerous).toBeNull();
    expect(sumOfGroups([])).toEqual({ cases: 0, right: 0, dangerous: 0, handedOver: 0 });
  });
});

describe('the checks', () => {
  test("a support assistant's document passes only with a target, a test set and what happens when a person takes over", () => {
    expect(codes(assistant())).toEqual([]);
    expect(codes(assistant({ targets: '1. WHEN a customer asks THEN THE assistant SHALL answer in the language of the question' }))).toEqual(['SPEC_AI_NO_TARGET']);
    expect(codes(assistant({ targets: `1. ${RIGHT}\n\n   _Quality target: Right answers_` }))).toEqual(['SPEC_AI_NO_TEST_SET']);
    expect(codes(assistant({ targets: `1. ${RIGHT}\n\n   _Quality target: Right answers. Measured by: we will look at it_` }))).toEqual(['SPEC_AI_NO_TEST_SET']);
    expect(codes(assistant(), [])).toEqual(['SPEC_AI_TEST_SET_UNKNOWN']);
    expect(codes(assistant({ leave: ['A person takes over'] }))).toEqual(['SPEC_AI_NO_HANDOVER']);
  });

  test('a rule for the next model is asked for, and so is what the section leaves open', () => {
    expect(codes(assistant({ leave: ['When the model changes'] }))).toEqual(['SPEC_AI_NO_MODEL_RULE']);
    const [open] = aiFindings(assistant({ leave: ['Languages', 'Data used'] }), [SET]);
    expect(open).toMatchObject({ code: 'SPEC_AI_PARTS_OPEN', severity: 'info', line: 7, values: { parts: 'Languages, Data used', count: 2 } });
  });

  test('a target without the section still asks for the person and the model', () => {
    expect(codes(assistant({ section: false }))).toEqual(['SPEC_AI_NO_HANDOVER', 'SPEC_AI_NO_MODEL_RULE']);
  });

  test('a test set of fewer than 50 cases, or fewer than the target asks for, is too small', () => {
    const small = (cases: number, markdown = assistant()) => aiFindings(markdown, [{ ...SET, cases, latest: null }]).map((f) => [f.code, f.key, f.values.cases, f.values.wanted]);
    expect(small(99)).toEqual([['SPEC_AI_SMALL_TEST_SET', 'smallTestSet', 99, 100]]);
    expect(small(100)).toEqual([]);
    const any = assistant({ targets: `1. ${RIGHT.replace(' of a test with at least 100 cases', '')}\n\n   ${NOTE}` });
    expect(small(49, any)).toEqual([['SPEC_AI_SMALL_TEST_SET', 'smallTestSet', 49, 50]]);
    expect(small(50, any)).toEqual([]);
    expect(small(500, assistant({ targets: `1. ${RIGHT.replace('at least 100 cases', 'at least 20 cases')}\n\n   ${NOTE}` }))).toEqual([['SPEC_AI_SMALL_TEST_SET', 'fewCases', 20, 50]]);
  });

  test('a target without a number is named', () => {
    expect(codes(assistant({ targets: `1. WHEN a customer asks THEN THE assistant SHALL give the right answer in every case\n\n   ${NOTE}` }))).toEqual(['SPEC_AI_TARGET_UNREADABLE']);
  });

  test('another model than that of the last run asks for a new run; the name counts, not how it is written', () => {
    const other = { ...SET, latest: { ...SET.latest!, model: 'Example Large 2' } };
    expect(aiFindings(assistant(), [other])).toMatchObject([{ code: 'SPEC_AI_OTHER_MODEL', line: 19, values: { set: 'Customer questions', model: 'Example Large 2' } }]);
    expect(namesModel('Example Large 3, in the EU', 'example-large-3')).toBe(true);
    expect(namesModel('Example Large 3.5, in the EU', 'example-large-35')).toBe(false);
    expect(namesModel('Example Large 30', 'example-large-3')).toBe(false);
    // nothing is said about a model that the document does not name
    expect(codes(assistant({ leave: ['Model'] }), [other])).toEqual(['SPEC_AI_PARTS_OPEN']);
  });

  test('a last run that misses the target is named with both numbers', () => {
    const missed = { ...SET, latest: { ...SET.latest!, counts: run(93) } };
    expect(aiFindings(assistant(), [missed])).toMatchObject([{ code: 'SPEC_AI_MISSED', criterionId: '1.1', line: 30, values: { share: 93, wanted: 95 } }]);
    expect(codes(assistant(), [{ ...missed, latest: { ...missed.latest, counts: run(1, 99) } }])).toEqual([]);
  });

  test('come with the others, on a requirements document whose project has test sets, and never without', () => {
    const files = [{ kind: 'requirements', markdown: assistant({ targets: `1. ${RIGHT}\n\n   _Quality target: Right answers_` }) }] as const;
    const of = (options: Parameters<typeof runSpecChecks>[1]) => runSpecChecks(files, options).findings.filter((f) => f.source === 'ai' || f.source === 'quality');
    expect(of({ tested: [] }).map((f) => f.code)).toEqual(['SPEC_QUALITY_NO_PROOF']);
    // one of the two is enough
    expect(of({ tested: [], aiTestSets: [SET] })).toMatchObject([{ code: 'SPEC_AI_NO_TEST_SET', source: 'ai', severity: 'error', file: 'requirements', messageKey: 'specs.ai.checks.noTestSet', criterionId: '1.1' }]);
    expect(runSpecChecks([{ kind: 'requirements', markdown: '# X\n\n## Requirements\n' }], { aiTestSets: [] }).findings.filter((f) => f.source === 'ai')).toEqual([]);
  });

  test("name what is open in the document's language, not in the project's", () => {
    const parts = (markdown: string, language?: 'en' | 'de') => runSpecChecks([{ kind: 'requirements', markdown }], { aiTestSets: [SET], language }).findings.find((f) => f.code === 'SPEC_AI_PARTS_OPEN')?.values?.['parts'];
    expect(parts(assistant({ leave: ['Languages', 'Model'] }), 'de')).toBe('Languages, Model');
    expect(parts(`---\nlanguage: de\n---\n${assistant({ leave: ['Languages'] })}`, 'en')).toBe('Sprachen');
  });
});
