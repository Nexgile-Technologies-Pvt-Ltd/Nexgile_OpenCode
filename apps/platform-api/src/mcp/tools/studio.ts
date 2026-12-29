/**
 * STU-3 (#1404): `read_package`, `read_package_format`, `read_business_map`, `read_documents`, `read_test_report` and `propose_package_change`, the tools of an
 * answer of Studio's assistant (studio-turn.ts; the work is in studio/assistant/tools.ts). CNX-12 added `read_ready_connections` and
 * `propose_systems` (studio/assistant/ready.ts), which are there while `studio.gaps.cnx` is on. `ask_questions` is shared with the chat of Specs
 * (ask-questions.ts).
 */
import type { SpecsMcpToolInput, SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { proposeSystems, readReadyConnections } from '../../studio/assistant/ready.ts'
import { askPerson, proposeChange, readDocuments, readFormat, readMap, readPackage, readTestReport, refusalOf } from '../../studio/assistant/tools.ts'
import { studioEnv, studioGroupsOn } from '../../studio/env.ts'
import type { LocksEnv } from '../../studio/locks/check.ts'
import { McpToolFailure } from '../errors.ts'
import { requireStudioTurn } from '../studio-turn.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps, type ToolAnswer } from './define.ts'

/** A package of the largest size is checked in it. Below the 30 s of the endpoint's requests. */
const CHECK_TIMEOUT_MS = 28_000

async function said<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    const refusal = refusalOf(error)
    throw refusal ? new McpToolFailure(refusal.code, refusal.message) : error
  }
}

type Work<N extends SpecsMcpToolName> = (env: McpToolDeps['app'] & LocksEnv, turn: ReturnType<typeof requireStudioTurn>, input: SpecsMcpToolInput<N>) => Promise<ToolAnswer<N>>
const inAnswer =
  <N extends SpecsMcpToolName>(work: Work<N>) =>
  (deps: McpToolDeps, input: SpecsMcpToolInput<N>, ctx: McpToolContext): Promise<ToolAnswer<N>> =>
    said(work({ ...deps.app, orgRulesHold: studioEnv(deps.app).orgRulesHold }, requireStudioTurn(deps, ctx), input))
/** The same for one that reads a whole package: it waits for a place before it takes a connection (#1544). */
const withPlace =
  <N extends SpecsMcpToolName>(work: Work<N>): Work<N> =>
  (env, turn, input) =>
    env.packagePlaces.hold({ orgId: turn.orgId, userId: turn.userId }, () => work(env, turn, input))

export const readPackageTool = defineSpecsTool('read_package', inAnswer(withPlace<'read_package'>((env, turn, input) => readPackage(env, turn, input, { hasOthers: env.flags.isEnabled('studio.gaps.flw', turn) }))), { timeoutMs: CHECK_TIMEOUT_MS })
export const readPackageFormatTool = defineSpecsTool('read_package_format', inAnswer(async (_env, _turn, input) => readFormat(input)))
export const readBusinessMapTool = defineSpecsTool('read_business_map', inAnswer(withPlace<'read_business_map'>(readMap)), { timeoutMs: CHECK_TIMEOUT_MS })
export const readDocumentsTool = defineSpecsTool('read_documents', inAnswer(readDocuments), { timeoutMs: CHECK_TIMEOUT_MS })
export const readTestReportTool = defineSpecsTool('read_test_report', inAnswer(withPlace<'read_test_report'>(readTestReport)), { timeoutMs: CHECK_TIMEOUT_MS })
export const readReadyConnectionsTool = defineSpecsTool('read_ready_connections', inAnswer(readReadyConnections), { timeoutMs: CHECK_TIMEOUT_MS })
export const proposeSystemsTool = defineSpecsTool('propose_systems', inAnswer(withPlace<'propose_systems'>(proposeSystems)), { timeoutMs: CHECK_TIMEOUT_MS })
export const proposePackageChangeTool = defineSpecsTool('propose_package_change', inAnswer(withPlace<'propose_package_change'>((env, turn, input) => proposeChange(env, turn, input, { on: studioGroupsOn(env.flags, turn) }))), { timeoutMs: CHECK_TIMEOUT_MS })

/** What the two tools of the ready connections answer while these are switched off. */
export const READY_CONNECTIONS_OFF = 'Ready connections are turned off for this organisation. Use what the business map has, and say plainly which system is missing.'

/** The card of questions under an answer of the assistant. */
export const askInStudio = (deps: McpToolDeps, input: SpecsMcpToolInput<'ask_questions'>, ctx: McpToolContext): Promise<ToolAnswer<'ask_questions'>> => inAnswer<'ask_questions'>(askPerson)(deps, input, ctx)
