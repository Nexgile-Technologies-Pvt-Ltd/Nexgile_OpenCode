/**
 * Compares the conditions of the policies with what a call has. Cedar finds most of it. What it lets pass is a field with a wrong name behind
 * `has`: such a condition is never true, and a "forbid" with it would protect nothing without anybody seeing it.
 */
import { closest } from '../expr/problem.ts'
import { cedarSchemaOf, compareWithSchema, contextPath, isAboutAction, walkConditions, wordIn, type CedarEngine, type CedarPolicy, type CedarProblem, type PolicyHead } from '../policy/index.ts'
import type { DataSchema } from '../schema/index.ts'
import { listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** A file whose heads can be read. */
export interface PolicyFile {
  id: string
  file: string
  text: string
  heads: readonly PolicyHead[]
  at: (offset: number) => { line: number; column: number }
}
interface Policy {
  name: string
  file: PolicyFile
  head: PolicyHead
  text: string
  /** Where `text` begins in the file. */
  from: number
  json: CedarPolicy
}

/** What the context of each call has beside the input. */
const CONTEXT = ['input', 'area', 'mode', 'time', 'person']
const MODES = ['for_person', 'as_itself']

const indexOfByte = (text: string, byte: number): number => new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, byte)).length

export function checkPolicies(known: Known, files: readonly PolicyFile[], cedar: CedarEngine, add: Add): void {
  const { pkg } = known
  const policies: Policy[] = []
  /** The policies about which something is said. That one of them can never fit follows from it. */
  const wrong = new Set<string>()
  const say = ({ name, file, from }: Omit<Policy, 'json'>, offset: number, code: 'POLICY_UNREADABLE' | 'POLICY_DOES_NOT_FIT' | 'POLICY_FIELD_MAY_BE_MISSING' | 'POLICY_NEVER_FITS' | 'POLICY_ID_TWICE', message: string, fix: (where: string) => string) => {
    wrong.add(name)
    const spot = file.at(from + Math.max(0, offset))
    add({ code, file: file.file, path: [], spot, message, fix: fix(`line ${spot.line} of ${file.file}`) })
  }
  const placeOf = ({ text }: { text: string }, { sourceLocations = [] }: CedarProblem) => indexOfByte(text, sourceLocations[0]?.start ?? 0)

  for (const file of files) {
    let from = 0
    file.heads.forEach((head, index) => {
      const policy = { name: `${file.id}/${index + 1}`, file, head, text: file.text.slice(from, head.end), from }
      from = head.end
      const read = cedar.policyToJson(policy.text)
      if (read.type === 'success') return void policies.push({ ...policy, json: read.json })
      const [problem] = read.errors
      const why = problem!.message.replace(/^failed to parse policy from string: /, '')
      say(policy, placeOf(policy, problem!), 'POLICY_UNREADABLE', `This is no policy in Cedar: ${why}.${problem!.help === null ? '' : ` Cedar says: ${problem!.help.replace(/[.?]$/, '')}.`}`, (where) => `Correct ${where}.`)
    })
  }

  const names = new Map<string, Policy>()
  for (const policy of policies) {
    const id = policy.json.annotations?.id || policy.name
    const other = names.get(id)
    if (!other) names.set(id, policy)
    else say(policy, policy.head.offset - policy.from, 'POLICY_ID_TWICE', `Another policy in ${other.file.file} is called "${id}" too, so the record of a call could not say which one decided.`, (where) => `Give the policy in ${where} another @id("...").`)
  }

  // An entry that cannot be read is missing in the schema, and everything about it would be said a second time.
  if ([...known.broken].some((file) => file.startsWith('ontology/'))) return
  const inputs = new Map<string, DataSchema>([...Object.values(pkg.reads), ...Object.values(pkg.actions)].map(({ id, input }) => [id, input]))
  for (const policy of policies) checkNamesIn(policy, [...inputs].flatMap(([id, input]) => (isAboutAction(policy.head, id) ? [{ id, input }] : [])))

  const schema = cedarSchemaOf(pkg)
  const there = { types: Object.keys(schema[''].entityTypes), actions: Object.keys(schema[''].actions) }
  const findings = compareWithSchema(cedar, schema, policies)
  const byName = new Map(policies.map((policy) => [policy.name, policy]))
  // Cedar compares a policy with each action that it is about, and says the same for each
  const same = new Map<string, { policy: Policy; problem: CedarProblem; actions: string[] }>()
  for (const { policyId, error } of findings.validationErrors) {
    const policy = byName.get(policyId)!
    const problem = { ...error, message: error.message.replace(`for policy \`${policyId}\`, `, '') }
    const action = / in context for Action::"([^"]+)"/.exec(problem.message)
    const key = JSON.stringify([policyId, problem.message.replace(action?.[0] ?? '', ''), problem.sourceLocations])
    const before = same.get(key) ?? { policy, problem, actions: [] }
    if (action) before.actions.push(action[1]!)
    same.set(key, before)
  }
  const already = new Set(wrong)
  for (const { policy, problem, actions } of same.values()) {
    const found = inWords(problem, actions.sort(), there)
    if ((found.isAbout === 'field' && already.has(policy.name)) || (found.isAbout === 'action' && isAboutNothing(policy.head))) continue
    say(policy, placeOf(policy, problem), found.code ?? 'POLICY_DOES_NOT_FIT', found.message, found.fix)
  }
  for (const { policyId, error } of findings.validationWarnings) {
    const policy = byName.get(policyId)!
    if (wrong.has(policyId) || isAboutNothing(policy.head)) continue
    const isRole = error.help?.includes('replacing `==` with `in`') === true
    say(policy, policy.head.offset - policy.from, 'POLICY_NEVER_FITS', `This policy can never fit, so it ${policy.head.effect === 'permit' ? 'allows' : 'forbids'} nothing.${isRole ? ' Nobody is a role: a person is in it.' : ''}`, (where) => (isRole ? `Write "principal in" in place of "principal ==" into ${where}.` : `Compare its conditions and its object with the actions that it names, or take the policy in ${where} out.`))
  }

  /** Its head names an action that is not there. That is said already, and nothing else can be said about it. */
  function isAboutNothing({ action }: PolicyHead): boolean {
    const named = action.kind === 'one' ? [action.entity] : action.kind === 'in' ? action.entities : []
    return named.some(({ id }) => !inputs.has(id))
  }

  function checkNamesIn(policy: Policy, tools: readonly { id: string; input: DataSchema }[]): void {
    const said = new Set<string>()
    walkConditions(policy.json, (node) => {
      const mode = modeIn(node)
      if (mode !== null && !MODES.includes(mode)) say(policy, wordIn(policy.text, mode), 'POLICY_DOES_NOT_FIT', `There is no mode "${mode}", so this is never true.`, (where) => `Write "for_person" or "as_itself" into ${where}.`)
      const path = contextPath(node)
      if (path === null) return false
      const [first, ...rest] = path
      const missing = first === undefined ? null : !CONTEXT.includes(first) ? { name: first, names: CONTEXT, holder: 'A call' } : first === 'input' ? missingInAll(rest, tools) : null
      if (missing === null || said.has(missing.name)) return true
      said.add(missing.name)
      const { name, names, holder } = missing
      const near = closest(name, names)
      say(policy, wordIn(policy.text, name), 'POLICY_DOES_NOT_FIT', `${holder} has no field "${name}".${near !== null ? ` Did you mean "${near}"?` : names.length > 0 ? ` There ${names.length === 1 ? 'is' : 'are'} ${listed(names)}.` : ''}`, (where) => (near === null ? `Write the name of a field that is there into ${where}, or take the condition out.` : `Write "${near}" into ${where}.`))
      return true
    })
  }
}

/** The mode that `context.mode == "for_person"` asks for. */
function modeIn(node: Readonly<Record<string, unknown>>): string | null {
  const compared = (node['=='] ?? node['!=']) as { left: { Value?: unknown }; right: { Value?: unknown } } | undefined
  if (!compared) return null
  const [mode] = [[compared.left, compared.right], [compared.right, compared.left]].flatMap(([path, value]) => (contextPath(path)?.join('.') === 'mode' && typeof value!.Value === 'string' ? [value!.Value] : []))
  return mode ?? null
}

/** The first name of a path that the input of no action has. An action that has it is enough: Cedar says what the others lack. */
function missingInAll(path: readonly string[], tools: readonly { id: string; input: DataSchema }[]): { name: string; names: string[]; holder: string } | null {
  const missing = tools.map(({ id, input }) => {
    let schema = input
    for (const [at, name] of path.entries()) {
      if (schema.type !== 'object') return null
      const { properties } = schema
      if (!Object.hasOwn(properties, name)) return { id, name, names: Object.keys(properties), before: path.slice(0, at) }
      schema = properties[name]!
    }
    return null
  })
  const [first, ...others] = missing
  if (!first || others.some((other) => other === null)) return null
  const { name, before } = first
  const holder = before.length > 0 ? `"${before.join('.')}" in the input of ${listed(tools.map(({ id }) => id), 3)}` : `The input of ${listed(tools.map(({ id }) => id), 3)}`
  return { name, names: [...new Set(missing.flatMap((one) => one!.names))], holder }
}

const KINDS: Readonly<Record<string, string>> = { Long: 'a whole number', String: 'a text', Bool: 'true or false', True: 'true or false', False: 'true or false', decimal: 'an amount such as decimal("5.00")', datetime: 'a moment such as datetime("2027-01-31")', duration: 'a time such as duration("8h")' }
const kindOf = (type: string): string => KINDS[type] ?? (type.startsWith('Set<') ? 'a list' : type.startsWith('{') ? 'a group of fields' : `"${type}"`)

interface InWords {
  code?: 'POLICY_FIELD_MAY_BE_MISSING'
  /** A name, which may have been said before. */
  isAbout?: 'field' | 'action'
  message: string
  fix: (where: string) => string
}

/**
 * A sentence of Cedar, for somebody who does not know Cedar. What has no words here is said as Cedar says it. Which name was meant is asked
 * here: Cedar names one in any case, and of several that are equally far away it takes another one each time.
 */
function inWords({ message, help }: CedarProblem, actions: readonly string[], names: { types: readonly string[]; actions: readonly string[] }): InWords {
  const of = `the input of ${listed(actions, 3)}`
  const match = (pattern: RegExp) => pattern.exec(message)?.slice(1)
  const has = /`(.+) && \.\.`/.exec(help ?? '')?.[1]

  const optional = match(/unable to guarantee safety of access to optional attribute `(.+?)`/)
  if (optional) {
    const field = optional[0]!.replace(/^input\./, '')
    return { code: 'POLICY_FIELD_MAY_BE_MISSING', message: field === 'person' ? 'Not every call has a person. Without one this policy cannot be decided, and the call is refused.' : `"${field}" may be missing in ${of}. Then this policy cannot be decided, and the call is refused.`, fix: (where) => `Write "${has ?? `context has ${optional[0]}`} && " in front of it in ${where}.` }
  }
  const absent = match(/attribute `(.+?)` in context/)
  if (absent) {
    const field = absent[0]!.replace(/^input\./, '')
    return { isAbout: 'field', message: `This policy is also about ${listed(actions, 3)}, and ${actions.length === 1 ? 'its input has' : 'their inputs have'} no field "${field}".`, fix: (where) => `Name in the head of the policy which actions it is about, or write "context.input has ${field} && " in front of it in ${where}.` }
  }
  const inside = match(/attribute `(.+?)` on entity type `(.+?)` not found/)
  if (inside) {
    const [field, type] = inside as [string, string]
    const about = { Agent: 'an agent only its name', Workflow: 'a workflow only its name', Person: 'a person only the name and the roles', Role: 'a role only its name', Area: 'the area only its name' }[type]
    return { message: about ? `A policy knows of ${about}, not "${field}".` : `A policy cannot look into the object "${type}". It knows the input of the call, not "${field}".`, fix: (where) => (about ? `Write principal == ${type}::"..." or principal in Role::"..." into ${where}.` : `Compare a field of context.input in ${where}, or let a rule of the workflow decide it.`) }
  }
  const kinds = match(/unexpected type: expected (.+) but saw (.+)/)
  if (kinds) {
    const [wanted, there] = kinds as [string, string]
    if (there === 'decimal' && wanted === 'Long') return { message: 'Amounts are not compared with "<" and ">".', fix: (where) => `Write .lessThan(decimal("5.00")), .lessThanOrEqual, .greaterThan or .greaterThanOrEqual into ${where}.` }
    return { message: `Here has to stand ${kindOf(wanted)}, and it is ${kindOf(there)}.`, fix: (where) => `Write ${kindOf(wanted)} into ${where}.` }
  }
  const pair = match(/^the types (.+) and (.+) are not compatible/)
  if (pair) return { message: `${kindOf(pair[0]!)[0]!.toUpperCase()}${kindOf(pair[0]!).slice(1)} and ${kindOf(pair[1]!)} are never equal.`, fix: (where) => `Compare two values of the same kind in ${where}.` }
  const type = match(/unrecognized entity type `(.+)`/)
  if (type) {
    const near = closest(type[0]!, names.types)
    return { message: `There is no type "${type[0]}".${near === null ? '' : ` Did you mean "${near}"?`} A policy knows Agent, Workflow, Person, Role and the objects of the package, with "_" for "-".`, fix: (where) => (near === null ? `Write one of these types into ${where}.` : `Write "${near}" into ${where}.`) }
  }
  const action = match(/unrecognized action `Action::"(.+)"`/)
  if (action) {
    const near = closest(action[0]!, names.actions)
    return { isAbout: 'action', message: `There is no action or read "${action[0]}" in this package.${near === null ? '' : ` Did you mean "${near}"?`}`, fix: (where) => (near === null ? `Write the name of an action or read that is there into ${where}.` : `Write "${near}" into ${where}.`) }
  }
  const value = match(/failed to parse as an? (\w+) value: `(.+)`/)
  if (value) return { message: `${value[1]} is no ${value[0]}.`, fix: (where) => `Correct it in ${where}: ${help}.` }
  return { message: `${message[0]!.toUpperCase()}${message.slice(1)}.`, fix: (where) => `Correct ${where}.${help === null ? '' : ` Cedar says: ${help}.`}` }
}
