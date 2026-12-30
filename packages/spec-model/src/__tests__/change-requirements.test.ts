/** DPH-1: what a finished change puts on the page of its feature. */
import { describe, expect, test } from 'bun:test';
import { additionsOf, featureOfEach, requirementsOfChange, sayingsOf, withAdditions, withoutNewRules, type Addition, type AdditionInput, type ChangedFeature } from '../change-requirements.ts';
import { buildRequirementsTemplate } from '../ears.ts';
import type { SpecLanguage } from '../ears-languages.ts';
import { parseFeatureRules, requirementBlocksOf } from '../feature-rules.ts';
import { builtInFeatureTemplate, renderFeatureTemplate } from '../feature-template.ts';
import { newFeatureMarkdown } from '../features.ts';

const criteria = (n: number, from = 1, what = 'case') => Array.from({ length: n }, (_, i) => `${from + i}. WHEN ${what} ${from + i} happens THEN THE shop SHALL answer it in ${from + i} minutes`);
const requirement = (id: string, title: string, lines: string[], story = `As a customer, I want ${title.toLowerCase()}, so that I save time.`) =>
  [`### ${id}: ${title}`, '', `**User Story:** ${story}`, '', '#### Acceptance Criteria', '', ...lines, ''].join('\n');
const change = (...requirements: string[]) => ['# Requirements: Returns', '', '## Introduction', '', 'Customers send goods back.', '', '## Requirements', '', ...requirements].join('\n');

const add = (page: string, spec: string, more: Partial<AdditionInput> & { language?: SpecLanguage } = {}): { text: string; additions: Addition[] } => {
  const requirements = requirementsOfChange(spec);
  const { language = 'en', ...input } = more;
  const additions = additionsOf({ page, requirements, links: [], brought: new Map(), said: new Set(), taken: new Set(), given: new Set(), ...input });
  let next = 41;
  const refs = new Map(additions.filter((a) => a.to === null).map((a) => [a.requirement, a.keeps ?? `REQ-RET-0${next++}`]));
  return { text: withAdditions(page, requirements, additions, refs, language), additions };
};
const counts = (text: string) => {
  const rules = parseFeatureRules(text);
  return { requirements: rules.filter((r) => r.kind === 'requirement').length, criteria: rules.filter((r) => r.kind === 'criterion').length, rules: rules.filter((r) => r.kind === undefined).length };
};

const page = (requirements: string, rest = '## Behaviour and rules\n\n- Refunds go back to the card.\n') => `# Returns\n\n## Overview\n\nCustomers send goods back.\n\n## Requirements\n\n${requirements}\n${rest}`;
const THREE = change(requirement('Requirement 1', 'Ask for a return', criteria(8, 1, 'ask')), requirement('Requirement 2', 'Print a label', criteria(6, 1, 'print')), requirement('Requirement 3', 'Get the money back', criteria(7, 1, 'refund')));

describe('the requirements of a change', () => {
  test('come with their lines, their criteria and the numbers of these', () => {
    const [one, two] = requirementsOfChange(
      change('### Requirement 1: Cancel `now`', '', '**User Story:** As a customer, I want it.', '', '#### Acceptance Criteria', '', '1. WHEN a THEN b SHALL c', '   | a | b |', '   |---|---|', '2. IF x', '', '   a second paragraph', '4. WHEN y THEN z', '   _Quality target: 2 s. Measured by: a test._', '', '#### Notes', '', 'A note.', '', '### REQ-CHK-002: Stable', '', '#### Acceptance Criteria', '', '- AC-CHK-002.1: WHEN y THEN THE shop SHALL do it', '- **AC-CHK-002.3:** WHEN z THEN THE shop SHALL do it')
        .replaceAll('\n\n\n', '\n\n'),
    );
    expect(one).toMatchObject({ id: '1', title: 'Cancel `now`', criteria: [{ id: '1.1', number: 1 }, { id: '1.2', number: 2 }, { id: '1.4', number: 4 }] });
    expect(one!.lines.slice(one!.criteria[2]!.from, one!.criteria[2]!.to)).toEqual(['4. WHEN y THEN z', '   _Quality target: 2 s. Measured by: a test._']);
    expect(two).toMatchObject({ id: 'REQ-CHK-002', title: 'Stable', criteria: [{ id: 'AC-CHK-002.1', number: 1 }, { id: 'AC-CHK-002.3', number: 3 }] });
  });
});

test('what nobody filled in is no requirement of a change', () => {
  expect(requirementsOfChange(buildRequirementsTemplate({ featureName: 'Returns' }))).toEqual([]);
  const half = change(requirement('Requirement 1', '<requirement title>', ['1. WHEN <trigger> THEN THE <system> SHALL <response>']), requirement('Requirement 2', 'Print a label', ['1. THE shop SHALL print it', '2. WHEN <trigger> THEN THE <system> SHALL <response>']), requirement('Requirement 3', 'Only a title', []));
  expect(requirementsOfChange(half).map((r) => r.id)).toEqual(['2', '3']);
  const { text } = add(page(''), half);
  expect(text).not.toMatch(/<[a-z]/);
  expect(counts(text)).toEqual({ requirements: 2, criteria: 1, rules: 1 });
});

describe('a finished change on the page of its feature', () => {
  test('3 requirements with 21 criteria: exactly these, word for word, and nothing a second time', () => {
    const before = page(requirement('REQ-RET-001', 'See the orders', criteria(3, 1, 'see')));
    const { text, additions } = add(before, THREE);
    expect(additions.map((a) => [a.requirement, a.to, a.criteria.length])).toEqual([['1', null, 8], ['2', null, 6], ['3', null, 7]]);
    expect(counts(text)).toEqual({ requirements: 4, criteria: 24, rules: 1 });
    expect(requirementBlocksOf(text).map((b) => [b.ref, b.title])).toEqual([['REQ-RET-001', 'See the orders'], ['REQ-RET-041', 'Ask for a return'], ['REQ-RET-042', 'Print a label'], ['REQ-RET-043', 'Get the money back']]);
    // word for word, with the numbers they have in the change
    for (const r of requirementsOfChange(THREE)) expect(text).toContain(r.lines.slice(1).join('\n').trimEnd());
    // what was there is there as it was
    expect(text.startsWith(before.slice(0, before.indexOf('## Behaviour')).trimEnd())).toBe(true);
    expect(text.endsWith('\n\n## Behaviour and rules\n\n- Refunds go back to the card.\n')).toBe(true);
    expect(text).not.toMatch(/\n{3}/);
    expect(add(text, THREE)).toEqual({ text, additions: [] });
    // also when somebody took one out since: it was decided once
    const said = sayingsOf(parseFeatureRules(text).map((r) => r.text));
    const without = text.replace('3. WHEN ask 3 happens THEN THE shop SHALL answer it in 3 minutes\n', '');
    expect(add(without, THREE, { said, brought: new Map([['1', 'REQ-RET-041']]) }).additions).toEqual([]);
  });

  test('a lasting number stays, unless another requirement has or had it', () => {
    const spec = change(requirement('REQ-RET-007', 'Ask for a return', criteria(2, 1, 'ask')), requirement('REQ-RET-008', 'Print a label', criteria(2, 1, 'print')), requirement('REQ-RET-001', 'Get the money back', criteria(2, 1, 'refund')));
    const { additions, text } = add(page(requirement('REQ-RET-001', 'See the orders', criteria(3, 1, 'see'))), spec, { taken: new Set(['REQ-RET-008']) });
    expect(additions.map((a) => a.keeps)).toEqual(['REQ-RET-007', null, null]);
    expect(requirementBlocksOf(text).map((b) => b.ref)).toEqual(['REQ-RET-001', 'REQ-RET-007', 'REQ-RET-041', 'REQ-RET-042']);
    expect(parseFeatureRules(text).filter((r) => r.kind === 'criterion').map((r) => r.ref).slice(3, 5)).toEqual(['AC-RET-007.1', 'AC-RET-007.2']);
  });

  test('a requirement that the page has gets what it does not have yet, with numbers that were never used', () => {
    const before = page(requirement('REQ-RET-004', 'Ask for a return', criteria(3, 1, 'ask')));
    const spec = change(requirement('REQ-RET-004', 'Ask for a return', [...criteria(5, 1, 'ask'), '6. IF the goods are broken THEN THE shop SHALL send a courier']));
    expect(add(before, spec).additions).toEqual([{ requirement: 'REQ-RET-004', title: 'Ask for a return', to: 'REQ-RET-004', keeps: null, changed: [], criteria: [{ id: 'AC-RET-004.4', number: 4 }, { id: 'AC-RET-004.5', number: 5 }, { id: 'AC-RET-004.6', number: 6 }] }]);
    const { text } = add(before, spec, { given: new Set(['AC-RET-004.4']) });
    expect(parseFeatureRules(text).filter((r) => r.kind === 'criterion').map((r) => [r.ref, r.text])).toEqual([
      ...[1, 2, 3].map((n) => [`AC-RET-004.${n}`, `WHEN ask ${n} happens THEN THE shop SHALL answer it in ${n} minutes`]),
      ['AC-RET-004.5', 'WHEN ask 5 happens THEN THE shop SHALL answer it in 5 minutes'],
      ['AC-RET-004.6', 'IF the goods are broken THEN THE shop SHALL send a courier'],
      ['AC-RET-004.7', 'WHEN ask 4 happens THEN THE shop SHALL answer it in 4 minutes'],
    ]);
    // the same title with a number of the change's own is the same requirement
    expect(add(before, change(requirement('Requirement 1', 'Ask for a return', criteria(4, 1, 'ask')))).additions).toMatchObject([{ to: 'REQ-RET-004', criteria: [{ id: '1.4', number: 4 }] }]);
  });

  test('a criterion that the change says anew changes where it stands', () => {
    const before = page(requirement('REQ-RET-004', 'Ask for a return', criteria(3, 1, 'ask')));
    const spec = change(requirement('REQ-RET-004', 'Ask for a return', criteria(3, 1, 'ask')).replace('in 2 minutes', 'in 20 minutes'));
    const { text, additions } = add(before, spec);
    expect(additions).toMatchObject([{ criteria: [], changed: [{ id: 'AC-RET-004.2', number: 2 }] }]);
    expect(text).toBe(before.replace('in 2 minutes', 'in 20 minutes'));
    // words that have nothing in common are another criterion
    const other = change(requirement('REQ-RET-004', 'Ask for a return', ['2. Nobody under 18 years buys knives']));
    expect(add(before, other).additions).toMatchObject([{ criteria: [{ id: 'AC-RET-004.2', number: 4 }], changed: [] }]);
    // unless the change itself brought it
    expect(add(before, other, { brought: new Map([['REQ-RET-004', 'REQ-RET-004']]) }).additions).toMatchObject([{ criteria: [], changed: [{ number: 2 }] }]);
  });

  test('a criterion that changes a rule of a feature is not repeated; one that replaces a rule comes with its requirement', () => {
    const before = page('- REQ-RET-002: Goods come back within 30 days.\n- REQ-RET-003: A return costs 5 EUR.');
    const { additions, text } = add(before, change(requirement('Requirement 1', 'Ask for a return', criteria(4, 1, 'ask'))), {
      links: [{ criterionId: '1.1', action: 'change', ref: 'REQ-RET-002' }, { criterionId: '1.2', action: 'remove', ref: null }, { criterionId: '1.4', action: 'replace', ref: 'REQ-RET-003' }],
    });
    expect(additions).toMatchObject([{ to: null, criteria: [{ id: '1.3', number: 3 }, { id: '1.4', number: 4 }] }]);
    expect(text).toContain('#### Acceptance Criteria\n\n3. WHEN ask 3 happens');
    expect(counts(text)).toEqual({ requirements: 1, criteria: 2, rules: 3 });
    // all of them: nothing is left to add
    expect(add(before, change(requirement('Requirement 1', 'Ask', criteria(1))), { links: [{ criterionId: '1.1', action: 'change', ref: 'REQ-RET-002' }] }).additions).toEqual([]);
  });

  test('a page with rules of one line keeps them, and what they say is not said again', () => {
    const before = page('- Goods come back within 30 days.\n- WHEN ask 1 happens THEN THE shop SHALL answer it in 1 minutes');
    const { text, additions } = add(before, change(requirement('Requirement 1', 'Ask for a return', criteria(2, 1, 'ask'))));
    expect(additions).toMatchObject([{ criteria: [{ id: '1.2', number: 2 }] }]);
    expect(text).toContain('minutes\n\n### REQ-RET-041: Ask for a return\n');
  });

  test('a requirement without criteria comes once', () => {
    const spec = change('### Requirement 1: Returns are free\n\nFor every customer in the EU.\n');
    const { text } = add(page('- Goods come back within 30 days.'), spec);
    expect(text).toContain('### REQ-RET-041: Returns are free\n\nFor every customer in the EU.\n\n## Behaviour');
    expect(add(text, spec).additions).toEqual([]);
  });

  test('headings, notes, tables and code of a requirement come along, one level lower or higher as the page has it', () => {
    const spec = '# Requirements: Returns\n\n## Requirement 1: Ask\n\n**User Story:** As a customer, I want it.\n\n### Acceptance Criteria\n\n1. WHEN a THEN THE shop SHALL b\n\n   | who | days |\n   |---|---|\n   | all | 30 |\n\n2. WHEN c THEN THE shop SHALL d\n\n### Notes\n\n```\n# not a heading\n```\n';
    const { text } = add(page(requirement('REQ-RET-001', 'See', criteria(1))), spec);
    expect(text).toContain('### REQ-RET-041: Ask\n\n**User Story:** As a customer, I want it.\n\n#### Acceptance Criteria\n\n1. WHEN a THEN THE shop SHALL b\n\n   | who | days |\n   |---|---|\n   | all | 30 |\n\n2. WHEN c THEN THE shop SHALL d\n\n#### Notes\n\n```\n# not a heading\n```\n\n## Behaviour');
  });

  test('criteria written with their whole id become items with their numbers', () => {
    const { text } = add(page(''), change('### REQ-CHK-002: Stable', '', '#### Acceptance Criteria', '', '- AC-CHK-002.1: WHEN y THEN THE shop SHALL do it', '  and say so', '- **AC-CHK-002.3:** WHEN z THEN THE shop SHALL do it').replaceAll('\n\n\n', '\n\n'));
    expect(text).toContain('1. WHEN y THEN THE shop SHALL do it\n   and say so\n3. WHEN z THEN THE shop SHALL do it\n');
    expect(add(page(''), change('### Requirement 2: Plain\n\n#### Acceptance Criteria\n\n2.1 WHEN y THEN THE shop SHALL do it\n\n**2.2** WHEN z THEN THE shop SHALL do it')).text).toContain('1. WHEN y THEN THE shop SHALL do it\n\n2. WHEN z THEN THE shop SHALL do it\n');
  });
});

describe('whatever the two texts are', () => {
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const pick = <T,>(list: readonly T[]): T => list[random(list.length)]!;

  test('nothing that was there changes, all of it comes once, and a second time adds nothing', () => {
    for (let round = 0; round < 300; round++) {
      const stable = random(2) === 0;
      const own = Array.from({ length: 1 + random(4) }, (_, i) => {
        const id = stable ? `REQ-RET-00${1 + random(9)}` : `Requirement ${random(5) === 0 ? 1 : i + 1}`;
        const items = criteria(random(5), 1, `own ${round} ${i}`).map((c) => (random(4) === 0 ? `${c}\n\n   ${pick(['- nested', 'a paragraph', '_Quality target: 2 s_'])}` : c));
        return requirement(id, `Own ${pick(['alpha', 'beta', 'gamma'])} ${i}`, random(6) === 0 ? items.map((c) => c.replace(/^\d+\. /, '- ')) : items);
      });
      const there = Array.from({ length: random(4) }, (_, i) => requirement(`REQ-RET-00${i + 1}`, `Old ${pick(['one', 'two'])} ${i}`, criteria(1 + random(3), 1, `old ${i}`)));
      const before = pick([
        page(there.join('\n')),
        page(`- A rule of one line.\n\n${there.join('\n')}`, pick(['', '## Out of scope\n\n- Nothing.\n'])),
        `---\nlanguage: en\n---\n\n# Returns\n\nWords.\n${there.length ? `\n## Requirements\n\n${there.join('\n')}` : ''}`,
        page(`### Group\n\n- One.\n\n${there.join('\n')}\n### Not live\n\n- Two.`),
      ]).replaceAll('\n', random(5) === 0 ? '\r\n' : '\n');
      const spec = change(...own);
      const { text, additions } = add(before, spec);
      const context = `round ${round}\n${before}\n=====\n${spec}\n=====\n${text}`;
      const was = parseFeatureRules(before);
      const is = parseFeatureRules(text);
      const texts = is.map((r) => r.text);
      let at = -1;
      for (const r of was) {
        at = texts.indexOf(r.text, at + 1);
        if (at < 0 || is[at]!.ref !== r.ref) throw new Error(`lost ${r.text}: ${context}`);
      }
      const brought = additions.reduce((sum, a) => sum + a.criteria.length + (a.to === null ? 1 : 0), 0);
      if (is.length !== was.length + brought) throw new Error(`${is.length} of ${was.length} + ${brought}: ${context}`);
      for (const c of requirementsOfChange(spec).flatMap((r) => r.criteria)) if (texts.filter((t) => t.startsWith(c.text.split(/ - | a para| _Qual/)[0]!)).length < 1) throw new Error(`missing ${c.text}: ${context}`);
      const refs = is.flatMap((r) => (r.kind === undefined ? [] : [r.ref]));
      if (new Set(refs).size !== refs.length) throw new Error(`a number twice ${refs}: ${context}`);
      if (add(text, spec).additions.length > 0) throw new Error(`again ${JSON.stringify(add(text, spec).additions)}: ${context}`);
    }
  });
});

describe('where they go', () => {
  const spec = change(requirement('Requirement 1', 'Ask for a return', criteria(2)));

  test('the example of a new page and its line of guidance go, and its number stays', () => {
    const template = renderFeatureTemplate(builtInFeatureTemplate('en'), { title: 'Returns', prefix: 'RET' });
    const { text, additions } = add(template, THREE);
    expect(additions.map((a) => a.keeps)).toEqual(['REQ-RET-001', null, null]);
    expect(text).toContain('## Requirements\n\n### REQ-RET-001: Ask for a return\n');
    expect(text).not.toContain('<');
    expect(text).not.toContain('Its number never changes');
    expect(text).toContain('_Who uses it, what for, and where it starts._');
    expect(counts(text)).toEqual({ requirements: 3, criteria: 21, rules: 0 });
    // the number of the example is not given when the change has a requirement with it
    const own = change(requirement('Requirement 1', 'Ask', criteria(1)), requirement('REQ-RET-001', 'Print', criteria(1, 2)));
    expect(add(template, own).additions.map((a) => a.keeps)).toEqual([null, 'REQ-RET-001']);
  });

  test('a new page of before: in the place of the line that says what belongs there', () => {
    const { text } = add(newFeatureMarkdown('Returns'), spec);
    expect(text).toContain('## Requirements\n\n### REQ-RET-041: Ask for a return\n');
    expect(text).toContain('2 minutes\n\n## Behaviour and rules\n\n_How it behaves');
    // a line in italics that somebody wrote stays
    expect(add(page('_All amounts in EUR._\n'), spec).text).toContain('_All amounts in EUR._\n\n### REQ-RET-041');
  });

  test('a page without the section gets one above its rules, or at its end', () => {
    expect(add('# Returns\n\nWords.\n\n## Behaviour and rules\n\n- One.\n', spec).text).toContain('Words.\n\n## Requirements\n\n### REQ-RET-041: Ask for a return\n');
    expect(add('# Returns\n\nWords.', spec).text).toStartWith('# Returns\n\nWords.\n\n## Requirements\n\n### REQ-RET-041: Ask for a return\n');
    expect(add('', spec).text).toStartWith('## Requirements\n\n### REQ-RET-041');
  });

  test('never below what is not live', () => {
    const { text } = add(page('- One.\n\n### Not live\n\n- Two.'), spec);
    expect(text).toMatch(/- One\.\n\n### REQ-RET-041[\s\S]+minutes\n\n### Not live\n\n- Two\./);
    expect(add(text, spec).additions).toEqual([]);
  });

  test('line endings of the page stay, and German pages get German words', () => {
    const { text } = add(page('- One.').replaceAll('\n', '\r\n'), spec);
    expect(text.replaceAll('\r\n', '')).not.toContain('\n');
    const german = add('# Rückgabe\n\n## Anforderungen\n', '# Anforderungen: Rückgabe\n\n### Anforderung 1: Zurückgeben\n\n**User Story:** Als Kunde möchte ich zurückgeben.\n\n#### Akzeptanzkriterien\n\n1. WENN a DANN MUSS der Shop b\n', { language: 'de' }).text;
    expect(german).toContain('### REQ-RET-041: Zurückgeben\n');
    expect(counts(german)).toEqual({ requirements: 1, criteria: 1, rules: 0 });
  });
});

describe('a change for several features', () => {
  const feature = (id: string, title: string, markdown: string, more: Partial<ChangedFeature> = {}): ChangedFeature => ({ id, title, markdown, brought: new Set(), linked: new Set(), ...more });
  const returns = feature('a', 'Returns', page(requirement('REQ-RET-001', 'See the orders', criteria(1))));
  const billing = feature('b', 'Billing', `# Billing\n\n## Requirements\n\n${requirement('REQ-BIL-001', 'Send an invoice', ['1. WHEN an order is paid THEN THE shop SHALL send an invoice with the tax'])}`);

  test('each requirement goes to one: by what was there, links, number, title, letters, words', () => {
    const own = requirementsOfChange(
      change(
        requirement('REQ-BIL-009', 'Late invoice', criteria(1)),
        requirement('Requirement 2', 'Send an invoice', criteria(1, 2)),
        requirement('Requirement 3', 'Show the tax', ['1. WHEN an invoice has tax THEN THE shop SHALL show it']),
        requirement('Requirement 4', 'Linked', criteria(2, 5)),
        requirement('Requirement 5', 'Brought', criteria(1, 7)),
        requirement('Requirement 6', 'Send returned goods back', ['1. WHEN goods come back THEN THE shop SHALL answer']),
      ),
    );
    const where = featureOfEach(own, [{ ...returns, brought: new Set(['5']) }, { ...billing, linked: new Set(['4.6']) }]);
    expect([...where].map(([id, w]) => [id, w.feature, w.sure])).toEqual([['REQ-BIL-009', 'b', true], ['2', 'b', true], ['3', 'b', false], ['4', 'b', true], ['5', 'a', true], ['6', 'a', false]]);
  });

  test('one feature gets all, none gets none', () => {
    const own = requirementsOfChange(THREE);
    expect([...featureOfEach(own, [billing]).values()]).toEqual([1, 2, 3].map(() => ({ feature: 'b', sure: true })));
    expect(featureOfEach(own, []).size).toBe(0);
  });
});

describe('what an agent adds to it', () => {
  const before = page(`- Goods come back within 30 days.\n\n${requirement('REQ-RET-001', 'See the orders', criteria(3, 1, 'see'))}`);

  test('goes: requirements, criteria and rules that the page did not have', () => {
    const reply = before
      .replace('days.\n', 'days.\n- Parcels are weighed.\n')
      .replace('in 3 minutes\n', 'in 3 minutes\n4. WHEN the parcel is lost THEN THE shop SHALL send another one\n')
      .replace('\n## Behaviour', `\n${requirement('Requirement 2', 'Ask for a return', criteria(2, 1, 'ask'))}\n## Behaviour`)
      .replace('Customers send goods back.', 'Customers send goods back for 30 days.');
    const { markdown, removed } = withoutNewRules(before, reply);
    expect(removed).toBe(3);
    expect(markdown).toBe(before.replace('Customers send goods back.', 'Customers send goods back for 30 days.'));
  });

  test('stays: other words for a rule, and a rule that it took out with the reason', () => {
    const reply = before.replace('within 30 days', 'within 14 days').replace('- Refunds go back to the card.', '_Replaced by "Get the money back": refunds go to the account._');
    expect(withoutNewRules(before, reply)).toEqual({ markdown: reply, removed: 0 });
    expect(withoutNewRules(before, before)).toEqual({ markdown: before, removed: 0 });
  });
});
