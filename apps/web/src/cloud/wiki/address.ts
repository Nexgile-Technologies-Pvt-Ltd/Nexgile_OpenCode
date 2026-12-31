/** The addresses of the wikis of repositories: `/o/:orgSlug/agents/wiki`, one wiki, one of its pages, and a part of it behind `#`. */
import { WikiSlug } from '@nexgile/platform-client'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function wikiPath(orgSlug: string, repositoryId: string | null = null, page: string | null = null, anchor: string | null = null): string {
  const parts = [repositoryId, page].filter((part) => part !== null).map((part) => `/${encodeURIComponent(part)}`)
  return `/o/${encodeURIComponent(orgSlug)}/agents/wiki${parts.join('')}${anchor ? `#${encodeURIComponent(anchor)}` : ''}`
}

/** What stands behind `/agents/wiki/`. `isWrong`: it can be no wiki, or no page of one. */
export function placeOf(rest: string): { repositoryId: string | null; page: string | null; isWrong: boolean } {
  const [id = '', page = '', ...more] = rest.replace(/\/+$/, '').split('/')
  if (id === '') return { repositoryId: null, page: null, isWrong: false }
  if (!UUID.test(id)) return { repositoryId: null, page: null, isWrong: true }
  const isPage = page === '' || WikiSlug.safeParse(page).success
  return { repositoryId: id.toLowerCase(), page: isPage && page !== '' ? page : null, isWrong: !isPage || more.length > 0 }
}

/** The part of the page that the address names; what is no text any more is taken as it stands. */
export function anchorOf(hash: string): string {
  const word = hash.replace(/^#/, '')
  try {
    return decodeURIComponent(word)
  } catch {
    return word
  }
}
