import { describe, expect, it } from 'bun:test';
import { analyzeRequirements, buildAnalyzeRequirementsPrompt, formatRequirementsAnalysis } from '../analyze.ts';
import { builtInTemplate } from '../templates.ts';

const DOC = `# Requirements Document: Uploads

## Introduction

Users upload files to share them.

## Requirements

### Requirement 1: Upload a file

**User Story:** As a user, I want to upload a file, so that I can share it

#### Acceptance Criteria

1. WHEN the user drops a file THEN THE system SHALL upload it within 2 seconds
2. WHEN the user drops a file THEN THE system SHALL upload it within 5 seconds
3. The upload should be fast
4. WHEN the upload finishes THEN THE system SHALL show the file in the list

### Requirement 2: Delete

#### Acceptance Criteria

1. WHEN the owner clicks delete THEN THE app SHALL remove the file
2. WHEN the owner clicks delete THEN THE app SHALL NOT remove the file
`;

describe('analyzeRequirements', () => {
  const a = analyzeRequirements(DOC);
  const msgs = a.findings.map((f) => `${f.category}|${f.criterionId ?? f.requirementId ?? ''}|${f.message}`);

  it('counts requirements and criteria', () => {
    expect(a.requirementCount).toBe(2);
    expect(a.criterionCount).toBe(6);
    expect(a.earsCount).toBe(5);
  });

  it('finds inconsistencies', () => {
    expect(msgs.some((m) => m.startsWith('inconsistency|1.2|') && m.includes('different limits'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('inconsistency|2.2|') && m.includes('contradict'))).toBe(true);
    expect(msgs.some((m) => m.includes('name the system in 2 different ways'))).toBe(true);
  });

  it('finds ambiguities and EARS problems', () => {
    expect(msgs.some((m) => m.startsWith('ambiguity|1.3|') && m.includes('"fast"'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('ears|1.3|'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('structure|2|') && m.includes('no user story'))).toBe(true);
  });

  // A todo-list spec was told "Criterion 1.1 uses the vague term \"todo\"" for every criterion
  it('flags a TODO placeholder, not the word "todo" of a todo-list feature', () => {
    const todoApp = analyzeRequirements([
      '### Requirement 1: Add todos',
      '**User Story:** As a user, I want to add todos, so that I remember tasks.',
      '#### Acceptance Criteria',
      '1. WHEN the user adds a todo with a title THEN THE module SHALL store it as not done',
      '2. WHEN the user exports the list THEN THE module SHALL write TODO',
    ].join('\n'));
    const vague = todoApp.findings.filter((f) => f.category === 'ambiguity').map((f) => `${f.criterionId}|${f.message}`);
    expect(vague.some((m) => m.startsWith('1.1|'))).toBe(false);
    expect(vague.some((m) => m.startsWith('1.2|') && m.includes('"TODO"'))).toBe(true);
  });

  it('finds missing edge cases', () => {
    expect(msgs.some((m) => m.startsWith('missing-edge-case|1|') && m.includes('failure or timeout'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('missing-edge-case|1|') && m.includes('empty state'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('missing-edge-case|2|') && m.includes('without permission'))).toBe(true);
  });

  it('takes nothing from the words of a template that nobody filled in', () => {
    const template = builtInTemplate('spec-requirements');
    expect(template).toContain('As a <role>');
    const edgeCases = (markdown: string) => analyzeRequirements(markdown).findings.filter((f) => f.category === 'missing-edge-case').map((f) => f.message);
    expect(edgeCases(template)).toEqual([]);
    expect(edgeCases(template.replaceAll('<role>', 'administrator'))).toContainEqual(expect.stringContaining('access rights'));
  });

  it('sorts errors first and numbers findings', () => {
    expect(a.findings[0]!.severity).toBe('error');
    expect(a.findings.map((f) => f.id)).toEqual(a.findings.map((_, i) => `F${i + 1}`));
    expect(a.counts.inconsistency).toBeGreaterThanOrEqual(3);
  });

  it('is clean for a good document', () => {
    const good = analyzeRequirements(`# Requirements Document: Notes

## Introduction

Personal notes.

## Requirements

### Requirement 1: Save a note

**User Story:** As a writer, I want to save a note, so that I keep it

#### Acceptance Criteria

1. WHEN the writer presses Save THEN THE system SHALL store the note on disk within 500 ms
2. IF writing to disk fails THEN THE system SHALL show a retry button that keeps the note in memory
`);
    expect(good.findings).toEqual([]);
    expect(formatRequirementsAnalysis(good)).toContain('No problems found.');
  });

  it('reports an empty document', () => {
    expect(analyzeRequirements('').findings.some((f) => f.message.startsWith('No requirements found'))).toBe(true);
  });

  it('builds the agent prompt with the findings', () => {
    const p = buildAnalyzeRequirementsPrompt({ specName: 'uploads', requirementsPath: '.nexgile/specs/uploads/requirements.md', analysis: a });
    expect(p).toContain('Missing edge cases');
    expect(p).toContain('Do not edit requirements.md yet');
    expect(p).toContain('different limits');
  });
});
