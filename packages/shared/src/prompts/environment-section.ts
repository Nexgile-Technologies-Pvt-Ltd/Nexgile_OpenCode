/**
 * `## Environment` (every chat, both backends): the operating system, and the shell each
 * command tool really runs, so the agent writes commands that shell understands.
 *
 * The `<craft_agent_environment>` marker at the top of the base prompts names the platform too,
 * but only as a tag for detecting the app's sessions in SDK logs, and it names no shell. With the
 * terminal profile on Automatic the prompt said nothing about the shell, while on Windows the
 * Bash/bash tool runs Git Bash and `dev_server` runs Windows PowerShell: an agent wrote
 * `PORT=3100 node src/server.js` for `dev_server` and PowerShell refused it (4b321b6c).
 *
 * The facts mirror the code that starts the commands; keep them in step with it:
 * - Pi's bash on Automatic: pi-coding-agent `getShellConfig` (Windows: Git Bash, else a bash.exe
 *   on PATH, which terminal/windows-bash.ts finds the same way; elsewhere /bin/bash, else bash on
 *   PATH, else sh). Claude's Bash tool runs Git Bash on Windows (`CLAUDE_CODE_GIT_BASH_PATH`,
 *   agent/options.ts), and elsewhere the user's $SHELL when it is bash or zsh (Claude Code:
 *   "CLAUDE_CODE_SHELL=… is not a valid bash/zsh path, falling back to detection").
 * - `dev_server` on Automatic: apps/electron `terminal/shell.ts` `resolveShell` (Windows
 *   PowerShell, else cmd.exe; macOS $SHELL, zsh by default; Linux $SHELL, else bash, else sh).
 * - A chosen profile runs both, and `shellProfileNote` already says so.
 * - The sandbox on Windows runs commands in WSL2 (sandbox/backends.ts); on macOS and Linux it
 *   keeps the host's OS and shell, so only Windows gets a line for it.
 */

import { formatCommandTimeout } from '../agent/core/command-timeout.ts';
import type { WorkspaceDatabase, WorkspaceMachineFacts } from '../agent/workspace-machine.ts';
import { ours } from '../message-rules/own-texts.ts';
import { BUILD_HOSTS, hostsMissingIn, type BuildHosts } from '../sandbox/build-hosts.ts';
import type { OwnSystem } from '../sandbox/own-system.ts';
import { shellProfileNote, type TerminalProfile } from '../terminal/profiles.ts';
import type { WindowsBash } from '../terminal/windows-bash.ts';

export interface EnvironmentFacts {
  /** `process.platform` */
  platform: NodeJS.Platform;
  /** `os.release()`: the Windows build, or the Darwin/Linux kernel version */
  release: string;
  /** `process.arch` */
  arch: string;
  /** `os.version()`: on Windows its product name ("Windows Server 2025 Standard") */
  version?: string;
  /** The default terminal profile from Settings; null = Automatic */
  profile: TerminalProfile | null;
  /** Settings > Sandbox: run agent commands in the sandbox */
  sandboxEnabled: boolean;
  /** Windows on Automatic: the bash found (terminal/windows-bash.ts); unset reads as Git Bash */
  windowsBash?: WindowsBash;
  /** Settings > AI > Terminal commands: how long a shell command may run, in seconds; null = no limit. */
  commandSeconds?: number | null;
  /** A cloud workspace: the hosts its commands reach (Settings > Network access adds to them). */
  cloudHosts?: readonly string[];
  /** A cloud workspace: its home folder and the app's own folder, as commands and file tools see them. */
  cloudFolders?: { home: string; config: string };
  /** A cloud workspace: the memory of the whole workspace, in MB. */
  cloudMemoryMb?: number;
  /** A cloud workspace: its Docker, its system packages, its databases and its phones. */
  cloudMachine?: WorkspaceMachineFacts;
  /** MCH-11: a cloud workspace on a company's own Windows or Mac, without a container. */
  ownSystem?: OwnSystem;
  /** CTL-6: what a set of rules makes stricter here. Each says which sets do so, as ` (set of rules: Strict)`. */
  ruledBy?: { secrets?: string; network?: string };
}

/**
 * Windows by its product name. Windows 11 keeps "Windows 10" in the registry name `os.version()`
 * reads; its builds start at 22000 (Windows 10's last is 19045). Without the name, the agent
 * called Windows Server 2025 (10.0.26100) "Windows 10".
 */
function windowsName(release: string, version: string | undefined): string {
  const name = version?.trim();
  if (!name || !/^Windows\b/i.test(name)) return 'Windows';
  const build = Number(release.split('.')[2]);
  return /^Windows 10\b/i.test(name) && build >= 22000 ? name.replace(/^Windows 10\b/i, 'Windows 11') : name;
}

function osLine(facts: EnvironmentFacts): string {
  const { platform, release, arch } = facts;
  if (platform === 'win32') return `- Operating system: ${windowsName(release, facts.version)} (${release}, ${arch}).`;
  if (platform === 'darwin') return `- Operating system: macOS (Darwin ${release}, ${arch}).`;
  if (platform === 'linux') return `- Operating system: Linux (kernel ${release}, ${arch}).`;
  return `- Operating system: ${platform} (${release}, ${arch}).`;
}

// The PowerShell sentence: `powershell.exe -Command "… $_.WorkingSet64 …"` reached PowerShell with
// `$_` already replaced by bash (the last argument of the previous command), and failed
const POSIX_ON_WINDOWS = 'write POSIX commands (`ls`, `grep`, `cat`), not PowerShell or Command Prompt ones. Write paths with forward slashes (`C:/Users/me` or `/c/Users/me`): bash reads an unquoted `\\` as an escape. To run PowerShell from it, single-quote the command (`powershell.exe -NoProfile -Command \'Get-Process | Sort-Object CPU\'`): in double quotes bash replaces `$_` and `$env:…` first.';

/** The Bash/bash tool's line on Windows, by the bash Pi finds. */
function windowsBashLine(bash: WindowsBash | undefined): string {
  if (!bash || bash.kind === 'git-bash') return `- Shell commands (the Bash/bash tool) run in Git Bash, a bash for Windows: ${POSIX_ON_WINDOWS}`;
  if (bash.kind === 'other') return `- Shell commands (the Bash/bash tool) run in a bash for Windows (\`${bash.path}\`): ${POSIX_ON_WINDOWS}`;
  if (bash.kind === 'wsl') {
    return `- Git Bash is not installed, so shell commands (the Bash/bash tool) run in WSL's Linux bash (\`${bash.path}\`): write Linux commands, and reach Windows drives as \`/mnt/c/…\`.`;
  }
  return '- No bash is installed (Git for Windows is missing), so the Bash/bash tool fails: work with the file tools, and tell the user that installing Git for Windows (https://git-scm.com/download/win) lets you run shell commands.';
}

/** What runs the commands while the terminal profile is Automatic. */
function automaticShellLines(facts: EnvironmentFacts): string[] {
  if (facts.platform === 'win32') {
    return [
      windowsBashLine(facts.windowsBash),
      '- `dev_server` commands run in Windows PowerShell instead: `$env:PORT=3100; npm start`, not `PORT=3100 npm start`.',
    ];
  }
  return [
    facts.platform === 'darwin'
      ? '- Shell commands run in a POSIX shell (bash or zsh); `dev_server` runs in the user\'s login shell (zsh by default).'
      : '- Shell commands run in a POSIX shell (bash or zsh, or sh where bash is missing); `dev_server` runs in the user\'s shell ($SHELL).',
  ];
}

/** More hosts than this are counted, not named: an organisation may list 200. */
const NAMED_HOSTS = 60;
const HOSTS_LINE = '- Commands reach only these hosts: ';

/** How a thread begins again with nothing in its own database. */
const EMPTY_ONE: Readonly<Record<WorkspaceDatabase['kind'], string>> = {
  postgres: '`dropdb --force "$PGDATABASE" && createdb "$PGDATABASE"`',
  mysql: '`mysql -e "DROP DATABASE $MYSQL_DATABASE; CREATE DATABASE $MYSQL_DATABASE"`',
  redis: '`redis-cli FLUSHALL`',
};

/** MCH-8 (docs/cloud/phone-apps.md); null while there are none. */
function phoneLines(phones: WorkspaceMachineFacts['phones']): string[] {
  if (!phones) return [];
  if (phones.isIphone) {
    return [phones.reason
      ? `- No iPhone can be shown in this workspace now: ${phones.reason} An iOS app is still built and its tests run with \`xcodebuild test\`; say in your summary that nobody saw it on a phone.`
      : '- iPhones for the app that you build run in this workspace, in Xcode\'s simulator: `phone_tool` starts one and uses it, and the user sees it. `phone_tool install` takes the folder `.app` of a build for the simulator. An app finds the servers of this workspace at `localhost:<port>`, and nothing beyond this Mac: give it made-up answers for everything else.'];
  }
  if (phones.reason) return [`- No Android phone can run in this workspace now: ${phones.reason} An Android app is still built, linted and unit tested here; say in your summary that it did not run on a phone.`];
  return [
    '- Android phones for the app that you build run in this workspace: `phone_tool` starts one and uses it, and `adb`, `connectedAndroidTest`, Maestro and Appium find it by themselves. `ANDROID_HOME` is set and its licence accepted, so Gradle fetches the platform and the build tools of a project itself; a JDK is not installed. An app finds the servers of this workspace at `10.0.2.2:<port>`, or at `localhost:<port>` after `adb reverse tcp:<port> tcp:<port>`. The phone runs apps for x86_64. There is no iOS simulator: it needs a Mac.',
  ];
}

/** MCH-6 (docs/cloud/databases-in-a-workspace.md); null where a workspace cannot have them. */
function databaseLines(on: readonly WorkspaceDatabase[] | null): string[] {
  if (on === null) return [];
  // Without this line an agent put a database of its own together from archives, in every thread anew
  if (on.length === 0) return ['- This workspace can have PostgreSQL, MySQL and Redis without Docker, and none is on. When the task needs one, tell the user to turn it on in the settings of the workstream, Environment, "Databases beside the workspace"; commands that start afterwards find it.'];
  const named = (names: readonly string[]) => names.map((name) => `\`${name}\``).join(', ');
  return [
    `- Databases that run beside this workspace, without Docker: ${on.map((one) => `${one.name} at \`127.0.0.1:${one.port}\` (${named(one.variables)})`).join('; ')}. Every command has these variables with the address and the password, and the programs ${named(on.map((one) => ({ postgres: 'psql', mysql: 'mysql', redis: 'redis-cli' })[one.kind]))} connect without any. Take the address from the variables and write it into no file. A server that sleeps starts with the first connection.`,
    `- Each thread has a database of its own there, made from the main one of the workspace when the thread first connects. So migrate, change and delete in it as the task needs: no other thread sees it. To begin again with an empty one: ${on.map((one) => `${one.name} ${EMPTY_ONE[one.kind]}`).join(', ')}.`,
  ];
}

/**
 * The languages that cannot be built here because their hosts are not allowed, each with the one button that allows them. Asked for a repair of one line in
 * a Java repository, an agent tried 20 ways to Maven's packages and then named single hosts, of which the next one was missing again after the restart.
 */
function languagesLine(hosts: readonly string[]): string | null {
  const missing = BUILD_HOSTS.filter(({ id, hosts: needed }) => LANGUAGES.has(id) && hostsMissingIn(needed, hosts).length > 0);
  if (missing.length === 0) return null;
  const go = missing.some(({ id }) => id === 'go')
    // What the workflows of GitHub install Go from; its modules come from the proxy, which is allowed
    ? ' Go itself also comes from GitHub, so a Go project mostly needs no button: https://raw.githubusercontent.com/actions/go-versions/main/versions-manifest.json names the archive of each version. It has no folder of its own inside, so unpack it into a new `~/.local/go`; the program is then `~/.local/go/bin/go`.'
    : '';
  return `- Not all hosts of these languages are among them: ${missing.map(({ name }) => name).join(', ')}. Settings > Network access has one button for each, under "To build code", which adds all that the language and its packages need.${go} When the task needs one of them and a host of it is refused, stop looking for it at once, and name the button to the user instead of single hosts.`;
}
const LANGUAGES: ReadonlySet<BuildHosts['id']> = new Set(['java', 'dotnet', 'go', 'rust', 'php', 'ruby']);

/** Whoever installs in a workspace by hand does it again in the next one (docs/cloud/environments.md). Without this line nobody heard that there is another way. */
const PREPARED_LINE = '- This workspace began without a prepared environment, and the organisation can have one. When you had to install a language, a tool or many packages for the task, or could not, add one sentence to your summary: an owner or admin can have it installed once for every new workspace in the cloud, under Settings > Environments, where "Write it for me" lets an agent describe the repository. Say it once, and set nothing of that up yourself.';

/** What is different where the workspace is no container (docs/cloud/own-machines-windows-macos.md). */
const OWN_SYSTEM_LINES: Record<OwnSystem, readonly string[]> = {
  windows: [
    '- This is a cloud workspace on a Windows machine of the organisation. Everything here runs as a user of its own, without administrator rights and without a container: nothing can be installed for the whole machine, no service and no driver. The code and the home folder stay.',
    '- Installed for the workspace: Node.js 24 with npm, Bun, git and gh. Everything else is what the administrator of this machine put there. Look before you rely on it: `where dotnet`, and for MSBuild and the .NET Framework `"/c/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe" -latest -products "*" -find "MSBuild/**/Bin/MSBuild.exe"`. What is missing and needs an administrator, name to the user; do not search for a way around it.',
    '- Programs that expect Command Prompt: put the line into a `.cmd` file and run `cmd.exe //c \'.\\build.cmd\'`; with one slash Git Bash makes a path of `/c`. Git does not change line endings here: keep those that a file has, and give new files those of the files beside them (`.sln`, `.csproj`, `.cmd` and `.ps1` mostly have CRLF).',
    '- The disk does not tell `Readme.md` from `README.md`, a file that a program holds open cannot be deleted or replaced, and older programs fail with a path of more than 260 characters, though Git and Node.js do not: keep folders of builds short.',
  ],
  macos: [
    '- This is a cloud workspace on a Mac of the organisation. Everything here runs as a user of its own, without administrator rights and without a container, so there is no `sudo`, and Homebrew cannot install for the whole machine. The code and the home folder stay.',
    '- Installed for the workspace: Node.js 24 with npm, Bun, git and gh. Everything else is what the administrator of this machine put there. Look before you rely on it: `xcodebuild -version`, `xcrun simctl list runtimes`, `which brew`. What is missing and needs an administrator (Xcode, a simulator of another iOS version), name to the user; do not search for a way around it.',
    '- An iOS app is built for the simulator without a signature: `xcodebuild -scheme <name> -destination \'generic/platform=iOS Simulator\' CODE_SIGNING_ALLOWED=NO build`. For `xcodebuild test` make a simulator of your own with `xcrun simctl create`, as other threads use them too, name it by its id, and delete it when you are done. `xcrun: error: couldn\'t create cache file` is no failure: that folder of the system is closed to commands. `open` and `launchctl` are closed to them too: start an app of the Mac with the file inside of it, `<Name>.app/Contents/MacOS/<Name>`.',
    '- The disk does not tell `Readme.md` from `README.md`: two files whose names differ only in that cannot be beside each other.',
  ],
};

function ownSystemLines(system: OwnSystem, phones: WorkspaceMachineFacts['phones']): string[] {
  return [
    ...OWN_SYSTEM_LINES[system],
    ...phoneLines(phones),
    '- Not here, because they need a container: Docker, the databases beside the workspace, Android phones, the editor in the browser and systems in the company\'s network that an administrator of Nexgile opened. Say which tests did not run because of that, and never count them as passed.',
  ];
}

/** docs/cloud/organisation-settings.md, "Secrets". Says also when there are none: an agent that only heard where such a thing would be went on looking for it. */
function secretsLine(there: WorkspaceMachineFacts['secrets'], heldBackBy: string | undefined): string {
  if (there === 'never') return '- This workspace gets none of the keys, passwords and tokens of the organisation, on purpose, and none is in it: do not look for one, and make none up. Say what could not be tried without it.';
  // With "nobody has entered one", an agent sent the person to enter a key that was there and that the rules held back
  const isHeldBack = heldBackBy !== undefined;
  const known = there === 'none' && !isHeldBack
    ? 'So far nobody has entered a key, password or token for this workspace. Those that people enter are environment variables of your commands'
    : 'Keys, passwords and tokens that people entered for this workspace are environment variables of your commands';
  const added = 'an owner or admin of the organisation adds it in Settings > Secrets with "Give to every workspace in this organisation", or the workspace\'s owner on the Secrets tab of the Workspaces page';
  const howOne = isHeldBack
    ? `The rules hold some of them back here, and you cannot see which. So never say that nobody entered it: tell the user its exact name, and that an owner or admin looks in Settings > Rule sets whether the rules let it through${heldBackBy}; when nobody has entered it, ${added}.`
    : `Tell the user its exact name, and that ${added}.`;
  return `- ${known}: \`[ -n "$NAME" ] && echo set\` says whether one is there, without showing it. One that is not set is nowhere else here: do not look for it, and make none up. ${howOne} New commands have it about half a minute later: when the user says that it is there, look again.`;
}

/**
 * What a cloud workspace has and reaches. Without these lines an agent asked to run a Java project's tests spent 80
 * commands on finding out that there is no root, no JDK and no way to Maven's repository, and was about to take the
 * packages from an unknown person's copy. In step with infra/Dockerfile.runner, `TOOL_FOLDERS` (apps/cloud-runner) and
 * infra/runner/etc/commands.sh.
 */
function cloudWorkspaceLines({ cloudHosts: hosts = [], cloudFolders: folders, cloudMemoryMb: memoryMb, cloudMachine: machine, ownSystem, ruledBy }: EnvironmentFacts): string[] {
  const named = hosts.slice(0, NAMED_HOSTS).join(', ');
  const more = hosts.length > NAMED_HOSTS ? ` and ${hosts.length - NAMED_HOSTS} more` : '';
  // Where a set of rules names the hosts, the button alone does not help; on a company's own computer its administrator installs a language
  const languages = ruledBy?.network === undefined && !ownSystem ? languagesLine(hosts) : null;
  return [
    ...(ownSystem ? ownSystemLines(ownSystem, machine?.phones) : [
      `- This is a cloud workspace: a Linux container ${machine?.packages ? 'in which `sudo apt-get install <package>` adds Debian packages, which stay' : 'without root, so there is no `sudo` and no `apt-get`'}. The code and what package managers and installers keep in their usual folders of the home folder (\`~/.local\`, \`~/.cache\`, \`~/.cargo\`, \`~/.gradle\`, \`~/.m2\`, \`~/go\` and others) stay; the rest of the home folder is read-only. \`/tmp\` is small, uses the memory, and is emptied. Only commands see it: a picture or a script for your file tools goes into the working folder. What \`dev_server\` runs has a \`/tmp\` of its own too.`,
      `- Installed: Node.js 24 with npm, npx, yarn and pnpm, Bun, Python 3.12 with uv, micromamba, gcc, g++, make, git, gh, curl, jq, zip, unzip, ripgrep, and a Chromium for Playwright${machine?.docker ? ', and Docker with Compose and Buildx' : ''}. Not installed: ${machine?.docker ? '' : 'Docker, '}Java, Go, Rust, .NET, PHP, Ruby. When the task needs one of these, install it in the home folder and link its programs into \`~/.local/bin\`, which is on the PATH: Java, Go, Rust and .NET from the archive that its makers give out; PHP and Ruby, which have none for Linux, from conda-forge (\`micromamba create -y -p ~/.local/php -c conda-forge php\`). Not with an installer that one command downloads and runs (\`curl … | sh\`): in auto mode that always waits for a person.`,
      ...databaseLines(machine?.databases ?? null),
      ...phoneLines(machine?.phones),
      machine?.docker
        // Threads share the engine as they share localhost: two that started the same Compose project stopped each other's
        ? '- Docker works as on a computer: `docker`, `docker compose` and Testcontainers need nothing set. Nothing has to be started first. All threads share one engine, so give a Compose project a name of its own (`docker compose -p <name>`), leave out fixed ports where a test can take a free one, and remove what you started when you are done. `--privileged` and mounts from outside the working folder are refused.'
        // Asked for a service with tests against PostgreSQL, an agent wrote them for Testcontainers. All four were skipped, and it ended as blocked.
        : `- Without Docker, Testcontainers and Docker Compose do not start here, and tests that need them are skipped or fail: say which ones did not run, and never count them as passed. Where the repository has no tests with a database yet, write them so that they run here too, also when a plan names Testcontainers: with ${machine?.databases?.length ? 'the databases named above, or with one' : 'a database'} that starts as a normal program, for PostgreSQL in Java and Kotlin \`io.zonky.test:embedded-postgres\`. Say so in your summary.`,
    ]),
    // Its tests ran on H2 and passed. On MySQL the service did not start: a table option for MySQL alone had gone to every CREATE INDEX of the migration too.
    '- Tests on another database than the one the product runs on (H2 for MySQL) do not try what a migration does only there. After you add or change a migration, write its statements for the real one and read each of them; most tools do that without a server, such as Liquibase `updateSQL` with the URL `offline:mysql`. Say in your summary that the migration did not run on the real database.',
    // Four threads built with Gradle at once: the system ended their builds, `free` showed 16 GB of the host, and each started its build again as it was
    ...(memoryMb ? [
      `- All chats and threads of this workspace share its ${Math.max(1, Math.round(memoryMb / 1024))} GB of memory; \`free\` may show the memory of the machine around it, which is more. When a command ends with "Killed" or exit code 137, or a build says that its daemon or compiler disappeared, the memory was used up, mostly because other threads build at the same time. Do not run the same command again as it was: let it use less (one worker, a smaller heap, no second daemon, only the tests you need), or wait a few minutes. If it still does not fit, say so: a larger size of the workspace helps.`,
    ] : []),
    `${HOSTS_LINE}${named}${more}. Every other address is refused (403 from the proxy). Do not search for a way around that, such as a mirror or someone's copy of the packages: tell the user which hosts the task needs, and that ${
      ruledBy?.network === undefined
        ? 'an owner or admin of the organisation adds them in Settings > Network access, after which the workspace has to be stopped and started'
        : `the rules name the hosts of this work, so an owner or admin of the organisation adds them in Settings > Rule sets to the rules that do so${ruledBy.network}, and in Settings > Network access where they are not there yet`
    }.`,
    ...(languages ? [languages] : []),
    ...(machine?.couldBePrepared && !ownSystem ? [PREPARED_LINE] : []),
    // A script wanted a key that nobody had entered. Its agent looked for it with 25 commands: in old commits, in the home folder, in the app's own files and at other repositories
    secretsLine(machine?.secrets, ruledBy?.secrets),
    // An agent asked to delete a source tried a dozen commands: `rm` in the shell met a read-only folder, and as a dev
    // server, which does not see the folder at all, it "succeeded" while the source was still there.
    ...(folders ? [
      `- \`~\` is \`${folders.home}\`. \`~/.nexgile-opencode\` is \`${folders.config}\`, so \`~/.nexgile-opencode/docs/browser-tools.md\` is \`${folders.config}/docs/browser-tools.md\`: the app's guides, settings, sources and skills. Commands and dev servers cannot change anything there; write files there with your file tools. You cannot delete a source or a skill: do not try, and tell the user that the workspace's owner deletes it under Toolkit, with Delete in its menu.`,
    ] : []),
  ];
}

/** The section, with a leading and trailing newline like the other optional sections. */
export function environmentPromptSection(facts: EnvironmentFacts): string {
  const lines = [osLine(facts)];
  if (!facts.profile) lines.push(...automaticShellLines(facts));
  // Whatever the shell, macOS's own tools are the BSD ones
  if (facts.platform === 'darwin') {
    lines.push('- The command-line tools are the BSD versions: `sed -i \'\'` edits in place, and some GNU-only flags are missing.');
  }
  if (facts.sandboxEnabled && facts.platform === 'win32') {
    lines.push('- The command sandbox is on: where it can start, commands run in Linux inside WSL2 instead, where `C:\\` is `/mnt/c/`.');
  }
  // bubblewrap (`--unshare-pid --die-with-parent`): asked for a loop in the background, an agent started it with
  // `nohup … &`, said "started", and it was gone. macOS's sandbox leaves such a process running.
  if (facts.sandboxEnabled && facts.platform !== 'darwin') {
    lines.push('- A command\'s processes end with it: what `&`, `nohup` or `setsid` starts is stopped as soon as the Bash/bash call returns. Start what has to go on with `dev_server`, also a job that ends by itself.');
  }
  // An agent that knew a check to take two and a half minutes asked for 220 seconds, lost two minutes to the limit and only then began it anew
  if (facts.commandSeconds) {
    lines.push(`- A shell command is stopped after ${formatCommandTimeout(facts.commandSeconds)}, also when its \`timeout\` asks for more (the limit in Settings > AI > Terminal commands). Start what will take longer, such as a full test suite or a first build, with \`dev_server\` from the beginning (or with \`run_in_background\` where your shell tool has it), and read its output until it ends.`);
  }
  if (facts.cloudHosts) lines.push(...cloudWorkspaceLines(facts));
  // On a Mac a rule that hides names took "Darwin" for a person. The hosts are what an organisation has written, so their line is looked at.
  for (const line of lines) if (!line.startsWith(HOSTS_LINE)) ours(line);
  const shell = facts.profile ? `\n\n${shellProfileNote(facts.profile)}` : '';
  return `\n## Environment\n\n${lines.join('\n')}${shell}\n`;
}
