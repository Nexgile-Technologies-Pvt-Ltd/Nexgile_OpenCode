/**
 * What the two stores at Google have in common: how they say no, and work that goes on after its answer. Read on 30 December 2026:
 * - errors: https://cloud.google.com/apis/design/errors
 * - operations: https://google.aip.dev/151
 */
import { pause, systemClock } from '../../clock/index.ts'
import { type HttpLine, IndexAway, listOf, loose, StoreProblem, type StoreRequest, textOf } from './store.ts'

export interface GoogleService {
  title: string
  /** As the console of Google names it. */
  api: string
  /** The role that is enough for reading, and the one for an index of our own. */
  roles: { read: string; write: string }
}

export const VERTEX: GoogleService = { title: 'Vertex AI Search', api: 'Discovery Engine API', roles: { read: 'Discovery Engine Viewer', write: 'Discovery Engine Editor' } }
export const RAG: GoogleService = { title: 'RAG Engine', api: 'Agent Platform API', roles: { read: 'Agent Platform Viewer', write: 'Agent Platform User' } }
/** `collection/data-store`, where a connector of Google has made a collection of its own. */
export function pathOf({ home }: Pick<HttpLine, 'home'>, index: string): string {
  const [first, second] = index.split('/') as [string, string?]
  return `${home}/collections/${encodeURIComponent(second === undefined ? 'default_collection' : first)}/dataStores/${encodeURIComponent(second ?? first)}`
}

/** One request. The two things that somebody who connects a project for the first time has not done yet get a sentence of their own. */
export async function askGoogle({ title, api, roles }: GoogleService, line: HttpLine, request: StoreRequest, signal: AbortSignal): Promise<{ status: number; answer: unknown }> {
  const { takes = [] } = request
  const asked = await line.ask({ ...request, takes: [...takes, 403] }, signal)
  if (asked.status !== 403 || takes.includes(403)) return asked
  const reasons = listOf(loose(loose(asked.answer).error).details).map((one) => textOf(loose(one).reason))
  if (reasons.includes('SERVICE_DISABLED')) throw new IndexAway('not_allowed', `The project at Google does not offer ${title} yet: the "${api}" is not turned on there.`, false)
  throw new IndexAway('not_allowed', `The account may not do this in ${title} (HTTP 403). For a search it needs the role "${roles.read}" in the project, and for an index of our own the role "${roles.write}".`, false)
}

/** What Google has said about something that was not done. Its words can quote what was sent, so only their kind is told. */
const statusOf = (error: unknown): string => textOf(loose(error).status) ?? textOf(loose(error).code) ?? 'unknown'

/** Waits until an operation is over. The time of the line ends it, too. */
export async function finished(service: GoogleService, line: HttpLine, version: string, begun: unknown, what: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  let operation = loose(begun)
  for (let wait = 200; operation.done !== true; wait = Math.min(5_000, wait * 2)) {
    const name = textOf(operation.name)
    // some of them are over at once, and then the thing itself comes back
    if (name === null || !name.includes('/operations/')) return operation
    await pause(systemClock, wait, signal)
    operation = loose((await askGoogle(service, line, { method: 'GET', path: `/${version}/${name}` }, signal)).answer)
  }
  if (operation.error !== undefined) throw new StoreProblem('strange', `${service.title} could not ${what} (${statusOf(operation.error)}). Its own log says why.`)
  return loose(operation.response)
}

/** For what Google does only one by one: so many are on their way at the same time. */
const SIDE_BY_SIDE = 8
/** After the first that goes wrong no other one is begun, and when this ends, none is on its way any more. */
export async function eachByItself<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  const left = all.values()
  const wrong: unknown[] = []
  await Promise.all(Array.from({ length: Math.min(SIDE_BY_SIDE, all.length) }, async () => {
    for (const one of left) {
      if (wrong.length > 0) return
      await work(one).catch((error: unknown) => void wrong.push(error))
    }
  }))
  if (wrong.length > 0) throw wrong[0]
}

/** `Page 3`, or `Pages 3 to 5`. Nothing: the store does not say it. */
export function pages(from: unknown, to: unknown): { place?: string } {
  const [first, last] = [Number(from), Number(to ?? from)]
  if (!Number.isInteger(first) || first < 1) return {}
  return { place: Number.isInteger(last) && last > first ? `Pages ${first} to ${last}` : `Page ${first}` }
}

/** A list that comes in several pages, up to so many of its entries. Nothing in it: the list is not in the answer at all. */
export async function everyPage(ask: (token: string | null) => Promise<unknown>, list: string, most: number): Promise<Array<Record<string, unknown>>> {
  const all: Array<Record<string, unknown>> = []
  let token: string | null = null
  do {
    const answer = loose(await ask(token))
    all.push(...listOf(answer[list]).map(loose))
    token = textOf(answer.nextPageToken)
  } while (token !== null && all.length < most)
  return all.slice(0, most)
}
