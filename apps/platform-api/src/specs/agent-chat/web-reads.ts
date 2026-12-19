/**
 * AGT-8 (ADR 0017): what an Ask the agent answer found on the web, `spec_agent_chat_messages.web_reads` (migration
 * 0135): how many searches and page reads it made, the addresses and titles of the results listed and pages read (its
 * `[web:…]` citations are kept only for them, citations.ts), and 12-character hashes of the links on the pages read
 * (which `read_web_page` may open next, mcp/tools/web.ts). Written by the web tools under the answer's row lock.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { webCitationKey } from '@nexgile/shared/specs/agent-web'

/** Pages and links an answer keeps (the column's check holds the value to 400,000 characters). */
export const WEB_PAGES_KEPT = 100
export const WEB_LINKS_KEPT = 2000

/**
 * Whether the organisation lets the Specs agent search the web (`settings.specs.webSearch`, set by owners and admins
 * with `orgs.specsWebSearch.set`): absent is on; a deleted organisation is off.
 */
export async function orgWebSearchOn(tx: OrgTx): Promise<boolean> {
  const [org] = await tx.named('specs.agent_chat.web_setting')<{ enabled: unknown }>`
    select settings->'specs'->'webSearch' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return org !== undefined && org.enabled !== false
}

/** What an answer found on the web (`web_reads`). */
export interface WebReads {
  searches: number
  reads: number
  pages: Array<{ url: string; title: string }>
  links: string[]
}

/** The 12-character hash of an address's key (`webCitationKey`), as `web_reads.links` keeps it. */
export function webLinkHash(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12)
}

/** `web_reads` as stored, with anything malformed dropped. */
export function webReadsOf(raw: unknown): WebReads {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
  const pages = Array.isArray(o.pages)
    ? o.pages.filter((p): p is { url: string; title: string } => !!p && typeof p === 'object' && typeof (p as { url?: unknown }).url === 'string' && typeof (p as { title?: unknown }).title === 'string')
    : []
  const links = Array.isArray(o.links) ? o.links.filter((l): l is string => typeof l === 'string' && /^[0-9a-f]{12}$/.test(l)) : []
  return { searches: count(o.searches), reads: count(o.reads), pages, links }
}

/** The answer's web pages by key, for its citations (citations.ts). */
export function webPagesByKey(reads: WebReads): Map<string, { url: string; title: string }> {
  const out = new Map<string, { url: string; title: string }>()
  for (const p of reads.pages) {
    const key = webCitationKey(p.url)
    if (key && !out.has(key)) out.set(key, p)
  }
  return out
}

/**
 * `reads` with these pages and links added (each once, within the limits). `read`: the pages were read, so their
 * address and title take the place of a search result's for the same page (the citation shows what the page says).
 */
export function withWebFound(reads: WebReads, pages: ReadonlyArray<{ url: string; title: string }>, links: readonly string[], read = false): WebReads {
  const nextPages = [...reads.pages]
  const at = new Map(nextPages.map((p, i) => [webCitationKey(p.url), i]))
  for (const p of pages) {
    const key = webCitationKey(p.url)
    if (!key) continue
    const known = at.get(key)
    if (known !== undefined) {
      if (read) nextPages[known] = { url: p.url, title: p.title }
      continue
    }
    if (nextPages.length >= WEB_PAGES_KEPT) continue
    at.set(key, nextPages.length)
    nextPages.push({ url: p.url, title: p.title })
  }
  const known = new Set(reads.links)
  const nextLinks = [...reads.links]
  for (const l of links) {
    if (known.has(l) || nextLinks.length >= WEB_LINKS_KEPT) continue
    known.add(l)
    nextLinks.push(l)
  }
  return { ...reads, pages: nextPages, links: nextLinks }
}

export async function storeWebReads(tx: OrgTx, messageId: string, reads: WebReads): Promise<void> {
  await tx.named('mcp.web.store')`
    update spec_agent_chat_messages set web_reads = ${JSON.stringify(reads)}::text::jsonb where id = ${messageId} and org_id = ${tx.orgId}`
}
