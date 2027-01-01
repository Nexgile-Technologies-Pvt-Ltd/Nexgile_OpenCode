/**
 * The form of an answer, without anything that stands in it: which fields it has, and of which kind each of them is (RDY-3,
 * docs/agents/check-a-connection.md). The forms of the made-up copies lie in `./copy`, and what a real system answers is held against them. A name of a
 * field goes into a report only when the copy knows it, or when it looks like one that a program has given: a company can call its own fields as it likes.
 */

export const VALUE_KINDS = ['empty', 'yes_no', 'number', 'text', 'list', 'object'] as const
export type ValueKind = (typeof VALUE_KINDS)[number]

export interface Shape {
  kinds: ValueKind[]
  /** Of an object. `isAlways`: it was in each answer. */
  fields?: Record<string, { shape: Shape; isAlways: boolean }>
  /** Of a list: of all its entries. */
  entries?: Shape
}

const MOST_ENTRIES = 200
const MOST_DEEP = 12

const IS_NUMBER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){2,}(?:-[0-9a-f]{12})?$/i
/** What a system gives out as the name of a field: the numbers of lists, headers and pictures in Google Docs, and the marks that our changes leave there. All of them have one form. */
const IS_GIVEN_OUT = /^kix\.|^nexgile_call /
const ANY = '*'
const kindOf = (value: unknown): ValueKind => (value === null || value === undefined ? 'empty' : Array.isArray(value) ? 'list' : typeof value === 'object' ? 'object' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'yes_no' : 'text')

export function shapeOf(value: unknown, depth = 0): Shape {
  const kind = kindOf(value)
  const shape: Shape = { kinds: [kind] }
  if (depth === MOST_DEEP) return shape
  if (kind === 'list') {
    const entries = (value as unknown[]).slice(0, MOST_ENTRIES).map((one) => shapeOf(one, depth + 1))
    if (entries.length > 0) shape.entries = entries.reduce(joined)
  }
  // a number of ours that the system says again, as the name of a field, says nothing about its form
  if (kind === 'object') {
    const all = Object.entries(value as object).filter(([name]) => !IS_NUMBER.test(name)).map(([name, one]) => [name, shapeOf(one, depth + 1)] as const)
    const given = all.filter(([name]) => IS_GIVEN_OUT.test(name)).map(([, one]) => one)
    shape.fields = Object.fromEntries(all.filter(([name]) => !IS_GIVEN_OUT.test(name)).map(([name, one]) => [name, { shape: one, isAlways: true }]))
    if (given.length > 0) shape.fields[ANY] = { shape: given.reduce(joined), isAlways: false }
  }
  return shape
}

/** What holds for both. */
export function joined(one: Shape, other: Shape): Shape {
  const shape: Shape = { kinds: VALUE_KINDS.filter((kind) => one.kinds.includes(kind) || other.kinds.includes(kind)) }
  if (one.fields && other.fields) {
    const names = new Set([...Object.keys(one.fields), ...Object.keys(other.fields)])
    shape.fields = Object.fromEntries([...names].map((name) => {
      const [a, b] = [ownOf(one.fields!, name), ownOf(other.fields!, name)]
      return [name, a && b ? { shape: joined(a.shape, b.shape), isAlways: a.isAlways && b.isAlways } : { shape: (a ?? b)!.shape, isAlways: false }]
    }))
  } else if (one.fields ?? other.fields) shape.fields = one.fields ?? other.fields
  const entries = one.entries && other.entries ? joined(one.entries, other.entries) : (one.entries ?? other.entries)
  if (entries) shape.entries = entries
  return shape
}
const ownOf = <T>(all: Record<string, T>, name: string): T | undefined => (Object.hasOwn(all, name) ? all[name] : undefined)

/**
 * As it lies in a file. A kind is a word, or several with "|" between them. An object has its fields below their names, with "?" behind a name that is
 * not always there, and a list has the form of its entries in brackets. Kinds beside an object or a list stand under "|".
 */
export type Written = string | Written[] | { [name: string]: Written }

export function written({ kinds, fields, entries }: Shape): Written {
  const plain = kinds.filter((kind) => kind !== 'object' && kind !== 'list').join('|')
  const parts: Written[] = []
  if (kinds.includes('list')) parts.push(entries ? [written(entries)] : [])
  if (kinds.includes('object')) parts.push(Object.fromEntries(Object.entries(fields ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { shape, isAlways }]) => [`${name}${isAlways ? '' : '?'}`, written(shape)])))
  if (parts.length === 0) return plain
  if (plain === '' && parts.length === 1) return parts[0]!
  return { '|': plain, ...(parts.some(Array.isArray) && { '[]': parts.find(Array.isArray)! }), ...(parts.some((part) => !Array.isArray(part)) && { '{}': parts.find((part) => !Array.isArray(part))! }) }
}

export function readBack(form: Written): Shape {
  if (typeof form === 'string') return { kinds: form === '' ? [] : (form.split('|') as ValueKind[]) }
  if (Array.isArray(form)) return { kinds: ['list'], ...(form[0] !== undefined && { entries: readBack(form[0]) }) }
  if (Object.hasOwn(form, '|')) {
    const parts = [form['|']!, ...['[]', '{}'].flatMap((name) => (Object.hasOwn(form, name) ? [form[name]!] : []))].map(readBack)
    return parts.reduce(joined)
  }
  return { kinds: ['object'], fields: Object.fromEntries(Object.entries(form).map(([name, one]) => [name.replace(/\?$/, ''), { shape: readBack(one), isAlways: !name.endsWith('?') }])) }
}

/** One place at which an answer is not as the one of the copy. */
export interface Apart {
  /** `missing`: the copy always has this field, and here it is not. `kind`: it is there, and something else stands in it. `empty`: it is there without a value, which the copy never does. */
  what: 'missing' | 'kind' | 'empty'
  /** Where: `data.assignee.name`, with `*` for each entry of a list. */
  at: string
  ours: string
  theirs: string
}

/** Words of which programs make the names of their fields. */
const WORDS = 'id key name names title label text body content note notes comment comments message description summary subject about value values data type kind status state stage date time day at on by from to until since start end due begin created updated changed modified deleted closed done archived user users owner author person people member members assignee assigned account customer contact company team group project parent child children item items entry entries list count total amount size number no order position priority rank color colour url uri link links path file files email mail address phone display full first last short long raw html plain is has can was not and or of in with new old next prev previous more page pages cursor token code reason error errors result results meta info details field fields option options tag tags category role roles public private active enabled hidden read write version v at'.split(' ')
const wordsOf = (name: string): string[] => name.replaceAll(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter((word) => word !== '')
function wordsIn({ fields = {}, entries }: Shape): string[] {
  return [...Object.entries(fields).flatMap(([name, { shape }]) => [...wordsOf(name), ...wordsIn(shape)]), ...(entries ? wordsIn(entries) : [])]
}
const MOST_NAMES = 5
const saidKinds = (kinds: readonly ValueKind[]): string => kinds.join('|')

export interface CompareHow {
  /** Fields such as `custom_fields`, whatever they lie in: a company names what is below them itself, so nobody compares it. */
  ownNames?: readonly string[]
  /** How fields begin that a company has added beside those of the system. */
  ownFields?: RegExp
}

/** Where a real answer is not as the copy says. What it has beyond that is no difference: a copy never has everything. */
export function apart(copy: Shape, value: unknown, { ownNames = [], ownFields }: CompareHow = {}): Apart[] {
  const found = new Map<string, Apart>()
  /** An id, a field that a company has added, or words: it is there in the copy alone. */
  const isOwn = (name: string): boolean => /[^\w.@$:-]|\d{3}|__[cr]$/.test(name) || IS_NUMBER.test(name) || ownFields?.test(name) === true
  let words: ReadonlySet<string> | undefined
  /** A name that a program has given the field, and no word of a person: somebody can be the name of a field, as in `{ "Kim Kunde": … }`. */
  const isPlainName = (name: string): boolean => /^[@$_A-Za-z][A-Za-z_.@:-]{0,79}$/.test(name) && wordsOf(name).every((word) => (words ??= new Set([...WORDS, ...wordsIn(copy)])).has(word))
  const say = (one: Apart) => void (found.has(`${one.what} ${one.at}`) || found.set(`${one.what} ${one.at}`, one))
  const look = (ours: Shape, theirs: unknown, at: readonly string[]): void => {
    const kind = kindOf(theirs)
    const place = at.join('.')
    // the copy has never had anything there, so it does not know what belongs there
    if (kind !== 'empty' && ours.kinds.length === 1 && ours.kinds[0] === 'empty') return
    if (!ours.kinds.includes(kind)) return say({ what: kind === 'empty' ? 'empty' : 'kind', at: place, ours: saidKinds(ours.kinds), theirs: kind })
    if (kind === 'list' && ours.entries) for (const one of (theirs as unknown[]).slice(0, MOST_ENTRIES)) look(ours.entries, one, [...at, '*'])
    if (kind !== 'object' || !ours.fields || ownNames.includes(at.at(-1) ?? '')) return
    const there = theirs as Record<string, unknown>
    const more = Object.keys(there).filter((name) => !Object.hasOwn(ours.fields!, name) && isPlainName(name))
    for (const [name, { shape, isAlways }] of Object.entries(ours.fields)) {
      if (name === ANY) for (const given of Object.keys(there).filter((one) => IS_GIVEN_OUT.test(one)).slice(0, MOST_ENTRIES)) look(shape, there[given], [...at, ANY])
      else if (Object.hasOwn(there, name)) look(shape, there[name], [...at, name])
      else if (isAlways && !isOwn(name)) say({ what: 'missing', at: [...at, name].join('.'), ours: saidKinds(shape.kinds), theirs: alike(name, shape, there, more) })
    }
  }
  look(copy, value, [])
  return [...found.values()]
}

/** The fields that could be the missing one under another name: of the same kind, and unknown to the copy. The one with the most alike name first. */
function alike(name: string, { kinds }: Shape, there: Record<string, unknown>, more: readonly string[]): string {
  const plain = (one: string) => one.toLowerCase().replaceAll(/[^a-z]/g, '')
  const close = (one: string): number => {
    const [a, b] = [plain(name), plain(one)]
    let same = 0
    while (same < Math.min(a.length, b.length) && a[same] === b[same]) same++
    return a.includes(b) || b.includes(a) ? 100 : same
  }
  return more.filter((one) => kinds.includes(kindOf(there[one]))).sort((a, b) => close(b) - close(a)).slice(0, MOST_NAMES).join(', ')
}
