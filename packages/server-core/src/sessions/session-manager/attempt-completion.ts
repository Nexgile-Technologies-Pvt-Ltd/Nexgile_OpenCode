/**
 * `attempt_completion` in every chat, with the Coding Agent's checks (AttemptCompletionTool.ts),
 * in its order. A refused result is the tool's corrective error and ends nothing:
 *
 * 1. Spec mode: an approved spec document changed since its checkpoint goes back through it first.
 * 2. A link that names code must open the line that holds it.
 * 3. A GitHub Action version written into a workflow must have been looked up.
 * 4. A command the result reports as run must have run in this chat.
 * 5. The report checks of the chat's mode: a Reviewer's verdict follows its issues, a Tester's
 *    verdict its own Page health and Notes, the Orchestrator and Reviewers state no value nothing
 *    printed, a Security report names no advisory it could not check and counts its IDs, a
 *    Dependency Upgrade counts its IDs, Translate counts its markers, Chat ends with its answer.
 *
 * Checks 2 to 5 refuse each problem once (the agent's per-task sets): a model sure of its words
 * sends them again. The spec check refuses until the document is reviewed.
 *
 * Not here, because this app has no counterpart: a write-scoped task's scope, Agent Teams mail,
 * background sub-agents' results, result schemas, the edit review, auto-fix of new problems,
 * BeforeTaskComplete hooks, a thread's second opinion and the /goal judge; nor the checks of
 * Greenfield's Tester verdicts (no Greenfield builder yet).
 */

import {
  TASK_COMPLETED_ACK,
  completionMessages,
  describeMisplacedCitations,
  describeUncheckedActionPins,
  describeUnrunCommandClaims,
  findClosingOffer,
  findMiscountedIds,
  findMiscountedMarkers,
  findMisplacedCitations,
  findPassedPageHealthProblem,
  findPredictedNotes,
  findPredictedValues,
  findReviewVerdictProblem,
  findUncheckedActionPins,
  findUncheckedAdvisories,
  findUnobservedValues,
  findUnrunCommandClaims,
  personText,
  readPackageScripts,
  type CompletionSourceMessage,
  type ReportProblem,
} from '@nexgile/shared/modes/completion'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { onlyGivenText } from './data-words'
import { specCompletionRefusal } from './spec-checkpoint'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

type Check = () => ReportProblem | undefined | Promise<ReportProblem | undefined>

/** The folder the result's links and commands are read against: the chat's working folder. */
function folderOf(managed: ManagedSession): string {
  return resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
}

function refusedSets(managed: ManagedSession): NonNullable<ManagedSession['completionRefused']> {
  managed.completionRefused ??= { citations: new Set(), actionPins: new Set(), commandClaims: new Set(), reports: new Set() }
  return managed.completionRefused
}

/** The mode's report checks, first problem first (Coding Agent `refuseInconsistentReport`). */
function reportChecks(mode: string, cwd: string, result: string, person: () => string): Check[] {
  switch (mode) {
    case 'reviewer': return [() => findReviewVerdictProblem(result), () => findUnobservedValues(cwd, result)]
    case 'code-reviewer': return [() => findUnobservedValues(cwd, result)]
    case 'tester': return [() => findPassedPageHealthProblem(result, person()), () => findPredictedNotes(result)]
    case 'orchestrator': return [() => findPredictedValues(result)]
    case 'security': return [() => findUncheckedAdvisories(result, person()), () => findMiscountedIds(result)]
    case 'depupgrade': return [() => findMiscountedIds(result)]
    case 'translate': return [() => findMiscountedMarkers(cwd, result)]
    case 'chat': return [() => findClosingOffer(result)]
    default: return []
  }
}

/** Why this result may not end the task yet, or undefined when it may. */
export async function checkAttemptCompletion(this: SessionManager, managed: ManagedSession, result: string): Promise<string | undefined> {
  const spec = specCompletionRefusal.call(this, managed)
  if (spec) return spec

  const cwd = folderOf(managed)
  const refused = refusedSets(managed)
  const messages = managed.messages as unknown as CompletionSourceMessage[]

  const misplaced = await findMisplacedCitations(cwd, result)
  if (!misplaced.every(citation => refused.citations.has(citation.link))) {
    for (const citation of misplaced) refused.citations.add(citation.link)
    return describeMisplacedCitations(misplaced)
  }

  const rows = completionMessages(messages)
  const pins = await findUncheckedActionPins(cwd, rows)
  const pinKey = ({ action, ref, file }: { action: string; ref: string; file: string }) => `${action}@${ref} ${file}`
  if (!pins.every(pin => refused.actionPins.has(pinKey(pin)))) {
    for (const pin of pins) refused.actionPins.add(pinKey(pin))
    return describeUncheckedActionPins(pins)
  }

  // Only inline code can name a command
  if (result.includes('`')) {
    const claims = findUnrunCommandClaims(result, rows, await readPackageScripts(cwd))
    if (!claims.every(claim => refused.commandClaims.has(claim.command))) {
      for (const claim of claims) refused.commandClaims.add(claim.command)
      return describeUnrunCommandClaims(claims)
    }
  }

  for (const check of reportChecks(managed.modeSlug ?? 'code', cwd, result, () => personText(messages))) {
    const problem = await check()
    if (problem && !refused.reports.has(problem.key)) {
      refused.reports.add(problem.key)
      return problem.message
    }
  }
  return undefined
}

/** An accepted result in a chat nobody delegated: it is the chat's answer for this turn. */
export async function completeTopLevelTask(this: SessionManager, managed: ManagedSession, result: string): Promise<{ message: string }> {
  managed.turnCompletionResult = await onlyGivenText(managed, result)
  sessionLog.info(`[attempt_completion] ${managed.id}: task completed (${result.length} characters)`)
  return { message: TASK_COMPLETED_ACK }
}
