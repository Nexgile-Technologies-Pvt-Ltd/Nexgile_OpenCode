/**
 * What a guest sees of their own (SGN-2): the organisations they are a guest of, the documents given to them with what
 * waits for them, and one document with what an approval of it is about. Read in the guest's own transaction, which
 * shows nothing else; only where an approval stands is read in the organisation's (`readGuestSigning`), for the
 * documents the database says are theirs.
 */
import type { Db } from '@nexgile/db'
import { GUEST_LIMITS, type GuestApprovalState, type GuestDocument, type GuestDocumentDetail, type GuestDocuments, type GuestOrgs } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { guestDocuments, guestOrgIds, guestRoleProjects, type GuestDocument as Given } from '../../authz/guest.ts'
import { ApiError } from '../../http/errors.ts'
import { readGuestSigning, type GuestSigning } from '../approvals.ts'
import { actionsOfGuestRole, type SpecsActor } from '../authz.ts'
import { lastDayOf } from './store.ts'

/** The organisations somebody is a guest of now. */
export async function readGuestOrgs(db: Db, userId: string): Promise<GuestOrgs> {
  const [ids, projects] = await db.withUser(userId, async (tx) => [await guestOrgIds(tx), await guestRoleProjects(tx)] as const, { name: 'guests.orgs' })
  const items: GuestOrgs['items'] = []
  for (const orgId of ids.slice(0, 100)) {
    const [org] = await db.withGuest(orgId, userId, (tx) => tx.named('guests.org_name')<{ orgId: string; slug: string; name: string }>`
      select id as "orgId", slug::text as slug, left(name, 200) as name from organizations where id = ${orgId}`, { name: 'guests.orgs' })
    const theirs = projects.filter((p) => p.orgId === orgId).map(({ orgId: _orgId, ...p }) => p).slice(0, 100)
    if (org) items.push({ ...org, ...(theirs.length > 0 ? { projects: theirs } : {}) })
  }
  return { items: items.sort((a, b) => a.name.localeCompare(b.name) || a.orgId.localeCompare(b.orgId)) }
}

interface TextRow {
  id: string
  title: string
  kind: SpecDocumentKind
  name: string | null
  specId: string | null
  specTitle: string | null
  lock: GuestDocumentDetail['lock']
  updatedAt: Date
}

/** What waits for the guest comes first. */
const WAITS: ReadonlySet<GuestApprovalState | null> = new Set<GuestApprovalState>(['turn', 'changed'])

interface Read {
  org: GuestDocuments['org']
  given: Given[]
  texts: TextRow[]
}

async function read(db: Db, orgId: string, userId: string, documentId: string | null): Promise<Read> {
  return db.withGuest(
    orgId,
    userId,
    async (tx) => {
      const [org] = await tx.named('guests.org_name')<GuestDocuments['org']>`select id, slug::text as slug, left(name, 200) as name from organizations where id = ${orgId}`
      if (!org) throw new ApiError('not_found')
      const given = (await guestDocuments(tx, userId)).filter((d) => documentId === null || d.documentId === documentId)
      const texts = await tx.named('guests.texts')<TextRow>`
        select d.id, left(d.title, 800) as title, d.kind, d.name, d.spec_id as "specId", left(s.title, 800) as "specTitle", d.lock, d.updated_at as "updatedAt"
        from spec_documents d left join specs s on s.id = d.spec_id
        where ${documentId}::uuid is null or d.id = ${documentId}::uuid
        order by d.updated_at desc, d.id desc`
      return { org, given, texts }
    },
    { name: 'guests.documents' },
  )
}

/** What may keep a guest from approving, as far as it is switched on: open points (REG-1.3), and the impact nobody looked at (IMP-1). */
export interface GuestBlocks {
  openPoints?: boolean
  impact?: boolean
  /** Of the impact: whether what looks wrong on purpose has to be looked at too (IMP-7). */
  oddities?: boolean
}
const signingOf = (db: Db, orgId: string, actor: SpecsActor, given: readonly Given[], blocks: GuestBlocks = {}) => db.withOrg(orgId, (tx) => readGuestSigning(tx, actor, given, blocks), { userId: actor.userId, name: 'guests.signing' })

function documentJson(text: TextRow, given: Given, signing: GuestSigning | undefined): GuestDocument {
  return {
    documentId: text.id,
    title: text.title,
    kind: text.kind,
    name: text.name,
    specId: text.specId,
    specTitle: text.specTitle,
    role: given.role,
    endsOn: lastDayOf(given.endsAt),
    updatedAt: new Date(text.updatedAt).toISOString(),
    approval: signing?.state ?? null,
  }
}

/** The guest's page: every document given to them. */
export async function listGuestDocuments(db: Db, orgId: string, actor: SpecsActor): Promise<GuestDocuments> {
  const { org, given, texts } = await read(db, orgId, actor.userId, null)
  const signing = await signingOf(db, orgId, actor, given)
  const items = texts.flatMap((text) => {
    const g = given.find((x) => x.documentId === text.id)
    return g ? [documentJson(text, g, signing.get(text.id))] : []
  })
  return { org, items: [...items.filter((i) => WAITS.has(i.approval)), ...items.filter((i) => !WAITS.has(i.approval))].slice(0, GUEST_LIMITS.documentsListed) }
}

/** One of them, or 404. */
export async function getGuestDocument(db: Db, orgId: string, actor: SpecsActor, documentId: string, blocks: GuestBlocks): Promise<GuestDocumentDetail> {
  const { given: [given], texts: [text] } = await read(db, orgId, actor.userId, documentId)
  if (!given || !text) throw new ApiError('not_found')
  const signing = (await signingOf(db, orgId, actor, [given], blocks)).get(documentId)
  return {
    ...documentJson(text, given, signing),
    projectId: given.projectId,
    lock: text.lock,
    allowed: actionsOfGuestRole(given.role),
    signing: signing
      ? {
          ...signing,
          approvals: signing.approvals.slice(0, 200).map((a) => ({
            id: a.id,
            name: a.displayName,
            guestDomain: a.guest?.domain ?? null,
            ...(a.standingInFor ? { standingInFor: { name: a.standingInFor.displayName } } : {}),
            stepName: a.step?.name ?? null,
            mine: a.userId === actor.userId,
            outdated: a.outdated === true,
            at: a.createdAt,
          })),
        }
      : null,
  }
}
