/**
 * What a requirement is worth, what it takes, and what fits before a date (SCP-11, docs/specs/scope.md). Beside each
 * requirement of a requirements document stand its importance (must, should, could, not now), its value, a rough effort,
 * who said so, and the requirements it needs. The Scope board shows those of a spec or of a planned release.
 *
 * GET   /api/v1/orgs/:orgId/spec-projects/:projectId/scope               specs.scope.get          document.read (?specId= or ?releaseId=)
 * PATCH /api/v1/orgs/:orgId/spec-projects/:projectId/scope/requirements  specs.scope.set          document.edit: one requirement
 * PUT   /api/v1/orgs/:orgId/spec-projects/:projectId/scope/plan          specs.scope.setPlan      document.edit: the days there are, the date
 * POST  /api/v1/orgs/:orgId/spec-projects/:projectId/scope/cut           specs.scope.cut          document.edit: takes the proposed cut, or takes it back
 * PUT   /api/v1/orgs/:orgId/spec-projects/:projectId/scope/settings      specs.scope.setSettings  project.manage: the days of a size, the share of "must"
 * GET   /api/v1/orgs/:orgId/documents/:documentId/scope                  specs.scope.document     document.read: what was decided about the requirements of its spec
 *
 * Two people who sort at once lose nothing: a change names only what it changes, with what stood there when the person
 * looked (`was`), and 409 `stale_revision` answers when that very thing is another one now. The cut is worked out by the
 * server (`cut`); taking it names the `digest` of what the person saw, and another state answers 409 `stale_revision` too.
 *
 * 422 `scope_need_invalid`: a requirement cannot need itself, or one that needs it. 422 `limit_reached`
 * (`requirements_per_scope`, `needs_per_requirement`). 403 `feature_disabled` for a change while `specs.scope` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

export const SCOPE_LIMITS = {
  /** Who said so. */
  saidByChars: 200,
  /** Requirements one board holds. */
  requirements: 3_000,
  /** Others that one requirement needs. */
  needs: 50,
  effortDaysMax: 10_000,
  capacityDaysMax: 100_000,
  /** A requirement's title as answers give it. */
  titleChars: 300,
} as const
const L = SCOPE_LIMITS

/** Kept in step with `@nexgile/spec-model/scope` (this package imports only zod). */
export const SCOPE_IMPORTANCE = ['must', 'should', 'could', 'not_now'] as const
export const ScopeImportance = z.enum(SCOPE_IMPORTANCE)
export type ScopeImportance = z.infer<typeof ScopeImportance>
export const SCOPE_EFFORT_SIZES = ['S', 'M', 'L'] as const
export type ScopeEffortSize = (typeof SCOPE_EFFORT_SIZES)[number]

const days = (max: number) => z.number().max(max).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4, { message: 'has at most two decimals' })
const EffortDays = days(L.effortDaysMax).min(0.01)

/** A size (the project says how many days it stands for), or days. */
export const ScopeEffort = z.union([z.strictObject({ size: z.enum(SCOPE_EFFORT_SIZES) }), z.strictObject({ days: EffortDays })])
export type ScopeEffort = z.infer<typeof ScopeEffort>

const SaidBy = z
  .string()
  .trim()
  .max(L.saidByChars)
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u, { message: 'must be one line without control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
  .nullable()
  .transform((s) => (s ? s : null))

/** What stands beside a requirement; null: nobody said it. */
const Fields = {
  importance: ScopeImportance.nullable(),
  /** 1 (little) to 5. */
  value: z.number().int().min(1).max(5).nullable(),
  effort: ScopeEffort.nullable(),
  /** Who said so, in words: a person, a department, a workshop. */
  saidBy: SaidBy,
}
export const SCOPE_FIELDS = ['importance', 'value', 'effort', 'saidBy'] as const
export type ScopeField = (typeof SCOPE_FIELDS)[number]
export const ScopeFields = z.strictObject(Fields).partial()
export type ScopeFields = z.infer<typeof ScopeFields>

/** What was decided about a requirement, as a release (SCP-4) and a change request (SCP-3) keep it. */
export const RequirementDecision = z.strictObject({
  importance: ScopeImportance.nullable(),
  value: z.number().int().min(1).max(5).nullable(),
  effort: ScopeEffort.nullable(),
  /** The effort in days, with what a size stood for then. */
  days: z.number().positive().nullable(),
})
export type RequirementDecision = z.infer<typeof RequirementDecision>

/** One requirement as a page shows it: by its ID and, where its number changed since, by its title. */
export const ScopePlace = z.strictObject({ documentId: Id, anchor: z.string().trim().min(1).max(200), title: z.string().max(1_000).default('') })
export type ScopePlace = z.input<typeof ScopePlace>

export const SetScopeBody = z
  .strictObject({
    ...ScopePlace.shape,
    set: ScopeFields.default({}),
    /** What stood there when the person looked, for everything in `set`. */
    was: ScopeFields.default({}),
    /** Requirements that this one needs from now on, or no longer. */
    addNeeds: z.array(ScopePlace).max(L.needs).default([]),
    removeNeeds: z.array(ScopePlace).max(L.needs).default([]),
  })
  .refine((b) => SCOPE_FIELDS.every((f) => (b.set[f] === undefined) === (b.was[f] === undefined)), { message: 'must say what stood there for everything it sets, and for nothing else', path: ['was'] })
  .refine((b) => Object.keys(b.set).length + b.addNeeds.length + b.removeNeeds.length > 0, { message: 'must change something' })
export type SetScopeBody = z.input<typeof SetScopeBody>

/** What a board is of: one spec, or everything a planned release takes. */
export const ScopeOf = z.union([z.strictObject({ specId: Id }), z.strictObject({ releaseId: Id })])
export type ScopeOf = z.infer<typeof ScopeOf>
export const ScopeQuery = z.strictObject({ specId: Id.optional(), releaseId: Id.optional() }).refine((q) => (q.specId === undefined) !== (q.releaseId === undefined), { message: 'must name a spec or a release' })
export type ScopeQuery = z.infer<typeof ScopeQuery>

const Capacity = days(L.capacityDaysMax).min(0).nullable()
export const ScopePlan = z.strictObject({
  /** The person days there are; null: nobody said it, and there is no cut line. */
  capacityDays: Capacity,
  /** The date it has to be ready by; a release's own date for a release. */
  until: z.iso.date().nullable(),
})
export type ScopePlan = z.infer<typeof ScopePlan>
/** `was`: the plan the person looked at. A release's date is changed on the release. */
export const SetScopePlanBody = z.strictObject({ of: ScopeOf, plan: ScopePlan, was: ScopePlan })
export type SetScopePlanBody = z.infer<typeof SetScopePlanBody>

export const ScopeCutBody = z.discriminatedUnion('action', [
  /** `takeAlso`: those below the line that would still fit stay too. */
  z.strictObject({ action: z.literal('take'), of: ScopeOf, digest: z.string().regex(/^[0-9a-f]{64}$/), takeAlso: z.boolean() }),
  /** Everything the last cuts moved, and nobody sorted since, is as it was before. */
  z.strictObject({ action: z.literal('undo'), of: ScopeOf }),
])
export type ScopeCutBody = z.infer<typeof ScopeCutBody>

export const ScopeSettings = z.strictObject({
  days: z.strictObject({ S: EffortDays, M: EffortDays, L: EffortDays }).refine((d) => d.S <= d.M && d.M <= d.L, { message: 'S must not be more than M, nor M more than L' }),
  /** The board warns when more than this share of the effort, in percent, is "must". */
  mustShare: z.number().int().min(1).max(100),
})
export type ScopeSettings = z.infer<typeof ScopeSettings>
/** `expected`: what the change was made from. When somebody changed it since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const SetScopeSettingsBody = ScopeSettings.extend({ expected: ScopeSettings.optional() })
export type SetScopeSettingsBody = z.infer<typeof SetScopeSettingsBody>

const PersonName = z.string().max(200).nullable()
const Title = z.string().max(L.titleChars + 1)
/** Names a requirement inside one answer. */
const Key = z.string().max(240)

export const ScopeRequirement = z.strictObject({
  key: Key,
  documentId: Id,
  specId: Id,
  anchor: z.string().max(200),
  title: Title,
  importance: ScopeImportance.nullable(),
  value: z.number().int().min(1).max(5).nullable(),
  effort: ScopeEffort.nullable(),
  /** The effort in days; null without one: it is counted nowhere. */
  days: z.number().positive().nullable(),
  saidBy: z.string().max(L.saidByChars * 4).nullable(),
  /** The person who wrote it down last. */
  decided: z.strictObject({ byName: PersonName, at: Timestamp }).nullable(),
  /** Its importance before a person took a cut that moved it. */
  cutFrom: z.enum([...SCOPE_IMPORTANCE, 'unsorted']).nullable(),
  /** The keys of those it needs, also of one that is not on this board. */
  needs: z.array(Key).max(L.needs),
  /** Open work items of it. */
  openItems: z.number().int().min(0),
})
export type ScopeRequirement = z.infer<typeof ScopeRequirement>

const CutState = z.enum(['in', 'also', 'out'])
export const ScopeCut = z.strictObject({
  rows: z.array(z.strictObject({ key: Key, days: z.number(), total: z.number(), state: CutState, neededBy: Key.nullable(), returns: z.boolean() })).max(L.requirements),
  used: z.number(),
  left: z.number().nullable(),
  withoutEffort: z.array(Key).max(L.requirements),
  unsorted: z.array(Key).max(L.requirements),
  uncounted: z.array(z.strictObject({ key: Key, neededBy: Key, state: z.enum(['in', 'also']), returns: z.boolean() })).max(L.requirements),
  /** One without effort needs one below the line. */
  atRisk: z.array(z.strictObject({ key: Key, needs: Key, state: z.enum(['also', 'out']) })),
})
export type ScopeCut = z.infer<typeof ScopeCut>

export const ScopeBoard = z.strictObject({
  /** False while the switch `specs.scope` is off: then nothing can be changed. */
  enabled: z.boolean(),
  of: z.strictObject({ type: z.enum(['spec', 'release']), id: Id, title: z.string().max(4_000) }),
  specs: z.array(z.strictObject({ id: Id, slug: z.string().max(200), title: z.string().max(4_000) })).max(L.requirements),
  /** In the order of the specs and of their texts. */
  requirements: z.array(ScopeRequirement).max(L.requirements),
  /** What the requirements here need and the board does not hold, by its key. */
  elsewhere: z.array(z.strictObject({ key: Key, documentId: Id, specTitle: z.string().max(4_000), anchor: z.string().max(200), title: Title, importance: ScopeImportance.nullable() })).max(L.requirements * L.needs),
  plan: ScopePlan,
  settings: ScopeSettings,
  /** What fits; without a capacity everything does. */
  cut: ScopeCut,
  /** Stands for everything the cut was worked out from. */
  digest: z.string().length(64),
})
export type ScopeBoard = z.infer<typeof ScopeBoard>

export const DocumentScope = z.strictObject({
  enabled: z.boolean(),
  /** The spec's slug: `cart:2.3` in a task of the spec `cart` is its own `2.3`. */
  specSlug: z.string().max(200),
  settings: ScopeSettings,
  /** Only those somebody said something about, of the spec's requirements document. */
  items: z.array(ScopeRequirement).max(L.requirements),
})
export type DocumentScope = z.infer<typeof DocumentScope>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/scope'

export const SPECS_SCOPE_ROUTES = {
  'specs.scope.get': defineRoute({ id: 'specs.scope.get', method: 'GET', path: base, params: ProjectParams, query: ScopeQuery, response: ScopeBoard, auth: 'session', scope: 'org' }),
  'specs.scope.set': defineRoute({ id: 'specs.scope.set', method: 'PATCH', path: `${base}/requirements`, params: ProjectParams, body: SetScopeBody, response: ScopeRequirement, auth: 'session', scope: 'org' }),
  'specs.scope.setPlan': defineRoute({ id: 'specs.scope.setPlan', method: 'PUT', path: `${base}/plan`, params: ProjectParams, body: SetScopePlanBody, response: ScopeBoard, auth: 'session', scope: 'org' }),
  'specs.scope.cut': defineRoute({ id: 'specs.scope.cut', method: 'POST', path: `${base}/cut`, params: ProjectParams, body: ScopeCutBody, response: ScopeBoard, auth: 'session', scope: 'org' }),
  'specs.scope.setSettings': defineRoute({ id: 'specs.scope.setSettings', method: 'PUT', path: `${base}/settings`, params: ProjectParams, body: SetScopeSettingsBody, response: ScopeSettings, auth: 'session', scope: 'org' }),
  'specs.scope.document': defineRoute({
    id: 'specs.scope.document',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/scope',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: DocumentScope,
    auth: 'session',
    scope: 'org',
  }),
} as const
