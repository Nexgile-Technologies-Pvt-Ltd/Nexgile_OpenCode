/**
 * SGN-4.2: how the project agent writes the weekly state of a programme, in an Ask the agent chat of the programme or an
 * automation of it (`agentOnly`).
 *
 * - `read_programme_state`: today's numbers of the projects that publish to the programme, beside those of the last page
 *   that was sent, the releases that are planned, and the page as the numbers alone say it. A project that keeps its
 *   numbers to itself is only counted, as on the programme's pages, whatever the person may open.
 * - `write_programme_week`: writes the page that waits for a person to send it, in place of the one the numbers or the
 *   agent wrote. It is refused (`invalid_input`) while a sentence has neither a number nor a link (`details.sentences`),
 *   or it says a number that was counted neither this week nor last (`details.numbers`), and `version_conflict` once a
 *   person changed the page. Nothing is sent by it: only a person does that, on the page.
 *
 * Both work in the chat's own project alone. Everyone who may open the programme has its numbers read; its Owners and
 * Admins have the page written. `feature_disabled`, and not listed, while the kill switch `specs.programmes` is off.
 */
import type { OrgTx } from '@nexgile/db'
import { projectActionsOf } from '../../specs/project-requests/store.ts'
import { PROGRAMMES_FLAG } from '../../specs/programmes/store.ts'
import type { ProgrammesContext } from '../../specs/programmes/events.ts'
import { projectLink, releaseLink, weekState, writeAgentWeek } from '../../specs/programmes/weeks.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, inOrg, projectUrl } from './lookup.ts'
import { chatPlace, turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

export const PROGRAMMES_OFF = 'Programmes are turned off for now in this organisation: their numbers cannot be read, and no weekly page can be written.'
const TOOLS = ['read_programme_state', 'write_programme_week'] as const
export const isProgrammeTool = (name: string): boolean => (TOOLS as readonly string[]).includes(name)
export const programmeToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(PROGRAMMES_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

interface Programme {
  id: string
  key: string
  name: string
}

/** The chat's project, which has to be a programme the person may open. */
async function programmeOf(deps: McpToolDeps, tx: OrgTx, actor: McpToolContext['actor'], projectId: string): Promise<Programme> {
  await authorizeAction(deps, tx, actor, 'project.view', { projectId })
  const [row] = await tx.named('mcp.programme')<Programme & { kind: string }>`select id, key, name, kind from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  if (!row) throw new McpToolFailure('not_found', 'The project of this chat is gone.')
  if (row.kind !== 'programme') throw new McpToolFailure('invalid_input', `${row.key} is a project, not a programme: it has no weekly state.`)
  return { id: row.id, key: row.key, name: row.name }
}

const requireOn = (deps: McpToolDeps, ctx: McpToolContext, orgId: string): void => {
  if (!programmeToolsOn(deps, ctx, orgId)) throw new McpToolFailure('feature_disabled', PROGRAMMES_OFF, { flag: PROGRAMMES_FLAG })
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export const readProgrammeStateTool = defineSpecsTool('read_programme_state', async (deps, _input, ctx) => {
  const { org, projectId } = await chatPlace(deps, ctx, 'read_programme_state', 'A programme is read in a chat or an automation of the programme.')
  requireOn(deps, ctx, org.id)
  const { programme, state } = await inOrg(deps, ctx, org, 'read_programme_state', async (tx) => ({
    programme: await programmeOf(deps, tx, ctx.actor, projectId),
    state: await weekState(tx, projectId, deps.app.now()),
  }))
  const before = new Map(state.before?.numbers.projects.map((p) => [p.id, p.numbers]))
  const result = {
    programme: { ...programme, url: `${projectUrl(deps, org.slug, programme.key)}/programme` },
    day: state.day,
    since: state.before?.day ?? null,
    projects: state.now.projects.map((p) => ({ name: p.name, link: projectLink(p.id), now: p.numbers, before: before.get(p.id) ?? null })),
    silent: state.now.silent,
    releases: state.now.releases.map((r) => ({ name: r.name, link: releaseLink(r.id), date: r.date, ready: r.ready, projects: r.projects })),
    page: state.text,
    waiting: state.waiting && { writtenBy: state.waiting.writtenBy, day: state.waiting.day },
  }
  const lines = [
    `The programme ${programme.key} (${oneLine(programme.name)}) on ${state.day}${state.before ? `, beside the page sent about ${state.before.day}` : '; no page was sent before'}. As the numbers alone say it:`,
    '',
    state.text,
  ]
  if (state.now.releases.length === 0) lines.push('', 'No release of the programme is planned: what was frozen before is not in this answer.')
  if (state.waiting) lines.push('', state.waiting.writtenBy === 'person' ? `A page a person wrote waits to be sent (numbers of ${state.waiting.day}): write none.` : `A page that ${state.waiting.writtenBy === 'agent' ? 'the agent' : 'the numbers alone'} wrote waits to be sent (numbers of ${state.waiting.day}): yours takes its place.`)
  return { result, text: lines.join('\n') }
})

export const writeProgrammeWeekTool = defineSpecsTool('write_programme_week', async (deps, input, ctx) => {
  const { org, projectId } = await turnPlace(deps, ctx, 'write_programme_week')
  requireOn(deps, ctx, org.id)
  const { programme, written } = await inOrg(deps, ctx, org, 'write_programme_week', async (tx) => {
    const programme = await programmeOf(deps, tx, ctx.actor, projectId)
    // the token's own right, then the person's: only who runs the programme has its pages written
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: programme.id })
    if (!(await projectActionsOf(tx, programme.id, ctx.principal.userId)).has('project.manage'))
      throw new McpToolFailure('forbidden', "Only the programme's Owners and Admins have its weekly page written: put the text in your answer instead.")
    const c: ProgrammesContext = { audit: deps.app.auditSink, limits: deps.app.config.specs, now: deps.app.now, onActivityJob: (subscriber) => deps.app.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
    return { programme, written: await writeAgentWeek(tx, c, changeActorOf(ctx), programme.id, input.markdown) }
  })
  switch (written.result) {
    case 'person':
      throw new McpToolFailure('version_conflict', `A person changed the page about ${written.day} that waits to be sent: it stays as it is. They send or delete it first.`, { reason: 'person_wrote', day: written.day })
    case 'sentences':
      throw new McpToolFailure('invalid_input', `Nothing was written. These sentences have neither a number nor a link; give each one of read_programme_state, or leave it out:\n${written.sentences.map((s) => `- ${s}`).join('\n')}`, { sentences: written.sentences })
    case 'numbers':
      throw new McpToolFailure('invalid_input', `Nothing was written. These numbers were counted neither now nor on the last page: ${written.numbers.join(', ')}. Read read_programme_state again (the numbers may have moved) and use its numbers, or what is between two of them.`, { numbers: written.numbers })
  }
  const url = `${projectUrl(deps, org.slug, programme.key)}/programme/weeks/${written.id}`
  return { result: { day: written.day, url }, text: `Written: the page about ${written.day} waits for a person of the programme, who changes and sends it. ${url}` }
}, { isTried: true })
