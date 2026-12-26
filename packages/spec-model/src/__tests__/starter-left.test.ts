/** What has nothing to approve yet (dev172, #1120): the empty template of a spec could be approved, document by document. */
import { describe, expect, it } from 'bun:test';
import { buildStarterDocument } from '../starter-documents.ts';
import { isStarterLeft } from '../starter-left.ts';
import type { SpecDocKind, SpecType } from '../types.ts';

const start = (kind: SpecDocKind, type: SpecType = 'feature', designLevel?: 'high-level' | 'low-level') =>
  buildStarterDocument(kind, 'Shift report line', 'One line per shift.', type, designLevel);

describe('isStarterLeft', () => {
  it('every starter document, whatever the spec is for', () => {
    for (const kind of ['requirements', 'design', 'tasks'] as const) expect({ kind, left: isStarterLeft(kind, start(kind), { type: 'feature' }) }).toEqual({ kind, left: true });
    for (const kind of ['bugfix', 'design'] as const) expect({ kind, left: isStarterLeft(kind, start(kind, 'bugfix'), { type: 'bugfix' }) }).toEqual({ kind, left: true });
    for (const designLevel of ['high-level', 'low-level'] as const) expect(isStarterLeft('design', start('design', 'feature', designLevel), { type: 'feature', designLevel })).toBe(true);
    expect(isStarterLeft('requirements', '', { type: 'feature' })).toBe(true);
    // reproduce, fix, guard: a plan that needs no change
    expect(isStarterLeft('tasks', start('tasks', 'bugfix'), { type: 'bugfix' })).toBe(false);
  });

  it('one blank that is left over is enough, and none is', () => {
    const written = '# Shift report line\n\n## Requirements\n\n### Requirement 1: Print\n\n#### Acceptance Criteria\n\n1. WHEN a shift ends THEN THE printer SHALL print one line.\n';
    expect(isStarterLeft('requirements', written, { type: 'feature' })).toBe(false);
    expect(isStarterLeft('requirements', `${written}2. WHILE <state> THE printer SHALL wait.\n`, { type: 'feature' })).toBe(true);
    const bug = '# Bug Report: Two lines\n\n## Summary\n\nThe shift prints two lines.\n';
    expect(isStarterLeft('bugfix', bug, { type: 'bugfix' })).toBe(false);
    expect(isStarterLeft('bugfix', `${bug}\n## Current Behaviour\n\n1. <What is done in this step>\n`, { type: 'bugfix' })).toBe(true);
  });

  it('a type, a tag, a quoted blank and a part of a message are text', () => {
    const design = '# Design: Shift report line\n\n## Overview\n\nA `Map<String, Line>` and a <b>bold</b> word, `<system>` and "Shift <number> ended".\n';
    expect(isStarterLeft('design', design, { type: 'feature' })).toBe(false);
  });
});
