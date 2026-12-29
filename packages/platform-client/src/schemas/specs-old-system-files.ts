/**
 * OLD-7: what an old system does, published: its rules with their proof as pages, Excel, PDF and JSON (docs/specs/publish-old-system.md;
 * service: `apps/platform-api/src/specs/old-system-files`). Below `/orgs/:orgId/spec-projects/:projectId/old-systems/:systemId/publications`:
 *
 * GET   /                     specs.oldSystemFiles.list      specs.document.read: what was published, and the areas to choose from
 * POST  /now                  specs.oldSystemFiles.now       specs.document.read: what a choice (`rules`, `areas`) holds now
 * POST  /                     specs.oldSystemFiles.publish   specs.document.read (202): a job makes the files; the same choice asked for again meanwhile is the same one
 * PUT   /names                specs.oldSystemFiles.names     specs.project.manage: whether files name the people, or say "Expert 1"
 * GET   /:publicationId       specs.oldSystemFiles.get
 * GET   /:publicationId/changes          specs.oldSystemFiles.changes   what is different from the one before it with the same choice
 * GET   /:publicationId/files/:form      specs.oldSystemFiles.download  (302) for whoever may read all that is in it
 *
 * 409 `confirmation_required` as for every download of what rests on restricted sources (`acceptRestricted`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const OLD_SYSTEM_FILE_LIMITS = {
  /** Files go after so many days; what was in them can still be compared. */
  keptDays: 30,
  /** Publications of a system that are kept; the oldest one goes first. */
  publications: 100,
  /** Rules of the chosen areas: so many are read with all that stands behind them in 4 to 5 seconds, and a request ends after 15. */
  rules: 30_000,
  areas: 5_000,
  /** Changed rules that an answer names. */
  changes: 200,
  perHour: 30,
} as const
const L = OLD_SYSTEM_FILE_LIMITS

/** `pages`: a page for each area and one that leads to them, to be put on any web server or opened from a folder. */
export const OLD_SYSTEM_FORMS = ['pages', 'excel', 'pdf', 'json'] as const
export type OldSystemForm = (typeof OLD_SYSTEM_FORMS)[number]
/** `confirmed`: rules that people confirmed; `differs`: those that the handbook says in another way, or not at all. */
export const OLD_SYSTEM_FILE_RULES = ['all', 'confirmed', 'differs'] as const
export type OldSystemFileRules = (typeof OLD_SYSTEM_FILE_RULES)[number]
export const OLD_SYSTEM_PUBLICATION_STATES = ['waiting', 'working', 'ready', 'failed'] as const
export type OldSystemPublicationState = (typeof OLD_SYSTEM_PUBLICATION_STATES)[number]
/** `empty`: no rule is left of the choice; `secret`: a text looks like a password or a key; `gone`: the person may not read it any more. */
export const OLD_SYSTEM_PUBLICATION_FAILURES = ['empty', 'gone', 'secret', 'too_large', 'no_font', 'failed'] as const
export type OldSystemPublicationFailure = (typeof OLD_SYSTEM_PUBLICATION_FAILURES)[number]

const Count = z.int().min(0)
const Areas = z.array(Id).min(1).max(L.areas).refine((ids) => new Set(ids).size === ids.length, 'names one area twice')
const Person = z.object({ id: Id, name: z.string() }).nullable()

export const PublishOldSystemBody = z.strictObject({
  forms: z.array(z.enum(OLD_SYSTEM_FORMS)).min(1).max(OLD_SYSTEM_FORMS.length).refine((forms) => new Set(forms).size === forms.length, 'names one form twice'),
  rules: z.enum(OLD_SYSTEM_FILE_RULES).default('all'),
  /** Features; null: all. */
  areas: Areas.nullable().default(null),
  acceptRestricted: AcceptRestricted.optional(),
})
export type PublishOldSystemBody = z.input<typeof PublishOldSystemBody>

/** The same choice as for publishing, without the forms. */
export const OldSystemNowBody = PublishOldSystemBody.pick({ rules: true, areas: true })
export type OldSystemNowBody = z.input<typeof OldSystemNowBody>

const Figure = z.object({ share: z.number(), from: z.number(), to: z.number(), graded: Count }).nullable()
/** What a choice holds. */
export const OldSystemHolds = z.object({
  rules: Count,
  /** Rules of the system, whatever is chosen. */
  all: Count,
  confirmed: Count,
  areas: Count,
  /** Places where code and handbook differ. */
  differences: Count,
  /** Of these the ones whose handbook the reader may not open: their words are left out. */
  hidden: Count,
  /** Rules that the code does not bear out as they stand: new words for them wait in the documents, and nobody accepted these yet (`specs.ruleVerdicts`). */
  toAccept: Count.default(0),
  /** How many of the rules are right, by the newest sample that people graded. */
  figure: Figure,
})
export type OldSystemHolds = z.output<typeof OldSystemHolds>

/** Against the publication before with the same choice. `words`: other words; `state`: the same words, confirmed since, or another proof or difference. */
const Changes = z.object({ since: Timestamp, new: Count, words: Count, state: Count, gone: Count })
export type OldSystemFileChanges = z.output<typeof Changes>

export const OldSystemPublication = z.object({
  id: Id,
  number: z.int().min(1),
  state: z.enum(OLD_SYSTEM_PUBLICATION_STATES),
  failure: z.enum(OLD_SYSTEM_PUBLICATION_FAILURES).nullable(),
  /** Of `secret`: the rule whose text it is, and the name of its feature; null for who may not read that. */
  failedRule: z.object({ id: Id, ref: z.string().nullable(), feature: z.string() }).nullable(),
  forms: z.array(z.enum(OLD_SYSTEM_FORMS)),
  rules: z.enum(OLD_SYSTEM_FILE_RULES),
  /** The names of the chosen areas, the first ones; null: all. */
  areas: z.object({ count: Count, names: z.array(z.string()).max(3) }).nullable(),
  by: Person,
  createdAt: Timestamp,
  /** Null until it is ready. */
  holds: OldSystemHolds.nullable(),
  changes: Changes.nullable(),
  /** The number that stands in each of its files: the same content has the same one. */
  check: z.string().nullable(),
  /** Empty once their time is over. `sha256`: of the file as it is. */
  files: z.array(z.object({ form: z.enum(OLD_SYSTEM_FORMS), name: z.string(), bytes: Count, sha256: z.string() })),
  /** False: it holds what the reader may not open; they publish their own. */
  mayDownload: z.boolean(),
  expiresAt: Timestamp,
})
export type OldSystemPublication = z.output<typeof OldSystemPublication>

export const OldSystemFilesView = z.object({
  enabled: z.boolean(),
  system: z.object({ id: Id, name: z.string() }),
  areas: z.array(z.object({ id: Id, title: z.string(), rules: Count })),
  /** Whether files name the people who confirmed, graded and decided. */
  names: z.boolean(),
  mayName: z.boolean(),
  publications: z.array(OldSystemPublication),
})
export type OldSystemFilesView = z.output<typeof OldSystemFilesView>

export const OLD_SYSTEM_RULE_CHANGES = ['new', 'words', 'state', 'gone'] as const
export type OldSystemRuleChange = (typeof OLD_SYSTEM_RULE_CHANGES)[number]
export const OldSystemChangedRules = z.object({
  changes: Changes.nullable(),
  rules: z.array(z.object({ change: z.enum(OLD_SYSTEM_RULE_CHANGES), id: Id, ref: z.string().nullable(), area: z.string(), text: z.string().nullable() })).max(L.changes),
})
export type OldSystemChangedRules = z.output<typeof OldSystemChangedRules>

export const NameOldSystemPeopleBody = z.strictObject({ names: z.boolean() })
export type NameOldSystemPeopleBody = z.input<typeof NameOldSystemPeopleBody>

const ALL = '/api/v1/orgs/:orgId/spec-projects/:projectId/old-systems/:systemId/publications'
const SystemParams = z.strictObject({ orgId: Id, projectId: Id, systemId: Id })
const PublicationParams = z.strictObject({ orgId: Id, projectId: Id, systemId: Id, publicationId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_OLD_SYSTEM_FILE_ROUTES = {
  'specs.oldSystemFiles.list': defineRoute({ id: 'specs.oldSystemFiles.list', method: 'GET', path: ALL, params: SystemParams, response: OldSystemFilesView, ...session }),
  'specs.oldSystemFiles.now': defineRoute({ id: 'specs.oldSystemFiles.now', method: 'POST', path: `${ALL}/now`, params: SystemParams, body: OldSystemNowBody, response: OldSystemHolds, ...session }),
  'specs.oldSystemFiles.publish': defineRoute({ id: 'specs.oldSystemFiles.publish', method: 'POST', path: ALL, params: SystemParams, body: PublishOldSystemBody, response: OldSystemPublication, status: 202, idempotency: 'supported', ...session }),
  'specs.oldSystemFiles.names': defineRoute({ id: 'specs.oldSystemFiles.names', method: 'PUT', path: `${ALL}/names`, params: SystemParams, body: NameOldSystemPeopleBody, response: NameOldSystemPeopleBody, ...session }),
  'specs.oldSystemFiles.get': defineRoute({ id: 'specs.oldSystemFiles.get', method: 'GET', path: `${ALL}/:publicationId`, params: PublicationParams, response: OldSystemPublication, ...session }),
  'specs.oldSystemFiles.changes': defineRoute({ id: 'specs.oldSystemFiles.changes', method: 'GET', path: `${ALL}/:publicationId/changes`, params: PublicationParams, response: OldSystemChangedRules, ...session }),
  'specs.oldSystemFiles.download': defineRoute({
    id: 'specs.oldSystemFiles.download',
    method: 'GET',
    path: `${ALL}/:publicationId/files/:form`,
    params: PublicationParams.extend({ form: z.enum(OLD_SYSTEM_FORMS) }),
    response: { kind: 'redirect' },
    status: 302,
    ...session,
  }),
} as const
