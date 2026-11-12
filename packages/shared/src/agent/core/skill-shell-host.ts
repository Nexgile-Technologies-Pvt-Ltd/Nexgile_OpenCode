/**
 * The agent's side of commands in skills and commands (SKL-07): the switches, the folder's
 * approval and each command's decision, then the run (`skills/skill-shell.ts` holds the rules).
 *
 * Each command is judged exactly as a Bash call of the agent would be (`checkScriptedToolCall`:
 * hooks.json, the permission pipeline with the session's mode and rules, the Guarded check, the
 * approval card, the user's Pre Tool Use hooks). A folder's skill or command first asks once, on
 * one card listing its exact commands ("Run these commands for this skill" / "Not now"), whatever
 * the mode; only the person answers it. Once approved, its commands ask no second time, but a
 * rule or hook that refuses one, or the always-ask class, still applies.
 */

import { isFolderTrusted } from '../../config/trusted-folders.ts';
import { getSkillShellEnabled } from '../../config/storage/preferences.ts';
import { currentSkillsPolicy } from '../../skills/policy-state.ts';
import { shellKindOf, type SkillShellCommandOutcome, type SkillShellEntry, type SkillShellHost, type SkillShellSource } from '../../skills/skill-shell.ts';
import { runSkillShellProcess } from '../../skills/skill-shell-process.ts';
import { checkScriptedToolCall, type ScriptCallCheckDeps } from '../tool-script/check-call.ts';

export const SKILL_SHELL_APPROVAL_REASON = 'a command in a skill or command from this folder';

export interface SkillShellHostDeps {
  /** Where commands run, and whose trust a folder's commands need */
  workingDirectory: string;
  /** The checks a Bash call of the agent goes through */
  check: ScriptCallCheckDeps;
  /** This session's approved folder lists (`kind:name:key`) */
  approvals: Set<string>;
  /** The chat's "Ran N commands for X" row */
  report?: (source: SkillShellSource, entries: SkillShellEntry[]) => void;
  signal?: AbortSignal;
  /** Test seams */
  policyAllows?: () => boolean;
  settingOn?: () => boolean;
  folderTrusted?: () => boolean;
  run?: typeof runSkillShellProcess;
}

const approvalId = (source: SkillShellSource, key: string) => `${source.kind}:${source.name}:${key}`;

export function createSkillShellHost(deps: SkillShellHostDeps): SkillShellHost {
  const signal = deps.signal ?? new AbortController().signal;
  return {
    policyAllows: deps.policyAllows ?? (() => currentSkillsPolicy().allowSkillShell),
    settingOn: deps.settingOn ?? getSkillShellEnabled,
    folderTrusted: deps.folderTrusted ?? (() => isFolderTrusted(deps.workingDirectory)),
    shellKind: () => shellKindOf(undefined),
    isApproved: (source, key) => deps.approvals.has(approvalId(source, key)),
    remember: (source, key) => {
      deps.approvals.add(approvalId(source, key));
    },
    async askApproval(source, commands) {
      const what = source.kind === 'skill' ? `The skill ${source.name}` : `The command /${source.name}`;
      try {
        // Only the person's Approve runs them (a hook's refusal reads as a string: not approved)
        return (await deps.check.askPermission({
          toolName: 'Bash',
          command: commands.join('\n'),
          description: `${what} asks to run ${commands.length === 1 ? 'a command' : `${commands.length} commands`} before the agent reads it`,
          type: 'skill_commands',
          reason: SKILL_SHELL_APPROVAL_REASON,
          skillCommands: commands,
          skillCommandsOf: source.kind,
          skillName: source.name,
          canRemember: false,
        }, undefined, signal)) === true;
      } catch {
        return false;
      }
    },
    async runCommand(source, command, approved): Promise<SkillShellCommandOutcome> {
      // The person approved this exact list on its card: a prompt for one of them is answered by
      // that, except the always-ask class and admin prompts, which ask again
      const check: ScriptCallCheckDeps = approved && source.repository
        ? {
            ...deps.check,
            askPermission: (request, remember, callSignal) => request.alwaysAsk || request.type === 'admin_approval'
              ? deps.check.askPermission({ ...request, canRemember: false }, remember, callSignal)
              : Promise.resolve(true),
          }
        : deps.check;
      const what = source.kind === 'skill' ? `the skill ${source.name}` : `the /${source.name} command`;
      const decision = await checkScriptedToolCall(check, 'Bash', { command, description: `Run a command of ${what} before the agent reads it` }, signal);
      if (!decision.allowed) {
        if (decision.reason === 'permission denied by user') return { notRun: 'approval' };
        return { refused: decision.reason };
      }
      // A hook may have rewritten it: what runs is the command the checks judged
      const judged = typeof decision.input?.command === 'string' ? decision.input.command : command;
      const ran = await (deps.run ?? runSkillShellProcess)({ command: judged, cwd: deps.workingDirectory, signal });
      return { ran };
    },
    report: (source, entries) => {
      try {
        deps.report?.(source, entries);
      } catch {
        // The row is a notice: the text still reaches the model
      }
    },
  };
}
