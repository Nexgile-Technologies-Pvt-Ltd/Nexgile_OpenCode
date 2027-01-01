/**
 * Mentions inside documents (DOC-4): what `@` writes is a plain Markdown link (`@nexgile/spec-editor/mentions`), so
 * SPC-09's links already read it. This file adds what a mention needs on top:
 *
 * - **Item mentions are stored** (`rebuildDocumentMentions`, run by `rebuildDocumentLinks` after each new revision):
 *   the links to a work item, knowledge file, feedback item or theme of the document's own organisation (one of its
 *   slugs) and project, one row per item in the order of its first link, in `spec_document_mentions`. A link to
 *   another organisation's or project's item stays an outside link and is not a mention.
 * - **"Mentioned in"** (`mentionedIn`): the live documents of a project that mention one of its items, in the shape of
 *   SPC-09's backlinks.
 * - **The chips** (`documentMentions`): a document's mentions with what they name now: an item's title and status (its
 *   key, and "not found" once it is gone), a document's title, and whether a heading link's heading is still there
 *   (it is found by its slug, so renaming the heading breaks the link; the link stays listed as a backlink).
 * - **The picker** (`mentionTargets`): what `@` offers for a query: the project's documents, work items (by key or
 *   title), knowledge files (the project's and the organisation's), feedback items and themes, by title, at most
 *   `MENTION_LIMITS.targetsPerKind` of each; and what `#` offers (DOC-3): the names of the component registry. An
 *   item comes with its row's id (`itemId`, AGT-4.3), which Ask the agent's `@` sends as a reference.
 *
 * SRC-8: a file of a source that is not shared with the document's project (any more) is not found, and its chip says why
 * (`notShared`); the picker does not offer it.
 *
 * SGN-7: for somebody who sees a part of the project only, what is not found may be there and closed to them, so its chip
 * says that they cannot open it (`closed`), whichever it is. Who has a role on the whole project reads "not found".
 *
 * A component mention (DOC-3) is stored with its name's key (NFC, lower case) as its ref, so `#billingservice` and
 * `#BillingService` name the same component; its chip says the defining document's title and the block's kind.
 *
 * Everything here reads only the document's own project, which anyone who can read the document may read (SPC-01's
 * project role gives `specs.document.read`, SAG-02's `knowledge.read` and SAG-05's `feedback.read` alike).
 */
import type { OrgTx } from '@nexgile/db'
import { MENTION_LIMITS, type Backlink, type DocumentMention, type MentionTarget, type MentionTargetKind } from '@nexgile/platform-client'
import { agentChatHeadingSlugs } from '@nexgile/shared/specs/agent-chat-prompt'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { headingOfHref, parseItemMention, type ItemMentionKind } from '@nexgile/spec-editor/mentions'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { filesNotSharedWith, ofProject } from '../../knowledge/shared/rule.ts'
import { effectiveAccess, findLiveDocumentProject } from '../authz.ts'
import { designRoots, documentFilePath } from './export-path.ts'
import type { FoundLink } from './links.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An item mention as stored: the item and the first link that names it. */
export interface StoredMention {
  kind: ItemMentionKind
  ref: string
  href: string
}

/**
 * The item mentions of a document's links (see the file comment): those whose address names an item of the project
 * `projectKey` in an organisation of `slugs`, each item once, in order. Pure.
 */
export function itemMentionsOfLinks(links: readonly FoundLink[], slugs: ReadonlySet<string>, projectKey: string): StoredMention[] {
  const out: StoredMention[] = []
  const seen = new Set<string>()
  for (const link of links) {
    if (out.length >= MENTION_LIMITS.stored) break
    if (link.referencePath !== null) continue
    const m = parseItemMention(link.href)
    if (!m || m.projectKey !== projectKey || !slugs.has(m.orgSlug)) continue
    const ref = mentionRef(m.kind, m.ref)
    if ([...ref].length > 64) continue
    const key = `${m.kind}:${ref}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ kind: m.kind, ref, href: link.href })
  }
  return out
}

/** The ref an item mention is stored and found by: a component's name's key (see the file comment), else the ref as read. */
export const mentionRef = (kind: ItemMentionKind, ref: string): string => (kind === 'component' ? designBlockNameKey(ref) : ref)

/** Whether any link of the document could be an item mention at all (an address of the web app's shape). */
const mayMention = (links: readonly FoundLink[]) => links.some((l) => l.referencePath === null && parseItemMention(l.href) !== null)

/**
 * Stores the item mentions of the document's current links (`found`, read by `rebuildDocumentLinks` under its lock).
 * Writes nothing when they are the ones stored. Returns whether they changed.
 */
export async function rebuildDocumentMentions(tx: OrgTx, documentId: string, projectId: string, found: readonly FoundLink[]): Promise<boolean> {
  const stored = await tx.named('specs.mentions.stored')<StoredMention>`
    select target_kind as kind, target_ref as ref, href from spec_document_mentions
    where org_id = ${tx.orgId} and document_id = ${documentId} order by position`
  const where = mayMention(found) ? await mentionedFrom(tx, projectId) : null
  const next: StoredMention[] = where ? itemMentionsOfLinks(found, where.slugs, where.key) : []
  const same = next.length === stored.length && next.every((m, i) => m.kind === stored[i]!.kind && m.ref === stored[i]!.ref && m.href === stored[i]!.href)
  if (same) return false
  await tx.named('specs.mentions.clear')`delete from spec_document_mentions where org_id = ${tx.orgId} and document_id = ${documentId}`
  await insertMentions(tx, projectId, new Map([[documentId, next]]))
  return true
}

/** BIG-1: the mentions of documents that this transaction made, by their links. */
export async function storeMentionsOfNew(tx: OrgTx, projectId: string, found: ReadonlyMap<string, readonly FoundLink[]>): Promise<void> {
  const naming = [...found].filter(([, links]) => mayMention(links))
  const where = naming.length > 0 ? await mentionedFrom(tx, projectId) : null
  if (where) await insertMentions(tx, projectId, new Map(naming.map(([id, links]) => [id, itemMentionsOfLinks(links, where.slugs, where.key)])))
}

/** The key of the project, and every name that its organisation has or had in an address. */
async function mentionedFrom(tx: OrgTx, projectId: string): Promise<{ key: string; slugs: ReadonlySet<string> } | null> {
  const [where] = await tx.named('specs.mentions.where')<{ key: string; slugs: string[] }>`
    select p.key, array(
      select s.slug from org_slugs s where s.org_id = p.org_id
      union select o.slug from organizations o where o.id = p.org_id
    ) as slugs
    from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return where ? { key: where.key, slugs: new Set(where.slugs) } : null
}

async function insertMentions(tx: OrgTx, projectId: string, mentions: ReadonlyMap<string, readonly StoredMention[]>): Promise<void> {
  const rows = [...mentions].flatMap(([document, all]) => all.map((m, position) => ({ id: Bun.randomUUIDv7(), document, position, kind: m.kind, ref: m.ref, href: m.href })))
  if (rows.length === 0) return
  await tx.named('specs.mentions.insert')`
    insert into spec_document_mentions (id, org_id, project_id, document_id, position, target_kind, target_ref, href)
    select r.id, ${tx.orgId}, ${projectId}, r.document, r.position, r.kind, r.ref, r.href
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, document uuid, position int, kind text, ref text, href text)`
}

// ── "Mentioned in" ──────────────────────────────────────────────────────────

/**
 * The live documents of the project that mention the item (`kind`, `ref`: its key, or a knowledge file's id), in the
 * order of SPC-09's backlinks (project documents first, then by spec), each with its links to it.
 */
export async function mentionedIn(tx: OrgTx, projectId: string, kind: ItemMentionKind, name: string): Promise<Backlink[]> {
  const ref = mentionRef(kind, name)
  const rows = await tx.named('specs.mentions.mentioned_in')<{
    documentId: string
    kind: SpecDocumentKind
    title: string
    name: string | null
    specId: string | null
    specSlug: string | null
    specTitle: string | null
    href: string
  }>`
    select m.document_id as "documentId", d.kind, d.title, d.name, d.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", m.href
    from spec_document_mentions m
    join spec_documents d on d.org_id = m.org_id and d.id = m.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and m.target_kind = ${kind} and m.target_ref = ${ref}
      and (d.spec_id is null or s.deleted_at is null)
    order by (d.spec_id is not null), s.slug, d.kind, d.name, d.id
    limit ${MENTION_LIMITS.mentionedIn}`
  return rows.map(({ href, ...d }) => ({ ...d, links: [{ href, lineFrom: null, lineTo: null }] }))
}

// ── the chips ───────────────────────────────────────────────────────────────

interface ItemRow {
  kind: ItemMentionKind
  ref: string
  href: string
  title: string | null
  status: string | null
}

interface DocumentLinkRow {
  href: string
  documentId: string
  kind: SpecDocumentKind
  title: string
  name: string | null
  specSlug: string | null
  specTitle: string | null
  markdown: string | null
  /** The document or its spec was deleted. */
  isGone: boolean
}

/** A link to a document that is deleted, or closed to the reader: nothing of it but the address, which the text has anyway. */
const goneDocument = (href: string): DocumentMention => ({ href, target: 'document', ref: null, documentId: null, documentKind: null, documentName: null, specSlug: null, heading: null, title: null, status: null, found: false })

/** Whether the transaction's person has no role on the whole project: only on a part of it, or on this document (SGN-7). */
async function seesPart(tx: OrgTx, projectId: string): Promise<boolean> {
  if (tx.areasOf === undefined) return false
  const project = await findLiveDocumentProject(tx, projectId)
  if (!project) return true
  const { role, areas } = await effectiveAccess(tx, { userId: tx.areasOf }, project)
  return role === null || areas === true
}

/**
 * A document's mentions as its chips show them (see the file comment): its stored item mentions with their item's
 * title and status now, then its links to other documents with the document's title and, for a heading link, whether
 * the heading is still there. Null for a document that is gone.
 */
export async function documentMentions(tx: OrgTx, documentId: string): Promise<DocumentMention[] | null> {
  const [doc] = await tx.named('specs.mentions.document')<{ projectId: string }>`
    select project_id as "projectId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  if (!doc) return null
  const items = await tx.named('specs.mentions.items')<ItemRow>`
    select m.target_kind as kind, m.target_ref as ref, m.href,
      case m.target_kind
        when 'work_item' then (select w.title from work_items w where w.org_id = m.org_id and w.project_id = m.project_id and w.number::text = split_part(m.target_ref, '-', 2))
        when 'feedback' then (select f.title from feedback_items f where f.org_id = m.org_id and f.project_id = m.project_id and f.number::text = split_part(m.target_ref, '-', 2))
        when 'theme' then (select t.title from feedback_themes t where t.org_id = m.org_id and t.project_id = m.project_id and t.number::text = split_part(m.target_ref, '-', 2))
        when 'knowledge' then (select f.name from knowledge_files f where f.org_id = m.org_id and f.id::text = m.target_ref and ${ofProject(tx, doc.projectId)} and f.status <> 'deleted')
        when 'component' then (select left(d.title, 1000) from spec_design_components c join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
                               left join specs s on s.org_id = d.org_id and s.id = d.spec_id
                               where c.org_id = m.org_id and c.project_id = m.project_id and c.name_key = m.target_ref and (d.spec_id is null or s.deleted_at is null)
                               order by (d.spec_id is not null), d.name, d.id, c.position limit 1)
      end as title,
      case m.target_kind
        when 'work_item' then (select w.status from work_items w where w.org_id = m.org_id and w.project_id = m.project_id and w.number::text = split_part(m.target_ref, '-', 2))
        when 'feedback' then (select f.status from feedback_items f where f.org_id = m.org_id and f.project_id = m.project_id and f.number::text = split_part(m.target_ref, '-', 2))
        when 'theme' then (select t.status from feedback_themes t where t.org_id = m.org_id and t.project_id = m.project_id and t.number::text = split_part(m.target_ref, '-', 2))
        when 'knowledge' then (select f.status from knowledge_files f where f.org_id = m.org_id and f.id::text = m.target_ref and ${ofProject(tx, doc.projectId)} and f.status <> 'deleted')
        when 'component' then (select c.kind from spec_design_components c join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
                               left join specs s on s.org_id = d.org_id and s.id = d.spec_id
                               where c.org_id = m.org_id and c.project_id = m.project_id and c.name_key = m.target_ref and (d.spec_id is null or s.deleted_at is null)
                               order by (d.spec_id is not null), d.name, d.id, c.position limit 1)
      end as status
    from spec_document_mentions m
    where m.org_id = ${tx.orgId} and m.document_id = ${documentId}
    order by m.position`
  const documents = await tx.named('specs.mentions.documents')<DocumentLinkRow>`
    select l.href, t.id as "documentId", t.kind, t.title, t.name, s.slug as "specSlug", s.title as "specTitle",
           case when position('#' in l.href) > 0 then t.markdown end as markdown,
           (t.deleted_at is not null or s.deleted_at is not null) as "isGone"
    from spec_document_links l
    join spec_documents t on t.org_id = l.org_id and t.id = l.target_document_id
    left join specs s on s.org_id = t.org_id and s.id = t.spec_id
    where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and l.kind = 'document'
    order by l.position
    limit ${MENTION_LIMITS.documentChips}`
  const headings = new Map<string, Set<string>>()
  // SRC-8: files that are shared with other projects now, not with this one
  const notShared = await filesNotSharedWith(tx, doc.projectId, items.flatMap((r) => (r.kind === 'knowledge' && r.title === null && UUID.test(r.ref) ? [r.ref] : [])))
  const part = (items.some((r) => r.title === null) || documents.some((d) => d.isGone)) && (await seesPart(tx, doc.projectId))
  const out: DocumentMention[] = items.map((r) => ({
    href: r.href,
    target: r.kind,
    ref: r.ref,
    documentId: null,
    documentKind: null,
    documentName: null,
    specSlug: null,
    heading: null,
    title: r.title,
    status: r.status,
    found: r.title !== null,
    ...(notShared.has(r.ref) ? { notShared: true as const } : part && r.title === null ? { closed: true as const } : {}),
  }))
  if (tx.areasOf) {
    // SGN-7: links to documents that are not in the reader's part
    const closed = await tx.named('specs.mentions.closed')<{ href: string }>`
      select l.href from spec_document_links l
      where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and l.kind = 'document' and l.target_document_id is not null
        and not exists (select 1 from spec_documents t where t.org_id = l.org_id and t.id = l.target_document_id)
      order by l.position limit ${MENTION_LIMITS.documentChips}`
    for (const { href } of closed) out.push({ ...goneDocument(href), closed: true })
  }
  for (const d of documents) {
    if (d.isGone) {
      out.push({ ...goneDocument(d.href), ...(part ? { closed: true as const } : {}) })
      continue
    }
    const heading = headingOfHref(d.href)
    let found = true
    if (heading !== null) {
      let slugs = headings.get(d.documentId)
      if (!slugs) {
        slugs = new Set(agentChatHeadingSlugs(d.markdown ?? ''))
        headings.set(d.documentId, slugs)
      }
      found = slugs.has(heading)
    }
    out.push({
      href: d.href,
      target: 'document',
      ref: null,
      documentId: d.documentId,
      documentKind: d.kind,
      documentName: d.name,
      specSlug: d.specSlug,
      heading,
      title: d.title,
      ...(d.specTitle === null ? {} : { specTitle: d.specTitle }),
      status: null,
      found,
    })
  }
  return out
}

// ── the picker ──────────────────────────────────────────────────────────────

/**
 * The LIKE pattern of a query: its words in their order, with anything between them (`late train requirements` finds
 * "Compensation for a late train: Requirements"). `%`, `_` and `\` are taken literally.
 */
export const likeOf = (q: string): string =>
  `%${q
    .replace(/[\\%_]/g, (c) => `\\${c}`)
    .split(/\s+/)
    .join('%')}%`

/**
 * What `@` offers for `q` in the project (see the file comment): each kind's best matches, a title that starts with
 * the query first, then the shorter title. A work item, feedback item or theme is also found by its key (`NEX-41`,
 * `41`; a whole key finds its own kind only). `more` names the kinds of which others match too.
 */
export async function mentionTargets(tx: OrgTx, projectId: string, q: string, kinds: readonly MentionTargetKind[]): Promise<{ items: MentionTarget[]; more: MentionTargetKind[] }> {
  const query = q.trim()
  const like = likeOf(query)
  const prefix = `${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const byKey = /^(?:([A-Za-z][A-Za-z0-9]{0,5})-)?(\d{1,9})$/.exec(query)
  // one more than is given, to know whether there are others
  const take = MENTION_LIMITS.targetsPerKind + 1
  const want = new Set(kinds)
  const out: MentionTarget[] = []
  const more: MentionTargetKind[] = []
  const given = <T>(kind: MentionTargetKind, rows: readonly T[]): readonly T[] => {
    if (rows.length === take) more.push(kind)
    return rows.slice(0, take - 1)
  }
  const [project] = await tx.named('specs.mentions.targets.project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  if (!project) return { items: out, more }

  if (want.has('document')) {
    const roots = await designRoots(tx, projectId)
    const rows = await tx.named('specs.mentions.targets.documents')<{
      id: string
      kind: SpecDocumentKind
      title: string
      name: string | null
      exportPath: string | null
      specSlug: string | null
      specTitle: string | null
    }>`
      select d.id, d.kind, d.title, d.name, d.export_path as "exportPath", s.slug as "specSlug", s.title as "specTitle"
      from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
        and d.kind <> 'knowledge'
        -- the first is the name the picker shows, "<spec>: <document>", so typing what one sees finds it
        and (concat_ws(': ', s.title, d.title) ilike ${like} or d.name ilike ${like} or s.slug ilike ${like})
      -- A project document has no spec, so s.title ilike is null, and so is the "or" when the title of the document
      -- does not start with the query. Null sorts first in desc, ahead of every title that does: the built-in skills
      -- of SSK-3.1 (Review design) came before the Design of a spec, which 8 such skills could push off the list.
      order by coalesce(d.title ilike ${prefix} or s.title ilike ${prefix}, false) desc, length(coalesce(s.title, d.title)), d.id
      limit ${take}`
    for (const r of given('document', rows)) {
      out.push({
        kind: 'document',
        ref: null,
        documentId: r.id,
        documentKind: r.kind,
        documentName: r.name,
        specSlug: r.specSlug,
        specTitle: r.specTitle,
        title: r.title,
        status: null,
        path: documentFilePath(roots, r),
      })
    }
  }

  const prefixes = { work_item: project.key, feedback: 'FB', theme: 'THM' }
  // a whole key names one kind (`FB-3` is no work item); a bare number, or a prefix that is none of these, any of them
  const named = byKey?.[1] ? Object.entries(prefixes).find(([, key]) => key.toUpperCase() === byKey[1]!.toUpperCase())?.[0] : undefined
  const keyed = async (kind: 'work_item' | 'feedback' | 'theme') => {
    const digits = byKey && (named === undefined || named === kind) ? byKey[2]! : null
    const rows =
      kind === 'work_item'
        ? await tx.named('specs.mentions.targets.work_items')<{ id: string; number: number; title: string; status: string }>`
            select id, number, title, status from work_items
            where org_id = ${tx.orgId} and project_id = ${projectId} and (title ilike ${like} or number::text = ${digits ?? ''})
            order by (number::text = ${digits ?? ''}) desc, (title ilike ${prefix}) desc, number desc limit ${take}`
        : kind === 'feedback'
          ? await tx.named('specs.mentions.targets.feedback')<{ id: string; number: number; title: string; status: string }>`
              select id, number, title, status from feedback_items
              where org_id = ${tx.orgId} and project_id = ${projectId} and (title ilike ${like} or number::text = ${digits ?? ''})
              order by (number::text = ${digits ?? ''}) desc, (title ilike ${prefix}) desc, number desc limit ${take}`
          : await tx.named('specs.mentions.targets.themes')<{ id: string; number: number; title: string; status: string }>`
              select id, number, title, status from feedback_themes
              where org_id = ${tx.orgId} and project_id = ${projectId} and (title ilike ${like} or number::text = ${digits ?? ''})
              order by (number::text = ${digits ?? ''}) desc, (title ilike ${prefix}) desc, number desc limit ${take}`
    for (const r of given(kind, rows)) out.push(item(kind, `${prefixes[kind]}-${r.number}`, r.title, r.status, r.id))
  }
  if (want.has('work_item')) await keyed('work_item')
  if (want.has('knowledge')) {
    const rows = await tx.named('specs.mentions.targets.knowledge')<{ id: string; name: string; status: string; ofOrganisation: boolean }>`
      select f.id, f.name, f.status, f.project_id is null as "ofOrganisation" from knowledge_files f
      where f.org_id = ${tx.orgId} and ${ofProject(tx, projectId)} and f.status <> 'deleted' and f.name ilike ${like}
      order by (f.name ilike ${prefix}) desc, (f.project_id is null), length(f.name), f.id limit ${take}`
    for (const r of given('knowledge', rows)) out.push({ ...item('knowledge', r.id, r.name, r.status, r.id), ...(r.ofOrganisation ? { ofOrganisation: true as const } : {}) })
  }
  if (want.has('feedback')) await keyed('feedback')
  if (want.has('theme')) await keyed('theme')
  if (want.has('component')) {
    // each name once (its first definition), a name that starts with the query first, then the shorter name
    const rows = await tx.named('specs.mentions.targets.components')<{ name: string; kind: string; title: string }>`
      select name, kind, title from (
        select distinct on (c.name_key) c.name, c.name_key, c.kind, d.title
        from spec_design_components c
        join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
        left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and (d.spec_id is null or s.deleted_at is null) and c.name ilike ${like}
        order by c.name_key, (d.spec_id is not null), d.name, d.id, c.position
      ) n
      order by (name ilike ${prefix}) desc, length(name), name_key limit ${take}`
    for (const r of given('component', rows)) out.push({ ...item('component', r.name, r.name, r.kind), specTitle: r.title.slice(0, 200) })
  }
  return { items: out, more }
}

/** An item `@` offers; `itemId` (AGT-4.3) is the row's id, which Ask the agent's references name (none for a component). */
function item(kind: ItemMentionKind, ref: string, title: string, status: string, itemId: string | null = null): MentionTarget {
  return { kind, ref, documentId: null, documentKind: null, documentName: null, specSlug: null, specTitle: null, title, status, path: null, itemId }
}
