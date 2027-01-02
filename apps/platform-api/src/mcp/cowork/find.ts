/**
 * What the arguments of the tools for threads of Cowork name (DOR-3): a thread by its id, by the address of its page or by words of its
 * title, and where a new one begins. Everything is looked for among what the person may open, in each of their organisations that the call
 * can mean, so that nobody learns from an answer what somebody else has.
 */
import type { OrgTx } from '@nexgile/db'
import { memberAllows } from '../../authz/policy.ts'
import { standingIn } from '../../authz/own-roles.ts'
import type { CoworkThread } from '@nexgile/platform-client'
import { COWORK_MCP_LIMITS } from '@nexgile/platform-client/cowork-mcp-tools'
import { listThreads, readThread, readThreadWithRow, type DoorCaller, type ListInput, type StartThreadInput } from '../../cowork/threads/service.ts'
import { isUuid } from '../../cowork/threads/store.ts'
import { ApiError } from '../../http/errors.ts'
import { closedForPerson, workspaceClosed } from '../../modules/repository-rights/places.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { enter, named, noteThread, noThread, OrganisationRefuses } from './access.ts'
import { workspacesOf, type SeenWorkspace } from './workspaces.ts'

export interface FoundThread {
  org: McpOrganisation
  caller: DoorCaller
  thread: CoworkThread
}

/** Runs `look` in each organisation; one that refuses is left out while another answers, and says why when none does. */
async function inEach<T>(deps: McpToolDeps, ctx: McpToolContext, organisation: string | undefined, need: 'read' | 'write', look: (org: McpOrganisation, caller: DoorCaller) => Promise<T[]>): Promise<T[]> {
  const orgs = named(ctx, organisation)
  const found: T[] = []
  let refusal: OrganisationRefuses | null = null
  for (const org of orgs) {
    try {
      const caller = await enter(deps, ctx, org, need)
      found.push(...(await look(org, caller)))
    } catch (err) {
      if (!(err instanceof OrganisationRefuses)) throw err
      if (orgs.length === 1) {
        noteThread(ctx, org)
        throw err
      }
      refusal ??= err
    }
  }
  if (found.length === 0 && refusal) throw refusal
  return found
}

const newestFirst = (a: FoundThread, b: FoundThread): number => b.thread.createdAt.localeCompare(a.thread.createdAt) || b.thread.id.localeCompare(a.thread.id)

const listed = (deps: McpToolDeps, ctx: McpToolContext, organisation: string | undefined, filter: Omit<ListInput, 'actsFor'>, isOwn: boolean): Promise<FoundThread[]> =>
  inEach(deps, ctx, organisation, 'read', async (org, caller) =>
    (await listThreads(caller, { ...filter, ...(isOwn ? { actsFor: caller.userId } : {}), limit: COWORK_MCP_LIMITS.threads + 1 })).threads.map((thread) => ({ org, caller, thread })),
  )

/** The threads that work for the person, the newest first. One more than an answer names, when there are more. */
export async function newestThreads(deps: McpToolDeps, ctx: McpToolContext, organisation: string | undefined): Promise<FoundThread[]> {
  return (await listed(deps, ctx, organisation, {}, true)).sort(newestFirst).slice(0, COWORK_MCP_LIMITS.threads + 1)
}

/** The parts of the address of a thread's page: its workspace, and its id there (`linkOf` of cowork/threads/store.ts). */
export function addressOf(ref: string): { workspaceId: string; runnerThreadId: string } | null {
  if (!/^https?:\/\//i.test(ref)) return null
  try {
    const url = new URL(ref)
    const workspaceId = /\/agents\/w\/([0-9a-f-]{36})(?:\/|$)/i.exec(url.pathname)?.[1]
    const runnerThreadId = url.searchParams.get('thread')
    return workspaceId && isUuid(workspaceId) && runnerThreadId ? { workspaceId: workspaceId.toLowerCase(), runnerThreadId } : null
  } catch {
    return null
  }
}

const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Every thread that `ref` can mean, the newest first: one for an id or an address; for words of a title those of the person's own threads,
 * and only when there is none, those of others in workspaces that the person may open.
 */
export async function threadsNamed(deps: McpToolDeps, ctx: McpToolContext, ref: string, organisation: string | undefined): Promise<FoundThread[]> {
  if (isUuid(ref)) {
    return inEach(deps, ctx, organisation, 'read', async (org, caller) => {
      try {
        return [{ org, caller, thread: await readThread(caller, ref.toLowerCase()) }]
      } catch (err) {
        if (err instanceof ApiError && err.code === 'not_found') return []
        throw err
      }
    })
  }
  if (/^https?:\/\//i.test(ref)) {
    const address = addressOf(ref)
    return address ? listed(deps, ctx, organisation, address, false) : []
  }
  const filter = { titleWords: plain(ref).split(' ').slice(0, 20).join(' ') }
  const own = await listed(deps, ctx, organisation, filter, true)
  const all = own.length > 0 ? own : await listed(deps, ctx, organisation, filter, false)
  const same = all.filter(({ thread }) => plain(thread.title) === plain(ref))
  return (same.length === 1 ? same : all).sort(newestFirst)
}

/** The one thread that `ref` means, with a caller who may do what is needed. Several: the call is refused with their names, since nothing is guessed. */
export async function oneThread(deps: McpToolDeps, ctx: McpToolContext, ref: string, organisation: string | undefined, need: 'read' | 'write'): Promise<FoundThread> {
  const found = await threadsNamed(deps, ctx, ref, organisation)
  const [one, second] = found
  if (!one) throw noThread()
  if (second) {
    const some = found.slice(0, COWORK_MCP_LIMITS.threads)
    throw new McpToolFailure('ambiguous_item', `${found.length > some.length ? 'More than ' : ''}${some.length} threads have these words in their title. Ask the person which one, and give its id: ${some.map(({ thread }) => `${thread.id} (${thread.state}, started ${thread.createdAt.slice(0, 16).replace('T', ' ')} UTC, "${plain(thread.title).replaceAll('"', "'")}")`).join('; ')}.`, {
      threads: some.map(({ thread }) => ({ id: thread.id, title: thread.title, state: thread.state, startedAt: thread.createdAt })),
    })
  }
  noteThread(ctx, one.org, one.thread.id)
  return need === 'read' ? one : { ...one, caller: await enter(deps, ctx, one.org, 'write') }
}

/** A repository of the organisation that goes by its name alone. */
async function repositoriesCalled(tx: OrgTx, name: string): Promise<string[]> {
  const rows = await tx.named('mcp.cowork.repositories_called')<{ fullName: string }>`
    select distinct full_name as "fullName" from repositories
    where org_id = ${tx.orgId} and removed_at is null and provider <> 'import' and lower(split_part(full_name, '/', -1)) = lower(${name}) order by 1 limit 20`
  return rows.map((r) => r.fullName)
}

export interface Place {
  org: McpOrganisation
  caller: DoorCaller
  where: Pick<StartThreadInput, 'workspaceId' | 'repository'>
}

const isCalled = (fullName: string, wanted: string): boolean => fullName.toLowerCase() === wanted.toLowerCase() || (!wanted.includes('/') && fullName.split('/').pop()!.toLowerCase() === wanted.toLowerCase())

/** The workspaces that `wanted` can mean: by id, by name, or by a part of a name when it is one of one only. */
function workspacesCalled<T extends Pick<SeenWorkspace, 'id' | 'name'>>(all: readonly T[], wanted: string): T[] {
  if (isUuid(wanted)) return all.filter((w) => w.id === wanted.toLowerCase())
  const same = all.filter((w) => plain(w.name) === plain(wanted))
  return same.length > 0 ? same : all.filter((w) => plain(w.name).includes(plain(wanted)))
}

/** CTL-5: a workspace of the person that is closed for them is theirs, and they are told why it is closed, as at every other door. */
async function closedCalled(deps: McpToolDeps, ctx: McpToolContext, organisation: string | undefined, wanted: string): Promise<ApiError | null> {
  const closed = await inEach(deps, ctx, organisation, 'write', (org, caller) =>
    deps.app.db.withOrg(org.id, async (tx) => workspacesCalled(await closedForPerson(tx, caller.userId), wanted), { userId: caller.userId, name: 'mcp.cowork.closed' }))
  return closed[0] ? workspaceClosed(closed[0], closed[0].id) : null
}

/**
 * Where a new thread begins, by what people say: a workspace by its name, a repository without its owner. What a person cannot open is not
 * told from what is not there. Which of the workspaces that hold a repository is taken is DOR-1's choice (cowork/threads/choose.ts).
 */
export async function placeForThread(deps: McpToolDeps, ctx: McpToolContext, wanted: { organisation?: string; workspace?: string; repository?: string }): Promise<Place> {
  const { organisation, workspace, repository } = wanted
  if (workspace === undefined && repository === undefined) throw new McpToolFailure('invalid_input', 'Name the repository. list_code_workspaces shows those of the person.')
  const places = await inEach(deps, ctx, organisation, 'write', async (org, caller): Promise<Array<Place & { named: string }>> =>
    deps.app.db.withOrg(
      org.id,
      (tx) => deps.app.rights.shown(tx, caller.userId, async () => {
        const all = await workspacesOf(tx, caller.userId)
        if (workspace !== undefined) {
          return workspacesCalled(all, workspace).map((w) => {
            const held = repository === undefined ? [] : w.repositories.filter((name) => isCalled(name, repository))
            return { org, caller, named: `the workspace ${w.name} (${w.id})`, where: { workspaceId: w.id, ...(repository === undefined ? {} : { repository: held.length === 1 ? held[0]! : repository }) } }
          })
        }
        const at = (fullName: string) => ({ org, caller, named: fullName, where: { repository: fullName } })
        const mine = [...new Set(all.filter((w) => w.canStart).flatMap((w) => w.repositories))].filter((name) => isCalled(name, repository!))
        if (mine.length > 0) return mine.map(at)
        if (isUuid(repository!)) return [at(repository!)]
        // in a workspace that is made for it: only somebody who may make one hears which repositories there are
        const who = await standingIn(tx, caller.userId)
        if (!who || !memberAllows(who, 'workspace.create')) return []
        const name = repository!.split('/').pop()!
        return (await repositoriesCalled(tx, name)).filter((fullName) => isCalled(fullName, repository!)).map(at)
      }),
      { userId: caller.userId, name: 'mcp.cowork.place' },
    ),
  )
  const [one, second] = places
  if (!one) {
    const closed = workspace === undefined ? null : await closedCalled(deps, ctx, organisation, workspace)
    if (closed) throw closed
    throw new McpToolFailure('not_found', workspace !== undefined ? 'The person has no workspace of this name or id. list_code_workspaces shows theirs.' : 'This repository was not found among those that the person can work on in Cowork. list_code_workspaces shows them; an owner or admin of the organisation connects others.')
  }
  if (second) {
    const several = places.slice(0, 10).map(({ org, named }) => ({ name: named, organisation: org.slug }))
    throw new McpToolFailure('ambiguous_item', `This can mean ${several.map(({ name, organisation: slug }) => `${name} in ${slug}`).join(', ')}. Ask the person, and give the whole name, and organisation.`, { choices: several })
  }
  return { org: one.org, caller: one.caller, where: one.where }
}

/** The level that a thread has which is started here: 1 from outside, one more than that of the thread in which the call was made. */
export async function levelOf(deps: McpToolDeps, ctx: McpToolContext): Promise<Pick<StartThreadInput, 'level' | 'startedIn'>> {
  const id = ctx.codeThreads?.insideThread
  if (id === undefined) return {}
  for (const org of named(ctx, undefined)) {
    try {
      const { row } = await readThreadWithRow(await enter(deps, ctx, org, 'read'), id)
      return { level: row.level + 1, startedIn: row.id }
    } catch (err) {
      if (!(err instanceof OrganisationRefuses) && !(err instanceof ApiError && err.code === 'not_found')) throw err
    }
  }
  // nobody knows how deep it is: a thread of somebody else, or one that is gone
  throw new McpToolFailure('limit_reached', 'This call comes from a thread of Cowork that this sign-in cannot open, so it may start no other one. Do the work here, or ask the person to start it.', { reason: 'too_deep' })
}
