/**
 * SPC-06 step 2: where the authors of a version are collected (the queries themselves run in
 * `versions.integration.ts`). Compaction collects the authors of the updates it folds before it deletes them, and a
 * version write collects them, copies them into the new version and only then empties the document's lists, all in
 * the transaction that holds the document's row; materialization does not collect them (it may run before the
 * updates it shows are stored).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const collab = join(import.meta.dir, '../../collab')
const source = (file: string) => readFileSync(join(collab, file), 'utf8')
/** The body of an exported function: from its declaration to the next top-level declaration. */
function body(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = text.slice(start + 1).search(/\n(export |async function |function |const |class )/)
  return end < 0 ? text.slice(start) : text.slice(start, start + 1 + end)
}
const order = (text: string, ...parts: string[]) => {
  const at = parts.map((p) => text.indexOf(p))
  expect(at.every((i) => i >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
}

describe('authors of versions', () => {
  test('compaction collects the authors of the updates it folds, up to the last one, before deleting them', () => {
    const compact = body(source('persistence.ts'), 'compactDocument')
    order(compact, 'for no key update', 'collectAuthorsInTx(tx, documentId, upto)', 'delete from spec_document_updates')
  })

  test('a version write locks the row, collects, writes the version with the lists, then empties them', () => {
    const write = body(source('versions.ts'), 'writeDocumentVersion')
    order(write, 'for no key update', 'collectAuthorsInTx(tx, documentId)', 'insert into spec_document_versions', 'resetAuthorsInTx(tx, documentId)')
    expect(write).toContain('authors_since_version')
  })

  test('materialization does not collect authors', () => {
    expect(source('materialize.ts')).not.toContain('collectAuthorsInTx')
  })

  test('the lists only ever take people and server-change kinds, sorted and without repeats', () => {
    const authors = source('authors.ts')
    expect(authors).toContain('select distinct a from unnest(s.authors_since_version ||')
    expect(authors).toContain("case when u.source = 'server' then u.source_ref->>'kind' end")
    expect(authors).toContain('u.id > d.authors_upto_update_id')
  })
})
