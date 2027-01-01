/**
 * SPC-08 step 5: `runSpecChecks`, the one function the browser's checks worker and platform-api's checks route call.
 * The corpus-wide checks (every SPC-15 sample, the linters' disagreements, the line map) are in
 * `packages/spec-editor/src/__tests__/checks-corpus.test.ts`, next to the corpus.
 */
import { describe, expect, it } from 'bun:test';
import { MAX_SPEC_CHECK_FINDINGS, runSpecChecks, type SpecCheckFinding } from '../checks.ts';
import { renderEars } from '../ears.ts';
import type { Term } from '../terms.ts';
import { STARTER_PROJECT_DOCS, STEERING_FILE_MAX_CHARS } from '../project-docs.ts';

const requirements = (criteria: string[]) =>
  [
    '# Requirements Document',
    '',
    '## Introduction',
    '',
    'People sign in to see their work.',
    '',
    '### Requirement 1: Sign in',
    '',
    '**User Story:** As a user, I want to sign in, so that I see my work.',
    '',
    '#### Acceptance Criteria',
    '',
    ...criteria.map((text, i) => `${i + 1}. ${text}`),
    '',
  ].join('\n');

const on = (findings: SpecCheckFinding[], line: number) => findings.filter((f) => f.line === line).map((f) => f.code);

describe('runSpecChecks on a requirements document', () => {
  it('AC7: a criterion that is not EARS and says "fast" gets both findings on its line; the EARS rewrite clears both', () => {
    const line = 13;
    const before = runSpecChecks([{ kind: 'requirements', markdown: requirements(['the system should respond fast']) }]);
    const codes = on(before.findings, line);
    expect(codes).toContain('EARS_FORM'); // lintEarsRequirements: "should" instead of SHALL
    expect(codes).toContain('EARS005'); // lintEars: the vague term "fast"
    expect(before.findings.find((f) => f.code === 'EARS005')!.message).toContain('fast');
    expect(before.earsIssues).toEqual([expect.objectContaining({ criterionId: '1.1', line, severity: 'error' })]);

    const after = runSpecChecks([
      { kind: 'requirements', markdown: requirements(['WHEN the user signs in THEN THE system SHALL show the dashboard within 2 seconds']) },
    ]);
    const left = on(after.findings, line);
    expect(left).not.toContain('EARS_FORM');
    expect(left).not.toContain('EARS005');
    expect(left.filter((code) => code.startsWith('EARS'))).toEqual([]);
  });

  it('AC8: an inserted Unwanted behaviour criterion gives three SPEC_PLACEHOLDER findings on its line and nothing else from the EARS linters', () => {
    const md = requirements([
      'WHEN the user signs in THEN THE system SHALL show the dashboard',
      'WHEN the user signs out THEN THE system SHALL show the sign-in page',
      'WHEN the session ends THEN THE system SHALL show the sign-in page',
      renderEars('unwanted', {}),
    ]);
    const result = runSpecChecks([{ kind: 'requirements', markdown: md }]);
    const line = 16;
    expect(md.split('\n')[line - 1]).toBe('4. IF <unwanted condition> THEN THE <system> SHALL <response>');
    const placeholders = result.findings.filter((f) => f.code === 'SPEC_PLACEHOLDER');
    expect(placeholders.map((f) => [f.line, f.column, f.length, f.values?.placeholder])).toEqual([
      [line, 7, 20, '<unwanted condition>'],
      [line, 37, 8, '<system>'],
      [line, 52, 10, '<response>'],
    ]);
    expect(placeholders.every((f) => f.severity === 'info' && f.messageKey === 'specs.productDocs.checks.placeholder')).toBe(true);
    expect(result.findings.filter((f) => f.line === line && (f.source === 'ears' || f.source === 'grammar'))).toEqual([]);
  });

  it('gives every line 1-based: the desktop analysis counts from 0 and is moved by one', () => {
    const md = requirements(['THE system SHALL be fast and user-friendly']);
    const result = runSpecChecks([{ kind: 'requirements', markdown: md }]);
    const ambiguity = result.findings.filter((f) => f.code === 'ANALYZE_AMBIGUITY');
    expect(ambiguity.length).toBeGreaterThan(0);
    for (const f of ambiguity) expect(md.split('\n')[f.line - 1]).toContain('THE system SHALL be fast');
    expect(result.analysis!.findings.filter((f) => f.category === 'ambiguity').every((f) => f.line === 13)).toBe(true);
    // the analysis's own EARS findings are lintEarsRequirements again: listed once, under `ears`
    expect(result.findings.some((f) => f.source === 'analysis' && f.code === 'ANALYZE_EARS')).toBe(false);
  });

  it('finds a criterion no task covers (SPEC104) across the documents of the spec', () => {
    const md = requirements(['WHEN the user signs in THEN THE system SHALL show the dashboard', 'WHEN the user signs out THEN THE system SHALL show the sign-in page']);
    const tasks = ['# Implementation Plan', '', '- [ ] 1. Sign in', '  - _Requirements: 1.1_', ''].join('\n');
    const result = runSpecChecks([
      { kind: 'requirements', markdown: md },
      { kind: 'tasks', markdown: tasks },
    ]);
    const uncovered = result.findings.filter((f) => f.code === 'SPEC104');
    expect(uncovered.map((f) => [f.file, f.line])).toEqual([['requirements', 14]]);
    expect(uncovered[0]!.message).toContain('1.2');
    // the requirements document alone: no task list, so no SPEC104
    expect(runSpecChecks([{ kind: 'requirements', markdown: md }]).findings.some((f) => f.code === 'SPEC104')).toBe(false);
  });

  it('sorts by document, line and severity, and lists at most 1,000 findings', () => {
    const md = `${'THE <system> SHALL <response>\n'.repeat(600)}`;
    const result = runSpecChecks([{ kind: 'design', markdown: md }]);
    expect(result.findings).toHaveLength(MAX_SPEC_CHECK_FINDINGS);
    expect(result.omitted).toBe(200);
    const lines = result.findings.map((f) => f.line);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
  });

  it('an empty list and empty documents check without throwing', () => {
    expect(runSpecChecks([]).findings).toEqual([]);
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design'] as const) {
      expect(() => runSpecChecks([{ kind, markdown: '' }])).not.toThrow();
    }
  });
});

describe('the requirements on the page of a feature (DPH-1)', () => {
  const page = (criteria: string[], more = '') =>
    [
      '# Reserve a tool',
      '',
      '## Overview',
      '',
      'A customer reserves a tool quickly.',
      '',
      '## Requirements',
      '',
      '### REQ-RT-001: Reserve a tool for a day',
      '',
      '**User Story:** As a customer, I want to reserve a tool, so that it is there when I come.',
      '',
      '#### Acceptance Criteria',
      '',
      ...criteria.map((text, i) => `${i + 1}. ${text}`),
      '',
      '## Rules',
      '',
      '- The shop answers quickly.',
      '',
      more,
    ].join('\n');
  const feature = (markdown: string, featureRequirements = true) => runSpecChecks([{ kind: 'feature', markdown }], { featureRequirements });
  const GOOD = ['WHEN a customer reserves a free tool THEN THE shop SHALL show the number of the reservation within 2 seconds', 'IF the tool is out THEN THE shop SHALL refuse the reservation'];

  it('are checked as those of a spec, each at its line, and nothing else of the page is', () => {
    const { findings, analysis, traceability, languages } = feature(page(['WHEN a customer reserves a free tool THEN THE shop SHALL quickly confirm it', 'The tool is held for the customer, etc.']));
    expect(findings.map((f) => [f.file, f.line, f.code, f.criterionId])).toEqual([
      ['feature', 9, 'ANALYZE_MISSING_EDGE_CASE', undefined],
      ['feature', 15, 'ANALYZE_AMBIGUITY', 'AC-RT-001.1'],
      ['feature', 16, 'EARS_FORM', 'AC-RT-001.2'],
      ['feature', 16, 'ANALYZE_AMBIGUITY', 'AC-RT-001.2'],
    ]);
    // these three are of the documents of a spec
    expect([analysis, traceability, languages]).toEqual([null, null, []]);
  });

  it('say the same as in a spec', () => {
    const said = (kind: 'feature' | 'requirements', markdown: string) => runSpecChecks([{ kind, markdown }], { featureRequirements: true }).findings.filter((f) => f.source !== 'grammar').map((f) => [f.line, f.code, f.severity, f.message]);
    for (const criteria of [GOOD, ['WHEN x THEN THE shop SHALL be fast', 'WHEN x THEN THE shop SHALL be fast'], ['when a tool is out the shop shall say so'], ['THE shop SHALL <response>']]) {
      expect(said('feature', page(criteria))).toEqual(said('requirements', page(criteria)));
    }
  });

  it('nothing is said about good ones, nor about a page without any, nor while the option is not given', () => {
    expect(feature(page(GOOD)).findings).toEqual([]);
    expect(feature('# Tools\n').findings).toEqual([]);
    expect(feature('# Tools\n\n## Requirements\n\n- REQ-T-001: The shop answers quickly.\n').findings).toEqual([]);
    expect(feature(page(['The tool is held, etc.']), false).findings).toEqual([]);
    expect(runSpecChecks([{ kind: 'system_design', markdown: page(['The tool is held, etc.']) }], { featureRequirements: true }).findings).toEqual([]);
  });

  it('in German too, with the lines after a front matter', () => {
    const { findings } = feature('---\nlanguage: de\n---\n\n# Kasse\n\n## Anforderungen\n\n### REQ-KA-001: Zahlen\n\n**User Story:** Als Kunde möchte ich zahlen, damit ich fertig bin.\n\n#### Akzeptanzkriterien\n\n1. Die Kasse sollte schnell sein\n');
    expect(findings.filter((f) => f.line === 15).map((f) => f.file)).toContain('feature');
    expect(findings.every((f) => f.line >= 9)).toBe(true);
  });
});

describe('runSpecChecks on a bugfix document', () => {
  it('places each section issue on its heading, a missing section on line 1', () => {
    const md = ['# Bugfix', '', '## Current Behaviour', '', 'It crashes.', '', '## Expected Behaviour', '', '<what should happen>', ''].join('\n');
    const result = runSpecChecks([{ kind: 'bugfix', markdown: md }]);
    const bugfix = result.findings.filter((f) => f.source === 'bugfix');
    expect(bugfix.map((f) => [f.code, f.line])).toEqual([
      ['BUGFIX_MISSING', 1],
      ['BUGFIX_MISSING', 1],
      ['BUGFIX_NO_STEPS', 3],
      ['BUGFIX_EMPTY', 7],
    ]);
    expect(result.bugfix).toHaveLength(4);
  });
});

describe('runSpecChecks on product and steering documents', () => {
  const steering = (front: string, body = '# Rules\n\nUse Bun.\n') => `---\n${front}\n---\n${body}`;
  const codes = (markdown: string, kind: 'steering' | 'product' = 'steering') => runSpecChecks([{ kind, markdown }]).findings.map((f) => f.code);

  it('the starter documents check clean', () => {
    for (const doc of STARTER_PROJECT_DOCS) {
      expect({ name: doc.name, findings: runSpecChecks([{ kind: doc.kind, markdown: doc.markdown }]).findings }).toEqual({ name: doc.name, findings: [] });
    }
  });

  it('AC4: Auto without a description is a warning; a description clears it', () => {
    expect(codes(steering('inclusion: auto'))).toEqual(['SPEC_FRONT_MATTER_DESCRIPTION']);
    expect(codes(steering('inclusion: auto\ndescription: Database rules'))).toEqual([]);
    const finding = runSpecChecks([{ kind: 'steering', markdown: steering('inclusion: auto') }]).findings[0]!;
    expect(finding).toMatchObject({ severity: 'warning', line: 1, source: 'frontMatter', messageKey: 'specs.productDocs.checks.descriptionRequired' });
  });

  it('File match without patterns, and a name the desktop cannot use', () => {
    expect(codes(steering('inclusion: fileMatch'))).toEqual(['SPEC_FRONT_MATTER_PATTERNS']);
    expect(codes(steering('inclusion: fileMatch\nfileMatchPattern: "src/**/*.ts"'))).toEqual([]);
    expect(codes(steering('inclusion: manual\nname: rules.md'))).toEqual(['SPEC_FRONT_MATTER_NAME']);
  });

  it('C19: an inclusion that is none of the four modes (two values merged, a capital, empty) is a warning on its line', () => {
    // two people choosing Manual and Auto at once, one of them offline, can merge into this
    const merged = runSpecChecks([{ kind: 'steering', markdown: steering('owner: platform-team\ninclusion: manualuto\ndescription: API rules') }]).findings;
    expect(merged.map((f) => f.code)).toEqual(['SPEC_FRONT_MATTER_INCLUSION']);
    expect(merged[0]).toMatchObject({
      severity: 'warning',
      line: 3,
      source: 'frontMatter',
      messageKey: 'specs.productDocs.checks.unknownInclusion',
      values: { value: 'manualuto' },
      message: 'Inclusion "manualuto" is not always, fileMatch, manual or auto; coding agents read this document as always.',
    });
    expect(codes(steering('inclusion: Manual'))).toEqual(['SPEC_FRONT_MATTER_INCLUSION']);
    expect(runSpecChecks([{ kind: 'product', markdown: `﻿${steering('inclusion:')}` }]).findings.map((f) => [f.code, f.line, f.values])).toEqual([['SPEC_FRONT_MATTER_INCLUSION', 2, { value: '' }]]);
    expect(runSpecChecks([{ kind: 'steering', markdown: steering('inclusion: [manual, auto]') }]).findings[0]!.values).toEqual({ value: '["manual","auto"]' });
    // the value is cut to 100 characters
    expect(runSpecChecks([{ kind: 'steering', markdown: steering(`inclusion: ${'m'.repeat(500)}`) }]).findings[0]!.values).toEqual({ value: 'm'.repeat(100) });
    // the four modes, no inclusion at all, and front matter that is not YAML (its own warning) give none
    for (const front of ['inclusion: always', 'inclusion: manual', 'inclusion: auto\ndescription: x', 'inclusion: fileMatch\nfileMatchPattern: "*.ts"', 'owner: me']) expect(codes(steering(front))).toEqual([]);
    expect(codes(steering('inclusion: [manual'))).toEqual(['SPEC_FRONT_MATTER_INVALID']);
  });

  it('AC14: an alias chain and 20 KB of front matter are SPEC_FRONT_MATTER_COMPLEX, checked in well under 2 s', () => {
    const anchors = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]'];
    for (let i = 1; i < 10; i++) anchors.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(', ')}]`);
    const started = performance.now();
    expect(codes(steering(`inclusion: always\n${anchors.join('\n')}`))).toEqual(['SPEC_FRONT_MATTER_COMPLEX']);
    expect(codes(steering(`inclusion: always\nnotes: "${'x'.repeat(20 * 1024)}"`))).toEqual(['SPEC_FRONT_MATTER_COMPLEX']);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('front matter that is not YAML is read leniently and said so', () => {
    expect(codes(steering('inclusion: always\nfileMatchPattern: **/*.ts'))).toEqual(['SPEC_FRONT_MATTER_INVALID']);
  });

  it('an always or File match body over 16,000 characters is cut in a chat (SPEC_STEERING_CUT); Manual and Auto are not', () => {
    const body = `# Rules\n\n${'word '.repeat(4000)}\n`;
    const cut = runSpecChecks([{ kind: 'steering', markdown: steering('inclusion: always', body) }]);
    expect(cut.findings.map((f) => [f.code, f.line, f.values])).toEqual([['SPEC_STEERING_CUT', 4, { max: STEERING_FILE_MAX_CHARS, count: cut.frontMatter[0]!.promptChars }]]);
    expect(cut.frontMatter[0]!.promptChars).toBeGreaterThan(STEERING_FILE_MAX_CHARS);
    expect(codes(steering('inclusion: manual', body))).toEqual([]);
    expect(codes(steering('inclusion: auto\ndescription: Long rules', body))).toEqual([]);
    expect(codes(`# No front matter\n\n${'word '.repeat(4000)}\n`, 'product')).toEqual(['SPEC_STEERING_CUT']);
  });
});

describe('the credential check the caller gives', () => {
  it('becomes SPEC_SECRET on its line with the rule, never the value', () => {
    const secret = ['sk', 'live', 'abcdefghijklmnopqrstuvwx'].join('_');
    const md = `# Tech\n\nThe key is ${secret}.\n`;
    const result = runSpecChecks([{ kind: 'product', markdown: md }], {
      secrets: (text) => (text.includes(secret) ? [{ line: 3, rule: 'stripe', label: 'Stripe secret key' }] : []),
    });
    expect(result.findings).toEqual([
      expect.objectContaining({ code: 'SPEC_SECRET', source: 'secret', severity: 'warning', line: 3, values: { rule: 'Stripe secret key' } }),
    ]);
    expect(JSON.stringify(result)).not.toContain(secret);
  });
});

describe("the project's terms (DSI-4)", () => {
  const customer: Term = {
    id: 't1',
    term: 'customer',
    meaning: 'A company that buys from us.',
    allowed: [],
    avoid: ['client'],
    exceptions: ['HTTP client'],
    codeName: 'Customer',
    language: 'en',
  };
  const TEXT = '# Overview\n\nClients pay by card. The HTTP client retries.\n\n```\nclient.pay()\n```\n';

  it('hints at a word that is not to be used, with the agreed word in the same form', () => {
    const { findings } = runSpecChecks([{ kind: 'product', markdown: TEXT }], { terms: [customer] });
    expect(findings).toEqual([
      {
        code: 'SPEC_TERM',
        source: 'terms',
        severity: 'info',
        file: 'product',
        line: 3,
        message: 'Clients: this project says customer.',
        messageKey: 'specs.terms.checks.avoid',
        values: { found: 'Clients', term: 'customer' },
        column: 1,
        length: 7,
        replacement: 'Customers',
      },
    ]);
  });

  it('hints in every kind of document but a skill, and nowhere without a list', () => {
    const terms = (kind: Parameters<typeof runSpecChecks>[0][number]['kind'], list?: Term[]) =>
      runSpecChecks([{ kind, markdown: TEXT }], { terms: list }).findings.filter((f) => f.source === 'terms').length;
    for (const kind of ['requirements', 'design', 'tasks', 'bugfix', 'product', 'steering', 'system_design', 'feature'] as const) expect([kind, terms(kind, [customer])]).toEqual([kind, 1]);
    expect(terms('skill', [customer])).toBe(0);
    expect(terms('product')).toBe(0);
    expect(terms('product', [])).toBe(0);
  });

  it("hints where the document's own Terminology section gives a term another meaning", () => {
    const own = '# Overview\n\n## Terminology\n\n- **Customer**: A person who visits the shop.\n';
    const { findings } = runSpecChecks([{ kind: 'product', markdown: own }], { terms: [customer] });
    expect(findings).toEqual([
      expect.objectContaining({ code: 'SPEC_TERM_MEANING', severity: 'info', line: 5, messageKey: 'specs.terms.checks.meaning', values: { term: 'Customer', meaning: 'A company that buys from us.' } }),
    ]);
    expect(runSpecChecks([{ kind: 'product', markdown: own.replace('A person who visits the shop.', 'a company that buys from us') }], { terms: [customer] }).findings).toEqual([]);
  });
});
