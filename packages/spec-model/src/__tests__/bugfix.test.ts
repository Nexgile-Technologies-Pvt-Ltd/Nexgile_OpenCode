import { describe, expect, it } from 'bun:test';
import { buildBugfixTasksTemplate, buildBugfixTemplate, parseBugfixMd, validateBugfixMd } from '../bugfix.ts';

describe('bugfix.md', () => {
  it('template has the four sections and is flagged as unfinished', () => {
    const md = buildBugfixTemplate({ title: 'Crash on empty upload', report: 'The app crashes when I upload an empty file.' });
    const doc = parseBugfixMd(md);
    expect(doc.title).toBe('Bugfix Document: Crash on empty upload');
    expect(Object.keys(doc.sections).sort()).toEqual(['current', 'expected', 'rootCause', 'unchanged']);
    expect(md).toContain('## Summary\n\nThe app crashes when I upload an empty file.');
    const issues = validateBugfixMd(doc);
    expect(issues.filter((i) => i.severity === 'error').map((i) => i.section).sort()).toEqual(['current', 'expected', 'rootCause', 'unchanged']);
  });

  it('accepts a complete bugfix.md', () => {
    const md = `# Bugfix: Crash on empty upload

## Current Behavior

1. Open Uploads
2. Drop a 0-byte file

The app throws "Cannot read properties of undefined".

## Expected Behavior

1. WHEN the user drops a 0-byte file THEN THE system SHALL reject it with "File is empty"

## Unchanged Behavior

Non-empty files upload as before.

## Root Cause

\`readChunk()\` in upload.ts assumes at least one chunk.
`;
    const doc = parseBugfixMd(md);
    expect(doc.reproductionSteps).toEqual(['Open Uploads', 'Drop a 0-byte file']);
    expect(doc.expectedCriteria).toHaveLength(1);
    expect(validateBugfixMd(doc)).toEqual([]);
  });

  it('reports missing sections and missing steps', () => {
    const issues = validateBugfixMd('# Bug\n\n## Actual behaviour\n\nIt breaks.\n\n## Expected behavior\n\nIt works.\n');
    expect(issues.map((i) => `${i.section}:${i.severity}`)).toEqual([
      'unchanged:error',
      'rootCause:error',
      'current:warning',
      'expected:warning',
    ]);
  });

  it('bug tasks template runs the fix and the guard tests in parallel', () => {
    const deps = buildBugfixTasksTemplate().split('\n').filter(l => l.includes('_Depends:')).map(l => l.trim());
    expect(deps).toEqual(['- _Depends: 1_', '- _Depends: 1_', '- _Depends: 2, 3_']);
  });
});
