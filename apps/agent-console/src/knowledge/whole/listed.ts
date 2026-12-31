/** Which list of the table somebody reads, and which part of it, as the address says it (KNW-5). Pure. */
export const LISTS = ['kinds', 'relations', 'things', 'facts'] as const
export type List = (typeof LISTS)[number]

/** What a list shows besides the filters. */
export interface Listed {
  /** Of the things: those in one place of the picture, of one kind, with these letters in their name. */
  place: string | null
  of: string | null
  search: string
  sort: 'facts' | 'name'
  /** Of the facts: the kinds on both sides. */
  from: string | null
  to: string | null
  after: string | null
}

export const listIn = (query: URLSearchParams): List => LISTS.find((list) => list === query.get('list')) ?? 'kinds'
export const listedIn = (query: URLSearchParams): Listed => ({
  place: query.get('place') || null, of: query.get('of') || null, search: query.get('search') ?? '', sort: query.get('sort') === 'name' ? 'name' : 'facts', from: query.get('from') || null, to: query.get('to') || null, after: query.get('after') || null,
})
/** What usually holds is not in the address. */
export const listedWords = (list: List, { sort, ...shows }: Partial<Listed> = {}): Record<string, string | null> => ({ list: list === 'kinds' ? '' : list, ...shows, sort: sort === 'name' ? sort : '' })
