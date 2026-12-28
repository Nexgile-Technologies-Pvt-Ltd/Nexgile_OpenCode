/** OLD-2 (#1947): stores what pieces of a repository's code are, for the tests of what others do with it. */
import type { OrgTx } from '@nexgile/db'
import type { CodeSortKind } from '@nexgile/platform-client'
import { newPieces, withLook } from '../pieces.ts'
import { insertRepositories, insertSort, writeFiles, writePieces } from '../store.ts'

const COMMIT = 'c0de'.repeat(10)

/** The files by path, each a COBOL program whose paragraphs are the keys: ten lines apart, the first at line 5. `null`: nobody was asked yet; `person`: the agents do not agree. */
export async function saysSorted(tx: OrgTx, of: { projectId: string; connectionId: string; userId: string; at: Date }, files: Readonly<Record<string, Readonly<Record<string, CodeSortKind | 'person' | null>>>>): Promise<string> {
  const id = Bun.randomUUIDv7()
  await insertSort(tx, { id, projectId: of.projectId, createdBy: of.userId, at: of.at })
  const [repository] = await insertRepositories(tx, { id, projectId: of.projectId }, [of.connectionId], of.at)
  for (const [path, paragraphs] of Object.entries(files)) {
    const file = { id: Bun.randomUUIDv7(), path, blobSha: COMMIT, commitSha: COMMIT, reason: null, language: 'COBOL', unit: 'program' as const, codeLines: 8 * Object.keys(paragraphs).length }
    await writeFiles(tx, { id: repository!, projectId: of.projectId }, [file], of.at)
    const [any] = newPieces(file, repository!, 'export const one = 1\n')
    const pieces = Object.entries(paragraphs).map(([name, kind], i) => {
      const piece = { ...any!, id: Bun.randomUUIDv7(), ordinal: i + 1, unit: 'paragraph', name, lineFrom: 5 + i * 10, lineTo: 12 + i * 10 }
      if (kind === null) return piece
      const [a, b, c] = kind === 'person' ? (['business', 'technical', 'mixed'] as const) : [kind, kind, null]
      const two = withLook(withLook(piece, 1, { kind: a, why: 'Why.', sure: true }), 2, { kind: b, why: 'Why.', sure: true })
      return c ? withLook(two, 3, { kind: c, why: 'Why.', sure: false }) : two
    })
    await writePieces(tx, { sortId: id, projectId: of.projectId }, pieces, of.at)
  }
  return id
}
