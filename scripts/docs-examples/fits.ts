/**
 * Whether a piece of an example fits somewhere: in a file of a package, in the settings of the Runtime, in a request or an answer of the API. A guide shows the lines that
 * it is about, so a field may be missing, and nobody says which part it is. So the piece is laid on each object, list and map that there is, and the place where it has the
 * fewest mistakes speaks.
 */

/** What this needs of a schema of Zod: its definition, and the way to ask it. */
interface Schema {
  _zod: { def: {
    type: string; shape?: Record<string, Schema>; keyType?: Schema; valueType?: Schema; element?: Schema; options?: Schema[]; in?: Schema; out?: Schema; getter?: () => Schema
    items?: Schema[]; left?: Schema; right?: Schema; innerType?: Schema; catchall?: Schema
  } }
  safeParse(value: unknown, how: { reportInput: true }): { success: true } | { success: false; error: { issues: Issue[] } }
}
interface Issue { code: string; path: PropertyKey[]; message: string; input?: unknown; errors?: Issue[][] }

interface Mistake { path: string; message: string; isMissing: boolean }
export interface Fit { where: string; wrong: Mistake[] }

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const at = (value: unknown, path: readonly PropertyKey[]): unknown => path.reduce<unknown>((one, step) => (typeof one === 'object' && one !== null ? (one as Record<PropertyKey, unknown>)[step] : one), value)

const weightOf = (mistakes: readonly Mistake[]): number => mistakes.reduce((sum, { isMissing, path }) => sum + (isMissing ? 1 : path.includes('.') ? 10 : 100), 0)
const least = (many: Mistake[][]): Mistake[] => many.toSorted((a, b) => weightOf(a) - weightOf(b))[0] ?? []

/** What a guide leaves to whoever copies it: a value that is shortened with "…", a "<name>", and one that stands in a variable or in a file of another machine. */
const isOpen = (value: unknown): boolean => (typeof value === 'string' ? /…|<[^>]+>/.test(value) : isMap(value) && ['env', 'file'].some((field) => typeof value[field] === 'string'))
const isElsewhere = ({ message }: Issue): boolean => /cannot be read\b.*\(ENOENT\)|^has no file "/.test(message)
/** An answer has its times as texts, and the schema of it has them before they are written. */
const isDay = ({ message }: Issue, value: unknown): boolean => message.includes('expected date') && typeof value === 'string' && !Number.isNaN(Date.parse(value))
const isMissing = ({ code, input, message }: Issue, value: unknown): boolean => (value === undefined && code === 'custom') || (code === 'invalid_type' && input === undefined) || /is missing|is needed|has to have|needs /.test(message)

const mistakesOf = (issues: readonly Issue[], before: PropertyKey[], value: unknown): Mistake[] => issues.flatMap((issue) => {
  const [path, here] = [[...before, ...issue.path], at(value, issue.path)]
  if (isOpen(here) || isOpen(issue.path.at(-1)) || isElsewhere(issue) || isDay(issue, here)) return []
  if (issue.code === 'invalid_union' && issue.errors?.length) return least(issue.errors.map((one) => mistakesOf(one, path, here)))
  return [{ path: path.join('.'), message: issue.message, isMissing: isMissing(issue, here) }]
})

const noField = (path: readonly PropertyKey[]): Mistake => ({ path: path.join('.'), message: 'There is no such field.', isMissing: false })

/** Fields that an object does not have. An answer of a route takes them away without a word, and in a guide they are a mistake. */
function unknownIn(schema: Schema | undefined, value: unknown, path: PropertyKey[]): Mistake[] {
  const def = schema?._zod.def
  if (!def || typeof value !== 'object' || value === null) return []
  if (def.type === 'object') {
    const takesMore = def.catchall !== undefined && def.catchall._zod.def.type !== 'never'
    return Object.entries(value).flatMap(([field, one]) => (Object.hasOwn(def.shape!, field) ? unknownIn(def.shape![field], one, [...path, field]) : takesMore ? [] : [noField([...path, field])]))
  }
  if (def.type === 'array') return Array.isArray(value) ? value.flatMap((one, index) => unknownIn(def.element, one, [...path, index])) : []
  if (def.type === 'record') return Object.entries(value).flatMap(([field, one]) => unknownIn(def.valueType, one, [...path, field]))
  if (def.type === 'union') return least(def.options!.filter((one) => one.safeParse(value, { reportInput: true }).success).map((one) => unknownIn(one, value, path)))
  // what both sides do not know, nobody knows
  if (def.type === 'intersection') {
    const right = new Set(unknownIn(def.right, value, path).map((one) => one.path))
    return unknownIn(def.left, value, path).filter((one) => right.has(one.path))
  }
  return unknownIn(def.in ?? def.getter?.() ?? def.innerType, value, path)
}

function ask(schema: Schema, value: unknown, ...path: PropertyKey[]): Mistake[] {
  const read = schema.safeParse(value, { reportInput: true })
  return read.success ? unknownIn(schema, value, path) : mistakesOf(read.error.issues, path, value)
}

/** A list or a map of anything takes every piece, so it says nothing about one. */
const takesAnything = (schema: Schema): boolean => ['a', 1, { zz_0: 'a' }, ['a']].every((value) => schema.safeParse(value, { reportInput: true }).success)

export class Places {
  readonly #objects: Array<{ name: string; shape: Record<string, Schema> }> = []
  readonly #maps: Array<{ name: string; key: Schema; value: Schema }> = []
  readonly #lists: Array<{ name: string; item: Schema }> = []
  readonly #seen = new Set<Schema>()

  /** A schema with everything that is in it. Each type of Zod fits. */
  add(name: string, schema: unknown): this {
    this.#collect(schema as Schema | undefined, name)
    return this
  }

  /** Groups that stand beside each other in one file, such as the settings. */
  addGroups(name: string, groups: Readonly<Record<string, unknown>>): this {
    this.#objects.push({ name, shape: groups as Record<string, Schema> })
    for (const [group, schema] of Object.entries(groups)) this.add(group, schema)
    return this
  }

  #collect(schema: Schema | undefined, name: string): void {
    if (!schema || this.#seen.has(schema)) return
    this.#seen.add(schema)
    const def = schema._zod.def
    if (def.type === 'object') {
      this.#objects.push({ name, shape: def.shape! })
      for (const [field, one] of Object.entries(def.shape!)) this.#collect(one, `${name}.${field}`)
    } else if (def.type === 'record') {
      if (!takesAnything(def.valueType!)) this.#maps.push({ name, key: def.keyType!, value: def.valueType! })
      this.#collect(def.valueType, `${name}.<name>`)
    } else if (def.type === 'array') {
      if (!takesAnything(def.element!)) this.#lists.push({ name, item: def.element! })
      this.#collect(def.element, `${name}[]`)
    } else for (const one of [...(def.options ?? []), ...(def.items ?? []), def.in, def.out, def.getter?.(), def.left, def.right, def.innerType]) this.#collect(one, name)
  }

  /** Where the piece fits best, and what is wrong with it there. What only is missing is no mistake of a guide. */
  fitOf(value: unknown): Fit {
    const all: Fit[] = []
    if (isMap(value)) {
      const fields = Object.entries(value)
      for (const { name, shape } of this.#objects) {
        if (fields.some(([field]) => Object.hasOwn(shape, field))) all.push({ where: name, wrong: fields.flatMap(([field, one]) => (Object.hasOwn(shape, field) ? ask(shape[field]!, one, field) : [noField([field])])) })
      }
      for (const { name, key, value: of } of this.#maps) {
        // any name can stand in a map, so a piece that is wrong inside is rather something else
        const wrong = fields.flatMap(([field, one]) => [...ask(key, field, field), ...ask(of, one, field)])
        if (wrong.every((one) => one.isMissing)) all.push({ where: `${name}.<name>`, wrong })
      }
    } else if (Array.isArray(value)) for (const { name, item } of this.#lists) all.push({ where: `${name}[]`, wrong: value.flatMap((one, index) => ask(item, one, index)) })
    const best = all.toSorted((a, b) => weightOf(a.wrong) - weightOf(b.wrong))[0] ?? { where: 'nowhere', wrong: [{ path: '', message: 'It fits nowhere.', isMissing: false }] }
    return { where: best.where, wrong: best.wrong.filter((one) => !one.isMissing) }
  }
}

/** Each text in it, however deep. */
export const textsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])

/** In words: where it was laid, and its first mistakes. */
export const saidOf = ({ where, wrong }: Fit): string => `in ${where}: ${wrong.slice(0, 3).map(({ path, message }) => `${path}: ${message.slice(0, 160)}`).join(' | ')}`
