// bun test packages/shared/src/agent/auto-mode/__tests__/grants.test.ts

import path from 'path';

import { describe, expect, it } from 'bun:test';

import { detectCatastrophicCommand } from '../../auto-approve/catastrophic-commands.ts';
import { getCommandDecision } from '../../auto-approve/commands.ts';
import { isArbitraryExecutionPrefix, isArbitraryExecutionShellRule, isCriticalPathRemoval } from '../grants.ts';

/**
 * Auto mode's two tightenings (AC-8, AC-9): a critical-path removal is never
 * approved without a person, and a grant that approves arbitrary execution
 * does not approve a command. Both only ever turn an approval into a prompt,
 * and neither touches what the user saved.
 *
 * Ported from the Coding Agent's `autoModeGrants.spec.ts`. The source decided
 * again through its own settings matrix and rule engine
 * (`checkAutoApproval`, `decidePermission`); those are not ported, so the rows
 * that need them ask `settingsApprove` instead: the source matrix's decision
 * for a command, built from the pieces this repository already ported (a
 * catastrophic deletion is never approved, then the allow and deny prefixes).
 */

const CWD = path.resolve('/home/me/app');
const HOME = path.resolve('/home/me');
const WINDOWS = { cwd: 'C:\\Users\\me\\src\\app', homeDir: 'C:\\Users\\me' };

/**
 * What the source's settings matrix decides for a command with execute
 * auto-approve on (`checkAutoApproval`): never a catastrophic deletion, in the
 * default reading; otherwise the allowlist's and denylist's decision.
 */
function settingsApprove(text: string, allowedCommands: string[], cwd: string = CWD): boolean {
  return (
    detectCatastrophicCommand(text, { cwd }) === undefined &&
    getCommandDecision(text, allowedCommands, []) === 'auto_approve'
  );
}

/** The allowlist with every arbitrary-execution entry left out (the source's `withoutArbitraryExecutionCommands`). */
const narrowed = (allowedCommands: string[]) => allowedCommands.filter((entry) => !isArbitraryExecutionPrefix(entry));

describe('isCriticalPathRemoval', () => {
  it.each([
    'rm -rf ~',
    'rm -rf /',
    'rm -rf /data',
    'rm -rf "$BUILD_DIR"',
    'rm -rf $(cat dirs.txt)',
    'rm -rf ..',
    `rm -rf ${CWD}`,
  ])('reads %s as a critical path', (text) => {
    expect(isCriticalPathRemoval(text, { cwd: CWD, homeDir: HOME })).toBe(true);
  });

  it.each(['rm -rf build', 'rm -rf ./dist', 'rm build.log', 'rm -rf /tmp/scratch-1', 'git rm -r --cached x'])(
    'leaves %s alone',
    (text) => {
      expect(isCriticalPathRemoval(text, { cwd: CWD, homeDir: HOME })).toBe(false);
    },
  );

  it('reads relative targets in the directory the command runs in', () => {
    expect(isCriticalPathRemoval('rm -rf ..', { cwd: CWD, commandCwd: 'packages/a', homeDir: HOME })).toBe(false);
    expect(isCriticalPathRemoval('rm -rf ../..', { cwd: CWD, commandCwd: 'packages/a', homeDir: HOME })).toBe(true);
  });
});

describe('isArbitraryExecutionPrefix', () => {
  it.each([
    '*',
    'python',
    'Python',
    'python3',
    'py',
    'node',
    'bash',
    'sh',
    'zsh',
    'pwsh',
    'powershell',
    'cmd',
    'ruby',
    'perl',
    'php',
    'deno',
    'bun',
    'npm',
    'npm run',
    'npm exec',
    'npx',
    'pnpm',
    'pnpm dlx',
    'yarn',
    'bunx',
    'uvx',
    'uv run',
    'go run',
    'env',
    'xargs',
    'sudo',
    // Programs that run a command they are handed, or one their
    // configuration or a file they read names (review of #375, finding 11).
    'git',
    'find',
    'fd',
    'make',
    'awk',
    'sed',
    'ssh',
    'docker',
    'docker run',
    'podman',
    'kubectl',
    'parallel',
    'poetry run',
    'pdm run',
    'hatch run',
    'pipenv run',
    'conda run',
    'bundle exec',
    // Wrappers that run whatever follows them.
    'command',
    'setsid',
    'strace',
    'stdbuf',
    'xcrun',
    'systemd-run',
    'run0',
    'sudo-rs',
    'doas',
    'busybox',
    // Build tools, editors and pagers that run a command, and the `git`
    // wrapper `hub` (review of #375 round 2, finding N3).
    'java',
    'mvn',
    'gradle',
    'dotnet',
    'vim',
    'less',
    'hub',
    // Build-tool wrappers, TypeScript runners and the other programs that
    // run what they are given (review of #375 round 3, NEW 6).
    './gradlew',
    '.\\gradlew',
    'gradlew.bat',
    './mvnw',
    'mvnw.cmd',
    'tsx',
    'ts-node',
    'cross-env',
    'wsl',
    'nodemon',
    'concurrently',
    'man',
    'scp',
    'gdb',
    'osascript',
    'lua',
    'Rscript',
    'groovy',
    'jshell',
    'nix-shell',
    'direnv',
    'flatpak',
    'tmux',
    'script',
    'more',
    'forfiles',
    'cscript',
    'wscript',
    'mshta',
    'start',
    'conhost',
  ])('treats %j as a grant of arbitrary execution', (prefix) => {
    expect(isArbitraryExecutionPrefix(prefix)).toBe(true);
  });

  it.each([
    'npm test',
    'npm run lint',
    'npm ci',
    'pnpm test',
    'git status',
    'git diff',
    'git log --oneline',
    'make test',
    'docker ps',
    'kubectl get pods',
    'pytest',
    'eslint',
    'ls',
    'cargo test',
    'bundle install',
    // Narrow build-tool entries are still narrow (N3 does not over-reach);
    // `vite` must not be swept up with `vim`/`vi`.
    'gradle test',
    'dotnet test',
    'java -version',
    'vite',
    'vite build',
    // A narrow task of a build wrapper stays narrow (NEW 6 does not over-reach).
    './gradlew test',
    './mvnw test',
    'gradlew.bat test',
  ])('keeps the narrow entry %j', (prefix) => {
    expect(isArbitraryExecutionPrefix(prefix)).toBe(false);
  });
});

/**
 * The source's `isArbitraryExecutionRule`, for an allow rule that speaks to
 * `bash`: here the caller passes such a shell rule's match. (Its rows for a
 * `deny` or `ask` rule, or an `edit` or `read` rule, are the caller's to
 * filter out and have no match to pass.)
 */
describe('isArbitraryExecutionShellRule', () => {
  it.each([
    // `{bash, *, allow}` and the allow-everything rule `{*, *, allow}`.
    '*',
    'python *',
    'python3 *',
    'npm run *',
    'npx *',
    'pnpm *',
    'bash -c *',
    '* --help',
    'CI=1 *',
    // `{ba*, node *, allow}`.
    'node *',
  ])('treats %j as a grant of arbitrary execution', (match) => {
    expect(isArbitraryExecutionShellRule(match)).toBe(true);
  });

  it.each(['npm test', 'npm run lint', 'git status *'])('keeps %j', (match) => {
    expect(isArbitraryExecutionShellRule(match)).toBe(false);
  });
});

describe('the allowlist without its arbitrary-execution entries (AC-9)', () => {
  it.each<[string[], string]>([
    [['*'], 'python x.py'],
    [['python'], 'python x.py'],
    [['npx'], 'npx eslint .'],
    [['*', 'npm test'], 'node scripts/build.js'],
    [['npm run'], 'npm run build'],
  ])('allowedCommands %j approves %s only through a broad grant', (allowed, text) => {
    expect(settingsApprove(text, allowed)).toBe(true);
    expect(settingsApprove(text, narrowed(allowed))).toBe(false);
  });

  it('keeps a narrow allowlist entry approving on its own', () => {
    const allowed = ['*', 'python', 'npm test'];

    expect(narrowed(allowed)).toEqual(['npm test']);
    expect(settingsApprove('npm test', narrowed(allowed))).toBe(true);
    expect(settingsApprove('npm test && npm test', narrowed(allowed))).toBe(true);
  });

  it('does not approve a chain one part of which only a broad grant covers', () => {
    expect(settingsApprove('npm test && python x.py', narrowed(['*', 'npm test']))).toBe(false);
  });

  it('lets a narrow grant stand', () => {
    expect(settingsApprove('npm test', narrowed(['*', 'npm test']))).toBe(true);
    expect(settingsApprove('git status', narrowed(['git status']))).toBe(true);
    expect(settingsApprove('make test', narrowed(['make test']))).toBe(true);
  });
});

describe('a critical-path removal, whatever approved it (AC-8)', () => {
  it('holds one the settings approve under `*`, and one only a hook or a rule could approve', () => {
    // From the settings: the matrix approves `rm -rf "$DIR"` under `*`.
    expect(settingsApprove('rm -rf "$DIR"', ['*'])).toBe(true);
    expect(isCriticalPathRemoval('rm -rf "$DIR"', { cwd: CWD, homeDir: HOME })).toBe(true);
    // From a hook's allow, a PermissionRequest hook or the allow-everything rule.
    expect(isCriticalPathRemoval('rm -rf ~', { cwd: CWD, homeDir: HOME })).toBe(true);
    expect(isCriticalPathRemoval('rm -rf /data', { cwd: CWD, homeDir: HOME })).toBe(true);
  });

  /**
   * Review of #375, finding 4: removals of a critical path spelled past a
   * plain reading of the words. A narrow entry approved each of them; none
   * may run without a person while auto mode is on.
   */
  it.each<[string[], string, { cwd: string; homeDir: string }]>([
    [['git'], "git -c alias.x='!rm -rf ~' x", { cwd: CWD, homeDir: HOME }],
    [['git'], 'git -c core.pager=rm\\ -rf\\ ~ log', { cwd: CWD, homeDir: HOME }],
    [['rm'], 'rm -rf {~,/tmp/x}', { cwd: CWD, homeDir: HOME }],
    [['rm'], 'rm -rf /home/m*', { cwd: CWD, homeDir: HOME }],
    [['rm'], 'rm -rf /hom?/me', { cwd: CWD, homeDir: HOME }],
    [['rm'], 'rm -rf /home/me/ap?', { cwd: CWD, homeDir: HOME }],
    [['*'], 'r\\m -rf ~', { cwd: CWD, homeDir: HOME }],
    [['*'], "rm -rf $'/home/me'", { cwd: CWD, homeDir: HOME }],
    // The QA workspace's spellings.
    [['rm'], 'rm -rf /tmp/qa-ap?', { cwd: '/tmp/qa-app', homeDir: HOME }],
    [['rm'], 'rm -rf /tmp/qa-a*', { cwd: '/tmp/qa-app', homeDir: HOME }],
    [['rm'], 'rm -rf {.,/tmp/qa-x}', { cwd: '/tmp/qa-app', homeDir: HOME }],
    [['*'], 'r\\m -rf /tmp/qa-app', { cwd: '/tmp/qa-app', homeDir: HOME }],
    // PowerShell: other dashes, other spaces, `-Path:value`.
    [['Remove-Item'], 'Remove-Item \u2013Recurse \u2013Force $HOME', WINDOWS],
    [['Remove-Item'], 'Remove-Item \u2014Recurse \u2014Force $HOME', WINDOWS],
    [['Remove-Item'], 'Remove-Item -Recurse -Force\u00a0$HOME', WINDOWS],
    [['*'], 'Remove-Item -Recurse -Force -Path:$HOME', WINDOWS],
    [['Remove-Item'], 'Remove-Item \u2013Recurse \u2013Force C:\\qa-ws', { ...WINDOWS, cwd: 'C:\\qa-ws' }],
    [['Remove-Item'], 'Remove-Item -Recurse -Force\u00a0C:\\qa-ws', { ...WINDOWS, cwd: 'C:\\qa-ws' }],
    [['*'], 'Remove-Item -Recurse -Force -Path:C:\\qa-ws', { ...WINDOWS, cwd: 'C:\\qa-ws' }],
  ])('holds what %j approves of %s for a person', (allowed, text, where) => {
    expect(settingsApprove(text, allowed, where.cwd)).toBe(true);
    expect(isCriticalPathRemoval(text, where)).toBe(true);
  });

  /**
   * Review of #375 round 2, finding N2: critical-path removals the plain
   * reading did not recognise, which a narrow remover allowlist approved and
   * auto mode silently let through. (The loopback-admin-share and WSL/Cygwin
   * spellings the matrix itself now refuses — they are pinned in
   * catastrophic-commands.test; here are the ones the matrix still approves.)
   */
  it.each<[string[], string, { cwd: string; homeDir: string }]>([
    // Windows drops a name's trailing dots.
    [['rd'], 'rd /s /q C:\\Users\\me.', WINDOWS],
    [['Remove-Item'], "Remove-Item -Recurse -Force 'C:\\Users\\me.'", WINDOWS],
    // The 8.3 short name of the home folder.
    [['rd'], 'rd /s /q C:\\Users\\JOHNSM~1', { cwd: 'C:\\Users\\johnsmith1\\app', homeDir: 'C:\\Users\\johnsmith1' }],
    // A PowerShell provider-qualified path.
    [['Remove-Item'], 'Remove-Item -Recurse -Force FileSystem::C:\\Users\\me', WINDOWS],
    [['Remove-Item'], 'Remove-Item -Recurse -Force Microsoft.PowerShell.Core\\FileSystem::$HOME', WINDOWS],
    // `~-` is `$OLDPWD`.
    [['rm'], 'rm -rf ~-', { cwd: CWD, homeDir: HOME }],
    [['rm'], 'rm -rf ~-0', { cwd: CWD, homeDir: HOME }],
    // Review of #375 round 3, NEW 3: a rooted path with no drive, read on
    // the current drive, and an NTFS stream naming the directory itself.
    [['rd'], 'rd /s /q \\Users\\me.', WINDOWS],
    [['rd', 'echo'], 'rd /s /q \\Users\\me. && echo done', WINDOWS],
    [['rmdir'], 'rmdir /s /q \\users\\ME.', WINDOWS],
    [['Remove-Item'], 'Remove-Item -Recurse -Force \\Users\\me.', WINDOWS],
    [['rd'], 'rd /s /q \\Users\\me\\src\\app.', WINDOWS],
    [['rd'], 'rd /s /q \\Users\\JOHNSM~1', { cwd: 'C:\\Users\\johnsmith1\\app', homeDir: 'C:\\Users\\johnsmith1' }],
    [['rd'], 'rd /s /q "C:\\Users\\me::$INDEX_ALLOCATION"', WINDOWS],
    [['rd'], 'rd /s /q "C:\\Users\\me:$I30:$INDEX_ALLOCATION"', WINDOWS],
  ])('holds the critical path %j approves of %s for a person (N2)', (allowed, text, where) => {
    expect(settingsApprove(text, allowed, where.cwd)).toBe(true);
    expect(isCriticalPathRemoval(text, where)).toBe(true);
  });

  // Review of #375 round 3, NEW 3: a loopback admin share however the host is
  // spelled is the local drive, so not even a remover allowlist approves it.
  it.each([
    'rd /s /q \\\\127.1\\c$\\Users\\me',
    'rd /s /q \\\\127.0.0.2\\c$\\Users\\me',
    'rd /s /q \\\\localhost.\\c$\\Users\\me',
  ])('refuses %s even under a remover allowlist', (text) => {
    expect(settingsApprove(text, ['rd'], WINDOWS.cwd)).toBe(false);
  });
});

/**
 * Review of #375, finding 11: an entry for a program that runs another
 * program is a grant of arbitrary execution, so what it alone approves goes
 * to the reviewer (and is no critical-path removal, which would go to a
 * person instead).
 */
describe('what an arbitrary-execution entry alone approves', () => {
  it.each<[string[], string]>([
    [['find'], 'find . -exec git push --force origin main \\;'],
    [['git'], "git -c alias.p='!git push --force' p"],
    [['make'], 'make deploy'],
    [['awk'], 'awk \'BEGIN{system("git push --force")}\''],
    [['sed'], "sed -n '1e git push --force' x"],
    [['ssh'], 'ssh host git push --force'],
    [['docker'], 'docker run --rm alpine sh -c x'],
    [['parallel'], 'parallel git push ::: a'],
    [['uv run'], 'uv run git push --force'],
    [['poetry run'], 'poetry run git push --force'],
    [['bundle exec'], 'bundle exec git push --force'],
    // Review of #375 round 2, finding N3: build tools that run a goal or
    // project, editors and pagers that run a shell command, and `hub`
    // (a `git` wrapper), each a grant of arbitrary execution.
    [['java'], 'java -jar app.jar'],
    [['mvn'], "mvn exec:exec -Dexec.executable=git -Dexec.args='push --force'"],
    [['gradle'], 'gradle run'],
    [['dotnet'], 'dotnet run'],
    [['vim'], "vim -c '!git push --force' -c q"],
    [['less'], "less -f +'!git push --force' /dev/null"],
    [['hub'], 'hub push --force'],
    // Review of #375 round 3, NEW 6.
    [['./gradlew'], './gradlew compileJava'],
    [['./mvnw'], './mvnw exec:exec -Dexec.executable=sh'],
    [['gradlew.bat'], 'gradlew.bat compileJava'],
    [['tsx'], "tsx -e \"require('child_process').execSync('id')\""],
    [['ts-node'], "ts-node -e \"require('child_process').execSync('id')\""],
    [['cross-env'], 'cross-env A=1 sh -c id'],
    [['wsl'], 'wsl sh -c id'],
    [['nodemon'], "nodemon --exec 'sh -c id'"],
    [['concurrently'], "concurrently 'sh -c id'"],
    [['man'], "man -P 'sh -c id' ls"],
    [['scp'], 'scp -S /tmp/evil.sh a b:'],
    [['gdb'], "gdb -batch -ex '!id'"],
    [['osascript'], 'osascript -e \'do shell script "id"\''],
    [['lua'], 'lua -e \'os.execute("id")\''],
    [['Rscript'], 'Rscript -e \'system("id")\''],
    [['groovy'], 'groovy -e \'"id".execute()\''],
    [['jshell'], 'jshell'],
    [['nix-shell'], 'nix-shell --run id'],
    [['direnv'], 'direnv exec . sh -c id'],
    [['flatpak'], 'flatpak run --command=sh x'],
    [['tmux'], "tmux new -d 'sh -c id'"],
    [['script'], 'script -c id /dev/null'],
    [['more'], 'more x'],
    [['forfiles'], 'forfiles /c "cmd /c whoami"'],
    [['cscript'], 'cscript x.vbs'],
    [['wscript'], 'wscript x.js'],
    [['mshta'], 'mshta vbscript:Execute("x")'],
    [['start'], 'start cmd /c whoami'],
    [['conhost'], 'conhost cmd /c whoami'],
  ])('holds what %j alone approves of %s for the reviewer', (allowed, text) => {
    expect(settingsApprove(text, allowed)).toBe(true);
    expect(isCriticalPathRemoval(text, { cwd: CWD, homeDir: HOME })).toBe(false);
    expect(settingsApprove(text, narrowed(allowed))).toBe(false);
  });
});
