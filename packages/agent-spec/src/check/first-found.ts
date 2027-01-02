/**
 * FIRST_OF_FOUND: an action works with the first record of what a read has found, and nothing looks at how many there are (docs/agents/checks.md). Three customers
 * can have one name, and then it is one of them by chance. Where an agent has chosen, the Runtime looks at the answer itself
 * (docs/agents/one-of-several.md). A step takes the first one without thinking, so it is said here, before the release.
 */
import { isNameField } from '../claims/index.ts'
import { type Expr, parseExpression, type Reference } from '../expr/index.ts'
import type { Place, PlaceCheck } from '../places/index.ts'
import { type DataResult, filePath, type ProblemPath, type ReadStep, type Workflow } from '../schema/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known, PlacedStep } from './known.ts'

/** Fields of a question that say how many records it wants, by their last word. */
const HOW_MANY = new Set(['limit', 'top', 'max', 'take', 'size', 'count', 'rows', 'results', 'records', 'hits'])
/** Whoever asks for an order means the first one. `order` alone can be the number of an order. */
const IN_ORDER = /(?:^|_)(?:sort|sorting|sorted|order_?by|ranking|newest|latest)(?:_|$)/
const DIRECTION = /^\s*(?:asc|desc|ascending|descending|newest|latest|-?\w+[ :](?:asc|desc))\s*$/i
/** What belongs to one of them, as a rule. A name, a town and a customer number with several orders do not. */
const OF_ONE = new Set(['email', 'mail', 'phone', 'mobile', 'iban', 'vat', 'barcode', 'ean', 'sku', 'serial', 'uuid'])
/** Parts of a call that say what the answer has in it, and not what was asked. */
const WANTED = new Set(['columns', 'fields', 'select', 'expand', 'include'])
const wordsOf = (name: string): string => name.replace(/(\p{Ll})(\p{Lu})/gu, '$1_$2').toLowerCase()
const lastWord = (name: string): string => wordsOf(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean).at(-1) ?? ''
const isOfOne = (name: string): boolean => wordsOf(name).split(/[^\p{L}\p{N}]+/u).some((word) => OF_ONE.has(word))

/** A list that comes from a read, and only its first record is taken. */
interface Chosen {
  /** Left out: that of the workflow. */
  file?: string
  path: ProblemPath
  read: ReadStep
  /** The list as it is written: `${steps.find.output.customers}`. Null: the read gives the one record and no list. */
  list: string | null
  /** `only`: the read asks for no more than one. */
  how: 'first' | 'only'
}
/** An expression and where it stands. */
interface Written {
  path: ProblemPath
  text: string
}

export class FirstFound {
  /** By the file of the workflow: the expressions that count something. */
  private readonly counts = new Map<string, Expr[]>()
  private readonly known: Known
  private readonly add: Add

  constructor(known: Known, add: Add) {
    this.known = known
    this.add = add
  }

  /** Takes each place as `checkExpressions` finds it. */
  see(place: Place & { file: string }, { checked }: PlaceCheck): void {
    if (place.form !== 'expression' || checked?.form !== 'expression' || !place.file.startsWith('workflows/') || !place.text.includes('len')) return
    const all = this.counts.get(place.file) ?? []
    all.push(checked.checked.expr)
    this.counts.set(place.file, all)
  }

  /** Runs after every place was seen. */
  check(): void {
    for (const workflow of Object.values(this.known.pkg.workflows)) {
      const file = filePath('workflows', workflow.id)
      const steps = this.known.stepsOf(workflow)
      if (!steps.some(({ step }) => step.kind === 'read')) continue
      const way = new Way(steps, this.known)
      const looked = new Set((this.counts.get(file) ?? []).flatMap((expr) => [...countedIn(expr)].flatMap((list) => [...way.readsOf(list)])))
      const said = new Set<string>()
      for (const placed of steps) {
        if (placed.step.kind !== 'action') continue
        const chosen = way.chosenFor(placed)
        // whoever has asked for one only has nothing to count
        if (!chosen || (chosen.how === 'first' && looked.has(chosen.read)) || said.has(keyOf(chosen))) continue
        said.add(keyOf(chosen))
        this.say(workflow, chosen, placed.step.action)
      }
    }
  }

  private say({ id }: Workflow, { file = filePath('workflows', id), path, read, list, how }: Chosen, action: string): void {
    const instead = `Otherwise a person chooses, in a step of the kind "ask".`
    this.add({
      code: 'FIRST_OF_FOUND', file, path,
      ...(how === 'first'
        ? {
            message: `"${action}" works with the first record that the step "${read.id}" has found, and nothing here looks at how many there are. Three customers can have one name, and then it is one of them by chance.`,
            fix: `Go on only when there is one: when: len(${list}) == 1. ${instead} If the newest or the largest is meant, put them in order ${HERE}, such as with first(sort(${list}, "created", "down"), 1).`,
          }
        : {
            message: `The step "${read.id}" asks for one record only, and "${action}" works with it. Three customers can have one name, and nobody hears that there are others.`,
            fix: list === null ? `Ask for two or more ${HERE} and let the read give a list, so that a step can go on only when there is one. ${instead}` : `Ask for two or more ${HERE}, and go on only when there is one: when: len(${list}) == 1. ${instead}`,
          }),
    })
  }
}

/** Goes back from an action to where its values come from. */
class Way {
  private readonly byId: ReadonlyMap<string, PlacedStep>
  private readonly steps: readonly PlacedStep[]
  private readonly known: Known

  constructor(steps: readonly PlacedStep[], known: Known) {
    this.steps = steps
    this.known = known
    this.byId = new Map(steps.map((one) => [one.step.id, one]))
  }

  chosenFor(action: PlacedStep): Chosen | null {
    const around = this.eachAround(action.path)
    // `when: ${index} == 0`, at the action or at a step around it
    for (const { step, path } of this.steps) {
      if (step.when === undefined || !startsWith(action.path, path) || !asksForFirst(step.when)) continue
      const each = this.eachAround(path).at(-1)
      const items = each && this.itemsOf(each)
      const [read] = items && !isSorted(items.expr, this) ? this.readsOf(items.expr) : []
      if (read && !this.isAboutOne(read)) return { path: [...path, 'when'], read, list: items!.text, how: 'first' }
    }
    const values = action.step.kind === 'action' ? JSON.stringify(action.step.with ?? {}) : ''
    for (const [, text] of values.matchAll(/(\$\{[^}]*\})/g)) {
      const read = parseExpression(text!)
      const chosen = read.ok && read.expr.kind === 'reference' ? this.behind(read.expr.reference, around, new Set()) : null
      if (chosen) return chosen
    }
    return null
  }

  /** Every read from which a value of this comes. */
  readsOf(expr: Expr, seen: Set<string> = new Set()): Set<ReadStep> {
    const reads = new Set<ReadStep>()
    for (const { reference } of referencesIn(expr)) {
      if (reference.root !== 'steps') continue
      const step = this.byId.get(reference.step)?.step
      if (step?.kind === 'read') reads.add(step)
      for (const one of this.resultOf(reference, seen)) for (const read of this.readsOf(one.expr, seen)) reads.add(read)
    }
    return reads
  }

  /** The expressions behind `${steps.<data>.output.<result>}`. Each is looked at once: results can need each other. */
  resultOf(reference: Reference, seen: Set<string>): Array<{ path: ProblemPath; text: string; expr: Expr }> {
    if (reference.root !== 'steps') return []
    const placed = this.byId.get(reference.step)
    const [name] = reference.path
    if (placed?.step.kind !== 'data' || name === undefined || !Object.hasOwn(placed.step.results, name) || seen.has(`${reference.step} ${name}`)) return []
    seen.add(`${reference.step} ${name}`)
    return writtenIn(placed.step.results[name]!).flatMap(({ path, text }) => {
      const read = parseExpression(text)
      return read.ok ? [{ path: [...placed.path, 'results', name, ...path], text, expr: read.expr }] : []
    })
  }

  private behind(reference: Reference, around: readonly PlacedStep[], seen: Set<string>): Chosen | null {
    if (reference.root === 'item') {
      const each = around.at(-1)
      const items = each && this.itemsOf(each)
      return items ? this.chosenIn(items.expr, items.text, [...each.path, 'items'], around.slice(0, -1), seen) : null
    }
    const asked = reference.root === 'steps' ? this.byId.get(reference.step) : undefined
    if (asked?.step.kind === 'read') return this.oneByName(asked.step, asked.path)
    for (const { expr, text, path } of this.resultOf(reference, seen)) {
      const chosen = this.chosenIn(expr, text, path, [], seen)
      if (chosen) return chosen
    }
    return null
  }

  /** A read that gives one record, was asked with a name, and takes the first that it finds. */
  private oneByName(read: ReadStep, path: ProblemPath): Chosen | null {
    const { output, call } = this.known.read(read.read) ?? {}
    const names = [...Object.keys(read.with ?? {}), ...[...entriesOf(call)].filter(({ path: at }) => !at.some((part) => WANTED.has(String(part)))).flatMap(({ name, value }) => [name, ...(typeof value === 'string' && !value.includes('${') ? [value] : [])])]
    const only = output?.type !== 'object' || this.isAboutOne(read) || !names.some(isNameField) ? null : this.onlyOne(read, path)
    return only && { ...only, read, list: null, how: 'only' }
  }

  private chosenIn(expr: Expr, text: string, path: ProblemPath, around: readonly PlacedStep[], seen: Set<string>): Chosen | null {
    const inside = (one: Expr): Chosen | null => this.chosenIn(one, text, path, around, seen)
    switch (expr.kind) {
      case 'reference': {
        const { reference } = expr
        const step = reference.root === 'steps' ? this.byId.get(reference.step) : undefined
        if (step?.step.kind !== 'read') return this.behind(reference, around, seen)
        const only = this.isAboutOne(step.step) ? null : this.onlyOne(step.step, step.path)
        return only && { ...only, read: step.step, list: text.slice(expr.from, expr.to), how: 'only' }
      }
      case 'call': {
        const [list, count] = expr.args
        // what was put in order is chosen, and so is the smallest and the largest
        if (['sort', 'min', 'max', 'len', 'sum'].includes(expr.name)) return null
        if (expr.name === 'first' && list && count?.kind === 'literal' && String(count.value) === '1') {
          if (isSorted(list, this) || holdsOne(list)) return null
          const [read] = this.readsOf(list)
          if (read && !this.isAboutOne(read)) return { path, read, list: text.slice(list.from, list.to), how: 'first' }
        }
        return firstOf(expr.args, inside)
      }
      case 'logic': case 'math': case 'compare': return firstOf([expr.left, expr.right], inside)
      case 'not': case 'minus': return inside(expr.of)
      case 'literal': return null
    }
  }

  /** It is asked for the address of somebody, or in an order. */
  private isAboutOne({ read, with: given = {} }: ReadStep): boolean {
    // what the call only hands on is said in the step
    const inCall = [...entriesOf(this.known.read(read)?.call)].filter(({ name, value }) => name === 'path' || typeof value !== 'string' || !value.includes('${'))
    return Object.keys(given).some((name) => isOfOne(name)) || [...Object.entries(given).map(([name, value]) => ({ name, value })), ...inCall].some(({ name, value }) => asksInOrder(name, value))
  }

  /** The place at which one record and no more is asked for: in the step, or in the call of the read for good. */
  private onlyOne({ read, with: given = {} }: ReadStep, path: ProblemPath): Pick<Chosen, 'file' | 'path'> | null {
    const isOne = (name: string, value: unknown): boolean => (HOW_MANY.has(lastWord(name)) && (value === 1 || value === '1')) || (typeof value === 'string' && ONE_IN_ADDRESS.test(value))
    const name = Object.entries(given).find(([field, value]) => isOne(field, value))?.[0]
    if (name !== undefined) return { path: [...path, 'with', name] }
    const inCall = [...entriesOf(this.known.read(read)?.call)].find((one) => isOne(one.name, one.value))
    return inCall ? { file: filePath('reads', read), path: ['call', ...inCall.path] } : null
  }

  private itemsOf({ step }: PlacedStep): { expr: Expr; text: string } | null {
    const read = step.kind === 'each' ? parseExpression(step.items) : null
    return read?.ok && step.kind === 'each' ? { expr: read.expr, text: step.items } : null
  }

  /** The loops around a place, the nearest last. */
  private eachAround(path: ProblemPath): PlacedStep[] {
    return this.steps.filter((one) => one.step.kind === 'each' && one.path.length < path.length && startsWith(path, one.path))
  }
}

const startsWith = (path: ProblemPath, beginning: ProblemPath): boolean => beginning.every((part, index) => part === path[index])
function firstOf<Of, To>(all: readonly Of[], look: (one: Of) => To | null): To | null {
  for (const one of all) {
    const found = look(one)
    if (found !== null) return found
  }
  return null
}

function writtenIn(result: DataResult): Written[] {
  if (typeof result === 'string') return [{ path: [], text: result }]
  if ('value' in result) return [{ path: ['value'], text: result.value }]
  return 'each' in result ? [{ path: ['each'], text: result.each }] : []
}

function* partsOf(expr: Expr): Generator<Expr, void> {
  yield expr
  switch (expr.kind) {
    case 'call': for (const arg of expr.args) yield* partsOf(arg); return
    case 'not': case 'minus': return yield* partsOf(expr.of)
    case 'logic': case 'math': case 'compare':
      yield* partsOf(expr.left)
      return yield* partsOf(expr.right)
  }
}
const referencesIn = (expr: Expr): Array<Extract<Expr, { kind: 'reference' }>> => [...partsOf(expr)].flatMap((one) => (one.kind === 'reference' ? [one] : []))

function isSorted(expr: Expr, way: Way, seen: Set<string> = new Set()): boolean {
  return [...partsOf(expr)].some((one) => (one.kind === 'call' && one.name === 'sort') || (one.kind === 'reference' && way.resultOf(one.reference, seen).some(({ expr: behind }) => isSorted(behind, way, seen))))
}

/** `where(…, "email", "==", …)`: what is left belongs to one of them. */
const holdsOne = (expr: Expr): boolean =>
  [...partsOf(expr)].some((one) => one.kind === 'call' && one.name === 'where' && one.args[1]?.kind === 'literal' && isOfOne(String(one.args[1].value)) && one.args[2]?.kind === 'literal' && one.args[2].value === '==')
/** `/customers?name=${input.name}&limit=1` */
const ONE_IN_ADDRESS = /[?&]\$?(?:limit|top|max|take|size|count|per_page|page_size|max_results)=1(?!\d)/i
const asksInOrder = (name: string, value: unknown): boolean =>
  IN_ORDER.test(wordsOf(name)) || (typeof value === 'string' && (/[?&]\$?(?:sort|order_?by|sort_by)=/i.test(value) || (lastWord(name) === 'order' && DIRECTION.test(value))))
/** Every single value of a call, with the name of its field. */
function* entriesOf(value: unknown, path: ProblemPath = []): Generator<{ name: string; value: unknown; path: ProblemPath }, void> {
  if (typeof value !== 'object' || value === null) return yield { name: String(path.at(-1) ?? ''), value, path }
  for (const [name, one] of Object.entries(value)) yield* entriesOf(one, [...path, Array.isArray(value) ? Number(name) : name])
}
const keyOf = ({ file, path }: Chosen): string => JSON.stringify([file, path])

/** `${index} == 0`, also beside something else. */
function asksForFirst(when: string): boolean {
  const read = when.includes('index') ? parseExpression(when) : null
  const isIndex = (one: Expr): boolean => one.kind === 'reference' && one.reference.root === 'index'
  const isLiteral = (one: Expr, value: string): boolean => one.kind === 'literal' && String(one.value) === value
  return read?.ok === true && [...partsOf(read.expr)].some((one) => one.kind === 'compare' && ((one.op === '==' && ((isIndex(one.left) && isLiteral(one.right, '0')) || (isIndex(one.right) && isLiteral(one.left, '0')))) || (one.op === '<' && isIndex(one.left) && isLiteral(one.right, '1'))))
}

/** The lists that are counted so that two of them are something else than one. `len(…) > 0` only asks whether there is any. */
function* countedIn(expr: Expr): Generator<Expr, void> {
  const lenOf = (one: Expr): Expr | undefined => (one.kind === 'call' && one.name === 'len' ? one.args[0] : undefined)
  if (expr.kind === 'compare') {
    const [count, than, op] = lenOf(expr.left) ? [expr.left, expr.right, expr.op] : [expr.right, expr.left, { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }[expr.op as string] ?? expr.op]
    const list = lenOf(count)
    if (list && than.kind === 'literal') {
      const number = String(than.value)
      if (!((number === '0' && ['>', '!=', '==', '<='].includes(op)) || (number === '1' && ['>=', '<'].includes(op)))) yield list
      return
    }
  }
  const counted = lenOf(expr)
  if (counted) return yield counted
  switch (expr.kind) {
    case 'call': for (const arg of expr.args) yield* countedIn(arg); return
    case 'not': case 'minus': return yield* countedIn(expr.of)
    case 'logic': case 'math': case 'compare':
      yield* countedIn(expr.left)
      return yield* countedIn(expr.right)
  }
}
