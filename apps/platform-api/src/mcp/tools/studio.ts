/**
 * STU-3 (#1404): `read_package`, `read_package_format`, `read_business_map`, `read_documents`, `read_test_report` and `propose_package_change`, the tools of an
 * answer of Studio's assistant (studio-turn.ts; the work is in studio/assistant/tools.ts). `ask_questions` is shared with the chat of Specs
 * (ask-questions.ts).
 */
import type { SpecsMcpToolInput, SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { askPerson, proposeChange, readDocuments, readFormat, readMap, readPackage, readTestReport, refusalOf } from '../../studio/assistant/tools.ts'
import { studioEnv } from '../../studio/env.ts'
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
    said(work({ ...deps.app, locksHold: studioEnv(deps.app).locksHold }, requireStudioTurn(deps, ctx), input))
/** The same for one that reads a whole package: it waits for a place before it takes a connection (#1544). */
const withPlace =
  <N extends SpecsMcpToolName>(work: Work<N>): Work<N> =>
  (env, turn, input) =>
    env.packagePlaces.hold({ orgId: turn.orgId, userId: turn.userId }, () => work(env, turn, input))

export const readPackageTool = defineSpecsTool('read_package', inAnswer(withPlace<'read_package'>(readPackage)), { timeoutMs: CHECK_TIMEOUT_MS })
export const readPackageFormatTool = defineSpecsTool('read_package_format', inAnswer(async (_env, _turn, input) => readFormat(input)))
export const readBusinessMapTool = defineSpecsTool('read_business_map', inAnswer(withPlace<'read_business_map'>(readMap)), { timeoutMs: CHECK_TIMEOUT_MS })
export const readDocumentsTool = defineSpecsTool('read_documents', inAnswer(readDocuments), { timeoutMs: CHECK_TIMEOUT_MS })
export const readTestReportTool = defineSpecsTool('read_test_report', inAnswer(withPlace<'read_test_report'>(readTestReport)), { timeoutMs: CHECK_TIMEOUT_MS })
export const proposePackageChangeTool = defineSpecsTool('propose_package_change', inAnswer(withPlace<'propose_package_change'>(proposeChange)), { timeoutMs: CHECK_TIMEOUT_MS })

/** The card of questions under an answer of the assistant. */
export const askInStudio = (deps: McpToolDeps, input: SpecsMcpToolInput<'ask_questions'>, ctx: McpToolContext): Promise<ToolAnswer<'ask_questions'>> => inAnswer<'ask_questions'>(askPerson)(deps, input, ctx)
