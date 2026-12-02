/**
 * SPC-08 step 6: the template placeholders the checks report as `SPEC_PLACEHOLDER`, which neither EARS linter sees.
 */
import { describe, expect, it } from 'bun:test';
import { EARS_PATTERNS, lintEarsRequirements, parseRequirementsMd, renderEars } from '../ears.ts';
import { lintEars } from '../grammar/index.ts';
import { findTemplatePlaceholders, TEMPLATE_PLACEHOLDERS } from '../placeholders.ts';

const where = (markdown: string) => findTemplatePlaceholders(markdown).map((f) => [f.line, f.column, f.placeholder]);

describe('findTemplatePlaceholders', () => {
  it('finds the three placeholders of the Unwanted behaviour pattern, which neither EARS linter reports', () => {
    const criterion = renderEars('unwanted', {});
    expect(criterion).toBe('IF <unwanted condition> THEN THE <system> SHALL <response>');
    const md = `### Requirement 1: Sign in\n\n#### Acceptance Criteria\n\n1. WHEN a user signs in THEN THE system SHALL show the dashboard\n4. ${criterion}\n`;
    expect(lintEarsRequirements(parseRequirementsMd(md))).toEqual([]);
    expect(lintEars(criterion, 'acceptance')).toEqual([]);
    expect(where(md)).toEqual([
      [6, 7, '<unwanted condition>'],
      [6, 37, '<system>'],
      [6, 52, '<response>'],
    ]);
    expect(findTemplatePlaceholders(md).every((f) => f.code === 'SPEC_PLACEHOLDER' && f.severity === 'info')).toBe(true);
  });

  it('knows every placeholder of every EARS pattern and of the requirements template', () => {
    const inPatterns = new Set(EARS_PATTERNS.flatMap((p) => p.template.match(/<[^>]+>/g) ?? []));
    for (const placeholder of inPatterns) expect(TEMPLATE_PLACEHOLDERS as readonly string[]).toContain(placeholder);
    for (const p of EARS_PATTERNS) expect(findTemplatePlaceholders(p.template)).toHaveLength(p.template.match(/<[^>]+>/g)!.length);
    expect(where('**User Story:** As a <role>, I want <capability>, so that <benefit>')).toEqual([
      [1, 22, '<role>'],
      [1, 37, '<capability>'],
      [1, 59, '<benefit>'],
    ]);
    expect(where('### Requirement 1: <requirement title>')).toEqual([[1, 20, '<requirement title>']]);
  });

  it('leaves code spans, fenced code and other angle brackets alone', () => {
    const md = [
      'Use `<system>` in the template, or ``a `<trigger>` span``.', // code spans
      '```text',
      'WHEN <trigger> THEN THE <system> SHALL <response>',
      '```',
      '~~~~',
      '```',
      '<state>',
      '~~~~',
      'A <div>, a <T> and a <System> are text.',
      'After the fences: <state>',
    ].join('\n');
    expect(where(md)).toEqual([[10, 19, '<state>']]);
  });

  it('an unclosed fence hides the rest of the document; an unclosed code span does not', () => {
    expect(where('```\n<system>\n')).toEqual([]);
    expect(where('a ` b <system>')).toEqual([[1, 7, '<system>']]);
  });

  it('reads CRLF, a byte-order mark and an empty text', () => {
    expect(where('﻿line\r\nTHE <system> SHALL <response>\r\n')).toEqual([
      [2, 5, '<system>'],
      [2, 20, '<response>'],
    ]);
    expect(findTemplatePlaceholders('')).toEqual([]);
  });

  it('finds each of many placeholders on long lines in linear time', () => {
    const line = 'THE <system> SHALL <response> '.repeat(5000);
    const started = performance.now();
    expect(findTemplatePlaceholders(`${line}\n${'`'.repeat(3000)}`)).toHaveLength(10_000);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
