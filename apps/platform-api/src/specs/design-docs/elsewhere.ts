/**
 * RPO-1 step 8: **Check links that are missing here in the other repositories**, on the project's Design page. Links
 * written before a project had a second repository point into the document's own one, also when the code they mean is
 * (or moved) in another. Nothing changes them by itself: a person who may suggest presses the button, and for each link
 * of the project's documents whose path is not on the default branch of the document's own repository:
 *
 * - the path is on the default branch of exactly one other connected repository: the link becomes a suggestion that
 *   names it, `#[[file:owner/name//src/orders.ts]]` (a relative link cannot say another repository), which people accept
 *   or reject like any other;
 * - it is in more than one: only counted, since nothing says which is meant;
 * - it is in none: only counted.
 *
 * Looked up are the links of the project's own documents (system designs, feature, product and steering documents); at
 * most `ELSEWHERE_LIMITS.documents` of them get suggestions in one press, the oldest checked first. A feature design's
 * documents are left out: the files such a design adds are missing on purpose. A document whose suggestions of an
 * earlier press still wait for a review gets no second ones. A link that is missing for its line anchor (its file is
 * there) is left alone.
 *
 * The suggestions are the `agent` source's (shown as the spec agent), made for the person who pressed, with
 * `links:elsewhere` as their reference. The trees are the link checks' (tree-cache.ts): one read for each repository
 * and commit. A repository GitHub cannot read is named in the answer beside what the others said.
 *
 * Logs: `specs.links.elsewhere` with counts; never a path.
 */
import path from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { ELSEWHERE_LIMITS, type LinksElsewhere, type MissingHere, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { codeReferenceTarget, repositoryReference } from '@nexgile/spec-model/code-reference'
import { atMost } from '../at-most.ts'
import { SpecsForbidden, SpecsNotFound, type SpecsCheck } from '../authz.ts'
import { freeSuggestionId } from '../made-suggestion-ids.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import type { SuggestionActor, SuggestionsEnv } from '../suggestions.ts'
import { coverageErrorOf, hostIn, projectRepositories, TREES_AT_ONCE, unreadable, type CoverageEnv } from './coverage.ts'
import { defaultBranchTree } from './link-check.ts'
import { code, OWN_REPOSITORY, pathIn, rewriteLinks, suggestRewrite, unescape, type LinkRewriter } from './moved-links.ts'
import { documentRepositorySql } from './link-repository.ts'
import { documentFileOf } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

const SOURCE_REF = 'links:elsewhere'
const SOURCE_KEY = `agent:${SOURCE_REF}`

/** Where a path was found: the repository's name, and whether it is a file or a folder there. */
export interface FoundIn {
  repository: string
  kind: 'file' | 'folder'
}

/**
 * What stands between the backticks of code: as many are taken from the end as from the start. They are counted, because the expression that
 * asks for the same number at both ends holds the server for seconds on a line of some thousand backticks.
 */
export function insideBackticks(label: string): string {
  const most = Math.floor(label.length / 2)
  let count = 0
  while (count < most && label[count] === '`' && label[label.length - 1 - count] === '`') count++
  return label.slice(count, label.length - count)
}

/** The text of a link that only spells its path: the reference takes its place. Any other text stays before it. */
function spellsPath(label: string, target: string, href: string): boolean {
  const said = unescape(insideBackticks(label)).trim().replace(/\/$/, '')
  return [target, `/${target}`, path.posix.basename(target), href.replace(/[?#].*$/, '').replace(/\/$/, '')].includes(said)
}

/** The rewriter of links into the document's own repository whose paths are `found` in another one. */
export function elsewhereRewriter(documentPath: string, found: ReadonlyMap<string, FoundIn>): LinkRewriter {
  const at = (href: string, referencePath: string | null) => {
    const target = pathIn(OWN_REPOSITORY, { href, referencePath }, documentPath)
    const where = target ? found.get(target) : undefined
    // a backtick or a backslash would be read as Markdown's inside a reference: such a link is left to a person
    return target && where && !/[`\\]/.test(target) ? { target, where } : null
  }
  return {
    link({ label, href }) {
      const link = at(href.trim(), null)
      if (!link) return null
      const lines = link.where.kind === 'file' ? (/#L\d{1,9}(?:-L\d{1,9})?$/.exec(href.trim())?.[0] ?? '') : ''
      const reference = repositoryReference(link.where.kind, link.where.repository, link.target, lines)
      return { text: label.trim() === '' || spellsPath(label, link.target, href.trim()) ? reference : `${label} (${reference})`, path: link.target }
    },
    reference({ whole, target }) {
      const link = at(whole, target.trim())
      const lines = link?.where.kind === 'file' ? codeReferenceTarget(target).anchor : ''
      return link ? { text: repositoryReference(link.where.kind, link.where.repository, link.target, lines), path: link.target } : null
    },
  }
}

/**
 * How many links of the project's documents are missing in the document's own repository, and in how many documents:
 * what the Design page's note counts; `readable`: the hosts whose files are read here now. Null when the project has no second repository, or no such link. A document whose
 * suggestions of an earlier press are pending is not counted, nor is one that describes a release (RPO-10), nor a skill: a
 * path in its text is an example, and the Design page does not show it.
 */
export async function missingHere(tx: OrgTx, projectId: string, readable: readonly SpecsRepositoryProvider[]): Promise<MissingHere | null> {
  const [row] = await tx.named('specs.design_docs.elsewhere.count')<{ repositories: number; links: number; documents: number }>`
    select (select count(*) from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
            where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null
              and r.provider = any(${`{${readable.join(',')}}`}::text[]))::int as repositories,
           count(*)::int as links, count(distinct l.document_id)::int as documents
    from spec_document_links l join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'code' and l.status = 'missing' and l.link_repository is null and l.target_path is not null
      and d.spec_id is null and d.kind <> 'skill' and d.deleted_at is null and d.code_release_id is null and d.retired_at is null
      and not exists (select 1 from spec_suggestions g where g.org_id = l.org_id and g.document_id = l.document_id and g.status = 'pending' and g.source_key = ${SOURCE_KEY})`
  return row && row.repositories > 1 && row.links > 0 ? { links: row.links, documents: row.documents } : null
}

interface MissingOf {
  documentId: string
  kind: SpecDocumentKind
  /** The connection of the document's own repository. */
  repositoryId: string | null
  paths: string[]
  /** Its suggestions of an earlier press are pending. */
  waiting: boolean
}

/** The missing paths of each of the project's documents, the oldest checked first. */
const missingByDocument = (tx: OrgTx, projectId: string): Promise<MissingOf[]> =>
  tx.named('specs.design_docs.elsewhere.documents')<MissingOf>`
    select d.id as "documentId", d.kind, ${documentRepositorySql(tx)} as "repositoryId", jsonb_agg(distinct l.target_path) as paths,
           exists (select 1 from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending' and g.source_key = ${SOURCE_KEY}) as waiting
    from spec_document_links l join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'code' and l.status = 'missing' and l.link_repository is null and l.target_path is not null
      and d.spec_id is null and d.kind <> 'skill' and d.deleted_at is null and d.code_release_id is null and d.retired_at is null
    group by d.org_id, d.id
    order by min(l.checked_at) nulls first, d.id`

/** A document's text and the path its links are relative to; null when it is gone, another press just wrote to it, or the person may not suggest in it. */
async function documentToSuggest(tx: OrgTx, check: SpecsCheck, input: { projectId: string; documentId: string; userId: string }): Promise<{ markdown: string; path: string } | null> {
  const { projectId, documentId, userId } = input
  try {
    await check(tx, { userId, source: 'agent' }, 'document.suggest', { projectId, documentId })
  } catch (err) {
    if (err instanceof SpecsForbidden || err instanceof SpecsNotFound) return null
    throw err
  }
  const [doc] = await tx.named('specs.design_docs.elsewhere.document')<{ markdown: string }>`
    select d.markdown from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null
      and not exists (select 1 from spec_suggestions g where g.org_id = d.org_id and g.document_id = d.id and g.status = 'pending' and g.source_key = ${SOURCE_KEY})`
  return doc ? { markdown: doc.markdown, path: (await documentFileOf(tx, documentId)) ?? `${DEFAULT_STEERING_ROOT}/${documentId}.md` } : null
}

export interface ElsewhereEnv extends CoverageEnv {
  suggestions: SuggestionsEnv
  check: SpecsCheck
}

/** Looks up the project's missing links in its other repositories and suggests the ones it finds (see the file comment). */
export async function checkElsewhere(env: ElsewhereEnv, input: { orgId: string; projectId: string; userId: string }): Promise<LinksElsewhere> {
  const { orgId, projectId, userId } = input
  const { repositories, rows } = await env.db.withOrg(orgId, async (tx) => ({ repositories: await projectRepositories(tx, projectId), rows: await missingByDocument(tx, projectId) }), {
    name: 'specs.design_docs.elsewhere.read',
  })
  const documents = rows.filter((r) => !r.waiting)
  const out: LinksElsewhere = { suggestions: 0, documents: 0, found: 0, several: 0, nowhere: 0, waiting: rows.length - documents.length, more: false, notRead: [] }
  if (documents.length === 0 || repositories.filter((r) => !r.removed).length < 2) return out

  // of each repository only what it has of the paths is kept: there can be 200 of them, with 100,000 files each
  const asked = new Set(documents.flatMap((d) => d.paths))
  const places = new Map<string, Map<string, 'file' | 'folder'>>()
  const slot = atMost(TREES_AT_ONCE)
  await Promise.all(
    repositories.map((repo: ConnectedRepository) => slot(async () => {
      const unread = (error: LinksElsewhere['notRead'][number]['error']) => out.notRead.push({ fullName: repo.fullName, ...hostIn(repo), error })
      const why = unreadable(env, orgId, repo)
      if (why) return void unread(why)
      try {
        const tree = await defaultBranchTree(env, env.host(orgId, repo), { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo, { cachedHead: true })
        const here = new Map<string, 'file' | 'folder'>()
        for (const p of asked) if (tree.files.has(p) || tree.folders.has(p)) here.set(p, tree.files.has(p) ? 'file' : 'folder')
        places.set(repo.id, here)
      } catch (err) {
        const f = coverageErrorOf(err, env.now())
        env.logger.warn('A repository could not be read for the links that are missing elsewhere', { event: 'specs.links.elsewhere_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
        unread(f.error)
      }
    })),
  )
  out.notRead.sort((a, b) => compareNames(a.fullName, b.fullName))

  const has = (repositoryId: string, p: string): 'file' | 'folder' | null => places.get(repositoryId)?.get(p) ?? null
  const actor: SuggestionActor = { userId, source: 'agent', sourceRef: SOURCE_REF }
  let tried = 0
  for (const doc of documents) {
    const found = new Map<string, FoundIn>()
    for (const p of doc.paths) {
      // its file is there: the link is missing for its lines, or the push that brought it back is not checked yet
      if (doc.repositoryId && has(doc.repositoryId, p)) continue
      const inOthers = repositories.flatMap((r) => {
        const kind = r.id === doc.repositoryId ? null : has(r.id, p)
        // a fork has the files of its base (RPO-15), so it counts only for a file of its own; not when the base is not read
        const own = !r.forkOf || (places.has(r.forkOf) && !has(r.forkOf, p))
        return kind && own ? [{ repository: r.fullName, kind }] : []
      })
      if (inOthers.length === 1) found.set(p, inOthers[0]!)
      if (inOthers.length === 0) out.nowhere++
      else if (inOthers.length === 1) out.found++
      else out.several++
    }
    if (found.size === 0) continue
    if (tried === ELSEWHERE_LIMITS.documents) {
      out.more = true
      continue
    }
    const { documentId, kind } = doc
    const text = await env.db.withOrg(orgId, (tx) => documentToSuggest(tx, env.check, { projectId, documentId, userId }), { name: 'specs.design_docs.elsewhere.document' })
    if (!text) continue
    tried++
    const rewrite = rewriteLinks(text.markdown, kind, elsewhereRewriter(text.path, found))
    // two people press at the same moment: what both would suggest has one id, and is written once
    const idOf = async ({ from, markdown }: { from: number; markdown: string }) => {
      const free = await freeSuggestionId(env.db, { orgId, userId }, [SOURCE_KEY, documentId, from, markdown], true)
      return typeof free === 'string' ? null : free.id
    }
    const made = await suggestRewrite(env, actor, { orgId, documentId, kind, markdown: text.markdown }, rewrite, (paths) => noteOf(paths, found), undefined, idOf)
    out.suggestions += made
    if (made > 0) out.documents++
  }
  env.logger.info('The links that are missing in their own repository were looked up in the others', {
    event: 'specs.links.elsewhere',
    org_id: orgId,
    project_id: projectId,
    documents: documents.length,
    found: out.found,
    several: out.several,
    nowhere: out.nowhere,
    suggestions: out.suggestions,
  })
  return out
}

/** The note of a suggestion: each path and the repository it is in. */
function noteOf(paths: ReadonlySet<string>, found: ReadonlyMap<string, FoundIn>): string {
  const lines = [...paths].map((p) => `${code(p)} is in ${code(found.get(p)?.repository ?? '')}`)
  const note = `Not on the default branch of this document's repository, but in another one of the project: ${lines.join(', ')}.`
  return note.length > ELSEWHERE_LIMITS.noteChars ? `${note.slice(0, ELSEWHERE_LIMITS.noteChars - 1)}…` : note
}
