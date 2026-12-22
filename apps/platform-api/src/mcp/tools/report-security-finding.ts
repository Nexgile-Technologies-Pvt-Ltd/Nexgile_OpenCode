/**
 * IMP-10: `report_security_finding`, where the agent takes a security weakness it came across in the code: to the
 * project's security contacts (`specs/findings.ts`), never into its answer, a document or a comment.
 *
 * - Only the Ask the agent chat's own client lists and calls it (`agentOnly`), in every turn: it changes nothing the
 *   project sees, so it is a read for the token's scopes, and a turn that only reads (Plan first, or
 *   `specs.agent_writes` off) reports too. An automation's run always has it. Anyone who may ask the agent about the
 *   project reports this way, a Viewer too; they do not see the finding unless they are one of its people.
 * - In a turn the project is the chat's, and the answer must still be written (`checkTurnPlace`).
 * - **It answers the same for every report**, new or known before, so nobody learns from it what is on the list.
 * - At most `SECURITY_FINDING_LIMITS.perTurn` new findings an answer and `perPersonHour` an hour for one person
 *   (`limit_reached`): text in the code cannot make the agent fill the contacts' list.
 * - The kill switch `specs.security_findings`: while off it is not listed and a call answers `feature_disabled`.
 */
import { SECURITY_FINDING_LIMITS, type SecurityFindingEvidence } from '@nexgile/platform-client'
import { findingsEnv, reportFinding } from '../../specs/findings.ts'
import { agentTurnOf, checkTurnPlace } from '../agent-turn.ts'
import { REPORT_SECURITY_FINDING } from '../client-tools.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { fileBugRefOf } from './file-bug.ts'
import { findOne, findVisibleProject, inOrg, organisationsOf } from './lookup.ts'

const FLAG = 'specs.security_findings' as const

/** What a call answers while the kill switch is off. */
export const SECURITY_FINDINGS_OFF =
  'Security findings cannot be reported here now. Do not describe the weakness in a document, a comment or a work item: tell the person in one sentence that you came across something a security contact of the project should look at with them.'

/** Whether the kill switch is on for the person (in `orgId`, when known). */
export function securityFindingsOn(deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean {
  return deps.app.flags.isEnabled(FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })
}

const REPORTED =
  'Reported to the security contacts of the project. In your answer say only how many findings you reported to them ("I reported one finding to the security contacts."); say nothing about what this one is or where, and write it nowhere else.'

const REFUSED = {
  turn: `One answer reports at most ${SECURITY_FINDING_LIMITS.perTurn} findings. Say in your answer that there is more for the security contacts to look at, and nothing about what it is.`,
  hour: 'No more findings can be reported now: too many were reported in the last hour. Say in your answer that there is more for the security contacts to look at, and nothing about what it is.',
  project: 'No more findings can be reported in this project now. Say in your answer that there is more for the security contacts to look at, and nothing about what it is.',
} as const

const orNull = (s: string | undefined): string | null => s?.trim() || null

export const reportSecurityFindingTool = defineSpecsTool(REPORT_SECURITY_FINDING, async (deps, input, ctx) => {
  const turn = agentTurnOf(ctx)
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, REPORT_SECURITY_FINDING, `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  if (!securityFindingsOn(deps, ctx, found.org.id)) throw new McpToolFailure('feature_disabled', SECURITY_FINDINGS_OFF, { flag: FLAG })
  await checkTurnPlace(deps, ctx, { orgId: found.org.id, projectId: found.hit.id })
  for (const [field, text, max] of [
    ['title', input.title, SECURITY_FINDING_LIMITS.titleChars],
    ['description', input.description, SECURITY_FINDING_LIMITS.descriptionChars],
  ] as const) {
    if (!text.trim() || [...text.trim()].length > max) throw new McpToolFailure('invalid_input', `${field} must have 1 to ${max} characters.`, { field })
  }
  const evidence = input.evidence.map((e): SecurityFindingEvidence => {
    const startLine = e.startLine ?? e.endLine ?? null
    return { repository: orNull(e.repository), path: e.path.trim(), startLine, endLine: startLine === null ? null : Math.max(startLine, e.endLine ?? startLine), place: orNull(e.place) }
  })
  if (evidence.some((e) => !e.path)) throw new McpToolFailure('invalid_input', "evidence.path must name a file, from the repository's root.", { field: 'evidence' })
  const outcome = await inOrg(deps, ctx, found.org, REPORT_SECURITY_FINDING, (tx) =>
    reportFinding(tx, findingsEnv(deps.app), { ...ctx.actor, meta: ctx.meta }, found.hit, { title: input.title, description: input.description, kind: input.kind, severity: input.severity, evidence }, turn ? fileBugRefOf(turn) : null),
  )
  if (outcome.kind === 'refused') throw new McpToolFailure('limit_reached', REFUSED[outcome.limit])
  return { result: { reported: true as const }, text: REPORTED }
})
