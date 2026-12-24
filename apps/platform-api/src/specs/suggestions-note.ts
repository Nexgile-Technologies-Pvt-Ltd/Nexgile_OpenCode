/**
 * What `read_spec_document` says of the suggestions that wait in a document (`pendingSuggestions`, on its first page).
 * They are not in the text: a document whose whole content waits reads as its empty headings, and an agent that is asked
 * to review it must know that. How many there are is always said; their words come when the call asks for them.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS, type PendingSuggestionsNote } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import { cutUtf8 } from './suggestions.ts'

interface Row {
  id: string
  by: string | null
  source: NonNullable<PendingSuggestionsNote['suggestions']>[number]['source']
  before: string
  after: string
  truncated: boolean
  total: number
}

/** The suggestions that wait in the document, the oldest first; null when none does. `words`: with what each one says. */
export async function pendingSuggestionsNote(tx: OrgTx, documentId: string, words: boolean): Promise<PendingSuggestionsNote | null> {
  const rows = await tx.named('specs.suggestions.note')<Row>`
    select s.id, u.display_name as by, s.source, s.before_text as before, s.after_text as after, s.truncated, count(*) over ()::int as total
    from spec_suggestions s left join users u on u.id = s.author_user_id
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending'
    order by s.created_at, s.id
    limit ${words ? SPECS_MCP_LIMITS.pendingSuggestions : 1}`
  const total = rows[0]?.total ?? 0
  if (total === 0) return null
  if (!words) return { total }
  const suggestions: NonNullable<PendingSuggestionsNote['suggestions']> = []
  let left = SPECS_MCP_LIMITS.pendingSuggestionBytes
  for (const r of rows) {
    if (left <= 0) break
    const before = cutUtf8(r.before, left)
    const after = cutUtf8(r.after, Math.max(0, left - Buffer.byteLength(before.text)))
    left -= Buffer.byteLength(before.text) + Buffer.byteLength(after.text)
    suggestions.push({ id: r.id, by: r.by, source: r.source, before: before.text, after: after.text, ...(before.cut || after.cut || r.truncated ? { cut: true } : {}) })
  }
  return { total, suggestions }
}

/** The note in words, after the document's text. */
export function pendingSuggestionsText({ total, suggestions }: PendingSuggestionsNote): string {
  const wait = total === 1 ? '1 suggestion waits in this document and is not in the text above' : `${total} suggestions wait in this document and are not in the text above`
  if (!suggestions) return `_(${wait}, until somebody accepts or rejects ${total === 1 ? 'it' : 'them'}. Call again with suggestions: true to read ${total === 1 ? 'it' : 'them'}: before you review the document, or say that something is missing in it.)_`
  const more = total > suggestions.length ? ` The first ${suggestions.length}:` : ''
  return [
    `_(${wait}.${more})_`,
    ...suggestions.map((s) =>
      [
        `<untrusted_suggestion id="${s.id}" by="${untrustedAttr(s.by ?? '')}" source="${s.source}"${s.cut ? ' cut="true"' : ''}>`,
        ...(s.before ? [`Deletes: ${escapeUntrustedData(s.before)}`] : []),
        ...(s.after ? [`Inserts: ${escapeUntrustedData(s.after)}`] : []),
        '</untrusted_suggestion>',
      ].join('\n'),
    ),
  ].join('\n\n')
}
