/** DPH-3: the requirements of a page as the list of cases goes through them, from requirements documents and feature documents. */
import { describe, expect, test } from 'bun:test';
import { CASED_DOCUMENT_KINDS, casedRequirementsOf, hasCases, wordsOfRequirement } from '../cased-requirements.ts';
import { sourceAnchorsOf } from '../source-anchors.ts';

const TWO = `# Requirements: Invoices

## Introduction

As a reader, I skip this.

## Requirements

### Requirement 1: Approve an invoice

**User Story:** As an approver, I want to approve an invoice, so that it is paid.

#### Acceptance Criteria

1. WHEN I press **Approve** THE SYSTEM SHALL set the invoice to approved.
2. IF I have no right THEN THE SYSTEM SHALL say who has it.

### Requirement 2: See what waits

Only a sentence so far.
`;

describe('casedRequirementsOf', () => {
  test('gives each requirement its title, line, story and criteria', () => {
    expect(casedRequirementsOf(TWO, 'requirements')).toEqual([
      {
        anchor: '1',
        title: 'Approve an invoice',
        line: 9,
        story: '**User Story:** As an approver, I want to approve an invoice, so that it is paid.',
        criteria: [
          { anchor: '1.1', text: 'WHEN I press **Approve** THE SYSTEM SHALL set the invoice to approved.' },
          { anchor: '1.2', text: 'IF I have no right THEN THE SYSTEM SHALL say who has it.' },
        ],
      },
      { anchor: '2', title: 'See what waits', line: 18, story: 'Only a sentence so far.', criteria: [] },
    ]);
  });

  test('takes anchors that were read already, and gives the same', () => {
    expect(casedRequirementsOf(TWO, 'requirements', sourceAnchorsOf(TWO, 'requirements'))).toEqual(casedRequirementsOf(TWO, 'requirements'));
  });

  test('the rules of a feature document are requirements too', () => {
    const feature = '# Invoices\n\n## Rules\n\n- RULE-INV-001: An invoice over 500 euros needs two approvals.\n- RULE-INV-002: A paid invoice is never changed.\n';
    expect(casedRequirementsOf(feature, 'feature').map((r) => [r.anchor, r.title, r.criteria.length])).toEqual(
      sourceAnchorsOf(feature, 'feature').filter((a) => a.kind === 'requirement').map((a) => [a.id, a.text, 0]),
    );
  });

  test('nothing for a page without requirements, for an empty one and for another kind of document', () => {
    expect(casedRequirementsOf('', 'requirements')).toEqual([]);
    expect(casedRequirementsOf('# Requirements\n\nWords.\n', 'requirements')).toEqual([]);
    for (const kind of ['design', 'tasks', 'bugfix', 'steering', 'contract', 'product']) expect([kind, hasCases(kind), casedRequirementsOf(TWO, kind)]).toEqual([kind, false, []]);
    expect(CASED_DOCUMENT_KINDS.every(hasCases)).toBe(true);
  });
});

describe('wordsOfRequirement', () => {
  const [approve] = casedRequirementsOf(TWO, 'requirements');
  const after = (change: (text: string) => string) => wordsOfRequirement(casedRequirementsOf(change(TWO), 'requirements')[0]!);

  test('stays the same while only marks, spaces and numbers of criteria change', () => {
    expect(after((t) => t.replace('**Approve**', '`Approve`').replace('2. IF', '7. IF').replace('press ', 'press  '))).toBe(wordsOfRequirement(approve!));
  });
  test('is another one when a word, a value, the story or a criterion changes', () => {
    for (const change of [(t: string) => t.replace('to approved', 'to paid'), (t: string) => t.replace('Approve an invoice', 'Approve two invoices'), (t: string) => t.replace('so that it is paid', 'so that nobody waits'), (t: string) => t.replace(/2\. IF.*\n/, '')]) {
      expect(after(change)).not.toBe(wordsOfRequirement(approve!));
    }
  });
});
