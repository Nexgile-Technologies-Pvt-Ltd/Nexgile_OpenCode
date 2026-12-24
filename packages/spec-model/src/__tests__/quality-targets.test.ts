/** SCP-5: the note under a target, the targets of a document, and what the checks say about them. */
import { describe, expect, test } from 'bun:test';
import { analyzeRequirements } from '../analyze.ts';
import { runSpecChecks } from '../checks.ts';
import { parseRequirementsMd } from '../ears.ts';
import { parseRequirements } from '../grammar/spec/requirements.ts';
import { answerQuestions, organisationCatalogue } from '../quality-entries.ts';
import { formatQualityNote, qualityTopicOfVague, readQualityNote } from '../quality-note.ts';
import { qualityTargetsOf, sameTarget, systemCalledIn } from '../quality-targets.ts';
import { requirementItemsOf } from '../requirement-changes.ts';

const doc = (criteria: string, rest = '') => `# Requirements Document: Shop\n\n## Introduction\n\nA shop.\n\n### Requirement 1: Quality targets\n\n**User Story:** As a person, I want numbers, so that a test shows them\n\n**Kind of system:** Web shop\n\n#### Acceptance Criteria\n\n${criteria}\n${rest}`;
const TARGET = '1. THE shop SHALL answer within 5 s\n\n   _Quality target: Answer time. Measured by: load test_\n\n2. THE shop SHALL keep each order for 10 days\n\n   _Quality target: Keeping times_\n';

describe('what a document says already', () => {
  test('is what its criteria call the system: the name most of them use, never a placeholder', () => {
    const called = (criteria: string) => systemCalledIn(parseRequirementsMd(doc(criteria)));
    expect(called(TARGET)).toBe('the shop');
    expect(called('1. WHEN a person asks THEN THE Assistant SHALL answer\n2. THE shop SHALL be there\n3. THE assistant SHALL be polite\n')).toBe('the Assistant');
    expect(called('1. WHEN <trigger> THEN THE <system> SHALL <response>\n')).toBeNull();
    expect(called('1. Something\n')).toBeNull();
  });

  test('is a target with the same sentence, whatever measures it', () => {
    const { targets } = qualityTargetsOf(doc(TARGET));
    expect(sameTarget(targets, { name: 'Answer time', text: 'THE shop SHALL  answer within 5 s' })?.criterionId).toBe('1.1');
    expect(sameTarget(targets, { name: 'Answer time', text: 'THE shop SHALL answer within 6 s' })).toBeNull();
    expect(sameTarget(targets, { name: 'Keeping times', text: 'THE shop SHALL answer within 5 s' })).toBeNull();
  });
});

describe('the note', () => {
  test('is read in each language, with either mark, as a bullet too, and with a measurement or without', () => {
    expect(readQualityNote('   _Quality target: Answer time. Measured by: nightly load test_')).toEqual({ name: 'Answer time', measuredBy: 'nightly load test' });
    expect(readQualityNote('- *Quality target: Answer time*')).toEqual({ name: 'Answer time' });
    expect(readQualityNote('_Qualitätsziel: Antwortzeit. Gemessen mit: Lasttest_')).toEqual({ name: 'Antwortzeit', measuredBy: 'Lasttest' });
    expect(readQualityNote('_Objectif de qualité : Temps de réponse. Mesuré par : test de charge_')).toEqual({ name: 'Temps de réponse', measuredBy: 'test de charge' });
    // decomposed letters, as some keyboards and files write them
    expect(readQualityNote('_Qualitätsziel: Antwortzeit_'.normalize('NFD'))?.name).toBe('Antwortzeit');
    expect(readQualityNote('_Quality target: Answer time. Measured by: _')).toEqual({ name: 'Answer time' });
    for (const other of ['Quality target: Answer time', '_Requirements: 1.1_', '_Quality targets are hard_', '', `_Quality target: ${'x'.repeat(2000)}_`]) expect(readQualityNote(other)).toBeUndefined();
  });

  test('is written so that it is read back, whatever the measurement holds', () => {
    for (const language of ['en', 'de', 'fr'] as const) {
      for (const measuredBy of ['load_test_v2', '*all* pages', '_x_', 'a. b. c', 'Test: every night', '夜間テスト 🌙']) {
        const line = formatQualityNote({ name: 'Answer time', measuredBy }, language);
        expect(line).not.toContain('\n');
        expect(readQualityNote(line)).toEqual({ name: 'Answer time', measuredBy: measuredBy.replace(/^[_*]+|[_*]+$/g, '') });
      }
    }
  });
});

describe('a document with targets', () => {
  test('gives them with their IDs and lines; the sentence is the text of the criterion in both parsers', () => {
    const markdown = doc(TARGET, '\n#### Not relevant\n\n- **Languages:** Everybody reads German,\n  also the drivers.\n- Phones: Nobody has one here.\n- Weather\n\n## Next\n\n- **Other:** not a reason\n');
    const read = qualityTargetsOf(markdown);
    expect(read.targets).toEqual([
      { criterionId: '1.1', requirementId: '1', text: 'THE shop SHALL answer within 5 s', name: 'Answer time', measuredBy: 'load test', line: 15 },
      { criterionId: '1.2', requirementId: '1', text: 'THE shop SHALL keep each order for 10 days', name: 'Keeping times', measuredBy: null, line: 19 },
    ]);
    expect(markdown.split('\n')[14]).toStartWith('1. THE shop');
    expect(read.notRelevant.map(({ name, reason }) => [name, reason])).toEqual([['Languages', 'Everybody reads German, also the drivers.'], ['Phones', 'Nobody has one here.'], ['Weather', '']]);
    expect(read.system).toBe('Web shop');
    expect(parseRequirements(markdown).criteria.map((c) => c.text)).toEqual(read.targets.map((t) => t.text));
    expect(parseRequirementsMd(markdown).requirements[0]!.criteria.map((c) => c.text)).toEqual(read.targets.map((t) => t.text));
  });

  test('a new measurement does not change what a test case covers; it shows as a change of the requirement', () => {
    const before = requirementItemsOf(doc(TARGET), 'requirements')[0]!;
    const after = requirementItemsOf(doc(TARGET.replace('load test', 'probe')), 'requirements')[0]!;
    expect(after.criteria).toEqual(before.criteria);
    expect(after.text).not.toBe(before.text);
  });

  test('has none when nothing says so, and a note without a criterion is nobody’s', () => {
    expect(qualityTargetsOf('### Requirement 1: Pay\n\n#### Acceptance Criteria\n\n1. THE shop SHALL pay\n\n#### Not relevant\n\n- **A:** b\n')).toEqual({ targets: [], notRelevant: [], system: null });
    expect(qualityTargetsOf(doc('_Quality target: Answer time_\n')).targets).toEqual([]);
    expect(qualityTargetsOf('')).toEqual({ targets: [], notRelevant: [], system: null });
  });
});

describe('the checks', () => {
  const noProof = (markdown: string, options: Parameters<typeof runSpecChecks>[1], kind: 'requirements' | 'product' = 'requirements') =>
    runSpecChecks([{ kind, markdown }], options).findings.filter((f) => f.code === 'SPEC_QUALITY_NO_PROOF').map((f) => [f.criterionId, f.line, f.source, f.severity, f.messageKey]);

  test('a target without a measurement and without a test case is listed on its line', () => {
    expect(noProof(doc(TARGET), { tested: [] })).toEqual([['1.2', 19, 'quality', 'info', 'specs.quality.checks.noProof']]);
    expect(noProof(doc(TARGET), { tested: ['1.2'] })).toEqual([]);
    // nobody has said which criteria have test cases: nothing is claimed
    expect(noProof(doc(TARGET), {})).toEqual([]);
  });

  test('in a product document only a measurement is a proof', () => {
    const product = doc(TARGET).replace('Requirement 1', 'REQ-QT-001');
    expect(noProof(product, { tested: ['AC-QT-001.2'] }, 'product')).toEqual([['AC-QT-001.2', 19, 'quality', 'info', 'specs.quality.checks.noMeasurement']]);
  });

  test('targets with other shares or other loads are no contradiction; two limits for the same thing are', () => {
    const two = (a: string, b: string, notes = true) => {
      const note = notes ? '\n\n   _Quality target: Answer time_' : '';
      return analyzeRequirements(doc(`1. ${a}${note}\n\n2. ${b}${note}\n`)).findings.filter((f) => f.category === 'inconsistency').map((f) => f.message);
    };
    const s = (share: string, time: string) => `WHEN 500 people search THEN THE shop SHALL answer ${share} of 100 searches within ${time} ms`;
    expect(two(s('95', '800'), s('99', '2000'))).toEqual([]);
    expect(two(s('95', '800'), s('95', '2000'))).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour.']);
    // as before for criteria that are no targets
    expect(two(s('95', '800'), s('99', '2000'), false)).toEqual(['Criteria 1.1 and 1.2 give different limits for the same behaviour.']);
  });

  test('the help desk’s target does not count as another name for the system, nor does the list lack edge cases', () => {
    const findings = analyzeRequirements(doc('1. THE shop SHALL answer 100 searches in 5 s\n\n   _Quality target: Load_\n\n2. THE help desk SHALL answer an email within 5 h\n\n   _Quality target: Support_\n')).findings;
    expect(findings).toEqual([]);
  });

  test('a vague word says which questions of the catalogue put a number to it', () => {
    const topics = (criterion: string) => runSpecChecks([{ kind: 'requirements', markdown: doc(`1. ${criterion}\n`) }]).findings.filter((f) => f.code === 'ANALYZE_AMBIGUITY').map((f) => f.qualityTopic ?? null);
    expect(topics('THE shop SHALL answer fast')).toEqual(['answer_time']);
    expect(topics('THE shop SHALL be reliable')).toEqual(['availability']);
    expect(topics('THE shop SHALL be easy to read')).toEqual(['usability']);
    expect(topics('THE shop SHALL stay up for many people')).toEqual(['load']);
    // no number of the catalogue makes "often" or "etc." clear
    expect(topics('THE shop SHALL ask often')).toEqual([null]);
    expect([qualityTopicOfVague('quality', 'Skalierbar'), qualityTopicOfVague('quality', 'sécurisée'), qualityTopicOfVague('quality', 'best'), qualityTopicOfVague('suitability', 'richtig')]).toEqual(['growth', 'security', null, 'correctness']);
  });
});

describe('what the sentences needed of the checks', () => {
  const vague = (criterion: string, language: 'en' | 'de' = 'en') => analyzeRequirements(doc(`1. ${criterion}\n`), { language }).findings.filter((f) => /vague/.test(f.message)).map((f) => /"([^"]*)"/.exec(f.message)![1]);
  test('"at most 5" and "weniger als 15" are limits, "most orders" and "wenige" are not', () => {
    expect(vague('THE shop SHALL lose at most 5 orders in a day')).toEqual([]);
    expect(vague('THE shop SHALL keep most orders')).toEqual(['most']);
    expect(vague('FALLS ein Passwort weniger als 15 Zeichen hat, DANN MUSS der Shop das Passwort ablehnen', 'de')).toEqual([]);
    expect(vague('WENN wenige Personen bestellen, MUSS der Shop die Bestellung annehmen', 'de')).toEqual(['wenige']);
  });
  test('the commas of 3,000,000 end no clause, and 10,000 ms are 10,000', () => {
    const r = parseRequirementsMd(doc('1. WHILE the database holds 3,000,000 orders the shop SHALL answer\n')).requirements[0]!.criteria[0]!.ears!;
    expect([r.state, r.system]).toEqual(['the database holds 3,000,000 orders', 'the shop']);
    const same = analyzeRequirements(doc('1. WHEN a person searches THEN THE shop SHALL answer within 10,000 ms\n2. WHEN a person searches THEN THE shop SHALL answer within 20,000 ms\n')).findings;
    expect(same.some((f) => /different limits/.test(f.message))).toBe(true);
    const equal = analyzeRequirements(doc('1. WHEN a person searches THEN THE shop SHALL answer within 10,000 ms\n2. WHEN a person searches THEN THE shop SHALL answer within 10 seconds\n')).findings;
    expect(equal.some((f) => /different limits/.test(f.message))).toBe(false);
  });
});

describe('answers made into criteria', () => {
  const entries = organisationCatalogue([{ entryId: 'page-load', hidden: true, entry: null }]);
  const answer = (over: Partial<Parameters<typeof answerQuestions>[1]>) => answerQuestions(entries, { language: 'en', called: 'the shop', targets: [], notRelevant: [], ...over });
  const FAST = { people: '500', action: 'search', share: '95', requests: 'searches', time: '800' };

  test('three answers and a reason', () => {
    const out = answer({
      targets: [
        { entry: 'answer-time', answers: FAST, measuredBy: ' nightly\nload test ' },
        { entry: 'answer-time', answers: { ...FAST, action: 'pay', requests: 'payments', time: '10000' } },
      ],
      notRelevant: [{ entry: 'languages', reason: 'Everyone who uses it reads German.' }],
    });
    expect(out).toEqual({
      targets: [
        { entry: 'answer-time', name: 'Answer time', text: 'WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms', measuredBy: 'nightly load test' },
        { entry: 'answer-time', name: 'Answer time', text: 'WHEN 500 people pay at the same time THEN THE shop SHALL answer 95 of 100 payments within 10,000 ms', measuredBy: null },
      ],
      notRelevant: [{ entry: 'languages', name: 'Languages', reason: 'Everyone who uses it reads German.' }],
      issues: [],
    });
  });

  test('what is wrong is said by entry and blank', () => {
    const issues = (over: Parameters<typeof answer>[0]) => answer(over).issues.map((i) => [i.entry, i.blank ?? null, i.problem, i.detail ?? null]);
    expect(issues({ targets: [{ entry: 'answer-time', answers: { ...FAST, share: '120', time: undefined, colour: 'red' } }] })).toEqual([
      ['answer-time', 'colour', 'unknown_blank', null],
      ['answer-time', 'share', 'too_large', null],
      ['answer-time', 'time', 'empty', null],
    ]);
    expect(issues({ targets: [{ entry: 'answer-time', answers: { ...FAST, requests: 'fast searches' } }] })).toEqual([['answer-time', null, 'vague', 'fast']]);
    expect(issues({ targets: [{ entry: 'page-load', answers: {} }, { entry: 'nothing', answers: {} }] })).toEqual([['page-load', null, 'unknown_entry', null], ['nothing', null, 'unknown_entry', null]]);
    expect(issues({ notRelevant: [{ entry: 'languages', reason: ' ' }, { entry: 'languages', reason: 'x' }, { entry: 'gone', reason: 'x' }] })).toEqual([['languages', null, 'no_reason', null], ['languages', null, 'twice', null], ['gone', null, 'unknown_entry', null]]);
    expect(issues({ targets: [{ entry: 'languages', answers: {} }], notRelevant: [{ entry: 'languages', reason: 'x' }] }).at(-1)).toEqual(['languages', null, 'twice', null]);
  });
});
