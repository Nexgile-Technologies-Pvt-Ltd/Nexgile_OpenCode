/**
 * The links of an answer to a comment or a suggestion (`…/s/<spec>/requirements?thread=<id>`, `…?suggestion=<id>`). The
 * tools hand the model each address, and the model writes it again; sometimes it loses a few characters of the id, and
 * the link opens the document without what it names. So an id the project does not have becomes the one the model must
 * have read: the closest of the project's, when only a few characters part them. With no such id the link leads to the
 * document alone.
 */
import type { OrgTx } from '@nexgile/db'

/**
 * An id in the query of an address of Specs (`/specs/<project>/…`), never of another site's. More than the 36 characters
 * of a uuid are matched too, for one written with some of them twice.
 */
const LINKED = /(\/specs\/[A-Z0-9]{1,20}\/[^\s?()<>"]{0,300})(\?(?:[^\s()<>"#]{0,300}&)?)(thread|suggestion)=([0-9a-zA-Z-]{20,60})(?![0-9a-zA-Z-])(&?)/g
/** The most characters that may be missing, added or changed. Ids made in the same moment differ in some twenty. */
const MISTYPED = 6
/** The project's newest threads and suggestions that are looked through. */
const LOOKED_THROUGH = 5_000

/** The number of characters to add, take out or change between two ids; `enough` when it is at least that. */
function distance(a: string, b: string, enough: number): number {
  if (Math.abs(a.length - b.length) >= enough) return enough
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    if (Math.min(...next) >= enough) return enough
    row = next
  }
  return Math.min(row[b.length]!, enough)
}

/** The id the model must have read: `written` itself, the only one close to it, or null. */
export function meantId(written: string, known: readonly string[]): string | null {
  const id = written.toLowerCase()
  if (known.includes(id)) return id
  const close = known.map((k) => ({ k, d: distance(id, k, MISTYPED + 1) })).filter((c) => c.d <= MISTYPED).sort((a, b) => a.d - b.d)
  return close[0] && (close.length === 1 || close[0].d < close[1]!.d) ? close[0].k : null
}

/** `text` with each such link corrected, or without its query's id when there is nothing it can mean. */
export async function withLinksThatOpen(tx: OrgTx, projectId: string, text: string): Promise<string> {
  const kinds = new Set([...text.matchAll(LINKED)].map((m) => m[3]))
  if (kinds.size === 0) return text
  const ids = async (kind: string) => {
    const rows = kind === 'thread'
      ? await tx.named('specs.agent_chat.linked_threads')<{ id: string }>`
          select id from spec_comment_threads where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc limit ${LOOKED_THROUGH}`
      : await tx.named('specs.agent_chat.linked_suggestions')<{ id: string }>`
          select id from spec_suggestions where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc limit ${LOOKED_THROUGH}`
    return rows.map((r) => r.id)
  }
  const known = { thread: kinds.has('thread') ? await ids('thread') : [], suggestion: kinds.has('suggestion') ? await ids('suggestion') : [] }
  return text.replace(LINKED, (_, page: string, before: string, kind: 'thread' | 'suggestion', id: string, more: string) => {
    const meant = meantId(id, known[kind])
    // without the id, what is left of the query stays: "?" and "&" only when something follows them
    return page + (meant ? `${before}${kind}=${meant}${more}` : more ? before : before.slice(0, -1))
  })
}
