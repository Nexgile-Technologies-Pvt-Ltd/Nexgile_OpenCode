import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BUILTIN_AGENTS, getBuiltinAgent, isBuiltinAgentId, normalizeAgentId } from '../builtin.ts';
import { getAgentPromptSection, getAgentSwitchNotice } from '../prompt.ts';
import { getSystemPrompt } from '../../prompts/system.ts';
import { ensureConfigDir } from '../../config/storage/config-file.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-agents-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('built-in agents (KR-27)', () => {
  it('has Default, Spec and Bug Fix', () => {
    expect(BUILTIN_AGENTS.map(a => a.id)).toEqual(['default', 'spec', 'bugfix', 'quick-spec']);
    expect(getBuiltinAgent('quick-spec')?.name).toBe('Quick Spec');
    expect(getBuiltinAgent('bugfix')?.name).toBe('Bug Fix');
    expect(getBuiltinAgent('spec')?.name).toBe('Spec');
    expect(isBuiltinAgentId('spec')).toBe(true);
    expect(isBuiltinAgentId('nope')).toBe(false);
  });

  it('stores the default agent as undefined', () => {
    expect(normalizeAgentId('default')).toBeUndefined();
    expect(normalizeAgentId(null)).toBeUndefined();
    expect(normalizeAgentId(' spec ')).toBe('spec');
  });
});

describe('agent prompt sections', () => {
  it('the Spec agent teaches the workflow at the absolute specs path of the project root', () => {
    const ws = tmp();
    const wd = tmp();
    const section = getAgentPromptSection('spec', { workspaceRootPath: ws, workingDirectory: wd });
    expect(section).toContain('<spec_agent>');
    expect(section).toContain(join(wd, '.nexgile', 'specs'));
    expect(section).toContain('requirements.md');
    expect(section).toContain('bugfix.md');
    expect(section).toContain('Unchanged Behaviour');
    expect(section).toContain('tasks.md');
    // No working directory: the workspace folder is the project root
    expect(getAgentPromptSection('spec', { workspaceRootPath: ws })).toContain(join(ws, '.nexgile', 'specs'));
  });

  it('the default agent adds nothing', () => {
    expect(getAgentPromptSection(undefined, { workspaceRootPath: tmp() })).toBe('');
    expect(getAgentPromptSection('default', { workspaceRootPath: tmp() })).toBe('');
  });

  it('is appended to the system prompt only for the Spec agent (both backends build it here)', () => {
    ensureConfigDir();
    const ws = tmp();
    expect(getSystemPrompt(undefined, undefined, ws, ws)).not.toContain('<spec_agent>');
    const prompt = getSystemPrompt(undefined, undefined, ws, ws, undefined, undefined, undefined, undefined, undefined, undefined, 'spec');
    expect(prompt).toContain('<spec_agent>');
    expect(prompt).toContain(join(ws, '.nexgile', 'specs'));
    // Unknown (custom) agent ids add nothing here
    expect(getSystemPrompt(undefined, undefined, ws, ws, undefined, undefined, undefined, undefined, undefined, undefined, 'my-custom')).not.toContain('<spec_agent>');
  });

  it('switch notices carry the new agent instructions or revoke them', () => {
    const ws = tmp();
    expect(getAgentSwitchNotice('spec', { workspaceRootPath: ws })).toContain('<spec_agent>');
    const back = getAgentSwitchNotice(undefined, { workspaceRootPath: ws });
    expect(back).toContain('agent="default"');
    expect(back).not.toContain('<spec_agent>');
    expect(getAgentSwitchNotice('my-custom', { workspaceRootPath: ws })).toContain('agent="my-custom"');
  });
});

describe('Bug Fix agent (E5-5)', () => {
  it('has its own prompt section with the bugfix.md sections', () => {
    const section = getAgentPromptSection('bugfix', { workspaceRootPath: '/tmp/nexgile-ws-none' });
    expect(section).toContain('<bugfix_agent>');
    for (const heading of ['## Current Behaviour', '## Expected Behaviour', '## Unchanged Behaviour', '## Root Cause']) expect(section).toContain(heading);
    expect(section).toContain('Do not change the code until the user approves the spec');
    expect(getAgentSwitchNotice('bugfix', { workspaceRootPath: '/tmp/nexgile-ws-none' })).toContain('switched this session to the Bug Fix agent');
  });
});

describe('Quick Spec agent (E5-6, KR-72)', () => {
  it('writes the whole spec in one pass, without approval steps', () => {
    const section = getAgentPromptSection('quick-spec', { workspaceRootPath: '/tmp/nexgile-ws-none' });
    expect(section).toContain('<quick_spec_agent>');
    expect(section).toContain('without stopping for approval');
    expect(section).toContain('EARS');
    expect(section).toContain('_Depends: N_');
  });
});
