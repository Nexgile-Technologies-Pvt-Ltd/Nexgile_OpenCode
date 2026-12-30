/**
 * QAL-1: the hints of our own starting texts that the checks list beside the placeholders of a criterion.
 */
import { describe, expect, it } from 'bun:test';
import { runSpecChecks } from '../checks.ts';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { findTemplatePlaceholders } from '../placeholders.ts';
import { buildStarterDocument } from '../starter-documents.ts';
import { findStarterHints } from '../starter-hints.ts';

const hints = (markdown: string) => findStarterHints(markdown).map((f) => [f.line, f.column, f.placeholder]);

describe('findStarterHints', () => {
  it('finds every part of a design that is still to be written, and none that is', () => {
    const start = buildStarterDocument('design', 'Saved basket', undefined, 'feature', 'high-level');
    const all = hints(start);
    expect(all).toHaveLength(6);
    expect(all[0]![2]).toBe('<What is being built and the approach in a few sentences.>');
    const written = start.replace('<What is being built and the approach in a few sentences.>', 'The shop keeps one basket for each customer.');
    expect(hints(written)).toEqual(all.slice(1));
    // what asks whether a criterion is written does not see them
    expect(findTemplatePlaceholders(start)).toEqual([]);
  });

  it('in every language, and with the name of the feature in the hint', () => {
    for (const language of SPEC_LANGUAGES) {
      const design = buildStarterDocument('design', 'Saved basket', undefined, 'feature', 'high-level', undefined, { language });
      expect(hints(design).length, language).toBe(6);
    }
    expect(hints('<What Saved basket is, who it is for and why it is needed.>')).toHaveLength(1);
    expect(hints('<What is, who it is for and why it is needed.>')).toEqual([]);
  });

  it('leaves alone what is no hint of ours, what stands in code, and short words in brackets', () => {
    for (const text of ['<Any other sentence in brackets.>', '<div class="wide box">', '`<What is being built and the approach in a few sentences.>`', '```\n<Types, schemas, tables and their fields.>\n```', 'a <term> and <0>', '< 5 kg and > 3 m/s'])
      expect(hints(text), text).toEqual([]);
  });
});

describe('the checks', () => {
  it('list them where they stand, in the order of the text', () => {
    const { findings } = runSpecChecks([{ kind: 'design', markdown: buildStarterDocument('design', 'Saved basket', undefined, 'feature', 'high-level') }]);
    const left = findings.filter((f) => f.code === 'SPEC_PLACEHOLDER');
    expect(left).toHaveLength(6);
    expect(left.map((f) => f.line)).toEqual(left.map((f) => f.line).toSorted((a, b) => a - b));
    expect(left[0]).toMatchObject({ severity: 'info', file: 'design', messageKey: 'specs.productDocs.checks.placeholder', values: { placeholder: '<What is being built and the approach in a few sentences.>' } });
  });

  it('say in the words of the app that a task names a requirement or a task that is not there', () => {
    const { findings } = runSpecChecks([
      { kind: 'requirements', markdown: '# Requirements Document\n\n### Requirement 1: One basket\n\n#### Acceptance Criteria\n\n1. WHEN a customer signs in THEN THE shop SHALL show the basket\n' },
      { kind: 'tasks', markdown: '# Implementation Plan\n\n- [ ] 1. Put both baskets together\n  - _Requirements: 1.1, 2.1_\n- [ ] 2. Say it in the help\n  - _Requirements: 1.1_\n  - _Depends: 7_\n' },
    ]);
    expect(findings.filter((f) => f.severity === 'error').map((f) => [f.code, f.messageKey, f.values])).toEqual([
      ['SPEC102', 'specs.productDocs.checks.noSuchCriterion', { task: '1', id: '2.1' }],
      ['SPEC103', 'specs.productDocs.checks.noSuchTask', { task: '2', id: '7' }],
    ]);
  });
});
