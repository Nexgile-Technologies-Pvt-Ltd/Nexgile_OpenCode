/**
 * NAM-05 (issue #201): one "project" concept. An OpenCode Project runs threads; there is
 * no separate "Threads project".
 *
 * - Thread data (THR-01: records under `{workspace}/projects/{slug}/threads/` and a
 *   `threads` setting on the project) is added to the existing project. A project keeps
 *   its sessions, files and settings when that happens, and today's code keeps fields it
 *   does not know.
 * - The UI says "project" only for an OpenCode Project. The working folder, a folder's
 *   hooks, skills and config files, and other tools' projects are named otherwise.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import {
  createProject,
  getProjectPath,
  listProjectAssets,
  loadProjectById,
  loadWorkspaceProjects,
  updateProject,
  uploadProjectAsset,
} from '../storage.ts';
import { setProjectToolSwitch } from '../tools.ts';
import { createSession, listSessions } from '../../sessions/storage.ts';

let tempDir: string;
let root: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'one-project-'));
  root = join(tempDir, 'workspace');
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

describe('a project keeps its sessions, files and settings when threads are turned on (NAM-05)', () => {
  it('thread records and a threads setting are added to the same project, not a second one', async () => {
    // The folder is stored and read back as a real path of this machine (`C:\code\app` on Windows)
    const workingDirectory = resolve('/code/app');
    const project = createProject(root, { name: 'Release', workingDirectory, details: 'Ship v2' });
    updateProject(root, project.slug, { color: '#6366f1', tools: setProjectToolSwitch(undefined, 'sources', 'slack', false) });
    uploadProjectAsset(root, project.slug, { filename: 'notes.md', text: '# Notes' });
    const session = await createSession(root, { name: 'Draft notes', projectId: project.id });
    const filesBefore = listProjectAssets(root, project.slug).map(a => a.filename);

    // Threads turned on: records under the project folder and a setting on the project (THR-01).
    const dir = getProjectPath(root, project.slug);
    mkdirSync(join(dir, 'threads'), { recursive: true });
    writeFileSync(join(dir, 'threads', 'chat.jsonl'), '{"role":"user","text":"hello"}\n');
    const configPath = join(dir, 'config.json');
    writeFileSync(configPath, JSON.stringify({ ...JSON.parse(readFileSync(configPath, 'utf-8')), threads: { enabled: true } }, null, 2));

    // Still one project, with its settings, files and sessions.
    const projects = loadWorkspaceProjects(root);
    expect(projects).toHaveLength(1);
    const loaded = loadProjectById(root, project.id)!;
    expect(loaded.config).toMatchObject({ name: 'Release', workingDirectory, details: 'Ship v2', color: '#6366f1' });
    expect(loaded.config.tools?.sources?.switches).toEqual({ slack: false });
    expect(listProjectAssets(root, project.slug).map(a => a.filename)).toEqual(filesBefore);
    expect(listSessions(root).find(s => s.id === session.id)?.projectId).toBe(project.id);

    // Changing a setting today keeps the threads setting it does not know.
    updateProject(root, project.slug, { name: 'Release 2' });
    const after = JSON.parse(readFileSync(configPath, 'utf-8'));
    expect(after).toMatchObject({ name: 'Release 2', threads: { enabled: true }, details: 'Ship v2' });
    expect(existsSync(join(dir, 'threads', 'chat.jsonl'))).toBe(true);
  });
});

describe('with the real thread records (NAM-05, re-checked under THR-01)', () => {
  it('a project with sessions, files and settings keeps them all once it has a chat and threads', async () => {
    const { appendProjectChatEntry, readProjectChat, readThreadsIndex, updateThreads } = await import('../../threads/storage.ts');
    const project = createProject(root, { name: 'Release', workingDirectory: '/code/app', details: 'Ship v2', goal: 'Ship v2 by Friday' });
    updateProject(root, project.slug, { color: '#6366f1', tools: setProjectToolSwitch(undefined, 'skills', 'pdf', false) });
    uploadProjectAsset(root, project.slug, { filename: 'notes.md', text: '# Notes' });
    const session = await createSession(root, { name: 'Draft notes', projectId: project.id });
    const configBefore = readFileSync(join(getProjectPath(root, project.slug), 'config.json'), 'utf-8');

    const at = new Date().toISOString();
    appendProjectChatEntry(root, project.slug, { id: 'msg_1', at, kind: 'user_message', text: 'Add a health endpoint', files: [] });
    updateThreads(root, project.slug, threads => {
      threads.push({ id: 'thr_1', title: 'Health endpoint', task: 'Add /health', createdAt: at, folder: '/code/app', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] });
    });

    // The thread records did not touch the project's config, files or sessions.
    expect(readFileSync(join(getProjectPath(root, project.slug), 'config.json'), 'utf-8')).toBe(configBefore);
    expect(listProjectAssets(root, project.slug).map(a => a.filename)).toEqual(['notes.md']);
    expect(listSessions(root).find(s => s.id === session.id)?.projectId).toBe(project.id);
    expect(loadWorkspaceProjects(root)).toHaveLength(1);
    // And a project change keeps the records.
    updateProject(root, project.slug, { name: 'Release 2' });
    expect(readProjectChat(root, project.slug).map(e => e.id)).toEqual(['msg_1']);
    expect(readThreadsIndex(root, project.slug).threads.map(t => t.id)).toEqual(['thr_1']);
  });
});

describe('the UI says "project" only for an OpenCode Project (NAM-05)', () => {
  const en = JSON.parse(readFileSync(join(import.meta.dir, '../../i18n/locales/en.json'), 'utf-8')) as Record<string, string>;
  // Screens about OpenCode Projects: every `project…` key group (projectInfo, projectUsage, …) plus these.
  // Anything else that says "project" names a different thing.
  const PROJECT_AREAS = new Set([
    'automations', 'historyView', 'kanban', 'newProject', 'pages', 'searchPalette', 'sessionMenu',
    'sidebar', 'sidebarMenu', 'tasks', 'toast',
    // Threads run in an OpenCode Project (THR-01): its Chat, Threads and Overview
    'threads',
  ]);
  const isProjectArea = (key: string) => {
    const area = key.split('.')[0]!;
    return PROJECT_AREAS.has(area) || area.startsWith('project');
  };
  const PROJECT_KEYS = new Set([
    'settings.ai.chatStarters.promptPlaceholder', 'settings.appearance.projectColorTreatment',
    'settings.appearance.projectColorTreatmentDesc', 'settings.labels.aboutText1',
    'shortcuts.action.openProjectChat', 'shortcuts.action.openProjectThreads', 'shortcuts.action.openProjectOverview',
    // THR-24: the Threads commands that make an OpenCode Project
    'shortcuts.action.threadsNewProject', 'shortcuts.action.threadsContinueChatAsProject',
    // A project's chat header: back to its OpenCode Project
    'chat.backToProject',
    // ART-37: an artifact kept after its OpenCode Project was deleted
    'artifacts.gallery.projectDeleted',
    // ART-27: the gallery's Project column and filter, and "Made in: A project chat"
    'artifacts.gallery.column.project', 'artifacts.gallery.filterProject', 'artifacts.gallery.madeIn.project',
    // ART-49: a change asked of a project chat's artifact goes to that project chat
    'artifacts.ask.sentToCoordinator',
    // ART-36: an export into the OpenCode Project's Library
    'artifacts.export.toLibrary', 'artifacts.export.addedToLibrary_one', 'artifacts.export.addedToLibrary_few',
    'artifacts.export.addedToLibrary_many', 'artifacts.export.addedToLibrary_other',
    // ART-40: comments on a project chat's artifact go to that project chat
    'artifacts.comments.sentTo.coordinator',
    // HND-03: the OpenCode Project on this computer that a work item runs in (its folder is the repository's checkout)
    'specs.workItems.desktop.noTarget', 'specs.workItems.desktop.refusal.noTarget', 'specs.workItems.desktop.refusal.severalTargets',
  ]);
  // The web app's Specs area (SPC-01, SPC-16): a spec project is that product's own word for an organisation's
  // shared set of specs, members and repositories (`/o/<org>/specs/<KEY>`), never an OpenCode Project; SPC-13's
  // repository export and import of a spec project ("Download project", "All specs of the project") say it too
  const isSpecProjectKey = (key: string) => key.startsWith('specs.project.') || key.startsWith('specs.members.') || key.startsWith('specs.repo.');

  it('no other screen calls something a project', () => {
    const offenders = Object.entries(en)
      // A cloud provider's "project ID" (Google Cloud) is that provider's word, not ours
      .filter(([key, value]) => /\bprojects?\b(?!\s+ID\b)/i.test(value))
      .filter(([key]) => !isProjectArea(key) && !PROJECT_KEYS.has(key) && !key.startsWith('settings.memory.') && !key.startsWith('settings.threads.') && !isSpecProjectKey(key))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  it('spec project strings are shown only by the web app, so the desktop never calls a spec project a project', () => {
    const repo = join(import.meta.dir, '../../../../..');
    const specProjectKey = /['"`]specs\.(project|members|repo)\./;
    const desktopFiles = ['apps/electron/src', 'packages/app-ui/src', 'packages/ui/src'].flatMap(dir =>
      [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: join(repo, dir) })].map(file => join(dir, file)));
    expect(desktopFiles.length).toBeGreaterThan(100);
    expect(desktopFiles.filter(file => specProjectKey.test(readFileSync(join(repo, file), 'utf-8')))).toEqual([]);
  });

  it('the working folder, its hooks, skills and config files are called a folder', () => {
    expect(en['skillsList.projectBadge']).toBe('folder');
    expect(en['skillInfo.sourceProject']).toBe('Folder (this folder only)');
    expect(en['hooks.review.none']).toBe('This folder has no hooks.');
    expect(en['settings.browser.sites.projectFile']).toBe("This folder's .nexgile/browser.json");
    expect(en['shortcuts.action.openProjectMcpConfig']).toBe('Edit Folder MCP');
    expect(en['specs.folder.none']).toBe('No working folder');
  });
});
