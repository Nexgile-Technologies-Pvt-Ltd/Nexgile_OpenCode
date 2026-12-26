/**
 * What the check of a package needs of Cedar. This package brings no engine, because each place loads its 4 MB in another way: a page of a
 * browser from `@cedar-policy/cedar-wasm/web`, a program from `@cedar-policy/cedar-wasm/nodejs`. Both of them fit here as they are.
 */
import type { PolicyHead } from './heads.ts'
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

/** A policy, by its name in the findings. `json`: as Cedar has read it. */
export interface NamedPolicy {
  name: string
  text: string
  head: Pick<PolicyHead, 'action'>
  json: CedarPolicy
}

/** So many go to Cedar together: with more or fewer it takes longer, whatever they name. */
const TOGETHER = 16

/**
 * Compares policies with the schema of a package. Cedar looks at each policy once for each action of the schema, also for those that the
 * policy does not name, and with hundreds of actions that is most of its time. So it gets a few policies at a time, with the actions that
 * they name. What it says about a policy is the same.
 */
export function compareWithSchema(cedar: CedarEngine, schema: CedarSchema, policies: readonly NamedPolicy[]): CedarFindings {
  const { entityTypes, actions } = schema['']
  const all: Omit<CedarFindings, 'type'> = { validationErrors: [], validationWarnings: [] }
  const compare = (some: readonly NamedPolicy[], known: CedarSchema['']['actions']) => {
    // Cedar's type of a schema is the same data in other words
    const answer = cedar.validate({ schema: { '': { entityTypes, actions: known } } as never, policies: { staticPolicies: Object.fromEntries(some.map(({ name, text }) => [name, text])) } })
    if (answer.type === 'failure') throw new Error(`Cedar cannot compare the policies with the package: ${answer.errors.map(({ message }) => message).join(' ')}`)
    all.validationErrors.push(...answer.validationErrors)
    all.validationWarnings.push(...answer.validationWarnings)
  }
  const clear: { policy: NamedPolicy; named: string[] }[] = []
  const others: NamedPolicy[] = []
  for (const policy of policies) {
    const named = actionsIn(policy)
    if (named !== null && named.every((id) => Object.hasOwn(actions, id))) clear.push({ policy, named })
    else others.push(policy)
  }
  for (let at = 0; at < clear.length; at += TOGETHER) {
    const some = clear.slice(at, at + TOGETHER)
    compare(some.map(({ policy }) => policy), Object.fromEntries(some.flatMap(({ named }) => named.map((id) => [id, actions[id]!]))))
  }
  if (others.length > 0) compare(others, actions)
  return { type: 'success', ...all }
}

/** The actions that a policy is about, by its head. Null: any, or it says more about actions than which they are. */
function actionsIn({ head: { action }, json }: NamedPolicy): string[] | null {
  const named = action.kind === 'one' ? [action.entity] : action.kind === 'in' ? action.entities : []
  // Cedar compares every action that a policy names with the schema, and says which one may have been meant
  const elsewhere = JSON.stringify({ ...json, action: null, annotations: null }).includes('Action')
  return named.length === 0 || elsewhere || named.some(({ type }) => type !== 'Action') ? null : named.map(({ id }) => id)
}
