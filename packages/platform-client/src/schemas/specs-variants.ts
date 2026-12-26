/**
 * The variants of a project (SCP-10, docs/specs/variants.md): the countries, customers or editions that one text is
 * written for. What holds for which of them stands in the documents (`_Variants: DE, AT_`, `_Value: Days: 14; DE: 30_`,
 * `@nexgile/spec-model/variant-marks`).
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/variants        specs.variants.get    a role on the project
 * PUT /api/v1/orgs/:orgId/spec-projects/:projectId/variants        specs.variants.put    document.edit: the whole list
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/variants/state  specs.variants.state  a role on the project: for each
 *                                                                  variant what it lacks, and its latest test results
 *
 * A change names the `version` it was made from; another one answers 409 `version_conflict` with the list as it is now
 * (`details.current`). An empty list takes the variants away; the marks in the documents stay.
 *
 * Other routes take a variant as `variant=DE` or `variant=DE,PRO`: one code of each dimension at most. A code that the
 * project does not have answers 400 `validation_failed`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls } from './common.ts'
import { SPEC_VARIANT_LIMITS, SpecVariantCode, variantCodeKey } from './specs-variant-codes.ts'
import { SpecDocumentKindSchema } from './specs.ts'

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) =>
  z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must be one line without control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const SpecVariant = z.strictObject({ code: SpecVariantCode, name: line(SPEC_VARIANT_LIMITS.nameChars) })
export type SpecVariant = z.infer<typeof SpecVariant>

export const SpecVariantDimension = z.strictObject({ name: line(SPEC_VARIANT_LIMITS.dimensionNameChars), variants: z.array(SpecVariant).min(1).max(SPEC_VARIANT_LIMITS.variants) })
export type SpecVariantDimension = z.infer<typeof SpecVariantDimension>

export const SpecVariantDimensions = z
  .array(SpecVariantDimension)
  .max(SPEC_VARIANT_LIMITS.dimensions)
  .superRefine((dimensions, ctx) => {
    const count = dimensions.reduce((n, d) => n + d.variants.length, 0)
    if (count > SPEC_VARIANT_LIMITS.variants) ctx.addIssue({ code: 'custom', message: `must have at most ${SPEC_VARIANT_LIMITS.variants} variants together` })
    const names = new Set<string>()
    const codes = new Set<string>()
    dimensions.forEach((d, i) => {
      if (names.has(variantCodeKey(d.name))) ctx.addIssue({ code: 'custom', path: [i, 'name'], message: 'must not repeat' })
      names.add(variantCodeKey(d.name))
      const called = new Set<string>()
      d.variants.forEach((v, j) => {
        // a mark names a code alone: it must say which variant it is
        if (codes.has(variantCodeKey(v.code))) ctx.addIssue({ code: 'custom', path: [i, 'variants', j, 'code'], message: 'must not repeat' })
        codes.add(variantCodeKey(v.code))
        // people choose a variant by its name, and a fork is the variant of its name
        if (called.has(variantCodeKey(v.name))) ctx.addIssue({ code: 'custom', path: [i, 'variants', j, 'name'], message: 'must not repeat' })
        called.add(variantCodeKey(v.name))
      })
    })
  })
export type SpecVariantDimensions = z.infer<typeof SpecVariantDimensions>

export const SpecVariants = z.strictObject({
  /** False while the switch `specs.variants` is off: then the marks are only text. */
  enabled: z.boolean(),
  dimensions: z.array(SpecVariantDimension).max(SPEC_VARIANT_LIMITS.dimensions),
  /** 0 for a project that never had variants. */
  version: z.number().int().min(0),
})
export type SpecVariants = z.infer<typeof SpecVariants>

export const PutSpecVariantsBody = z.strictObject({ dimensions: SpecVariantDimensions, version: z.number().int().min(0).max(2_147_483_647) })
export type PutSpecVariantsBody = z.infer<typeof PutSpecVariantsBody>

const Count = z.number().int().min(0)

export const SpecVariantState = z.strictObject({
  code: z.string().max(SPEC_VARIANT_LIMITS.codeChars),
  /** Rules that are only for some variants, this one too; and those that are not for it. */
  rulesOnly: Count,
  rulesNot: Count,
  /** Values that nobody gave for it. */
  missing: Count,
  /** The Active test cases that are for it, by their latest result in a run for it. */
  tests: z.strictObject({ cases: Count, pass: Count, fail: Count, other: Count, untested: Count }),
})
export type SpecVariantState = z.infer<typeof SpecVariantState>

export const SpecVariantStateDocument = z.strictObject({
  id: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(400),
  name: z.string().max(200).nullable(),
  specSlug: z.string().max(64).nullable(),
  /** Its rules with a mark or a value. */
  rules: Count,
  /** What the checks call an error: a missing value, a variant that does not exist, two values for one variant. */
  errors: Count,
})
export type SpecVariantStateDocument = z.infer<typeof SpecVariantStateDocument>

export const SpecVariantStates = z.strictObject({
  items: z.array(SpecVariantState).max(SPEC_VARIANT_LIMITS.variants),
  /** The documents with marks, those with errors first. */
  documents: z.array(SpecVariantStateDocument).max(100),
  /** Documents with marks that were too much to read at once. */
  unread: Count,
})
export type SpecVariantStates = z.infer<typeof SpecVariantStates>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/variants'

export const SPECS_VARIANT_ROUTES = {
  'specs.variants.get': defineRoute({ id: 'specs.variants.get', method: 'GET', path: base, params: ProjectParams, response: SpecVariants, auth: 'session', scope: 'org' }),
  'specs.variants.put': defineRoute({
    id: 'specs.variants.put',
    method: 'PUT',
    path: base,
    params: ProjectParams,
    body: PutSpecVariantsBody,
    response: SpecVariants,
    maxBodyBytes: 128 * 1024,
    auth: 'session',
    scope: 'org',
  }),
  'specs.variants.state': defineRoute({ id: 'specs.variants.state', method: 'GET', path: `${base}/state`, params: ProjectParams, response: SpecVariantStates, auth: 'session', scope: 'org' }),
} as const
