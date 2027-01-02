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
  // repository export and import of a spec project ("Download project", "All specs of the project") say it too.
  // Since the plan's Specs screens (DOC-4 on, #797) the whole `specs.*` area says it, so every `specs.*` key is the
  // Specs area's own word, except HND-03's desktop keys (`specs.workItems.desktop.*`): those are the desktop's, where
  // "project" is an OpenCode Project and must be in PROJECT_KEYS. The desktop's own use of `specs.*` strings is held by
  // the second test below: none it shows may say "project".
  const DESKTOP_SPECS_PREFIX = 'specs.workItems.desktop.';
  const isSpecsAreaKey = (key: string) => key.startsWith('specs.') && !key.startsWith(DESKTOP_SPECS_PREFIX);
  // JSY-1 (#1086): what Jira itself calls a project, on the web app's Connections page (the desktop has none)
  const JIRA_PROJECT_KEYS = ['web.settings.connections.jira.', 'web.settings.connections.right.jira', 'web.settings.connections.description'];
  const isJiraKey = (key: string) => JIRA_PROJECT_KEYS.some((start) => key.startsWith(start));
  // DSI-5 (#1099): the same page says of Figma that its files are chosen in a Specs project, and calls it that
  const isFigmaKey = (key: string) => key.startsWith('web.settings.connections.figma.');
  // SRC-13 (#916): and of Slack and Teams that a thread becomes a file in the Specs project that people pick there
  const isChatKey = (key: string) => key === 'web.settings.connections.slack.sentIn' || key === 'web.settings.connections.teams.sentIn';
  // KNW-6 (#1945): and of Teams, Zoom and Google Meet that people choose in a Specs project which of their meetings come there
  // SWI-2: and where a Google app has its APIs turned on, which Google calls a project
  const isMeetingsKey = (key: string) => ['chosen', 'readers', 'signInHelp', 'apisOff'].some((name) => key === `web.settings.connections.meetings.${name}`);
  // SCN-3 (#2358): and what SonarQube, Snyk and GitLab call a project, on the page of other scanners and where a finding says that it went with one
  const isScannerKey = (key: string) => key.startsWith('web.security.scanners.') || key === 'web.security.history.because.takenOut';
  // SCN-7 (#2362): and that new code is like that of an open source project of somebody else, with its licence; only the web app has the page
  const isPublicCodeKey = (key: string) => key.startsWith('web.publicCode.');
  // AUT-6 (#2353): and that alarms come to a Specs project, on the page of alerts and incidents and in the right of a token; only the web app has both
  const isIncidentsKey = (key: string) => key.startsWith('web.incidents.') || key === 'web.apiTokens.scopes.incidentsRead';
  // and of any other system over MCP that its agent is let in for each Specs project
  const isMcpKey = (key: string) => key.startsWith('web.settings.connections.mcp.');
  // SRC-17 (#920): and of a place to publish to that Specs projects choose it, and which of them do
  const isPublishingKey = (key: string) => key.startsWith('web.settings.publishing.');
  // RPO-3.1 (#970), JSY-4 (#1093): what Azure DevOps itself calls a project, on the web app's pages of Git and Connections (the desktop has none)
  const AZURE_PROJECT_KEYS = ['web.settings.git.azure.', 'web.settings.connections.azureDevOps.', 'web.settings.connections.right.azure'];
  const isAzureKey = (key: string) => AZURE_PROJECT_KEYS.some((start) => key.startsWith(start));
  // RPO-4 (#973): a workspace of Bitbucket has projects, and a connection can be of one of them
  const isBitbucketKey = (key: string) => key.startsWith('web.settings.git.bitbucket.') || key === 'web.settings.git.type.bitbucketProject';
  // #1134: GitLab calls a repository's home a project, and its access tokens are of a project or a group; the web app's page of Git says so
  const isGitLabKey = (key: string) => key.startsWith('web.settings.git.gitlab.');
  // the same of GitLab's issues on the page of Connections; and of GitHub's that their repositories are chosen in a Specs project, as the teams of Linear are
  const isIssuesKey = (key: string) => ['web.settings.connections.gitlabIssues.', 'web.settings.connections.right.gitlab', 'web.settings.connections.githubIssues.next', 'web.settings.connections.linear.next'].some((start) => key.startsWith(start));
  // SGN-10: the email that invites somebody from outside to a whole Specs project says so, and not which (the address may be mistyped)
  const isGuestInvitationKey = (key: string) => key.startsWith('web.notifications.email.guest.invitation_received.');
  // SGN-9 (#1865): whoever leaves a Specs project or deletes their account leaves work there, and the web app says to whom it falls
  const isLeavingKey = (key: string) => key === 'web.notifications.types.handover.left.description' || key === 'web.privacy.delete.leaving';
  // QAL-1 (#1865): the notice that an automation of a Specs project is paused says why: the person it runs as may not open that project any more
  const isPausedAutomationKey = (key: string) => key === 'web.notifications.inbox.automationPaused.run_as_no_access';
  // #2215: the email that the sign-in of a tracker ends leads to the page of a Specs project that sends its tickets with it
  const isTrackerEndingKey = (key: string) => key === 'web.notifications.email.ending.near.tracker.do';
  // #1123: before the workspace of a Specs project's agent is deleted, the web app names that project
  const isAgentWorkspaceKey = (key: string) => key === 'cloud.workspace.delete.ofProject';
  // #1113: the usage page splits the agent's jobs by the Specs project they were for; only the web app has the page
  const isUsageSplitKey = (key: string) => key === 'web.settings.usage.daily.groupProject' || key === 'web.settings.usage.daily.deletedProject';
  // STU-1 (#1402), ADR 0033: a project of Studio holds the versions of business agents; only the web app has the area
  // ORG-1 (#2053), ORG-4 (#2056): and the notices that an Owner or Admin let themselves into one, and that one is locked, say so. EVA-8 (#2193): of which project the agent is that makes a mistake.
  // #2215: and that a project for the app store, or something that projects take, waits for an approval or has got it
  const isStudioKey = (key: string) => key.startsWith('studio.') || key.startsWith('web.apiTokens.scopes.studio') || ['types.studio.access.', 'email.studio.access.', 'types.studio.given.', 'email.studio.given.', 'types.studio.lock.', 'email.studio.lock.', 'types.studio.finding.', 'email.studio.finding.', 'inbox.studioLock.', 'types.studio.note.', 'email.studio.note.', 'inbox.noteNamed', 'types.studio.library.', 'email.studio.library.', 'types.studio.proposal.', 'email.studio.proposal.'].some((start) => key.startsWith(`web.notifications.${start}`));
  // SEE-6 (#2199): the audit log says who may do more in a project of Studio or of Specs now, and what an event was done to; only the web app has it
  const isAuditKey = (key: string) => key.startsWith('web.settings.audit.look.right.') || key.startsWith('web.settings.audit.target.');
  // SEE-5 (#2198): the list of the members says in how many projects of Studio each one works, and which; only the web app has it
  const isMembersKey = (key: string) => key.startsWith('web.settings.people.');
  // CTL-15 (#2486): a group says in how many projects of Studio it has a place, and which would have nobody to look after them
  const isGroupKey = (key: string) => ['web.groups.uses.projects', 'web.groups.problem.lastManager', 'web.groups.problem.moreProjects'].some((start) => key.startsWith(start));
  // CTL-3 (#2383): the rights of a role name what they open in Specs and in Studio; only the web app has the page
  const isRoleRightKey = (key: string) => key.startsWith('web.roles.right.specs.') || key.startsWith('web.roles.right.studio.');
  // AUT-2 (#2349): a trigger of a task listens to a project of Specs, and says so; only the web app has the form
  const isTaskTriggerKey = (key: string) => key.startsWith('cloud.taskStarts.triggers.');
  // SHW-9 (#2347): which project file (`.nexgile/browser.json`) names an environment, as Settings, Browser calls it; only the web app has the dialog and the page
  const isBrowserSignInKey = (key: string) => key.startsWith('cloud.browser.forAll.') || key.startsWith('web.settings.browserSignIns.');
  // DRF-4 (#2449): which files hold a model of another program: dbt and Power BI call their folder a project; only the web app has the page
  const isModelFileKey = (key: string) => key.startsWith('companyMap.model.which.') || key === 'companyMap.model.refused.power_bi_report';
  // EVR-5 (#2399): what a connector, a skill or a recipe says of itself: the projects of Linear, GitLab and Firebase, and of Claude Code's memory
  const isBuiltInText = (key: string) => key.startsWith('builtIn.');
  // CMP-7 (#2439): a project of Studio that uses an entry of the company map stands in its list as what Studio calls it; only the web app has the page
  const isMapUseKey = (key: string) => key === 'companyMap.uses.part.studio';
  // CMP-5 (#2437): from which project of Studio somebody gave an entry to the company map; only the web app has the page
  const isMapGivenKey = (key: string) => key.startsWith('companyMap.card.givenFrom');
  // CMP-6 (#2438): in which project of Specs a term stands that somebody wrote; only the web app has the pages
  const isMapNoteKey = (key: string) => key.startsWith('companyMap.notes.');
  /** A sentence that calls something a project (a cloud provider's "project ID" is that provider's word, not ours). */
  const saysProject = (value: string) => /\bprojects?\b(?!\s+ID\b)/i.test(value);

  /**
   * The `specs.*` strings a desktop file shows that say "project" and are not an OpenCode Project's (PROJECT_KEYS): a
   * key named whole (`'specs.type.feature'`, with its plural forms), or every key under a template's fixed start
   * (`` `specs.ears.pattern.${id}` ``).
   */
  function desktopSpecProjectStrings(files: Array<{ file: string; text: string }>, strings: Record<string, string>): string[] {
    const keys = Object.keys(strings);
    const found = new Set<string>();
    for (const { file, text } of files) {
      for (const m of text.matchAll(/(['"`])(specs\.[A-Za-z0-9_.]+?)(\1|\$\{)/g)) {
        const named = m[2]!;
        const template = m[3] === '${';
        for (const key of keys) {
          const shown = template ? key.startsWith(named) : key === named || key.startsWith(`${named}_`);
          if (shown && saysProject(strings[key]!) && !PROJECT_KEYS.has(key)) found.add(`${file}: ${key}: ${strings[key]}`);
        }
      }
    }
    return [...found].sort();
  }

  it('no other screen calls something a project', () => {
    const offenders = Object.entries(en)
      .filter(([, value]) => saysProject(value))
      .filter(([key]) => !isProjectArea(key) && !PROJECT_KEYS.has(key) && !isBuiltInText(key) && !isModelFileKey(key) && !key.startsWith('settings.memory.') && !key.startsWith('settings.threads.') && !isSpecsAreaKey(key) && !isStudioKey(key) && !isMapUseKey(key) && !isMapGivenKey(key) && !isMapNoteKey(key) && !isTrackerEndingKey(key) && !isLeavingKey(key) && !isAuditKey(key) && !isGroupKey(key) && !isRoleRightKey(key) && !isMembersKey(key) && !isPausedAutomationKey(key) && !isAgentWorkspaceKey(key) && !isUsageSplitKey(key) && !isJiraKey(key) && !isFigmaKey(key) && !isChatKey(key) && !isMeetingsKey(key) && !isScannerKey(key) && !isPublicCodeKey(key) && !isIncidentsKey(key) && !isMcpKey(key) && !isPublishingKey(key) && !isGuestInvitationKey(key) && !isAzureKey(key) && !isBitbucketKey(key) && !isGitLabKey(key) && !isIssuesKey(key) && !isTaskTriggerKey(key) && !isBrowserSignInKey(key))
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
    // #797: nor any other `specs.*` string that says "project", by key or by a template's start
    const texts = desktopFiles.map(file => ({ file, text: readFileSync(join(repo, file), 'utf-8') }));
    expect(texts.filter(({ text }) => /['"`]specs\./.test(text)).length).toBeGreaterThan(10);
    expect(desktopSpecProjectStrings(texts, en)).toEqual([]);
    // STU-1: Studio's strings, which say it too, are the web app's alone
    expect(texts.filter(({ text }) => /['"`]studio\./.test(text)).map(({ file }) => file)).toEqual([]);
    // AUT-2: and those of a task's triggers
    expect(texts.filter(({ text }) => /['"`]cloud\.taskStarts\.triggers\./.test(text)).map(({ file }) => file)).toEqual([]);
  });

  it('every Specs string may say "project" in the web app, but HND-03\'s desktop strings only for an OpenCode Project (#797)', () => {
    expect(isSpecsAreaKey('specs.agent.getStarted.planButton')).toBe(true);
    expect(isSpecsAreaKey('specs.project.settings.title')).toBe(true);
    expect(isSpecsAreaKey('specs.workItems.desktop.noTarget')).toBe(false);
    expect(isSpecsAreaKey('specsfoo.bar')).toBe(false);
    expect(isSpecsAreaKey('settings.specs.project')).toBe(false);
    // the HND-03 strings that say it are listed as an OpenCode Project's
    const desktopSays = Object.keys(en).filter(key => key.startsWith(DESKTOP_SPECS_PREFIX) && saysProject(en[key]!));
    expect(desktopSays.length).toBeGreaterThan(0);
    for (const key of desktopSays) expect(PROJECT_KEYS.has(key), key).toBe(true);
    expect(saysProject('Projects of the organisation')).toBe(true);
    expect(saysProject('The Google Cloud project ID')).toBe(false);
    expect(saysProject('A projector and a projection')).toBe(false);
  });

  it('the desktop guard catches a Specs string that says "project", by key, plural form or template, and nothing else', () => {
    const strings: Record<string, string> = {
      'specs.agent.pinLimit': 'Pin at most 5 chats in a project.',
      'specs.type.feature': 'Feature',
      'specs.count_one': 'One project',
      'specs.count_other': '{{count}} items',
      'specs.ears.pattern.event': 'When this project starts',
      'specs.ears.pattern.state': 'While it runs',
      'specs.workItems.desktop.noTarget': 'No project on this computer is a checkout of it.',
    };
    const file = (text: string) => [{ file: 'packages/app-ui/src/x.tsx', text }];
    expect(desktopSpecProjectStrings(file("t('specs.type.feature')"), strings)).toEqual([]);
    expect(desktopSpecProjectStrings(file('t("specs.agent.pinLimit")'), strings)).toEqual(['packages/app-ui/src/x.tsx: specs.agent.pinLimit: Pin at most 5 chats in a project.']);
    expect(desktopSpecProjectStrings(file("t('specs.count', { count })"), strings)).toEqual(['packages/app-ui/src/x.tsx: specs.count_one: One project']);
    expect(desktopSpecProjectStrings(file('t(`specs.ears.pattern.${id}`)'), strings)).toEqual(['packages/app-ui/src/x.tsx: specs.ears.pattern.event: When this project starts']);
    // an OpenCode Project's string (HND-03) is the desktop's to show
    expect(desktopSpecProjectStrings(file("t('specs.workItems.desktop.noTarget')"), strings)).toEqual([]);
    // a key's longer neighbour is not the key
    expect(desktopSpecProjectStrings(file("t('specs.agent.pin')"), strings)).toEqual([]);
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
