/**
 * The policies of one release, read once. Cedar decides each call with them and knows nothing of the calls before: totals are the ledger's.
 *
 * Cedar leaves out a policy that fails while it is evaluated. A `forbid` that fails would then allow, so here such a call is refused.
 */
import { policyToJson, preparsePolicySet, statefulIsAuthorized, type DetailedError, type EntityJson, type PolicyJson } from '@cedar-policy/cedar-wasm/nodejs'
import { AREA_TYPE, cedarMoment, cedarValue, NotForCedar, policyHeads, resourceTypeOf, type CedarValue } from '@nexgile/agent-spec/policy'
import { filePath, type AgentPackage } from '@nexgile/agent-spec/schema'
import type { PolicyAnswer, PolicyQuestion, Principal } from '../contracts/index.ts'
import { fieldsSeen } from './fields.ts'

const TYPES = { agent: 'Agent', workflow: 'Workflow', person: 'Person' } as const satisfies Record<Principal['kind'], string>

export class Policies {
  /** By the name that Cedar has for each: its file and its place in it. */
  private readonly names = new Map<string, PolicyAnswer['decidedBy'][number]>()
  private readonly fields: ReadonlySet<string> | null

  /** Under this name Cedar keeps them for the whole process, until `forget`. */
  private readonly slot = crypto.randomUUID()

  /** Throws when a file cannot be read. `bytes`: of the files of the package. */
  constructor(private readonly pkg: Pick<AgentPackage, 'policies' | 'actions' | 'reads'>, readonly bytes = 0) {
    const texts: Record<string, string> = {}
    const read: PolicyJson[] = []
    for (const [id, text] of Object.entries(pkg.policies)) {
      const file = filePath('policies', id)
      const heads = policyHeads(text)
      if (!heads.ok) throw new Error(`${file} cannot be read. ${heads.message}`)
      let from = 0
      heads.policies.forEach(({ end }, index) => {
        const name = `${id}/${index + 1}`
        const policy = text.slice(from, end)
        from = end
        const json = policyToJson(policy)
        if (json.type === 'failure') throw new Error(`${file} cannot be read. The policy ${index + 1} in it is not written in Cedar.`)
        texts[name] = policy
        read.push(json.json)
        this.names.set(name, { id: json.json.annotations?.id || name, file })
      })
    }
    const kept = preparsePolicySet(this.slot, { staticPolicies: texts })
    if (kept.type === 'failure') throw new Error(`The policies cannot be read together. ${kept.errors.map(({ message }) => message).join(' ')}`)
    this.fields = fieldsSeen(read)
  }

  /** Gives the memory back. From then on nothing is allowed any more. */
  forget(): void {
    preparsePolicySet(this.slot, {})
  }

  decide(question: PolicyQuestion): PolicyAnswer {
    const { areaId, principal, tool, object, mode, person, time } = question
    const refused = (problem: string): PolicyAnswer => ({ allowed: false, decidedBy: [], errors: [problem] })
    let input: { [name: string]: CedarValue }
    try {
      input = this.inputOf(question)
    } catch (error) {
      if (error instanceof NotForCedar) return refused(`The input cannot be decided about. ${error.message}`)
      throw error
    }
    const answer = statefulIsAuthorized({
      principal: { type: TYPES[principal.kind], id: principal.id },
      action: { type: 'Action', id: tool.id },
      resource: resourceOf(areaId, object),
      context: { input, area: areaId, mode, time: cedarMoment(time), ...(person && { person: { __entity: { type: 'Person', id: person.id } } }) },
      preparsedPolicySetId: this.slot,
      entities: peopleOf(principal, person),
    })
    // The message can hold a value of the input
    if (answer.type === 'failure') return refused('Cedar cannot read this call.')
    const { decision, diagnostics } = answer.response
    const errors = diagnostics.errors.map(({ policyId, error }) => `The policy "${this.names.get(policyId)?.id ?? policyId}" cannot be decided for this call: ${whyOf(error)}.`)
    const isRefusedByError = decision === 'allow' && errors.length > 0
    return { allowed: decision === 'allow' && !isRefusedByError, decidedBy: isRefusedByError ? [] : diagnostics.reason.sort(byPlace).flatMap((name) => this.names.get(name) ?? []), errors: errors.sort() }
  }

  /** The fields that a policy looks at. The gateway has compared the input with its schema before. */
  private inputOf({ tool, input }: PolicyQuestion): { [name: string]: CedarValue } {
    const all = tool.kind === 'action' ? this.pkg.actions : this.pkg.reads
    const schema = all[tool.id]?.input
    if (!schema) throw new NotForCedar([], `the package has no ${tool.kind} "${tool.id}".`)
    const seen = Object.entries(input).filter(([name]) => this.fields === null || this.fields.has(name))
    return cedarValue(schema, Object.fromEntries(seen)) as { [name: string]: CedarValue }
  }
}

/** The business object that a call is about, or the whole area. */
export const resourceOf = (areaId: string, object: string | null): { type: string; id: string } => (object === null ? { type: AREA_TYPE, id: areaId } : { type: resourceTypeOf(object), id: object })

/** The people of a call with their roles, so that a policy can say `principal in Role::"finance-lead"`. */
function peopleOf(principal: Principal, person: PolicyQuestion['person']): EntityJson[] {
  const people = new Map([person, principal.kind === 'person' ? principal : null].flatMap((one) => (one ? [[one.id, one.roles] as const] : [])))
  return [...people].map(([id, roles]) => ({ uid: { type: 'Person', id }, attrs: {}, parents: roles.map((role) => ({ type: 'Role', id: role })) }))
}

/** `refund/2` before `refund/10`. */
const byPlace = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true })

/** In words without a value: Cedar's own message can hold one, and this goes into the record. */
function whyOf({ message }: DetailedError): string {
  if (message.includes('does not have the attribute')) return 'it looks at a field that is not there'
  if (message.includes('overflow')) return 'a number becomes too large'
  if (message.includes('type error')) return 'it compares two different kinds of values'
  return 'it fails'
}
