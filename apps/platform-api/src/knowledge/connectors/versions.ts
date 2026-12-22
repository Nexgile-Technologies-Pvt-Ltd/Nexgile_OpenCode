/**
 * The versions SharePoint and Confluence keep of an original (JSY-5), for the `versions` of their connectors' readers
 * (`SourceReader`, connector.ts; SRC-3, SRC-4). Each function makes its calls through the connector's own `get`, which
 * knows the address, the credential, the waiting times and the errors; here is only what is asked and what an answer
 * means. Everything in an answer comes from outside: a line that is no version is left out.
 *
 * - SharePoint: `GET /drives/{drive}/items/{item}/versions` (Microsoft Graph, "List versions of a driveItem"), pages by
 *   `@odata.nextLink`. It says who changed a version and when; the note a person wrote at check-in is not in it.
 * - Confluence Cloud: `GET …/wiki/api/v2/pages/{id}/versions`, pages by `_links.next`. It names an account by its id, whose
 *   name the connector looks up, and holds the note of a version.
 */
import type { SourceVersion } from './connector.ts'

/** A read of the source: a path below its API's address, or a whole address the source itself answered. */
export type SourceGet = (pathOrAddress: string) => Promise<unknown>

/** The most versions read of one original (the newest first). */
export const SOURCE_VERSIONS_MAX = 1000

type Json = Record<string, unknown>
const record = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {})
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const moment = (value: unknown): Date | null => {
  const at = typeof value === 'string' ? new Date(value) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}

/** Every version of a file in a SharePoint library, the newest first as Graph lists them. */
export async function sharePointVersions(get: SourceGet, driveId: string, itemId: string): Promise<SourceVersion[]> {
  const out: SourceVersion[] = []
  let next: string | null = `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}/versions`
  const seen = new Set<string>()
  while (next && !seen.has(next) && out.length < SOURCE_VERSIONS_MAX) {
    seen.add(next)
    const page = record(await get(next))
    for (const line of Array.isArray(page.value) ? page.value : []) {
      const v = record(line)
      const by = record(v.lastModifiedBy)
      const label = text(v.id)
      const madeAt = moment(v.lastModifiedDateTime)
      if (label && madeAt) out.push({ label, madeAt, by: text(record(by.user).displayName) ?? text(record(by.application).displayName) })
    }
    next = text(page['@odata.nextLink'])
  }
  return out.slice(0, SOURCE_VERSIONS_MAX)
}

/** Every version of a Confluence Cloud page, in Confluence's order; `nameOf` looks an account's name up once for each. */
export async function confluenceVersions(get: SourceGet, pageId: string, nameOf: (accountId: string) => Promise<string | null>): Promise<SourceVersion[]> {
  const out: SourceVersion[] = []
  const names = new Map<string, string | null>()
  let next: string | null = `/api/v2/pages/${encodeURIComponent(pageId)}/versions?limit=250`
  const seen = new Set<string>()
  while (next && !seen.has(next) && out.length < SOURCE_VERSIONS_MAX) {
    seen.add(next)
    const page = record(await get(next))
    for (const line of Array.isArray(page.results) ? page.results : []) {
      const v = record(line)
      const madeAt = moment(v.createdAt)
      if (!Number.isInteger(v.number) || !madeAt) continue
      const account = text(v.authorId)
      if (account && !names.has(account)) names.set(account, await nameOf(account))
      out.push({ label: String(v.number), madeAt, by: account ? names.get(account)! : null, note: text(v.message) })
    }
    // it names the next page from the site's root, and the API's address ends in `/wiki` already
    next = text(record(page._links).next)?.replace(/^\/wiki(?=\/)/, '') ?? null
  }
  return out.slice(0, SOURCE_VERSIONS_MAX)
}
