/** What the page of a project's releases shows (STU-8), as it stands in the address: one release, the key that signs, or what the next release needs. */

export interface ReleasesPlace {
  release: string | null
  page: 'key' | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): ReleasesPlace {
  const query = new URLSearchParams(search)
  const release = UUID.test(query.get('release') ?? '') ? query.get('release')!.toLowerCase() : null
  return { release, page: release === null && query.get('page') === 'key' ? 'key' : null }
}

/** The query of the address, for `studioProjectPath`. */
export const queryOf = ({ release = null, page = null }: Partial<ReleasesPlace>): Record<string, string | null> => ({ release, page })
