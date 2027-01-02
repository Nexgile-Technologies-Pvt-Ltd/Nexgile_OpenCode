/**
 * DRF-5 (#2450): what could be wrong in the map, when somebody says that an answer is wrong: ideas that a program makes of the entries on which the answer rests, and that are tried one by one against
 * the number that the person knows (docs/agents/company-map-wrong-answers.md). No model is needed for them, and none of them counts for anything until it was tried.
 *
 * Each idea is one small mistake that people make: letters counted in place of claims, a condition that the other numbers of the table have and this one lacks, the gross amount, cents, another day,
 * the wrong column of a link, the word of another value.
 */
import { WORKING_DAYS } from '@nexgile/agent-spec/meanings'
import { fold, queryName, wordsOf } from '@nexgile/agent-spec/asked'
import { isDense } from '@nexgile/agent-spec/writing'
import { type Expr, parseExpression } from '@nexgile/agent-spec/expr'
import { commonNames, type MapThing, type ObjectField } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/index.ts'
import { by, exactOf, type Exact, minus, times } from '../questions/index.ts'
import { type Change, changed, keyOfChanges, type MapText } from './change.ts'
import { isSameTerm, joined, nameIn, partsOfExpr, termsOf, turned } from './terms.ts'

/** What was wrong: what a number or a word means, which records belong together, a rule that is missing or is none, or which of two systems counts. */
export type Cause = 'meaning' | 'link' | 'rule' | 'sources'
export interface Idea {
  cause: Cause
  changes: Change[]
  /** The question is asked otherwise with it: the map told the wrong value or the wrong number. */
  query?: string
}
export interface Asked {
  /** The question over the names of the map, as it was asked. */
  query: string
  /** What the answer rests on. */
  rests: ReadonlyArray<{ kind: string; id: string }>
  /** The question and what the person says of the answer, in their words. Nothing of it gets into an idea: it says which one is tried first. */
  words: string
  /** The number that came out and the one that the person knows, as they are written. Null: there is none. */
  now: string | null
  right: string | null
}
export const MOST_IDEAS = 80

interface Table {
  id: string
  /** As a condition of a thing names it: `customer.`. */
  name: string
  fields: Readonly<Record<string, ObjectField>>
  key: readonly string[]
}
type Found = Idea & { weight: number; about: string[] }
type NumberText = EntryContent & { object?: string; thing?: string; formula: string; where?: string; rates?: { object: string; day?: string }; day?: string; also?: string[]; title: string }
type LinkEndText = { object?: string; thing?: string; fields?: string[] }

const isNumberField = (field: ObjectField | undefined): boolean => field !== undefined && (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal'))
const isTimeField = (field: ObjectField | undefined): boolean => field !== undefined && field.type === 'string' && (field.format === 'date' || field.format === 'date-time')
const mayUse = (field: ObjectField, right: string): boolean => field.personal !== true && Array.isArray(field.agents_may) && (field.agents_may as readonly string[]).includes(right)
const isOpenField = (field: ObjectField): boolean => field.personal !== true && Array.isArray(field.agents_may)
const sortOf = (field: ObjectField | undefined): string => (field === undefined ? '' : `${String(field.type)} ${'format' in field ? (field.format ?? '') : ''}`)
/** One count over another: nearly everything that can be wrong with it is what its first count takes in. */
const isShare = (tree: Expr): boolean => [...partsOfExpr(tree)].some((part) => part.kind === 'math' && part.op === '/' && [...partsOfExpr(part.left)].some((one) => one.kind === 'compare' || (one.kind === 'call' && one.name === 'count' && one.args.length > 0)))
const callsIn = (tree: Expr | null) => (tree ? [...partsOfExpr(tree)].filter((part): part is Extract<Expr, { kind: 'call' }> => part.kind === 'call') : [])
const ofOneCall = (calls: ReturnType<typeof callsIn>): boolean => calls.filter(({ name }) => name !== 'days_between' && name !== 'minutes_between' && name !== WORKING_DAYS && name !== 'today').length === 1 && /^(?:sum|count|count_different)$/.test(calls[0]?.name ?? '')
/** Of a sum or a count alone it is known that fewer rows give less. Of a share or an average nobody knows it. */
export function isLessOfLess(formula: string): boolean {
  const parsed = parseExpression(formula, { inRows: true, ofTables: true })
  return parsed.ok && ofOneCall(callsIn(parsed.expr))
}
/** `sum(cost) / 100` times 100 is `sum(cost)`. Null: nothing stands there that goes away. */
function withoutScale(formula: string, tree: Expr, text: string): string | null {
  const [op, by] = text.split(' ')
  if (tree.kind !== 'math' || tree.op !== (op === '*' ? '/' : '*')) return null
  const isBy = (part: Expr): boolean => part.kind === 'literal' && formula.slice(part.from, part.to) === by
  const left = isBy(tree.right) ? tree.left : tree.op === '*' && isBy(tree.left) ? tree.right : null
  return left && formula.slice(left.from, left.to)
}
/** Words of three letters and more, those of Chinese, Japanese and Korean that say as much with fewer, and every number. */
const wordsIn = (text: string): string[] => wordsOf(text).filter((word) => word.length > 2 || /^\p{N}+$/u.test(word) || isDense(word))
const quoted = (value: string | number | boolean): string => (typeof value === 'string' ? JSON.stringify(value) : String(value))

class Ideas {
  private readonly found: Found[] = []
  private readonly numbers: ReadonlyMap<string, NumberText>
  private readonly words: ReadonlySet<string>
  /** True: the right number is larger. Null: nobody knows, or it says nothing. */
  private readonly isMore: boolean | null
  private readonly ratio: Exact | null

  private readonly map: readonly MapText[]
  private readonly asked: Asked

  constructor(map: readonly MapText[], asked: Asked) {
    this.map = map
    this.asked = asked
    this.numbers = new Map(map.flatMap(({ kind, id, content }) => (kind === 'number' && typeof content.formula === 'string' ? [[id, content as NumberText] as const] : [])))
    this.words = new Set(wordsIn(asked.words))
    const [now, right] = [asked.now, asked.right].map((one) => (one === null ? null : exactOf(one)))
    const difference = now && right ? minus(right, now) : null
    this.isMore = difference === null || difference.over === 0n ? null : difference.over > 0n
    this.ratio = now && right ? by(right, now) : null
  }

  private of<T extends EntryContent>(kind: string, id: string | undefined): T | null {
    return (this.map.find((one) => one.kind === kind && one.id === id)?.content as T | undefined) ?? null
  }
  private put(cause: Cause, weight: number, about: readonly string[], changes: Change[], query?: string): void {
    this.found.push({ cause, weight, about: [...about], changes, ...(query !== undefined && { query }) })
  }

  /** An object, or a thing with the fields of all its parts, by the names that it has for them. */
  private table(id: string | undefined, isThing: boolean): Table | null {
    if (id === undefined) return null
    if (!isThing) {
      const object = this.of<EntryContent & { fields?: Record<string, ObjectField>; key?: string[] }>('object', id)
      return object?.fields ? { id, name: queryName(id), fields: object.fields, key: object.key ?? [] } : null
    }
    const thing = this.of<EntryContent & Pick<MapThing, 'in'>>('thing', id)
    if (!thing?.in) return null
    const fields: Record<string, ObjectField> = {}
    for (const part of Object.values(thing.in)) {
      const nameOf = commonNames(part)
      for (const [field, what] of Object.entries(this.table(part.object, false)?.fields ?? {})) { const name = nameOf(field); if (name !== undefined && !Object.hasOwn(fields, name)) fields[name] = what }
    }
    return { id, name: queryName(id), fields, key: [] }
  }
  private tableOf = (number: NumberText): Table | null => (number.thing === undefined ? this.table(number.object, false) : this.table(number.thing, true))

  /** What one step away from a thing can say which of its rows count: `customer.is_test`. */
  private beside(number: NumberText): Table[] {
    if (number.thing === undefined) return []
    const own = new Set([number.thing, ...Object.values(this.of<EntryContent & Pick<MapThing, 'in'>>('thing', number.thing)?.in ?? {}).map(({ object }) => object)])
    const ends = this.map.flatMap(({ kind, content }) => {
      if (kind !== 'link') return []
      const [from, to] = [content.from, content.to] as [LinkEndText, LinkEndText]
      const ids = [from, to].map((end) => end?.thing ?? end?.object ?? '')
      return own.has(ids[0]!) && !own.has(ids[1]!) ? [ids[1]!] : []
    })
    // a condition names the thing and not its part in one source
    const named = new Set(ends.map((id) => this.map.find(({ kind, content }) => kind === 'thing' && Object.values((content as Partial<MapThing>).in ?? {}).some(({ object }) => object === id))?.id ?? id))
    return [...named].flatMap((id) => this.table(id, this.of('thing', id) !== null) ?? [])
  }

  /** The values that conditions of the map and the words of a field know for it, as a condition writes them. */
  private valuesOf = (table: Table | null) => (field: string): string[] => {
    const what = table && Object.hasOwn(table.fields, field) ? table.fields[field] : undefined
    const known = what === undefined || !isOpenField(what) ? [] : [...(what.value_words ?? []).flatMap(({ values }) => values as Array<string | number>), ...((what.type === 'string' ? (what.enum as string[] | undefined) : undefined) ?? [])].map(quoted)
    const said = [...this.numbers.values()].flatMap((other) => [other.where, other.formula].flatMap((text) => {
      const parsed = typeof text === 'string' ? parseExpression(text, { inRows: true, ofTables: true }) : null
      return parsed?.ok ? [...partsOfExpr(parsed.expr)].flatMap((part) => (part.kind === 'compare' && nameIn(part.left) === field && part.right.kind === 'literal' ? [text!.slice(part.right.from, part.right.to)] : [])) : []
    }))
    return [...new Set([...known, ...said])].slice(0, 12)
  }

  private number(id: string, number: NumberText): void {
    const table = this.tableOf(number)
    const set = (cause: Cause, weight: number, about: readonly string[], fields: Record<string, unknown>) => this.put(cause, weight, about, [{ kind: 'number', id, set: fields }])
    const parsed = parseExpression(number.formula, { inRows: true, ofTables: true })
    const tree = parsed.ok ? parsed.expr : null
    const calls = callsIn(tree)
    const isOne = ofOneCall(calls)
    const fits = (isMore: boolean): number => (!isOne || this.isMore === null ? 0 : this.isMore === isMore ? 2 : -6)

    this.counted(number, table, calls, fits, set)
    this.conditions(number, table, fits, set)
    this.fields(number, table, tree, set)

    // cents that were taken for euros, a share without its "100 *", hours for days
    for (const [over, under, text] of [[1n, 100n, '/ 100'], [100n, 1n, '* 100'], [1n, 1_000n, '/ 1000'], [1_000n, 1n, '* 1000'], [24n, 1n, '* 24'], [1n, 24n, '/ 24']] as const) {
      const difference = this.ratio && minus(this.ratio, { over, under })
      // a number with two digits behind the point says no more of the other one than that
      if (difference && Math.abs(Number(difference.over * 1_000_000n / difference.under)) <= Math.max(1, Number(over * 1_000n / under))) set('meaning', 9, [], { formula: (tree && withoutScale(number.formula, tree, text)) ?? `(${number.formula}) ${text}` })
    }
    if (number.thing !== undefined) {
      const rates = [...this.numbers.values()].flatMap((other) => (other.thing === number.thing && other.rates ? [other.rates] : []))[0]
      if (number.rates) set('rule', -1, [], { rates: null })
      else {
        const into = rates?.object ?? this.map.find(({ kind, content }) => kind === 'object' && content.rates !== undefined)?.id
        if (into !== undefined && /\b(?:sum|average|median|percentile)\b/.test(number.formula)) set('rule', rates ? 4 : 2, ['currency', 'rate'], { rates: rates ?? { object: into } })
      }
    }
    const days = new Set([...[...this.numbers.values()].flatMap((other) => (this.isOverSame(other, number) && other.day ? [other.day] : [])), ...Object.entries(table?.fields ?? {}).flatMap(([name, field]) => (isTimeField(field) && mayUse(field, 'group') ? [name] : []))])
    for (const day of days) if (day !== number.day && number.day !== undefined) set('meaning', this.asked.query.includes(number.day.split('.').at(-1)!) ? 3 : 0, [day], { day })
  }
  private isOverSame = (a: NumberText, b: NumberText): boolean => a.object === b.object && a.thing === b.thing

  /** Letters in place of claims, and the other way round. */
  private counted(number: NumberText, table: Table | null, calls: ReadonlyArray<Extract<Expr, { kind: 'call' }>>, fits: (isMore: boolean) => number, set: (cause: Cause, weight: number, about: readonly string[], fields: Record<string, unknown>) => void): void {
    const inLinks = new Set(this.map.flatMap(({ kind, content }) => (kind === 'link' ? [content.from as LinkEndText, content.to as LinkEndText].flatMap((end) => (end?.object === number.object ? (end?.fields ?? []) : [])) : [])))
    const inOthers = new Set([...this.numbers.values()].flatMap((other) => [...other.formula.matchAll(/count_different\(\s*([\w.]+)/g)].map(([, field]) => field!.split('.').at(-1)!)))
    const ofKeys = new Set(this.map.flatMap(({ kind, content }) => (kind === 'thing' ? Object.values((content as Partial<MapThing>).in ?? {}).flatMap((part) => (part.object === number.object || number.thing !== undefined ? [part.key].flat() : [])) : [])))
    const columns = Object.entries(table?.fields ?? {}).flatMap(([name, field]) => {
      if (!mayUse(field, 'join') && !mayUse(field, 'group')) return []
      const weight = (ofKeys.has(name) ? 3 : 0) + (inOthers.has(name) ? 2 : 0) + (inLinks.has(name) ? 1 : 0)
      return weight > 0 || mayUse(field, 'join') ? [{ name, weight }] : []
    }).filter(({ name }) => !(table?.key.length === 1 && table.key[0] === name)).toSorted((a, b) => b.weight - a.weight).slice(0, 6)
    for (const call of calls) {
      const args = call.args.map((arg) => number.formula.slice(arg.from, arg.to))
      const as = (text: string): { formula: string } => ({ formula: number.formula.slice(0, call.from) + text + number.formula.slice(call.to) })
      if (call.name === 'count') for (const { name, weight } of columns) set('meaning', 3 + weight + fits(false), [name], as(`count_different(${[name, ...args].join(', ')})`))
      if (call.name === 'count_different') {
        set('meaning', 3 + fits(true), [], as(`count(${args.slice(1).join(', ')})`))
        for (const { name, weight } of columns) if (name !== args[0]) set('meaning', weight, [name], as(`count_different(${[name, ...args.slice(1)].join(', ')})`))
      }
      if (call.name === 'average') set('meaning', -2, [], as(`sum(${args.join(', ')})`))
      // a few that lie for weeks make an average long, and people mean the one in the middle
      if (call.name === 'average' || call.name === 'median') set('meaning', -3, [], as(`${call.name === 'average' ? 'median' : 'average'}(${args.join(', ')})`))
    }
  }

  /** One that the other numbers of the same table have, one that says what a mark of the table says, one less, or one that says something else. */
  private conditions(number: NumberText, table: Table | null, fits: (isMore: boolean) => number, set: (cause: Cause, weight: number, about: readonly string[], fields: Record<string, unknown>) => void): void {
    const terms = termsOf(number.where)
    if (terms === null) return
    const texts = terms.map(({ text }) => text)
    const has = (term: string): boolean => texts.some((one) => isSameTerm(one, term))
    const add = (term: string, weight: number, about: readonly string[]): void => { if (!has(term)) set('rule', weight + fits(false), about, { where: joined([...texts, term]) }) }
    const others = new Map<string, { times: number; about: string[] }>()
    for (const other of this.numbers.values()) {
      if (other === number || !this.isOverSame(other, number)) continue
      for (const { text, expr } of termsOf(other.where) ?? []) others.set(text, { times: (others.get(text)?.times ?? 0) + 1, about: [...partsOfExpr(expr)].flatMap((part) => nameIn(part) ?? (part.kind === 'literal' ? [String(part.value)] : [])) })
    }
    for (const [term, { times: often, about }] of others) add(term, 4 + Math.min(often, 4), about)
    const marks = [...(table ? [{ table, before: '' }] : []), ...this.beside(number).map((one) => ({ table: one, before: `${one.name}.` }))]
    for (const { table: { fields }, before } of marks) {
      for (const [name, field] of Object.entries(fields)) {
        if (!isOpenField(field)) continue
        if (field.type === 'boolean') { add(`not ${before}${name}`, 4, [before + name]); add(`${before}${name}`, 0, [before + name]) }
        // empty as long as it is open, or until somebody leaves
        else if (before === '' && isTimeField(field) && 'nullable' in field && field.nullable === true) { add(`is_missing(${name})`, 2, [name]); add(`not is_missing(${name})`, 1, [name]) }
        else if (before === '' && 'value_words' in field) for (const { values } of field.value_words ?? []) if (values.length === 1) add(`${name} != ${quoted(values[0]!)}`, 1, [name, String(values[0])])
      }
    }
    terms.forEach(({ expr }, at) => set('rule', 2 + fits(true), [...partsOfExpr(expr)].flatMap((part) => nameIn(part) ?? []), { where: joined(texts.filter((_, index) => index !== at)) }))
    const whole = typeof number.where === 'string' ? parseExpression(number.where, { inRows: true, ofTables: true }) : null
    if (whole?.ok) for (const { text, about } of turned(number.where!, whole.expr, this.valuesOf(table))) set('rule', 2, about, { where: text })
  }

  /** Another column of the same sort: gross for net, the day of the order for the day of the parcel. And a comparison in the formula itself. */
  private fields(number: NumberText, table: Table | null, tree: Expr | null, set: (cause: Cause, weight: number, about: readonly string[], fields: Record<string, unknown>) => void): void {
    if (!tree) return
    for (const part of partsOfExpr(tree)) {
      const name = nameIn(part)
      const [before, last] = name?.includes('.') ? [`${name.split('.')[0]!}.`, name.split('.').at(-1)!] : ['', name]
      const own = before === '' ? table : (this.map.flatMap(({ kind, id }) => ((kind === 'thing' || kind === 'object') && `${queryName(id)}.` === before ? [this.table(id, kind === 'thing')] : []))[0] ?? null)
      const field = own && last !== null && Object.hasOwn(own.fields, last) ? own.fields[last]! : undefined
      if (!field) continue
      for (const [other, what] of Object.entries(own!.fields)) {
        if (other === last || sortOf(what) !== sortOf(field) || (isNumberField(field) && mayUse(field, 'add_up') && !mayUse(what, 'add_up')) || !isOpenField(what)) continue
        set('meaning', isNumberField(field) ? 4 : 1, [other], { formula: number.formula.slice(0, part.from) + before + other + number.formula.slice(part.to) })
      }
    }
    for (const { text, about } of turned(number.formula, tree, this.valuesOf(table))) set('rule', isShare(tree) ? 3 : 1, about, { formula: text })
  }

  /** The question with its JOIN over another column of this table: the model joined as the map said. Undefined when it names no such JOIN. */
  private joinedBy(table: string, now: string, instead: string): string | undefined {
    const names = new Set([...this.asked.query.matchAll(/\b(?:from|join)\s+(\w+)(?:\s+(?:as\s+)?(?!(?:on|join|left|right|inner|full|cross|where|group|order|having|limit)\b)(\w+))?/gi)].flatMap(([, name, short]) => (name!.toLowerCase() === table.toLowerCase() ? [(short ?? name!).toLowerCase()] : [])))
    const isIt = (name: string, column: string): boolean => names.has(name.toLowerCase()) && column.toLowerCase() === queryName(now).toLowerCase()
    const query = this.asked.query.replace(/\b(\w+)\.(\w+)(\s*=\s*)(\w+)\.(\w+)\b/g, (text, a: string, one: string, is: string, b: string, two: string) =>
      (isIt(a, one) ? `${a}.${queryName(instead)}${is}${b}.${two}` : isIt(b, two) ? `${a}.${one}${is}${b}.${queryName(instead)}` : text))
    return query === this.asked.query ? undefined : query
  }

  /** The wrong column on one of its sides, or a condition that it lacks. */
  private link(id: string, link: EntryContent): void {
    for (const side of ['from', 'to'] as const) {
      const end = link[side] as LinkEndText | undefined
      const table = end?.object === undefined ? null : this.table(end.object, false)
      if (!table || end?.fields?.length !== 1) continue
      const now = end.fields[0]!
      for (const [name, field] of Object.entries(table.fields)) {
        if (name === now || !mayUse(field, 'join') || String(field.type) !== String(table.fields[now]?.type ?? field.type)) continue
        this.put('link', 4 + (table.key.includes(name) ? 1 : 0), [name, field.title ?? ''], [{ kind: 'link', id, set: { [side]: { ...end, fields: [name] } } }], this.joinedBy(table.name, now, name))
      }
    }
    if (link.when !== undefined) this.put('link', 1, [], [{ kind: 'link', id, set: { when: null } }])
  }

  /** Two words of a column that stand at each other's value: the model asked for the value that the map named. */
  private values(id: string): void {
    const table = this.table(id, false)
    for (const [name, field] of Object.entries(table?.fields ?? {})) {
      const words = 'value_words' in field ? (field.value_words ?? []) : []
      for (const [at, one] of words.entries()) {
        for (const value of one.values) {
          if (typeof value !== 'string' || !this.asked.query.includes(`'${value.replaceAll("'", "''")}'`)) continue
          for (const [place, other] of words.entries()) {
            if (place === at) continue
            for (const instead of other.values) {
              if (typeof instead !== 'string') continue
              const swapped = words.map((word, index) => (index === at ? { ...word, values: word.values.map((v) => (v === value ? instead : v)) } : index === place ? { ...word, values: word.values.map((v) => (v === instead ? value : v)) } : word))
              const query = this.asked.query.replaceAll(`'${value.replaceAll("'", "''")}'`, `'${instead.replaceAll("'", "''")}'`)
              this.put('meaning', 5, [one.word, other.word, instead], [{ kind: 'object', id, set: { [`fields.${name}.value_words`]: swapped } }], query)
            }
          }
        }
      }
    }
  }

  /** The question says a word that stands at another number than the one that it means. */
  private otherNumber(id: string, number: NumberText): void {
    const said = (word: string): boolean => { const parts = wordsOf(word); return parts.length > 0 && parts.every((part) => this.words.has(part)) }
    const word = (number.also ?? []).find(said)
    const pointed = this.map.find(({ kind, content }) => kind === 'word' && (content.stands_for as { number?: string } | undefined)?.number === id && [content.title as string, ...((content.also as string[] | undefined) ?? [])].some(said))
    if (word === undefined && !pointed) return
    for (const [other, { also = [], title, ...of }] of this.numbers) {
      if (other === id) continue
      const query = this.asked.query.replace(new RegExp(`(?<![\\w.])${queryName(id)}(?![\\w.])`, 'gi'), queryName(other))
      if (query === this.asked.query) continue
      const changes: Change[] = [
        ...(word === undefined ? [] : [{ kind: 'number', id, set: { also: number.also!.length === 1 ? null : number.also!.filter((one) => one !== word) } } as const, { kind: 'number', id: other, set: { also: [...also, word] } } as const]),
        ...(pointed ? [{ kind: 'word', id: pointed.id, set: { stands_for: { number: other } } } as const] : []),
      ]
      this.put('meaning', this.isOverSame(of as NumberText, number) ? 4 : 2, [title], changes, query)
    }
  }

  /** A field that several systems have, and the other one is right. */
  private leads(id: string, thing: EntryContent & Pick<MapThing, 'in' | 'leads'>): void {
    for (const [name, part] of Object.entries(thing.leads ?? {})) {
      if (!new RegExp(`\\b${name}\\b`, 'i').test(this.asked.query)) continue
      for (const [other, of] of Object.entries(thing.in)) {
        if (other === part) continue
        const nameOf = commonNames(of)
        if (Object.keys(this.table(of.object, false)?.fields ?? {}).some((field) => nameOf(field) === name)) this.put('sources', 3, [name, other], [{ kind: 'thing', id, set: { leads: { ...thing.leads, [name]: other } } }])
      }
    }
  }

  all(): Idea[] {
    const rests = [...this.asked.rests]
    // a number that is made of others is as wrong as they are
    for (const { kind, id } of rests) {
      const number = kind === 'number' ? this.numbers.get(id) : undefined
      if (number) for (const [other] of this.numbers) if (new RegExp(`(?<![\\w.])${queryName(other)}(?![\\w.(])`).test(number.formula) && !rests.some((one) => one.kind === 'number' && one.id === other)) rests.push({ kind: 'number', id: other })
    }
    for (const { kind, id } of rests) {
      const content = this.of(kind, id)
      if (!content) continue
      if (kind === 'number') { this.number(id, content as NumberText); this.otherNumber(id, content as NumberText) }
      else if (kind === 'link') this.link(id, content)
      else if (kind === 'object') this.values(id)
      else if (kind === 'thing') this.leads(id, content as EntryContent & Pick<MapThing, 'in' | 'leads'>)
    }
    const seen = new Set<string>()
    const said = (about: string[]): number => (about.some((text) => wordsIn(text).some((word) => [...this.words].some((one) => one === word || (Math.min(one.length, word.length) >= 4 && (one.startsWith(word) || word.startsWith(one)))))) ? 2 : 0)
    return this.found
      .map((one, at) => ({ one, at, weight: one.weight + said(one.about) }))
      .toSorted((a, b) => b.weight - a.weight || a.at - b.at)
      .flatMap(({ one: { cause, changes, query } }) => {
        const key = `${keyOfChanges(changes)} ${query ?? ''}`
        if (seen.has(key)) return []
        seen.add(key)
        return changed(this.map, changes).ok ? [{ cause, changes, ...(query !== undefined && { query }) }] : []
      })
      .slice(0, MOST_IDEAS)
  }
}

/** The likeliest first. Empty: the answer rests on nothing in the map that a program can turn around. */
export const ideasFor = (map: readonly MapText[], asked: Asked): Idea[] => new Ideas(map, asked).all()
