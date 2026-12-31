/**
 * `open_repository` (RPO-5.1, docs/cloud/code-index.md "Repositories opened on demand"): the agent of a chat asks for a
 * connected repository that its workspace does not keep checked out. The runner clones it (or fetches the clone it kept)
 * and indexes it; from then on the agent reads it in its working folder like the others.
 *
 * Who may: a turn of the project agent only (a chat's, or an automation's run), while the kill switch
 * `specs.open_repository` is on for the organisation; the turn's answer must still stream, and the person still have a
 * role on the project. A repository the person who asks may not read (BRN-4, `repositoryNotRead`) is refused; asking
 * for one the workspace keeps checked out answers its folder at once.
 *
 * A call waits up to `WAIT_MS` for the clone and the index, then answers `opening` with how far they are: the agent
 * calls again to wait on. Each step is written on the answer (`code_read`, code-read.ts), so the person sees it in the
 * chat. The runner holds at most 5 of them open per chat and closes the one used longest ago; an answer opens at most
 * `CODE_REPOSITORIES_OPENED_MAX`. The names go to the agent as code spans, never to a log.
 *
 * RPO-7.2: an answer that works on an area of a long recovery run opens the repository of its area and no other. One that is about the whole system (its
 * map, what people wrote, a page of its design) opens each that the person may.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_REPOSITORIES_OPENED_MAX, type RepositoryNotReadReason } from '@nexgile/platform-client'
import { CODE_READING_ERROR_MESSAGES } from '@nexgile/shared/protocol'
import { openingStep, openReading, readingOf, type KeptReading } from '../../code-index/reading.ts'
import { runnerRefusalOf } from '../../code-index/env.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { lockCodeRead, noteOpened, openedRepository } from '../../specs/agent-chat/code-read.ts'
import { readMessage } from '../../specs/agent-chat/store.ts'
import { repositoryNotRead } from '../../specs/agent-jobs/person-scope.ts'
import { connectedRepositories, opensOnDemand, readingSplit } from '../../specs/agent-jobs/project-repositories.ts'
import { effectiveRole, findLiveProject } from '../../specs/authz.ts'
import { mayReadRepository } from '../../specs/recovery/work-store.ts'
import { agentTurnOf, type AgentTurnRef } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { codeSpan } from './code-span.ts'
import { indexedFiles, NOT_FOUND_BY_SEARCH } from './indexed-part-text.ts'
import { defineSpecsTool, type McpToolDeps } from './define.ts'
import { inOrg, noteScope, organisationsOf } from './lookup.ts'

/** The kill switch's sentence, also the answer of a call while it is off. */
export const OPEN_REPOSITORY_OFF = 'Opening more repositories is turned off here. Say which repository you could not read, and answer from the ones in your working folder.'
export const ENDED = 'This answer has ended; nothing more can be opened from it.'
const NO_PROJECT = 'The person can no longer open this project, so nothing more can be opened for them here.'
const NOT_A_TURN = 'Only an answer of the project agent opens a repository.'
const NO_WORKSPACE = "The project's agent workspace is not running, so no repository can be opened. Tell the person that you could not read it."
const TELL = 'Tell the person that you could not read it and why, answer from what you have, and never guess its code.'

/** How long one call waits for a clone and its index before it answers `opening`. */
export const OPEN_WAIT_MS = 20_000
const POLL_MS = 1_500
/** The call's own limit: the wait, one more question to the runner and the writes, below the endpoint's 30 s. */
const TIMEOUT_MS = 28_000
/** Repositories named when the one asked for is not connected. */
const NAMED = 30

/** BRN-4: why a repository is not read for the person who asks. */
export const NOT_READ: Readonly<Record<RepositoryNotReadReason, string>> = {
  not_linked: 'the person has not linked their GitHub account, and the organisation lets you read only the repositories they can open there',
  no_access: 'the person cannot open it on GitHub, and the organisation lets you read only the repositories they can open there',
  not_github: 'the organisation lets you read only the repositories the person can open on GitHub, and it is not on GitHub',
  github_unavailable: 'GitHub did not say whether the person may open it: try again later',
  account_needed: 'the person has no linked account at its Git host that works, and the organisation lets you read only the repositories they can open there',
  account_no_access: 'the person cannot open it at its Git host, and the organisation lets you read only the repositories they can open there',
  host_unavailable: 'its Git host did not say whether the person may open it: try again later',
  no_sign_in: 'nobody can sign in at its Git host from here, and the organisation lets you read only the repositories that the person can open there',
}

type Connected = Awaited<ReturnType<typeof connectedRepositories>>

/** Where a turn that streams works: its project and agent workspace, and the project's repositories. */
export interface TurnPlace {
  projectId: string
  workspaceId: string
  connected: Connected
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The turn's place while its answer streams and the person has a role there; throws what the agent is told otherwise. */
export async function turnPlace(tx: OrgTx, turn: AgentTurnRef, userId: string): Promise<TurnPlace> {
  const message = await readMessage(tx, turn.messageId)
  if (!message || message.role !== 'agent' || message.status !== 'streaming' || message.chatId !== turn.chatId) throw new McpToolFailure('forbidden', ENDED)
  const [chat] = await tx.named('mcp.open_repository.chat')<{ projectId: string; workspaceId: string | null }>`
    select c.project_id as "projectId", m.workspace_id as "workspaceId"
    from spec_agent_chats c join spec_agent_chat_messages m on m.chat_id = c.id and m.org_id = c.org_id
    where c.id = ${turn.chatId} and m.id = ${message.id} and c.org_id = ${tx.orgId} and c.deleted_at is null`
  if (!chat) throw new McpToolFailure('forbidden', ENDED)
  const project = await findLiveProject(tx, chat.projectId)
  if (!project || (await effectiveRole(tx, { userId }, project)) === null) throw new McpToolFailure('forbidden', NO_PROJECT)
  if (!chat.workspaceId) throw new McpToolFailure('unavailable', NO_WORKSPACE)
  return { projectId: chat.projectId, workspaceId: chat.workspaceId, connected: await connectedRepositories(tx, chat.projectId) }
}

/** The connected repository `ref` names: its id, `owner/name`, or the end of the name when only one ends so; throws otherwise. */
export function repositoryNamed(connected: Connected, ref: string): Connected[number] {
  const wanted = ref.toLowerCase()
  const byName = connected.filter((r) => r.fullName.toLowerCase() === wanted || r.fullName.toLowerCase().endsWith(`/${wanted}`))
  const repository = UUID.test(ref) ? connected.find((r) => r.id.toLowerCase() === wanted) : byName.length === 1 ? byName[0] : undefined
  if (!repository) {
    const names = connected.slice(0, NAMED).map((r) => codeSpan(r.fullName))
    const rest = connected.length - names.length
    throw new McpToolFailure(
      'not_found',
      connected.length === 0
        ? 'The project has no connected repository.'
        : `The project has no connected repository of this name${byName.length > 1 ? ' (several end with it: give owner/name)' : ''}. Connected: ${names.join(', ')}${rest > 0 ? ` and ${rest} more (get_code_index_status names them)` : ''}.`,
    )
  }
  return repository
}

interface Asked extends Omit<TurnPlace, 'connected'> {
  repository: { id: string; fullName: string }
  /** It is one of those the workspace keeps checked out. */
  main: boolean
}

async function asked(tx: OrgTx, turn: AgentTurnRef, userId: string, ref: string): Promise<Asked> {
  const { connected, ...place } = await turnPlace(tx, turn, userId)
  const { id, fullName } = repositoryNamed(connected, ref)
  // RPO-7.2: an area of a long recovery run is in one repository, and another worker may be in the next one
  if (turn.recovery && !mayReadRepository(turn.recovery, id)) throw new McpToolFailure('forbidden', 'You work on one area of a long run, which is in one repository: open that one only.')
  return { ...place, repository: { id, fullName }, main: readingSplit(connected).main.some((r) => r.id === id) }
}

const files = (n: number) => `${n.toLocaleString('en-US')} file${n === 1 ? '' : 's'}`

/** What the agent is told of an opening. */
export function openRepositoryText(fullName: string, reading: KeptReading, closed: string | null): string {
  const name = codeSpan(fullName)
  const step = openingStep(reading.state)
  if (step) {
    const where = step === 'waiting' ? 'waits for other repositories that are being opened' : step === 'indexing' ? 'is cloned and is being indexed' : `is being cloned${reading.percent !== null ? ` (${reading.percent} %)` : ''}`
    return `${name} ${where}. Call open_repository with it again to wait on; do not answer about its code before it is open.`
  }
  if (reading.state === 'failed') return `${name} could not be opened. ${CODE_READING_ERROR_MESSAGES[reading.error ?? 'git_error']} ${TELL}`
  return [
    `${name} is open${reading.commit ? ` at ${reading.commit.slice(0, 7)}` : ''}${reading.files !== null ? `, ${reading.filesTotal !== undefined ? indexedFiles({ files: reading.files, total: reading.filesTotal, areas: [] }) : files(reading.files)} indexed` : ''}: read it in the folder ${name} of your working folder.`,
    ...(reading.filesTotal !== undefined ? [NOT_FOUND_BY_SEARCH] : []),
    ...(closed ? [`${codeSpan(closed)} was closed to make room: open it again when you need it.`] : []),
  ].join(' ')
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** The runner's refusal or silence as the agent is told it. */
function unreachable(err: unknown): never {
  if (!(err instanceof RunnerCallError)) throw err
  if (runnerRefusalOf(err) === 'unknown_repository') throw new McpToolFailure('unavailable', `The agent's workspace does not have this repository yet. Try once more in a moment; if it still does not, ${TELL.charAt(0).toLowerCase()}${TELL.slice(1)}`)
  throw new McpToolFailure('unavailable', `The agent's workspace did not answer, so the repository was not opened. ${TELL}`)
}

/** `open_repository` with its waits (a test shortens them). */
export async function openForTurn(deps: Pick<McpToolDeps['app'], 'db' | 'runnerCalls'>, turn: Pick<AgentTurnRef, 'orgId' | 'chatId' | 'messageId'>, userId: string, at: { workspaceId: string; repository: { id: string; fullName: string } }, waits: { waitMs?: number; pollMs?: number } = {}): Promise<{ reading: KeptReading; closed: string | null }> {
  const env = { db: deps.db, runnerCalls: deps.runnerCalls }
  const input = { orgId: turn.orgId, workspaceId: at.workspaceId, userId, repositoryId: at.repository.id, session: `chat:${turn.chatId}` }
  const note = async (reading: KeptReading) => {
    const streaming = await deps.db.withOrg(turn.orgId, (tx) => noteOpened(tx, turn, openedRepository(at.repository, reading)), { userId, name: 'mcp.open_repository.note' })
    if (!streaming) throw new McpToolFailure('forbidden', ENDED)
  }
  const until = performance.now() + (waits.waitMs ?? OPEN_WAIT_MS)
  const opened = await openReading(env, input).catch(unreachable)
  let reading = opened.reading
  await note(reading)
  while (openingStep(reading.state) && performance.now() < until) {
    await sleep(waits.pollMs ?? POLL_MS)
    // a runner that misses one question is asked again while the call waits
    reading = (await readingOf(env, input).catch((err: unknown) => (err instanceof RunnerCallError && performance.now() < until ? null : unreachable(err)))) ?? reading
    await note(reading)
  }
  return { reading, closed: opened.closed }
}

export const openRepositoryTool = defineSpecsTool(
  'open_repository',
  async (deps, input, ctx) => {
    const turn = agentTurnOf(ctx)
    if (!turn) throw new McpToolFailure('forbidden', NOT_A_TURN)
    if (!opensOnDemand((key, scope) => deps.app.flags.isEnabled(key, scope), turn.orgId)) throw new McpToolFailure('feature_disabled', OPEN_REPOSITORY_OFF)
    const userId = ctx.principal.userId
    const org = (await organisationsOf(deps, ctx)).find((o) => o.id === turn.orgId)
    if (!org) throw new McpToolFailure('forbidden', ENDED)
    const at = await inOrg(deps, ctx, org, 'open_repository', (tx) => asked(tx, turn, userId, input.repository))
    noteScope(ctx, org, at.projectId)
    const answer = { repository: at.repository, folder: null, commit: null, files: null, step: null, percent: null, closed: null, error: null }
    const name = codeSpan(at.repository.fullName)
    const hidden = await repositoryNotRead({ db: deps.app.db, git: deps.app.git }, { orgId: turn.orgId, userId, repositoryId: at.repository.id })
    if (hidden) throw new McpToolFailure('forbidden', `${name} is not read for this person: ${NOT_READ[hidden.reason]}. ${TELL}`)
    if (at.main) return { result: { ...answer, state: 'open' as const, folder: at.repository.fullName }, text: `${name} is one of the repositories in your working folder already: read it in the folder ${name}.` }
    await inOrg(deps, ctx, org, 'open_repository', async (tx) => {
      const held = await lockCodeRead(tx, turn.messageId)
      if (!held) throw new McpToolFailure('forbidden', ENDED)
      if (held.read.opened.length >= CODE_REPOSITORIES_OPENED_MAX && !held.read.opened.some((r) => r.id === at.repository.id)) {
        throw new McpToolFailure('limit_reached', `This answer opened ${CODE_REPOSITORIES_OPENED_MAX} repositories, the most it may. Answer from what you read, and name the repositories you could not read.`)
      }
    })
    const started = performance.now()
    const { reading, closed } = await openForTurn(deps.app, turn, userId, at)
    const step = openingStep(reading.state)
    const state = step ? ('opening' as const) : reading.state === 'failed' ? ('failed' as const) : ('open' as const)
    ctx.log.info('An answer opened a repository', {
      event: 'specs.agent_chat.repository_opened',
      org_id: turn.orgId,
      chat_id: turn.chatId,
      message_id: turn.messageId,
      repository_id: at.repository.id,
      result: state,
      ...(reading.error ? { reason: reading.error } : {}),
      waited_ms: Math.round(performance.now() - started),
    })
    return {
      result: {
        ...answer,
        state,
        folder: state === 'open' ? at.repository.fullName : null,
        commit: state === 'open' ? reading.commit : null,
        files: state === 'open' ? reading.files : null,
        step,
        percent: step === 'cloning' ? reading.percent : null,
        closed,
        error: state === 'failed' ? { code: reading.error ?? 'git_error', message: CODE_READING_ERROR_MESSAGES[reading.error ?? 'git_error'] } : null,
      },
      text: openRepositoryText(at.repository.fullName, reading, closed),
    }
  },
  { timeoutMs: TIMEOUT_MS },
)
