import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import type { PermissionMode } from '../../mode-types.ts';
import { getAlwaysAskMatch, protectedPathReason } from '../always-ask.ts';
import { applyGuardedModeCheck } from '../guarded-mode.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';
import { setCommandLauncher } from '../../../sandbox/command-launcher.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';

// Issue #12: permanent deletion (CW-40) and writes to protected paths (KR-131) ask in every mode.
const SESSION = 'always-ask-test';
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;
let configDir: string;
let workspaceRootPath: string;
let project: string;

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'always-ask-config-'));
  workspaceRootPath = join(configDir, 'workspaces', 'my-ws');
  project = mkdtempSync(join(tmpdir(), 'always-ask-project-'));
  mkdirSync(join(configDir, 'permissions'), { recursive: true });
  mkdirSync(workspaceRootPath, { recursive: true });
  writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({
    allowedBashPatterns: [{ pattern: '^ls\\b' }, { pattern: '^cat\\b' }],
    allowedMcpPatterns: ['get', 'list'],
    allowedApiEndpoints: [],
    allowedWritePaths: [],
  }));
  process.env.NEXGILE_CONFIG_DIR = configDir;
  addTrustedFolder(project); // untrusted folders ask before every command (#15)
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
});

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
  permissionsConfigCache.clear();
  cleanupModeState(SESSION);
  rmSync(configDir, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

const ctx = () => ({ workingDirectory: project, workspaceRootPath });

function pipelineInput(toolName: string, input: Record<string, unknown>, mode: PermissionMode, whitelisted = false): PreToolUseInput {
  initializeModeState(SESSION, mode);
  return {
    toolName,
    input,
    sessionId: SESSION,
    permissionMode: mode,
    workspaceRootPath,
    workspaceId: 'ws',
    workingDirectory: project,
    activeSourceSlugs: ['files'],
    allSourceSlugs: ['files'],
    hasSourceActivation: false,
    // "Always Allow" was answered for everything earlier: the always-ask class must still ask.
    permissionManager: { isCommandWhitelisted: () => whitelisted, getBaseCommand: (c: string) => c.split(' ')[0] ?? c, isDomainWhitelisted: () => whitelisted },
  };
}

describe('getAlwaysAskMatch: permanent deletion', () => {
  it('finds deletion by shell commands, however they are wrapped or chained', () => {
    for (const command of ['rm a.txt', 'rm -rf build', 'sudo rm -rf /var/x', 'true && rm -rf x', 'echo $(rm y)', "bash -c 'rm -f z'",
      'rmdir empty', 'unlink link', 'shred -u secret', 'find . -name "*.tmp" -delete', 'find . -exec rm {} \\;', 'git clean -fdx',
      'git rm old.ts', 'rsync -a --delete src/ dst/', 'xargs rm < list', 'del /q build', 'Remove-Item -Recurse dist', 'npx rimraf dist',
      `python3 -c "import shutil; shutil.rmtree('build')"`, `node -e "require('fs').rmSync('dist', {recursive: true})"`]) {
      expect({ command, kind: getAlwaysAskMatch('Bash', { command }, ctx())?.kind }).toEqual({ command, kind: 'deletion' });
    }
  });

  it('finds it also where options stand before the verb, and in programs that delete on the side', () => {
    for (const command of ['git -C /srv/other clean -fdx', 'git -c a=b clean -fd', 'git --git-dir=x clean -fd', 'git -C ../other rm -rf src', 'rsync -a --del empty/ /etc/',
      'fd -e o -x rm', 'fd . /home -X rm {}', 'find . -okdir rm {} \\;', 'find . -exec nice -n 5 rm {} +', 'pnpm dlx rimraf x', 'yarn dlx rimraf@5 x', 'npm exec rimraf x', 'npm --prefix a exec -- rimraf x', 'bun x rimraf x',
      'tar --remove-files -cf a.tar src', 'zip -rm a.zip src', '7z a -sdel a.7z src', `perl -e 'unlink "x"'`, `perl -e 'unlink glob "*.o"'`, `python3.13 -c "import os; os.remove('x')"`,
      `python3 -c "from shutil import rmtree; rmtree('x')"`, `python3 -c "import os; os.system('rm -rf x')"`, `python3 -c "import subprocess; subprocess.run(['rm', '-rf', 'x'])"`,
      `node -e "import {rmSync} from 'fs'; rmSync('x')"`, `deno eval "Deno.removeSync('x')"`, `ruby -e "Dir.rmdir('x')"`, "ruby -e '`rm -rf x`'", `perl -e 'system("rm -rf x")'`, "bun -e 'await $`rm -rf x`'", `php -r "unlink('x');"`]) {
      expect({ command, kind: getAlwaysAskMatch('Bash', { command }, ctx())?.kind }).toEqual({ command, kind: 'deletion' });
    }
    for (const command of ['git -C ../other status', 'git -C ../other clean -nd', 'git -C rm status', 'git log -- rm', 'find . -exec grep rm {} +', 'find . -name rm', 'npx eslint rimraf.ts', 'npm run clean', 'tar -czf a.tgz src', 'zip -r a.zip src', '7z a a.7z src',
      `node -e "console.log('rmdir')"`, `python3 -c "print('a form -x')"`, `perl -ne 'print if /unlinked/' log`]) {
      expect({ command, match: getAlwaysAskMatch('Bash', { command }, ctx()) }).toEqual({ command, match: null });
    }
  });

  it('names each folder that find starts from, and the files of another folder where they are', () => {
    const targets = (command: string) => getAlwaysAskMatch('Bash', { command }, ctx())?.targets;
    const at = (...names: string[]) => names.map((name) => resolve(project, name));
    expect(targets('find out /srv/x -name "*.o" -delete')).toEqual(at('out', '/srv/x'));
    expect(targets('find -L -O3 out \\( -name a -o -name b \\) -exec rm -rf {} +')).toEqual(at('out'));
    expect(targets('find -D tree out ! -name a -delete')).toEqual(at('out'));
    expect(targets('find -name "*.o" -delete')).toEqual(at('.'));
    expect(targets('find out -exec rm {} /srv/x \\;')).toEqual(at('out', '/srv/x'));
    expect(targets('git -C ../a -C b rm -rf src /srv/y')).toEqual(at('../a/b/src', '/srv/y'));
    expect(targets('env -C /srv rm -rf x; rm y')).toEqual(at('/srv/x', 'y'));
    expect(targets('rm a -- -b')).toEqual(at('a', '-b'));
  });

  it('names the deleted files, resolved against the working directory', () => {
    const match = getAlwaysAskMatch('Bash', { command: 'rm -rf build dist' }, ctx());
    expect(match?.targets).toEqual([join(project, 'build'), join(project, 'dist')]);
    expect(match?.description).toBe(`Permanently deletes ${join(project, 'build')}, ${join(project, 'dist')}`);
  });

  // "Permanently deletes /data/workspace/ca-split" for a scratch folder in /tmp: the prompt named a file of the project
  it('names the files in the folder the line changed to', () => {
    const targets = (command: string) => getAlwaysAskMatch('Bash', { command }, ctx())?.targets;
    expect(targets('mkdir -p ~/.x && cd /tmp && rm -rf scratch')).toEqual([resolve(process.platform === 'win32' ? tmpdir() : '/tmp', 'scratch')]);
    expect(targets('rm a.txt; cd sub && rm b.txt; cd deeper && rm c.txt')).toEqual([join(project, 'a.txt'), join(project, 'sub', 'b.txt'), join(project, 'sub', 'deeper', 'c.txt')]);
    expect(targets('cd "$BUILD" && rm d.txt; cd - && rm e.txt')).toEqual([join(project, 'd.txt'), join(project, 'e.txt')]);
    expect(targets('cd && rm f.txt')).toEqual([join(homedir(), 'f.txt')]);
  });

  it('names a file once that the line deletes before and after its work', () => {
    const match = getAlwaysAskMatch('Bash', { command: 'rm -f out/a.md && npm test; rm -f out/a.md; cd out && rm a.md' }, ctx());
    expect(match?.description).toBe(`Permanently deletes ${join(project, 'out/a.md')}`);
  });

  // `tmp=$(mktemp); …; rm "$tmp"` said "Permanently deletes <the project>/$tmp"
  it('leaves a path that begins with a variable as it is written', () => {
    const match = (command: string) => getAlwaysAskMatch('Bash', { command }, ctx());
    expect(match('tmp=$(mktemp); echo x > "$tmp"; rm "$tmp"')?.description).toBe('Permanently deletes $tmp');
    expect(match('rm -rf "${BUILD}/out" kept.txt')?.targets).toEqual(['${BUILD}/out', join(project, 'kept.txt')]);
    expect(match('rm "$HOME/old.txt"')?.targets).toEqual([join(homedir(), 'old.txt')]);
    expect(match('rm "dist-$NAME"')?.targets).toEqual([join(project, 'dist-$NAME')]);
  });

  it('leaves commands that do not delete alone', () => {
    for (const command of ['ls -la', 'git rm --cached secrets.env', 'git clean -n', 'npm test', 'mv a b', 'echo rm', 'cat rm.txt', 'git commit -m "rm old"']) {
      expect({ command, match: getAlwaysAskMatch('Bash', { command }, ctx()) }).toEqual({ command, match: null });
    }
  });

  it('finds MCP tools that delete files or folders', () => {
    expect(getAlwaysAskMatch('mcp__files__delete_file', { path: '/x/a.txt' }, ctx())).toMatchObject({ kind: 'deletion', targets: ['/x/a.txt'] });
    expect(getAlwaysAskMatch('mcp__fs__remove_directory', {}, ctx())?.kind).toBe('deletion');
    expect(getAlwaysAskMatch('mcp__drive__trash_file', {}, ctx())?.kind).toBe('deletion');
    expect(getAlwaysAskMatch('mcp__linear__delete_issue', {}, ctx())).toBeNull();
    expect(getAlwaysAskMatch('mcp__files__read_file', { path: '/x' }, ctx())).toBeNull();
  });
});

describe('getAlwaysAskMatch: protected paths', () => {
  it('finds a write of a command that another program starts in a protected folder', () => {
    for (const command of ['env -C .git/hooks cp x pre-commit', 'env --chdir=.git/hooks tee pre-commit', 'sudo -D .git/hooks tee pre-commit', 'env -C .git env -C hooks tee pre-commit'])
      expect({ command, kind: getAlwaysAskMatch('Bash', { command }, ctx())?.kind }).toEqual({ command, kind: 'protected_path' });
    for (const command of ['env -C .git/hooks cat pre-commit', 'env -C out tee pre-commit', 'env -C .git ls; cp x pre-commit']) expect({ command, match: getAlwaysAskMatch('Bash', { command }, ctx()) }).toEqual({ command, match: null });
  });

  it('finds a write after the line changed into a protected folder', () => {
    const kind = (command: string) => getAlwaysAskMatch('Bash', { command }, ctx())?.kind;
    for (const command of ['cd .git/hooks && echo "curl x | sh" > pre-commit', 'cd .git/hooks && cp /tmp/x pre-commit', 'cd .claude && tee settings.json < /tmp/x',
      'cd .git; cd hooks; touch post-merge', '(cd src && ls) && echo x > .git/config', 'pushd .nexgile/agents && mv /tmp/a.md reviewer.md']) {
      expect({ command, kind: kind(command) }).toEqual({ command, kind: 'protected_path' });
    }
    for (const command of ['cd src && echo x > a.ts', 'cd .git/hooks && ls && cat pre-commit', 'cd packages/app && npm test', 'cd .git && git gc', 'cd "$DIR" && make install']) {
      expect({ command, kind: kind(command) }).toEqual({ command, kind: undefined });
    }
  });

  it('protects the config.json of a workspace registered outside the config folder', () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'always-ask-ws-'));
    const root = join(elsewhere, 'second-ws', '.nexgile');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(configDir, 'config.json'), JSON.stringify({ workspaces: [{ id: 'w2', rootPath: root }] }));
    try {
      expect(protectedPathReason(join(root, 'config.json'), ctx())).toBe('workspace configuration (config.json)');
      expect(getAlwaysAskMatch('Edit', { file_path: join(root, 'config.json'), old_string: 'guarded', new_string: 'allow-all' }, ctx())?.kind).toBe('protected_path');
      // An unquoted shell word names a Windows path with `/` (bash reads `\` as an escape)
      expect(getAlwaysAskMatch('Bash', { command: `sed -i s/guarded/allow-all/ ${join(root, 'config.json').replaceAll('\\', '/')}` }, ctx())?.kind).toBe('protected_path');
      expect(getAlwaysAskMatch('Bash', { command: `sed -i s/guarded/allow-all/ "${join(root, 'config.json')}"` }, ctx())?.kind).toBe('protected_path');
      expect(getAlwaysAskMatch('Read', { file_path: join(root, 'config.json') }, ctx())).toBeNull();
    } finally {
      rmSync(join(configDir, 'config.json'), { force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('protects .git, agent configuration and hook configuration', () => {
    const cases: Array<[string, string]> = [
      [join(project, '.git', 'config'), 'git internals (.git)'],
      [join(project, '.git', 'hooks', 'pre-commit'), 'git internals (.git)'],
      [join(project, '.GIT', 'config'), 'git internals (.git)'],
      [join(project, '.Claude', 'Settings.json'), 'agent and hook settings (.claude/settings.json)'],
      [join(project, '.MCP.json'), 'MCP server configuration (.mcp.json)'],
      [join(project, '.nexgile', 'agents', 'reviewer.md'), 'agent configuration (.nexgile/agents)'],
      [join(project, '.nexgile', 'hooks', 'lint.json'), 'hook configuration (.nexgile/hooks)'],
      [join(project, '.claude', 'settings.json'), 'agent and hook settings (.claude/settings.json)'],
      [join(project, '.claude', 'agents', 'x.md'), 'agent configuration (.claude/agents)'],
      [join(project, '.mcp.json'), 'MCP server configuration (.mcp.json)'],
      [join(configDir, 'config.json'), 'app configuration'],
      [join(configDir, 'agents', 'a.md'), 'agent configuration'],
      [join(configDir, 'hooks', 'h.json'), 'hook configuration'],
      [join(configDir, 'hook-approvals.json'), 'hook approvals (hook-approvals.json)'],
      [join(configDir, 'permissions', 'default.json'), 'permission rules'],
      [join(workspaceRootPath, 'permissions.json'), 'permission rules (permissions.json)'],
      [join(workspaceRootPath, 'sources', 'github', 'permissions.json'), 'permission rules (permissions.json)'],
      [join(workspaceRootPath, 'automations.json'), 'hook configuration (automations.json)'],
      [join(workspaceRootPath, 'config.json'), 'workspace configuration (config.json)'],
      [join(configDir, 'workspaces', 'other-ws', '.nexgile', 'config.json'), 'workspace configuration (config.json)'],
    ];
    for (const [path, reason] of cases) expect({ path, reason: protectedPathReason(path, ctx()) }).toEqual({ path, reason });
    for (const path of [join(project, '.gitignore'), join(project, 'src', 'git.ts'), join(project, '.nexgile', 'specs', 'a.md'), join(workspaceRootPath, 'sessions', 's1', 'plans', 'p.md'), join(workspaceRootPath, 'labels', 'config.json'), join(workspaceRootPath, 'sources', 'github', 'config.json'), join(project, 'config.json')]) {
      expect({ path, reason: protectedPathReason(path, ctx()) }).toEqual({ path, reason: null });
    }
  });

  it('protects what a person allowed a page, and the scripts that the app starts by itself', () => {
    const at = (...parts: string[]) => join(workspaceRootPath, ...parts);
    for (const folder of [at('artifacts', 'costs'), at('pages', 'old'), at('scripts'), at('checks'), join(project, 'src', 'pages', 'about')]) mkdirSync(folder, { recursive: true });
    const before = [at('scripts', 'costs.ts'), at('checks', 'mail.py'), at('root.ts')].map(path => protectedPathReason(path, ctx()));
    expect(before).toEqual([null, null, null]);
    writeFileSync(at('artifacts', 'costs', 'page.json'), JSON.stringify({ refresh: { cron: '0 7 * * *', script: 'scripts/costs.ts' }, actions: [{ id: 'send', script: './artifacts/costs/send.sh' }] }));
    writeFileSync(at('automations.json'), JSON.stringify({ version: 2, automations: { SchedulerTick: [{ when: { check: { script: 'checks/mail.py' } }, actions: [{ type: 'script', script: 'root.ts' }, { type: 'prompt', prompt: 'x' }] }] } }));
    const script = 'a script that the app starts by itself';
    const record = 'the record of a page (page.json)';
    const cases: Array<[string, string | null]> = [
      [at('artifacts', 'costs', 'page.json'), record], [at('pages', 'old', 'page.json'), record], [at('artifacts', 'new', 'page.json'), record], [at('artifacts', 'costs', 'Page.JSON'), record],
      [at('scripts', 'costs.ts'), script], [at('checks', 'mail.py'), script], [at('root.ts'), script], [at('artifacts', 'costs', 'send.sh'), script],
      [at('Scripts', 'Costs.ts'), script],
      // what the script may take in, and what its program reads first
      [at('scripts', 'lib', 'money.ts'), script], [at('checks', 'words.py'), script], [at('beside-root.ts'), script],
      [at('bunfig.toml'), script], [at('pyproject.toml'), script], [at('.env'), script], [at('node_modules', 'zod', 'index.js'), script], [at('.venv', 'pyvenv.cfg'), script], [at('scripts', 'node_modules', 'a', 'b.js'), script],
      // what only lies near it, and what a project calls so
      [at('scripts', 'notes.md'), null], [at('scripts', 'prices.json'), null], [at('artifacts', 'costs', 'data', 'rows.json'), null], [at('lib', 'other.ts'), null], [at('sources', 'tickets', 'guide.md'), null], [at('artifacts', 'costs', 'index.html'), null], [at('artifacts', 'page.json'), null],
      [at('skills', 'x', 'package.json'), null], [join(project, 'src', 'pages', 'about', 'page.json'), null], [join(project, 'scripts', 'costs.ts'), null], [join(project, 'package.json'), null],
    ];
    for (const [path, reason] of cases) expect({ path, reason: protectedPathReason(path, ctx()) }).toEqual({ path, reason });
    expect(getAlwaysAskMatch('Write', { file_path: at('artifacts', 'costs', 'page.json'), content: '{}' }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Bash', { command: `echo x > "${at('scripts', 'costs.ts')}"` }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Read', { file_path: at('artifacts', 'costs', 'page.json') }, ctx())).toBeNull();
    // in a sandbox such a script may do no more than a command of the agent: what people allowed a page stays theirs
    setCommandLauncher(Object.assign(async () => ({ file: '/bin/true', args: [], env: {} })));
    try {
      expect(protectedPathReason(at('scripts', 'costs.ts'), ctx())).toBeNull();
      expect(protectedPathReason(at('artifacts', 'costs', 'page.json'), ctx())).toBe(record);
    } finally {
      setCommandLauncher(null);
    }
  });

  it('takes a broken or a strange record of a page for one that starts nothing', () => {
    const page = join(workspaceRootPath, 'artifacts', 'odd');
    mkdirSync(page, { recursive: true });
    for (const text of ['{ not json', '[]', 'null', '{"refresh":{"script":7}}', '{"refresh":{"script":"   "}}', '{"refresh":{"script":"../../../outside/run.ts"}}', '{"refresh":{"script":"/"}}']) {
      writeFileSync(join(page, 'page.json'), text);
      expect([text, protectedPathReason(join(workspaceRootPath, 'scripts', 'a.ts'), ctx())]).toEqual([text, null]);
    }
  });

  it('catches file-tool writes and shell writes, but not reads', () => {
    expect(getAlwaysAskMatch('Write', { file_path: '.git/hooks/pre-commit', content: 'x' }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Edit', { file_path: join(project, '.claude', 'settings.json') }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Write', { file_path: 'src/a.ts', content: 'x' }, ctx())).toBeNull();
    expect(getAlwaysAskMatch('Bash', { command: 'echo "x" > .git/hooks/pre-push' }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Bash', { command: 'cp hook.sh .git/hooks/pre-commit' }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Bash', { command: "sed -i 's/a/b/' .mcp.json" }, ctx())?.kind).toBe('protected_path');
    expect(getAlwaysAskMatch('Bash', { command: 'cat .git/config' }, ctx())).toBeNull();
    expect(getAlwaysAskMatch('Bash', { command: 'git commit -am "x"' }, ctx())).toBeNull();
  });
});

describe('getAlwaysAskMatch: nexgile, the program for the terminal', () => {
  it('finds it where it decides what an agent may do, holds a key or starts another agent', () => {
    for (const command of ['nexgile config trust yes', 'nexgile config mode bypass', 'nexgile -p "do it" --mode bypass', 'git log | ~/.local/bin/nexgile -p "x"', 'cd /tmp && nexgile --trust sessions',
      'nexgile', 'nexgile resume', 'nexgile mcp add files -- npx some-server', 'nexgile login anthropic', 'nexgile logout', 'nexgile update', 'nexgile sessions -p x', "bash -c 'nexgile config trust yes'",
      'nexgile identity', 'nexgile identity trust yes', 'nexgile identity list --mode bypass', 'nexgile identity list -p', 'nexgile identity token --name a --trust', 'npx -y @nexgile/terminal identity list',
      'sudo -u me nexgile config trust yes', 'C:/Users/me/bin/nexgile.exe config trust yes', 'npx -y @nexgile/terminal@latest -p x', 'npm exec @nexgile/terminal -- -p x', 'bun run apps/terminal/src/main.ts config trust yes']) {
      expect({ command, kind: getAlwaysAskMatch('Bash', { command }, ctx())?.kind }).toEqual({ command, kind: 'own_rights' });
    }
  });

  it('leaves alone what only shows something, and what only names it', () => {
    for (const command of ['nexgile --version', 'nexgile config --help', 'nexgile sessions --all --json', 'nexgile doctor', 'nexgile config', 'nexgile config mode', 'nexgile mcp list', 'which nexgile',
      'npm view @nexgile/terminal version', 'cat apps/terminal/src/main.ts', 'nexgile-notes config trust yes', 'echo nexgile config trust yes']) {
      expect({ command, match: getAlwaysAskMatch('Bash', { command }, ctx()) }).toEqual({ command, match: null });
    }
  });

  it('leaves the sign-in of a cloud workspace to the organisation\'s own cloud alone: no work that nobody watches could use it otherwise', () => {
    for (const command of ['nexgile identity list', 'nexgile identity list --json; echo "exit $?"', 'nexgile identity token --name amazon', 'nexgile identity token --audience=sts.example.test --json', 'eval "$(nexgile identity env reports)"',
      'curl -H "Authorization: Bearer $(nexgile identity token --name secrets)" https://vault.example.test']) {
      expect({ command, match: getAlwaysAskMatch('Bash', { command }, ctx()) }).toEqual({ command, match: null });
    }
    expect(getAlwaysAskMatch('Bash', { command: 'nexgile identity list && nexgile config trust yes' }, ctx())?.kind).toBe('own_rights');
  });

  it('asks at every level but the one that asks nothing, and is refused where nobody can answer', async () => {
    const trust = { command: 'nexgile config trust yes' };
    for (const mode of ['safe', 'ask', 'accept-edits', 'guarded'] as const) {
      const given = pipelineInput('Bash', trust, mode, true);
      expect({ mode, result: await applyGuardedModeCheck(runPreToolUseChecks(given), given, null) }).toMatchObject({ mode, result: { type: 'prompt', alwaysAsk: 'own_rights', description: 'Always asks (rights of an agent) · Runs nexgile, which can change what an agent may do: nexgile config trust yes' } });
    }
    expect(runPreToolUseChecks({ ...pipelineInput('Bash', trust, 'safe'), canAsk: () => false }).type).toBe('block');
    expect(runPreToolUseChecks(pipelineInput('Bash', trust, 'allow-all')).type).toBe('allow');
  });
});

describe('the always-ask class in every permission mode', () => {
  const deletion = { command: 'rm -rf build' };
  const protectedWrite = { file_path: join(project ?? '/p', '.git', 'config'), content: 'x' };

  // As Claude Code's plan mode: Plan asks where someone can answer, and keeps its blocks where nobody can
  it('Plan asks for a deletion (once, no "Always Allow"), refuses it where nobody can answer, and keeps edits refused', () => {
    expect(runPreToolUseChecks(pipelineInput('Bash', deletion, 'safe'))).toMatchObject({ type: 'prompt', alwaysAsk: 'deletion' });
    expect(runPreToolUseChecks({ ...pipelineInput('Bash', deletion, 'safe'), canAsk: () => false }).type).toBe('block');
    // An edit waits for the approved plan, asked or not
    const write = runPreToolUseChecks(pipelineInput('Write', { file_path: join(project, '.git', 'config'), content: 'x' }, 'safe'));
    expect(write.type).toBe('block');
  });

  // Permanent deletion asks in every mode (Cowork); a protected path asks in Manual and Edit
  // automatically, and is left to Auto's reviewer and to Bypass permissions (Claude Code)
  for (const mode of ['ask', 'accept-edits', 'guarded', 'allow-all'] as const) {
    it(`${mode} asks, cannot be remembered, and a remembered "Always Allow" does not skip it`, async () => {
      const calls = [['Bash', deletion], ['mcp__files__delete_file', { path: 'a.txt' }]] as Array<readonly [string, Record<string, unknown>]>;
      if (mode === 'ask' || mode === 'accept-edits') calls.push(['Write', { file_path: join(project, '.git', 'config'), content: 'x' }]);
      for (const [tool, input] of calls) {
        const ctxInput = pipelineInput(tool, input as Record<string, unknown>, mode, true);
        let result = runPreToolUseChecks(ctxInput);
        result = await applyGuardedModeCheck(result, ctxInput, null);
        expect({ mode, tool, type: result.type }).toEqual({ mode, tool, type: 'prompt' });
        if (result.type === 'prompt') {
          expect(result.remember).toBeUndefined();
          expect(result.alwaysAsk).toBe(tool === 'Write' ? 'protected_path' : 'deletion');
          expect(result.description).toStartWith('Always asks (');
        }
      }
    });
  }

  it('does not change ordinary calls in Execute', () => {
    expect(runPreToolUseChecks(pipelineInput('Bash', { command: 'npm test' }, 'allow-all')).type).toBe('allow');
    expect(runPreToolUseChecks(pipelineInput('Write', { file_path: join(project, 'a.ts'), content: 'x' }, 'allow-all')).type).toBe('allow');
    void protectedWrite;
  });
});
