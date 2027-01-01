/**
 * Which shell reads the commands of a chat, and which lines every shell reads alike.
 *
 * The same line can only read in one shell and remove files in another: `echo "a\"; rm x; \"b"` is one text for bash, and three commands
 * for PowerShell. So whoever decides that a line may run without a question must know who will read it.
 */
import { readSandboxSettings } from '../sandbox/settings.ts';
import type { TerminalProfile } from '../terminal/profiles.ts';

/** `other`: the Command Prompt, or a shell that is not known before the command runs */
export type CommandShell = 'bash' | 'powershell' | 'other';

/**
 * The shell of a chat whose commands run in the person's default terminal profile. Without one they run in bash (Git Bash on Windows).
 *
 * Claude's Bash starts the profile's own shell in any case (`wrapBash`). Pi runs a command in bash instead where the sandbox is on, and in
 * the profile's shell again where no sandbox can be made.
 */
export function commandShellOf(
  shellProfile: { profile: Pick<TerminalProfile, 'family'>; wrapBash: boolean } | undefined,
  isSandboxOn: () => boolean = () => readSandboxSettings().enabled,
): CommandShell {
  const family = shellProfile?.profile.family;
  if (family === undefined || family === 'posix' || family === 'wsl') return 'bash';
  return family === 'powershell' && (shellProfile!.wrapBash || !isSandboxOn()) ? 'powershell' : 'other';
}

/** Words without quotes, variables and escapes, with `|`, `||` or `&&` between the commands: bash, PowerShell and cmd read them alike. */
export function readsAlikeInEveryShell(command: string): boolean {
  return /^(?:[\w ./:=+~-]|&&|\|\|?(?!\|))*$/.test(command)
    // Parameters that set a variable, which only PowerShell knows
    && !/ -(?:[oepwi]v|\w*var\w*)\b/i.test(command);
}
