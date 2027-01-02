/** Mistakes in expressions, with what repairs each of them. The sentences about what is wrong come from `../expr` and `../tables`. */
import { orderOfResults } from '../data-step/index.ts'
import type { ExprCode } from '../expr/index.ts'
import type { PackageExprProblem } from '../places/index.ts'
import { filePath, partOfPath, pathText, testedBy, type Step } from '../schema/index.ts'
import type { BrokenOrder } from './order.ts'
import { askedIn } from './finding.ts'
import type { Known } from './known.ts'
import { usedBy } from './names.ts'

/** What repairs a mistake with this code, when its message does not say it already. */
const FIXES: Record<ExprCode, string> = {
  empty: 'write an expression, or take the field out',
  too_long: 'move a part of the expression into a rule, and use what the rule gives',
  too_deep: 'move the inner brackets into a rule, and use what the rule gives',
  unexpected: 'write one value or one comparison, such as ${input.amount} > 500 or ${input.country} == "DE", and join two with "and" or "or"',
  unfinished: 'close the bracket, the quotation mark or the "${"',
  bad_number: 'write the number with digits and one point, such as 500 or 12.50',
  bad_text: "write the text in one line between quotation marks, such as 'paid'",
  bad_date: 'write a day that exists as year, month and day, without quotes, such as 2027-01-31',
  bad_reference: 'write the reference as "${input.<field>}" or "${steps.<id>.output.<field>}"',
  other_notation: 'write the reference as "${input.<field>}" or "${steps.<id>.output.<field>}"',
  mixed_and_or: 'put brackets around the parts that belong together, as in "(a and b) or c"',
  chained_comparison: 'write two comparisons, as in "1 < x and x < 5"',
  unknown_reference: 'correct the name inside "${…}", or let the step that it names be finished before',
  unknown_field: 'correct the name of the field, or add the field to the schema that it comes from',
  unknown_function: 'write the name of a function that there is',
  wrong_type: 'use a value of the type that is asked for, or change the schema that receives it',
  wrong_arguments: 'correct what stands between the brackets of the function',
  wrong_currency: 'use amounts of one currency, because nothing is converted',
  wrong_tax: 'use amounts that all have the tax in them, or amounts that are all without it',
  wrong_unit: 'use numbers that are counted in the same unit, because nothing is converted',
  made_twice: 'take the division or the multiplication out, because the number is there in full',
  never_equal: 'compare with one of the possible values',
  not_allowed: 'use another column, or change what its table allows',
  bad_pattern: 'correct the pattern',
  may_be_missing: 'make sure that the value is always there',
  may_be_too_long: 'write the same length in both schemas',
  never_filled: 'name the column that the field comes from, or take the field out of the output',
  too_many_values: 'hand on only the fields that a later step uses',
  odd_blank: 'write the text again with the keyboard',
  like_thousands: 'write the amount with two digits after its point',
  missing: 'add the missing value',
  wrong_value: 'write another value',
  division_by_zero: 'divide by something else than zero',
  endless_number: 'say how many digits are wanted, as in "round(…, 2)"',
  too_large: 'make the number smaller, or round it',
  value_too_large: 'hand on only the fields that are needed',
  too_much_work: 'ask less in one expression, or move a part into a rule',
  bad_time_zone: 'write a time zone such as "Europe/Berlin"',
  hidden_value: 'use the value as it is, or a hash with a key of the area',
}

/** What the check of a package never says: `evaluate` finds it while a run goes on, or the reader of the file has refused it before. */
export const NEVER_IN_A_CHECK: readonly ExprCode[] = ['endless_number', 'too_large', 'value_too_large', 'too_much_work', 'bad_time_zone', 'hidden_value', 'empty', 'too_long']

/**
 * Finds the mistakes in expressions that only follow from another one: `${steps.invoice.output.status}` cannot be right while the read of
 * the step "invoice" does not exist, or while nobody knows which step comes first.
 */
export class Consequences {
  private readonly unknown = new Map<string, ReadonlySet<string>>()

  private readonly known: Known
  private readonly brokenOrders: ReadonlyMap<string, BrokenOrder>

  constructor(known: Known, brokenOrders: ReadonlyMap<string, BrokenOrder>) {
    this.known = known
    this.brokenOrders = brokenOrders
    for (const workflow of Object.values(known.pkg.workflows)) {
      const steps = known.stepsOf(workflow).map(({ step }) => step)
      this.unknown.set(filePath('workflows', workflow.id), this.withoutOutput(steps, workflow.kept ?? {}))
    }
  }

  /** The steps whose output nobody knows: what they use is not there or broken, or they hand on what such a step gives. */
  private withoutOutput(steps: readonly Step[], kept: Readonly<Record<string, unknown>>): ReadonlySet<string> {
    const found = new Set<string>()
    for (const step of steps) {
      const used = usedBy(step)
      if (used && this.known.is(used.part, used.id) !== 'there') found.add(step.id)
      if (step.kind === 'data' && orderOfResults(step).circle !== null) found.add(step.id)
      if (step.kind === 'remember' && !Object.hasOwn(kept, step.name)) found.add(step.id)
    }
    for (let before = -1; before !== found.size; ) {
      before = found.size
      for (const step of steps) {
        if (step.kind === 'data' && names(JSON.stringify(step.results), found)) found.add(step.id)
        if (step.kind === 'rank' && names(step.items, found)) found.add(step.id)
        if (step.kind !== 'each' && step.kind !== 'repeat') continue
        if (step.output && names(JSON.stringify(step.output), found)) found.add(step.id)
        if (step.kind === 'each' && names(step.items, found)) for (const inner of step.steps) found.add(inner.id)
      }
    }
    return found
  }

  follows({ file, path, code }: PackageExprProblem): boolean {
    const { part, id } = partOfPath(file)!
    const text = textAt(this.known, file, path)
    if (text === null || id === undefined) return false
    if (part === 'workflows') {
      const workflow = this.known.workflow(id)!
      const unknown = this.unknown.get(file)!
      if (names(text, unknown)) return true
      if (code === 'unknown_reference' && names(text, this.brokenOrders.get(workflow.id) ?? new Set())) return true
      if (/\$\{\s*item\b/.test(text)) return this.known.stepsOf(workflow).some(({ step, path: at }) => (((step.kind === 'each' || step.kind === 'keep-in-knowledge') && names(step.items ?? '', unknown)) || (step.kind === 'data' && unknown.has(step.id))) && at.every((part, index) => part === path[index]))
      return false
    }
    if (!/\$\{\s*output\b/.test(text)) return false
    if (part === 'actions') return this.known.is('reads', this.known.action(id)!.check.read) !== 'there'
    if (part !== 'tests') return false
    const test = this.known.pkg.tests[id]!
    if (path[1] === 'systems') return this.known.is('reads', test.expect.systems![path[2] as number]!.read) !== 'there'
    const { kind, id: tested } = testedBy(test)
    return this.known.is(`${kind}s`, tested) !== 'there' || (kind === 'workflow' && this.unknown.get(filePath('workflows', tested))!.size > 0)
  }
}

/** Whether a text uses the output of one of these steps. */
function names(text: string, steps: ReadonlySet<string>): boolean {
  if (steps.size === 0) return false
  for (const [, id] of text.matchAll(/\$\{\s*steps\s*\.\s*([a-z0-9-]+)/g)) if (steps.has(id!)) return true
  return false
}

function textAt({ pkg }: Known, file: string, path: readonly (string | number)[]): string | null {
  const place = partOfPath(file)
  let value: unknown = place?.id === undefined ? undefined : (pkg[place.part] as Record<string, unknown>)[place.id]
  for (const key of path) value = typeof value === 'object' && value !== null ? (value as Record<string | number, unknown>)[key] : undefined
  return value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value)
}

/** For a list, and for a field inside something that is handed on as a whole: what repairs it, or null for every other value. */
function whatIsAlways(message: string): string | null {
  const list = /^(\$\{[^}]*\}) may be empty/.exec(message)?.[1]
  if (list !== undefined) return `begin the expression with "len(${list}) > 0 and", or write "minItems: 1" in the schema that the list comes from`
  const currency = /has to hand on (\$\{[^}]*\}|"[^"]*") in a field beside it/.exec(message)?.[1]?.replace(/^"|"$/g, '')
  const inItem = /^"([^"]+)" may be missing in an item/.exec(message)?.[1]
  if (inItem !== undefined) return `take only the items that have it, with where(…, "${inItem}"), or name "${inItem}" under "required" in the schema that the list comes from`
  if (currency !== undefined) return `write a field with "${currency}" beside the amount in the "output" that it comes from`
  if (/^An item of|: an item of/.test(message)) return 'take "nullable" out of the items in the schema that the list comes from, when no item of it is ever null'
  const field = /[Tt]he field "([^"]+)" may be missing/.exec(message)?.[1]
  return field === undefined ? null : `name "${field}" under "required" in the schema that it comes from, or take it out of "required" in the schema that takes it`
}

/** Two values after each other, or with a line between them, are meant as one text. An expression makes no text. */
const ONE_KEY = 'write one value that names the case alone, such as "${input.requestId}", because an expression does not put texts together. When the input has no such field, add one to it, and to the start and the tests'

/** One sentence about the place, and what to write there. */
export function fixOf({ code, file, path, message }: PackageExprProblem): string {
  const at = path.length === 0 ? `In ${file}` : `At "${pathText(path)}" in ${file}`
  if (code === 'may_be_missing') {
    const always = whatIsAlways(message)
    if (always !== null) return `${at}: ${always}.`
    // the part of an address says no "is_missing": it is the whole call that needs it
    const value = (/is_missing\((\$\{[^}]*\})\)/.exec(message) ?? /^(\$\{[^}]*\})/.exec(message))?.[1]
    if (value === undefined) return `${at}: ${FIXES[code]}.`
    const step = /^\$\{steps\.([^.]+)\.output\}$/.exec(value)?.[1]
    const sure = step !== undefined ? `make sure that the step "${step}" always has a result`
      : value === '${item}' ? 'take "nullable" out of the items in the schema that the list comes from'
      : value === '${output}' ? 'let the read always give a value'
      : value.startsWith('${run.person.') ? 'let only people start the workflow, each in their own name'
      : `name ${value} under "required" in the schema that it comes from`
    if (message.includes('Ask first')) return `${at}: begin the expression with "not is_missing(${value}) and", or ${sure}.`
    return file.startsWith('workflows/') ? `${at}: add "when: not is_missing(${value})" to this step or to the branch around it, or ${sure}.` : `${at}: ${sure}.`
  }
  if (/^(case\.key|triggers\[\d+\]\.(case_key|about|from))$/.test(pathText(path)) && (/without a sign between them\.$/.test(message) || /^"[-+*/]" needs numbers/.test(message))) {
    return `${at}: ${ONE_KEY}.`
  }
  const needed = /^The field "([^"]+)" is needed here/.exec(message)?.[1]
  return `${at}: ${needed === undefined ? (askedIn(message) ?? FIXES[code]) : `add the field "${needed}"`}.`
}
