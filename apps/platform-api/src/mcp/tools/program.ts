/**
 * DBR-10 (#1021): `read_program`, `record_screen`, `record_try` and `note_program`, the tools of a session that goes through a
 * program whose source is lost (program-turn.ts; the work is in specs/lost-programs/agent.ts). The runner takes a picture of
 * the page at every screen and try that is recorded (`programPictureName`), and hands it over when the session ends.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { scopesCover } from '../../authz/scopes.ts'
import { specsCheckOf } from '../../specs/authz.ts'
import { noteForAgent, readForAgent, recordScreen, recordTry, type ProgramTurnRef } from '../../specs/lost-programs/agent.ts'
import { McpToolFailure } from '../errors.ts'
import { requireProgramTurn } from '../program-turn.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { changeActorOf, specsContextOf } from './services.ts'

/** One call in the session's organisation, by somebody who may still edit the project. */
async function inSession<T>(deps: McpToolDeps, ctx: McpToolContext, tool: SpecsMcpToolName, work: (tx: OrgTx, turn: ProgramTurnRef) => Promise<T>): Promise<T> {
  // what it records waits for a person, as a suggestion does
  if (!scopesCover(ctx.principal.scopes, 'specs.document.suggest')) throw new McpToolFailure('forbidden', 'This sign-in does not allow changes.')
  const turn = requireProgramTurn(deps, ctx)
  ctx.scope.orgId = turn.orgId
  ctx.scope.projectId = turn.projectId
  return deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      // the person's own right now, which the token's scopes leave out: a token never edits a document's text
      await specsCheckOf(deps.app)(tx, { ...ctx.actor, scopes: undefined }, 'document.edit', { projectId: turn.projectId })
      return work(tx, turn)
    },
    { userId: ctx.principal.userId, name: `mcp.${tool}` },
  )
}

const list = (items: readonly string[]): string => items.map((i) => `- ${i}`).join('\n')

export const readProgramTool = defineSpecsTool('read_program', async (deps, _input, ctx) => {
  const result = await inSession(deps, ctx, 'read_program', readForAgent)
  const known = result.screens.length === 0 ? 'No screen is recorded yet.' : `Recorded screens: ${result.screens.map((s) => s.name).join(', ')}.`
  const aside = result.aside.length > 0 ? `\n\nSet aside by people, do not press or try it:\n${list(result.aside)}` : ''
  return { result, text: `${known}\n\nStill to look at:\n${list([...result.wanted, ...result.wishes]) || '- Nothing is left on the list.'}${aside}` }
})

export const recordScreenTool = defineSpecsTool('record_screen', async (deps, input, ctx) => {
  const result = await inSession(deps, ctx, 'record_screen', (tx, turn) => recordScreen(tx, specsContextOf(deps, ctx), changeActorOf(ctx), turn, input))
  if ('production' in result) throw new McpToolFailure('forbidden', 'This address is marked as the real system, so the session is over. Stop here and open nothing else.')
  const text = result.isNew ? `Recorded the screen "${result.screen}".` : result.added.length > 0 ? `Added to the screen "${result.screen}": ${result.added.length}.` : `The screen "${result.screen}" had all of this already.`
  return { result, text }
})

export const recordTryTool = defineSpecsTool('record_try', async (deps, input, ctx) => {
  const result = await inSession(deps, ctx, 'record_try', (tx, turn) => recordTry(tx, specsContextOf(deps, ctx), changeActorOf(ctx), turn, input))
  return { result, text: `Recorded the value for "${result.field}" on "${result.screen}".` }
})

export const noteProgramTool = defineSpecsTool('note_program', async (deps, input, ctx) => {
  const result = await inSession(deps, ctx, 'note_program', (tx, turn) => noteForAgent(tx, specsContextOf(deps, ctx), changeActorOf(ctx), turn, input))
  return { result, text: 'Noted.' }
})
