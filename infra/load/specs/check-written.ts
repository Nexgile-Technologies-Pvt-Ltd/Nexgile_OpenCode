/** After the walk: everything that somebody wrote is there, once, and the tree of the features is a tree (WLK-4). */
import type { SQL } from 'bun'
import type { Ledger } from './people.ts'

export interface Checked {
  /** Kept, as the answer said, and not there. */
  lost: string[]
  /** There more often than once. */
  doubled: string[]
  /** What is wrong with the tree. */
  tree: string[]
}

const MARK = /walk-[a-z]\d+-[0-9a-z]+/g

/** How often each mark stands in what people wrote. */
export function countMarks(texts: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const text of texts) for (const [mark] of text.matchAll(MARK)) counts.set(mark, (counts.get(mark) ?? 0) + 1)
  return counts
}

export interface TreeRow {
  id: string
  parentId: string | null
  position: string | null
}
/** Nobody is gone, nobody stands below themselves, and two neighbours do not share a place. */
export function treeProblems(rows: readonly TreeRow[], expected: readonly string[], maxDepth = 5): string[] {
  const byId = new Map(rows.map((one) => [one.id, one]))
  const problems = expected.filter((id) => !byId.has(id)).map((id) => `${id} is gone`)
  const places = new Set<string>()
  for (const row of rows) {
    const place = `${row.parentId ?? 'top'} ${row.position}`
    if (places.has(place)) problems.push(`two features stand at one place below ${row.parentId ?? 'the top'}`)
    places.add(place)
    let level = 1
    for (let at = row.parentId; at !== null; at = byId.get(at)?.parentId ?? null) {
      if (!byId.has(at)) {
        problems.push(`the parent of ${row.id} is gone`)
        break
      }
      if (++level > maxDepth) {
        problems.push(`${row.id} stands deeper than ${maxDepth} levels, or below itself`)
        break
      }
    }
  }
  return problems
}

export async function checkWritten(sql: SQL, orgIds: readonly string[], projectId: string, featureIds: readonly string[], ledger: Ledger): Promise<Checked> {
  const orgs = `{${orgIds.join(',')}}`
  const texts = {
    comment: (await sql<Array<{ text: string }>>`select body as text from spec_comments where org_id = any(${orgs}::uuid[]) and body like '%walk-%'`).map((one) => one.text),
    item: (await sql<Array<{ text: string }>>`select title as text from work_items where org_id = any(${orgs}::uuid[]) and title like '%walk-%'`).map((one) => one.text),
    question: (await sql<Array<{ text: string }>>`select text from spec_agent_chat_messages where org_id = any(${orgs}::uuid[]) and role = 'person' and text like '%walk-%'`).map((one) => one.text),
  }
  const out: Checked = { lost: [], doubled: [], tree: [] }
  const counts = { comment: countMarks(texts.comment), item: countMarks(texts.item), question: countMarks(texts.question) }
  for (const { kind, mark, isKept } of ledger.written) {
    const n = counts[kind].get(mark) ?? 0
    if (isKept && n === 0) out.lost.push(`${kind} ${mark}`)
    if (n > 1) out.doubled.push(`${kind} ${mark}: ${n} times`)
  }
  const documents = [...new Set(ledger.typed.map((one) => one.documentId))]
  const pages = new Map(documents.length === 0 ? [] : (await sql<Array<{ id: string; markdown: string }>>`select id, markdown from spec_documents where id = any(${`{${documents.join(',')}}`}::uuid[])`).map((one) => [one.id, one.markdown]))
  for (const { documentId, text, isKept } of ledger.typed) {
    const n = (pages.get(documentId) ?? '').split(text).length - 1
    if (isKept && n === 0) out.lost.push(`typed text of ${text.split(' ')[0]}`)
    if (n > 1) out.doubled.push(`typed text of ${text.split(' ')[0]}: ${n} times`)
  }
  const rows = await sql<TreeRow[]>`select id, parent_id as "parentId", position from spec_documents where project_id = ${projectId} and kind = 'feature'`
  out.tree = treeProblems(rows, featureIds)
  return out
}
