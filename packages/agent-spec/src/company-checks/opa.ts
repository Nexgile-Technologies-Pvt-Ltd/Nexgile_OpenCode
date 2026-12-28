/**
 * What the Runtime asks the OPA server of a company before something is read or changed, and what comes back (SAF-7): the Data API of Open Policy
 * Agent, `POST /v1/data/<path>` with `{ "input": … }`.
 */
import { isGroup, objectIn, oneLine } from './words.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** `input` of a rule: the four parts that a Cedar policy of a package sees too, with the same names. */
export interface OpaInput {
  principal: { type: 'Agent' | 'Workflow' | 'Person'; id: string; roles: string[] }
  action: { type: 'Action'; id: string }
  resource: { type: string; id: string }
  context: { input: { [field: string]: Json }; area: string; mode: 'for_person' | 'as_itself'; time: string; person?: { type: 'Person'; id: string; roles: string[] } }
}

export interface OpaAnswer {
  allow: boolean
  /** As the policy calls it, or the path that was asked. */
  rule: string
  /** What the policy says about itself, or the revision of its bundle. Null: neither is there. */
  version: string | null
  reason: string | null
  /** Under which OPA has written it into its own log. */
  decisionId: string | null
}
export type ReadOpaAnswer = { ok: true; answer: OpaAnswer } | { ok: false; problem: string }

const LONGEST_NAME = 200
const nameOf = (value: unknown): string | null => (typeof value === 'string' ? oneLine(value, LONGEST_NAME) : typeof value === 'number' ? String(value) : null)

/** `path`: which rule was asked, such as `nexgile/agents/decision`. */
export function readOpaAnswer(text: string, path: string): ReadOpaAnswer {
  const given = objectIn(text)
  if (typeof given === 'string') return { ok: false, problem: given }
  const { result, provenance, decision_id: decisionId } = given
  const about = { rule: path, version: revisionOf(provenance), reason: null, decisionId: nameOf(decisionId) }
  // OPA leaves the result out when no rule holds, or when there is no such rule: that is a no, and never a yes
  if (result === undefined || result === false) return { ok: true, answer: { allow: false, ...about } }
  if (result === true) return { ok: true, answer: { allow: true, ...about } }
  if (!isGroup(result)) return { ok: false, problem: `"result" is neither true nor false nor an object with "allow".` }
  const { allow = false, rule, version, reason } = result
  if (typeof allow !== 'boolean') return { ok: false, problem: '"allow" in "result" is neither true nor false.' }
  return { ok: true, answer: { allow, rule: nameOf(rule) ?? path, version: nameOf(version) ?? about.version, reason: typeof reason === 'string' ? oneLine(reason) : null, decisionId: about.decisionId } }
}

/** With `?provenance=true` OPA names the revision of each bundle. One bundle is the usual case. */
function revisionOf(provenance: unknown): string | null {
  const bundles = isGroup(provenance) && isGroup(provenance.bundles) ? Object.entries(provenance.bundles) : []
  const revisions = bundles.flatMap(([name, bundle]) => {
    const revision = isGroup(bundle) ? nameOf(bundle.revision) : null
    return revision === null ? [] : [{ name, revision }]
  })
  return revisions.length === 0 ? null : revisions.length === 1 ? revisions[0]!.revision : oneLine(revisions.map(({ name, revision }) => `${name} ${revision}`).join(', '), LONGEST_NAME)
}
