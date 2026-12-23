/**
 * SRC-17 (#920): what the pages of a spec say. Of each phase, the version that was approved last, with its pictures and links,
 * is written into a folder of the file maker (doc-files), which makes a page of Confluence or a PDF of it.
 *
 * Nobody reads it with rights of their own here: an Admin of the project decided that its approved specs are published. So a
 * document shows what belongs to it, and nothing else: the pictures attached to documents of the project, and links.
 */
import { join } from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { DocFileDocument, PageBanner } from '../../doc-files/content.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { documentAttachment } from '../attachments.ts'
import { documentsLinkedIn } from '../design-docs/store.ts'
import { documentAddress, PictureFolder } from '../doc-files/collect.ts'
import { translator, type Translate } from '../doc-files/words.ts'
import { withSignatures } from '../signatures/print.ts'
import { documentPages, type ApprovedPhase } from './store.ts'

export interface Subject {
  project: { id: string; key: string; name: string; orgSlug: string }
  spec: { id: string; title: string; slug: string }
  phases: ApprovedPhase[]
  /** Of the days on the pages. */
  timeZone: string
}

export async function subjectOf(tx: OrgTx, specId: string): Promise<Omit<Subject, 'phases' | 'timeZone'> | null> {
  const [row] = await tx.named('specs.publishing.subject')<{ title: string; slug: string; projectId: string; key: string; name: string; orgSlug: string }>`
    select s.title, s.slug, p.id as "projectId", p.key, p.name, o.slug as "orgSlug" from specs s
      join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null join organizations o on o.id = s.org_id
    where s.org_id = ${tx.orgId} and s.id = ${specId} and s.deleted_at is null`
  return row ? { project: { id: row.projectId, key: row.key, name: row.name, orgSlug: row.orgSlug }, spec: { id: specId, title: row.title, slug: row.slug } } : null
}

export const dayOf = (at: Date, { timeZone }: Pick<Subject, 'timeZone'>): string => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone }).format(at)

/** What a document's page says of itself. */
export function phaseBanner(t: Translate, publicUrl: string, s: Subject, p: ApprovedPhase): PageBanner {
  const values = { version: p.revision, date: dayOf(p.approvedAt, s) }
  return {
    text: p.approvals === 0 ? t('specs.publishing.page.published', values) : t('specs.publishing.page.publishedBy', { ...values, count: p.approvals }),
    notice: p.current ? null : t('specs.publishing.page.newer'),
    link: { href: documentAddress(publicUrl, s.project, { id: p.documentId, kind: p.phase, name: null, specSlug: s.spec.slug })!, text: t('specs.publishing.page.back') },
  }
}

export const specBanner = (t: Translate, publicUrl: string, s: Subject): PageBanner => ({
  text: t('specs.publishing.page.spec'),
  notice: s.phases.some((p) => !p.current) ? t('specs.publishing.page.newer') : null,
  link: { href: `${publicUrl}/o/${s.project.orgSlug}/specs/${s.project.key}/s/${s.spec.slug}`, text: t('specs.publishing.page.back') },
})

/** Where a link to a document leads: to its page in the target, or null for the web app. */
export type LinkTo = (documentId: string, page: { title: string; url: string | null }) => string | null

/** The documents that the texts link to, and which of them the target holds. */
export async function readLinks(tx: OrgTx, targetId: string, s: Subject) {
  const byPhase = new Map<string, Map<string, string>>()
  for (const p of s.phases) byPhase.set(p.documentId, await documentsLinkedIn(tx, { id: p.documentId, projectId: s.project.id, kind: p.phase, name: null, specSlug: s.spec.slug, exportPath: null }, p.markdown))
  const ids = [...new Set([...byPhase.values()].flatMap((links) => [...links.values()]))]
  const documents = await tx.named('specs.publishing.linked')<{ id: string; kind: SpecDocumentKind; name: string | null; specSlug: string | null }>`
    select d.id, d.kind, d.name, s.slug as "specSlug" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${s.project.id} and d.deleted_at is null and d.id = any(${`{${ids.join(',')}}`}::uuid[])`
  return { byPhase, documents: new Map(documents.map((d) => [d.id, d])), pages: await documentPages(tx, targetId, ids) }
}
export type Links = Awaited<ReturnType<typeof readLinks>>

export interface ContentEnv {
  db: Db
  objects: Pick<ObjectsService, 'read'>
  publicUrl: string
}

/** Writes the documents of a spec into the maker's folder, each text and picture once. */
export class ContentFolder {
  private readonly pictures: PictureFolder
  private readonly taken = new Map<string, Pick<DocFileDocument, 'pictures' | 'videos'>>()

  constructor(
    private readonly env: ContentEnv,
    orgId: string,
    private readonly folder: string,
    private readonly s: Subject,
  ) {
    this.pictures = new PictureFolder(env, orgId, folder, (tx, id) => documentAttachment(tx, s.project.id, id))
  }

  /** The name of the document's file in the folder. */
  async write(p: ApprovedPhase, links: Links, to: LinkTo): Promise<string> {
    const { publicUrl } = this.env
    const attached = this.taken.get(p.documentId) ?? (await this.pictures.take(p.markdown))
    this.taken.set(p.documentId, attached)
    const leads = [...(links.byPhase.get(p.documentId) ?? [])].flatMap(([href, id]) => {
      const page = links.pages.get(id)
      const d = links.documents.get(id)
      const address = (page && to(id, page)) ?? (d ? documentAddress(publicUrl, this.s.project, d) : null)
      return address === null ? [] : [[href, address] as const]
    })
    const content: DocFileDocument = { text: { markdown: withSignatures(p.markdown, p.signatures, translator()) }, changes: null, comments: [], ...attached, links: Object.fromEntries(leads) }
    const file = `document-${p.phase}.json`
    await Bun.write(join(this.folder, file), JSON.stringify(content))
    return file
  }

  /** What is in the pictures of a document: two texts can show different pictures at the same address. */
  async pictureMarks(p: ApprovedPhase): Promise<string[]> {
    const { pictures = {} } = this.taken.get(p.documentId) ?? {}
    return Promise.all(Object.values(pictures).map(async (name) => new Bun.CryptoHasher('sha256').update(await Bun.file(join(this.folder, name)).bytes()).digest('hex')))
  }
}
