/** What a page shows and writes of the places from which this area takes a link to a file: the settings `linkPlaces.<name>` (docs/agents/files.md#a-link-to-a-larger-file). */
import type { Space } from './look.ts'

export type LinkPlace = Space['links']['places'][number]
export type LinkWay = Space['links']['over'][number]

/** What stands in the fields. */
export interface PlaceDraft {
  title: string
  connection: string
  below: string
  looksItself: boolean
}
export type PlaceField = 'title' | 'connection' | 'below'

/** Which fields say nothing yet. The Runtime looks at everything else. */
export function missingIn({ title, connection, below }: PlaceDraft, over: readonly LinkWay[]): PlaceField[] {
  const way = over.find((one) => one.connection === connection)
  return [...(title.trim() === '' ? ['title' as const] : []), ...(way ? [] : ['connection' as const]), ...(way?.needsFolder && below.trim() === '' ? ['below' as const] : [])]
}

/** As the setting has it: what says nothing is not in it. */
export const valueOf = ({ title, connection, below, looksItself }: PlaceDraft) => ({ title: title.trim(), connection, ...(below.trim() !== '' && { below: below.trim() }), ...(looksItself && { looksItself }) })
export const draftOf = ({ title, connection, below, looksItself }: LinkPlace): PlaceDraft => ({ title, connection, below: below ?? '', looksItself })
export const emptyDraft = (over: readonly LinkWay[]): PlaceDraft => ({ title: '', connection: over.length === 1 ? over[0]!.connection : '', below: '', looksItself: false })

const MOST_SIGNS = 40
/** The name that programs and events send: `sharepoint-plans` for “SharePoint · Plans”. `taken`: names that a place has or had, whose history another one shall not go on with. */
export function nameOfPlace(title: string, taken: ReadonlySet<string>): string {
  const plain = title.normalize('NFKD').replace(/ß/g, 'ss').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, MOST_SIGNS).replace(/-+$/, '') || 'place'
  for (let count = 1; ; count++) {
    const name = count === 1 ? plain : `${plain}-${count}`
    if (!taken.has(name)) return name
  }
}
