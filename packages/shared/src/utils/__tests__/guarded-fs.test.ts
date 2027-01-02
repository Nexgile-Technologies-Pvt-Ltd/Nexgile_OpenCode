/**
 * What the app reads and writes in a project's folders, where a commit or a command of an agent can put a link to anywhere: in the cloud nothing is behind a link to a
 * file of the runner or to the secrets of one person, for the app as for its agent. On the desktop a link is a link.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudDenyList, leadsToClosed, setCloudDenyList } from '../../agent/core/cloud-path-guard.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { buildSteeringContext } from '../../steering/inclusion.ts';
import { getFolderModesPath, loadCustomModes } from '../../modes/custom-modes-store.ts';
import * as guarded from '../guarded-fs.ts';
import * as guardedPromises from '../guarded-fs-promises.ts';

const SECRET = 'kept for one person';
const saved = process.env.NEXGILE_SANDBOX_REQUIRED;
let root: string;
let project: string;
let closed: string;
let config: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'guarded-fs-'));
  project = join(root, 'project');
  closed = join(root, 'secrets');
  config = join(root, 'config');
  for (const folder of [join(project, '.nexgile'), join(closed, 'steering'), config]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(closed, 'token'), SECRET);
  writeFileSync(join(closed, 'steering', 'rule.md'), `---\ninclusion: always\n---\n${SECRET}\n`);
  writeFileSync(join(config, 'config.json'), '{"ownerOnly":true}');
  writeFileSync(join(project, 'own.md'), 'own');
  process.env.NEXGILE_SANDBOX_REQUIRED = '1';
  setCloudDenyList([...cloudDenyList({ dataDir: join(root, 'data'), configDir: config, homeDir: join(root, 'home') }), { path: closed, pathClass: 'run', kind: 'tree' }]);
});
afterEach(() => {
  setCloudDenyList(null);
  if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED;
  else process.env.NEXGILE_SANDBOX_REQUIRED = saved;
  rmSync(root, { recursive: true, force: true });
});

const gone = (act: () => unknown) => {
  try {
    act();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code;
  }
  return 'done';
};
const goneLater = (act: Promise<unknown>) => act.then(() => 'done', (error: NodeJS.ErrnoException) => error.code);

// The deny list is of the runner's Linux image; on a Mac the same links work, on Windows a link takes rights that a test has not
describe.skipIf(process.platform === 'win32')('a link to what is closed in the cloud', () => {
  it('is a place where nothing is, whatever reads it', async () => {
    const [file, folder, top] = [join(project, 'AGENTS.md'), join(project, '.nexgile', 'skills'), join(project, '.nexgile', 'mcp.json')];
    symlinkSync(join(closed, 'token'), file);
    symlinkSync(closed, folder);
    symlinkSync(join(config, 'config.json'), top);
    for (const path of [file, join(folder, 'token'), top]) {
      expect(guarded.existsSync(path)).toBe(false);
      expect(gone(() => guarded.readFileSync(path, 'utf8'))).toBe('ENOENT');
      expect(gone(() => guarded.statSync(path))).toBe('ENOENT');
      expect(guarded.statSync(path, { throwIfNoEntry: false })).toBeUndefined();
      expect(gone(() => guarded.openSync(path, 'r'))).toBe('ENOENT');
      expect(gone(() => guarded.copyFileSync(path, join(project, 'copy')))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.readFile(path, 'utf8'))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.stat(path))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.open(path))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.access(path))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.copyFile(path, join(project, 'copy')))).toBe('ENOENT');
    }
    expect(gone(() => guarded.readdirSync(folder))).toBe('ENOENT');
    expect(await goneLater(guardedPromises.readdir(folder))).toBe('ENOENT');
    expect(existsSync(join(project, 'copy'))).toBe(false);
  });

  it('is no way to write, move or remove anything there', async () => {
    const folder = join(project, '.nexgile', 'steering');
    symlinkSync(closed, folder);
    symlinkSync(join(config, 'config.json'), join(project, 'settings.json'));
    for (const path of [join(folder, 'token'), join(folder, 'new.md'), join(project, 'settings.json')]) {
      expect(gone(() => guarded.writeFileSync(path, 'mine'))).toBe('ENOENT');
      expect(gone(() => guarded.writeFileSync(path, 'mine', { flag: 'a' }))).toBe('ENOENT');
      expect(gone(() => guarded.copyFileSync(join(project, 'own.md'), path))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.writeFile(path, 'mine'))).toBe('ENOENT');
      expect(await goneLater(guardedPromises.appendFile(path, 'mine'))).toBe('ENOENT');
    }
    for (const act of [
      () => guarded.mkdirSync(join(folder, 'new')), () => guarded.rmSync(join(folder, 'token')), () => guarded.unlinkSync(join(folder, 'token')), () => guarded.rmdirSync(join(folder, 'steering')),
      () => guarded.renameSync(join(folder, 'token'), join(project, 'token')), () => guarded.renameSync(join(project, 'own.md'), join(folder, 'own.md')), () => guarded.cpSync(folder, join(project, 'copy'), { recursive: true }),
    ]) expect(gone(act)).toBe('ENOENT');
    expect(gone(() => guarded.rmSync(join(folder, 'token'), { force: true }))).toBe('done');
    for (const act of [guardedPromises.mkdir(join(folder, 'new')), guardedPromises.rm(join(folder, 'token')), guardedPromises.unlink(join(folder, 'token')), guardedPromises.rename(join(folder, 'token'), join(project, 'token'))]) expect(await goneLater(act)).toBe('ENOENT');
    expect(readdirSync(closed).sort()).toEqual(['steering', 'token']);
    expect(readFileSync(join(closed, 'token'), 'utf8')).toBe(SECRET);
    expect(readFileSync(join(config, 'config.json'), 'utf8')).toBe('{"ownerOnly":true}');
  });

  it('goes itself when somebody removes it', () => {
    const folder = join(project, '.nexgile', 'steering');
    symlinkSync(closed, folder);
    guarded.rmSync(folder, { recursive: true });
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(closed, 'token'), 'utf8')).toBe(SECRET);
  });

  it('never reaches the words of the agent, as a rule or as a mode', () => {
    addTrustedFolder(project);
    try {
      symlinkSync(join(closed, 'token'), join(project, 'AGENTS.md'));
      symlinkSync(join(closed, 'steering'), join(project, '.nexgile', 'steering'));
      const steering = () => buildSteeringContext({ projectRoot: project, message: 'hello', globalDir: join(root, 'none'), globalAgentsMdPath: join(root, 'none.md') });
      const modes = () => loadCustomModes({ projectRoot: project });
      writeFileSync(join(closed, 'modes.yaml'), `customModes:\n  - slug: mine\n    name: Mine\n    roleDefinition: ${SECRET}\n    groups: [read]\n`);
      symlinkSync(join(closed, 'modes.yaml'), getFolderModesPath(project));
      expect(JSON.stringify([steering(), modes()])).not.toContain(SECRET);
      // the same text in files of the project: this is where it would have come
      for (const [from, to] of [[join(closed, 'token'), join(project, 'AGENTS.md')], [join(closed, 'modes.yaml'), getFolderModesPath(project)]] as const) {
        rmSync(to);
        copyFileSync(from, to);
      }
      expect(JSON.stringify(steering())).toContain(SECRET);
      expect(JSON.stringify(modes())).toContain(SECRET);
    } finally {
      removeTrustedFolder(project);
    }
  });
});

describe('everything else', () => {
  it('reads and writes as ever: a link inside the project, a file of the app by its own name, a new file', async () => {
    writeFileSync(join(project, 'long.md'), 'a text that is longer than the next one');
    if (process.platform !== 'win32') {
      symlinkSync('own.md', join(project, 'link.md'));
      expect(guarded.readFileSync(join(project, 'link.md'), 'utf8')).toBe('own');
      guarded.writeFileSync(join(project, 'link.md'), 'changed');
      expect(readFileSync(join(project, 'own.md'), 'utf8')).toBe('changed');
    }
    guarded.writeFileSync(join(project, 'long.md'), 'short');
    expect(guarded.readFileSync(join(project, 'long.md'), 'utf8')).toBe('short');
    await guardedPromises.writeFile(join(project, 'long.md'), 'new');
    expect(await guardedPromises.readFile(join(project, 'long.md'), 'utf8')).toBe('new');
    guarded.writeFileSync(join(project, 'new.bin'), Buffer.from([1, 2, 3]), { mode: 0o600 });
    expect([...guarded.readFileSync(join(project, 'new.bin'))]).toEqual([1, 2, 3]);
    guarded.writeFileSync(join(project, 'log'), 'one,', { flag: 'a' });
    await guardedPromises.appendFile(join(project, 'log'), 'two,', 'utf8');
    await guardedPromises.writeFile(join(project, 'log'), 'three', { flag: 'a' });
    expect(readFileSync(join(project, 'log'), 'utf8')).toBe('one,two,three');
    expect(gone(() => guarded.writeFileSync(join(project, 'log'), 'four', { flag: 'wx' }))).toBe('EEXIST');
    expect(await goneLater(guardedPromises.writeFile(join(project, 'log'), 'four', { flag: 'wx' }))).toBe('EEXIST');
    guarded.copyFileSync(join(project, 'log'), join(project, 'long.md'));
    guarded.copyFileSync(join(project, 'log'), join(project, 'log'));
    await guardedPromises.copyFile(join(project, 'log'), join(project, 'other', '..', 'log.2'));
    expect(['log', 'long.md', 'log.2'].map((name) => readFileSync(join(project, name), 'utf8'))).toEqual(Array(3).fill('one,two,three'));
    expect(gone(() => guarded.copyFileSync(join(project, 'log'), join(project, 'log.2'), guarded.constants.COPYFILE_EXCL))).toBe('EEXIST');
    expect(guarded.readFileSync(join(config, 'config.json'), 'utf8')).toBe('{"ownerOnly":true}');
    expect(gone(() => guarded.readFileSync(join(project, 'nothing')))).toBe('ENOENT');
    expect(gone(() => guarded.readFileSync(project))).toBe('EISDIR');
    expect(await goneLater(guardedPromises.readFile(project))).toBe('EISDIR');
  });

  it.skipIf(process.platform === 'win32')('a pipe with the name of a file holds nobody up', async () => {
    const pipe = join(project, 'AGENTS.md');
    expect(Bun.spawnSync(['mkfifo', pipe]).exitCode).toBe(0);
    expect(gone(() => guarded.readFileSync(pipe, 'utf8'))).not.toBe('ENOENT');
    expect(await Promise.race([goneLater(guardedPromises.readFile(pipe, 'utf8')), Bun.sleep(2_000).then(() => 'held')])).not.toBe('held');
  });

  it('on the desktop a link leads where it leads', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED;
    expect(leadsToClosed(join(project, 'AGENTS.md'))).toBe(false);
    if (process.platform === 'win32') return;
    symlinkSync(join(closed, 'token'), join(project, 'AGENTS.md'));
    expect(guarded.readFileSync(join(project, 'AGENTS.md'), 'utf8')).toBe(SECRET);
  });
});
