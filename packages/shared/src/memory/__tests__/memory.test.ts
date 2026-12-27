/**
 * Memory store, prompt guidance and session policy (issue #59: KR-104, KR-105, CW-44,
 * CW-45, CW-59, KR-106).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { resolveMemoryPolicy } from '@nexgile/session-tools-core';
import {
  appendProjectMemoryEntry,
  createProject,
  getProjectMemoryPath,
  updateProject,
} from '../../projects/storage.ts';
import {
  deleteProjectMemoryEntry,
  formatMemoryForAgent,
  formatProjectMemoryHeading,
  listGlobalMemoryEntries,
  listProjectMemoryEntries,
  parseProjectMemory,
} from '../store.ts';
import { formatMemoryPolicyChangeNotice, formatMemoryPolicyForPrompt } from '../prompt.ts';
import { resolveMemoryPolicyForSession, getSessionMemoryPolicy } from '../session-policy.ts';
import {
  registerSessionScopedToolCallbacks,
  unregisterSessionScopedToolCallbacks,
} from '../../agent/session-scoped-tool-callback-registry.ts';
import { formatProjectContextForPrompt } from '../../prompts/system.ts';
import { memoryWriteBlockedForSubagent } from '../subagent.ts';

const settings = { mode: 'learn' as const, includeSensitive: false };

let tempDir: string;
let workspaceRoot: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'memory-test-'));
  workspaceRoot = join(tempDir, 'workspace');
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

describe('project memory entries with types (KR-104)', () => {
  it('parses typed and untyped notes, with their time and author', () => {
    const at = new Date('2026-11-09T10:00:00.000Z');
    const content = [
      'Intro text written by hand.',
      '',
      `## ${formatProjectMemoryHeading(at, 'Explore login', 'decision')}`,
      '',
      'Use the staging account for login tests.',
      '',
      `## ${formatProjectMemoryHeading(at, 'Fix [CI]')}`,
      '',
      '```md',
      '## not a heading inside a fence',
      '```',
      '',
      '## Conventions',
      '',
      '- Tabs, not spaces.',
      '',
    ].join('\n');
    const entries = parseProjectMemory(content);
    expect(entries.map(e => e.type)).toEqual(['note', 'decision', 'note', 'note']);
    expect(entries[1]).toMatchObject({ source: 'Explore login', content: 'Use the staging account for login tests.', createdAt: at.getTime() });
    expect(entries[2]!.source).toBe('Fix (CI)');
    expect(entries[2]!.content).toContain('## not a heading inside a fence');
    expect(entries[3]).toMatchObject({ title: 'Conventions', content: '- Tabs, not spaces.' });
    expect(new Set(entries.map(e => e.id)).size).toBe(4);
  });

  it('deletes exactly one entry and keeps notes appended since', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'A', 'gotcha'), 'first');
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'B', 'fact'), 'second');
    const [first] = listProjectMemoryEntries(workspaceRoot, slug);
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'C'), 'third');

    expect(deleteProjectMemoryEntry(workspaceRoot, slug, first!.id)).toBe(true);
    const after = listProjectMemoryEntries(workspaceRoot, slug);
    expect(after.map(e => e.content)).toEqual(['second', 'third']);
    expect(after.map(e => e.type)).toEqual(['fact', 'note']);
    expect(readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8').startsWith('## ')).toBe(true);
    // Already gone: nothing else is removed.
    expect(deleteProjectMemoryEntry(workspaceRoot, slug, first!.id)).toBe(false);
    expect(listProjectMemoryEntries(workspaceRoot, slug)).toHaveLength(2);
  });
});

describe('global (account) memory entries (KR-104)', () => {
  it('lists profile fields and each note line', () => {
    const entries = listGlobalMemoryEntries({
      name: 'Ada', timezone: 'Europe/London', location: { city: 'London', country: 'UK' },
      notes: '- Prefers short answers\n\n- Works in TypeScript',
    });
    expect(entries.map(e => [e.type, e.content])).toEqual([
      ['profile', 'Ada'], ['profile', 'Europe/London'], ['profile', 'London, UK'],
      ['preference', 'Prefers short answers'], ['preference', 'Works in TypeScript'],
    ]);
    expect(entries[0]!.field).toBe('name');
  });

  it('deletes a profile field and a note line from preferences.json', () => {
    const configDir = join(tempDir, 'config');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, 'preferences.json'), JSON.stringify({ name: 'Ada', notes: '- Likes tea\n- Uses vim' }));
    const storeUrl = pathToFileURL(join(import.meta.dir, '..', 'store.ts')).href;
    const result = Bun.spawnSync([process.execPath, '--eval', `
      import { listGlobalMemoryEntries, deleteGlobalMemoryEntry } from '${storeUrl}';
      const tea = listGlobalMemoryEntries().find(e => e.content === 'Likes tea');
      console.log(JSON.stringify([deleteGlobalMemoryEntry(tea.id), deleteGlobalMemoryEntry('profile:name'), deleteGlobalMemoryEntry('profile:name')]));
    `], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' });
    expect(result.stderr.toString()).toBe('');
    expect(JSON.parse(result.stdout.toString())).toEqual([true, true, false]);
    const prefs = JSON.parse(readFileSync(join(configDir, 'preferences.json'), 'utf-8'));
    expect(prefs.name).toBeUndefined();
    expect(prefs.notes).toBe('- Uses vim');
  });
});

describe('memory_read text (KR-106)', () => {
  it('returns the project memory read-only for a sub-agent', () => {
    const project = createProject(workspaceRoot, { name: 'Acme' });
    appendProjectMemoryEntry(workspaceRoot, project.slug, 'h', 'The API needs a VPN.');
    const policy = resolveMemoryPolicy({ settings, readOnly: true, hasProject: true });
    const text = formatMemoryForAgent({ policy, workspaceRootPath: workspaceRoot, projectId: project.id, scope: 'project' });
    expect(text).toContain('Project memory: Acme');
    expect(text).toContain('The API needs a VPN.');
    expect(text).toContain('Read-only');
  });

  it('says memory is off when it is', () => {
    const policy = resolveMemoryPolicy({ settings, sessionMemoryEnabled: false, hasProject: false });
    expect(formatMemoryForAgent({ policy, workspaceRootPath: workspaceRoot })).toBe('Memory is off for this session.');
  });
});

describe('memory prompt guidance (KR-105, CW-45)', () => {
  it('tells the agent not to save sensitive topics unless allowed', () => {
    const off = formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings, hasProject: false }));
    expect(off).toContain('Never save sensitive personal topics');
    const on = formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings: { ...settings, includeSensitive: true }, hasProject: false }));
    expect(on).toContain('The user allows sensitive topics');
    expect(on).toContain('Never save secrets');
  });

  it('describes Use only, sub-agents and Off', () => {
    expect(formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings: { ...settings, mode: 'read' }, hasProject: false }))).toContain('"Use only"');
    expect(formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings, readOnly: true, hasProject: false }))).toContain('You are a sub-agent');
    expect(formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings, sessionMemoryEnabled: false, hasProject: false }))).toContain('Memory is turned off for this session');
  });

  it('makes "remember this" a task with an answer, in every mode', () => {
    // Asked in one message to remember a thing and to answer a question, a model answered the question and never said
    // that nothing was remembered: the chat was in a folder only, where there is no memory of the project
    const told = (input: Partial<Parameters<typeof resolveMemoryPolicy>[0]>) =>
      formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings, hasProject: true, ...input }));
    expect(told({})).toContain('save it, and say in your answer that it was saved');
    expect(told({})).not.toContain('in no workstream');
    expect(told({ hasProject: false })).toContain('This session is in no workstream');
    for (const closed of [{ settings: { ...settings, mode: 'off' as const } }, { sessionMemoryEnabled: false }, { settings: { ...settings, mode: 'read' as const } }, { readOnly: true }]) {
      expect(told(closed)).toContain('say in your answer that it was not saved and why');
      expect(told(closed)).not.toContain('save it, and say');
    }
  });

  it('names the page where the person writes the account memory, for a chat that cannot save it', () => {
    // The coordinator of a workstream has no tool for the account memory: it sent the person to the memory page, where
    // memories are only shown and deleted
    const told = (input: Partial<Parameters<typeof resolveMemoryPolicy>[0]>) =>
      formatMemoryPolicyForPrompt(resolveMemoryPolicy({ settings, hasProject: true, ...input }));
    expect(told({})).toContain('Settings > Preferences, under Notes');
    expect(told({ hasProject: false })).toContain('Settings > Preferences, under Notes');
    expect(told({ projectUsesAccountMemory: false })).not.toContain('Settings > Preferences');
    expect(told({ readOnly: true })).not.toContain('Settings > Preferences');
  });

  it('announces a mid-session change, and nothing when unchanged', () => {
    const learn = resolveMemoryPolicy({ settings, hasProject: true });
    const off = resolveMemoryPolicy({ settings, sessionMemoryEnabled: false, hasProject: true });
    expect(formatMemoryPolicyChangeNotice(learn, learn)).toBeNull();
    const notice = formatMemoryPolicyChangeNotice(learn, off)!;
    expect(notice).toContain('<memory_policy_update>');
    expect(notice).toContain('Disregard the <user_preferences> notes and <project_memory>');
  });

  it('leaves project memory out of the project block when memory is off, and marks it read-only in Use only', () => {
    const base = { name: 'Acme', assetsPath: '/a', assets: [], memoryPath: '/ws/MEMORY.md', memoryContent: 'secret sauce' };
    const off = formatProjectContextForPrompt({ ...base, memoryMode: 'off' });
    expect(off).not.toContain('secret sauce');
    expect(off).not.toContain('project_memory_append');
    expect(off).not.toContain('MEMORY.md');
    const read = formatProjectContextForPrompt({ ...base, memoryMode: 'read' });
    expect(read).toContain('secret sauce');
    expect(read).toContain('read-only');
    expect(read).not.toContain('project_memory_append');
    expect(formatProjectContextForPrompt(base)).toContain('project_memory_append');
  });
});

describe('session memory policy (CW-44, CW-59, KR-106)', () => {
  it('applies the project "Use account memory" switch', () => {
    const project = createProject(workspaceRoot, { name: 'Private' });
    expect(resolveMemoryPolicyForSession(workspaceRoot, { projectId: project.id }).accountMemory).toBe(true);
    updateProject(workspaceRoot, project.slug, { useAccountMemory: false });
    const policy = resolveMemoryPolicyForSession(workspaceRoot, { projectId: project.id });
    expect(policy.accountMemory).toBe(false);
    expect(policy.projectMemory).toBe(true);
  });

  it('applies the session switch and sub-agent read-only flag', () => {
    expect(resolveMemoryPolicyForSession(workspaceRoot, { memoryEnabled: false }).mode).toBe('off');
    expect(resolveMemoryPolicyForSession(workspaceRoot, { memoryReadOnly: true }).mode).toBe('read');
  });

  it('prefers the live policy SessionManager registers', () => {
    const live = resolveMemoryPolicy({ settings, sessionMemoryEnabled: false, hasProject: false });
    registerSessionScopedToolCallbacks('mem-session', { getMemoryPolicyFn: () => live });
    try {
      expect(getSessionMemoryPolicy('mem-session', workspaceRoot, {}).mode).toBe('off');
    } finally {
      unregisterSessionScopedToolCallbacks('mem-session');
    }
    expect(getSessionMemoryPolicy('mem-session', workspaceRoot, {}).mode).not.toBe('off');
  });
});

describe('Claude Agent-tool sub-agents (KR-106)', () => {
  it('may read memory but not write it', () => {
    expect(memoryWriteBlockedForSubagent('mcp__session__project_memory_append', 'agent-1')).toContain('cannot change it');
    expect(memoryWriteBlockedForSubagent('mcp__session__update_user_preferences', 'agent-1')).not.toBeNull();
    expect(memoryWriteBlockedForSubagent('mcp__session__memory_read', 'agent-1')).toBeNull();
    // The main thread (no agent_id) is governed by the session's own memory policy.
    expect(memoryWriteBlockedForSubagent('mcp__session__project_memory_append', undefined)).toBeNull();
  });
});
