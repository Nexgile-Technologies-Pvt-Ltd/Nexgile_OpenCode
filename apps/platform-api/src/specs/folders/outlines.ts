/**
 * PGE-4: the parts of documents (`@nexgile/spec-model/document-parts`), kept by the digest of the text and its kind, so that a tree
 * that is read again and again parses each text once. A text with the same digest has the same parts, whoever wrote it; the parts
 * of a document go only to somebody whose own question to the database answered that document.
 */
import type { Db } from '@nexgile/db'
import { documentPartsOf, type DocumentParts } from '@nexgile/spec-model/document-parts'
import { hasParts, readTexts, type KindWithParts, type TreeDocumentRow } from './spec-tree-store.ts'

/** Characters of text that are kept: the requirements of some thousand documents. */
const KEPT_CHARS = 48_000_000
/** What a document takes besides its text. */
const EACH_CHARS = 500
/** Projects of which it is known what was kept. */
const PROJECTS = 500
/** Milliseconds of parsing before others get their turn. */
const TURN_MS = 10

const keyOf = (kind: string, sha: string) => `${kind}:${sha}`
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

class Outlines {
  /** The one that was used last stands last. */
  private readonly kept = new Map<string, DocumentParts>()
  private chars = 0
  /** The digests that the project's documents had when somebody last read them, by the document's id. */
  private readonly ofProject = new Map<string, ReadonlyMap<string, string>>()

  get(kind: string, sha: string): DocumentParts | undefined {
    const key = keyOf(kind, sha)
    const parts = this.kept.get(key)
    if (parts) {
      this.kept.delete(key)
      this.kept.set(key, parts)
    }
    return parts
  }

  add(kind: KindWithParts, sha: string, markdown: string): DocumentParts {
    const parts = documentPartsOf(markdown, kind)
    const key = keyOf(kind, sha)
    if (!this.kept.has(key)) this.chars += parts.size + EACH_CHARS
    this.kept.set(key, parts)
    for (const oldest of this.kept.keys()) {
      if (this.chars <= KEPT_CHARS || oldest === key) break
      this.throwOut(oldest)
    }
    return parts
  }

  private throwOut(key: string): void {
    const parts = this.kept.get(key)
    if (!parts) return
    this.kept.delete(key)
    this.chars -= parts.size + EACH_CHARS
  }

  /** Whether it is known what this project's documents were when somebody read them. */
  knows(projectId: string): boolean {
    return this.ofProject.has(projectId)
  }

  /** Nobody asks for the text that a document had before: where people write all day, those would fill the room that is there for others. */
  remember(projectId: string, keys: ReadonlyMap<string, string>): void {
    const before = this.ofProject.get(projectId)
    for (const [id, key] of keys) {
      const old = before?.get(id)
      if (old !== undefined && old !== key) this.throwOut(old)
    }
    this.ofProject.delete(projectId)
    this.ofProject.set(projectId, keys)
    if (this.ofProject.size > PROJECTS) this.ofProject.delete(this.ofProject.keys().next().value!)
  }

  /** Tests only: as after a start of the process. */
  forget(): void {
    this.kept.clear()
    this.ofProject.clear()
    this.chars = 0
  }
}

export const outlines = new Outlines()

/**
 * The parts of these documents, by the document's id. `rows` come from `readTree`, whose transaction is over: parsing holds no
 * connection. A text that did not come along, because there was no room for it or because it was thrown out since, is read now.
 */
export async function partsOf(db: Pick<Db, 'withOrg'>, reader: { orgId: string; userId: string }, projectId: string, rows: readonly TreeDocumentRow[]): Promise<Map<string, DocumentParts>> {
  const found = new Map<string, DocumentParts>()
  let since = performance.now()
  const parse = async (kind: KindWithParts, sha: string, markdown: string) => {
    if (performance.now() - since > TURN_MS) {
      await breathe()
      since = performance.now()
    }
    return outlines.get(kind, sha) ?? outlines.add(kind, sha, markdown)
  }
  const missing = new Map<string, KindWithParts>()
  let isNews = false
  for (const { id, kind, sha, markdown, parts: kept } of rows) {
    if (!hasParts(kind)) continue
    const parts = kept ?? (markdown === null ? undefined : await parse(kind, sha, markdown))
    if (parts) found.set(id, parts)
    else missing.set(id, kind)
    isNews ||= !kept
  }
  while (missing.size > 0) {
    const texts = await db.withOrg(reader.orgId, (tx) => readTexts(tx, [...missing.keys()]), { userId: reader.userId, name: 'specs.contents.tree.texts' })
    // the others were deleted since
    if (texts.length === 0) break
    for (const { id, sha, markdown } of texts) {
      found.set(id, await parse(missing.get(id)!, sha, markdown))
      missing.delete(id)
    }
  }
  // only a text that is new here can have taken the place of another
  if (isNews || !outlines.knows(projectId)) outlines.remember(projectId, new Map(rows.flatMap(({ id, kind, sha }) => (hasParts(kind) ? [[id, keyOf(kind, sha)] as const] : []))))
  return found
}
