/**
 * THR-22: **Thread approvals** (Project settings) as permission rules of a thread's session.
 *
 * What a project's threads may do without asking: edit files inside their own folder, run the
 * commands the person listed, and push their own branch. The runner hands each thread session its
 * grant (`setThreadApprovals`); pre-tool-use adds these rules after the person's own (app,
 * workspace, source), so a deny or ask rule of theirs still wins, and an allow here approves the
 * call before Guarded mode screens it, as any allow rule does. The always-ask class (permanent
 * deletion, protected paths) still asks, except the thread's cleanup of what it made itself
 * (`threadOwnCleanup`, #347).
 *
 * Never covered, whatever the list says: merging, force-pushing, deleting a branch
 * (`threadCommandNeverCovered`), and a write outside the thread's folder. For a shell line with
 * several commands every one must be covered (`npm test && git push --force` is not).
 */

import { collectShellCommands, commandBaseName } from './shell-commands.ts';
import { isAbsolute, relative, resolve } from 'node:path';
import type { PermissionRule } from '../mode-types.ts';
import { ownBranchPushCommands, threadCommandNeverCovered } from '../../threads/approvals.ts';
import { compilePermissionRule, type CompiledPermissionRule } from './permission-rules.ts';

/** What one thread session may do without asking. */
export interface ThreadApprovalGrant {
  /** The thread's own folder: its worktree, or the project's folder. */
  folder: string;
  /** **Edit files inside the thread's own folder**. */
  edits: boolean;
  /** **Commands threads run without asking** (permission-rule globs: `npm test`, `pnpm lint *`). */
  commands: readonly string[];
  /** Its own branch, while **Push the thread's own branch** is on. */
  branch?: string;
  /**
   * #347: its own worktree (the root), when it works in one and edits its folder without asking
   * (`edits`): untracked files there are its own to delete without an ask (`threadOwnCleanup`).
   */
  worktree?: string;
  /** #347: when the thread was made (ms), with `edits` too: a temp file made since is its own to delete. */
  since?: number;
  /**
   * **Threads run in auto mode**: the thread's session runs in auto mode. What auto mode leaves
   * with the person waits for their Approve or Deny on the thread's card and pane (#342); only a
   * computer-use prompt, which no thread card shows, is refused at once (`threadAutoModeRefusal`).
   */
  autoMode?: boolean;
}

/**
 * A computer-use prompt of a thread in auto mode (and the thread's session still Guarded): no
 * thread card shows one, so it is refused at once, labelled as auto mode's decision, and the
 * thread carries on without it and names it under could_not_reach. Every other prompt of a thread
 * asks the person (#342; before, they were all refused here, so a paused auto mode deadlocked it).
 */
export function threadAutoModeRefusal(grant: Pick<ThreadApprovalGrant, 'autoMode'> | undefined, permissionMode: string, why: string): { type: 'block'; reason: string } | undefined {
  if (!grant?.autoMode || permissionMode !== 'guarded') return undefined;
  return {
    type: 'block',
    reason: `Auto mode refused this (auto mode's decision, not the person's): ${why}. A thread cannot ask the person for this. Carry on without it and name it under could_not_reach in your report; if your whole task needs it, report blocked.`,
  };
}

function inside(folder: string, path: string): boolean {
  const rel = relative(resolve(folder), resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function covered(text: string): boolean {
  return !threadCommandNeverCovered(text.split(/\s+/).filter(Boolean));
}

function escapeGlob(text: string): string {
  return text.replace(/[\\*?]/g, ch => `\\${ch}`);
}

function shellAllow(match: string, comment: string): CompiledPermissionRule | null {
  const rule: PermissionRule = { capability: 'shell', match, effect: 'allow', comment };
  const compiled = compilePermissionRule(rule, 'workspace', { file: 'Thread approvals' });
  if (!compiled || compiled.matcher.kind !== 'pattern') return null;
  const test = compiled.matcher.test;
  return { ...compiled, matcher: { kind: 'pattern', test: text => covered(text) && test(text) } };
}

/** The grant as allow rules (none when it allows nothing). */
export function threadApprovalRules(grant: ThreadApprovalGrant): CompiledPermissionRule[] {
  const rules: CompiledPermissionRule[] = [];
  if (grant.edits && grant.folder) {
    const folder = grant.folder;
    rules.push({
      rule: { capability: 'file_write', match: `re:^${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, effect: 'allow', comment: 'Thread approvals: edit files inside the thread’s own folder' },
      origin: 'workspace',
      file: 'Thread approvals',
      matcher: { kind: 'pattern', test: path => inside(folder, path) },
    });
  }
  for (const command of grant.commands) {
    const rule = shellAllow(command.trim(), 'Thread approvals: commands threads run without asking');
    if (rule) rules.push(rule);
  }
  if (grant.branch) {
    for (const command of ownBranchPushCommands(grant.branch)) {
      const rule = shellAllow(escapeGlob(command), 'Thread approvals: push the thread’s own branch');
      if (rule) rules.push(rule);
    }
  }
  return rules;
}

/**
 * A thread's shell command that leaves a process running in the background (`server &`,
 * `(app &) && curl …`) is refused when the thread has `dev_server`: a process started that way
 * outlives the thread (it kept a dev server and its port busy after the thread finished, and after
 * the app closed), while the runner stops a thread's dev servers when it reports. Jobs the line
 * waits for (`a & b & wait`) are fine.
 */
export function threadBackgroundRefusal(command: string, hasDevServer: boolean): string | undefined {
  if (!hasDevServer || !command.includes('&')) return undefined;
  const commands = collectShellCommands(command);
  const last = commands.map((cmd, i) => (cmd.background ? i : -1)).filter(i => i >= 0).at(-1);
  if (last === undefined) return undefined;
  if (commands.slice(last + 1).some(cmd => commandBaseName(cmd.argv[0] ?? '') === 'wait')) return undefined;
  return 'A thread does not start background processes from a shell (`&`): one left running outlives the thread and keeps its port busy. '
    + 'Start a server or watcher with the dev_server tool instead (`mcp__session__dev_server`: action "start", then "output" to read it and "stop" when done); '
    + 'the app also stops your dev servers when you report. For short jobs run in parallel, end the line with `wait`.';
}
