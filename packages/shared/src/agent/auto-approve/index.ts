/**
 * Auto-approval checks, ported from the Nexgile Coding Agent (VS Code
 * extension, `src/core/auto-approval/` and the helpers it uses) with their
 * behaviour unchanged: the allowed/denied command prefix rules, the
 * catastrophic-deletion guard, file patterns for per-file grants, the files
 * that may hold secrets, and the browser-install guard.
 *
 * Pure checks only; nothing here is wired into the app yet. Their doc comments
 * keep the source's reasoning, so they still name the source's callers
 * (`checkAutoApproval`, `hardenRead`, auto mode's never-auto list, …), which
 * say what each check is for, not code in this repository.
 */

export {
  containsDangerousSubstitution,
  findLongestPrefixMatch,
  getCommandDecision,
  getSingleCommandDecision,
  isAutoApprovedSingleCommand,
  isAutoDeniedSingleCommand,
} from './commands.ts';
export type { CommandDecision } from './commands.ts';

export { parseCommand } from './parse-command.ts';
export type { ShellToken } from './parse-command.ts';

export {
  braceExpansions,
  detectCatastrophicCommand,
  gitConfiguredCommands,
  globSegmentPattern,
  simpleCommands,
} from './catastrophic-commands.ts';
export type { CatastrophicCommand, CatastrophicCommandOptions, SimpleCommand } from './catastrophic-commands.ts';

export { isFileMatchedByPatterns, toMatcherPattern } from './file-patterns.ts';

export {
  asksToReadSensitiveFile,
  isSecretsExempt,
  isSensitiveFile,
  namesSensitiveFile,
  readingsOf,
  readsSensitiveFile,
} from './sensitive-files.ts';
export type { ReadsSensitiveFileOptions, SensitiveFileOptions } from './sensitive-files.ts';

export { isSensitivePath, SENSITIVE_DIRECTORIES, SENSITIVE_FILE_PATTERNS } from './sensitive-paths.ts';
export { stripFileStream } from './strip-file-stream.ts';
export { match, PERMISSION_MAX_PATTERN_LENGTH } from './wildcard.ts';
export { realpathNative } from './real-path.ts';

export { installsBrowser } from './browser-install.ts';
