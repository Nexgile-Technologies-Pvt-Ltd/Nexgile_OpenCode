/**
 * What a guest sees of their own (SGN-2): the organisations they are a guest of, the documents given to them with what
 * waits for them, and one document with what an approval of it is about. Read in the guest's own transaction, which
 * shows nothing else; only where an approval stands is read in the organisation's (`readGuestSigning`), for the
 * documents the database says are theirs.
 */
import type { Db, Tx } from '@nexgile/db'
import { GUEST_LIMITS, type GuestApprovalState, type GuestDocument, type GuestDocumentDetail, type GuestDocuments, type GuestOrgs } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { guestDocuments, guestOrgIds, guestRoleProjects, type GuestDocument as Given } from '../../authz/guest.ts'
import { ApiError } from '../../http/errors.ts'
import { readGuestSigning, type GuestSigning } from '../approvals.ts'
import { actionsOfGuestRole, commentsInDocuments, type SpecsActor } from '../authz.ts'
import { switchedOffProjects, type SwitchedOffRow } from '../parity/closing/store.ts'
import { aroundOf, isOnePage, linksToOwn, placesOf, type Placed } from './places.ts'
import { lastDayOf } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** The URL names that the organisations of a guest had before, the last one first: a link with one of them leads on. */
const formerSlugs = (tx: Tx) => tx.named('guests.former_slugs')<{ orgId: string; slug: string }>`
  select org_id as "orgId", slug::text as slug from org_slugs where released_at is not null and org_id in (select g.org_id from guest_orgs() g) order by released_at desc limit 200`

/** The organisations somebody is a guest of now. */
export async function readGuestOrgs(db: Db, userId: string): Promise<GuestOrgs> {
  const [ids, projects, former] = await db.withUser(userId, async (tx) => [await guestOrgIds(tx), await guestRoleProjects(tx), await formerSlugs(tx)] as const, { name: 'guests.orgs' })
  const items: GuestOrgs['items'] = []
  for (const orgId of ids.slice(0, 100)) {
    const [org] = await db.withGuest(orgId, userId, (tx) => tx.named('guests.org_name')<{ orgId: string; slug: string; name: string }>`
      select id as "orgId", slug::text as slug, left(name, 200) as name from organizations where id = ${orgId}`, { name: 'guests.orgs' })
    const given = projects.filter((p) => p.orgId === orgId).map(({ orgId: _orgId, ...p }) => p).slice(0, 100)
    const off = given.length > 0 ? await switchedOffOf(db, orgId, given.map((p) => p.id)) : null
    const theirs = given.map((p) => ({ ...p, ...offOn(off?.get(p.id), commentsInDocuments(p.role)) }))
    const before = former.filter((s) => s.orgId === orgId).map((s) => s.slug).slice(0, 20)
    if (org) items.push({ ...org, ...(before.length > 0 ? { formerSlugs: before } : {}), ...(theirs.length > 0 ? { projects: theirs } : {}) })
  }
  return { items: items.sort((a, b) => compareNames(a.name, b.name) || a.orgId.localeCompare(b.orgId)) }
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

/** RPL-9: those of the projects whose system was switched off. Read for the organisation, as what stands in the guest's own projects is. */
const switchedOffOf = (db: Db, orgId: string, projectIds: readonly string[]) => db.withOrg(orgId, (tx) => switchedOffProjects(tx, [...new Set(projectIds)]), { name: 'guests.switched_off' })
/** Everybody only reads there. Who may still comment was read a moment before the closing: then all of the answer is from before it. */
const offOn = (row: SwitchedOffRow | undefined, mayComment: boolean) => (row && !mayComment ? { switchedOffOn: row.on } : {})

/** What waits for the guest comes first. */
const WAITS: ReadonlySet<GuestApprovalState | null> = new Set<GuestApprovalState>(['turn', 'changed'])

interface Read {
  org: GuestDocuments['org']
  /** Every document they may open. */
  all: Given[]
  /** Of those, the one that was asked for, or all. */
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
      const all = await guestDocuments(tx, userId)
      const given = all.filter((d) => documentId === null || d.documentId === documentId)
      const texts = await tx.named('guests.texts')<TextRow>`
        select d.id, left(d.title, 800) as title, d.kind, d.name, d.spec_id as "specId", left(s.title, 800) as "specTitle", d.lock, d.updated_at as "updatedAt"
        from spec_documents d left join specs s on s.id = d.spec_id
        where ${documentId}::uuid is null or d.id = ${documentId}::uuid
        order by d.updated_at desc, d.id desc`
      return { org, all, given, texts }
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

function documentJson(text: TextRow, given: Given, signing: GuestSigning | undefined, place: Placed | undefined, off: ReadonlyMap<string, SwitchedOffRow>): GuestDocument {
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
    underId: place?.underId ?? null,
    written: place?.written ?? true,
    ...offOn(off.get(given.projectId), actionsOfGuestRole(given.role).includes('document.comment')),
  }
}

/** The guest's page: every document given to them. */
export async function listGuestDocuments(db: Db, orgId: string, actor: SpecsActor): Promise<GuestDocuments> {
  const { org, given, texts } = await read(db, orgId, actor.userId, null)
  const signing = await signingOf(db, orgId, actor, given)
  const places = await placesOf(db, orgId, given.map((g) => g.documentId))
  const off = await switchedOffOf(db, orgId, given.map((g) => g.projectId))
  const [grants, titles] = [new Map(given.map((g) => [g.documentId, g])), new Map(texts.map((t) => [t.id, t]))]
  const items = places.flatMap((place) => {
    const [g, text] = [grants.get(place.id), titles.get(place.id)]
    return g && text ? [documentJson(text, g, signing.get(place.id), place, off)] : []
  })
  return { org, items: [...items.filter((i) => WAITS.has(i.approval)), ...items.filter((i) => !WAITS.has(i.approval))].slice(0, GUEST_LIMITS.documentsListed) }
}

/** The spec and the phase whose text it is, when an approval of it is asked of the guest: null otherwise, and 404 for a document that is not theirs. */
export async function guestPhase(db: Db, orgId: string, actor: SpecsActor, documentId: string): Promise<{ specId: string; phase: GuestSigning['phase'] } | null> {
  const { given: [given] } = await read(db, orgId, actor.userId, documentId)
  if (!given) throw new ApiError('not_found')
  const signing = (await signingOf(db, orgId, actor, [given])).get(documentId)
  return signing && given.specId ? { specId: given.specId, phase: signing.phase } : null
}

/** One of them, or 404. `origins`: where the app is, so that an address of one of its pages is known in the text. */
export async function getGuestDocument(db: Db, orgId: string, actor: SpecsActor, documentId: string, blocks: GuestBlocks, origins: readonly string[]): Promise<GuestDocumentDetail> {
  const { all, given: [given], texts: [text] } = await read(db, orgId, actor.userId, documentId)
  if (!given || !text) throw new ApiError('not_found')
  const signing = (await signingOf(db, orgId, actor, [given], blocks)).get(documentId)
  const near = all.filter((d) => d.projectId === given.projectId).map((d) => d.documentId)
  const places = await placesOf(db, orgId, near)
  return {
    ...documentJson(text, given, signing, places.find((p) => p.id === documentId), await switchedOffOf(db, orgId, [given.projectId])),
    around: aroundOf(places, documentId),
    links: await linksToOwn(db, orgId, documentId, near, origins),
    projectId: given.projectId,
    lock: text.lock,
    ...(text.kind === 'product' && (await isOnePage(db, orgId, documentId)) ? { onePage: true as const } : {}),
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
