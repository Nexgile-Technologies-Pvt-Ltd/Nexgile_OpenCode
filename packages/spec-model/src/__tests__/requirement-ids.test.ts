/**
 * GRN-9: stable requirement IDs (`REQ-CHK-003`, `AC-CHK-003.1`) next to numbered ones (`Requirement 3`, `3.1`) in
 * every reader and check: the grammar, `parseRequirementsMd`, the traceability check and the property tags; the
 * next free ID; the template and the prompt guide of a project's writing standard. A project with the default
 * standard writes and reads exactly what it did before.
 */
import { describe, expect, it } from 'bun:test';
import {
  buildRequirementsTemplate,
  EARS_PROMPT_GUIDE,
  lintEarsRequirements,
  parseRequirementsMd,
  requirementsPromptGuide,
} from '../ears.ts';
import { lintSpec, parsePbtTags, parseRequirements, parseSpec, specCriterionIdSchema } from '../grammar/index.ts';
import {
  criterionIdFor,
  DEFAULT_REQUIREMENTS_STANDARD,
  documentIdPrefix,
  formatStableRequirementId,
  ID_PREFIX_REGEX,
  idPrefixFromName,
  isDefaultRequirementsStandard,
  nextRequirementId,
  normalizeCriterionId,
  parseStableCriterionId,
  parseStableRequirementId,
  requirementHeadingText,
  requirementIdStyleOf,
  type RequirementsStandard,
} from '../requirement-ids.ts';
import { buildStarterDocument } from '../starter-documents.ts';
import { builtInTemplate, PREFIX_PLACEHOLDER, renderedTemplateBytes, renderTemplate } from '../templates.ts';
import { traceSpec } from '../traceability.ts';
import { runSpecChecks } from '../checks.ts';

const STABLE: RequirementsStandard = { requirementIds: 'stable', terminology: false, behaviourRules: false };
const ALL: RequirementsStandard = { requirementIds: 'stable', terminology: true, behaviourRules: true };

/** A checkout spec with three stable requirements, REQ-CHK-003 written first (it was moved above 001). */
const CHECKOUT = [
  '# Requirements Document: Checkout',
  '',
  '## Introduction',
  '',
  'People pay for what is in their cart.',
  '',
  '## Terminology',
  '',
  '- **Cart**: the items a person chose and has not paid for yet',
  '',
  '## Requirements',
  '',
  '### REQ-CHK-003: Payment confirmation',
  '',
  '**User Story:** As a customer, I want a confirmation, so that I know my order was placed',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the payment succeeds THEN THE system SHALL show the order number',
  '2. IF the payment fails THEN THE system SHALL keep the cart unchanged',
  '',
  '### REQ-CHK-001: Pay by card',
  '',
  '#### Acceptance Criteria',
  '',
  '- AC-CHK-001.1: WHEN the person enters a card THEN THE system SHALL check its number',
  '- **AC-CHK-001.2:** IF the card is expired THEN THE system SHALL refuse it with "This card has expired"',
  '',
  '### Requirement REQ-CHK-002: Save a card',
  '',
  '#### Acceptance Criteria',
  '',
  '1. AC-CHK-002.1: WHERE saved cards are on THE system SHALL offer to save the card',
  '',
  '## Behaviour and rules',
  '',
  'A saved card is used first. Payment never charges twice for one order.',
  '',
].join('\n');

describe('GRN-9 IDs: parse, format and the next free one', () => {
  it('reads a stable requirement ID and its criteria IDs, any case, in capitals', () => {
    expect(parseStableRequirementId('REQ-CHK-003')).toEqual({ prefix: 'CHK', number: 3, digits: '003' });
    expect(parseStableRequirementId('req-auth-pr-012')).toEqual({ prefix: 'AUTH-PR', number: 12, digits: '012' });
    expect(parseStableRequirementId('REQ-CHK')).toBeNull();
    expect(parseStableRequirementId('REQ-2FA-001')).toBeNull();
    expect(parseStableRequirementId('Requirement 3')).toBeNull();
    expect(parseStableCriterionId('ac-chk-003.2')).toEqual({ requirementId: 'REQ-CHK-003', item: 2 });
    expect(parseStableCriterionId('AC-CHK-003')).toBeNull();
    expect(normalizeCriterionId('ac-chk-003.2')).toBe('AC-CHK-003.2');
    expect(normalizeCriterionId('2.3')).toBe('2.3');
    expect(criterionIdFor('REQ-CHK-003', 4)).toBe('AC-CHK-003.4');
    expect(criterionIdFor('REQ-CHK-3', 1)).toBe('AC-CHK-3.1');
    expect(criterionIdFor('3', 4)).toBe('3.4');
    expect(formatStableRequirementId('CHK', 4)).toBe('REQ-CHK-004');
    expect(formatStableRequirementId('CHK', 1234)).toBe('REQ-CHK-1234');
    expect(requirementHeadingText('REQ-CHK-004', 'Refunds')).toBe('REQ-CHK-004: Refunds');
    expect(requirementHeadingText('4', 'Refunds')).toBe('Requirement 4: Refunds');
  });

  it('gives REQ-CHK-004 after 001 to 003 whatever their order, and never a deleted or moved one again', () => {
    expect(nextRequirementId(['REQ-CHK-001', 'REQ-CHK-002', 'REQ-CHK-003'], { style: 'stable' })).toBe('REQ-CHK-004');
    // 004 moved above 001: it keeps its ID, and the next is 005
    expect(nextRequirementId(['REQ-CHK-004', 'REQ-CHK-001', 'REQ-CHK-002', 'REQ-CHK-003'], { style: 'stable' })).toBe('REQ-CHK-005');
    // 002 deleted: the next is still after the highest
    expect(nextRequirementId(['REQ-CHK-001', 'REQ-CHK-003'], { style: 'stable' })).toBe('REQ-CHK-004');
    // the widest number written is kept; another prefix's numbers do not count
    expect(nextRequirementId(['REQ-CHK-0009', 'REQ-PAY-050'], { style: 'stable', prefix: 'CHK' })).toBe('REQ-CHK-0010');
    expect(nextRequirementId([], { style: 'stable', fallbackPrefix: 'CHK' })).toBe('REQ-CHK-001');
    expect(nextRequirementId(['1', '2', '7'], { style: 'numbered' })).toBe('8');
    expect(nextRequirementId([], { style: 'numbered' })).toBe('1');
  });

  it('knows a document by its IDs and its prefix by most of them', () => {
    expect(requirementIdStyleOf(['1', '2'])).toBe('numbered');
    expect(requirementIdStyleOf(['1', 'REQ-CHK-001'])).toBe('stable');
    expect(requirementIdStyleOf([])).toBeNull();
    expect(documentIdPrefix(['REQ-PAY-001', 'REQ-CHK-001', 'REQ-CHK-002'])).toBe('CHK');
    expect(documentIdPrefix(['REQ-PAY-001', 'REQ-CHK-001'])).toBe('PAY');
    expect(documentIdPrefix(['1'])).toBeNull();
  });

  it('makes a prefix from a name: initials, or a word and its consonants; only A to Z and digits', () => {
    expect(idPrefixFromName('Checkout')).toBe('CHK');
    expect(idPrefixFromName('search')).toBe('SRC');
    expect(idPrefixFromName('Password reset')).toBe('PR');
    expect(idPrefixFromName('The sign-up of a user')).toBe('SUU');
    expect(idPrefixFromName('Éxport to CSV')).toBe('EC');
    // one word, not "GRO" and "E"
    expect(idPrefixFromName('Größe prüfen')).toBe('GP');
    expect(idPrefixFromName('Straßenname')).toBe('STR');
    expect(idPrefixFromName('登录')).toBe('SPEC');
    expect(idPrefixFromName('🚀 launch')).toBe('LNC');
    expect(idPrefixFromName('')).toBe('SPEC');
    expect(idPrefixFromName('a b c d e f')).toBe('BCDE');
    expect(idPrefixFromName('2FA setup')).toBe('FS');
    expect(idPrefixFromName('2026 roadmap')).toBe('RDM');
    expect(idPrefixFromName('3D')).toBe('D');
    expect(idPrefixFromName('123')).toBe('SPEC');
    expect(idPrefixFromName('登录 Login')).toBe('LGN');
    expect(idPrefixFromName('x'.repeat(500))).toBe('X');
    for (const name of ['Checkout', 'Password reset', '登录', 'x', 'UI', 'v2 export', '2FA setup', '123', 'a'.repeat(300)]) {
      expect(ID_PREFIX_REGEX.test(idPrefixFromName(name))).toBe(true);
    }
  });

  it('knows the default standard', () => {
    expect(isDefaultRequirementsStandard(DEFAULT_REQUIREMENTS_STANDARD)).toBe(true);
    expect(isDefaultRequirementsStandard(undefined)).toBe(true);
    expect(isDefaultRequirementsStandard(STABLE)).toBe(false);
    expect(isDefaultRequirementsStandard({ requirementIds: 'numbered', terminology: true, behaviourRules: false })).toBe(false);
  });
});

describe('GRN-9 the grammar reads both forms side by side', () => {
  it('takes stable headings and numbered, written-out and doubled criteria', () => {
    const parsed = parseRequirements(CHECKOUT);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.requirements.map((r) => [r.id, r.title])).toEqual([
      ['REQ-CHK-003', 'Payment confirmation'],
      ['REQ-CHK-001', 'Pay by card'],
      ['REQ-CHK-002', 'Save a card'],
    ]);
    expect(parsed.criteria.map((c) => [c.id, c.requirement])).toEqual([
      ['AC-CHK-003.1', 'REQ-CHK-003'],
      ['AC-CHK-003.2', 'REQ-CHK-003'],
      ['AC-CHK-001.1', 'REQ-CHK-001'],
      ['AC-CHK-001.2', 'REQ-CHK-001'],
      ['AC-CHK-002.1', 'REQ-CHK-002'],
    ]);
    expect(parsed.criteria[3]!.text).toBe('IF the card is expired THEN THE system SHALL refuse it with "This card has expired"');
    expect(parsed.criteria[4]!.text).toBe('WHERE saved cards are on THE system SHALL offer to save the card');
    // the Behaviour and rules section is not part of the last requirement
    expect(parsed.requirements[2]!.endLine).toBeLessThan(CHECKOUT.split('\n').indexOf('## Behaviour and rules') + 1);
  });

  it('reads numbered and stable requirements in one document', () => {
    const parsed = parseRequirements(
      ['## Requirement 1: Old', '### Acceptance Criteria', '1. THE system SHALL keep it', '## REQ-NEW-002: New', '### Acceptance Criteria', '1. THE system SHALL add it'].join('\n'),
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.criteria.map((c) => c.id)).toEqual(['1.1', 'AC-NEW-002.1']);
  });

  it('keeps a lower-case ID in capitals', () => {
    const parsed = parseRequirements(['## req-chk-001: Pay', '### Acceptance Criteria', '- ac-chk-001.1: THE system SHALL take cards'].join('\n'));
    expect(parsed.requirements[0]!.id).toBe('REQ-CHK-001');
    expect(parsed.criteria.map((c) => c.id)).toEqual(['AC-CHK-001.1']);
  });

  it('refuses another requirement\'s ID with SPEC112, in either form, and a twice-written ID with SPEC101', () => {
    const parsed = parseRequirements(
      [
        '## REQ-CHK-001: Pay',
        '### Acceptance Criteria',
        '- AC-CHK-002.1: THE system SHALL take cards',
        '- 1.1 THE system SHALL take cash',
        '1. AC-CHK-001.2: THE system SHALL take coins',
        '2. AC-CHK-003.1: THE system SHALL take gold',
        '## Requirement 2: Other',
        '### Acceptance Criteria',
        '1. THE system SHALL do it',
        '- AC-CHK-002.1: THE system SHALL do more',
        '## REQ-CHK-001: Pay again',
        '### Acceptance Criteria',
        '- AC-CHK-001.2: THE system SHALL take coins twice',
      ].join('\n'),
    );
    const codes = parsed.diagnostics.map((d) => [d.code, d.line]);
    expect(codes).toEqual([
      ['SPEC112', 3],
      ['SPEC112', 4],
      ['SPEC112', 6],
      ['SPEC112', 10],
      ['SPEC101', 11],
    ]);
    expect(parsed.diagnostics[0]!.message).toContain('numbered AC-CHK-002.1 under REQ-CHK-001');
    expect(parsed.diagnostics[0]!.message).toContain('Number it AC-CHK-001.<n>');
    expect(parsed.diagnostics[1]!.message).toContain('numbered 1.1 under REQ-CHK-001');
    expect(parsed.diagnostics[3]!.message).toContain('under Requirement 2');
    expect(parsed.diagnostics[3]!.message).toContain('Number it 2.<n>');
    expect(parsed.diagnostics[4]!.message).toContain('REQ-CHK-001 is defined twice');
    // `1. AC-CHK-001.2` is AC-CHK-001.2: the ID written wins over the list's number
    expect(parsed.criteria.map((c) => c.id)).toEqual(['AC-CHK-001.2', '2.1', 'AC-CHK-001.2']);
  });

  it('reports one criterion ID written twice in one requirement (SPEC101)', () => {
    const parsed = parseRequirements(['## REQ-CHK-001: Pay', '### Acceptance Criteria', '1. THE system SHALL a', '- AC-CHK-001.1: THE system SHALL b'].join('\n'));
    expect(parsed.diagnostics.map((d) => [d.code, d.line])).toEqual([['SPEC101', 4]]);
    expect(parsed.diagnostics[0]!.message).toContain('Criterion AC-CHK-001.1 is defined twice');
  });

  it('accepts AC IDs in the criterion ID schema and in property tags', () => {
    expect(specCriterionIdSchema.safeParse('AC-CHK-003.1').success).toBe(true);
    expect(specCriterionIdSchema.safeParse('AC-AUTH-PR-001.12').success).toBe(true);
    expect(specCriterionIdSchema.safeParse('AC-CHK-003').success).toBe(false);
    expect(specCriterionIdSchema.safeParse('2.3').success).toBe(true);
    const tags = parsePbtTags('// @nexgile-property checkout/P1 validates AC-CHK-003.1, 2.3\nit("x", () => {})', 'javascript');
    expect(tags[0]?.validates).toEqual(['AC-CHK-003.1', '2.3']);
  });
});

describe('GRN-9 traceability and the checks', () => {
  const tasks = [
    '# Implementation Plan: Checkout',
    '',
    '- [ ] 1. Card payments',
    '  - _Requirements: AC-CHK-001.1, ac-chk-001.2, AC-CHK-002.1_',
    '- [ ] 2. Confirmation',
    '  - _Requirements: AC-CHK-003.1_',
    '',
  ].join('\n');

  it('counts a task naming AC-CHK-003.1 as covering it, and reports the criterion no task names', () => {
    const doc = parseSpec('checkout', { requirements: CHECKOUT, tasks });
    const trace = traceSpec(doc)!;
    expect(trace.criteria.map((c) => [c.id, c.tasks.map((t) => t.id)])).toEqual([
      ['AC-CHK-003.1', ['2']],
      ['AC-CHK-003.2', []],
      ['AC-CHK-001.1', ['1']],
      ['AC-CHK-001.2', ['1']],
      ['AC-CHK-002.1', ['1']],
    ]);
    expect(trace.covered).toBe(4);
    const diagnostics = lintSpec(doc);
    expect(diagnostics.filter((d) => d.code === 'SPEC104').map((d) => d.message)).toEqual(['No task covers AC-CHK-003.2. Add it to a task\'s _Requirements:_, or run Sync with requirements.']);
    expect(diagnostics.filter((d) => d.code === 'SPEC102')).toEqual([]);
    expect(diagnostics.filter((d) => d.code.startsWith('EARS'))).toEqual([]);
  });

  it('reports a task naming an AC ID the requirements do not have (SPEC102), also as spec:ID', () => {
    const doc = parseSpec('checkout', { requirements: CHECKOUT, tasks: '- [ ] 1. X\n  - _Requirements: AC-CHK-009.1, checkout:AC-CHK-003.2_\n' });
    const unknown = lintSpec(doc).filter((d) => d.code === 'SPEC102');
    expect(unknown.map((d) => d.message)).toEqual(['Task 1 names criterion AC-CHK-009.1, which requirements.md does not define.']);
  });

  it('runs the whole checks over a stable document without a new finding', () => {
    const result = runSpecChecks([
      { kind: 'requirements', markdown: CHECKOUT },
      { kind: 'tasks', markdown: tasks },
    ]);
    const codes = result.findings.map((f) => f.code);
    expect(codes).toContain('SPEC104');
    expect(codes.filter((c) => c === 'SPEC101' || c === 'SPEC102' || c === 'SPEC112' || c.startsWith('EARS'))).toEqual([]);
  });
});

describe('GRN-9 parseRequirementsMd', () => {
  it('reads stable IDs, Terminology as the glossary, and Behaviour and rules as a section of its own', () => {
    const parsed = parseRequirementsMd(CHECKOUT);
    expect(parsed.requirements.map((r) => r.id)).toEqual(['REQ-CHK-003', 'REQ-CHK-001', 'REQ-CHK-002']);
    expect(parsed.requirements.flatMap((r) => r.criteria.map((c) => c.id))).toEqual(['AC-CHK-003.1', 'AC-CHK-003.2', 'AC-CHK-001.1', 'AC-CHK-001.2', 'AC-CHK-002.1']);
    expect(parsed.requirements[1]!.criteria[1]!.ears?.pattern).toBe('unwanted');
    expect(parsed.glossary).toEqual({ Cart: 'the items a person chose and has not paid for yet' });
    expect(parsed.requirements[2]!.notes).toEqual([]);
    expect(lintEarsRequirements(parsed)).toEqual([]);
  });

  it('reads a numbered document as before', () => {
    const parsed = parseRequirementsMd(buildRequirementsTemplate({ featureName: 'Sign in' }));
    expect(parsed.requirements.map((r) => r.id)).toEqual(['1']);
    expect(parsed.requirements[0]!.criteria.map((c) => c.id)).toEqual(['1.1', '1.2', '1.3']);
  });
});

describe('GRN-9 the template and the agent guide of a writing standard', () => {
  it('writes exactly the old template for the default standard', () => {
    const old = buildRequirementsTemplate({ featureName: 'Sign in', introduction: 'Why.' });
    expect(buildRequirementsTemplate({ featureName: 'Sign in', introduction: 'Why.', standard: DEFAULT_REQUIREMENTS_STANDARD })).toBe(old);
    expect(old).toContain('### Requirement 1: <requirement title>');
    expect(old).not.toContain('Terminology');
    expect(buildStarterDocument('requirements', 'Sign in', 'Why.', 'feature', undefined, undefined, { standard: DEFAULT_REQUIREMENTS_STANDARD })).toBe(
      buildStarterDocument('requirements', 'Sign in', 'Why.'),
    );
  });

  it('writes REQ-<prefix>-001 and the two sections, in the order of the standard, and it parses without errors', () => {
    const text = buildStarterDocument('requirements', 'Checkout', undefined, 'feature', undefined, undefined, { standard: ALL });
    expect(text).toContain('### REQ-CHK-001: <requirement title>');
    const headings = text.split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toEqual(['## Introduction', '## Terminology', '## Requirements', '## Behaviour and rules']);
    const parsed = parseRequirements(text);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.criteria.map((c) => c.id)).toEqual(['AC-CHK-001.1', 'AC-CHK-001.2', 'AC-CHK-001.3']);
    // the placeholders stay for the checks to list
    expect(runSpecChecks([{ kind: 'requirements', markdown: text }]).findings.some((f) => f.code === 'SPEC_PLACEHOLDER')).toBe(true);
    const own = buildStarterDocument('requirements', 'Checkout', undefined, 'feature', undefined, undefined, { standard: STABLE, idPrefix: 'PAY' });
    expect(own).toContain('### REQ-PAY-001:');
    expect(own).not.toContain('Terminology');
  });

  it('shows {{prefix}} in the built-in template of a stable project, and fills it in from the title', () => {
    const builtIn = builtInTemplate('spec-requirements', ALL);
    expect(builtIn).toContain(`### REQ-${PREFIX_PLACEHOLDER}-001: <requirement title>`);
    expect(builtInTemplate('spec-requirements')).toBe(builtInTemplate('spec-requirements', DEFAULT_REQUIREMENTS_STANDARD));
    expect(builtInTemplate('spec-design', ALL)).toBe(builtInTemplate('spec-design'));
    const rendered = renderTemplate(builtIn, { title: 'Checkout', description: 'Pay.' });
    expect(rendered).toContain('### REQ-CHK-001:');
    expect(rendered).not.toContain('{{');
    expect(renderTemplate('REQ-{{prefix}}-001 {{title}}', { title: 'Search', prefix: 'FIND' })).toBe('REQ-FIND-001 Search');
    // a project's own template with the placeholder, through the starter document
    expect(buildStarterDocument('requirements', 'Search', undefined, 'feature', undefined, '## REQ-{{prefix}}-001: {{title}}')).toBe('## REQ-SRC-001: Search');
  });

  it('counts the bytes of the prefix like the text it makes', () => {
    for (const [template, values] of [
      ['REQ-{{prefix}}-001 {{title}} {{description}} {{prefix}}', { title: 'Checkout', description: 'é' }],
      ['{{prefix}}', { title: '登录' }],
      ['{{prefix}}{{prefix}}', { title: 'x', prefix: 'AUTH-PR' }],
      ['{{prefix}} has no prefix', { title: '{{prefix}}' }],
    ] as const) {
      expect(renderedTemplateBytes(template, values)).toBe(new TextEncoder().encode(renderTemplate(template, values)).length);
    }
  });

  it('gives the agent the old guide for the default standard, and the stable rules otherwise', () => {
    expect(requirementsPromptGuide(DEFAULT_REQUIREMENTS_STANDARD)).toBe(EARS_PROMPT_GUIDE);
    expect(requirementsPromptGuide(undefined)).toBe(EARS_PROMPT_GUIDE);
    const stable = requirementsPromptGuide(ALL);
    expect(stable).toContain('### REQ-<PREFIX>-NNN: <title>');
    expect(stable).toContain('after REQ-CHK-001 to REQ-CHK-003 comes REQ-CHK-004');
    expect(stable).toContain('AC-CHK-003.2');
    expect(stable).toContain('then "## Introduction", then "## Terminology", then "## Requirements", then "## Behaviour and rules"');
    expect(stable).not.toContain('### Requirement N');
    const sections = requirementsPromptGuide({ requirementIds: 'numbered', terminology: true, behaviourRules: false });
    expect(sections).toContain('### Requirement N: <title>');
    expect(sections).toContain('## Terminology');
    expect(sections).not.toContain('Behaviour and rules');
  });
});
