/** After the walk: everything that somebody wrote is there, once, and the tree of the features is a tree (WLK-4). */
import type { SQL } from 'bun'
import { SPEC_COLLAB_FIELD } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import type { Ledger, Typed } from './people.ts'

export interface Checked {
  /** Kept, as the answer said, and not there. */
  lost: string[]
  /** There more often than once. */
  doubled: string[]
  /** What is wrong with the tree. */
  tree: string[]
  /** Of typed lines that are not in their page: where they are. */
  gone: string[]
}

const MARK = /walk-[a-z]\d+-[0-9a-z]+/g

/** How often each mark stands in what people wrote. */
export function countMarks(texts: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const text of texts) for (const [mark] of text.matchAll(MARK)) counts.set(mark, (counts.get(mark) ?? 0) + 1)
  return counts
}

/** Words of the made-up pages, which no line of a log needs. */
const OF_A_PAGE = /The shop does this for customers|THE SYSTEM SHALL/

/** The lines of a log that hold what somebody wrote, the text of a page, or one of these secrets; each cut short, without the secret. */
export function tellsTooMuch(lines: Iterable<string>, secrets: readonly string[]): string[] {
  const found: string[] = []
  for (const line of lines) {
    const secret = secrets.find((one) => one !== '' && line.includes(one))
    if (secret === undefined && !OF_A_PAGE.test(line) && line.search(MARK) === -1) continue
    found.push((secret === undefined ? line : line.replaceAll(secret, '(a secret)')).slice(0, 300))
  }
  return found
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

/** How much of the line stands in the text: the longest beginning of it, in letters. */
export function beginningOf(line: string, text: string): number {
  let n = 0
  while (n < line.length && text.includes(line.slice(0, n + 1))) n++
  return n
}

/** Where a line that is not in its page is: in the document that people write in, or in no place at all. It says what to look at next. */
export async function whereIs(sql: SQL, { documentId, text, takenAt }: Typed): Promise<string> {
  const [page] = await sql<Array<{ markdown: string; updatedAt: Date }>>`select markdown, updated_at as "updatedAt" from spec_documents where id = ${documentId}`
  const [snapshot] = await sql<Array<{ upTo: string; state: Uint8Array; createdAt: Date }>>`
    select upto_update_id::text as "upTo", state, created_at as "createdAt" from spec_document_snapshots where document_id = ${documentId} order by upto_update_id desc limit 1`
  const updates = await sql<Array<{ update: Uint8Array; createdAt: Date }>>`
    select update, created_at as "createdAt" from spec_document_updates where document_id = ${documentId} and id > ${snapshot?.upTo ?? '0'} order by id`
  const doc = new Y.Doc()
  for (const one of [...(snapshot ? [snapshot.state] : []), ...updates.map((u) => u.update)]) Y.applyUpdate(doc, one)
  const live = doc.getXmlFragment(SPEC_COLLAB_FIELD).toString()
  const at = (when: Date | undefined) => when?.toISOString().slice(11, 23) ?? 'never'
  return `${text.split(' ')[0]} was taken at ${at(takenAt)}, ${text.length} letters: ${beginningOf(text, live)} of them are in the document, which was packed at ${at(snapshot?.createdAt)} and has ${updates.length} updates since (the last at ${at(updates.at(-1)?.createdAt)}); ${beginningOf(text, page?.markdown ?? '')} are in the page of ${at(page?.updatedAt)}`
}

export async function checkWritten(sql: SQL, orgIds: readonly string[], projectId: string, featureIds: readonly string[], ledger: Ledger): Promise<Checked> {
  const orgs = `{${orgIds.join(',')}}`
  const texts = {
    comment: (await sql<Array<{ text: string }>>`select body as text from spec_comments where org_id = any(${orgs}::uuid[]) and body like '%walk-%'`).map((one) => one.text),
    item: (await sql<Array<{ text: string }>>`select title as text from work_items where org_id = any(${orgs}::uuid[]) and title like '%walk-%'`).map((one) => one.text),
    question: (await sql<Array<{ text: string }>>`select text from spec_agent_chat_messages where org_id = any(${orgs}::uuid[]) and role = 'person' and text like '%walk-%'`).map((one) => one.text),
  }
  const out: Checked = { lost: [], doubled: [], tree: [], gone: [] }
  const counts = { comment: countMarks(texts.comment), item: countMarks(texts.item), question: countMarks(texts.question) }
  for (const { kind, mark, isKept } of ledger.written) {
    const n = counts[kind].get(mark) ?? 0
    if (isKept && n === 0) out.lost.push(`${kind} ${mark}`)
    if (n > 1) out.doubled.push(`${kind} ${mark}: ${n} times`)
  }
  const documents = [...new Set(ledger.typed.map((one) => one.documentId))]
  const pages = new Map(documents.length === 0 ? [] : (await sql<Array<{ id: string; markdown: string }>>`select id, markdown from spec_documents where id = any(${`{${documents.join(',')}}`}::uuid[])`).map((one) => [one.id, one.markdown]))
  for (const one of ledger.typed) {
    const { documentId, text, isKept } = one
    const n = (pages.get(documentId) ?? '').split(text).length - 1
    if (isKept && n === 0) {
      out.lost.push(`typed text of ${text.split(' ')[0]}`)
      out.gone.push(await whereIs(sql, one))
    }
    if (n > 1) out.doubled.push(`typed text of ${text.split(' ')[0]}: ${n} times`)
  }
  const rows = await sql<TreeRow[]>`select id, parent_id as "parentId", position from spec_documents where project_id = ${projectId} and kind = 'feature'`
  out.tree = treeProblems(rows, featureIds)
  return out
}
