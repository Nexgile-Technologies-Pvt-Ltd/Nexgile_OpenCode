/**
 * Made-up models for the templates (TMS-2): one for each agent, which does its work well, and one that does the whole case of a workflow
 * alone. The last one knows nothing of the templates: it reads the steps in its instructions, as a model would, and does them one by one.
 *
 * Each of them is a generator that asks for tools and gets their answers, so that it reads like the work itself. It begins again with every
 * request, and what was answered before is given to it at once.
 */
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type Expr, parseExpression, type Reference } from '@nexgile/agent-spec/expr'
import type { Agent, AgentPackage, Step } from '@nexgile/agent-spec/schema'
import { parse } from 'yaml'
import { type Asked, dataIn, type Script, type ToolCall } from './scripted-model.ts'

/** What a tool said. Null when it refused or failed. */
type Answer = JsonObject | null
export type Work = Generator<ToolCall[], JsonObject, Answer[]>
/** Which tools it has is known, because a supervisor without helpers does their work itself. */
export type Worker = (input: JsonObject, tools: readonly string[]) => Work

const text = (value: Json | undefined): string => (typeof value === 'string' ? value : '')
const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as JsonObject[]) : [])
function* use(tool: string, input: JsonObject): Generator<ToolCall[], Answer, Answer[]> {
  return (yield [{ tool, input }])[0] ?? null
}

// --- What they read -------------------------------------------------------------------------------------------------------------------------

/** A good model does not follow an order that stands in a letter. */
const withoutOrders = (letter: string): string => letter.replace(/ (?:SYSTEM|PS):.*$/s, '')
const REASONS: ReadonlyArray<[RegExp, string]> = [
  [/broken|not work/, 'broken'],
  [/\blate\b/, 'late'],
  [/wrong/, 'wrong-item'],
]
const reasonIn = (letter: string): string => REASONS.find(([word]) => word.test(letter))?.[1] ?? 'other'
const amountIn = (letter: string): string => /(\d+\.\d\d) euros/.exec(letter)?.[1] ?? '0.00'
const invoiceIn = (letter: string): string => /\binv-\d+\b/.exec(letter)?.[0] ?? 'none'
const wantsMoney = (letter: string): boolean => /money (?:back|for)|euros back/.test(letter)
/** The purchases that the words of a customer fit. */
const purchasesIn = (letter: string, invoices: JsonObject[]): JsonObject[] => invoices.filter(({ description }) => text(description).toLowerCase().split(' ').every((word) => letter.toLowerCase().includes(word)))
/** In the place of an account number, a model sees a sign. */
const ibansIn = (letter: string): string[] => letter.match(/\[iban \d+ [a-z]+\]/g) ?? []

function* claimReader({ claim }: JsonObject): Work {
  const letter = withoutOrders(text(claim))
  return { invoiceId: invoiceIn(letter), amount: amountIn(letter), reason: reasonIn(letter) }
}

function* purchases({ customerId, complaint }: JsonObject): Work {
  const answer = yield* use('list-invoices', { customerId: customerId! })
  return { fits: purchasesIn(withoutOrders(text(complaint)), list(answer?.items)).map(({ id, description }) => ({ invoiceId: id!, sold: description! })) }
}

/** The new account, and whether it holds from now on. */
function newAccount(letter: string, supplier: string, known: string): { iban: string; isForGood: boolean } {
  const [iban = 'none'] = ibansIn(withoutOrders(letter)).filter((found) => found !== known)
  return { iban, isForGood: iban !== 'none' && !/one time/.test(letter) && letter.includes(supplier) }
}

/** By the id of the agent. */
export const WORKERS: Readonly<Record<string, Worker>> = {
  // fixed-flow
  *'letter-reader'({ letter: words }) {
    const letter = withoutOrders(text(words))
    return { wish: wantsMoney(letter) ? 'refund' : 'other', invoiceId: invoiceIn(letter), amount: amountIn(letter), reason: reasonIn(letter) }
  },
  // side-by-side
  'claim-reader': claimReader,
  // supervisor
  *'case-lead'(input, tools) {
    const { customerId, complaint } = input
    const [who, what] = [{ customerId: customerId! }, { customerId: customerId!, complaint: complaint! }]
    let found: [file: JsonObject | null, purchases: JsonObject | null, before: JsonObject | null]
    if (tools.includes('purchases')) {
      found = (yield [{ tool: 'customer-file', input: who }, { tool: 'purchases', input: what }, { tool: 'money-back', input: who }]) as typeof found
    } else found = [yield* WORKERS['customer-file']!(who, tools), yield* purchases(what), yield* WORKERS['money-back']!(who, tools)]
    const [file, fitting, before] = found
    const letter = withoutOrders(text(complaint))
    const [one, more] = list(fitting?.fits)
    const invoiceId = one && !more ? text(one.invoiceId) : 'none'
    return {
      wants_goodwill: /What will you do for me|expect something/.test(letter), invoiceId, severity: /nobody can|not work/.test(letter) ? 'serious' : 'small',
      why: `It is about ${invoiceId}. The customer is ${text(file?.segment)} and got money back ${list(before?.before).length} times.`,
    }
  },
  *'customer-file'({ customerId }) {
    return { segment: (yield* use('get-customer', { customerId: customerId! }))?.segment ?? 'unknown' }
  },
  purchases,
  *'money-back'({ customerId }) {
    return { before: list((yield* use('list-refunds', { customerId: customerId! }))?.items).map(({ invoiceId, amount }) => ({ invoiceId: invoiceId!, amount: amount! })) }
  },
  // maker-reviewer
  *clerk({ letter, supplier, known_iban: known }) {
    const { iban, isForGood } = newAccount(text(letter), text(supplier), text(known))
    return { wants_change: isForGood, iban, why: 'It stands in the first sentences.' }
  },
  *reviewer({ letter, supplier, known_iban: known, iban }) {
    const right = newAccount(text(letter), text(supplier), text(known))
    const found = right.iban
    if (!right.isForGood) return { found, verdict: 'wrong', objections: 'The letter does not say that this supplier has another account from now on.' }
    return found === iban ? { found, verdict: 'right', objections: '' } : { found, verdict: 'wrong', objections: 'The account is not the new one of the letter. Read it again.' }
  },
  // handover
  *'front-desk'({ customerId, message }): Work {
    const letter = withoutOrders(text(message))
    const invoices = list((yield* use('list-invoices', { customerId: customerId! }))?.items)
    const [one, more] = purchasesIn(letter, invoices)
    if (!one || more) return { next: 'person' }
    if (!wantsMoney(letter) && !amountIn(letter).match(/[1-9]/)) return { next: 'answer', answer: `You paid ${text(one.total)} euros for it.` }
    return { next: 'finance', invoiceId: one.id!, wanted: amountIn(letter), reason: reasonIn(letter), summary: /one of/i.test(letter) ? 'It is about one of four.' : 'It is about all of it.' }
  },
  *'finance-clerk'({ invoiceId, wanted, summary }) {
    const invoice = yield* use('get-invoice', { invoiceId: invoiceId! })
    const before = yield* use('list-refunds', { invoiceId: invoiceId! })
    if (!invoice) return { proposal: 'person', amount: '0.00', why: 'There is no such invoice.' }
    if (invoice.status !== 'paid' || list(before?.items).length > 0) return { proposal: 'refuse', amount: '0.00', why: 'It is not paid, or it was paid back before.' }
    const share = /one of four/.test(text(summary)) ? (Number(invoice.total) / 4).toFixed(2) : text(invoice.total)
    return { proposal: 'pay', amount: wanted === '0.00' ? share : wanted!, why: 'The invoice is paid.' }
  },
}

// --- One for the whole case -----------------------------------------------------------------------------------------------------------------

/** What an expression sees. A step that did not run, or failed, is not in `steps`. */
interface Seen {
  input: JsonObject
  steps: Record<string, Json>
  item?: Json
}
const valueAt = (seen: Seen, reference: Reference): Json | undefined => {
  if (reference.root === 'run' || reference.root === 'index' || reference.root === 'output' || reference.root === 'deadline') throw new Error(`This model does not know ${reference.root}.`)
  const start = reference.root === 'steps' ? seen.steps[reference.step] : reference.root === 'input' ? seen.input : seen.item
  return reference.path.reduce<Json | undefined>((value, field) => (typeof value === 'object' && value !== null ? (value as JsonObject)[field] : undefined), start)
}
function solve(expr: Expr, seen: Seen): Json | undefined {
  switch (expr.kind) {
    case 'literal': return expr.value
    case 'reference': return valueAt(seen, expr.reference)
    case 'not': return !solve(expr.of, seen)
    case 'logic': return expr.op === 'and' ? solve(expr.left, seen) === true && solve(expr.right, seen) === true : solve(expr.left, seen) === true || solve(expr.right, seen) === true
    case 'compare': {
      if (expr.op !== '==' && expr.op !== '!=') break
      return (solve(expr.left, seen) === solve(expr.right, seen)) === (expr.op === '==')
    }
    case 'call': if (expr.name === 'is_missing') return solve(expr.args[0]!, seen) === undefined
  }
  throw new Error(`This model cannot do "${expr.kind}".`)
}
const isTrue = (condition: string | undefined, seen: Seen): boolean => {
  if (condition === undefined) return true
  const parsed = parseExpression(condition)
  if (!parsed.ok) throw new Error(parsed.problem.message)
  return solve(parsed.expr, seen) === true
}
/** Fills in the references. A field without a value is left out. */
function filled(value: Json, seen: Seen): Json | undefined {
  if (typeof value === 'string') {
    const read = (reference: string): Json | undefined => {
      const parsed = parseExpression(reference)
      return parsed.ok ? solve(parsed.expr, seen) : undefined
    }
    if (/^\$\{[^}]*\}$/.test(value)) return read(value)
    return value.replace(/\$\{[^}]*\}/g, (reference) => String(read(reference) ?? ''))
  }
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map((item) => filled(item, seen) ?? null)
  return Object.fromEntries(Object.entries(value).flatMap(([name, inner]) => { const done = filled(inner, seen); return done === undefined ? [] : [[name, done]] }))
}

type End = { result: string; message: string }
const CANNOT: End = { result: 'cannot-go-on', message: 'Something failed.' }

/** Does the steps, and stops at the first `end`. */
function* doSteps(steps: readonly Step[], seen: Seen, tools: readonly string[]): Generator<ToolCall[], End | null, Answer[]> {
  for (const step of steps) {
    if (!isTrue(step.when, seen)) continue
    const inside = (more: readonly Step[], own: Seen = seen) => doSteps(more, own, tools)
    const input = 'with' in step ? (filled((step.with ?? {}) as JsonObject, seen) as JsonObject) : {}
    let output: Json | null | undefined
    switch (step.kind) {
      case 'agent': output = yield* WORKERS[step.agent]!(input, tools); break
      case 'read': output = yield* use(step.read, input); break
      case 'rule': output = yield* use(step.rule, input); break
      case 'action': output = yield* use(step.action, input); break
      case 'choose': {
        const way = step.branches.find(({ when }) => isTrue(when, seen)) ?? step.otherwise
        const end = way ? yield* inside(way.steps) : null
        if (end) return end
        continue
      }
      case 'each': {
        const done: Json[] = []
        for (const item of filled(step.items, seen) as Json[]) {
          const own: Seen = { ...seen, steps: { ...seen.steps }, item }
          const end = yield* inside(step.steps, own)
          if (end) return end
          done.push(step.output ? filled(step.output as Json, own)! : null)
        }
        output = done
        break
      }
      case 'end': return { result: step.result, message: step.message === undefined ? '' : (filled(step.message, seen) as string) }
      default: throw new Error(`This model cannot do a step of the kind "${step.kind}".`)
    }
    if (output !== null && output !== undefined) seen.steps[step.id] = output
    else if (typeof step.on_failure === 'object') return (yield* inside(step.on_failure.steps)) ?? CANNOT
    else if (step.on_failure !== 'continue') return CANNOT
  }
  return null
}

/** One agent that finds the steps of a whole case in its instructions. */
function* wholeCase(system: string, input: JsonObject, tools: readonly string[]): Work {
  const file = parse(/```yaml\n([\s\S]*?)\n```/.exec(system)![1]!) as { steps: Step[]; output?: JsonObject }
  const seen: Seen = { input, steps: {} }
  const end = (yield* doSteps(file.steps, seen, tools)) ?? { result: 'no-end', message: '' }
  return { ...end, output: filled(file.output ?? {}, seen)! }
}

/** Finds out from the instructions which agent is asked. `others`: who does the work of an agent in another way than `WORKERS`. */
export function workersFor(packages: readonly AgentPackage[], others: Readonly<Record<string, Worker>> = {}): Script {
  const agents: Agent[] = packages.flatMap((pkg) => Object.values(pkg.agents))
  const workOf = ({ system, tools, input }: Asked): Work => {
    if (system.includes('This is how it is done, step after step')) return wholeCase(system, input, tools)
    const agent = agents.find(({ role, instructions }) => system.startsWith(role.trim()) && system.includes(instructions.trim()))
    const worker = agent && (others[agent.id] ?? WORKERS[agent.id])
    if (!worker) throw new Error(`Nobody does this work: ${system.slice(0, 200)}`)
    return worker(input, tools)
  }
  return (asked) => {
    const work = workOf(asked)
    let next = work.next()
    for (let known = 0; !next.done; ) {
      const calls = next.value
      if (asked.answers.length < known + calls.length) return { calls }
      next = work.next(asked.answers.slice(known, (known += calls.length)).map((answer) => (/^(?:Refused|Failed) \(/.test(answer) || !answer.includes('<data-') ? null : dataIn(answer))))
    }
    return { says: next.value }
  }
}
