/**
 * BRN-3 step 3: when a push makes a document's code links `missing` because Git moved or deleted their files, the
 * link check (link-check.ts) follows it up on the document, as the spec agent:
 *
 * - **What changed.** The links that were `ok` at an earlier commit and are `missing` at the default branch head
 *   because their path is not in its tree (not a line anchor past a file's end) are looked up in the host's
 *   comparison of the two commits (GitHub's compare, `GitHostClient.compareCommits`; one call per earlier commit,
 *   kept per instance: the documents a push re-checks share it). A file Git reports `renamed` whose new path is in the head's tree has moved; so has a
 *   folder whose renamed files all went to one folder of the tree. A file reported `removed`, or a folder whose files
 *   were only removed, was deleted. Anything else (the comparison does not list it, GitHub's 300-file cap, renames
 *   to several folders, a commit a force push took away) is left alone: the link just stays `missing`.
 * - **Moved: a suggestion.** The document's links and `#[[file:…]]` / `#[[folder:…]]` references to a moved path
 *   are rewritten to the new path (a relative link stays relative to the document's file, a `/` link stays rooted;
 *   the line anchor, query and angle brackets are kept, and link text that spelled the old path or its name spells
 *   the new one; never inside code, front matter or raw HTML), and each changed block becomes a whole-block
 *   suggestion (SAG-01's `planSuggestions`, placed on the live document with `placeHunk`) with a note naming the old
 *   and new paths and the two commits.
 * - **Deleted: a comment.** Each deleted path gets one comment thread on the link's text (with the text around it
 *   when the text occurs more than once; on the document when neither finds it), naming the path, the default
 *   branch, the commit where the link was last found and the commit where the file is gone. At most
 *   `MAX_DELETION_COMMENTS` per document and check.
 * - **Who.** The suggestions and comments are the `agent` source's (shown as the spec agent), with `links:<commit>`
 *   as its reference and the head commit as `headSha`, acting for the person who connected the repository to the
 *   project, else the project's creator: the first of them who may still suggest and comment on the document
 *   (`document.suggest`, `document.comment`). With neither, or with `specs.agent_drafting` off for that person,
 *   nothing is written (logged `specs.links.follow_skipped`). Comments are not counted in the person's 30 a minute.
 * - **Which repository (RPO-1).** Each repository of a document is followed up on its own (link-check.ts calls once per
 *   repository): only the links that point into it are looked at, rewritten and commented (`LinkScope`), so a link to
 *   the same path of another repository stays as it is. A link that names its repository keeps the name
 *   (`#[[file:owner/name//new/path.ts]]`), and the note or comment about it names the repository too.
 * - **Moved again, or back.** A pending suggestion of an earlier push names its moved paths (`movedPaths`). Once one of its new
 *   paths is not in the head's tree any more, or an old one is there again, accepting it would break a link: it is
 *   withdrawn for the person it was made for, and a link whose old path is still gone is followed up again, from the commit
 *   where that path was last found. So the document has one suggestion for a link, to where the file is now.
 * - **Once.** A document gets the suggestions of one head commit once (its `agent:links:<commit>` suggestions; for a repository
 *   its links name, the key ends with the connection too, since a fork can have the same head), and
 *   one comment per deleted path and head commit, so a retried check writes nothing twice.
 *
 * Logs: `specs.links.followed` (the document, a short commit and counts), `specs.links.follow_withdrawn`, `specs.links.follow_skipped` (why) and
 * `specs.links.follow_refused` (a comment SPC-05 refused, by its code); never a path.
 */
import path from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import { COMMENT_LIMITS, SUGGESTION_LIMITS, type CommentAnchorInput, type SuggestionSourceRef } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { isTableDelimiterRow } from '@nexgile/spec-editor/lines'
import { codeReferenceTarget, repositoryReference } from '@nexgile/spec-model/code-reference'
import { ApiError } from '../../http/errors.ts'
import type { CommitComparison } from '../../modules/git/github/client.ts'
import type { Logger } from '../../observability/logger.ts'
import { blockKey, placeHunk, planSuggestions } from '../agent-jobs/block-diff.ts'
import { SpecsForbidden, SpecsNotFound, type SpecsCheck } from '../authz.ts'
import { createThread, type CommentActor, type CommentsEnv } from '../comments.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import { createBlockSuggestion, withdrawSuggestion, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { REFERENCE_PATTERN, resolveLink, type FoundLink } from './links.ts'
import { documentFileOf, documentRepositoryOf } from './store.ts'
import type { RepositoryTree } from './tree-cache.ts'

/** Comments one check writes on a document at most (the rest of its deleted paths stay `missing`, uncommented). */
export const MAX_DELETION_COMMENTS = 20
/** Comparisons kept per instance: two commits compare the same forever, and a push checks many documents at once. */
export const MAX_COMPARISONS = 100
/** Characters of text around a link a comment's quote keeps (SPC-05 allows 64). */
const QUOTE_CONTEXT = 32

// ── what changed (pure) ─────────────────────────────────────────────────────

export type PathChange = { kind: 'moved'; from: string; to: string; folder: boolean } | { kind: 'deleted'; path: string; folder: boolean }

/**
 * What the comparison says happened to each of `paths` (repository paths that are not in `tree`): moved, deleted,
 * or nothing it can tell (`unknown`). See the file comment.
 */
export function pathChanges(paths: readonly string[], comparison: CommitComparison, tree: Pick<RepositoryTree, 'files' | 'folders'>): { changes: PathChange[]; unknown: string[] } {
  const changes: PathChange[] = []
  const unknown: string[] = []
  for (const p of new Set(paths)) {
    if (tree.files.has(p) || tree.folders.has(p)) continue
    const renamed = comparison.files.find((f) => f.status === 'renamed' && f.previousPath === p)
    if (renamed) {
      if (tree.files.has(renamed.path)) changes.push({ kind: 'moved', from: p, to: renamed.path, folder: false })
      else unknown.push(p)
      continue
    }
    if (comparison.files.some((f) => f.status === 'removed' && f.path === p)) {
      changes.push({ kind: 'deleted', path: p, folder: false })
      continue
    }
    // a folder: where its renamed files went, or whether they were only removed
    const prefix = `${p}/`
    const targets = new Set<string | null>()
    let removed = false
    for (const f of comparison.files) {
      if (f.status === 'renamed' && f.previousPath?.startsWith(prefix)) {
        const rest = f.previousPath.slice(prefix.length)
        targets.add(f.path.endsWith(`/${rest}`) ? f.path.slice(0, f.path.length - rest.length - 1) : null)
      } else if (f.status === 'removed' && f.path.startsWith(prefix)) removed = true
    }
    if (targets.size === 1) {
      const to = [...targets][0]
      if (to && tree.folders.has(to)) changes.push({ kind: 'moved', from: p, to, folder: true })
      else unknown.push(p)
    } else if (targets.size === 0 && removed) changes.push({ kind: 'deleted', path: p, folder: true })
    else unknown.push(p)
  }
  return { changes, unknown }
}

// ── which links (pure) ──────────────────────────────────────────────────────

/** RPO-1: the links of a document that point into one repository. */
export interface LinkScope {
  /** Links without a repository do: it is the document's own. */
  own: boolean
  /** Links that name one of these do (lower case: its full name, and any older one links still have). */
  names: ReadonlySet<string>
}

export const OWN_REPOSITORY: LinkScope = { own: true, names: new Set() }

/** The path a link points at in the repository of `scope`, or null for a link to anything else. */
export function pathIn(scope: LinkScope, link: FoundLink, documentPath: string): string | null {
  const r = resolveLink(link, documentPath, new Map())
  if (!r) return null
  return (r.repository === undefined ? scope.own : scope.names.has(r.repository.toLowerCase())) ? r.targetPath : null
}

// ── the rewrite (pure) ──────────────────────────────────────────────────────

/** The ranges of `text` inside code spans (and fences inside a list item): a run of backticks to the next run as long. */
function codeRanges(text: string): Array<[number, number]> {
  const runs = [...text.matchAll(/`+/g)]
  const out: Array<[number, number]> = []
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!
    for (let j = i + 1; j < runs.length; j++) {
      if (runs[j]![0].length === open[0].length) {
        out.push([open.index, runs[j]!.index + runs[j]![0].length])
        i = j
        break
      }
    }
  }
  return out
}

const inCode = (ranges: ReadonlyArray<[number, number]>, at: number) => ranges.some(([from, to]) => at >= from && at < to)

/** `[text](destination "title")`, with `!` before it for an image. */
const INLINE_LINK = /(!?)(?<!(?<!\\)\\)\[((?:\\[\s\S]|[^[\]\\])*)\]\(([ \t]*)(<[^<>\n]*>|(?:\\[\s\S]|\([^()\s]*\)|[^\s()\\])+)((?:[ \t\n]+(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\)))?[ \t]*)\)/g

export const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1')

/** A repository path as a link destination: what would end it or be read as a fragment or query is encoded. */
function encodeDestination(p: string, angle: boolean): string {
  if (angle) return p
  return p.replace(/[% ()#?<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}

/** The path part of a destination (before `?` and `#`) and the rest. */
function splitDestination(href: string): { pathPart: string; rest: string } {
  const at = href.search(/[?#]/)
  return at < 0 ? { pathPart: href, rest: '' } : { pathPart: href.slice(0, at), rest: href.slice(at) }
}

/** The new destination of a link to `to` written as `href` (unescaped) in the document at `documentPath`. */
export function movedDestination(href: string, to: string, documentPath: string, angle = false): string {
  const { pathPart, rest } = splitDestination(href)
  const trailing = pathPart.endsWith('/') && pathPart.length > 1 ? '/' : ''
  let next: string
  if (pathPart.startsWith('/')) next = `/${to}`
  else {
    next = path.posix.relative(`/${path.posix.dirname(documentPath)}`, `/${to}`)
    if (pathPart.startsWith('./') && !next.startsWith('../')) next = `./${next}`
  }
  return `${encodeDestination(next, angle)}${trailing}${rest}`
}

/** A link's text, when it spells the old path (or its name, or what the link wrote), spelled with the new one. */
function movedText(text: string, forms: ReadonlyArray<readonly [string, string]>): string {
  const count = Math.min(/^`*/.exec(text)![0].length, /(?<!`)`*$/.exec(text)![0].length, Math.floor(text.length / 2))
  const ticks = '`'.repeat(count)
  const inner = text.slice(count, text.length - count)
  for (const [from, to] of forms) {
    if (from === to || !from) continue
    if (inner === from) return ticks ? `${ticks}${to}${ticks}` : to.replace(/([\\[\]*`])/g, '\\$1')
    if (!ticks && unescape(inner) === from) return to.replace(/([\\[\]*_`])/g, '\\$1')
  }
  return text
}

/** An inline link of a block, as written. */
export interface WrittenLink {
  label: string
  /** The destination without its escapes and angle brackets. */
  href: string
  angle: boolean
  /** The spaces before the destination, and the title after it. */
  space: string
  title: string
}

/** What becomes of a block's links: the new text and the path it is about, or null to leave the link as it is. */
export interface LinkRewriter {
  link(link: WrittenLink): { text: string; path: string } | null
  reference(reference: { whole: string; kind: 'file' | 'folder'; target: string }): { text: string; path: string } | null
}

/** `src` with its links and references (outside code) rewritten, and the paths of those that were. */
function rewriteBlock(src: string, rewriter: LinkRewriter): { text: string; used: string[] } {
  const used = new Set<string>()
  const take = (whole: string, out: { text: string; path: string } | null) => {
    if (!out) return whole
    used.add(out.path)
    return out.text
  }
  let code = codeRanges(src)
  let text = src.replace(INLINE_LINK, (whole, bang: string, label: string, space: string, destination: string, title: string, at: number) => {
    if (bang || inCode(code, at)) return whole
    const angle = destination.startsWith('<')
    return take(whole, rewriter.link({ label, href: unescape(angle ? destination.slice(1, -1) : destination), angle, space, title }))
  })
  code = codeRanges(text)
  text = text.replace(REFERENCE_PATTERN, (whole, kind: 'file' | 'folder', target: string, at: number) => (inCode(code, at) ? whole : take(whole, rewriter.reference({ whole, kind, target }))))
  return { text, used: [...used] }
}

/** The rewriter of links to moved paths (`from` → `to`) of one repository. */
function movedRewriter(documentPath: string, moved: ReadonlyMap<string, string>, scope: LinkScope): LinkRewriter {
  return {
    link({ label, href, angle, space, title }) {
      const from = pathIn(scope, { href: href.trim(), referencePath: null }, documentPath)
      const to = from ? moved.get(from) : undefined
      if (!from || !to) return null
      const next = movedDestination(href, to, documentPath, angle)
      const forms: Array<[string, string]> = [
        [from, to],
        [`${from}/`, `${to}/`],
        [`/${from}`, `/${to}`],
        [splitDestination(href).pathPart, splitDestination(next).pathPart],
        [path.posix.basename(from), path.posix.basename(to)],
        [`${path.posix.basename(from)}/`, `${path.posix.basename(to)}/`],
      ]
      return { text: `[${movedText(label, forms)}](${space}${angle ? `<${next}>` : next}${title})`, path: from }
    },
    reference({ whole, kind, target }) {
      const from = pathIn(scope, { href: whole, referencePath: target.trim() }, documentPath)
      const to = from ? moved.get(from) : undefined
      if (!from || !to) return null
      const { repository, anchor } = codeReferenceTarget(target)
      return { text: repository ? repositoryReference(kind, repository, to, anchor) : `#[[${kind}:${to}${anchor}]]`, path: from }
    },
  }
}

/** Blocks whose links the document's links are read from (links.ts): not code, front matter, images or raw HTML. */
function rewritable(type: string | undefined, src: string): boolean {
  if (type === N.frontMatter || type === N.specCodeBlock || type === N.image) return false
  if (type === N.rawBlock) {
    const lines = src.split('\n')
    return lines.length >= 2 && isTableDelimiterRow(lines[1]!)
  }
  return true
}

export interface MovedRewrite {
  markdown: string
  /** For each block that holds text (SAG-01's `textBlocks`, in order): the old paths whose links it rewrote. */
  moves: string[][]
}

/** The document's Markdown with its links rewritten by `rewriter`, block by block (never in code, front matter or raw HTML). */
export function rewriteLinks(markdown: string, kind: SpecDocumentKind, rewriter: LinkRewriter): MovedRewrite {
  const out: string[] = []
  const moves: string[][] = []
  for (const block of parseSpecMarkdown(markdown, kind).doc.content ?? []) {
    if (!block.attrs || typeof block.attrs.src !== 'string') continue
    const src = String(block.attrs.src)
    const gap = String(block.attrs.gap ?? '')
    const r = rewritable(block.type, src) ? rewriteBlock(src, rewriter) : { text: src, used: [] }
    out.push(r.text + gap)
    if (blockKey(src + gap) !== '') moves.push(r.used)
  }
  return { markdown: out.join(''), moves }
}

/** The document's Markdown with its links to moved paths (`from` → `to`) of one repository rewritten (see the file comment). */
export function rewriteMovedLinks(markdown: string, kind: SpecDocumentKind, documentPath: string, moved: ReadonlyMap<string, string>, scope: LinkScope = OWN_REPOSITORY): MovedRewrite {
  return rewriteLinks(markdown, kind, movedRewriter(documentPath, moved, scope))
}

// ── where a link is, for a comment (pure) ───────────────────────────────────

export interface LinkQuote {
  exact: string
  prefix: string
  suffix: string
}

type JSONNode = ReturnType<typeof parseSpecMarkdown>['doc']

/**
 * The text of the first link or reference to each of `paths` of one repository, with up to 32 characters of its block before and after
 * it, as SPC-05 finds a quote in the live document (its text blocks; a line break is `\n`, another inline leaf `￼`).
 */
export function linkQuotes(markdown: string, kind: SpecDocumentKind, documentPath: string, paths: ReadonlySet<string>, scope: LinkScope = OWN_REPOSITORY): Map<string, LinkQuote> {
  const out = new Map<string, LinkQuote>()
  const target = (href: string, referencePath: string | null) => pathIn(scope, { href, referencePath }, documentPath)
  const inline = (nodes: readonly JSONNode[]) => {
    let full = ''
    const spans: Array<{ start: number; end: number; path: string | null }> = []
    let run: { href: string; start: number } | null = null
    const close = () => {
      if (run) spans.push({ start: run.start, end: full.length, path: target(run.href.trim(), null) })
      run = null
    }
    for (const node of nodes) {
      if (node.type !== N.text) {
        close()
        full += node.type === N.hardBreak ? '\n' : '￼'
        continue
      }
      const text = node.text ?? ''
      const marks = node.marks ?? []
      const href = marks.find((m) => m.type === N.link)?.attrs?.href
      if (run && href !== (run as { href: string }).href) close()
      if (typeof href === 'string' && !run) run = { href, start: full.length }
      if (!marks.some((m) => m.type === N.code)) {
        for (const m of text.matchAll(REFERENCE_PATTERN)) spans.push({ start: full.length + m.index, end: full.length + m.index + m[0].length, path: target(m[0], m[2]!.trim()) })
      }
      full += text
    }
    close()
    for (const s of spans) {
      if (!s.path || !paths.has(s.path) || out.has(s.path) || s.end <= s.start) continue
      out.set(s.path, {
        exact: full.slice(s.start, Math.min(s.end, s.start + COMMENT_LIMITS.quoteExact)),
        prefix: full.slice(Math.max(0, s.start - QUOTE_CONTEXT), s.start),
        suffix: full.slice(s.end, s.end + QUOTE_CONTEXT),
      })
    }
  }
  const walk = (node: JSONNode) => {
    if (node.type === N.frontMatter || node.type === N.specCodeBlock || node.type === N.image) return
    const content = node.content ?? []
    if (content.some((c) => c.type === N.text)) inline(content)
    else for (const child of content) walk(child)
  }
  walk(parseSpecMarkdown(markdown, kind).doc)
  return out
}

// ── the follow-up ───────────────────────────────────────────────────────────

export interface MovedLinksEnv {
  db: Db
  suggestions: SuggestionsEnv
  comments: CommentsEnv
  /** SPC-01's check: whether the person may still suggest and comment on the document. */
  check: SpecsCheck
  logger: Pick<Logger, 'info' | 'warn'>
}

/** A code link that was `ok` at `checkedCommitSha` and is `missing` at the head the check read. */
export interface MissingLink {
  href: string
  targetPath: string
  checkedCommitSha: string
}

export interface FollowInput {
  orgId: string
  documentId: string
  repo: ConnectedRepository
  ref: RepoRef
  host: GitHostClient
  /** The default branch's tree the check read (its head commit). */
  tree: RepositoryTree
  missing: readonly MissingLink[]
}

export interface FollowOutcome {
  moved: number
  deleted: number
  suggestions: number
  comments: number
  /** Suggestions of an earlier push that the head made wrong. */
  withdrawn: number
  skipped?: 'not_supported' | 'nothing_known' | 'no_person' | 'agent_off' | 'document_gone'
}

const short = (sha: string) => sha.slice(0, 7)

/** The comparisons this instance read, by Git repository and commits (the oldest dropped past `MAX_COMPARISONS`). */
const comparisons = new Map<string, CommitComparison | null>()

async function compareOnce(input: FollowInput, base: string, head: string): Promise<CommitComparison | null> {
  const key = `${input.repo.gitRepositoryId}:${base}:${head}`
  if (comparisons.has(key)) return comparisons.get(key)!
  const out = await input.host.compareCommits!(input.ref, base, head)
  comparisons.set(key, out)
  if (comparisons.size > MAX_COMPARISONS) comparisons.delete(comparisons.keys().next().value!)
  return out
}

/** Forgets the comparisons read (tests). */
export function clearComparisons(): void {
  comparisons.clear()
}

interface DocumentState {
  projectId: string
  kind: SpecDocumentKind
  markdown: string
  documentPath: string
  /** The document's links into the repository followed up. */
  scope: LinkScope
  person: string | null
  suggested: boolean
  commented: Set<string>
}

interface OldFollowUp {
  id: string
  author: string
  movedPaths: Array<{ from: string; to: string; base: string }>
}

/** The document's pending follow-up suggestions into the repository from an earlier head that `tree` made wrong (see the file comment). */
async function wrongFollowUps(env: MovedLinksEnv, input: FollowInput): Promise<OldFollowUp[]> {
  const { orgId, documentId, repo, tree } = input
  const exists = (p: string) => tree.files.has(p) || tree.folders.has(p)
  const pending = await env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('specs.links.follow_pending')<OldFollowUp & { sourceKey: string }>`
        select id, author_user_id as author, source_key as "sourceKey", source_ref -> 'movedPaths' as "movedPaths" from spec_suggestions
        where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending' and source = 'agent' and starts_with(source_key, 'agent:links:')
          and author_user_id is not null and jsonb_typeof(source_ref -> 'movedPaths') = 'array'`
      if (rows.length === 0) return []
      const own = (await documentRepositoryOf(tx, documentId))?.repositoryId === repo.id
      return rows.filter((r) => {
        const [, , head, repositoryId] = r.sourceKey.split(':')
        return head !== tree.commitSha && (repositoryId === undefined ? own : repositoryId === repo.id)
      })
    },
    { name: 'specs.links.follow_pending' },
  )
  return pending.filter((s) => s.movedPaths.some((m) => exists(m.from) || !exists(m.to)))
}

/** Withdraws them, each for the person it was made for; one decided meanwhile stays decided. */
async function withdrawFollowUps(env: MovedLinksEnv, orgId: string, wrong: readonly OldFollowUp[], sourceRef: string): Promise<number> {
  let withdrawn = 0
  for (const s of wrong) {
    try {
      await withdrawSuggestion(env.suggestions, { userId: s.author, source: 'agent', sourceRef }, orgId, s.id)
      withdrawn++
    } catch (err) {
      if (!(err instanceof ApiError) || !['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code)) throw err
    }
  }
  return withdrawn
}

/** The first of the connection's and the project's creators who may still suggest and comment on the document. */
async function responsiblePerson(tx: OrgTx, check: SpecsCheck, projectId: string, documentId: string, repositoryId: string): Promise<string | null> {
  const rows = await tx.named('specs.links.follow_people')<{ userId: string | null }>`
    select c.created_by as "userId" from spec_project_repositories c where c.org_id = ${tx.orgId} and c.id = ${repositoryId}
    union all
    select p.created_by from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  for (const { userId } of rows) {
    if (!userId) continue
    try {
      for (const action of ['document.suggest', 'document.comment'] as const) await check(tx, { userId, source: 'agent' }, action, { projectId, documentId })
      return userId
    } catch (err) {
      if (err instanceof SpecsForbidden || err instanceof SpecsNotFound) continue
      throw err
    }
  }
  return null
}

/** What the follow-up's suggestions and comments name as their source: once per head commit and repository. */
const sourceRefOf = (head: string, own: boolean, repositoryId: string) => (own ? `links:${head}` : `links:${head}:${repositoryId}`)

async function documentState(env: MovedLinksEnv, orgId: string, documentId: string, repo: ConnectedRepository, head: string): Promise<DocumentState | null> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [doc] = await tx.named('specs.links.follow_document')<{ projectId: string; kind: SpecDocumentKind; markdown: string }>`
        select d.project_id as "projectId", d.kind, d.markdown
        from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
      if (!doc) return null
      // the path the links were resolved against (rebuildDocumentLinks)
      const documentPath = (await documentFileOf(tx, documentId)) ?? `${DEFAULT_STEERING_ROOT}/${documentId}.md`
      const own = (await documentRepositoryOf(tx, documentId))?.repositoryId === repo.id
      const names = await tx.named('specs.links.follow_names')<{ name: string }>`
        select distinct lower(link_repository) as name from spec_document_links
        where org_id = ${tx.orgId} and document_id = ${documentId} and link_repository_id = ${repo.id}`
      const person = await responsiblePerson(tx, env.check, doc.projectId, documentId, repo.id)
      const suggested = await tx.named('specs.links.follow_suggested')`
        select 1 from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and source = 'agent' and source_key = ${`agent:${sourceRefOf(head, own, repo.id)}`} limit 1`
      const commented = await tx.named('specs.links.follow_commented')<{ body: string }>`
        select c.body from spec_comments c join spec_comment_threads t on t.org_id = c.org_id and t.id = c.thread_id
        where c.org_id = ${tx.orgId} and t.document_id = ${documentId} and c.source = 'agent' and c.source_ref ->> 'headSha' = ${head}`
      return { ...doc, documentPath, scope: { own, names: new Set([repo.fullName.toLowerCase(), ...names.map((n) => n.name)]) }, person, suggested: suggested.length > 0, commented: new Set(commented.map((r) => r.body)) }
    },
    { name: 'specs.links.follow_document' },
  )
}

export const code = (s: string) => `\`${s.replace(/`/g, '')}\``

function moveNote(moves: readonly PathChange[], branch: string, base: string, head: string, repository: string | null): string {
  const lines = moves.filter((m): m is Extract<PathChange, { kind: 'moved' }> => m.kind === 'moved').map((m) => `${code(m.from)} → ${code(m.to)}`)
  const intro = `Git moved ${lines.length === 1 ? 'a linked path' : 'linked paths'}${repository ? ` of ${code(repository)}` : ''} on ${code(branch)} between ${code(short(base))} and ${code(short(head))}: `
  let note = intro + lines.join(', ')
  if (note.length > SUGGESTION_LIMITS.noteChars) note = `${note.slice(0, SUGGESTION_LIMITS.noteChars - 1)}…`
  return note
}

function deletionBody(change: Extract<PathChange, { kind: 'deleted' }>, onLink: boolean, branch: string, base: string, head: string, repository: string | null): string {
  const what = change.folder ? 'folder' : 'file'
  const subject = onLink ? 'This link points to' : 'A link of this document points to'
  return `${subject} the ${what} ${code(change.path)}${repository ? ` of ${code(repository)}` : ''}, which was deleted from ${code(branch)}: it was there at commit ${code(short(base))} and is gone at commit ${code(short(head))}. Link to what replaced it, or remove the link.`
}

/**
 * A rewrite of a document's links as whole-block suggestions on the live document, each with `note` of the paths its
 * blocks were rewritten for, what `details` says of them in its source, and the id of `idOf` (null: it is there already). Answers how many were made: it stops, without an error, at what a person may run into (the
 * document's pending cap, the hourly pause, the switch turned off, the document deleted).
 */
export async function suggestRewrite(
  env: Pick<MovedLinksEnv, 'suggestions'>,
  actor: SuggestionActor,
  doc: { orgId: string; documentId: string; kind: SpecDocumentKind; markdown: string },
  rewrite: MovedRewrite,
  note: (paths: ReadonlySet<string>) => string,
  details?: (paths: ReadonlySet<string>) => SuggestionSourceRef,
  idOf?: (planned: { from: number; markdown: string }) => Promise<string | null>,
): Promise<number> {
  const plan = planSuggestions({ base: doc.markdown, reply: rewrite.markdown, kind: doc.kind })
  const own = new Set<string>()
  for (const planned of plan.suggestions) {
    const paths = new Set(rewrite.moves.slice(planned.hunk.baseFrom, planned.hunk.baseTo).flat())
    const by = details ? { ...actor, sourceDetails: { ...actor.sourceDetails, ...details(paths) } } : actor
    try {
      const id = idOf && (await idOf({ from: planned.hunk.baseFrom, markdown: planned.markdown }))
      if (id === null) continue
      const out = await createBlockSuggestion(env.suggestions, by, doc.orgId, doc.documentId, {
        ...(id ? { id } : {}),
        note: note(paths),
        place: (live) => {
          const at = placeHunk(live, plan.baseKeys, planned.hunk, own)
          return at ? { ...at, markdown: planned.markdown } : null
        },
      })
      if ('row' in out) own.add(out.row.id)
    } catch (err) {
      if (err instanceof ApiError && ['limit_reached', 'suggestions_paused', 'feature_disabled', 'not_found'].includes(err.code)) break
      throw err
    }
  }
  return own.size
}

/**
 * Follows up the links that a push made `missing` (see the file comment): suggestions for moved paths, comments for
 * deleted ones; and the suggestions of earlier pushes that this one made wrong. The host's errors are thrown (the check logs them and goes on).
 */
export async function followMissingLinks(env: MovedLinksEnv, input: FollowInput): Promise<FollowOutcome> {
  const { orgId, documentId, repo, tree } = input
  const head = tree.commitSha
  const outcome: FollowOutcome = { moved: 0, deleted: 0, suggestions: 0, comments: 0, withdrawn: 0 }
  const skip = (reason: NonNullable<FollowOutcome['skipped']>): FollowOutcome => {
    env.logger.info('The links a push made missing were not followed up', { event: 'specs.links.follow_skipped', org_id: orgId, document_id: documentId, commit: head.slice(0, 12), reason })
    return { ...outcome, skipped: reason }
  }
  // a path still in the tree is missing for its line anchor, not because Git moved it: nothing to ask
  const isGone = (path: string) => !tree.files.has(path) && !tree.folders.has(path)
  const wrong = await wrongFollowUps(env, input)
  const again = wrong.flatMap((s) => s.movedPaths.map((m) => ({ targetPath: m.from, checkedCommitSha: m.base })))
  const gone = [...input.missing, ...again].filter((l) => isGone(l.targetPath))
  const withdraw = async () => {
    outcome.withdrawn = await withdrawFollowUps(env, orgId, wrong, `links:${head}`)
    if (outcome.withdrawn > 0) env.logger.info('Suggestions of an earlier push were taken back', { event: 'specs.links.follow_withdrawn', org_id: orgId, document_id: documentId, commit: head.slice(0, 12), withdrawn: outcome.withdrawn })
  }
  if (gone.length === 0) {
    await withdraw()
    return outcome
  }
  if (!input.host.compareCommits) return skip('not_supported')

  // what each earlier commit's comparison with the head says (one call per earlier commit and instance)
  const byBase = new Map<string, string[]>()
  for (const l of gone) byBase.set(l.checkedCommitSha, [...(byBase.get(l.checkedCommitSha) ?? []), l.targetPath])
  const changes = new Map<string, { change: PathChange; base: string }>()
  for (const [base, paths] of byBase) {
    const comparison = await compareOnce(input, base, head)
    if (!comparison) continue
    for (const change of pathChanges(paths, comparison, tree).changes) {
      const key = change.kind === 'moved' ? change.from : change.path
      if (!changes.has(key)) changes.set(key, { change, base })
    }
  }
  // only now: a host that does not answer leaves the earlier suggestions to the next check
  await withdraw()
  const all = [...changes.values()]
  outcome.moved = all.filter((c) => c.change.kind === 'moved').length
  outcome.deleted = all.length - outcome.moved
  if (all.length === 0) return skip('nothing_known')

  const state = await documentState(env, orgId, documentId, repo, head)
  if (!state) return skip('document_gone')
  if (!state.person) return skip('no_person')
  if (env.suggestions.flagEnabled && !env.suggestions.flagEnabled('specs.agent_drafting', { orgId, userId: state.person })) return skip('agent_off')
  const branch = repo.defaultBranch ?? 'main'
  const details = { headSha: head }
  const sourceRef = sourceRefOf(head, state.scope.own, repo.id)
  // the document's own repository needs no name, as before
  const named = state.scope.own ? null : repo.fullName

  // moved: whole-block suggestions on the live document
  const moved = new Map(all.flatMap((c) => (c.change.kind === 'moved' ? [[c.change.from, c.change.to] as const] : [])))
  if (moved.size > 0 && !state.suggested) {
    const actor: SuggestionActor = { userId: state.person, source: 'agent', sourceRef, sourceDetails: details }
    outcome.suggestions = await suggestRewrite(env, actor, { orgId, documentId, kind: state.kind, markdown: state.markdown }, rewriteMovedLinks(state.markdown, state.kind, state.documentPath, moved, state.scope), (paths) => {
      const these = all.filter((c) => c.change.kind === 'moved' && paths.has(c.change.from))
      return moveNote(these.map((c) => c.change), branch, these[0]?.base ?? all[0]!.base, head, named)
    }, (paths) => ({ movedPaths: all.flatMap((c) => (c.change.kind === 'moved' && paths.has(c.change.from) ? [{ from: c.change.from, to: c.change.to, base: c.base }] : [])).slice(0, 20) }))
  }

  // deleted: a comment on each link (the person's per-minute limit is for what they type, not this)
  const deleted = all.filter((c): c is { change: Extract<PathChange, { kind: 'deleted' }>; base: string } => c.change.kind === 'deleted').slice(0, MAX_DELETION_COMMENTS)
  if (deleted.length > 0) {
    const commentsEnv: CommentsEnv = { ...env.comments, rateLimits: undefined }
    const actor: CommentActor = { userId: state.person, source: 'agent', sourceRef, sourceDetails: details }
    const quotes = linkQuotes(state.markdown, state.kind, state.documentPath, new Set(deleted.map((d) => d.change.path)), state.scope)
    for (const { change, base } of deleted) {
      const onLink = deletionBody(change, true, branch, base, head, named)
      const onDocument = deletionBody(change, false, branch, base, head, named)
      if (state.commented.has(onLink) || state.commented.has(onDocument)) continue
      const q = quotes.get(change.path)
      // followed up again for an earlier suggestion only: the link may have been edited away since
      if (!q && !input.missing.some((l) => l.targetPath === change.path)) continue
      const tries: Array<{ anchor: CommentAnchorInput; body: string }> = []
      if (q) {
        tries.push({ anchor: { type: 'quote', quote: { exact: q.exact } }, body: onLink })
        if (q.prefix || q.suffix) tries.push({ anchor: { type: 'quote', quote: q }, body: onLink })
      }
      tries.push({ anchor: { type: 'document' }, body: onDocument })
      let stop = false
      for (const t of tries) {
        try {
          await createThread(commentsEnv, actor, orgId, documentId, t)
          outcome.comments++
          break
        } catch (err) {
          if (err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous')) continue
          if (!(err instanceof ApiError)) throw err
          // the document's thread cap, or the document gone: no more; another refusal (the secret scan): not this one
          if (err.code === 'limit_reached' || err.code === 'not_found') stop = true
          else env.logger.warn('A comment on a deleted path was refused', { event: 'specs.links.follow_refused', org_id: orgId, document_id: documentId, code: err.code })
          break
        }
      }
      if (stop) break
    }
  }

  env.logger.info('The links a push made missing were followed up', {
    event: 'specs.links.followed',
    org_id: orgId,
    document_id: documentId,
    commit: head.slice(0, 12),
    moved: outcome.moved,
    deleted: outcome.deleted,
    suggestions: outcome.suggestions,
    comments: outcome.comments,
    withdrawn: outcome.withdrawn,
  })
  return outcome
}
