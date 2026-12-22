/**
 * Specs that move data (RPL-2): the checks that must hold, and the rehearsals that show whether they do.
 *
 * GET    /api/v1/orgs/:orgId/specs/:specId/rehearsals                 specs.rehearsals.list     specs.document.read
 * POST   /api/v1/orgs/:orgId/specs/:specId/rehearsals                 specs.rehearsals.create   specs.document.edit
 * DELETE /api/v1/orgs/:orgId/specs/:specId/rehearsals/:rehearsalId    specs.rehearsals.delete   specs.document.edit (their own; admins and owners any; 204)
 *
 * A spec moves data when its requirements document has the table of **Checks that must hold**
 * (`@nexgile/spec-model/data-migration`; the Data migration template writes it). A rehearsal holds when it ran, how
 * many records it moved, how long it took, two values for each check, and how many records each cleaning rule
 * rejected. It takes counts and sums only: a check is named by the document's own name and a rule by its criterion's
 * ID (422 `validation_failed` for any other), a value is a decimal, and a CSV with any other column is refused, so no
 * record of the data that moves can get in.
 *
 * A rehearsal is judged when it is read, against the checks as the document says them then.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const REHEARSAL_LIMITS = {
  /** Rehearsals of one spec (422 `limit_reached`, `rehearsals_per_spec`). */
  perSpec: 100,
  /** Checks with values, and rules with a count, of one rehearsal (`MAX_MIGRATION_CHECKS`; a test keeps them equal). */
  checks: 500,
  /** `MAX_MIGRATION_CHECK_NAME_CHARS`. */
  nameChars: 200,
  /** `MAX_REHEARSAL_CSV_CHARS`. */
  csvChars: 256 * 1024,
  records: 1_000_000_000_000,
  /** 366 days. */
  durationSeconds: 366 * 86_400,
  /** Rehearsals of one page of the list (3 when the request does not say). */
  page: 10,
} as const

/** A decimal written out: digits, a point before the decimals, no thousands separators (`isMigrationDecimal`). */
export const MigrationDecimal = z.string().regex(/^-?\d{1,30}(?:\.\d{1,12})?$/, { message: 'must be a number such as 1234.50, without thousands separators' })

const CheckName = z.string().min(1).max(REHEARSAL_LIMITS.nameChars)
/** An acceptance criterion's ID, as the requirements document writes it. */
const RuleId = z.string().min(1).max(64)

/** A check that must hold, as the requirements document says it. */
export const MigrationCheckInfo = z.strictObject({
  name: CheckName,
  /** What is counted or summed in the old and in the new system, cut to 300 characters. */
  old: z.string().max(300),
  new: z.string().max(300),
  allowed: MigrationDecimal,
  reason: z.string().max(300),
})
export type MigrationCheckInfo = z.infer<typeof MigrationCheckInfo>

/** An acceptance criterion a rehearsal may count rejected records for; its text cut to 300 characters. */
export const MigrationRuleInfo = z.strictObject({ id: RuleId, text: z.string().max(300) })
export type MigrationRuleInfo = z.infer<typeof MigrationRuleInfo>

export const RehearsalCheckValue = z.strictObject({ name: CheckName, old: MigrationDecimal, new: MigrationDecimal })
export type RehearsalCheckValue = z.infer<typeof RehearsalCheckValue>

export const RejectedRecords = z.strictObject({ rule: RuleId, count: z.number().int().min(0).max(REHEARSAL_LIMITS.records) })
export type RejectedRecords = z.infer<typeof RejectedRecords>

export const REHEARSAL_CHECK_STATES = ['held', 'failed', 'missing'] as const

/** A check's result: `missing` when the rehearsal has no values for it, which does not hold. */
export const RehearsalResult = z.strictObject({
  name: CheckName,
  state: z.enum(REHEARSAL_CHECK_STATES),
  old: MigrationDecimal.nullable(),
  new: MigrationDecimal.nullable(),
  /** New less old, exactly (a digit longer than a value may be). */
  difference: z.string().max(64).nullable(),
  allowed: MigrationDecimal,
})
export type RehearsalResult = z.infer<typeof RehearsalResult>

/** The day a rehearsal ran, `2026-12-22`. */
export const RehearsalDay = z.iso.date()

export const MigrationRehearsal = z.strictObject({
  id: Id,
  heldOn: RehearsalDay,
  /** How many records it moved. */
  records: z.number().int().min(0),
  durationSeconds: z.number().int().min(0),
  /** Every check of the document held, and it has at least one. */
  held: z.boolean(),
  /** One for each check of the document, in its order. */
  results: z.array(RehearsalResult),
  /** Values of checks the document no longer has. */
  dropped: z.array(RehearsalCheckValue),
  rejected: z.array(RejectedRecords),
  /** Who entered it; null once their account is gone. */
  createdBy: Id.nullable(),
  createdByName: z.string().max(200).nullable(),
  createdAt: Timestamp,
  /** The caller may delete it now. */
  mayDelete: z.boolean(),
})
export type MigrationRehearsal = z.infer<typeof MigrationRehearsal>

export const RehearsalList = z.strictObject({
  /** The requirements document has a table of checks that must hold. */
  migration: z.boolean(),
  /** The approval policy asks for a rehearsal in which every check held before the spec's last approval. */
  required: z.boolean(),
  checks: z.array(MigrationCheckInfo),
  rules: z.array(MigrationRuleInfo),
  /** Newest first: by the day it ran, then by when it was entered. */
  items: z.array(MigrationRehearsal).max(REHEARSAL_LIMITS.page),
  total: z.number().int().min(0),
  /** Whether the caller may enter one now (their role, and `specs.data_migration` on). */
  mayAdd: z.boolean(),
})
export type RehearsalList = z.infer<typeof RehearsalList>

export const RehearsalListQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(REHEARSAL_LIMITS.page).default(3),
  offset: z.coerce.number().int().min(0).max(REHEARSAL_LIMITS.perSpec).default(0),
})

const noRepeat = (names: string[]) => new Set(names.map((n) => n.toLowerCase())).size === names.length

export const CreateRehearsalBody = z
  .strictObject({
    heldOn: RehearsalDay,
    records: z.number().int().min(0).max(REHEARSAL_LIMITS.records),
    durationSeconds: z.number().int().min(0).max(REHEARSAL_LIMITS.durationSeconds),
    /** Two values for each check, by its name in the document. */
    checks: z.array(RehearsalCheckValue).max(REHEARSAL_LIMITS.checks).refine((list) => noRepeat(list.map((c) => c.name)), { message: 'must not name a check twice' }).optional(),
    /** The same as CSV instead: a header `check,old,new` and a row for each check. */
    csv: z.string().max(REHEARSAL_LIMITS.csvChars).optional(),
    rejected: z.array(RejectedRecords).max(REHEARSAL_LIMITS.checks).refine((list) => noRepeat(list.map((r) => r.rule)), { message: 'must not name a rule twice' }).optional(),
  })
  .refine((b) => (b.checks === undefined) !== (b.csv === undefined), { message: 'must have either checks or csv', path: ['checks'] })
export type CreateRehearsalBody = z.infer<typeof CreateRehearsalBody>

const SpecParams = z.strictObject({ orgId: Id, specId: Id })

export const SPECS_MIGRATION_ROUTES = {
  'specs.rehearsals.list': defineRoute({
    id: 'specs.rehearsals.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/rehearsals',
    params: SpecParams,
    query: RehearsalListQuery,
    response: RehearsalList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.rehearsals.create': defineRoute({
    id: 'specs.rehearsals.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/rehearsals',
    params: SpecParams,
    body: CreateRehearsalBody,
    response: MigrationRehearsal,
    status: 201,
    // the CSV in JSON, its line breaks and quotes escaped
    maxBodyBytes: 1024 * 1024,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.rehearsals.delete': defineRoute({
    id: 'specs.rehearsals.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/specs/:specId/rehearsals/:rehearsalId',
    params: z.strictObject({ orgId: Id, specId: Id, rehearsalId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
