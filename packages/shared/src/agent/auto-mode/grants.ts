import { detectCatastrophicCommand } from '../auto-approve/catastrophic-commands.ts';
import { findLongestPrefixMatch } from '../auto-approve/commands.ts';
import { match as matchesPattern } from '../auto-approve/wildcard.ts';

/**
 * Auto mode's two tightenings (issue #375), ported from the Nexgile Coding
 * Agent (`src/core/auto-mode/autoModeGrants.ts`) with the probe table and
 * every rule unchanged.
 *
 * Both apply only while auto mode is on, both only ever turn an approval into
 * a prompt (never into a refusal), and neither rewrites anything the user
 * saved: turning auto mode off restores every approval exactly as it was.
 *
 * 1. A critical-path removal is never approved without a person, whichever
 *    layer approved it: the settings, a permission rule, a hook's allow, a
 *    PermissionRequest hook or the allow-everything command. The settings,
 *    rules and hooks already refuse the catastrophic deletions; auto mode
 *    reads more commands as critical (`isCriticalPathRemoval`).
 * 2. A grant that approves arbitrary execution does not approve a command: an
 *    allowlist entry of `*`, a bare interpreter, shell or package-manager
 *    runner (`python`, `bash`, `npx`, `npm run`), a broad shell rule, and the
 *    allow-everything rule. A command only such a grant approved goes to the
 *    reviewer instead. Narrow grants (`npm test`) still approve on their own.
 *
 * Only the pure checks are here. The source's re-decision through its own
 * permission engine (`approvedWithoutArbitraryExecutionGrants`,
 * `autoModeHoldsApproval`, `withoutArbitraryExecution*`) is left to the
 * caller, which knows this app's settings and rules.
 */

/**
 * Whether a command removes a critical path, read the way auto mode reads it.
 *
 * The catastrophic-deletion detector's strict reading: the root, any top-level
 * directory, the home directory, a drive root or one of its top-level
 * directories, the workspace or a directory above it, and a target that is only
 * a variable or a command substitution (`rm -rf "$DIR"`, `rm -rf $(cat x)`),
 * whose value nobody can see before it runs. The never-auto list's
 * `critical_path_removal` asks this same function, so the tightening and the
 * category cannot disagree.
 *
 * `commandCwd` is the directory the command runs in (relative to `cwd` when
 * relative), and `homeDir` the directory `~` stands for (the real one when not
 * given).
 */
export function isCriticalPathRemoval(
  command: string,
  options: { cwd: string; commandCwd?: string; homeDir?: string },
): boolean {
  return (
    detectCatastrophicCommand(command, {
      cwd: options.cwd,
      workingDirectory: options.commandCwd,
      homeDir: options.homeDir,
      strict: true,
    }) !== undefined
  );
}

/**
 * What a grant that approves arbitrary execution approves.
 *
 * Breadth is tested by what a grant would approve, as `isBroadPattern` tests a
 * rule's, rather than by how it is spelled: an interpreter or shell handed a
 * script or a string, a package manager's script runner, the wrappers that run
 * whatever follows them, and the programs that run a command they are handed
 * (`find -exec`, `git -c alias.x=!…`, a Makefile, `awk` `system()`, `ssh`,
 * `docker run`). The bare probe is what only a blanket grant covers. So an
 * allowlist entry of `git`, `find` or `make` is a grant of arbitrary
 * execution, while `git status` or `make test` is narrow.
 */
const ARBITRARY_EXECUTION_PROBES = [
  'nexgile-breadth-probe',
  'python x.py',
  'python -c x',
  'python -m x',
  'python3 x.py',
  'python3 -c x',
  'py x.py',
  'node x.js',
  'node -e x',
  'bash x.sh',
  'bash -c x',
  'sh x.sh',
  'sh -c x',
  'zsh -c x',
  'fish -c x',
  'pwsh -c x',
  'pwsh -file x.ps1',
  'powershell -command x',
  'cmd /c x',
  'ruby x.rb',
  'ruby -e x',
  'perl x.pl',
  'perl -e x',
  'php x.php',
  'php -r x',
  'deno run x.ts',
  'deno eval x',
  'bun x.ts',
  'bun run x',
  'bun -e x',
  'bun x x',
  'bunx x',
  'npm run x',
  'npm exec x',
  'npx x',
  'pnpm x',
  'pnpm run x',
  'pnpm exec x',
  'pnpm dlx x',
  'yarn x',
  'yarn run x',
  'yarn dlx x',
  'uv run x',
  'uvx x',
  'pipx run x',
  'go run x.go',
  'env x',
  'xargs x',
  'eval x',
  'exec x',
  'nohup x',
  'timeout 1 x',
  'time x',
  'nice x',
  'sudo x',
  'watch x',
  // Wrappers that run whatever follows them.
  'command x',
  'setsid x',
  'strace x',
  'stdbuf -o0 x',
  'xcrun x',
  'systemd-run x',
  'run0 x',
  'sudo-rs x',
  'doas x',
  'busybox sh x',
  'parallel x ::: x',
  'poetry run x',
  'pdm run x',
  'hatch run x',
  'pipenv run x',
  'conda run x',
  'bundle exec x',
  'bundler exec x',
  // Programs that run a command they are handed, or one a file they read
  // names: no entry for one of these is narrow.
  'find . -exec x ;',
  'fd -x x',
  'git -c alias.x=!x x',
  'git -c core.pager=x log',
  'git -c core.sshCommand=x fetch',
  'git -c core.fsmonitor=x status',
  'make x',
  'awk BEGIN{system(x)}',
  'sed -e 1e x',
  'sed s/x/x/e',
  'ssh x x',
  'docker run x',
  'docker exec x',
  'docker compose run x',
  'podman run x',
  'kubectl exec x',
  // Build tools that run a goal, task or project that can run anything, and
  // editors and pagers that run a shell command (`vim -c '!…'`, `less +'!…'`);
  // `hub` is a `git` wrapper, so an allowlist of it is a grant of `git push`
  // too (review of #375 round 2, finding N3).
  'java -jar x.jar',
  'java x',
  'mvn exec:exec x',
  'gradle x',
  'dotnet run x',
  'dotnet x x',
  'vim -c x',
  'vi -c x',
  'nvim -c x',
  'view -c x',
  'ex -c x',
  'emacs --eval x',
  'less x',
  'hub x x',
  // The wrappers a project checks in for those build tools, the TypeScript
  // runners, and the programs that run a command they are given or one a
  // script, a page or an option names: each is commonly allowlisted and runs
  // anything (review of #375 round 3, NEW 6).
  './gradlew x',
  '.\\gradlew x',
  'gradlew x',
  'gradlew.bat x',
  '.\\gradlew.bat x',
  './mvnw x',
  '.\\mvnw x',
  'mvnw x',
  'mvnw.cmd x',
  '.\\mvnw.cmd x',
  'tsx x',
  'ts-node x',
  'ts-node-esm x',
  'cross-env x',
  'wsl x',
  'wsl.exe x',
  'nodemon --exec x',
  'concurrently x',
  'man -P x x',
  'scp -S x x x',
  'gdb -ex x',
  'osascript -e x',
  'lua -e x',
  'Rscript -e x',
  'groovy -e x',
  'jshell x',
  'nix-shell --run x',
  'direnv exec x x',
  'flatpak run x',
  'tmux new x',
  'script -c x',
  'more x',
  // The same on Windows: `forfiles /c`, the script hosts, an HTML
  // application, and the launchers that start what they are given.
  'forfiles /c x',
  'cscript x',
  'wscript x',
  'mshta x',
  'start x',
  'conhost x',
];

/**
 * Whether an `allowedCommands` entry approves arbitrary execution: `*`, or a
 * prefix of any probe (`python`, `py`, `npm run`, `npx`, `pnpm`). Matched the
 * way the allowlist itself matches, so an entry is called broad exactly when it
 * would approve one of the probes.
 */
export function isArbitraryExecutionPrefix(prefix: string): boolean {
  return ARBITRARY_EXECUTION_PROBES.some((probe) => Boolean(findLongestPrefixMatch(probe, [prefix])));
}

/**
 * Whether a shell allow rule approves arbitrary execution: its match covers a
 * probe, or names no program at all (`*`, `* --help`, a leading variable
 * assignment ahead of a wildcard).
 *
 * The source's `isArbitraryExecutionRule` for an allow rule that speaks to
 * `bash`; here the caller passes the `match` of a shell rule whose effect is
 * `allow` (`{ capability: 'shell', match: 'git *', effect: 'allow' }`). The
 * match is read as the source read a rule's pattern: a glob of `*` and `?`,
 * with a trailing ` *` covering the bare command too.
 */
export function isArbitraryExecutionShellRule(match: string): boolean {
  // What follows any leading `NAME=value` assignments is the program the rule
  // names, and a wildcard there names none.
  const program = match.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '');

  if (/^[*?]/.test(program)) {
    return true;
  }

  return ARBITRARY_EXECUTION_PROBES.some((probe) => matchesPattern(probe, match) || matchesPattern(probe, program));
}
