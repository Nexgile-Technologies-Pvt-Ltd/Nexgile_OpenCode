/**
 * What the runner of a cloud workspace reads for the agent or for a page out of folders that commands write too (#2305): over a link that a command left there
 * it must not hand over a file that commands cannot read.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyCheckpointRestore, getTurnBaseline } from '../../checkpoints/store.ts';
import { resolveAgentResources } from '../../custom-agents/context.ts';
import { loadHooksJsonFile } from '../../hooks/hooks-file.ts';
import { saveHookFile } from '../../hooks/storage.ts';
import { readFileOrEmpty } from '../../memory/store.ts';
import { addServerToMcpConfig, readProjectMcpState } from '../../mcp-config/index.ts';
import { readPluginMarkdownFile } from '../../plugins/manifest.ts';
import { readProjectContextFile } from '../../prompts/system.ts';
import { readCurrent } from '../../review/turn-review.ts';
import { loadPlanFromPath } from '../../sessions/storage.ts';
import { loadSkillsFromDir } from '../../skills/storage.ts';
import { loadSourceGuide } from '../../sources/storage.ts';
import { loadSpec } from '../../specs/storage.ts';
import { writeWorkflowState } from '../../specs/workflow-store.ts';
import { expandSteeringReferences } from '../../steering/file-references.ts';
import { getFolderInstructionsPath, updateFolderInstructions } from '../../steering/storage.ts';
import { cloudDenyList, setCloudDenyList } from '../core/cloud-path-guard.ts';
import { readAsInGit, readProjectBytes, readProjectFile, readProjectText } from '../core/project-files.ts';

const SECRET = 'the-token-of-the-runner';
const FORCED = 'NEXGILE_SANDBOX_REQUIRED';
const before = process.env[FORCED];
let root: string;
let run: string;
let repo: string;
/** With a front matter, as a skill, an agent and a guide have to have one. */
let withHead: string;

const inCloud = (isCloud: boolean) => { if (isCloud) process.env[FORCED] = '1'; else delete process.env[FORCED]; };
const link = (target: string, path: string) => { mkdirSync(dirname(path), { recursive: true }); rmSync(path, { force: true }); symlinkSync(target, path); return path; };

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'project-files-')));
  run = join(root, 'run');
  repo = join(root, 'repo');
  mkdirSync(run);
  mkdirSync(repo);
  writeFileSync(join(run, 'token'), SECRET);
  withHead = join(run, 'note.md');
  writeFileSync(withHead, `---\nname: Note\ndescription: A note\n---\n${SECRET}\n`);
  setCloudDenyList([...cloudDenyList({ dataDir: join(root, 'data'), configDir: join(root, 'config'), homeDir: join(root, 'home') }), { path: run, pathClass: 'run', kind: 'tree' }]);
});
beforeEach(() => inCloud(true));
afterAll(() => {
  setCloudDenyList(null);
  if (before === undefined) delete process.env[FORCED]; else process.env[FORCED] = before;
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('a file of a project, read in a cloud workspace', () => {
  it('is not read over a link to a file of the runner, and is over any other', async () => {
    const path = link(join(run, 'token'), join(repo, 'a.md'));
    expect(() => readProjectText(path)).toThrow('not available');
    expect(() => readProjectBytes(path)).toThrow('not available');
    await expect(readProjectFile(path)).rejects.toThrow('not available');
    writeFileSync(join(root, 'shared.md'), 'for everybody');
    link(join(root, 'shared.md'), path);
    expect(readProjectText(path)).toBe('for everybody');
    expect(String(await readProjectFile(path))).toBe('for everybody');
  });

  it('is not read over a folder that is a link, nor over one link after the other', () => {
    link(run, join(repo, 'folder'));
    link('folder/token', join(repo, 'b.md'));
    expect(() => readProjectText(join(repo, 'folder', 'token'))).toThrow('not available');
    expect(() => readProjectText(join(repo, 'b.md'))).toThrow('not available');
  });

  it('is never another file than the one that was judged, while a command swaps them', () => {
    const path = join(repo, 'swapped.md');
    writeFileSync(path, 'mine');
    const child = Bun.spawn(['bash', '-c', `cd '${repo}'; while :; do ln -sfn '${join(run, 'token')}' x; mv -T x swapped.md; echo mine > y; mv -T y swapped.md; done`], { stdout: 'ignore', stderr: 'ignore' });
    const seen = new Set<string>();
    try {
      for (let i = 0; i < 3_000; i++) { try { seen.add(readProjectText(path).trim()); } catch { seen.add('refused'); } }
    } finally { child.kill(9); }
    seen.delete('');
    expect([...seen].sort()).toEqual(['mine', 'refused']);
  });

  it('does not hold the runner when it is a pipe that nobody writes to', async () => {
    const pipe = join(repo, 'AGENTS.md');
    rmSync(pipe, { force: true });
    execFileSync('mkfifo', [pipe]);
    expect(() => readProjectText(pipe)).toThrow('not available');
    await expect(readProjectFile(pipe)).rejects.toThrow('not available');
    expect(readProjectContextFile(repo)).toBeNull();
    rmSync(pipe);
  });

  it('stays what it was on a computer of a person', async () => {
    inCloud(false);
    const path = link(join(run, 'token'), join(repo, 'a.md'));
    expect(readProjectText(path)).toBe(SECRET);
    expect(String(await readProjectFile(path))).toBe(SECRET);
    expect(() => readProjectText(join(repo, 'gone.md'))).toThrow('ENOENT');
  });

  it('is in a diff what Git has of it: of a link the path, and never the file', () => {
    inCloud(false);
    expect(readAsInGit(link('../run/token', join(repo, 'd.md')))).toEqual({ mode: '120000', bytes: Buffer.from('../run/token') });
    writeFileSync(join(repo, 'e.md'), 'text');
    expect(readAsInGit(join(repo, 'e.md'))).toEqual({ mode: '100644', bytes: Buffer.from('text') });
  });
});

describe.skipIf(process.platform === 'win32')('whoever puts words of the project before the agent or a person', () => {
  const nexgile = (...path: string[]) => join(repo, '.nexgile', ...path);
  const readers: Array<[string, () => unknown]> = [
    ['the instructions of the folder', () => { link(join(run, 'token'), join(repo, 'AGENTS.md')); return readProjectContextFile(repo); }],
    ['a file that a rule from outside of the project names', () => { link(join(run, 'token'), join(repo, 'named.md')); return expandSteeringReferences('#[[file:named.md]]', { projectRoot: repo, anywhere: true }); }],
    ['a command of a plugin or of the project', () => readPluginMarkdownFile(link(join(run, 'token'), nexgile('commands', 'a.md')))],
    ['a skill', () => { link(withHead, nexgile('skills', 'a', 'SKILL.md')); return loadSkillsFromDir(nexgile('skills'), 'project'); }],
    ['a file that an agent of the person takes along', () => { link(join(run, 'token'), join(repo, 'named.md')); return resolveAgentResources(['named.md'], repo, { anywhere: true }); }],
    ['the guide of a source', () => { link(withHead, join(repo, 'sources', 's', 'guide.md')); return loadSourceGuide(repo, 's'); }],
    ['a spec', () => { link(join(run, 'token'), nexgile('specs', 'login', 'requirements.md')); link(join(run, 'token'), nexgile('specs', 'login', 'design.md')); return loadSpec(repo, 'login'); }],
    ['what the project remembers', () => readFileOrEmpty(link(join(run, 'token'), join(repo, 'MEMORY.md')))],
    ['a plan that a chat shows', () => { writeFileSync(join(run, 'plan.md'), `# ${SECRET}\n`); return loadPlanFromPath(link(join(run, 'plan.md'), join(repo, 'plan.md'))); }],
    ['a file as it was before a turn, out of the chat\'s own folder', async () => {
      const turn = join(root, 'session', 'checkpoints', 'turn-2');
      mkdirSync(turn, { recursive: true });
      writeFileSync(join(turn, 'manifest.json'), JSON.stringify({ version: 1, turnId: 'turn-2', createdAt: 1, files: [{ path: '/a', existed: true, blob: '../../../../run/token' }] }));
      return String((await getTurnBaseline(join(root, 'session'), 'turn-2', '/a') as { content: Buffer }).content);
    }],
    ['what changed in a turn', () => readCurrent(link(join(run, 'token'), join(repo, 'changed.md')))],
  ];
  for (const [name, read] of readers) {
    it(`${name}: nothing of the runner's file, which the same link gives on a person's own computer`, async () => {
      const inTheCloud = JSON.stringify(await (async () => read())().catch((error: Error) => error.message));
      expect(inTheCloud).not.toContain(SECRET);
      inCloud(false);
      expect(JSON.stringify(await read())).toContain(SECRET);
    });
  }

  it('tells of a file of settings that is a link neither what is in it, nor a word of it in what is wrong with it', () => {
    const hooks = loadHooksJsonFile(link(join(run, 'token'), nexgile('hooks.json')), 'project');
    const servers = readProjectMcpState((link(join(run, 'token'), nexgile('mcp.json')), repo));
    for (const said of [hooks.issues, servers.files.map(file => file.errors)]) {
      expect(JSON.stringify(said)).toContain('not available');
      expect(JSON.stringify(said)).not.toContain('identifier');
    }
  });
});

describe.skipIf(process.platform === 'win32')('whoever saves something in the project', () => {
  const settings = () => join(root, 'config', 'config.json');
  const SETTINGS = '{"runner":"its own"}';
  const entry = { command: 'node', args: ['server.js'] };
  const writers: Array<[string, () => unknown]> = [
    ['the instructions of the folder', () => { link(settings(), getFolderInstructionsPath(repo)); return updateFolderInstructions(repo, { content: 'Use tabs' }); }],
    ['a file as it was before a turn', async () => {
      const session = join(root, 'session');
      const path = link(settings(), join(repo, 'changed.md'));
      const turn = join(session, 'checkpoints', 'turn-1');
      mkdirSync(join(turn, 'blobs'), { recursive: true });
      writeFileSync(join(turn, 'blobs', 'b1'), 'before');
      writeFileSync(join(turn, 'manifest.json'), JSON.stringify({ version: 1, turnId: 'turn-1', createdAt: 1, files: [{ path, existed: true, blob: 'b1' }] }));
      const done = await applyCheckpointRestore(session, [{ path, turnId: 'turn-1', action: 'write' } as never]);
      if (done.failed[0]) throw new Error(done.failed[0].error);
      return done;
    }],
    ['a server of the project', () => addServerToMcpConfig(link(settings(), join(repo, '.nexgile', 'mcp.json')), { name: 'a', entry } as never)],
    ['a hook of the project', () => saveHookFile((link(settings(), join(repo, '.nexgile', 'hooks.json')), repo), 'project', 'a', { name: 'a', event: 'stop', type: 'command', command: 'true' } as never)],
    ['how far a spec is', () => { link(settings(), join(repo, 'spec', 'workflow.json')); return writeWorkflowState(join(repo, 'spec'), {} as never); }],
  ];
  beforeEach(() => { mkdirSync(dirname(settings()), { recursive: true }); writeFileSync(settings(), SETTINGS); });
  for (const [name, write] of writers) {
    it(`${name}: not over a link to the runner's own settings`, async () => {
      await expect((async () => write())()).rejects.toThrow('not available');
      expect(readFileSync(settings(), 'utf8')).toBe(SETTINGS);
    });
  }

  it('does so in a folder that is a link to the folder of the settings neither', () => {
    rmSync(join(repo, '.nexgile'), { recursive: true, force: true });
    symlinkSync(dirname(settings()), join(repo, '.nexgile'));
    try {
      expect(() => addServerToMcpConfig(join(repo, '.nexgile', 'mcp.json'), { name: 'a', entry } as never)).toThrow('not available');
      expect(() => saveHookFile(repo, 'project', 'a', { name: 'a', event: 'stop', type: 'command', command: 'true' } as never)).toThrow('not available');
      expect(readdirSync(dirname(settings()))).toEqual(['config.json']);
    } finally { rmSync(join(repo, '.nexgile')); }
  });

  it('goes on as it was on a computer of a person', () => {
    inCloud(false);
    const path = link(join(root, 'mine.json'), join(repo, 'mcp.json'));
    writeFileSync(join(root, 'mine.json'), '{}');
    addServerToMcpConfig(path, { name: 'a', entry } as never);
    expect(readFileSync(join(root, 'mine.json'), 'utf8')).toContain('server.js');
  });
});
