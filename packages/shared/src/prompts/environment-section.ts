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
 *   on PATH; elsewhere /bin/bash, else bash on PATH, else sh). Claude's Bash tool runs Git Bash on
 *   Windows (`CLAUDE_CODE_GIT_BASH_PATH`, agent/options.ts).
 * - `dev_server` on Automatic: apps/electron `terminal/shell.ts` `resolveShell` (Windows
 *   PowerShell, else cmd.exe; macOS $SHELL, zsh by default; Linux $SHELL, else bash, else sh).
 * - A chosen profile runs both, and `shellProfileNote` already says so.
 * - The sandbox on Windows runs commands in WSL2 (sandbox/backends.ts); on macOS and Linux it
 *   keeps the host's OS and shell, so only Windows gets a line for it.
 */

import { shellProfileNote, type TerminalProfile } from '../terminal/profiles.ts';

export interface EnvironmentFacts {
  /** `process.platform` */
  platform: NodeJS.Platform;
  /** `os.release()`: the Windows build, or the Darwin/Linux kernel version */
  release: string;
  /** `process.arch` */
  arch: string;
  /** The default terminal profile from Settings; null = Automatic */
  profile: TerminalProfile | null;
  /** Settings > Sandbox: run agent commands in the sandbox */
  sandboxEnabled: boolean;
}

function osLine(platform: NodeJS.Platform, release: string, arch: string): string {
  if (platform === 'win32') return `- Operating system: Windows (${release}, ${arch}).`;
  if (platform === 'darwin') return `- Operating system: macOS (Darwin ${release}, ${arch}).`;
  if (platform === 'linux') return `- Operating system: Linux (kernel ${release}, ${arch}).`;
  return `- Operating system: ${platform} (${release}, ${arch}).`;
}

/** What runs the commands while the terminal profile is Automatic. */
function automaticShellLines(platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    return [
      '- Shell commands (the Bash/bash tool) run in Git Bash, a bash for Windows: write POSIX commands (`ls`, `grep`, `cat`), not PowerShell or Command Prompt ones. Write paths with forward slashes (`C:/Users/me` or `/c/Users/me`): bash reads an unquoted `\\` as an escape.',
      '- `dev_server` commands run in Windows PowerShell instead: `$env:PORT=3100; npm start`, not `PORT=3100 npm start`.',
    ];
  }
  return [
    platform === 'darwin'
      ? '- Shell commands run in a POSIX shell (bash or zsh); `dev_server` runs in the user\'s login shell (zsh by default).'
      : '- Shell commands run in a POSIX shell (bash, or sh where bash is missing); `dev_server` runs in the user\'s shell ($SHELL).',
  ];
}

/** The section, with a leading and trailing newline like the other optional sections. */
export function environmentPromptSection(facts: EnvironmentFacts): string {
  const lines = [osLine(facts.platform, facts.release, facts.arch)];
  if (!facts.profile) lines.push(...automaticShellLines(facts.platform));
  // Whatever the shell, macOS's own tools are the BSD ones
  if (facts.platform === 'darwin') {
    lines.push('- The command-line tools are the BSD versions: `sed -i \'\'` edits in place, and some GNU-only flags are missing.');
  }
  if (facts.sandboxEnabled && facts.platform === 'win32') {
    lines.push('- The command sandbox is on: where it can start, commands run in Linux inside WSL2 instead, where `C:\\` is `/mnt/c/`.');
  }
  const shell = facts.profile ? `\n\n${shellProfileNote(facts.profile)}` : '';
  return `\n## Environment\n\n${lines.join('\n')}${shell}\n`;
}
