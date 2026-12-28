/**
 * DFT-2: where the words that a check or the agent quotes from a document stand, and what the document's own file in the
 * repository says.
 *
 * - `passageOf`: a quote must stand in the document, in one criterion, requirement or part of it. What is written down are the
 *   document's words.
 * - `changedInRepository`: a pull request may change the code **and** the document, in the file that an export wrote
 *   (`.nexgile/specs/<spec>/requirements.md`). Nexgile's document says the old thing until somebody imports the file, and there
 *   is nothing to decide: `agreesInRepository` tells such a finding from a difference.
 *
 * The quotes and the words of a file are never logged.
 */
import { followRememberedAnchors, resolveSourceAnchor, sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'
import { placeOfQuote, sidesAgree } from '@nexgile/spec-model/differences'
import { wordsOf } from '@nexgile/spec-model/source-anchors'
import { CODE_FILE_MAX_BYTES, codeRepositories } from '../../specs/rule-evidence/check.ts'
import { gitBlobSha } from '../../specs/repo-sync/git-host.ts'
import { before } from './check-code.ts'
import type { DifferencesEnv } from './env.ts'
import { passageAfter } from './follow-text.ts'
import type { FoundCode, FoundPassage } from './record.ts'
import { sideOfDocument, textSide } from './words.ts'

/** A passage as it is named: its words, or for a document that says nothing about it the place where it should. */
export interface NamedPassage {
  quote?: string | undefined
  /** The criterion (AC-002.2), requirement or heading; it decides between several places that have the words. */
  place?: string | undefined
  value?: string | undefined
}
export interface PassageProblem {
  code: 'anchor_not_found' | 'anchor_ambiguous'
  says: string
}
export interface ReadDocument {
  id: string
  kind: string
  markdown: string
}

export const quoted = (names: readonly string[]): string => names.slice(0, 5).map((n) => `"${n.slice(0, 80)}"`).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '')
const nameOf = (a: SourceAnchor) => (a.kind === 'heading' ? a.text : a.id)

/** Where a passage stands, or what is wrong with it. */
export function passageOf(doc: ReadDocument, given: NamedPassage): FoundPassage | PassageProblem {
  const anchors = sourceAnchorsOf(doc.markdown, doc.kind)
  const value = given.value ?? null
  if (given.quote === undefined) {
    const place = resolveSourceAnchor(given.place!, anchors)
    if (!place) return { code: 'anchor_not_found', says: `the document has no criterion, requirement or heading ${quoted([given.place!])}` }
    return { documentId: doc.id, anchor: place.id, says: null, value: null, read: doc.markdown }
  }
  const at = placeOfQuote(doc.markdown, anchors, given.quote, given.place)
  if (at.is === 'one') return { documentId: doc.id, anchor: at.anchor.id, says: given.quote, value, read: doc.markdown }
  if (at.is === 'several') return { code: 'anchor_ambiguous', says: `the quote stands in more than one place: name one of them as place (${quoted(at.anchors.map(nameOf))})` }
  // words that stand under nothing have no place that could be found again
  const isThere = ` ${wordsOf(doc.markdown).join(' ')} `.includes(` ${wordsOf(given.quote).join(' ')} `)
  return isThere
    ? { code: 'anchor_not_found', says: 'the quote stands above the first heading: quote a sentence of a requirement, a criterion or a part with a heading' }
    : { code: 'anchor_not_found', says: 'the quote is not in the document: read it again and copy the sentence exactly' }
}

// ---- the document's file in the repository ----

/** By document: the text of its file in the repository, when that was changed there and not imported yet. */
export type RepositoryTexts = ReadonlyMap<string, string>

/** Reads the files of these documents at a commit. What the host does not say, or not `withinMs`, counts as not changed. */
export async function changedInRepository(env: DifferencesEnv, orgId: string, projectId: string, documentIds: readonly string[], at: { repositoryId: string; commit: string }, opts: { withinMs?: number } = {}): Promise<RepositoryTexts> {
  const until = performance.now() + (opts.withinMs ?? Infinity)
  const out = new Map<string, string>()
  if (documentIds.length === 0) return out
  const { repo, states } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const found = (await codeRepositories(tx, projectId)).find((r) => r.gitRepositoryId === at.repositoryId)
      return {
        repo: found,
        states: found
          ? await tx.named('drift.differences.files_of_documents')<{ documentId: string; path: string; blobSha: string }>`
              select document_id as "documentId", path, base_blob_sha as "blobSha" from spec_sync_states where org_id = ${tx.orgId} and repository_id = ${found.id}
                and document_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: [...new Set(documentIds)] }}::jsonb) -> 'v') as v))`
          : [],
      }
    },
    { name: 'drift.differences.files_of_documents' },
  )
  if (!repo || repo.silent || states.length === 0) return out
  try {
    const host = env.host(orgId, repo)
    for (const s of states) {
      const file = await before(until, host.readFileAt({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, at.commit, s.path, CODE_FILE_MAX_BYTES))
      if (file?.bytes && gitBlobSha(file.bytes) !== s.blobSha) out.set(s.documentId, new TextDecoder().decode(file.bytes))
    }
  } catch (err) {
    env.logger.warn('The files of documents could not be read to check a difference', { event: 'drift.differences.files_unread', org_id: orgId, repository_id: repo.gitRepositoryId, error: err instanceof Error ? err.name : 'unknown' })
  }
  return out
}

/**
 * Whether the documents say the same as the code once the files that were changed in the repository are imported: then somebody
 * changed both sides together. False too when that cannot be told of a sentence that was not changed there.
 */
export function agreesInRepository(texts: RepositoryTexts, documents: ReadonlyMap<string, ReadDocument>, difference: { passages: readonly FoundPassage[]; code: readonly FoundCode[] }): boolean {
  let isChanged = false
  const sides = difference.passages.map((p) => {
    const doc = documents.get(p.documentId)
    const there = texts.get(p.documentId)
    const side = { ...textSide(p.says ?? null, p.value), goneAt: null as Date | null }
    if (!doc || there === undefined || side.says === null) return side
    const [before, after] = [sourceAnchorsOf(doc.markdown, doc.kind), sourceAnchorsOf(there, doc.kind)]
    const anchor = resolveSourceAnchor(p.anchor, before)
    if (!anchor) return side
    const [to] = followRememberedAnchors([{ anchor: anchor.id, text: anchor.text, gone: false }], before, after)
    const next = passageAfter({ kind: sideOfDocument(doc.kind), anchor: anchor.id, anchorText: anchor.text, ...side }, to!, after.find((a) => a.id === to!.anchor), there, new Date(0))
    isChanged ||= next.says !== side.says || next.goneAt !== null
    return next
  })
  if (!isChanged) return false
  const said = [...sides.filter((s) => s.goneAt === null), ...difference.code.map((c) => ({ says: c.code, value: c.value ?? null }))]
  // a sentence that was rewritten to something else than a number: the import shows it to a person
  return said.length < 2 || sidesAgree(said) !== false
}
