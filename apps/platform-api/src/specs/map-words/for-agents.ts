/** What `list_terms` says of the company map (USE-5): the entries that an agent asks for, or those that the documents of a project use, each with the requirements that use it. By the rights of the person. */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { termKey } from '@nexgile/spec-model/terms'
import { memberNow } from '../../authz/own-roles.ts'
import { documentsWith, standingIn } from './reads.ts'
import { type CountingWord, countingWords } from './words.ts'

export type MapForAgents = NonNullable<SpecsMcpToolOutput<'list_terms'>['companyMap']>

/** One that holds the words as they stand, or each of them somewhere: "test customers" finds "where not is_test" of the customers. */
function holds({ title, also, avoid, meaning, worked }: CountingWord, query: string): boolean {
  const text = termKey([title, ...also, ...avoid, meaning, worked ?? ''].join(' \n '))
  const wanted = termKey(query)
  const words = wanted.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1)
  return text.includes(wanted) || (words.length > 0 && words.every((word) => text.includes(word.length > 3 ? word.replace(/(?:s|n|en|es)$/u, '') : word)))
}

/** Null: whoever asks is no member, and the map is not for them. */
export async function entriesFor(tx: OrgTx, { userId, now, projectId, query }: { userId: string; now: number | Date; projectId: string; query: string | undefined }): Promise<MapForAgents | null> {
  const standing = await memberNow(tx, userId)
  if (!standing) return null
  const words = await countingWords(tx, { userId, standing, isPerson: false }, now)
  const used = query === undefined ? await standingIn(tx, projectId) : null
  const found = words.filter((word) => (used ? used.has(word.entry) : holds(word, query!)))
  const shown = found.slice(0, SPECS_MCP_LIMITS.termMapEntries)
  const documents = await documentsWith(tx, projectId, shown.map(({ entry }) => entry))
  return {
    entries: shown.map(({ entry, title, meaning, worked, also, avoid }) => {
      const places = documents.get(entry) ?? []
      return { entry, title, meaning, worked, also: [...also], avoid: [...avoid], documents: places.slice(0, SPECS_MCP_LIMITS.termMapDocuments).map((one) => ({ title: one.title, requirements: one.requirements })), moreDocuments: Math.max(0, places.length - SPECS_MCP_LIMITS.termMapDocuments) }
    }),
    omitted: found.length - shown.length,
  }
}
