/** What somebody finds in the catalogue. It stands apart from `state.ts`: the search is large, and most pages of a system only want to know how a connection stands. */
import type { AppSummary } from '@nexgile/agent-connectors/late'
import type { Group } from '@nexgile/agent-connectors/schema'
import { CatalogueSearch, type Found } from '@nexgile/agent-connectors/search'
import type { Language } from '../i18n/index.ts'

export interface Card {
  app: AppSummary
  /** The actions and starts that do what somebody looks for, the best one first. */
  found: Array<Found & { kind: 'action' | 'start'; id: string }>
}
const MOST_FOUND = 3

export class Catalogue {
  private readonly search: CatalogueSearch
  private readonly byId: ReadonlyMap<string, AppSummary>
  constructor(readonly apps: readonly AppSummary[]) {
    this.search = new CatalogueSearch(apps)
    this.byId = new Map(apps.map((app) => [app.id, app]))
  }

  /** Without a text every system: first those that the area uses, then the others by their names. With one, the best first. */
  find({ text, group, inUse }: { text: string; group: Group | null; inUse: ReadonlySet<string> }): Card[] {
    if (text.trim() === '') {
      const rank = ({ id }: AppSummary): number => (inUse.has(id) ? 0 : 1)
      return this.apps.filter((app) => group === null || app.group === group).toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en')).map((app) => ({ app, found: [] }))
    }
    const cards = new Map<string, Card>()
    for (const one of this.search.find(text, { ...(group && { group }), most: Infinity })) {
      const card = cards.get(one.app) ?? { app: this.byId.get(one.app)!, found: [] }
      cards.set(one.app, card)
      if (one.kind !== 'app' && one.id !== null && card.found.length < MOST_FOUND) card.found.push({ ...one, kind: one.kind, id: one.id })
    }
    return [...cards.values()]
  }

  /** The title of an action or a start. */
  titleOf(app: string, { kind, id }: Pick<Card['found'][number], 'kind' | 'id'>, language: Language): string {
    const one = this.byId.get(app)
    return (kind === 'action' ? one?.actions : one?.starts)?.find((it) => it.id === id)?.title[language] ?? id
  }
}
