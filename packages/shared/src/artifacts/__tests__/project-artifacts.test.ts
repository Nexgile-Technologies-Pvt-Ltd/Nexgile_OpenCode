/**
 * ART-25 (#258): a project's artifacts, for the project page, the thread pane and the prompt.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ArtifactConfig, ArtifactProvenance } from '@nexgile/core/types';
import { createArtifact } from '../store.ts';
import { indexProjectArtifacts, listProjectArtifactsForPrompt, PROJECT_ARTIFACTS_PROMPT_LIMIT } from '../project-artifacts.ts';
import { createProject, getProjectPath, loadProject } from '../../projects/storage.ts';
import { buildCoordinatorWake } from '../../threads/wake.ts';
import { COORDINATOR_PROMPT } from '../../modes/prompts/coordinator-prompt.ts';

/** The coordinator's wake with the project's artifacts as the coordinator gathers them. */
function wakeWith(workspace: string, projectId: string, slug: string): string {
  const { artifacts, total } = listProjectArtifactsForPrompt(workspace, projectId, getProjectPath(workspace, slug));
  return buildCoordinatorWake({
    project: { name: 'P', folder: null, folderTrusted: null, openPullRequests: false, maxAtOnce: 3 },
    instructions: '',
    memory: '',
    threads: [],
    chat: [],
    events: [],
    ...(artifacts.length ? { artifacts: { lines: artifacts, total } } : {}),
  });
}

function config(id: string, provenance: Partial<ArtifactProvenance>, updatedAt: string, extra: Partial<ArtifactConfig> = {}): ArtifactConfig {
  return {
    id,
    type: 'doc',
    name: `Doc ${id}`,
    description: '',
    icon: 'file',
    currentVersion: 1,
    createdAt: updatedAt,
    updatedAt,
    provenance: { sessionId: 's', turnId: 't', place: 'chat', createdBy: 'agent', ...provenance },
    owner: { kind: 'session', sessionId: 's' },
    ...extra,
  } as ArtifactConfig;
}

describe('indexProjectArtifacts', () => {
  const threads = [
    { id: 'thr_a', title: 'Compare competitors', sessionId: 'sess-a' },
    { id: 'thr_b', title: 'Write summary', sessionId: 'sess-b', lastReport: { report: { artifacts: [{ id: 'chat-doc' }] } } },
  ];

  it('lists what the project made, what its threads reported or changed, newest first; leaves out the rest', () => {
    const configs = [
      config('coordinator-doc', { projectId: 'p1', place: 'project-chat' }, '2026-11-19T10:00:00Z'),
      config('thread-doc', { projectId: 'p1', threadId: 'thr_a', place: 'thread' }, '2026-11-19T11:00:00Z'),
      config('chat-doc', { place: 'chat' }, '2026-11-19T09:00:00Z'),
      config('updated-doc', { place: 'chat' }, '2026-11-19T12:00:00Z'),
      config('other-project', { projectId: 'p2', place: 'chat' }, '2026-11-19T13:00:00Z'),
      config('plain-chat', { place: 'chat' }, '2026-11-19T14:00:00Z'),
    ];
    const versions = new Map([['updated-doc', new Set(['someone', 'sess-a'])]]);
    const entries = indexProjectArtifacts(configs, 'p1', threads, versions);
    expect(entries.map((e) => e.artifact.id)).toEqual(['updated-doc', 'thread-doc', 'coordinator-doc', 'chat-doc']);
    const byId = Object.fromEntries(entries.map((e) => [e.artifact.id, e]));
    expect(byId['thread-doc']).toMatchObject({ ownerThreadId: 'thr_a', threadIds: ['thr_a'] });
    // The coordinator's belongs to the project and to no thread.
    expect(byId['coordinator-doc']!.threadIds).toEqual([]);
    expect(byId['coordinator-doc']!.ownerThreadId).toBeUndefined();
    expect(byId['chat-doc']!.threadIds).toEqual(['thr_b']);
    expect(byId['updated-doc']!.threadIds).toEqual(['thr_a']);
  });

  it('a thread id of another project is no owner', () => {
    const entries = indexProjectArtifacts([config('x', { projectId: 'p1', threadId: 'thr_gone', place: 'thread' }, '2026-11-19T10:00:00Z')], 'p1', threads);
    expect(entries[0]!.ownerThreadId).toBeUndefined();
    expect(entries[0]!.threadIds).toEqual([]);
  });
});

describe('listProjectArtifactsForPrompt and the wake\'s <project_artifacts>', () => {
  let temp: string;
  let workspace: string;

  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'project-artifacts-'));
    workspace = join(temp, 'ws');
    mkdirSync(workspace, { recursive: true });
  });
  afterEach(() => rmSync(temp, { recursive: true, force: true }));

  async function make(name: string, provenance: Partial<ArtifactProvenance>, now: string) {
    return createArtifact(
      workspace,
      {
        type: 'doc',
        name,
        description: 'd',
        icon: 'file',
        content: `# ${name}`,
        provenance: { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent', ...provenance },
        owner: { kind: 'session', sessionId: 's1' },
      },
      { now: () => now },
    );
  }

  it('names each artifact with its id, type, version and owner thread, newest first, capped', async () => {
    const created = createProject(workspace, { name: 'Market study' });
    const project = loadProject(workspace, created.slug)!;
    const projectId = project.config.id;
    const threadsDir = join(getProjectPath(workspace, created.slug), 'threads');
    mkdirSync(threadsDir, { recursive: true });
    writeFileSync(join(threadsDir, 'threads.json'), JSON.stringify({ version: 1, threads: [] }));

    const summary = await make('One page summary', { projectId, place: 'project-chat' }, '2026-11-19T10:00:00.000Z');
    await make('Unrelated chat doc', { place: 'chat' }, '2026-11-19T12:00:00.000Z');

    const first = listProjectArtifactsForPrompt(workspace, projectId, getProjectPath(workspace, created.slug));
    expect(first.artifacts).toEqual([{ id: summary.config.id, name: 'One page summary', type: 'doc', version: 1 }]);
    const text = wakeWith(workspace, projectId, created.slug);
    expect(text).toContain('<project_artifacts count="1">');
    expect(text).toContain(`- "One page summary" (doc, id ${summary.config.id}, version 1)`);
    expect(text).not.toContain('Unrelated chat doc');
    // It comes after the recent chat, before the events
    expect(text.indexOf('<project_artifacts')).toBeGreaterThan(text.indexOf('</recent_chat>'));
    expect(text.indexOf('<project_artifacts')).toBeLessThan(text.indexOf('<events>'));

    // Over the cap: the newest 30 and a line for the rest.
    for (let i = 0; i < PROJECT_ARTIFACTS_PROMPT_LIMIT + 1; i++) {
      await make(`Note ${String.fromCharCode(97 + (i % 26))} ${i}`, { projectId, place: 'chat' }, `2026-11-19T11:${String(i).padStart(2, '0')}:00.000Z`);
    }
    const listed = listProjectArtifactsForPrompt(workspace, projectId, getProjectPath(workspace, created.slug));
    expect(listed.total).toBe(PROJECT_ARTIFACTS_PROMPT_LIMIT + 2);
    expect(listed.artifacts).toHaveLength(PROJECT_ARTIFACTS_PROMPT_LIMIT);
    expect(listed.artifacts[0]!.name).toBe(`Note e ${PROJECT_ARTIFACTS_PROMPT_LIMIT}`);
    expect(listed.artifacts.some((a) => a.id === summary.config.id)).toBe(false);
    expect(wakeWith(workspace, projectId, created.slug)).toContain('… and 2 older');
  });

  it('gives the owner thread its title, and nothing without a store', async () => {
    const created = createProject(workspace, { name: 'Docs' });
    const project = loadProject(workspace, created.slug)!;
    expect(listProjectArtifactsForPrompt(workspace, project.config.id, getProjectPath(workspace, created.slug)).artifacts).toEqual([]);
    expect(wakeWith(workspace, project.config.id, created.slug)).not.toContain('project_artifacts');
    const threadsDir = join(getProjectPath(workspace, created.slug), 'threads');
    mkdirSync(threadsDir, { recursive: true });
    const made = await make('Competitor table', { projectId: project.config.id, threadId: 'thr_aaaaaaaaaaaa', place: 'thread' }, '2026-11-19T10:00:00.000Z');
    writeFileSync(
      join(threadsDir, 'threads.json'),
      JSON.stringify({
        version: 1,
        threads: [{ id: 'thr_aaaaaaaaaaaa', title: 'Compare "rivals"', task: 'x', createdAt: '2026-11-19T09:00:00.000Z', updatedAt: '2026-11-19T09:00:00.000Z', status: 'finished' }],
      }),
    );
    const listed = listProjectArtifactsForPrompt(workspace, project.config.id, getProjectPath(workspace, created.slug));
    expect(listed.artifacts[0]).toMatchObject({ id: made.config.id, ownerThread: 'Compare "rivals"' });
    expect(wakeWith(workspace, project.config.id, created.slug)).toContain('made by thread "Compare "rivals""');
  });

  it('the coordinator\'s prompt says what the wake\'s <project_artifacts> is', () => {
    expect(COORDINATOR_PROMPT).toContain("- <project_artifacts>: the project's artifacts");
    expect(COORDINATOR_PROMPT).toContain('point to the artifact by its name');
  });
});
