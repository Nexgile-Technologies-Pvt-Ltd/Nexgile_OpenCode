/**
 * What the page of a base asks for its versions. The list and what waits above the tabs ask the same, so they have one answer, and the list shows at once what
 * somebody has said there.
 */
import type { CallInput } from '../api/client.ts'

export const ON_A_PAGE = 50

/** One more than a page has: whether there are older ones. `after`: the last one of the page before. */
export const versionsOf = (area: string, base: string, after: number | null = null): CallInput<'knowledge_bases.versions'> => ({
  params: { area, base },
  query: { limit: ON_A_PAGE + 1, ...(after !== null && { after }) },
})

/** The one with this number alone. */
export const oneVersion = (area: string, base: string, number: number): CallInput<'knowledge_bases.versions'> => ({ params: { area, base }, query: { limit: 1, after: number + 1 } })
