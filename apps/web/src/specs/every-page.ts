/**
 * A list of the server comes in pages of 100 at most. Whoever chooses from one (a repository, a person, a spec), or is
 * told a name out of it, needs all of it: what is on the second page would not be there to choose, and nothing would say
 * so. A list that a person reads shows its first page with "Show more" instead. `__tests__/whole-lists.test.ts` finds a
 * list that does neither.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { byTitle } from './by-name'
import { peopleToChoose } from './people-order'

/** The most entries of one page. */
export const PAGE_ENTRIES = 100

/** The entries of all pages, at most `pages` of them: ten hold twice the specs and the people that a project can have. A page that cannot be read refuses the whole. */
export async function everyPage<T>(page: (cursor: string | undefined) => Promise<{ items: readonly T[]; nextCursor: string | null }>, pages = 10): Promise<T[]> {
  const out: T[] = []
  let cursor: string | undefined
  for (let n = 0; n < pages; n++) {
    const answer = await page(cursor)
    out.push(...answer.items)
    if (!answer.nextCursor || answer.nextCursor === cursor) break
    cursor = answer.nextCursor
  }
  return out
}

/** The part of a list's query that names the page. */
export const pageAt = (cursor: string | undefined, limit = PAGE_ENTRIES): { limit: number; cursor?: string } => ({ limit, ...(cursor ? { cursor } : {}) })

type Client = Pick<PlatformClient, 'call'>
interface OfProject {
  orgId: string
  projectId: string
}

/** The project's connected repositories, the first connected first. */
export const allRepositories = (client: Client, { orgId, projectId }: OfProject) =>
  everyPage((cursor) => client.call('specs.repositories.list', { params: { orgId, projectId }, query: pageAt(cursor) }))

/** The people of the project, by name, two of one name told apart. */
export const allMembers = (client: Client, { orgId, projectId }: OfProject) =>
  everyPage((cursor) => client.call('specs.members.list', { params: { orgId, projectId }, query: pageAt(cursor) })).then(peopleToChoose)

/** The project's specs, by name. */
export const allSpecs = (client: Client, { orgId, projectId }: OfProject) =>
  everyPage((cursor) => client.call('specs.specs.list', { params: { orgId, projectId }, query: pageAt(cursor) })).then(byTitle)
