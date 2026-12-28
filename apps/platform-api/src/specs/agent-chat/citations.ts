/**
 * Citations of an Ask the agent answer (SAG-09 step 6): the markers the answer holds (`[doc:<id>#<block>]`,
 * `[kb:<id>#<section> :: <words>]`, `[code:<owner>/<repo>/<path>:<line>]`, parsed by `parseAgentChatCitations`) become links,
 * but only to what the person who asked can read now:
 *
 * - a document: `documentAccess` is `read` or `write` (their role on its project; a deleted document or spec, an
 *   archived project, or no role drops it). The block is a heading's slug of the document as stored
 *   (`agentChatHeadingSlugs`); a slug the document has no heading for keeps the citation, pointing at the document;
 * - a knowledge file: `knowledge.read` on it (SAG-02's rules), and the file not deleted. TRC-6: the sentence that begins
 *   with the marker's words is kept as a passage, which the link opens; words that the file does not have lead to the
 *   section, and without that to the file;
 * - code: a repository connected to the chat's project (not removed), as `<owner>/<name>` in any case; the link is the
 *   file on its host at the commit the turn read, else the repository's default branch. BRN-4: never one the answer
 *   did not read for the person (`repositories_not_read`, when the organisation limits the agent to the repositories
 *   the person can open on GitHub). RPO-10: `<owner>/<name>@<release>` is a file of a release that an answer of the
 *   chat opened, at the commit it read; the citation names the release;
 * - a work item (AGT-1, `[item:NC-12]`): an item of the chat's project, by its key, while the person has a role there;
 * - a web page (AGT-8, `[web:<address>]`): only a result or page this answer's web tools listed or read (`web_reads`,
 *   web-reads.ts), with the title found there (else the address's host); the agent cannot cite an address it made up.
 *
 * Everything else is dropped, and its marker is removed from the text (so no id of something the person cannot see
 * stays behind). Lookups are made once per document, file and project.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatCitation, AgentChatOpenedRelease, SpecsRepositoryProvider } from '@nexgile/platform-client'
import { isExportedPlace } from '@nexgile/shared/codebase-index/exported-place'
import { agentChatHeadings, agentChatHeadingSlugs, type ParsedAgentChatCitation } from '@nexgile/shared/specs/agent-chat-prompt'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { citedPassage } from '../../knowledge/passages/cite.ts'
import { documentAccess, effectiveRole, findLiveProject } from '../authz.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { fitText } from '../fit-text.ts'
import { filePage } from '../repo-sync/host-pages.ts'
import { chatReleases } from './code-read.ts'
import { storedNotRead } from './store.ts'
import { webPagesByKey, webReadsOf } from './web-reads.ts'

export interface CitationReader {
  userId: string
  projectId: string
  /** AGT-4.2: the chat whose attachments `[file:…]` may name (none: no file is cited). */
  chatId?: string
  /** AGT-8: the answer whose web reads `[web:…]` may name (none: no web page is cited). */
  messageId?: string
}

export interface ResolvedCitations {
  citations: AgentChatCitation[]
  /** The markers that became no link (invalid, or something the person cannot read): remove them from the text. */
  dropped: Set<string>
}

interface DocInfo {
  documentId: string
  kind: string
  title: string
  specId: string | null
  specName: string | null
  specSlug: string | null
  documentName: string | null
  slugs: Set<string>
  /** The words of each heading, by its slug. */
  headings: Map<string, string>
}

interface RepoInfo {
  provider: SpecsRepositoryProvider
  fullName: string
  htmlUrl: string
  defaultBranch: string | null
}

/** A repository that is connected to the project. */
export interface ConnectedRepository extends RepoInfo {
  id: string
}

/** The link to a file of a repository on its host; null when the repository's address is not http(s). */
export function codeUrl(repo: RepoInfo, path: string, line: number | null, commit: string | null): string | null {
  const sha = commit && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit) ? commit : null
  // a line of a platform's export is one of its words, which the file itself does not have (DBR-9)
  return filePage(repo, { path, commit: sha, branch: repo.defaultBranch, from: isExportedPlace(path) ? null : line }, 2048)
}

/**
 * RPO-2: the connected repository a code marker names, and the path in it. The parser takes a marker's first two parts for
 * the repository; a GitLab project in subgroups (`group/sub/name`) has more: the longest connected name the marker begins
 * with is the one meant. Null when it begins with none.
 */
export function citedRepository<T>(repositories: ReadonlyMap<string, T>, cited: { repository: string; path: string }): { repository: T; path: string } | null {
  const parts = `${cited.repository}/${cited.path}`.split('/')
  for (let n = parts.length - 1; n > 0; n--) {
    const repository = repositories.get(parts.slice(0, n).join('/').toLowerCase())
    if (repository) return { repository, path: parts.slice(n).join('/') }
  }
  return null
}

/** RPO-10: the same for the code of a release that an answer of the chat read (`releases`, by the name its links use, in lower case). */
export function citedRelease<T>(repositories: ReadonlyMap<string, T>, releases: ReadonlyMap<string, AgentChatOpenedRelease>, cited: { repository: string; path: string }): { repository: T; path: string; read: AgentChatOpenedRelease } | null {
  if (!`${cited.repository}/${cited.path}`.includes('@')) return null
  const found = citedRepository(releases, cited)
  const repository = found && repositories.get(found.repository.fullName.toLowerCase())
  return repository ? { repository, path: found.path, read: found.repository } : null
}

/**
 * The links of `parsed` the person may follow, and the markers to remove. `commits` maps a repository (`owner/name`,
 * lower case) to the commit the turn read, when the runner said.
 */
export async function resolveCitations(tx: OrgTx, who: CitationReader, parsed: readonly ParsedAgentChatCitation[], opts: { commits?: ReadonlyMap<string, string> } = {}): Promise<ResolvedCitations> {
  const citations: AgentChatCitation[] = []
  const dropped = new Set<string>()
  const docs = new Map<string, DocInfo | null>()
  const files = new Map<string, string | null>()
  let repos: Map<string, RepoInfo> | null = null
  const items = new Map<string, { id: string; title: string } | null>()
  let viewsProject: boolean | null = null
  let webPages: Map<string, { url: string; title: string }> | null = null
  let notRead: Set<string> | null = null
  let releases: Map<string, AgentChatOpenedRelease> | null = null

  for (const c of parsed) {
    if ('invalid' in c) {
      dropped.add(c.marker)
      continue
    }
    if (c.kind === 'doc') {
      if (!docs.has(c.documentId)) docs.set(c.documentId, await readableDocument(tx, who.userId, c.documentId))
      const doc = docs.get(c.documentId)
      if (!doc) {
        dropped.add(c.marker)
        continue
      }
      const heading = c.blockId ? doc.headings.get(c.blockId) : undefined
      citations.push({
        kind: 'doc',
        marker: c.marker,
        documentId: doc.documentId,
        blockId: c.blockId && (heading !== undefined || doc.slugs.has(c.blockId)) ? c.blockId : null,
        ...(heading ? { heading: fitText(heading, 300) } : {}),
        specId: doc.specId,
        specName: doc.specName === null ? null : fitText(doc.specName, 200),
        specSlug: doc.specSlug,
        documentName: doc.documentName,
        documentKind: fitText(doc.kind, 40),
        title: fitText(doc.title, 300),
      })
    } else if (c.kind === 'kb') {
      if (!files.has(c.fileId)) files.set(c.fileId, await readableKnowledgeFile(tx, who.userId, c.fileId))
      const name = files.get(c.fileId)
      if (!name) {
        dropped.add(c.marker)
        continue
      }
      const passage = await tx.readFilesAs({ userId: who.userId }, () => citedPassage(tx, c.fileId, c))
      citations.push({ kind: 'kb', marker: c.marker, fileId: c.fileId, section: c.section === null ? null : fitText(c.section, 200), title: fitText(name, 300), ...passage })
    } else if (c.kind === 'item') {
      viewsProject ??= await mayViewProject(tx, who)
      if (viewsProject && !items.has(c.key)) items.set(c.key, await projectItem(tx, who.projectId, c.key))
      const item = viewsProject ? items.get(c.key) : null
      if (!item) {
        dropped.add(c.marker)
        continue
      }
      citations.push({ kind: 'item', marker: c.marker, itemId: item.id, key: c.key, title: fitText(item.title, 300) })
    } else if (c.kind === 'file') {
      // AGT-4.2: a ready file a question of this chat carries, of the chat's owner
      const file = who.chatId ? await chatFile(tx, who, c.attachmentId) : null
      if (!file) {
        dropped.add(c.marker)
        continue
      }
      citations.push({ kind: 'file', marker: c.marker, attachmentId: c.attachmentId, name: fitText(file.name, 200), contentType: file.contentType })
    } else if (c.kind === 'web') {
      webPages ??= who.messageId ? await answerWebPages(tx, who.messageId) : new Map()
      const page = webPages.get(c.url)
      if (!page) {
        dropped.add(c.marker)
        continue
      }
      citations.push({ kind: 'web', marker: c.marker, url: page.url, title: fitText(page.title || new URL(page.url).hostname, 300) })
    } else {
      repos ??= await projectRepositories(tx, who.projectId)
      notRead ??= who.messageId ? await answerNotRead(tx, who.messageId) : new Set()
      releases ??= who.chatId ? await chatReleases(tx, who.chatId) : new Map()
      const release = citedRelease(repos, releases, c)
      const cited = release ?? citedRepository(repos, c)
      const name = cited?.repository.fullName.toLowerCase() ?? ''
      const commit = (release && opts.commits?.get(release.read.name.toLowerCase())) ?? release?.read.commit ?? opts.commits?.get(name) ?? null
      const url = cited && !notRead.has(name) ? codeUrl(cited.repository, cited.path, c.line, commit) : null
      if (!cited || !url) {
        dropped.add(c.marker)
        continue
      }
      citations.push({ kind: 'code', marker: c.marker, repository: fitText(cited.repository.fullName, 200), path: cited.path, line: isExportedPlace(cited.path) ? null : c.line, ...(release ? { release: release.read.release } : {}), url })
    }
  }
  return { citations, dropped }
}

/** BRN-4: the `<owner>/<name>` (lower case) of the repositories the answer did not read for the person. */
async function answerNotRead(tx: OrgTx, messageId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.agent_chat.citation_not_read')<{ notRead: unknown }>`
    select repositories_not_read as "notRead" from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId}`
  return new Set(storedNotRead(rows[0]?.notRead).map((n) => n.fullName.toLowerCase()))
}

/** AGT-8: the web results and pages the answer's tools listed or read, by `webCitationKey`. */
async function answerWebPages(tx: OrgTx, messageId: string): Promise<Map<string, { url: string; title: string }>> {
  const rows = await tx.named('specs.agent_chat.citation_web')<{ webReads: unknown }>`
    select web_reads as "webReads" from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId}`
  return webPagesByKey(webReadsOf(rows[0]?.webReads))
}

/** AGT-4.2: a file a question of the chat took, ready, of the chat's owner; null otherwise. */
async function chatFile(tx: OrgTx, who: CitationReader, attachmentId: string): Promise<{ name: string; contentType: string } | null> {
  const rows = await tx.named('specs.agent_chat.citation_file')<{ name: string; contentType: string }>`
    select name, content_type as "contentType" from spec_agent_chat_attachments
    where id = ${attachmentId} and org_id = ${tx.orgId} and chat_id = ${who.chatId ?? null} and user_id = ${who.userId}
      and message_id is not null and status = 'ready'`
  return rows[0] ?? null
}

async function readableDocument(tx: OrgTx, userId: string, documentId: string): Promise<DocInfo | null> {
  if ((await documentAccess(tx, { userId }, documentId)) === 'none') return null
  const rows = await tx.named('specs.agent_chat.citation_document')<{ kind: string; title: string; markdown: string | null; specId: string | null; specName: string | null; specSlug: string | null; documentName: string | null }>`
    select d.kind, d.title, d.markdown, d.spec_id as "specId", s.title as "specName", s.slug as "specSlug", d.name as "documentName"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null`
  const row = rows[0]
  if (!row) return null
  const markdown = row.markdown ?? ''
  return { documentId, kind: row.kind, title: row.title, specId: row.specId, specName: row.specName, specSlug: row.specSlug, documentName: row.documentName, slugs: new Set(agentChatHeadingSlugs(markdown)), headings: new Map(agentChatHeadings(markdown).map((h) => [h.slug, h.text])) }
}

/** The person still has a role on the chat's project (which reads its work items), and it is not archived. */
async function mayViewProject(tx: OrgTx, who: CitationReader): Promise<boolean> {
  const project = await findLiveProject(tx, who.projectId)
  return project !== null && (await effectiveRole(tx, { userId: who.userId }, project)) !== null
}

/**
 * The work item `key` (`NC-12`) of the project, or null (another project's key, no such number, or an item of a deleted
 * spec, which work items treat as not found).
 */
async function projectItem(tx: OrgTx, projectId: string, key: string): Promise<{ id: string; title: string } | null> {
  const dash = key.lastIndexOf('-')
  const rows = await tx.named('specs.agent_chat.citation_item')<{ id: string; title: string }>`
    select w.id, w.title from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and p.key = ${key.slice(0, dash)}
      and w.number = ${Number(key.slice(dash + 1))} and s.deleted_at is null`
  return rows[0] ?? null
}

async function readableKnowledgeFile(tx: OrgTx, userId: string, fileId: string): Promise<string | null> {
  if (!(await mayOnKnowledgeFile(tx, userId, fileId, 'knowledge.read', 'leave_out'))) return null
  const rows = await tx.readFilesAs({ userId }, () => tx.named('specs.agent_chat.citation_knowledge')<{ name: string }>`
    select name from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted'`)
  return rows[0]?.name ?? null
}

/** The repositories connected to the project (not removed), by `owner/name` in lower case. A file of an import (DBR-1.2, RPO-17) opens in the web app. */
export async function projectRepositories(tx: OrgTx, projectId: string): Promise<Map<string, ConnectedRepository>> {
  const rows = await tx.named('specs.agent_chat.citation_repositories')<ConnectedRepository>`
    select r.id, r.full_name as "fullName", r.default_branch as "defaultBranch", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl"
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null`
  return new Map(rows.map((r) => [r.fullName.toLowerCase(), r]))
}
