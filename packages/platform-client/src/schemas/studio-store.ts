/**
 * The app store of Studio (#1775, docs/agents/app-store.md): projects to begin with. Those that come with Nexgile are in
 * `@nexgile/agent-spec/app-store`, so the page has them without a request. These routes are about the projects that an organisation puts in
 * for its own people, and about what a project was made from.
 *
 * Whoever may create projects puts one in. Others see it when an owner or admin has approved it, and so it is with every new version of it.
 * A version that waits, or was refused, is there for who put it in and for owners and admins; for everybody else it does not exist (404).
 *
 * Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /store                                      studio.store.list        studio.project.view
 * POST   /store                                      studio.store.putIn       studio.project.create
 * POST   /store/use                                  studio.store.use         studio.project.create
 * DELETE /store/:entryId                             studio.store.delete      studio.store.approve
 * POST   /store/:entryId/withdraw                    studio.store.withdraw    studio.store.approve
 * POST   /store/:entryId/bring-back                  studio.store.bringBack   studio.store.approve
 * GET    /store/:entryId/compare                     studio.store.compare     studio.project.view
 * GET    /store/:entryId/versions/:number/package    studio.store.package     studio.project.view
 * POST   /store/:entryId/versions/:number/decide     studio.store.decide      studio.store.approve
 * DELETE /store/:entryId/versions/:number            studio.store.takeBack    studio.project.create
 * GET    /projects/:projectId/store                  studio.store.origin      studio.project.view
 * POST   /projects/:projectId/store/take             studio.store.take        studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioComparison, StudioFile, StudioMessage, StudioPerson, StudioProject, StudioProjectDescription, StudioProjectTitle, StudioSaved, StudioUnitForNew, StudioUnitOfThing } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_STORE_LIMITS = {
  /** Entries of an organisation, those that were withdrawn too. */
  entries: 200,
  /** Approved versions of an entry that are kept. The oldest one goes when another one is approved. */
  versions: 30,
  /** Bytes of the files of all versions of an organisation. */
  storedBytes: 500 * 1024 * 1024,
  /** Characters. */
  note: 2_000,
  reason: 1_000,
  /** Places in the files that one refusal names. */
  places: 100,
} as const
const L = STUDIO_STORE_LIMITS

export const STUDIO_STORE_AREAS = ['customer-service', 'sales', 'people', 'finance', 'it', 'operations', 'legal'] as const
export const StudioStoreArea = z.enum(STUDIO_STORE_AREAS)
export type StudioStoreArea = z.infer<typeof StudioStoreArea>

const Count = z.number().int().min(0)
const Number_ = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const words = (max: number) => z.string().trim().max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

/** `StoreSummary` of `@nexgile/agent-spec/app-store`: what a project needs, what is in it, with whom people talk, and the first steps of its flow. */
export const StudioStoreSummary = z.strictObject({
  needs: z.strictObject({
    connections: z.array(z.strictObject({ name: z.string(), title: z.string(), kind: z.string() })),
    models: z.array(z.strictObject({ name: z.string(), description: z.string() })),
    roles: z.array(z.string()),
  }),
  holds: z.strictObject({ agents: Count, workflows: Count, rules: Count, actions: Count, documents: Count, tests: Count }),
  talks: z.array(z.string()).optional(),
  flow: z.strictObject({ workflow: z.string(), title: z.string(), steps: z.array(z.strictObject({ title: z.string(), kind: z.string() })), more: Count }).nullable(),
})
export type StudioStoreSummary = z.infer<typeof StudioStoreSummary>

export const STUDIO_STORE_STATES = ['waiting', 'approved', 'refused'] as const
export const StudioStoreVersion = z.strictObject({
  /** Counts up in an entry. Some are missing: those that were taken back, and the oldest ones. */
  number: Number_,
  state: z.enum(STUDIO_STORE_STATES),
  title: z.string(),
  description: z.string(),
  area: StudioStoreArea,
  /** What is new, in the words of who put it in. */
  note: z.string(),
  projectVersion: Number_,
  summary: StudioStoreSummary,
  files: Count,
  sizeBytes: Count,
  putInBy: StudioPerson.nullable(),
  putInAt: Timestamp,
  /** Null while it waits. */
  decided: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp, reason: z.string() }).nullable(),
})
export type StudioStoreVersion = z.infer<typeof StudioStoreVersion>

export const StudioStoreEntry = z.strictObject({
  id: Id,
  /** The project that it comes from, while that one is there. */
  projectId: Id.nullable(),
  /** The newest version that was approved: what the others see. */
  newest: StudioStoreVersion.nullable(),
  /** A version that waits or was refused. Only who put it in, and owners and admins, get it. */
  open: StudioStoreVersion.nullable(),
  /** Set when it is out of the store. Only owners and admins get such an entry. */
  withdrawn: z.strictObject({ at: Timestamp, by: StudioPerson.nullable() }).nullable(),
  /** Projects that were made from it and are there. */
  uses: Count,
  createdAt: Timestamp,
  unit: StudioUnitOfThing.optional(),
})
export type StudioStoreEntry = z.infer<typeof StudioStoreEntry>

export const StudioStoreList = z.strictObject({ entries: z.array(StudioStoreEntry).max(L.entries), limit: Count })
export type StudioStoreList = z.infer<typeof StudioStoreList>

export const StudioStorePutIn = z.strictObject({
  projectId: Id,
  version: Number_,
  /** The entry of which this is a new version. Without it, the project is a new entry. */
  entryId: Id.optional(),
  title: StudioProjectTitle,
  /** What it does, for somebody who does not know the project. */
  description: StudioProjectDescription.min(1),
  area: StudioStoreArea,
  note: words(L.note).default(''),
  /**
   * Only some people see the project (ORG-1), or only those of a unit and what they put it into is for others too (ORG-3), and the person says
   * that all of those may see and copy this version of it. Without it: 409 `private_project`.
   */
  ofPrivate: z.boolean().default(false),
})
export type StudioStorePutIn = z.input<typeof StudioStorePutIn>

/**
 * `details` of 400 `validation_failed` when something in the files keeps a project out of the store. `mistakes`: the check of the package found
 * errors. `private`: a secret, an address of a system, or a person of the organisation stands in it.
 */
export const STUDIO_STORE_PLACES = ['mistake', 'secret', 'address', 'person'] as const
export const StudioStoreRefusal = z.strictObject({
  reason: z.enum(['mistakes', 'private']),
  places: z.array(z.strictObject({
    file: z.string(),
    line: Count.nullable(),
    what: z.enum(STUDIO_STORE_PLACES),
    /** The mistake in a sentence, or what stands there. Null for a secret. */
    text: z.string().nullable(),
  })).max(L.places),
  total: Count,
})
export type StudioStoreRefusal = z.infer<typeof StudioStoreRefusal>

export const StudioStoreDecision = z
  .strictObject({ decision: z.enum(['approve', 'refuse']), reason: words(L.reason).default('') })
  .refine(({ decision, reason }) => decision === 'approve' || reason !== '', 'say why it is refused')
export type StudioStoreDecision = z.input<typeof StudioStoreDecision>

export const StudioStoreUse = z.strictObject({
  from: z.union([
    /** One of `READY` of `@nexgile/agent-spec/app-store`. */
    z.strictObject({ ready: z.string().min(1).max(64) }),
    /** An approved version of an entry. */
    z.strictObject({ entryId: Id, number: Number_ }),
    /** A version of a project that another organisation gave (LIB-4, `studio-given.ts`). */
    z.strictObject({ givenId: Id, number: Number_ }),
  ]),
  title: StudioProjectTitle,
  description: StudioProjectDescription.default(''),
  message: StudioMessage.default(''),
  unitId: StudioUnitForNew,
})
export type StudioStoreUse = z.input<typeof StudioStoreUse>

const Newer = z.strictObject({ number: Number_, at: Timestamp, note: z.string(), comparable: z.boolean() })

/** What a project was made from. */
export const StudioProjectOrigin = z.strictObject({
  origin: z
    .union([
      z.strictObject({ ready: z.string() }),
      z.strictObject({
        entryId: Id,
        /** The version whose changes the project has. */
        number: Number_,
        title: z.string(),
        /** Set when there is a newer one that was approved, and the entry is in the store. `comparable`: the first one is still kept. */
        newer: Newer.nullable(),
      }),
      z.strictObject({
        givenId: Id,
        /** The version whose changes the project has. */
        number: Number_,
        /** Null when the organisation that gave it is gone. */
        title: z.string().nullable(),
        maker: z.string().nullable(),
        newer: Newer.nullable(),
        /** Nobody can begin with it any more. The project stays as it is. `at` is null when the organisation that gave it is gone. */
        ended: z.strictObject({ by: z.enum(['maker', 'nexgile']), at: Timestamp.nullable(), reason: z.string() }).nullable(),
      }),
    ])
    .nullable(),
})
export type StudioProjectOrigin = z.infer<typeof StudioProjectOrigin>

export const StudioStoreTake = z.strictObject({
  /** The newest version of the project that the person saw. */
  base: Number_,
  /** The version of the entry, or of the project that another organisation gave, to take. */
  number: Number_,
  /** Where both changed the same place: `ask` refuses with every such place (409, `StudioSaveConflict`), `ours` leaves these files as they are here. */
  conflicts: z.enum(['ask', 'ours']).default('ask'),
  message: StudioMessage.default(''),
})
export type StudioStoreTake = z.input<typeof StudioStoreTake>

const STORE = '/api/v1/orgs/:orgId/studio/store'
const ENTRY = `${STORE}/:entryId` as const
const VERSION = `${ENTRY}/versions/:number` as const
const OF_PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId/store'
const ofOrg = z.strictObject({ orgId: Id })
const ofEntry = z.strictObject({ orgId: Id, entryId: Id })
const AskedNumber = z.coerce.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const ofVersion = z.strictObject({ orgId: Id, entryId: Id, number: AskedNumber })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })

export const STUDIO_STORE_ROUTES = {
  'studio.store.list': defineRoute({ ...studioRead, id: 'studio.store.list', method: 'GET', path: STORE, params: ofOrg, response: StudioStoreList }),
  'studio.store.putIn': defineRoute({ ...studioWrite, id: 'studio.store.putIn', ...STUDIO_PACKAGE_WORK, method: 'POST', path: STORE, params: ofOrg, body: StudioStorePutIn, response: StudioStoreEntry, status: 201, idempotency: 'supported' }),
  'studio.store.use': defineRoute({ ...studioWrite, id: 'studio.store.use', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${STORE}/use`, params: ofOrg, body: StudioStoreUse, response: StudioProject, status: 201, idempotency: 'supported' }),
  'studio.store.delete': defineRoute({ ...studioPeople('store'), id: 'studio.store.delete', method: 'DELETE', repeatable: true, path: ENTRY, params: ofEntry, response: z.undefined(), status: 204 }),
  'studio.store.withdraw': defineRoute({ ...studioPeople('store'), id: 'studio.store.withdraw', method: 'POST', repeatable: true, path: `${ENTRY}/withdraw`, params: ofEntry, response: StudioStoreEntry }),
  'studio.store.bringBack': defineRoute({ ...studioPeople('store'), id: 'studio.store.bringBack', method: 'POST', repeatable: true, path: `${ENTRY}/bring-back`, params: ofEntry, response: StudioStoreEntry }),
  /** Between two versions of an entry that the caller may see. */
  'studio.store.compare': defineRoute({ ...studioRead, id: 'studio.store.compare', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${ENTRY}/compare`, params: ofEntry, query: z.strictObject({ from: AskedNumber, to: AskedNumber }), response: StudioComparison }),
  'studio.store.package': defineRoute({ ...studioRead, id: 'studio.store.package', method: 'GET', path: `${VERSION}/package`, params: ofVersion, response: z.strictObject({ number: Number_, files: z.array(StudioFile.omit({ since: true })).max(STUDIO_PROJECT_LIMITS.files) }) }),
  'studio.store.decide': defineRoute({ ...studioPeople('store'), id: 'studio.store.decide', method: 'POST', repeatable: true, path: `${VERSION}/decide`, params: ofVersion, body: StudioStoreDecision, response: StudioStoreEntry }),
  'studio.store.takeBack': defineRoute({ ...studioWrite, id: 'studio.store.takeBack', method: 'DELETE', repeatable: true, path: VERSION, params: ofVersion, response: z.undefined(), status: 204 }),
  'studio.store.origin': defineRoute({ ...studioRead, id: 'studio.store.origin', method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectOrigin }),
  'studio.store.take': defineRoute({ ...studioWrite, id: 'studio.store.take', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/take`, params: ofProject, body: StudioStoreTake, response: StudioSaved, idempotency: 'supported' }),
} as const
