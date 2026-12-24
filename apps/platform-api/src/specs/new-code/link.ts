/**
 * RPO-8: **Link to a document**: the code links that make a system design document cover a folder of new code, written at
 * the document's end as a suggestion of the person who asks. Whoever may edit the document has it accepted at once, so
 * the text shows who wrote it like any other edit; for a person who may only suggest it waits for somebody who may. It
 * waits in an approved document too: writing there takes the approval back, which nobody asked for here.
 *
 * A folder is one reference, `#[[folder:src/refunds]]`, with the repository's name in front when the document's links go
 * to another repository (RPO-1). Files at the root of a repository are named one by one, since no folder holds them.
 *
 * Where the same link waits in the document already, there is no second one: whoever may edit has that one accepted.
 */
import { CODE_REFERENCE_PATTERN, isRepositoryName, repositoryReference, repositoryReferenceOf } from '@nexgile/spec-model/code-reference'
import { NEW_CODE_LIMITS } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { projectRepositories, readProject, type ProjectLinks } from '../design-docs/coverage.ts'
import { documentRepositoryOf } from '../design-docs/store.ts'
import { createBlockSuggestion, decideSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { lockFolder, uncoveredNow, type StoredFolder } from './store.ts'

export interface CodeTarget {
  kind: 'file' | 'folder'
  path: string
}

/** What a document has to link so that the folder is covered. */
export function targetsOf(row: Pick<StoredFolder, 'folder' | 'files'>): CodeTarget[] {
  if (row.folder !== '') return [{ kind: 'folder', path: row.folder }]
  return row.files.slice(0, NEW_CODE_LIMITS.linkedFiles).map((path) => ({ kind: 'file', path }))
}

/** The references as Markdown; null when one of them could not be read back as it is. `repository`: the name to write in front. */
export function referencesOf(targets: readonly CodeTarget[], repository: string | null): string | null {
  if (targets.length === 0 || (repository !== null && !isRepositoryName(repository))) return null
  const out: string[] = []
  for (const { kind, path } of targets) {
    const text = repository === null ? `#[[${kind}:${path}]]` : repositoryReference(kind, repository, path)
    const [read] = text.matchAll(new RegExp(CODE_REFERENCE_PATTERN))
    const named = read ? repositoryReferenceOf(read[2]!) : null
    const back = !read || read[0] !== text ? null : repository === null ? (named ? null : read[2]!) : named && named.anchor === '' ? named.path : null
    if (back !== path) return null
    out.push(text)
  }
  return out.join(', ')
}

const refused = (reason: 'nothing_new' | 'not_linkable', message: string) => new ApiError('conflict', message, { details: { reason } })

interface Prepared {
  row: StoredFolder
  targets: CodeTarget[]
  text: string
  /** Whether the text goes in at once. */
  accept: boolean
  /** The suggestion of this very text that waits in the document already. */
  waiting: string | null
}

async function prepare(tx: OrgTx, userId: string, projectId: string, folderId: string, documentId: string): Promise<Prepared> {
  const stored = await lockFolder(tx, projectId, folderId)
  if (!stored || stored.leftOut) throw new ApiError('not_found', 'This folder is no longer on the list.')
  const [row] = uncoveredNow([stored], await readProject(tx, projectId))
  if (!row) throw refused('nothing_new', 'The documents link all of this folder by now.')
  const [doc] = await tx.named('specs.new_code.document')<{ approved: boolean }>`
    select lock is not distinct from 'approved' as approved from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${documentId} and kind = 'system_design' and deleted_at is null`
  const goesTo = doc ? await documentRepositoryOf(tx, documentId) : null
  if (!doc || !goesTo) throw new ApiError('not_found', 'The project has no such system design document.')
  const repository = (await projectRepositories(tx, projectId)).find((r) => r.id === row.repositoryId)
  if (!repository) throw new ApiError('not_found', 'This folder is no longer on the list.')
  const targets = targetsOf(row)
  const text = referencesOf(targets, goesTo.repositoryId === row.repositoryId ? null : repository.fullName)
  if (text === null) throw refused('not_linkable', 'The name of this folder cannot be written as a link. Link it from the document by hand.')
  const project = await findLiveProject(tx, projectId)
  const mayEdit = project !== null && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')
  const [waiting] = await tx.named('specs.new_code.waiting')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' and kind = 'insert' and after_text = ${text} and not truncated order by created_at, id limit 1`
  return { row, targets, text, accept: mayEdit && !doc.approved, waiting: waiting?.id ?? null }
}

export interface LinkedFolder {
  result: 'linked' | 'suggested'
  suggestionId: string
  /** The links as they will be stored, for an answer that comes before that. */
  links: ProjectLinks['links']
  repositoryId: string
}

/** Writes the links into the document (see the file comment). */
export async function linkFolder(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, input: { projectId: string; folderId: string; documentId: string }): Promise<LinkedFolder> {
  const { row, targets, text, accept, waiting } = await env.db.withOrg(orgId, (tx) => prepare(tx, actor.userId, input.projectId, input.folderId, input.documentId), { userId: actor.userId, name: 'specs.new_code.link' })
  const suggested = (suggestionId: string): LinkedFolder => ({ result: 'suggested', suggestionId, links: [], repositoryId: row.repositoryId })
  const linked = (suggestionId: string): LinkedFolder => ({ ...suggested(suggestionId), result: 'linked', links: targets.map((t) => ({ documentId: input.documentId, targetPath: t.path, repositoryId: row.repositoryId })) })
  if (waiting !== null) {
    if (!accept) return suggested(waiting)
    try {
      await decideSuggestion(env, actor, orgId, waiting, 'accept')
      return linked(waiting)
    } catch (err) {
      // decided or taken out of the text meanwhile: the link is written anew
      if (!(err instanceof ApiError)) throw err
    }
  }
  const made = await createBlockSuggestion(env, actor, orgId, input.documentId, { place: (doc) => ({ from: doc.content.size, to: doc.content.size, markdown: text }) })
  if ('skipped' in made) throw refused('not_linkable', 'The links could not be written at the end of the document. Link the folder from the document by hand.')
  if (!accept) return suggested(made.row.id)
  try {
    await decideSuggestion(env, actor, orgId, made.row.id, 'accept')
  } catch (err) {
    // approved meanwhile
    if (err instanceof ApiError && err.code === 'document_locked') return suggested(made.row.id)
    throw err
  }
  return linked(made.row.id)
}
