/**
 * IMP-8 (#1031): what a customer measured of the system that runs today, and targets set from it (docs/specs/measurements.md).
 *
 * - **A file** holds one row for each value: `name`, `value`, `unit`, `period` and, if there is one, `source`. A name says what was
 *   measured of what: `Nightly run: end`. The import keeps what each name came to (average, places of 100, the worst day), not the
 *   rows. A unit that is not known, and two kinds of unit under one name, are refused with the row.
 * - Values are kept in one unit for each dimension: milliseconds, minutes of the day, bytes, a number, how many an hour, percent.
 * - **A target** is the measured value with a margin that a person chose. It goes into a requirements document as a suggestion,
 *   with the measurement as its source.
 * - **A second file** is held against the first by name. A target whose value got worse, or is beyond its limit, is one of the
 *   sources to check.
 *
 * Everyone who reads the project reads the measurements; whoever writes its tests (an Editor and up) imports and deletes them. While the kill
 * switch `specs.measurements` is off, everything can be read and nothing changes.
 *
 * `@nexgile/spec-model/measurements` and `/measured-targets` calculate; this package cannot import them, so a test of
 * platform-api holds the lists here against theirs.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, TABLE_FILE_CONTENT_TYPES, TABLE_FILE_FAULTS, Timestamp } from './common.ts'

export const MEASUREMENT_LIMITS = {
  /** Rows of one file (400 `too_many_rows`), and its bytes. */
  rows: 50_000,
  bytes: 6 * 1024 * 1024,
  /** Names of one file. */
  names: 200,
  nameChars: 120,
  sourceChars: 200,
  /** Files of one project (422 `limit_reached`, `measurement_imports`). */
  imports: 200,
  importsListed: 50,
  /** Names one answer lists, the newest first. */
  listed: 500,
  /** Targets of one call. */
  targets: 20,
  calledChars: 80,
  whatChars: 80,
  measuredByChars: 200,
  /** Places of requirements named with one measurement. */
  places: 20,
  /** The margin: percent of the value, or minutes for a time of day. */
  marginMin: -720,
  marginMax: 1000,
} as const

export const MEASURED_DIMENSIONS = ['duration', 'clock', 'size', 'count', 'rate', 'share'] as const
export type MeasuredDimensionName = (typeof MEASURED_DIMENSIONS)[number]
export const MEASUREMENT_COLUMNS = ['name', 'value', 'unit', 'period', 'source'] as const
export type MeasurementColumn = (typeof MEASUREMENT_COLUMNS)[number]

/** What is wrong with a file (400 `validation_failed`, `details.reason`), with the column and the row: never a value of it. */
export const MEASUREMENT_FAULTS = [
  ...TABLE_FILE_FAULTS,
  'not_a_table',
  'empty',
  'column_missing',
  'column_twice',
  'column_unknown',
  'personal_data',
  'cells',
  'characters',
  'too_long',
  'name_missing',
  'unit_unknown',
  'value_not_read',
  'period_not_read',
  /** A name has values of two kinds of unit, such as a time and a size. */
  'units_mixed',
  /** What was measured lies behind us. */
  'period_ahead',
  'too_many_rows',
  'too_many_names',
] as const
export type MeasurementFault = (typeof MEASUREMENT_FAULTS)[number]

/** Why no target was made of one (400 `validation_failed`, `details.targets[]` with its `index`): then none was made. */
export const MEASURED_TARGET_PROBLEMS = [
  /** The project has no measurement of that name. */
  'not_found',
  /** It is a start time or a share: nothing to set a target for. */
  'no_target',
  'margin',
  /** With this name of the system or of the thing, the sentence has a vague word or is no requirement. */
  'words',
  'twice',
] as const
export type MeasuredTargetProblem = (typeof MEASURED_TARGET_PROBLEMS)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) => z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Count = z.number().int().min(0)
const Period = { from: z.iso.date(), to: z.iso.date() }

/** What the values of one name came to, in the base unit of its dimension. */
export const MeasuredSeriesJson = z.strictObject({
  name: z.string().max(MEASUREMENT_LIMITS.nameChars),
  key: z.string().max(200),
  dimension: z.enum(MEASURED_DIMENSIONS),
  values: Count,
  /** How many periods the values are of. */
  periods: Count,
  average: z.number(),
  p50: z.number(),
  /** Null with fewer than 20 values (`p95`) or 100 (`p99`), and for values that are a place of 100 themselves. */
  p95: z.number().nullable(),
  p99: z.number().nullable(),
  best: z.number(),
  worst: z.number(),
  worstAt: z.strictObject(Period),
  /** The place of 100 that the name says its values are of (`answer time p95`). */
  share: z.union([z.literal(50), z.literal(90), z.literal(95), z.literal(99)]).nullable(),
  ...Period,
  /** False: the end of no month is in it, when runs take longest. */
  hasMonthEnd: z.boolean(),
  /** Of times of day: where the day of these runs begins, in minutes. */
  dayStart: z.number(),
  first: z.number(),
  last: z.number(),
  sources: z.array(z.string().max(MEASUREMENT_LIMITS.sourceChars)).max(20),
})
export type MeasuredSeriesJson = z.infer<typeof MeasuredSeriesJson>

/** By how many percent more, or how many minutes later. */
export const MeasuredChangeJson = z.union([z.strictObject({ percent: z.number() }), z.strictObject({ minutes: z.number() })])
export type MeasuredChangeJson = z.infer<typeof MeasuredChangeJson>

/** The measurement that a requirement rests on, and what was measured since. */
export const RequirementSourceMeasurement = z.strictObject({
  /** What it said when somebody set the target or confirmed it. */
  seen: MeasuredSeriesJson,
  limit: z.number(),
  share: z.number().int().nullable(),
  /** The criterion is in words of its own by now: the limit is the one it was set with. Without it, the limit is what the criterion says. */
  reworded: z.literal(true).optional(),
  state: z.enum(['same', 'changed']),
  /** Of a `changed` one: what was measured since, how much it differs, and whether the limit does not hold any more. */
  now: MeasuredSeriesJson.nullable(),
  change: MeasuredChangeJson.nullable(),
  beyond: z.boolean(),
  changedAt: Timestamp.nullable(),
})
export type RequirementSourceMeasurement = z.infer<typeof RequirementSourceMeasurement>

const Compared = {
  series: MeasuredSeriesJson,
  /** The one before it of the same name: null for the first, and when it was measured in another kind of unit. */
  before: MeasuredSeriesJson.nullable(),
  change: MeasuredChangeJson.nullable(),
}

/** A requirement that was set from a measurement. */
export const MeasuredPlace = z.strictObject({
  documentId: Id,
  specSlug: z.string().max(200).nullable(),
  specTitle: z.string().max(4000).nullable(),
  anchor: z.string().max(200),
  /** It waits with a suggestion that nobody decided on. */
  proposed: z.boolean(),
  limit: z.number(),
  share: z.number().int().nullable(),
  /** The criterion is in words of its own by now: the limit is the one it was set with. Without it, the limit is what the criterion says. */
  reworded: z.literal(true).optional(),
  /** The newest values need a look at it. */
  changed: z.boolean(),
  /** What was measured last is beyond the limit. */
  beyond: z.boolean(),
})
export type MeasuredPlace = z.infer<typeof MeasuredPlace>

export const Measurement = z.strictObject({ importId: Id, importedAt: Timestamp, ...Compared, places: z.array(MeasuredPlace).max(MEASUREMENT_LIMITS.places) })
export type Measurement = z.infer<typeof Measurement>

export const MeasurementImport = z.strictObject({
  id: Id,
  importedAt: Timestamp,
  by: z.strictObject({ id: Id, name: z.string().nullable() }).nullable(),
  rows: Count,
  names: Count,
  ...Period,
  sources: z.array(z.string().max(MEASUREMENT_LIMITS.sourceChars)).max(20),
})
export type MeasurementImport = z.infer<typeof MeasurementImport>

export const Measurements = z.strictObject({
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  /** The newest of each name, in the order of their files, the newest file first. */
  items: z.array(Measurement).max(MEASUREMENT_LIMITS.listed),
  itemsInAll: Count,
  imports: z.array(MeasurementImport).max(MEASUREMENT_LIMITS.importsListed),
  importsInAll: Count,
})
export type Measurements = z.infer<typeof Measurements>

/** What a file came to. With `check=true` nothing was kept: `importId` is null. */
export const ImportedMeasurements = z.strictObject({
  importId: Id.nullable(),
  /** The same rows were imported before: nothing changed. */
  already: z.boolean(),
  rows: Count,
  ...Period,
  items: z.array(z.strictObject(Compared)).max(MEASUREMENT_LIMITS.names),
  /** Requirements that need a look because of it. */
  marked: Count,
})
export type ImportedMeasurements = z.infer<typeof ImportedMeasurements>

export const SuggestMeasuredTargetsBody = z.strictObject({
  /** A requirements document of the project. */
  documentId: Id,
  /** What the sentences call the system (`the shop`); left out: "the system" in the document's language. */
  called: line(MEASUREMENT_LIMITS.calledChars).optional(),
  targets: z
    .array(
      z.strictObject({
        /** The name of a measurement, as the file has it. */
        measurement: line(MEASUREMENT_LIMITS.nameChars),
        /** Percent of the measured value, or minutes for a time of day; 0: exactly today's. */
        margin: z.number().min(MEASUREMENT_LIMITS.marginMin).max(MEASUREMENT_LIMITS.marginMax),
        /** What the sentence calls the thing, when the name in the file is a code (`PAYRUN01`: the pay run). */
        what: line(MEASUREMENT_LIMITS.whatChars).optional(),
        /** How the new system will be held against it: a named report or load test. */
        measuredBy: line(MEASUREMENT_LIMITS.measuredByChars).optional(),
      }),
    )
    .min(1)
    .max(MEASUREMENT_LIMITS.targets),
  note: z.string().trim().min(1).max(500).optional(),
})
export type SuggestMeasuredTargetsBody = z.infer<typeof SuggestMeasuredTargetsBody>

export const SuggestedMeasuredTargets = z.strictObject({
  documentId: Id,
  suggestionId: Id,
  /** `instead`: the document had this criterion from the same measurement; it gets the new values in its place. */
  criteria: z.array(z.strictObject({ id: z.string().max(200), measurement: z.string().max(MEASUREMENT_LIMITS.nameChars), text: z.string().max(2000), instead: z.boolean().optional() })).max(MEASUREMENT_LIMITS.targets),
})
export type SuggestedMeasuredTargets = z.infer<typeof SuggestedMeasuredTargets>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const BASE = '/api/v1/orgs/:orgId/spec-projects/:projectId/measurements'

export const SPECS_MEASUREMENT_ROUTES = {
  'specs.measurements.list': defineRoute({
    id: 'specs.measurements.list',
    method: 'GET',
    path: BASE,
    params: ProjectParams,
    response: Measurements,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.measurements.import': defineRoute({
    id: 'specs.measurements.import',
    method: 'POST',
    path: `${BASE}/imports`,
    params: ProjectParams,
    query: z.strictObject({
      /** How the file writes numbers: 4.9 or 4,9. */
      decimal: z.enum(['point', 'comma']).default('point'),
      /** `true`: reads and compares the file and keeps nothing. */
      check: z.enum(['true', 'false']).default('false'),
    }),
    response: ImportedMeasurements,
    status: 201,
    idempotency: { refuse: 'the digest of the rows is the key: the same file again answers the import there is (already: true)' },
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    maxBodyBytes: MEASUREMENT_LIMITS.bytes,
    rawBody: { contentTypes: TABLE_FILE_CONTENT_TYPES, timeoutSeconds: 60 },
  }),
  'specs.measurements.delete': defineRoute({
    id: 'specs.measurements.delete',
    method: 'DELETE',
    path: `${BASE}/imports/:importId`,
    params: ProjectParams.extend({ importId: Id }),
    response: Measurements,
    auth: 'session',
    scope: 'org',
  }),
  'specs.measurements.suggest': defineRoute({
    id: 'specs.measurements.suggest',
    method: 'POST',
    path: `${BASE}/targets`,
    params: ProjectParams,
    body: SuggestMeasuredTargetsBody,
    response: SuggestedMeasuredTargets,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
} as const
