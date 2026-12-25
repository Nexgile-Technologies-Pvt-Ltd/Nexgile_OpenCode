/**
 * Memory section on the project page (PRJ-03, issue #205): edit and clear a project's
 * memory, the "Use account memory" switch, and project isolation.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { resolveMemoryPolicy } from '@nexgile/session-tools-core';
import {
  appendProjectMemoryEntry,
  buildProjectPromptContext,
  createProject,
  getProjectMemoryPath,
  loadProject,
  updateProject,
} from '../../projects/storage.ts';
import {
  clearProjectMemory,
  clearProjectMemoryById,
  deleteMemoryEntry,
  formatMemoryForAgent,
  formatProjectMemoryHeading,
  getProjectMemoryView,
  listProjectMemoryEntries,
  parseProjectMemory,
  updateMemoryEntry,
  updateProjectMemoryEntry,
  USER_MEMORY_WRITER,
} from '../store.ts';
import { resolveMemoryPolicyForSession } from '../session-policy.ts';
import { formatProjectContextForPrompt } from '../../prompts/system.ts';

let tempDir: string;
let workspaceRoot: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-memory-page-'));
  workspaceRoot = join(tempDir, 'workspace');
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

/** The project block a new session in `slug` gets in its system prompt. */
function nextSessionPrompt(slug: string): string {
  const project = loadProject(workspaceRoot, slug)!;
  return formatProjectContextForPrompt(buildProjectPromptContext(workspaceRoot, project, 'learn'));
}

describe('editing a project memory entry', () => {
  it('changes what the next session receives and records the user as the writer', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date('2026-11-09T10:00:00Z'), 'Explore login', 'decision'), 'Use the staging account.');
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date('2026-11-09T11:00:00Z'), 'Fix CI', 'gotcha'), 'The consent page needs a JS click.');
    expect(nextSessionPrompt(slug)).toContain('Use the staging account.');

    const [first] = listProjectMemoryEntries(workspaceRoot, slug);
    expect(first).toMatchObject({ writtenBy: 'session', source: 'Explore login' });
    // A session appends while the page is open: the edit keeps that note.
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'Late'), 'Appended meanwhile.');

    const at = new Date('2026-11-10T12:00:00Z');
    const updated = updateProjectMemoryEntry(workspaceRoot, slug, first!.id, '  Use the production-like staging account.\r\n', at);
    expect(updated).toMatchObject({
      type: 'decision',
      content: 'Use the production-like staging account.',
      writtenBy: 'user',
      createdAt: at.getTime(),
    });
    expect(updated!.source).toBeUndefined();

    const entries = listProjectMemoryEntries(workspaceRoot, slug);
    expect(entries.map(e => e.content)).toEqual([
      'Use the production-like staging account.',
      'The consent page needs a JS click.',
      'Appended meanwhile.',
    ]);
    expect(entries.map(e => e.type)).toEqual(['decision', 'gotcha', 'note']);
    const file = readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8');
    expect(file).toContain(`## 2026-11-10T12:00:00.000Z — ${USER_MEMORY_WRITER} [decision]`);
    expect(file).not.toMatch(/\n{3,}/);

    // The next session gets the edited text, not the old one.
    const prompt = nextSessionPrompt(slug);
    expect(prompt).toContain('Use the production-like staging account.');
    expect(prompt).not.toContain('Use the staging account.');
  });

  it('refuses a stale id or empty text and leaves the file alone', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'A'), 'first');
    const [entry] = listProjectMemoryEntries(workspaceRoot, slug);
    const before = readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8');
    expect(updateProjectMemoryEntry(workspaceRoot, slug, entry!.id, '   ')).toBeNull();
    expect(updateProjectMemoryEntry(workspaceRoot, slug, 'project:000000000000', 'x')).toBeNull();
    expect(readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8')).toBe(before);
    // Once edited, the old id no longer matches anything.
    expect(updateProjectMemoryEntry(workspaceRoot, slug, entry!.id, 'second')).not.toBeNull();
    expect(updateProjectMemoryEntry(workspaceRoot, slug, entry!.id, 'third')).toBeNull();
  });

  it('keeps the title of a hand-written section and edits text above the first heading', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    writeFileSync(getProjectMemoryPath(workspaceRoot, slug), 'Intro by hand.\n\n## Conventions\n\n- Tabs.\n');
    const [intro, conventions] = listProjectMemoryEntries(workspaceRoot, slug);
    expect(conventions).toMatchObject({ title: 'Conventions', writtenBy: 'unknown' });
    updateProjectMemoryEntry(workspaceRoot, slug, conventions!.id, '- Spaces.');
    updateProjectMemoryEntry(workspaceRoot, slug, intro!.id, 'New intro.');
    expect(readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8')).toBe('New intro.\n\n## Conventions\n\n- Spaces.\n');
  });

  it('keeps one note one note: a heading in it, an open code block and extra blank lines do not cut it or take the next', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const file = () => readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8');
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date('2026-11-09T10:00:00Z'), 'A', 'gotcha'), 'Lint first.\n## Why\n```sh\n## not a heading\nmake lint');
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date('2026-11-09T11:00:00Z'), 'B', 'fact'), 'Second.');
    const [first, second, ...more] = listProjectMemoryEntries(workspaceRoot, slug);
    expect(more).toEqual([]);
    expect(first).toMatchObject({ type: 'gotcha', content: 'Lint first.\n### Why\n```sh\n## not a heading\nmake lint\n```' });
    expect(second).toMatchObject({ type: 'fact', content: 'Second.' });

    const edited = updateProjectMemoryEntry(workspaceRoot, slug, first!.id, 'Lint and tests.\r\n\r\n\r\n\r\n## Why\nThey fail in review.\n~~~\nmake test');
    expect(edited).toMatchObject({ type: 'gotcha', writtenBy: 'user', content: 'Lint and tests.\n\n### Why\nThey fail in review.\n~~~\nmake test\n~~~' });
    expect(listProjectMemoryEntries(workspaceRoot, slug).map((entry) => entry.type)).toEqual(['gotcha', 'fact']);
    expect(file()).toContain('Second.');
  });

  it('never reads a session named like the user marker as an edit by the user', () => {
    const heading = formatProjectMemoryHeading(new Date('2026-11-10T00:00:00Z'), 'Edited by the user', 'fact');
    const [entry] = parseProjectMemory(`## ${heading}\n\nx\n`);
    expect(entry!.writtenBy).toBe('session');
  });
});

describe('clearing project memory', () => {
  it('empties MEMORY.md, so the next session gets no project memory', () => {
    const { slug, id } = createProject(workspaceRoot, { name: 'Acme' });
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'A'), 'first');
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'B'), 'second');
    expect(clearProjectMemoryById(workspaceRoot, id)).toBe(2);
    expect(readFileSync(getProjectMemoryPath(workspaceRoot, slug), 'utf-8')).toBe('');
    expect(listProjectMemoryEntries(workspaceRoot, slug)).toEqual([]);
    expect(buildProjectPromptContext(workspaceRoot, loadProject(workspaceRoot, slug)!, 'learn').memoryContent).toBeUndefined();
    expect(nextSessionPrompt(slug)).not.toContain('first');
    expect(clearProjectMemory(workspaceRoot, slug)).toBe(0);
    // Sessions keep appending to the same file afterwards.
    appendProjectMemoryEntry(workspaceRoot, slug, formatProjectMemoryHeading(new Date(), 'C'), 'third');
    expect(listProjectMemoryEntries(workspaceRoot, slug).map(e => e.content)).toEqual(['third']);
  });
});

describe('project memory isolation', () => {
  it("never shows one project's memory in another project's sessions or page", () => {
    const a = createProject(workspaceRoot, { name: 'Alpha' });
    const b = createProject(workspaceRoot, { name: 'Beta' });
    appendProjectMemoryEntry(workspaceRoot, a.slug, formatProjectMemoryHeading(new Date(), 'Alpha work', 'fact'), 'ALPHA-SECRET-NOTE');
    appendProjectMemoryEntry(workspaceRoot, b.slug, formatProjectMemoryHeading(new Date(), 'Beta work'), 'beta note');

    // The system prompt of a new session in Beta.
    const betaPrompt = nextSessionPrompt(b.slug);
    expect(betaPrompt).toContain('beta note');
    expect(betaPrompt).not.toContain('ALPHA-SECRET-NOTE');
    expect(nextSessionPrompt(a.slug)).toContain('ALPHA-SECRET-NOTE');

    // memory_read in a Beta session.
    const policy = resolveMemoryPolicy({ settings: { mode: 'learn', includeSensitive: false }, hasProject: true });
    const read = formatMemoryForAgent({ policy, workspaceRootPath: workspaceRoot, projectId: b.id });
    expect(read).toContain('beta note');
    expect(read).not.toContain('ALPHA-SECRET-NOTE');

    // Beta's Memory section lists only Beta's entries.
    const betaView = getProjectMemoryView(workspaceRoot, b.id)!;
    expect(betaView.entries.map(e => e.content)).toEqual(['beta note']);
    expect(getProjectMemoryView(workspaceRoot, 'missing')).toBeNull();

    // Beta's page can't edit, delete or clear Alpha's entries.
    const [alphaEntry] = listProjectMemoryEntries(workspaceRoot, a.slug);
    expect(updateMemoryEntry(workspaceRoot, { projectId: b.id, id: alphaEntry!.id, content: 'hijacked' })).toBeNull();
    expect(deleteMemoryEntry(workspaceRoot, { scope: 'project', projectId: b.id, id: alphaEntry!.id })).toBe(false);
    expect(clearProjectMemoryById(workspaceRoot, b.id)).toBe(1);
    expect(listProjectMemoryEntries(workspaceRoot, a.slug).map(e => e.content)).toEqual(['ALPHA-SECRET-NOTE']);
    expect(nextSessionPrompt(b.slug)).not.toContain('ALPHA-SECRET-NOTE');
  });
});

describe('Use account memory on the project page', () => {
  it('stops new sessions in the project from reading account memory', () => {
    const configDir = join(tempDir, 'config');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, 'preferences.json'), JSON.stringify({ name: 'Ada', notes: '- ACCOUNT-NOTE: prefers short answers' }));
    const project = createProject(workspaceRoot, { name: 'Private' });
    const other = createProject(workspaceRoot, { name: 'Shared' });
    // The project page saves the switch with updateProject, like Settings → Memory.
    updateProject(workspaceRoot, project.slug, { useAccountMemory: false });
    expect(getProjectMemoryView(workspaceRoot, project.id)!.useAccountMemory).toBe(false);
    expect(getProjectMemoryView(workspaceRoot, other.id)!.useAccountMemory).toBe(true);

    // What each backend does at session start: resolve the policy, then format the account
    // memory (preferences) with includeAccountMemory = policy.accountMemory. Run with the
    // test's config folder, as preferences.json is read from it.
    const url = (path: string) => pathToFileURL(join(import.meta.dir, ...path.split('/'))).href;
    const result = Bun.spawnSync([process.execPath, '--eval', `
      import { resolveMemoryPolicyForSession } from '${url('../session-policy.ts')}';
      import { formatPreferencesForPrompt } from '${url('../../config/preferences.ts')}';
      import { formatMemoryForAgent } from '${url('../store.ts')}';
      const out = {};
      for (const [key, id] of [['private', '${project.id}'], ['shared', '${other.id}']]) {
        const policy = resolveMemoryPolicyForSession(${JSON.stringify(workspaceRoot)}, { projectId: id });
        out[key] = {
          accountMemory: policy.accountMemory,
          prompt: formatPreferencesForPrompt({ includeAccountMemory: policy.accountMemory }),
          read: formatMemoryForAgent({ policy, workspaceRootPath: ${JSON.stringify(workspaceRoot)}, projectId: id }),
        };
      }
      console.log(JSON.stringify(out));
    `], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' });
    expect(result.stderr.toString()).toBe('');
    const out = JSON.parse(result.stdout.toString());
    expect(out.private.accountMemory).toBe(false);
    expect(out.private.prompt).not.toContain('ACCOUNT-NOTE');
    expect(out.private.read).not.toContain('ACCOUNT-NOTE');
    expect(out.private.read).toContain('This project does not use account memory');
    expect(out.shared.accountMemory).toBe(true);
    expect(out.shared.prompt).toContain('ACCOUNT-NOTE');

    // Turning it back on restores account memory for the project's next sessions.
    updateProject(workspaceRoot, project.slug, { useAccountMemory: true });
    expect(resolveMemoryPolicyForSession(workspaceRoot, { projectId: project.id }).accountMemory).toBe(true);
  });
});
