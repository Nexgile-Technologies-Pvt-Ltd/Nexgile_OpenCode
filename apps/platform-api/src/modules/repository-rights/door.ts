/**
 * CTL-5: what the routes of an organisation name and take of its repositories, where each person sees those that they may read at the Git host
 * (docs/cloud/repository-rights.md, "Which pages keep to it"). It stands before every route, so a page that is written tomorrow keeps to it too.
 *
 * - **What a route shows.** It reads as the person (`forRepositoriesOf`): the database gives it no repository that they may not read, whatever it joins.
 * - **What a route takes.** Every repository that a body or an address of a change names is looked at first; one that they may not read is not there.
 * - **Rules for all of them.** A route that only whoever runs the organisation may use (the connections, cost limits, machines, rules of the review) shows
 *   every repository: a rule for a repository that they cannot see would hold unseen, and saving a list would lose what was not in it.
 * - **Specs and Studio** name the repositories of a project to its people, and ask for each one before they show or read its code
 *   (`personRepositoryAccess`). What takes the code of one (`TAKES`) is looked at here as well.
 */
import type { AnyRouteDef } from '@nexgile/platform-client'
import { z } from 'zod'
import { type Action } from '../../authz/actions.ts'
import { memberAllows, POLICY } from '../../authz/policy.ts'

const SPECS_OR_STUDIO = /^(specs|studio)\./

/** Their code goes into something else: a workspace of an agent, a project, a skill. */
const TAKES: ReadonlySet<string> = new Set([
  'specs.repositories.connect', 'specs.recovery.create', 'specs.codeSorts.create', 'specs.oldSystem.create', 'specs.cloudRuns.create', 'specs.cloudRuns.createForStories', 'specs.exports.create', 'specs.imports.create',
  'studio.git.connect', 'studio.skills.create', 'studio.skills.look', 'studio.skills.write', 'studio.skills.take',
])

/** They change nothing, and are no GET because of what they are asked with. */
const SHOWS: ReadonlySet<string> = new Set(['chatMoves.targets', 'codeIndex.search', 'companyMapHome.look', 'pullRequests.look'])

/** Whoever runs the organisation uses these with one repository, and sees what its code says: the steps and the output of a build. */
const OF_ONE = /^environments\./

/** Members without a part in running the organisation use it. */
const isForMembers = (action: Action): boolean => POLICY[action] === 'resource' || memberAllows({ role: 'editor' }, action)

/** `shows`: its answer is limited; `takes`: the repositories that it names are looked at; null: neither. */
export function doorOf(route: Pick<AnyRouteDef, 'id' | 'method'>, action: Action): 'shows' | 'takes' | null {
  if (SPECS_OR_STUDIO.test(route.id)) return TAKES.has(route.id) ? 'takes' : null
  if (!isForMembers(action) && !OF_ONE.test(route.id)) return null
  return route.method === 'GET' || SHOWS.has(route.id) ? 'shows' : 'takes'
}

/** What they list depends on what the person may read, although their answer has no field for a repository. */
const BY_RIGHTS: ReadonlySet<string> = new Set(['sharedChats.list'])

const NAMES = /"(?:\w*[rR]epositor\w*|fullName|repo)":/
const naming = new Map<string, boolean>()

/** Its answer has a field for a repository: only then a page waits for the Git hosts. */
export function namesRepositories(route: Pick<AnyRouteDef, 'id' | 'response'>): boolean {
  const known = naming.get(route.id)
  if (known !== undefined) return known
  if (BY_RIGHTS.has(route.id)) return true
  let names = true
  try {
    names = route.response !== undefined && NAMES.test(JSON.stringify(z.toJSONSchema(route.response as z.ZodType, { unrepresentable: 'any' })))
  } catch {
    // a file: what is in it is not said
  }
  naming.set(route.id, names)
  return names
}

const ID_KEY = /^(?:git)?repositor(?:y|ies)Ids?$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEEP = 6

/** The workspace that a route was asked about, wherever its number stands. */
export function workspaceIdIn({ params, query, body }: { params?: unknown; query?: unknown; body?: unknown }): string | null {
  for (const part of [params, query, body]) {
    const id = part !== null && typeof part === 'object' && 'workspaceId' in part ? part.workspaceId : null
    if (typeof id === 'string' && UUID.test(id)) return id.toLowerCase()
  }
  return null
}

/** The shared chat that a route opens (COL-3): it says what its workspace works with to somebody who may have no place there. */
export function sharedChatIdIn({ params }: { params?: unknown }): string | null {
  const id = params !== null && typeof params === 'object' && 'sharedChatId' in params ? params.sharedChatId : null
  return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null
}

/** The ids of repositories in what a route was asked with. */
export function repositoryIdsIn(input: unknown, depth = 0): string[] {
  if (depth > DEEP || input === null || typeof input !== 'object' || ArrayBuffer.isView(input) || input instanceof Blob || input instanceof ReadableStream) return []
  if (Array.isArray(input)) return input.flatMap((v) => repositoryIdsIn(v, depth + 1))
  return Object.entries(input).flatMap(([key, value]) => {
    if (!ID_KEY.test(key)) return repositoryIdsIn(value, depth + 1)
    return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && UUID.test(v)).map((v) => v.toLowerCase())
  })
}
