/**
 * The tools for threads of Cowork at `/mcp` (DOR-3, docs/cloud/threads-from-other-tools.md). Their names, arguments and descriptions stand in
 * `packages/platform-client/src/cowork-mcp-tools.ts`. Each one finds what the call names (find.ts), asks the part of the platform that every
 * door uses (cowork/threads/service.ts), and says how it stands and what to do next (words.ts).
 *
 * A write with a `requestId` is made once: the stored answer holds the thread's id alone, and what a retry hears is how the thread stands
 * then. A retry that comes while the first call still runs goes on to the door, whose own key makes it wait and gives it the same thread.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { COWORK_MCP_LIMITS, COWORK_MCP_TOOL_NAMES, COWORK_MCP_TOOLS, type CodeThread, type CoworkMcpToolInput, type CoworkMcpToolName, type CoworkMcpToolOutput } from '@nexgile/platform-client/cowork-mcp-tools'
import { isEndedCoworkThread, type CoworkThread } from '@nexgile/platform-client'
import { readChanges } from '../../cowork/threads/api/inside.ts'
import { isDoorClosed } from '../../cowork/threads/closed-doors.ts'
import { readThread, sendMessage, startThread, stopThread, threadStates, type DoorCaller } from '../../cowork/threads/service.ts'
import { callerKeyOf } from '../actor.ts'
import { McpToolFailure } from '../errors.ts'
import { withRequestId } from '../idempotency.ts'
import type { McpOrganisation } from '../store.ts'
import { registerSpecsTool, type McpToolContext, type McpToolDeps } from '../tools/define.ts'
import { asToolFailure, enter, named, noteThread, OrganisationRefuses } from './access.ts'
import { levelOf, newestThreads, oneThread, placeForThread, threadsNamed, type FoundThread } from './find.ts'
import { asData, codeThread, lineOf, nextWords, standsWords, threadText, workedSeconds } from './words.ts'
import { mayRead, mayWrite } from './scopes.ts'
import { workspacesOf, type SeenWorkspace } from './workspaces.ts'

interface Answer<N extends CoworkMcpToolName> {
  result: CoworkMcpToolOutput<N>
  text: string
}
type Run<N extends CoworkMcpToolName> = (deps: McpToolDeps, input: CoworkMcpToolInput<N>, ctx: McpToolContext) => Promise<Answer<N>>

/** Where a write went. */
interface Made {
  orgId: string
  threadId: string
  created: boolean
}

/** `get_code_thread` waits, and the changes of a thread are asked of its workspace, which has 20 seconds to answer. */
const TIMEOUTS: Partial<Record<CoworkMcpToolName, number>> = { get_code_thread: (COWORK_MCP_LIMITS.wait + 10) * 1000, read_code_thread_changes: 28_000 }

async function seen(deps: McpToolDeps, ctx: McpToolContext, { org, caller, thread }: FoundThread): Promise<CodeThread> {
  return codeThread({ thread, organisation: org.slug, workedSeconds: workedSeconds(await threadStates(caller, thread.id), deps.app.now()), userId: ctx.principal.userId })
}

/** The thread as it stands, with the next step and what comes before it. */
async function told(deps: McpToolDeps, ctx: McpToolContext, found: FoundThread, waited?: { seconds: number; changed: boolean }): Promise<{ thread: CodeThread; next: string; text: string }> {
  const thread = await seen(deps, ctx, found)
  const next = nextWords(found.thread, waited)
  return { thread, next, text: threadText(thread, standsWords(found.thread), next) }
}

/** `work` once for each `requestId`. What it gives is stored for a day, so it holds ids only. `created` is true for the call that did it, and for no later one. */
async function once(deps: McpToolDeps, ctx: McpToolContext, tool: CoworkMcpToolName, input: { requestId?: string | undefined }, work: (key: string) => Promise<Made>): Promise<Made> {
  const owner = callerKeyOf(ctx.principal)
  const key = `${owner}:${input.requestId ?? Bun.randomUUIDv7()}`
  let isFirst = false
  try {
    const made = await withRequestId(deps.app.idempotency, owner, tool, input as Record<string, unknown>, () => {
      isFirst = true
      return work(key)
    })
    return { ...made, created: isFirst && made.created }
  } catch (err) {
    // the first call still runs: the door holds this one until that is done, and answers the same
    if (err instanceof McpToolFailure && err.code === 'unavailable') return work(key)
    throw err
  }
}

const orgOf = (ctx: McpToolContext, orgId: string): McpOrganisation => {
  const org = ctx.codeThreads?.organisations.find(({ id }) => id === orgId)
  if (!org) throw new McpToolFailure('not_found', 'The person is no longer a member of the organisation of this thread.')
  return org
}

const STATES: Readonly<Record<SeenWorkspace['state'], string>> = { ready: 'ready', asleep: 'asleep, a thread wakes it', starting: 'starting', failed: 'failed, a person looks at it in Cowork' }

const list: Run<'list_code_workspaces'> = async (deps, input, ctx) => {
  const all: Array<SeenWorkspace & { organisation: string }> = []
  /** Organisations whose administrator closed this way in: their threads can be read from here, and none is started. */
  const closed = new Set<string>()
  let refusal: OrganisationRefuses | null = null
  const orgs = named(ctx, input.organisation)
  for (const org of orgs) {
    try {
      const { userId } = await enter(deps, ctx, org, 'read')
      if (orgs.length === 1) noteThread(ctx, org)
      const mine = await deps.app.db.withOrg(
        org.id,
        async (tx) => {
          if (await isDoorClosed(tx, 'mcp')) closed.add(org.slug)
          return deps.app.rights.shown(tx, userId, () => workspacesOf(tx, userId))
        },
        { userId, name: 'mcp.cowork.workspaces' },
      )
      all.push(...mine.map((w) => ({ ...w, canStart: w.canStart && !closed.has(org.slug), organisation: org.slug })))
    } catch (err) {
      if (!(err instanceof OrganisationRefuses)) throw err
      refusal ??= err
    }
  }
  if (all.length === 0 && refusal) throw refusal
  const more = all.length > COWORK_MCP_LIMITS.workspaces
  const workspaces = all.slice(0, COWORK_MCP_LIMITS.workspaces).map((w) => ({ ...w, repositories: w.repositories.slice(0, COWORK_MCP_LIMITS.repositories) }))
  const next =
    workspaces.length === 0
      ? 'The person has no workspace yet. start_code_thread with a repository makes one, when the organisation is connected to that repository.'
      : workspaces.some((w) => w.canStart)
        ? 'Start a thread with start_code_thread and the name of a repository.'
        : workspaces.some((w) => closed.has(w.organisation))
          ? 'An administrator has closed this way in: other AI tools start no thread there. get_code_thread still reads those that are there. Tell the person.'
          : 'The person only reads in these workspaces, so no thread can be started there. Tell them.'
  const lines = workspaces.map((w) => `- ${w.name} (${w.id}), organisation ${w.organisation}: ${w.repositories.join(', ') || 'no repository'}; ${STATES[w.state]}; ${w.openThreads === 0 ? 'no open thread' : `${w.openThreads} open thread${w.openThreads === 1 ? '' : 's'}`}${closed.has(w.organisation) ? '; an administrator lets other AI tools start nothing there' : w.canStart ? '' : '; the person only reads there'}`)
  return {
    result: { workspaces, more, next },
    text: [...(lines.length > 0 ? [`${lines.length}${more ? ' of more' : ''} workspace${lines.length === 1 ? '' : 's'}, the one used last first:`, asData(lines.join('\n'))] : []), `Next: ${next}`].join('\n'),
  }
}

/** The one organisation that a call can mean: its record shows the call also when what it names is not there for this person. */
const noteOnly = (ctx: McpToolContext, organisation: string | undefined): void => {
  const [org, second] = named(ctx, organisation)
  if (org && !second) noteThread(ctx, org)
}

const start: Run<'start_code_thread'> = async (deps, input, ctx) => {
  const { organisation, workspace, repository, task, title, context, requestId: _requestId, ...rest } = input
  noteOnly(ctx, organisation)
  const made = await once(deps, ctx, 'start_code_thread', input, async (key) => {
    const level = await levelOf(deps, ctx)
    const { org, caller, where } = await placeForThread(deps, ctx, { ...(organisation ? { organisation } : {}), ...(workspace ? { workspace } : {}), ...(repository ? { repository } : {}) })
    noteThread(ctx, org)
    const { thread, created } = await startThread(caller, { key, task, ...where, ...level, ...(title ? { title } : {}), ...(context ? { context: [{ title: 'What the other tool sent along', text: context }] } : {}), ...rest })
    return { orgId: org.id, threadId: thread.id, created }
  })
  const org = orgOf(ctx, made.orgId)
  noteThread(ctx, org, made.threadId)
  const caller = await enter(deps, ctx, org, 'read')
  const { thread, next, text } = await told(deps, ctx, { org, caller, thread: await readThread(caller, made.threadId) })
  return { result: { thread, created: made.created, next }, text: `${made.created ? 'Started.' : 'This was started before.'} ${text}` }
}

/** It is at rest: nothing changes until somebody does something. */
const rests = (t: CoworkThread): boolean => t.state === 'needs_you' || isEndedCoworkThread(t.state)

/**
 * The thread at its next change, or as it stands when the time is over. One that rests is answered at once, unless the caller knows this
 * version already. Whoever waits holds no connection of the database and no place among the caller's requests.
 */
async function follow(deps: McpToolDeps, ctx: McpToolContext, caller: DoorCaller, first: CoworkThread, known: number | undefined, seconds: number): Promise<{ thread: CoworkThread; changed: boolean; waited: number }> {
  const from = known ?? first.version
  if (seconds === 0 || first.version !== from || (known === undefined && rests(first))) return { thread: first, changed: first.version !== from, waited: 0 }
  const started = Date.now()
  const until = started + seconds * 1000
  const follower = await deps.app.threadFollowers.join(callerKeyOf(ctx.principal), first.id)
  const waitAside = ctx.codeThreads?.standAside ?? ((wait) => wait())
  try {
    let thread = await readThread(caller, first.id)
    while (thread.version === from) {
      const isRung = await waitAside(() => follower.next(until - Date.now(), ctx.signal))
      if (ctx.signal.aborted) break
      // also at the end of its time: what it cost grew, and a notification may have been lost
      thread = await readThread(caller, first.id)
      if (!isRung) break
    }
    return { thread, changed: thread.version !== from, waited: Math.round((Date.now() - started) / 1000) }
  } finally {
    follower.leave()
  }
}

const get: Run<'get_code_thread'> = async (deps, input, ctx) => {
  const { thread: ref, organisation, waitSeconds = 0, version } = input
  const found = ref === undefined ? await newestThreads(deps, ctx, organisation) : await threadsNamed(deps, ctx, ref, organisation)
  if (ref !== undefined && found.length <= 1) {
    const one = await oneThread(deps, ctx, ref, organisation, 'read')
    const { thread, changed, waited } = await follow(deps, ctx, one.caller, one.thread, version, waitSeconds)
    const isWaiting = waitSeconds > 0
    const answer = await told(deps, ctx, { ...one, thread }, isWaiting && waited > 0 ? { seconds: waited, changed } : undefined)
    return { result: { thread: answer.thread, threads: [], more: false, ...(isWaiting || version !== undefined ? { changed } : {}), next: answer.next }, text: answer.text }
  }
  const shown = found.slice(0, COWORK_MCP_LIMITS.threads)
  const more = found.length > shown.length
  const threads = await Promise.all(shown.map((one) => seen(deps, ctx, one)))
  const next =
    threads.length === 0
      ? 'The person has started no thread from outside Cowork yet. start_code_thread starts one.'
      : ref !== undefined
        ? 'Several threads have these words in their title. Ask the person which one, then call get_code_thread with its id.'
        : 'Call get_code_thread with the id of one for its report and its question in full.'
  return {
    result: { thread: null, threads, more, next },
    text: [...(threads.length > 0 ? [`${threads.length} thread${threads.length === 1 ? '' : 's'}${more ? ', and there are more' : ''}, the newest first:`, asData(threads.map(lineOf).join('\n'))] : []), `Next: ${next}`].join('\n'),
  }
}

const send: Run<'send_to_code_thread'> = async (deps, input, ctx) => {
  const { thread: ref, organisation, text: words, isAnswer = false } = input
  noteOnly(ctx, organisation)
  const made = await once(deps, ctx, 'send_to_code_thread', input, async (key) => {
    const { org, caller, thread } = await oneThread(deps, ctx, ref, organisation, 'write')
    const sent = await sendMessage(caller, thread.id, { key, text: words, isAnswer })
    return { orgId: org.id, threadId: sent.thread.id, created: sent.created }
  })
  const org = orgOf(ctx, made.orgId)
  noteThread(ctx, org, made.threadId)
  const caller = await enter(deps, ctx, org, 'read')
  const { thread, next, text } = await told(deps, ctx, { org, caller, thread: await readThread(caller, made.threadId) })
  return { result: { thread, sent: made.created, next }, text: `${made.created ? 'Sent.' : 'This was sent before.'} ${text}` }
}

const stop: Run<'stop_code_thread'> = async (deps, input, ctx) => {
  noteOnly(ctx, input.organisation)
  const { org, caller, thread: before } = await oneThread(deps, ctx, input.thread, input.organisation, 'write')
  const { thread: after, stopped } = await stopThread(caller, before.id)
  const { thread, next, text } = await told(deps, ctx, { org, caller, thread: after })
  return { result: { thread, stopped, next }, text: `${stopped ? 'Stopped.' : 'It had ended before, so there was nothing to stop.'} ${text}` }
}

const lineCount = (n: number | null, sign: '+' | '-'): string => (n === null ? '' : ` ${sign}${n}`)

const changes: Run<'read_code_thread_changes'> = async (deps, input, ctx) => {
  const { org, caller, thread: before } = await oneThread(deps, ctx, input.thread, input.organisation, 'read')
  const { state, notice, items, more: isCut, thread: now } = await readChanges(caller, before.id)
  const thread = await seen(deps, ctx, { org, caller, thread: now })
  const files = state === 'read' && !(notice && items.length === 0) ? items.slice(0, COWORK_MCP_LIMITS.files).map(({ path, status, added, removed }) => ({ path, status, added, removed })) : null
  const more = isCut || (files !== null && items.length > files.length)
  const review = now.pullRequest ? `The code is in its pull request: ${now.pullRequest.url}` : now.link ? `The code is on its page in Cowork: ${now.link}` : ''
  const next = files === null ? (notice ?? 'They cannot be read now. Try again in a minute.') : files.length === 0 ? (rests(now) ? 'It changed no file.' : `It has changed no file yet. It goes on: look again in a few minutes.`) : review || 'Look again when it is done.'
  const sum = (key: 'added' | 'removed') => (files ?? []).reduce((n, file) => n + (file[key] ?? 0), 0)
  return {
    result: { thread, files, more, next },
    text: [
      `Thread ${thread.id} (${thread.state})${files && files.length > 0 ? ` changed ${files.length}${more ? ' of more' : ''} file${files.length === 1 ? '' : 's'}, +${sum('added')} -${sum('removed')} lines` : ''}.`,
      ...(files && files.length > 0 ? [asData(files.map((f) => `- ${f.path} (${f.status})${lineCount(f.added, '+')}${lineCount(f.removed, '-')}`).join('\n'))] : []),
      `Next: ${next}`,
    ].join('\n'),
  }
}

const RUNS: { [N in CoworkMcpToolName]: Run<N> } = {
  list_code_workspaces: list,
  start_code_thread: start,
  get_code_thread: get,
  send_to_code_thread: send,
  stop_code_thread: stop,
  read_code_thread_changes: changes,
}

/** The tools that this caller has, by its scopes. None while the switch is off for them. */
export function coworkToolsOf(ctx: McpToolContext): CoworkMcpToolName[] {
  if (!ctx.codeThreads || ctx.codeThreads.organisations.length === 0) return []
  return COWORK_MCP_TOOL_NAMES.filter((name) => (COWORK_MCP_TOOLS[name].access === 'write' ? mayWrite(ctx.principal) : mayRead(ctx.principal)))
}

export function registerCoworkMcpTools(server: McpServer, deps: McpToolDeps, ctx: McpToolContext): void {
  for (const name of coworkToolsOf(ctx)) {
    const run = RUNS[name] as Run<CoworkMcpToolName>
    registerSpecsTool(
      server,
      name,
      async (input, call) => {
        try {
          return await run(deps, input as CoworkMcpToolInput<CoworkMcpToolName>, call)
        } catch (err) {
          throw asToolFailure(err)
        }
      },
      ctx,
      COWORK_MCP_TOOLS[name],
      undefined,
      TIMEOUTS[name],
    )
  }
}

