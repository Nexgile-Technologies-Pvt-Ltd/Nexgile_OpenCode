/**
 * THR-22: **Thread approvals** (Project settings) as permission rules of a thread's session.
 *
 * What a project's threads may do without asking: edit files inside their own folder, run the
 * commands the person listed, and push their own branch. The runner hands each thread session its
 * grant (`setThreadApprovals`); pre-tool-use adds these rules after the person's own (app,
 * workspace, source), so a deny or ask rule of theirs still wins, and an allow here approves the
 * call before Guarded mode screens it, as any allow rule does. The always-ask class (permanent
 * deletion, protected paths) still asks.
 *
 * Never covered, whatever the list says: merging, force-pushing, deleting a branch
 * (`threadCommandNeverCovered`), and a write outside the thread's folder. For a shell line with
 * several commands every one must be covered (`npm test && git push --force` is not).
 */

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
   * **Threads run in auto mode**: what would ask the person is refused at once instead, as auto
   * mode's decision (`threadAutoModeRefusal`), so the thread carries on without it.
   */
  autoMode?: boolean;
}

/**
 * THR-22: with **Threads run in auto mode** on (and the thread's session still Guarded), a call
 * that would ask the person is refused at once, labelled as auto mode's decision: the thread
 * carries on without it and names it under could_not_reach. A thread then waits on the person
 * only when it asks a question in its report.
 */
export function threadAutoModeRefusal(grant: Pick<ThreadApprovalGrant, 'autoMode'> | undefined, permissionMode: string, why: string): { type: 'block'; reason: string } | undefined {
  if (!grant?.autoMode || permissionMode !== 'guarded') return undefined;
  return {
    type: 'block',
    reason: `Auto mode refused this (auto mode's decision, not the person's): ${why}. Nobody is asked while threads run in auto mode. Carry on without it and name it under could_not_reach in your report; if your whole task needs it, report blocked.`,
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
