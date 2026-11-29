/**
 * FND-06: a record of where the two EARS linters agree and disagree. `lintEarsRequirements`
 * (`ears.ts`) drives the desktop EARS panel, `analyze.ts` and the #spec context; `lintEars`
 * (`grammar/spec/ears.ts`, codes EARS001 to EARS006) runs inside `lintSpec`, which the agent's
 * checkpoint gates on. They agree on 2 of these 7 criteria (measured on cc05c931). A change to
 * either linter that alters a row fails here and has to update the table on purpose. Which one is
 * the reference is an open question for the owner (FND-06 closing comment); until it is
 * answered, SPC-08 shows both linters' findings.
 */
import { describe, expect, it } from 'bun:test';
import { lintEarsRequirements, parseRequirementsMd, type EarsLintIssue } from '../ears.ts';
import { lintEars } from '../grammar/index.ts';

interface Row {
  criterion: string;
  /** Severities `lintEarsRequirements` reports for the criterion. */
  requirementsLinter: Array<EarsLintIssue['severity']>;
  /** Codes `lintEars` reports for it as an acceptance criterion. */
  grammarLinter: string[];
}

const TABLE: Row[] = [
  { criterion: 'WHEN a user submits the form THE SYSTEM SHALL save it', requirementsLinter: [], grammarLinter: [] },
  { criterion: 'When mute is selected, the laptop shall suppress all audio output', requirementsLinter: ['warning'], grammarLinter: [] },
  { criterion: 'WHEN a user submits the form THE SYSTEM SHALL respond fast', requirementsLinter: [], grammarLinter: ['EARS005'] },
  { criterion: 'WHEN a user submits the form THE SYSTEM SHALL save it and SHALL notify the owner', requirementsLinter: [], grammarLinter: ['EARS002'] },
  { criterion: 'The system should save the form', requirementsLinter: ['error'], grammarLinter: ['EARS001'] },
  { criterion: 'IF the network fails THE SYSTEM SHALL retry', requirementsLinter: [], grammarLinter: ['EARS003'] },
  { criterion: 'THE SYSTEM SHALL save it WHEN the user submits', requirementsLinter: [], grammarLinter: ['EARS004'] },
];

function requirementsFindings(criterion: string): Array<EarsLintIssue['severity']> {
  const md = `# Requirements Document\n\n### Requirement 1: Form\n\n#### Acceptance Criteria\n\n1. ${criterion}\n`;
  const parsed = parseRequirementsMd(md);
  expect(parsed.requirements[0]!.criteria.map(c => c.text)).toEqual([criterion]);
  return lintEarsRequirements(parsed).map(issue => issue.severity);
}

describe('the two EARS linters, side by side', () => {
  for (const row of TABLE) {
    it(`"${row.criterion}"`, () => {
      expect(requirementsFindings(row.criterion)).toEqual(row.requirementsLinter);
      expect(lintEars(row.criterion, 'acceptance').map((f): string => f.code)).toEqual(row.grammarLinter);
    });
  }

  it('agree on exactly 2 of the 7 criteria', () => {
    const bothClean = TABLE.filter(row => row.requirementsLinter.length === 0 && row.grammarLinter.length === 0);
    const bothFlag = TABLE.filter(row => row.requirementsLinter.length > 0 && row.grammarLinter.length > 0);
    // Both pass the first criterion; both flag "should" (one as an error, one as EARS001)
    expect(bothClean.length + bothFlag.length).toBe(2);
  });
});
