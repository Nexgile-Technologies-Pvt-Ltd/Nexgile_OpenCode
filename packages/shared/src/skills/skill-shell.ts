/**
 * Commands in skills and commands (SKL-07): an inline `` !`<command>` `` and a fenced block opened
 * with ```` ```! ```` run before the agent reads the text, and what they print takes their place.
 *
 * Ported from the Coding Agent (`src/services/skills/skillShell.ts`, SK-19). Who may run what:
 *
 * - **Nothing at all** while the skills policy says `allowSkillShell: false` (SKL-04), or while
 *   **Settings → Skills → Run commands in skills and commands** is off. Then the text is read as
 *   written.
 * - **The person's own** skill or command (global, workspace, a plugin's): each command goes
 *   through the decision a Bash call goes through: permission rules, the session's permission
 *   mode, else the approval card.
 * - **A folder's** (a `.nexgile/skills` or `.agents/skills` skill of the working folder, a
 *   folder command file, another tool's command): nothing runs unless the folder is trusted, and
 *   each command then asks on an approval card, whatever the permission mode, until the person
 *   approved that exact list in this session.
 *
 * The text is data from start to end: commands are found before the arguments are put in, so no
 * argument ever enters a command (only `${NEXGILE_SKILL_DIR}` / `${CLAUDE_SKILL_DIR}` are filled
 * there, quoted for the shell); an output is placed as text and never read again; a command that
 * did not run leaves `[not run: <reason>]`, and a note tells the model the output is missing.
 *
 * This file starts no process: the host (`agent/core/skill-shell-host.ts`) decides and runs.
 */

import { createHash, randomBytes } from 'node:crypto';

/** How long one command may run. */
export const SKILL_SHELL_TIMEOUT_MS = 30_000;
/** How much of one command's output is kept. */
export const SKILL_SHELL_OUTPUT_MAX_CHARS = 10_000;
/** How much of all the outputs of one skill or command is kept. */
export const SKILL_SHELL_TOTAL_MAX_CHARS = 30_000;
/** What marks an output that was cut. */
export const SKILL_SHELL_CUT = '[cut]';

/** The shells a command can run in, as far as quoting is concerned. */
export type SkillShellKind = 'posix' | 'powershell' | 'cmd';

/** Why a command did not run, in the words `[not run: …]` gives. */
export type SkillShellNotRunReason = 'approval' | 'rule' | 'policy' | 'setting' | 'untrusted';

export const SKILL_SHELL_NOT_RUN_TEXT: Readonly<Record<SkillShellNotRunReason, string>> = {
  approval: 'waiting for your approval',
  rule: 'refused by a permission rule',
  policy: 'turned off by your organisation',
  setting: 'turned off in Settings',
  untrusted: 'the folder is not trusted',
};

/** One `!` command found in a text. */
export interface SkillShellSpan {
  kind: 'inline' | 'block';
  /** The command as written. */
  command: string;
  /** Where its whole form starts in the text (the `!`, or the opening fence's line). */
  start: number;
  /** Where its whole form ends (after the closing backtick, or the closing fence). */
  end: number;
}

/** Where a skill's or command's text comes from. */
export interface SkillShellSource {
  kind: 'skill' | 'command';
  /** Its name, as `/name` calls it. */
  name: string;
  /** A file the working folder brought: it runs only in a trusted folder, once the person approved its commands. */
  repository: boolean;
  /** The skill's folder: `${NEXGILE_SKILL_DIR}` and `${CLAUDE_SKILL_DIR}` in its commands. */
  dir?: string;
}

/** What running one command gave. */
export interface SkillShellRunResult {
  stdout: string;
  stderr: string;
  /** Undefined when it was stopped (the timeout) or could not start. */
  exitCode?: number;
  timedOut?: boolean;
}

/** The decision on one command, then its run; or why it did not run. */
export type SkillShellCommandOutcome =
  | { ran: SkillShellRunResult }
  | { notRun: SkillShellNotRunReason }
  /** Refused by a check, in its words (a permission rule's reason, a hook's). */
  | { refused: string };

/** What runs a skill's commands: the switches, the approval and the process. */
export interface SkillShellHost {
  /** SKL-04's `allowSkillShell`. */
  policyAllows(): boolean;
  /** **Settings → Skills → Run commands in skills and commands**. */
  settingOn(): boolean;
  /** Whether the working folder is trusted. */
  folderTrusted(): boolean;
  /** The shell commands run in, for quoting the skill's folder. */
  shellKind(): SkillShellKind;
  /** Whether the person approved exactly this list (`skillShellApprovalKey`) for `source` in this session. */
  isApproved(source: SkillShellSource, key: string): boolean;
  remember(source: SkillShellSource, key: string): void;
  /**
   * Ask the person, on one card listing every command, whether a folder's skill or command may
   * run them ("Run these commands for this skill" / "Not now"). Only the person answers it.
   */
  askApproval(source: SkillShellSource, commands: string[]): Promise<boolean>;
  /**
   * Run one command: the decision a Bash call goes through, then the run. `approved` says the
   * person approved this exact list on the card, so the command asks no second time (rules,
   * hooks and the always-ask class still apply).
   */
  runCommand(source: SkillShellSource, command: string, approved: boolean): Promise<SkillShellCommandOutcome>;
  /** What the commands did, for the chat's "Ran N commands for X" row. */
  report?(source: SkillShellSource, entries: SkillShellEntry[]): void;
}

/** One command as the model's text shows it. */
export interface SkillShellEntry {
  /** The command as it runs: the skill's folder filled in. */
  command: string;
  /** What took its place in the text. */
  output: string;
  /** Its exit code; `timeout` when it was stopped at the limit. */
  exitCode?: number | 'timeout';
  /** Set when it did not run, with why. */
  notRun?: string;
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

const ORDINARY_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const SHELL_FENCE = /^ {0,3}(`{3,})!\s*$/;

interface Line {
  text: string;
  start: number;
  /** After the line's text, before its line break. */
  end: number;
}

/**
 * The `!` commands in `text`, in order: inline `` !`cmd` `` where the `!` starts the text or
 * follows whitespace, and blocks opened with ```` ```! ```` alone on their line and closed by a
 * fence at least as long. Nothing inside an ordinary fenced block or an inline code span is a
 * command; nor is an unclosed ```` ```! ```` block, or an empty one.
 */
export function findShellCommands(text: string): SkillShellSpan[] {
  const spans: SkillShellSpan[] = [];
  const lines = splitLines(text);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const shellFence = SHELL_FENCE.exec(line.text);
    if (shellFence) {
      const close = closingFence(lines, index + 1, '`', shellFence[1]!.length);
      // Unclosed: everything after it is code, as Markdown reads it
      if (close === undefined) break;
      const command = lines.slice(index + 1, close).map(body => body.text).join('\n');
      if (command.trim()) spans.push({ kind: 'block', command, start: line.start, end: lines[close]!.end });
      index = close;
      continue;
    }
    const fence = ORDINARY_FENCE.exec(line.text);
    // A backtick fence's info string has no backtick (CommonMark)
    if (fence && !(fence[1]!.startsWith('`') && fence[2]!.includes('`'))) {
      const close = closingFence(lines, index + 1, fence[1]![0]!, fence[1]!.length);
      if (close === undefined) break;
      index = close;
      continue;
    }
    spans.push(...inlineCommands(line.text, line.start));
  }
  return spans;
}

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  const breaks = /\r\n|\n|\r/g;
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = breaks.exec(text))) {
    lines.push({ text: text.slice(start, match.index), start, end: match.index });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start), start, end: text.length });
  return lines;
}

/** The index of the line that closes a fence of `char` at least `length` long, from `from`. */
function closingFence(lines: Line[], from: number, char: string, length: number): number | undefined {
  const close = char === '`' ? /^ {0,3}(`{3,})\s*$/ : /^ {0,3}(~{3,})\s*$/;
  for (let index = from; index < lines.length; index++) {
    const match = close.exec(lines[index]!.text);
    if (match && match[1]!.length >= length) return index;
  }
  return undefined;
}

/** The inline commands of one line; code spans are read as Markdown reads them. */
function inlineCommands(line: string, offset: number): SkillShellSpan[] {
  const spans: SkillShellSpan[] = [];
  let index = 0;
  while (index < line.length) {
    if (line[index] !== '`') {
      index++;
      continue;
    }
    const run = backtickRun(line, index);
    const closeAt = findRun(line, index + run, run);
    const bang = index > 0 && line[index - 1] === '!' && (index === 1 || /\s/.test(line[index - 2]!));
    if (closeAt === undefined) {
      // No closing run: the backticks are text
      index += run;
      continue;
    }
    const body = line.slice(index + run, closeAt);
    if (run === 1 && bang && body.trim()) spans.push({ kind: 'inline', command: body, start: offset + index - 1, end: offset + closeAt + 1 });
    index = closeAt + run;
  }
  return spans;
}

function backtickRun(line: string, at: number): number {
  let end = at;
  while (line[end] === '`') end++;
  return end - at;
}

/** Where the next run of exactly `length` backticks starts, from `from`. */
function findRun(line: string, from: number, length: number): number | undefined {
  let index = from;
  while (index < line.length) {
    if (line[index] !== '`') {
      index++;
      continue;
    }
    const run = backtickRun(line, index);
    if (run === length) return index;
    index += run;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// The skill's folder
// ---------------------------------------------------------------------------

const SKILL_DIR_PLACEHOLDER = /\$\{(?:NEXGILE_SKILL_DIR|CLAUDE_SKILL_DIR)\}/g;

type QuoteState = 'bare' | 'single' | 'double';

const PS_SINGLE = "'‘’‚‛";
const PS_DOUBLE = '"“”„';

/** The shell kind of a shell path or name: PowerShell, cmd.exe, else POSIX. */
export function shellKindOf(shell: string | undefined, platform: NodeJS.Platform = process.platform, comSpec: string | undefined = process.env.ComSpec): SkillShellKind {
  const resolved = shell || (platform === 'win32' ? comSpec || 'cmd.exe' : '/bin/sh');
  const name = (resolved.split(/[\\/]/).pop() ?? '').toLowerCase();
  if (/^(pwsh|powershell)(\.exe)?$/.test(name)) return 'powershell';
  if (/^cmd(\.exe)?$/.test(name)) return 'cmd';
  return 'posix';
}

/** Whether the text before `at` leaves the command inside quotes, as `kind` reads them. */
function quoteStateAt(command: string, at: number, kind: SkillShellKind): QuoteState {
  let state: QuoteState = 'bare';
  for (let index = 0; index < at; index++) {
    const char = command[index]!;
    if (kind === 'posix') {
      if (state === 'single') {
        if (char === "'") state = 'bare';
      } else if (char === '\\') {
        index++;
      } else if (state === 'double') {
        if (char === '"') state = 'bare';
      } else if (char === "'") {
        state = 'single';
      } else if (char === '"') {
        state = 'double';
      }
    } else if (kind === 'powershell') {
      if (state === 'single') {
        if (PS_SINGLE.includes(char)) {
          // Two single quotes are one quote inside the string
          if (index + 1 < at && PS_SINGLE.includes(command[index + 1]!)) index++;
          else state = 'bare';
        }
      } else if (char === '`') {
        index++;
      } else if (state === 'double') {
        if (PS_DOUBLE.includes(char)) {
          if (index + 1 < at && PS_DOUBLE.includes(command[index + 1]!)) index++;
          else state = 'bare';
        }
      } else if (PS_SINGLE.includes(char)) {
        state = 'single';
      } else if (PS_DOUBLE.includes(char)) {
        state = 'double';
      }
    } else if (state === 'double') {
      if (char === '"') state = 'bare';
    } else if (char === '^') {
      index++;
    } else if (char === '"') {
      state = 'double';
    }
  }
  return state;
}

/** `value` written so that `kind` reads it back as one literal word, where the command stands in `state`. */
export function quoteForShell(value: string, kind: SkillShellKind, state: QuoteState = 'bare'): string {
  if (kind === 'posix') {
    if (state === 'double') return value.replace(/[\\$`"]/g, '\\$&');
    const escaped = value.replace(/'/g, "'\\''");
    return state === 'single' ? escaped : `'${escaped}'`;
  }
  if (kind === 'powershell') {
    if (state === 'single') return value.replace(new RegExp(`[${PS_SINGLE}]`, 'g'), '$&$&');
    if (state === 'double') return value.replace(new RegExp(`[\`$${PS_DOUBLE}]`, 'g'), '`$&');
    return value.replace(new RegExp(`[\\s\`$&|;,(){}@#<>${PS_SINGLE}${PS_DOUBLE}]`, 'g'), '`$&');
  }
  const plain = value.replace(/"/g, '');
  return state === 'double' ? plain : `"${plain}"`;
}

/**
 * `command` with `${NEXGILE_SKILL_DIR}` and `${CLAUDE_SKILL_DIR}` filled in with `dir`, quoted for
 * `kind` where each stands. Nothing else is filled. Without `dir` (a command) nothing changes.
 */
export function fillSkillDir(command: string, dir: string | undefined, kind: SkillShellKind): string {
  if (!dir) return command;
  return command.replace(SKILL_DIR_PLACEHOLDER, (_match, at: number) => quoteForShell(dir, kind, quoteStateAt(command, at, kind)));
}

// ---------------------------------------------------------------------------
// Approval and outputs
// ---------------------------------------------------------------------------

/** What a folder skill's approval is kept under: the sha256 of its command list as it runs. */
export function skillShellApprovalKey(commands: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(commands)).digest('hex');
}

function trimEnd(text: string): string {
  return text.replace(/[\r\n]+$/, '');
}

/** Keeps at most `max` characters of `text`, and `[cut]` after what was cut. */
function cap(text: string, max: number): { text: string; used: number } {
  if (text.length <= max) return { text, used: text.length };
  const kept = text.slice(0, Math.max(0, max));
  return { text: kept ? `${kept}\n${SKILL_SHELL_CUT}` : SKILL_SHELL_CUT, used: kept.length };
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** `[not run: …]` for a reason, or for a check's own words. */
export function notRunMark(reason: SkillShellNotRunReason | { refused: string }): string {
  const words = typeof reason === 'string' ? SKILL_SHELL_NOT_RUN_TEXT[reason] : oneLine(reason.refused);
  return `[not run: ${words}]`;
}

/** The text that takes a command's place, its stream kept within `budget`. */
function formatOutcome(result: SkillShellRunResult, budget: number): { text: string; used: number; code?: number | 'timeout' } {
  if (!result.timedOut && result.exitCode === 0) {
    const kept = cap(trimEnd(result.stdout), Math.min(SKILL_SHELL_OUTPUT_MAX_CHARS, budget));
    return { text: kept.text, used: kept.used, code: 0 };
  }
  const code = result.timedOut ? 'timeout' : (result.exitCode ?? 1);
  const kept = cap(trimEnd(result.stderr), Math.min(SKILL_SHELL_OUTPUT_MAX_CHARS, budget));
  const mark = `[exit ${code}]`;
  return { text: kept.text ? `${kept.text}\n${mark}` : mark, used: kept.used, code };
}

// ---------------------------------------------------------------------------
// Masking and running
// ---------------------------------------------------------------------------

/**
 * Front matter with `run-commands: false`: its commands stay as written and nothing runs. A skill or command with commands that was taken
 * over from another tool has it until somebody has read them (CLI-9, `setup-import/`).
 */
export const SHELL_SWITCH = 'run-commands';
export const isShellSwitchedOff = (frontmatter: Record<string, unknown>): boolean => frontmatter[SHELL_SWITCH] === false || frontmatter[SHELL_SWITCH] === 'false';
/** The same for the text of a whole file. */
export const isShellSwitchedOffIn = (text: string): boolean => new RegExp(`^${SHELL_SWITCH}:\\s*["']?false["']?\\s*$`, 'm').test(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '');

/**
 * A text's `!` commands taken out for the arguments to go in: each is a placeholder no
 * substitution reads (no `$`), put back once the arguments are in.
 */
export interface MaskedSkillText {
  text: string;
  spans: SkillShellSpan[];
  /** The placeholder's pattern: `SKILLCMD-<nonce>-<index>`. */
  placeholder: RegExp;
}

/** Undefined when the text has no command, which is then untouched. */
export function maskShellCommands(raw: string): MaskedSkillText | undefined {
  const spans = findShellCommands(raw);
  if (spans.length === 0) return undefined;
  // A fresh nonce, so nothing in the text or in the arguments can name one
  const nonce = randomBytes(6).toString('hex');
  let text = '';
  let copied = 0;
  spans.forEach((span, index) => {
    text += raw.slice(copied, span.start) + `SKILLCMD-${nonce}-${index}`;
    copied = span.end;
  });
  text += raw.slice(copied);
  return { text, spans, placeholder: new RegExp(`SKILLCMD-${nonce}-(\\d+)`, 'g') };
}

/** `text` with each placeholder replaced in one pass, so nothing put in is read again. */
export function unmaskShellCommands(masked: MaskedSkillText, text: string, replacement: (index: number) => string): string {
  return text.replace(masked.placeholder, (_match, index: string) => replacement(Number(index)));
}

/** `text` with each placeholder back as the command was written (nothing ran). */
export function unmaskAsWritten(masked: MaskedSkillText, raw: string, text: string): string {
  return unmaskShellCommands(masked, text, index => raw.slice(masked.spans[index]!.start, masked.spans[index]!.end));
}

function noneRun(commands: string[], reason: SkillShellNotRunReason): SkillShellEntry[] {
  return commands.map(command => ({ command, output: notRunMark(reason), notRun: SKILL_SHELL_NOT_RUN_TEXT[reason] }));
}

/**
 * Whether the commands of a text would run at all: the policy and the setting. When not, the
 * text is read as written (SKL-07: off, the line is left as text and nothing runs).
 */
export function skillShellActive(host: Pick<SkillShellHost, 'policyAllows' | 'settingOn'>): boolean {
  return host.policyAllows() && host.settingOn();
}

/**
 * Runs the commands of `spans` for `source`, in order, once each: the switches, the folder's
 * approval, then each command's own decision and run.
 */
export async function runShellCommands(spans: readonly SkillShellSpan[], source: SkillShellSource, host: SkillShellHost): Promise<{ entries: SkillShellEntry[]; note?: string }> {
  const kind = host.shellKind();
  const commands = spans.map(span => fillSkillDir(span.command, source.dir, kind));
  let entries: SkillShellEntry[] | undefined;
  let approved = false;
  if (!host.policyAllows()) entries = noneRun(commands, 'policy');
  else if (!host.settingOn()) entries = noneRun(commands, 'setting');
  // An untrusted folder never runs them, and no card asks
  else if (source.repository && !host.folderTrusted()) entries = noneRun(commands, 'untrusted');
  else if (source.repository) {
    // One card for the whole list, before any runs; a changed list asks again
    const key = skillShellApprovalKey(commands);
    approved = host.isApproved(source, key);
    if (!approved && commands.length > 0) {
      approved = await host.askApproval(source, commands);
      if (approved) host.remember(source, key);
      else entries = noneRun(commands, 'approval');
    }
  }

  if (!entries) {
    entries = [];
    let budget = SKILL_SHELL_TOTAL_MAX_CHARS;
    for (const command of commands) {
      const outcome = await host.runCommand(source, command, approved);
      if ('ran' in outcome) {
        const formatted = formatOutcome(outcome.ran, budget);
        budget -= formatted.used;
        entries.push({ command, output: formatted.text, exitCode: formatted.code });
      } else if ('notRun' in outcome) {
        entries.push({ command, output: notRunMark(outcome.notRun), notRun: SKILL_SHELL_NOT_RUN_TEXT[outcome.notRun] });
      } else {
        entries.push({ command, output: notRunMark(outcome), notRun: oneLine(outcome.refused) });
      }
    }
  }

  if (entries.length > 0) host.report?.(source, entries);
  const missing = entries.filter(entry => entry.notRun !== undefined).length;
  return { entries, ...(missing > 0 ? { note: missingNote(source, missing, entries.length) } : {}) };
}

/**
 * A text with its `!` commands run and their output in place, then `substitute` (the arguments)
 * applied to the rest: it never sees a command, so no argument enters one. A text without
 * commands, or while they are off, is `substitute(raw)` with the commands as written.
 */
export async function expandSkillShell(
  raw: string,
  substitute: (text: string) => string,
  source: SkillShellSource,
  host: SkillShellHost | undefined,
): Promise<{ text: string; entries: SkillShellEntry[]; note?: string }> {
  const masked = maskShellCommands(raw);
  if (!masked) return { text: substitute(raw), entries: [] };
  const substituted = substitute(masked.text);
  if (!host || !skillShellActive(host)) return { text: unmaskAsWritten(masked, raw, substituted), entries: [] };
  const run = await runShellCommands(masked.spans, source, host);
  return {
    text: unmaskShellCommands(masked, substituted, index => run.entries[index]?.output ?? ''),
    entries: run.entries,
    ...(run.note ? { note: run.note } : {}),
  };
}

/** The line that tells the model some output is missing. */
export function missingNote(source: Pick<SkillShellSource, 'kind'>, missing: number, total: number): string {
  const what = source.kind === 'skill' ? 'this skill' : 'this command';
  const which = missing === total
    ? total === 1 ? `The command in ${what} did not run` : `None of the ${total} commands in ${what} ran`
    : `${missing} of the ${total} commands in ${what} did not run`;
  return `Command output missing: ${which}, so ${missing === 1 ? 'its output is' : 'their output is'} not in the text below; [not run: <reason>] stands where it would be. Do not run ${missing === 1 ? 'it' : 'them'} another way: tell the user what is missing if it matters.`;
}
