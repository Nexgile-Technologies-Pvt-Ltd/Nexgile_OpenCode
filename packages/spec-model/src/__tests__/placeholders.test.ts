/**
 * SPC-08 step 6: the template placeholders the checks report as `SPEC_PLACEHOLDER`, which neither EARS linter sees.
 */
import { describe, expect, it } from 'bun:test';
import { EARS_PATTERNS, lintEarsRequirements, parseRequirementsMd, renderEars } from '../ears.ts';
import { lintEars } from '../grammar/index.ts';
import { findTemplatePlaceholders, hasPlaceholder, TEMPLATE_PLACEHOLDERS } from '../placeholders.ts';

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

describe('hasPlaceholder', () => {
  it('finds the words of a template and of a team\'s own', () => {
    for (const text of ['WHEN <trigger> THEN THE shop SHALL pay', 'THE <system name> SHALL answer in <number of ms>', 'WENN <Auslöser> DANN', 'the <input> is empty', '`a` <b2b partner>']) expect([text, hasPlaceholder(text)]).toEqual([text, true]);
  });

  it('a comparison, formatting, an address, a link and code are none', () => {
    for (const text of [
      'IF the load is < 5 kg and the wind is > 3 m/s THEN THE dome SHALL open',
      'a<5 and b>3',
      'THE shop SHALL show <b>Sold</b><br/> and <a href="https://a.test/x">more</a>, 5 m<sup>2</sup>',
      'see <https://a.test/b?c=1> or <desk@a.test>',
      'THE shop SHALL refuse `<script>` and `a <b c>`',
      'a \\<word> as typed',
      '',
    ]) expect([text, hasPlaceholder(text)]).toEqual([text, false]);
  });

  it('a part of a message that is quoted is none, also where the sentence says what it is', () => {
    for (const text of [
      'THE service SHALL write "Certificate ending soon: <base station>, serial <serial number>, ends <date and time> UTC"',
      'THE service SHALL write "Ending soon: <base station>", where <base station> is the common name of the certificate',
      'THE shop SHALL show “Order <number> is on its way”', 'DAS System SOLL „Guten Tag, <Name>“ zeigen', 'LE service DOIT afficher « Bonjour <nom> »',
    ]) expect([text, hasPlaceholder(text)]).toEqual([text, false])
  })

  it('a quoted text that is still to be written is one, and so is a part of the templates beside a message', () => {
    for (const text of [
      'THE shop SHALL show "<message>"', 'THE shop SHALL show "<message>: <reason>"', 'THE shop SHALL show "Sorry: <response>"',
      'WHEN <trigger> THEN THE shop SHALL show "Order <number> sent"', 'THE shop SHALL show "Hello" to <who>',
    ]) expect([text, hasPlaceholder(text)]).toEqual([text, true])
  })
});
