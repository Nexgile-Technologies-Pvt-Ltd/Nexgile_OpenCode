import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { approvePhase, createWorkflowState } from '@nexgile/spec-model/flows';
import { checkSpecWriteGate, locateSpecDocument, readWorkflowState, writeWorkflowState } from '../workflow-store.ts';

describe('spec write gate', () => {
  let root: string;
  let specDir: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'spec-gate-'));
    specDir = join(root, '.nexgile', 'specs', 'sign-in');
    mkdirSync(specDir, { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('locates spec documents on any platform separator', () => {
    expect(locateSpecDocument('/p/.nexgile/specs/a/design.md')).toMatchObject({ specName: 'a', fileName: 'design.md' });
    expect(locateSpecDocument('C:\\p\\.nexgile\\specs\\a\\tasks.md')).toMatchObject({ specName: 'a', fileName: 'tasks.md' });
    expect(locateSpecDocument('/p/src/design.md')).toBeNull();
  });

  it('round-trips the state file', () => {
    expect(readWorkflowState(specDir)).toBeNull();
    const s = createWorkflowState('design-first', { designLevel: 'low-level' });
    writeWorkflowState(specDir, s);
    expect(readWorkflowState(specDir)).toEqual(s);
  });

  it('blocks writes past the current gate, for file tools and shell writes', () => {
    writeWorkflowState(specDir, createWorkflowState('requirements-first'));
    const design = join(specDir, 'design.md');
    expect(checkSpecWriteGate('Write', { file_path: join(specDir, 'requirements.md') }, root)).toEqual({ blocked: false });
    const blocked = checkSpecWriteGate('Write', { file_path: design }, root);
    expect(blocked.blocked).toBe(true);
    expect(blocked.blocked && blocked.reason).toContain('approve requirements.md');
    expect(checkSpecWriteGate('Edit', { file_path: '.nexgile/specs/sign-in/tasks.md' }, root).blocked).toBe(true);
    expect(checkSpecWriteGate('Bash', { command: 'cat > .nexgile/specs/sign-in/design.md <<EOF\nx\nEOF' }, root).blocked).toBe(true);
    expect(checkSpecWriteGate('Bash', { command: 'echo hi | tee -a ".nexgile/specs/sign-in/tasks.md"' }, root).blocked).toBe(true);
    expect(checkSpecWriteGate('Bash', { command: 'cat .nexgile/specs/sign-in/design.md' }, root).blocked).toBe(false);
    expect(checkSpecWriteGate('Read', { file_path: design }, root).blocked).toBe(false);
  });

  it('opens the next gate on approval and never gates specs without a workflow or Quick Specs', () => {
    writeWorkflowState(specDir, approvePhase(createWorkflowState('requirements-first'), 'requirements'));
    expect(checkSpecWriteGate('Write', { file_path: join(specDir, 'design.md') }, root).blocked).toBe(false);
    expect(checkSpecWriteGate('Write', { file_path: join(specDir, 'tasks.md') }, root).blocked).toBe(true);
    writeWorkflowState(specDir, createWorkflowState('quick'));
    expect(checkSpecWriteGate('Write', { file_path: join(specDir, 'tasks.md') }, root).blocked).toBe(false);
    rmSync(join(specDir, 'workflow.json'));
    expect(checkSpecWriteGate('Write', { file_path: join(specDir, 'tasks.md') }, root).blocked).toBe(false);
  });
});
