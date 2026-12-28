/** A search on the allowed sites: pages with title, address, date and a short text. What lies elsewhere is left out, whatever the search says. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { FoundDocument, Json, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import type { OpenSystem } from '../http/way.ts'
import { fitted } from '../output.ts'
import { type FoundPage, PROVIDERS } from './providers/index.ts'
import type { WebWay } from './settings.ts'
import { type AllowedSites, hostOf } from './sites.ts'

/** Without a limit in the package. */
const USUAL_PAGES = 5
/** The search is asked for a few more, because some can lie on a site that is not allowed. */
const SPARE = 5
const MOST_TEXT = 1_000

export const UNKNOWN = 'unknown'

export async function search(system: OpenSystem<WebWay>, words: string, { limit = USUAL_PAGES, allowed, schema, at }: { limit?: number; allowed: AllowedSites; schema: DataSchema | null; at: Date }): Promise<ToolOutcome> {
  const { search: name, country, language, model } = system.settings
  if (name === undefined) throw new CallFailure('not_sent', 'no_access', 'Nobody has set up a search for this connection. Only pages can be opened with it, by their address.')
  if (allowed.sites?.length === 0) throw noSite()
  const { pages, notes } = await PROVIDERS[name].search(system, { words, allowed, most: limit + SPARE, ...(country && { country }), ...(language && { language }), ...(model && { model }) })
  const seen = new Map<string, FoundPage>()
  let outside = 0
  for (const page of pages) {
    const host = hostOf(page.address)
    if (host === null || !allowed.has(host)) outside++
    else if (!seen.has(page.address)) seen.set(page.address, { ...page, title: (page.title || page.address).slice(0, 500).toWellFormed(), text: page.text.slice(0, MOST_TEXT).toWellFormed() })
  }
  const shown = [...seen.values()].slice(0, limit)
  const wantsText = schema?.type === 'array' && schema.items.type === 'string'
  const output = shown.map((page): Json => {
    const { address, title, changedAt, text } = page
    if (wantsText) return `${title}\n${address}${changedAt === null ? '' : `, ${changedAt}`}\n\n${text}`
    return { title, address, ...(changedAt !== null && { changed_at: changedAt }), text }
  })
  return {
    kind: 'done', output: fitted(schema, output, system.name), at: at.toISOString(), version: null, more: seen.size > shown.length,
    documents: shown.map(({ address, title, changedAt }): FoundDocument => ({ page: address, title, address, version: UNKNOWN, changedAt, why: null, parts: [] })),
    notes: [
      ...(shown.length === 0 ? ['No page was found on the allowed sites. Other or fewer words can bring one, and a page that nobody finds says nothing about the matter itself.'] : notes),
      ...(outside > 0 ? [`${outside === 1 ? 'One result was' : `${outside} results were`} left out: ${outside === 1 ? 'its site is' : 'their sites are'} not on the list of those that may be opened.`] : []),
    ],
  }
}

export const noSite = (): CallFailure => new CallFailure('not_sent', 'no_access', 'No site is allowed by this area and by this package at the same time, so there is nothing to look at.')
