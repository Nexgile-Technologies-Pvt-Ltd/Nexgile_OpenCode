/**
 * An approval or a branch that hangs on a word which a model writes (docs/agents/checks.md): "ask when the kind is 'gift'". The model writes "Gift"
 * or "a gift", or a hidden order tells it to, and nobody is asked. Turned around, every other word leads to a person.
 */
import { type Expr, parseExpression, type Reference } from '../expr/index.ts'
import type { Place, PlaceCheck } from '../places/index.ts'
import { compareDecimals } from '../schema/data.ts'
import { type Action, type AddedUp, addedUpIn, type Agent, agentOfStep, type DataSchema, DECIMAL_PATTERN, filePath, type KnownPlace, knownPlaceIn, limitsOf, needsApproval, type ProblemPath, type Workflow } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known, PlacedStep } from './known.ts'
import type { Writes } from './writes.ts'

/** What compares a text with others, and is true when it fits. */
const FITS: ReadonlySet<string> = new Set(['contains', 'starts_with', 'ends_with', 'matches', 'one_of'])

export function checkApprovals(known: Known, add: Add): void {
  const writers = new Writers(known)
  for (const action of Object.values(known.pkg.actions)) {
    const { when } = action.approval
    if (when === 'always' || when === 'never') continue
    const read = parseExpression(when)
    if (!read.ok) continue
    const fields = [...new Set(wordsOf(read.expr, true).flatMap((side) => freeTextsIn(side, action)))].filter((field) => writers.of(action.id, field) !== null)
    if (fields.length === 0) continue
    const [field, who] = [fields[0]!, writers.of(action.id, fields[0]!)!]
    add({
      code: 'APPROVAL_BY_A_WORD', file: filePath('actions', action.id), path: ['approval', 'when'],
      message: `A person is asked about "${action.id}" only when ${listed(fields, 3)} ${fields.length === 1 ? 'has' : 'have'} certain words in ${fields.length === 1 ? 'it' : 'them'}, and ${who} writes ${fields.length === 1 ? 'it' : 'them'} freely. The same in other letters or other words goes past the approval.`,
      fix: `Name the possible values of "${field}" with "enum" in "input". Or turn the condition around ${HERE}, so that each word that you do not know leads to a person: \${input.${field}} != "…". Or write "when: always".`,
    })
  }
}

/** An amount from which on a person is asked, for each action alone. And actions that are added up with each other by their name, and cannot be. */
export function checkParts(known: Known, add: Add, writes: Pick<Writes, 'isSameForCases'>): void {
  const first = new Map<string, { id: string; parts: AddedUp }>()
  for (const { id, approval } of Object.values(known.pkg.actions)) {
    const parts = addedUpIn(approval)
    if (parts?.name === undefined) continue
    const other = first.get(parts.name)
    if (!other) first.set(parts.name, { id, parts })
    else if (other.parts.currency !== parts.currency || other.parts.same.length !== parts.same.length) {
      const isMoney = other.parts.currency !== parts.currency
      const said = (one: AddedUp) => (isMoney ? (one.currency ?? 'pieces') : `${one.same.length} ${one.same.length === 1 ? 'value' : 'values'} in "same"`)
      add({
        code: 'PARTS_DO_NOT_MEET', file: filePath('actions', id), path: ['approval', 'in_parts', isMoney ? 'currency' : 'same'],
        message: `"${id}" and "${other.id}" are added up as "${parts.name}", and one has ${said(parts)}, the other ${said(other.parts)}. So each of them has a sum of its own.`,
        fix: isMoney ? 'Count both in the same currency, or give them different names: nothing is converted.' : 'Write the same values into "same" of both, in the same order, such as the number of the customer alone.',
      })
    }
  }
  for (const action of Object.values(known.pkg.actions)) {
    const { approval } = action
    if (!needsApproval(approval) || approval.when === 'always' || approval.in_parts) continue
    const read = parseExpression(approval.when)
    const from = read.ok ? largeIn(read.expr, true, action) : undefined
    // what a limit refuses needs no person: more than that never goes out, in whatever parts
    if (!from || writes.isSameForCases(action.id) || isOnceForEach(known, action) || limitsOf(action).some((limit) => 'sum_of' in limit && limit.per !== 'case' && limit.currency === from.currency && compareDecimals(limit.max, from.least) <= 0)) continue
    add({
      code: 'APPROVAL_IN_PARTS', file: filePath('actions', action.id), path: ['approval'],
      message: `A person is asked about "${action.id}" when "${from.field}" is large (${from.least} ${from.currency}), and each one is looked at alone. Several smaller ones for the same customer go out, and nobody is asked.`,
      fix: `Write beside "when" ${HERE} what is added up: in_parts: { sum_of: "\${input.${from.field}}", currency: ${from.currency}, over: "${from.least}", within: 30d, same: ["\${input.customerId}"] }. "same" names the field that says for whom it is. When several small ones are fine, write in_parts: { over: none, reason: "..." } with the true reason.`,
    })
  }
}

/** Words for somebody who works here, in the name of a field. Not the one who may do something, such as `assignee` or `owner`. */
const COLLEAGUES: ReadonlySet<string> = new Set([
  'employee', 'employees', 'staff', 'personnel', 'colleague', 'colleagues', 'coworker', 'coworkers', 'traveller', 'travellers', 'traveler', 'travelers', 'claimant',
  'mitarbeiter', 'mitarbeiterin', 'mitarbeitende', 'mitarbeitender', 'personalnummer', 'angestellter', 'angestellte', 'reisender', 'reisende',
  'salarie', 'salariee', 'employe', 'empleado', 'empleada', 'dipendente', 'funcionario', 'funcionaria', 'medewerker',
])
const wordsOfName = (name: string): string[] => name.replace(/([a-z]|\d)(?=[A-Z])/g, '$1 ').toLowerCase().split(/[^a-z\d]+/)
/** "numberOfEmployees" counts them, and "employee_number" is one of them. A name that the Runtime writes in is the person of the run, who is kept out already. */
function isColleague(name: string, schema: DataSchema): boolean {
  const words = wordsOfName(name)
  const says = schema.type === 'array' ? schema.items : schema
  if (!words.some((word) => COLLEAGUES.has(word)) || ('from_person' in schema && schema.from_person !== undefined)) return false
  return says.type === 'string' ? says.enum === undefined && (says.format === undefined || says.format === 'email') : says.type === 'integer' && /^(?:id|no|nr|num|number|nummer)$/.test(words.at(-1)!)
}

/** What is for somebody of the company, and waits for somebody of the company: an expense report, a leave, a pay rise. Who started the run is kept out, and nobody started what another system sends. */
export function checkOwnMatters({ pkg }: Known, add: Add): void {
  for (const { id, approval, input } of Object.values(pkg.actions)) {
    if (!needsApproval(approval) || approval.never_by || approval.own) continue
    const field = Object.entries(input.properties).find(([name, schema]) => isColleague(name, schema))?.[0]
    if (field === undefined) continue
    add({
      code: 'APPROVAL_OF_OWN', file: filePath('actions', id), path: ['approval'],
      message: `"${id}" is for somebody of the company ("${field}"), and a person with ${approval.by} says yes to it. When these two are one person, they say yes to what they get themselves.`,
      fix: `Write beside "by" ${HERE} who must not decide: never_by: ["\${input.${field}}"]. It has to be the email address of the person, or a list of them${input.required?.includes(field) ? '' : `, and "${field}" has to stand under "required" of the input`}. When the action has only a number, hand the address on to it too. When they may decide about it themselves, write own: { reason: "..." }.`,
    })
  }
}

/** A bank account in the name of a field. "accountNumber" alone is often the number of a customer, so it counts only beside something of a bank. */
const ACCOUNTS: ReadonlySet<string> = new Set(['iban', 'bankaccount', 'bankkonto', 'bankverbindung', 'kontoverbindung', 'kontonummer', 'clabe', 'cuentabancaria', 'rekeningnummer'])
const OF_A_BANK: ReadonlySet<string> = new Set(['bank', 'bic', 'swift', 'routing', 'blz', 'bankleitzahl', 'bsb', 'ifsc', 'sortcode'])
const isText = (schema: DataSchema): boolean => schema.type === 'string' && schema.enum === undefined && !('from_person' in schema && schema.from_person !== undefined)

/** The field that says to which bank account it goes, also within an object. Of a list, nobody could say that it went there before. */
function accountIn(fields: Readonly<Record<string, DataSchema>>, within: readonly string[] = []): string[] | undefined {
  const all = Object.entries(fields)
  // "bankAccount" is two words, and one of the list
  const wordsIn = (name: string) => wordsOfName(name).flatMap((word, index, own) => [word, word + (own[index + 1] ?? '')])
  const words = new Set(all.flatMap(([name]) => wordsIn(name)))
  const isOfBank = (name: string) => wordsIn(name).some((word) => ACCOUNTS.has(word)) || (/^account(?:no|nr|number)$/.test(wordsOfName(name).join('')) && [...OF_A_BANK].some((word) => words.has(word)))
  const own = all.find(([name, schema]) => isOfBank(name) && isText(schema))
  if (own) return [...within, own[0]]
  for (const [name, schema] of all) {
    const inner = schema.type === 'object' && schema.properties ? accountIn(schema.properties, [...within, name]) : undefined
    if (inner) return inner
  }
  return undefined
}

/** The field that says whose account it is, as a suggestion. */
const PARTNERS: ReadonlySet<string> = new Set([...COLLEAGUES, 'supplier', 'vendor', 'creditor', 'customer', 'client', 'partner', 'payee', 'beneficiary', 'lieferant', 'kreditor', 'kunde', 'empfaenger', 'fournisseur', 'proveedor', 'fornitore', 'leverancier'])
const whoseIn = (fields: Readonly<Record<string, DataSchema>>): string => Object.entries(fields).find(([name, schema]) => wordsOfName(name).some((word) => PARTNERS.has(word)) && ['string', 'integer'].includes(schema.type))?.[0] ?? 'supplierId'

/** An account of a bank that somebody wrote into the input, and money that goes to it. And actions that share what they know of the places, and cannot. */
export function checkPlaces({ pkg }: Known, add: Add): void {
  const first = new Map<string, { id: string; place: KnownPlace }>()
  for (const { id, approval, input } of Object.values(pkg.actions)) {
    const place = knownPlaceIn(approval)
    if (place?.name !== undefined) {
      const other = first.get(place.name)
      const field = (['to', 'for'] as const).find((name) => other && other.place[name].length !== place[name].length)
      if (!other) first.set(place.name, { id, place })
      else if (field) {
        const said = (one: KnownPlace) => `${one[field].length} ${one[field].length === 1 ? 'value' : 'values'} in "${field}"`
        add({
          code: 'PLACES_DO_NOT_MEET', file: filePath('actions', id), path: ['approval', 'as_before', field],
          message: `"${id}" and "${other.id}" know the places of each other as "${place.name}", and one has ${said(place)}, the other ${said(other.place)}. So what one of them did is never known to the other.`,
          fix: `Write the same values into "${field}" of both, in the same order${field === 'to' ? ', such as the account alone' : ', such as the number of the supplier alone'}.`,
        })
      }
    }
    if (!needsApproval(approval) || approval.when === 'always' || approval.as_before) continue
    const account = accountIn(input.properties)?.join('.')
    if (account === undefined) continue
    add({
      code: 'APPROVAL_ANY_ACCOUNT', file: filePath('actions', id), path: ['approval'],
      message: `"${id}" goes to the bank account in "${account}", and whoever writes the input writes the account. Nobody is asked when it is another one than before, as long as "when" is not true.`,
      fix: `Write beside "when" ${HERE} what has to stay as it was: as_before: { to: ["\${input.${account}}"], for: ["\${input.${whoseIn(input.properties)}}"], within: 366d }. "for" names the field that says whose account it is. Then a person is asked about each other account, however small the amount is. When it may go to any account, write as_before: { to: anywhere, reason: "..." }.`,
    })
  }
}

/**
 * One refund for one invoice, in whatever case: the key is what the thing itself is found by, and nothing more. So nothing of one thing goes out in parts.
 * With the case in the key, each letter of a customer pays the same invoice once more.
 */
function isOnceForEach({ pkg }: Known, action: Action): boolean {
  const { object, key, check } = action
  const read = typeof check === 'object' && 'read' in check ? pkg.reads[check.read] : undefined
  if (!read || (read.object !== undefined && read.object !== object)) return false
  const passed = 'with' in check && check.with ? Object.values(check.with) : Object.keys(action.input.properties ?? {}).filter((name) => fieldAt(read.input, [name])).map((name) => `\${input.${name}}`)
  // a check that asks for nothing has a finding of its own
  return key.every((template) => /^\$\{input\.[^.}]+\}$/.test(template) && (passed.length === 0 || passed.includes(template)))
}

/** The field with the money that leads to a person when it is large, and from where on. `asks`: where it is true, somebody is asked. */
function largeIn(expr: Expr, asks: boolean, action: Action): { field: string; currency: string; least: string } | undefined {
  switch (expr.kind) {
    case 'not': return largeIn(expr.of, !asks, action)
    case 'logic': return largeIn(expr.left, asks, action) ?? largeIn(expr.right, asks, action)
    case 'compare': {
      const isMore = expr.op === '>' || expr.op === '>='
      if (!isMore && expr.op !== '<' && expr.op !== '<=') return undefined
      const [large, small] = isMore === asks ? [expr.left, expr.right] : [expr.right, expr.left]
      const amount = large.kind === 'call' && large.name === 'decimal' && large.args[0] ? large.args[0] : large
      if (amount.kind !== 'reference' || amount.reference.root !== 'input' || small.kind !== 'literal') return undefined
      const { path } = amount.reference
      const schema = fieldAt(action.input, path)
      const currency = schema && 'currency' in schema && typeof schema.currency === 'string' ? schema.currency : undefined
      const least = String(small.value)
      return currency !== undefined && DECIMAL_PATTERN.test(least) ? { field: path.join('.'), currency, least } : undefined
    }
    default: return undefined
  }
}

/** The sides of the comparisons through which a text that fits leads to a person, and any other one does not. `asks`: where it is true, somebody is asked. */
function wordsOf(expr: Expr, asks: boolean): Expr[] {
  switch (expr.kind) {
    case 'not': return wordsOf(expr.of, !asks)
    case 'logic': return [...wordsOf(expr.left, asks), ...wordsOf(expr.right, asks)]
    case 'compare': return expr.op === (asks ? '==' : '!=') && [expr.left, expr.right].some(isWord) ? [expr.left, expr.right] : []
    case 'call': return asks && FITS.has(expr.name) && expr.args.some(isWord) ? expr.args : []
    default: return []
  }
}

/** `"gift"`. An empty text is none: whoever writes nothing has no other word for it. */
const isWord = (expr: Expr): boolean => expr.kind === 'literal' && expr.type === 'text' && expr.value.trim() !== ''

/** The text in `lower(trim(…))`: in small letters it is as free as before. */
const itself = (expr: Expr): Expr => (expr.kind === 'call' && (expr.name === 'lower' || expr.name === 'trim') && expr.args[0] ? itself(expr.args[0]) : expr)

/** The fields of the input in such a side that can hold any text. Its length, or a number that it holds, is no word. */
function freeTextsIn(side: Expr, { input }: Action): string[] {
  const text = itself(side)
  return text.kind === 'reference' && text.reference.root === 'input' && isFreeText(fieldAt(input, text.reference.path)) ? [text.reference.path.join('.')] : []
}

/** An address is one too: "Anna@shop.test" is another text than "anna@shop.test". */
const isFreeText = (schema: DataSchema | undefined): boolean =>
  schema?.type === 'array' ? isFreeText(schema.items)
  : schema?.type === 'string' && schema.enum === undefined && (schema.format === undefined || schema.format === 'email') && !('from_person' in schema && schema.from_person !== undefined)

/** A field of each item of a list is looked at as if there were one. */
function fieldAt(schema: DataSchema, path: readonly string[]): DataSchema | undefined {
  let at: DataSchema | undefined = schema
  for (const name of path) {
    const fields: DataSchema | undefined = at?.type === 'array' ? at.items : at
    at = fields?.type === 'object' && Object.hasOwn(fields.properties, name) ? fields.properties[name] : undefined
  }
  return at
}

/** What an agent is told to write when there is nothing: no choice stands behind it, so no list of values can hold it. */
const NOTHING: ReadonlySet<string> = new Set(['none', 'nothing', 'unknown', 'empty', 'n/a', '-', 'null'])

/** Steps and branches that are taken when an answer of an agent is a certain word. */
export class BranchWords {
  private readonly found = new Map<string, { file: string; path: ProblemPath; agent: string; field: string; words: Set<string> }>()
  private readonly workflows: ReadonlyMap<string, Workflow>
  private readonly known: Known

  constructor(known: Known) {
    this.known = known
    this.workflows = new Map(Object.values(known.pkg.workflows).map((workflow) => [filePath('workflows', workflow.id), workflow]))
  }

  /** Takes a place that was checked (`checkExpressions`). */
  see(place: Place & { file: string }, { checked }: PlaceCheck): void {
    if (place.form !== 'expression' || place.path.at(-1) !== 'when' || checked?.form !== 'expression') return
    const workflow = this.workflows.get(place.file)
    if (!workflow) return
    for (const [side, words] of comparedIn(checked.checked.expr)) {
      const named = words.filter((word) => !NOTHING.has(word.trim().toLowerCase()))
      const written = named.length === 0 ? undefined : this.writtenBy(workflow, place.path, side)
      if (!written) continue
      const key = JSON.stringify([place.file, written.agent, written.field])
      const one = this.found.get(key) ?? { file: place.file, path: place.path, ...written, words: new Set() }
      this.found.set(key, one)
      for (const word of named) one.words.add(word)
    }
  }

  report(add: Add): void {
    for (const { file, path, agent, field, words } of this.found.values()) {
      add({
        code: 'BRANCH_BY_A_WORD', file, path,
        message: `This ${path.at(-3) === 'branches' ? 'branch' : 'step'} goes by what the agent "${agent}" writes into "${field}", and it can write any text there. Only exactly ${listed([...words], 5)} ${words.size === 1 ? 'counts' : 'count'}: in other letters or other words, the case takes another way, and nobody is told.`,
        fix: `Name the possible values of "${field}" with "enum" in "output" of ${filePath('agents', agent)}: then the agent can write no other one.`,
      })
    }
  }

  /** The agent and the field of its answer, when the answer can hold any text there. */
  private writtenBy(workflow: Workflow, at: ProblemPath, side: Expr): { agent: string; field: string } | undefined {
    const text = itself(side)
    if (text.kind !== 'reference') return undefined
    const { reference } = text
    const steps = this.known.stepsOf(workflow)
    if (reference.root === 'item') {
      const each = steps.filter(({ step, path }) => step.kind === 'each' && path.length < at.length && path.every((part, index) => part === at[index])).at(-1)?.step
      const items = each?.kind === 'each' && typeof each.items === 'string' ? parseExpression(each.items) : undefined
      return items?.ok && items.expr.kind === 'reference' ? this.fieldOf(steps, items.expr.reference, reference.path) : undefined
    }
    return this.fieldOf(steps, reference, [])
  }

  private fieldOf(steps: readonly PlacedStep[], reference: Reference, more: readonly string[]): { agent: string; field: string } | undefined {
    if (reference.root !== 'steps') return undefined
    const step = steps.find(({ step: { id } }) => id === reference.step)?.step
    const id = step ? agentOfStep(step) : null
    const agent = id === null ? undefined : this.known.agent(id)
    const path = [...reference.path, ...more]
    return agent && isFreeText(fieldAt(agent.output, path)) ? { agent: agent.id, field: path.join('.') } : undefined
  }
}

/** Each side that is held against fixed words, with these words. */
function* comparedIn(expr: Expr): Generator<[side: Expr, words: string[]], void> {
  const wordOf = (one: Expr): string[] => (isWord(one) && one.kind === 'literal' ? [String(one.value)] : [])
  switch (expr.kind) {
    case 'not': return yield* comparedIn(expr.of)
    case 'logic':
      yield* comparedIn(expr.left)
      return yield* comparedIn(expr.right)
    case 'compare':
      if (expr.op !== '==' && expr.op !== '!=') return
      yield [expr.left, wordOf(expr.right)]
      return yield [expr.right, wordOf(expr.left)]
    case 'call': if (expr.name === 'one_of') yield [expr.args[0]!, expr.args.slice(1).flatMap(wordOf)]
  }
}

const sayAgent = ({ id }: Agent): string => `the agent "${id}"`

/** `${steps.write.output.answer}` and `${input.text}`, also in the middle of other words. */
const TAKEN = /\$\{\s*(?:steps\s*\.\s*([a-z0-9-]+)\s*\.\s*output|(input))\s*\.\s*([A-Za-z0-9_]+(?:\s*\.\s*[A-Za-z0-9_]+)*)\s*\}/g
/** As deep as workflows start others. */
const MAX_ROUNDS = 5

/** Which agent writes a field of an action: one that has it among its tools, or one whose words the steps hand on, also through the input of another workflow. */
class Writers {
  private readonly asTool = new Map<string, string>()
  /** By "action:send-letter text" and "workflow:send-answer text". */
  private readonly handedOn = new Map<string, string>()

  constructor(known: Known) {
    for (const agent of Object.values(known.pkg.agents)) for (const id of known.actionsOf(agent)) if (!this.asTool.has(id)) this.asTool.set(id, sayAgent(agent))
    for (let round = 0, before = -1; round < MAX_ROUNDS && before !== this.handedOn.size; round++) {
      before = this.handedOn.size
      for (const workflow of Object.values(known.pkg.workflows)) this.follow(known, workflow)
    }
  }

  of(action: string, field: string): string | null {
    return this.asTool.get(action) ?? this.handedOn.get(`action:${action} ${field.split('.')[0]}`) ?? null
  }

  private follow(known: Known, workflow: Workflow): void {
    const steps = known.stepsOf(workflow)
    const agents = new Map(steps.flatMap(({ step }) => {
      const id = agentOfStep(step)
      const agent = id === null ? undefined : known.agent(id)
      return agent ? [[step.id, agent] as const] : []
    }))
    const writerOf = (value: unknown): string | undefined => {
      for (const [, step, , path] of JSON.stringify(value ?? null).matchAll(TAKEN)) {
        const names = path!.split('.').map((name) => name.trim())
        const agent = step === undefined ? undefined : agents.get(step)
        const who = step === undefined ? this.handedOn.get(`workflow:${workflow.id} ${names[0]}`) : agent && isFreeText(fieldAt(agent.output, names)) ? sayAgent(agent) : undefined
        if (who !== undefined) return who
      }
      return undefined
    }
    for (const { step } of steps) {
      if (step.kind !== 'action' && step.kind !== 'workflow') continue
      const to = step.kind === 'action' ? `action:${step.action}` : `workflow:${step.workflow}`
      for (const [field, value] of Object.entries(step.with ?? {})) {
        const who = this.handedOn.has(`${to} ${field}`) ? undefined : writerOf(value)
        if (who !== undefined) this.handedOn.set(`${to} ${field}`, who)
      }
    }
  }
}
