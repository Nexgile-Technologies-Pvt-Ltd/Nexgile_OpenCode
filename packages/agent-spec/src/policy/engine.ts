/**
 * What the check of a package needs of Cedar. This package brings no engine, because each place loads its 4 MB in another way: a page of a
 * browser from `@cedar-policy/cedar-wasm/web`, a program from `@cedar-policy/cedar-wasm/nodejs`. Both of them fit here as they are.
 */
import type { CedarSchema } from './schema.ts'

/** What Cedar says about a text. Its places are counted in bytes. */
export interface CedarProblem {
  message: string
  help: string | null
  sourceLocations?: { start: number; end: number }[]
}

/** A policy as Cedar has read it. */
export interface CedarPolicy {
  annotations?: Readonly<Record<string, string | null>>
  conditions: readonly { body: unknown }[]
}

export interface CedarEngine {
  policyToJson(policy: string): { type: 'success'; json: CedarPolicy } | { type: 'failure'; errors: CedarProblem[] }
  validate(call: { schema: never; policies: { staticPolicies: Record<string, string> } }): CedarFindings | { type: 'failure'; errors: CedarProblem[] }
}
export interface CedarFindings {
  type: 'success'
  validationErrors: { policyId: string; error: CedarProblem }[]
  validationWarnings: { policyId: string; error: CedarProblem }[]
}

/** Compares policies, by their names, with the schema of a package. */
export function compareWithSchema({ validate }: CedarEngine, schema: CedarSchema, policies: Record<string, string>): CedarFindings {
  // Cedar's type of a schema is the same data in other words
  const answer = validate({ schema: schema as never, policies: { staticPolicies: policies } })
  if (answer.type === 'failure') throw new Error(`Cedar cannot compare the policies with the package: ${answer.errors.map(({ message }) => message).join(' ')}`)
  return answer
}
