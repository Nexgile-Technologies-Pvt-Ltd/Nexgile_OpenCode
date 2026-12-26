/** SGN-6: the text of one requirement, cut out of its document and written for another. */
import { describe, expect, test } from 'bun:test';
import { parseRequirementsMd } from '../ears.ts';
import { placedAs, requirementTextOf, sameRequirement, SHARED_REQUIREMENT_MAX_CHARS, sharingProblem } from '../shared-requirements.ts';

const STABLE = `# Requirements: Security

## Requirements

### REQ-SEC-001: Password length

**User Story:** As a security officer, I want long passwords, so that they are hard to guess.

#### Acceptance Criteria

1. WHEN a person sets a password THE SYSTEM SHALL refuse one with fewer than 12 characters.
2. IF a password is refused THEN THE SYSTEM SHALL say why, as AC-SEC-001.1 asks.

See REQ-SEC-001 and REQ-SEC-0011, and \`REQ-SEC-002\`.

---

### REQ-SEC-002: Sign-in log

#### Acceptance Criteria

1. AC-SEC-002.1: WHEN a person signs in THE SYSTEM SHALL write an entry.
- AC-SEC-002.4: WHEN a person signs out THE SYSTEM SHALL write an entry.

## Behaviour and rules

- Nothing here belongs to a requirement.
`;

const text = (id: string, markdown = STABLE) => requirementTextOf(markdown, id)!;

describe('requirementTextOf', () => {
  test('a requirement is its heading and all under it, up to the next one of its level', () => {
    const one = text('REQ-SEC-001');
    expect({ id: one.id, title: one.title, level: one.level }).toEqual({ id: 'REQ-SEC-001', title: 'Password length', level: 3 });
    expect(one.markdown.startsWith('### REQ-SEC-001: Password length\n')).toBe(true);
    // the rule between two requirements and the blank lines around it are no part of either
    expect(one.markdown.endsWith('and `REQ-SEC-002`.\n')).toBe(true);
    expect(text('REQ-SEC-002').markdown).not.toContain('Behaviour and rules');
  });

  test('line endings are LF, in any case of the ID, and a heading without text under it is one line', () => {
    expect(text('req-sec-001', STABLE.replaceAll('\n', '\r\n')).markdown).toBe(text('REQ-SEC-001').markdown);
    expect(text('2', '## Requirement 1: A\n\n## Requirement 2: B').markdown).toBe('## Requirement 2: B\n');
  });

  test('what is no requirement is not one', () => {
    for (const id of ['REQ-SEC-009', 'AC-SEC-001.1', '#behaviour-and-rules', '']) expect(requirementTextOf(STABLE, id)).toBeNull();
    expect(requirementTextOf('', '1')).toBeNull();
  });
});

describe('sharingProblem', () => {
  const holding = (line: string) => `### Requirement 1: One\n\n${line}\n`;

  test('text can be shared, with links to the web and with code', () => {
    for (const line of ['Plain words.', '[RFC 9110](https://example.test/rfc)', '`![x](a.png)` in code', '```\n![x](a.png)\n#[[file:a.md]]\n```', '[rfc]: https://example.test/rfc "RFC"', 'Ask [us](mailto:help@example.test).', 'As [the standards](https://nexgile.example.test/o/acme/specs/standards) say.', '文字 🔐 نص'])
      expect([line, sharingProblem(holding(line), '1')]).toEqual([line, null]);
  });

  test('what a reader of another project cannot open keeps it from that', () => {
    for (const line of [
      '![Screen](/api/v1/orgs/x/attachments/y)',
      '![Screen][one]',
      '[Prototype](/api/v1/orgs/x/attachments/y){embed}',
      'As #[[file:docs/rules.md]] says.',
      'See [the design](./design.md).',
      'See [the design](<../a b/design.md>).',
      'See [above](#other).',
      '[one]: ./design.md',
      '<img src="a.png">',
      'See [the design](https://nexgile.example.test/o/acme/specs/PLAT/design/desk).',
      'See https://nexgile.example.test/o/acme/specs/PLAT.',
      '[one]: <https://nexgile.example.test/o/acme/specs/PLAT/s/desk#REQ-DSK-001> "Desk"',
      '[Prototype](https://nexgile.example.test/api/v1/orgs/x/attachments/y)',
    ])
      expect([line, sharingProblem(holding(line), '1')]).toEqual([line, 'not_only_text']);
  });

  test('an ID that is not there, or there twice, and a text that is too long', () => {
    expect(sharingProblem(STABLE, 'REQ-SEC-009')).toBe('not_found');
    expect(sharingProblem(STABLE, 'AC-SEC-001.1')).toBe('not_found');
    expect(sharingProblem('### Requirement 1: A\n\n### Requirement 1: B\n', '1')).toBe('repeated');
    const start = holding('').trimEnd().length + 3;
    expect(sharingProblem(holding('x'.repeat(SHARED_REQUIREMENT_MAX_CHARS - start)), '1')).toBeNull();
    expect(sharingProblem(holding('x'.repeat(SHARED_REQUIREMENT_MAX_CHARS - start + 1)), '1')).toBe('too_long');
  });
});

describe('placedAs', () => {
  test('under a number: its heading, its level, and what it says of itself', () => {
    const placed = placedAs(text('REQ-SEC-001'), { id: '7', level: 2, language: 'en' });
    expect(placed.split('\n')[0]).toBe('## Requirement 7: Password length');
    expect(placed).toContain('\n### Acceptance Criteria\n');
    expect(placed).toContain('as Requirement 7.1 asks');
    expect(placed).toContain('See Requirement 7 and REQ-SEC-0011, and `REQ-SEC-002`.');
    expect(parseRequirementsMd(placed).requirements[0]).toMatchObject({ id: '7', criteria: [{ id: '7.1' }, { id: '7.2' }] });
  });

  test('under a stable ID: the numbers that are written out change with it', () => {
    const placed = placedAs(text('REQ-SEC-002'), { id: 'REQ-SHOP-014', level: 4, language: 'en' });
    expect(placed).toContain('#### REQ-SHOP-014: Sign-in log\n');
    expect(placed).toContain('##### Acceptance Criteria\n');
    expect(placed).toContain('1. AC-SHOP-014.1: WHEN');
    expect(placed).toContain('- AC-SHOP-014.4: WHEN');
    // back in a document with numbers the list keeps its own
    const numbered = placedAs(text('REQ-SEC-002'), { id: '3', level: 3, language: 'en' });
    expect(numbered).toContain('\n1. WHEN a person signs in');
    expect(numbered).toContain('\n- 3.4: WHEN a person signs out');
  });

  test('from numbers to a stable ID, and the word of the language of the document', () => {
    const from = text('3', '### Requirement 3: Log\n\nRequirement 3 needs Requirement 31 and TLS 3.2.\n\n#### Acceptance Criteria\n\n3.1 THE SYSTEM SHALL log, see Requirement 3.2.\n3.2 THE SYSTEM SHALL keep it.\n');
    const placed = placedAs(from, { id: 'REQ-AUD-002', level: 3, language: 'en' });
    expect(placed).toContain('REQ-AUD-002 needs Requirement 31 and TLS 3.2.');
    expect(placed).toContain('\nAC-AUD-002.1 THE SYSTEM SHALL log, see AC-AUD-002.2.\nAC-AUD-002.2 THE');
    expect(placedAs(from, { id: '5', level: 3, language: 'de' }).split('\n')[0]).toBe('### Anforderung 5: Log');
    expect(placedAs(from, { id: '5', level: 3, language: 'fr' }).split('\n')[0]).toBe('### Exigence 5 : Log');
  });

  test('code stays as it is, and headings stay headings', () => {
    const from = text('1', '#### Requirement 1: Deep\n\n##### One\n\n###### Two\n\n```sh\n# Requirement 1\n```\n');
    expect(placedAs(from, { id: '2', level: 4, language: 'en' })).toContain('```sh\n# Requirement 1\n```');
    expect(placedAs({ ...from, level: 2 }, { id: '2', level: 4, language: 'en' })).toContain('\n###### One\n\n###### Two\n');
  });

  test('there and back is the same text', () => {
    for (const id of ['REQ-SEC-001', 'REQ-SEC-002']) {
      const there = placedAs(text(id), { id: 'REQ-X-001', level: 2, language: 'en' });
      expect(placedAs(text('REQ-X-001', there), { id, level: 3, language: 'en' })).toBe(text(id).markdown);
    }
  });
});

test('two texts are the same whatever ID, level and language their headings have', () => {
  const one = text('REQ-SEC-001');
  const there = text('5', placedAs(one, { id: '5', level: 2, language: 'de' }));
  expect(sameRequirement(one, there)).toBe(true);
  expect(sameRequirement(one, { ...there, markdown: there.markdown.replace('12', '14') })).toBe(false);
  expect(sameRequirement(one, { ...there, title: 'Password size' })).toBe(false);
});
