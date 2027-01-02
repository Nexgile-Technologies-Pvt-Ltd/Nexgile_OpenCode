/**
 * RPO-15: the forks of a product: what each customer's copy of the code does differently (docs/specs/product-forks.md; service:
 * `apps/platform-api/src/specs/product-forks`). Below `/orgs/:orgId/spec-projects/:projectId/forks`:
 *
 * GET    /                                     specs.forks.get       specs.document.read: the base, the forks and the table
 * PUT    /                                     specs.forks.set       specs.repositories.manage: which repository is the base, and which are forks of it
 * POST   /comparisons                          specs.forks.compare   specs.document.edit: compares the code of some forks, or of all
 * POST   /comparisons/start                    specs.forks.start     specs.document.edit: the agent reads what is different in these
 * POST   /comparisons/:comparisonId/stop       specs.forks.stop      specs.document.edit
 * GET    /cells/:cellId                        specs.forks.cell      specs.document.read: the evidence of a cell in both repositories
 * POST   /cells/:cellId/suggestions            specs.forks.suggest   specs.document.suggest: one difference, suggested in the feature for the variant that the fork is
 *
 * A comparison costs nothing: no agent takes part. For each feature of the project, and each folder of code that no feature
 * describes, a fork is `same`, `different`, `missing` (the fork does not have it), `only` (the base does not have it), or
 * `unknown` with a `reason`. `cause` says which side changed it since the two parted: what came to the base after that is
 * not there yet, and was never removed. It is null when they have no common history.
 *
 * 409 `conflict` with `details.reason`: `fork_active` (the fork is compared or read at this moment), `fork_state` (nothing
 * waits to be read, or nothing goes on), `no_forks`; of a suggestion, one of `FORK_SUGGEST_REFUSALS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { SPEC_FEATURE_LIMITS } from './limits-and-names.ts'
import { CODE_COVERAGE_ERRORS } from './specs-design-docs.ts'
import { SUGGESTION_STATUSES } from './specs-suggestions.ts'

export const FORK_LIMITS = {
  /** Forks of one project. */
  forks: 20,
  nameChars: 80,
  /** How many of the newest commits of each repository are looked through for one that both have. */
  commits: 20_000,
  /** Files that differ of one fork whose text is compared. */
  filesPerComparison: 2_000,
  /** Files that differ of one feature or folder that the agent reads. */
  filesPerItem: 300,
  /** Folders of code that no feature describes. */
  areas: 60,
  /** What the agent says of one feature or folder. */
  findings: 40,
  /** Titles of findings that a cell of the table shows. */
  titles: 3,
  /** Places in the code that a cell opens. */
  places: 20,
  /** Features and folders that the agent reads at the same time, of all forks together. */
  atOnce: 3,
} as const
const L = FORK_LIMITS

export const FORK_STATES = ['waiting', 'looking', 'ready', 'reading', 'stopped', 'done', 'failed'] as const
export type ForkState = (typeof FORK_STATES)[number]
/** `common`: the two have a commit in common; `none`: they have not; `unknown`: nobody can tell. */
export const FORK_HISTORIES = ['common', 'none', 'unknown'] as const
export type ForkHistory = (typeof FORK_HISTORIES)[number]
export const FORK_VERDICTS = ['same', 'different', 'missing', 'only', 'unknown'] as const
export type ForkVerdict = (typeof FORK_VERDICTS)[number]
/** Which side changed it since the two parted. */
export const FORK_CAUSES = ['fork', 'base', 'both'] as const
export type ForkCause = (typeof FORK_CAUSES)[number]
export const FORK_REASONS = [
  /** The feature has no code links and no evidence in the base. */
  'no_code',
  /** More files are different than one comparison reads. */
  'too_many_files',
] as const
export type ForkReason = (typeof FORK_REASONS)[number]
/** Why a comparison failed: `side` says which repository it is about. */
export const FORK_ERRORS = [...CODE_COVERAGE_ERRORS, 'files_unknown', 'internal'] as const
export type ForkError = (typeof FORK_ERRORS)[number]
export const FORK_REFUSALS = ['fork_active', 'fork_state', 'no_forks'] as const
export type ForkRefusal = (typeof FORK_REFUSALS)[number]
/**
 * Why a difference is not suggested: no variant of the project has the fork's name; the feature has changed since; it says this
 * already; no mark can say it; another suggestion waits at the rule; it is suggested already; somebody rejected it.
 */
export const FORK_SUGGEST_REFUSALS = ['no_variant', 'rule_changed', 'said', 'no_mark', 'blocked', 'suggested', 'rejected'] as const
export type ForkSuggestRefusal = (typeof FORK_SUGGEST_REFUSALS)[number]
/** What the audit entry `specs.product_fork.changed` says happened. */
export const FORK_CHANGES = ['named', 'asked', 'compared', 'started', 'stopped', 'done', 'failed'] as const
export type ForkChange = (typeof FORK_CHANGES)[number]
export const FORK_FINDING_KINDS = ['different', 'missing', 'only'] as const
export type ForkFindingKind = (typeof FORK_FINDING_KINDS)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Path = z.string().max(4_096)
const Commit = z.string().max(64)
const Url = z.string().max(4_096).nullable()
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const ForkName = z
  .string()
  .trim()
  .min(1)
  .max(L.nameChars)
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
  .refine(isOneLine, { message: ONE_LINE_MESSAGE })

const ForkRepository = z.strictObject({ id: Id, fullName: z.string().max(400), provider: z.string().max(40) })
export type ForkRepository = z.infer<typeof ForkRepository>

/** How many code files are the same (also those that are only formatted differently), changed, not in the fork, and only there. */
const ForkFiles = z.strictObject({ same: Count, changed: Count, missing: Count, only: Count })
export type ForkFiles = z.infer<typeof ForkFiles>

/** A cell of the table. */
export const ForkCell = z.strictObject({
  id: Id,
  verdict: z.enum(FORK_VERDICTS),
  cause: z.enum(FORK_CAUSES).nullable(),
  reason: z.enum(FORK_REASONS).nullable(),
  files: ForkFiles,
  /** Whether the agent has read it; null: there is nothing to read. */
  state: z.enum(['waiting', 'reading', 'done', 'failed']).nullable(),
  /** The agent read it and found nothing that people would notice: the code is written differently. */
  rewritten: z.boolean(),
  findings: Count,
  /** The first of what it found. */
  titles: z.array(z.string().max(200)).max(L.titles),
})
export type ForkCell = z.infer<typeof ForkCell>

/** A feature of the project, or a folder with code that no feature describes (`''`: the files beside the folders). */
export const ForkRow = z.strictObject({
  feature: z.strictObject({ id: Id, name: z.string().max(200), title: z.string().max(4_000) }).nullable(),
  area: Path.nullable(),
  /** One for each fork, in their order; null: it was not compared. */
  cells: z.array(ForkCell.nullable()).max(L.forks),
})
export type ForkRow = z.infer<typeof ForkRow>

/** A fork with what its newest comparison says of it. */
export const ProductFork = z.strictObject({
  repository: ForkRepository,
  /** The customer, country or edition it is for. */
  name: z.string().max(L.nameChars),
  comparison: z
    .strictObject({
      id: Id,
      state: z.enum(FORK_STATES),
      /** Of a `failed` or `stopped` one: why; null when a person stopped it. */
      error: z.string().max(80).nullable(),
      /** The repository that a failure is about. */
      side: z.enum(['base', 'fork']).nullable(),
      askedBy: Person.nullable(),
      startedBy: Person.nullable(),
      createdAt: Timestamp,
    })
    .nullable(),
  /** What the table shows of it: the last comparison that was finished; null before the first one. */
  compared: z
    .strictObject({
      id: Id,
      at: Timestamp,
      base: Commit,
      fork: Commit,
      history: z.enum(FORK_HISTORIES),
      /** The last commit that both have. */
      ancestor: z.strictObject({ commit: Commit, at: Timestamp, url: Url }).nullable(),
      /** Commits of the base that the fork does not have, and its own ones. */
      behind: Count.nullable(),
      ahead: Count.nullable(),
      files: ForkFiles,
      /** What the agent will cost for what is left to read. */
      estimate: z.strictObject({ lowUsd: Usd, highUsd: Usd, items: Count, files: Count }).nullable(),
      spentUsd: Usd,
    })
    .nullable(),
  allowed: z.array(z.enum(['compare', 'start', 'stop'])).max(3),
})
export type ProductFork = z.infer<typeof ProductFork>

export const ProductForks = z.strictObject({
  enabled: z.boolean(),
  /** Whether the person may say which repositories are forks, and compare them. */
  mayManage: z.boolean(),
  mayCompare: z.boolean(),
  base: ForkRepository.nullable(),
  forks: z.array(ProductFork).max(L.forks),
  /** The connected repositories, for who may choose; empty for the others. */
  repositories: z.array(ForkRepository).max(200),
  rows: z.array(ForkRow).max(SPEC_FEATURE_LIMITS.perProject * 2 + L.areas * L.forks),
  /** Features without any code in the base: they are not in the table. */
  withoutCode: Count,
})
export type ProductForks = z.infer<typeof ProductForks>

/** Lines of a file at the commit that was compared; without `from` the whole file. */
const ForkLines = z.strictObject({ path: Path, from: z.number().int().min(1).nullable(), to: z.number().int().min(1).nullable(), url: Url })
/** Where a file would be: the nearest folder that is there (`''`: the repository itself). */
const ForkFolder = z.strictObject({ folder: Path, url: Url })
const ForkSide = z.union([ForkLines, ForkFolder])
export type ForkSide = z.infer<typeof ForkSide>

export const ForkPlace = z.strictObject({ kind: z.enum(['same', ...FORK_FINDING_KINDS]), cause: z.enum(FORK_CAUSES).nullable(), base: ForkSide, fork: ForkSide })
export type ForkPlace = z.infer<typeof ForkPlace>

/** What one side does, with the lines that show it; `text` null: it does nothing of the kind, and `code` is where it would be. */
const ForkSaid = z.strictObject({ text: z.string().max(1_000).nullable(), code: ForkSide })
export type ForkSaid = z.infer<typeof ForkSaid>
const ForkSuggestion = z.strictObject({ id: Id, status: z.enum(SUGGESTION_STATUSES) })
export type ForkSuggestion = z.infer<typeof ForkSuggestion>
export const ForkFinding = z.strictObject({
  kind: z.enum(FORK_FINDING_KINDS),
  cause: z.enum(FORK_CAUSES).nullable(),
  title: z.string().max(200),
  /** The rule of the feature that it is about. */
  ref: z.string().max(80).nullable(),
  base: ForkSaid,
  fork: ForkSaid,
  /** Whether the feature can say it for one variant. */
  canSuggest: z.boolean(),
  /** What became of the suggestion that was made of it. */
  suggestion: ForkSuggestion.nullable(),
})
export type ForkFinding = z.infer<typeof ForkFinding>

export const ForkCellDetail = z.strictObject({
  cell: ForkCell,
  feature: ForkRow.shape.feature,
  area: ForkRow.shape.area,
  name: z.string().max(L.nameChars),
  base: z.strictObject({ fullName: z.string().max(400), commit: Commit, url: Url }),
  fork: z.strictObject({ fullName: z.string().max(400), commit: Commit, url: Url }),
  places: z.array(ForkPlace).max(L.places),
  morePlaces: Count,
  findings: z.array(ForkFinding).max(L.findings),
  /** The fork has nothing of the feature, which the document can say for one variant; and what became of that suggestion. */
  canSuggest: z.boolean(),
  suggestion: ForkSuggestion.nullable(),
  /** Whether the person may have differences suggested in the feature; `no_variant`: when the project has a variant with the fork's name. */
  suggest: z.enum(['yes', 'no_variant', 'no']),
  variant: z.strictObject({ code: z.string().max(80), name: z.string().max(400) }).nullable(),
  /** Why the agent could not read it, or `cut`: it read a part. */
  error: z.string().max(80).nullable(),
  jobId: Id.nullable(),
  costUsd: Usd,
})
export type ForkCellDetail = z.infer<typeof ForkCellDetail>

/** Without a base there are no forks: nothing is compared any more, and what was found is gone. */
export const SetForksBody = z
  .strictObject({
    baseId: Id.nullable(),
    forks: z.array(z.strictObject({ repositoryId: Id, name: ForkName })).max(L.forks),
    /** What the person saw: 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`, when somebody else changed the base or a fork since. */
    was: z.strictObject({ baseId: Id.nullable(), forks: z.array(z.strictObject({ repositoryId: Id, name: z.string().max(1000) })).max(L.forks) }).optional(),
  })
  .refine((b) => b.baseId !== null || b.forks.length === 0, { path: ['baseId'], message: 'names the repository that the forks came from' })
export type SetForksBody = z.infer<typeof SetForksBody>

/** Absent: every fork. */
export const CompareForksBody = z.strictObject({ repositoryIds: z.array(Id).min(1).max(L.forks).optional() })
export type CompareForksBody = z.infer<typeof CompareForksBody>
export const StartForksBody = z.strictObject({ comparisonIds: z.array(Id).min(1).max(L.forks) })
export type StartForksBody = z.infer<typeof StartForksBody>

/** One difference of a cell, by its place in `findings`; null: that the fork has nothing of the feature. */
export const SuggestForkBody = z.strictObject({ finding: z.number().int().min(0).max(L.findings - 1).nullable() })
export type SuggestForkBody = z.infer<typeof SuggestForkBody>

const FORKS = '/api/v1/orgs/:orgId/spec-projects/:projectId/forks'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_FORK_ROUTES = {
  'specs.forks.get': defineRoute({ id: 'specs.forks.get', method: 'GET', path: FORKS, params: ProjectParams, response: ProductForks, ...session }),
  'specs.forks.set': defineRoute({ id: 'specs.forks.set', method: 'PUT', path: FORKS, params: ProjectParams, body: SetForksBody, response: ProductForks, ...session }),
  'specs.forks.compare': defineRoute({ id: 'specs.forks.compare', method: 'POST', path: `${FORKS}/comparisons`, params: ProjectParams, body: CompareForksBody, response: ProductForks, status: 201, idempotency: 'supported', ...session }),
  'specs.forks.start': defineRoute({ id: 'specs.forks.start', method: 'POST', path: `${FORKS}/comparisons/start`, params: ProjectParams, body: StartForksBody, response: ProductForks, ...session }),
  'specs.forks.stop': defineRoute({ id: 'specs.forks.stop', method: 'POST', path: `${FORKS}/comparisons/:comparisonId/stop`, params: z.strictObject({ orgId: Id, projectId: Id, comparisonId: Id }), response: ProductForks, ...session }),
  'specs.forks.cell': defineRoute({ id: 'specs.forks.cell', method: 'GET', path: `${FORKS}/cells/:cellId`, params: z.strictObject({ orgId: Id, projectId: Id, cellId: Id }), response: ForkCellDetail, ...session }),
  'specs.forks.suggest': defineRoute({ id: 'specs.forks.suggest', method: 'POST', path: `${FORKS}/cells/:cellId/suggestions`, params: z.strictObject({ orgId: Id, projectId: Id, cellId: Id }), body: SuggestForkBody, response: ForkCellDetail, ...session }),
} as const
