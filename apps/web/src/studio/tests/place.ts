/** What the page of a project's tests shows (EVL-4), as it stands in the address: the set of cases that is open, a page of it, and which of its cases. */

/** The lists of a set, in the order of the page: a question comes first. */
export const CASE_LISTS = ['open', 'ready', 'locked', 'left_out'] as const
export type CaseList = (typeof CASE_LISTS)[number]

/** `new`: a new set. `edit`: its title and its owner. `file`: a file with cases. */
const PAGES = ['new', 'edit', 'file'] as const
export type TestsPage = (typeof PAGES)[number]

export interface TestsPlace {
  set: string | null
  page: TestsPage | null
  list: CaseList | null
  /** The words that are searched among the cases of the set. */
  search: string
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const among = <T extends string>(value: string | null, all: readonly T[]): T | null => all.find((one) => one === value) ?? null

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): TestsPlace {
  const query = new URLSearchParams(search)
  const set = UUID.test(query.get('set') ?? '') ? query.get('set')!.toLowerCase() : null
  const page = among(query.get('page'), PAGES)
  return { set, page: (page === 'new') === (set === null) ? page : null, list: set === null ? null : among(query.get('cases'), CASE_LISTS), search: set === null ? '' : (query.get('search')?.slice(0, 200) ?? '') }
}

/** The query of the address, for `studioProjectPath`. */
export const queryOf = ({ set = null, page = null, list = null, search = '' }: Partial<TestsPlace>): Record<string, string | null> => ({ set, page, cases: list, search: search.trim() || null })

/** What the service is asked for. */
export const LIST_QUERY: Readonly<Record<CaseList, { state?: 'open' | 'ready' | 'left_out'; locked?: 'true' | 'false' }>> = {
  open: { state: 'open' }, ready: { state: 'ready', locked: 'false' }, locked: { locked: 'true' }, left_out: { state: 'left_out' },
}

/** The list in which a case stands. A locked question is in two. */
export const listsOf = ({ state, locked }: { state: 'open' | 'ready' | 'left_out'; locked: boolean }): CaseList[] => [...(state === 'ready' && locked ? [] : [state]), ...(locked ? ['locked' as const] : [])]
