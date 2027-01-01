/**
 * What fits in a script while somebody writes it (SBX-2): behind "input" the fields that its steps hand over, with those of a loop over a list
 * of them, and behind "return {" the fields that the result needs. It is read as text, because a script that is being written is often no
 * program at that moment.
 */
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { decode } from '../files/text.ts'
import { type DataSchema, type JudgeSees, JUDGE_SEES, type JudgeScale, JudgeScaleSchema, type ObjectData, ObjectDataSchema, DataSchemaSchema, partOfPath, type ScriptLanguage } from '../schema/index.ts'
import { markShape, seenShape } from '../judges/code.ts'
import type { FunctionName } from '../scripts/index.ts'
import type { About, Hint, Hints, HintType } from './index.ts'

const fields = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const NOTHING: ObjectData = { type: 'object', properties: {} }

interface Shapes {
  input: ObjectData
  output: ObjectData
  /** What the function is called that gets this input. */
  name: FunctionName
}
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** Of a program that judges (EVA-5): what the judges that use it see, and the mark. The answer has the fields of all agents and workflows, because nobody knows here which one is judged. */
function shapesOfJudge(files: PackageFiles, language: ScriptLanguage, id: string): Shapes | null {
  const judges = [...files.keys()].filter((path) => partOfPath(path)?.part === 'judges').map((path) => lookAt(files, path)?.value).filter((file) => {
    const code = fields(file) ? file.code : null
    return fields(code) && code.script === id && (code.language ?? language) === language
  }) as Array<Record<string, unknown>>
  if (judges.length === 0) return null
  const named = judges.flatMap(({ sees }) => (sees === undefined ? ['input'] : listOf(sees))).filter((one): one is JudgeSees => (JUDGE_SEES as readonly unknown[]).includes(one))
  const parts = [...files.keys()].flatMap((path) => (['agents', 'workflows'].includes(partOfPath(path)?.part ?? '') ? [lookAt(files, path)?.value] : [])).filter(fields)
  const shapeOf = (field: 'input' | 'output'): ObjectData => together(parts.flatMap((part) => ObjectDataSchema.safeParse(part[field]).data ?? []))
  const scale = JudgeScaleSchema.safeParse(judges[0]!.scale)
  return { name: 'judge', input: seenShape([...new Set(named)], { output: judges.some(({ of }) => of !== undefined) ? undefined : shapeOf('output'), input: shapeOf('input') }), output: markShape(scale.success ? (scale.data as JudgeScale) : 'yes_no') }
}

/** What all steps that use this script hand over and take back. */
function shapesFor(files: PackageFiles, language: ScriptLanguage, id: string): Shapes {
  const judged = shapesOfJudge(files, language, id)
  if (judged) return judged
  const [input, output]: DataSchema[][] = [[], []]
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!fields(value)) return
    if (value.kind === 'script' && value.language === language && value.script === id) {
      const [given, result] = [ObjectDataSchema.safeParse(value.input), DataSchemaSchema.safeParse(value.output)]
      if (given.success) input!.push(given.data)
      if (result.success) output!.push(result.data)
    } else Object.values(value).forEach(visit)
  }
  for (const [path, bytes] of files) {
    if (partOfPath(path)?.part !== 'workflows') continue
    const read = decode(bytes)
    if (read.ok && read.file.text.includes(id)) visit(lookAt(files, path)?.value)
  }
  return { name: 'run', input: together(input!), output: together(output!) }
}
/** A field that one of them has is offered, and it is needed only when it is needed in each. */
function together(shapes: readonly DataSchema[]): ObjectData {
  const groups = shapes.filter((shape) => shape.type === 'object')
  const properties = Object.assign({}, ...groups.map((shape) => shape.properties).reverse()) as ObjectData['properties']
  return { ...NOTHING, properties, required: Object.keys(properties).filter((name) => groups.every(({ required = [] }) => required.includes(name))) }
}

// --- What a name in the script stands for ---------------------------------------------------------------------------------------------------

/**
 * A value with what is taken out of it: `input["lines"][0]`, `input.lines?.[0].sum`, `row.get("sum")`. It begins where nothing stands before
 * it, and is not longer than anybody writes one, so that a long line is read once and not from each of its letters.
 */
const CHAIN = String.raw`(?<![\w$.\])])[A-Za-z_$][\w$]*(?:\??\.?\[[^\[\]\n]*\]|\.get\([^()\n]*\)|\.at\([^()\n]*\)|\??\.[A-Za-z_$][\w$]*(?![\w$(])){0,12}`
const TAKEN = /\??\.?\[\s*(?:(["'])([^"'\n]*)\1|[^\[\]\n]*)\s*\]|\.get\(\s*(["'])([^"'\n]*)\3[^()\n]*\)|\.at\([^()\n]*\)|\??\.([A-Za-z_$][\w$]*)/y

type Scope = (name: string) => DataSchema | undefined

const itemOf = (shape: DataSchema | undefined): DataSchema | undefined => (shape?.type === 'array' ? shape.items : undefined)
const fieldOf = (shape: DataSchema | undefined, name: string): DataSchema | undefined => (shape?.type === 'object' && Object.hasOwn(shape.properties, name) ? shape.properties[name] : undefined)

function shapeOf(chain: string, scope: Scope): DataSchema | undefined {
  const base = /^[A-Za-z_$][\w$]*/.exec(chain)?.[0]
  if (base === undefined) return undefined
  let shape = scope(base)
  TAKEN.lastIndex = base.length
  while (shape && TAKEN.lastIndex < chain.length) {
    const taken = TAKEN.exec(chain)
    if (!taken) return undefined
    const name = taken[2] ?? taken[4] ?? taken[5]
    shape = name === undefined ? itemOf(shape) : fieldOf(shape, name)
  }
  return shape
}

/** Where a name gets its value. `one`: the name, `many`: the names between `{` and `}`, `of`: what it is taken from, as a value or item by item. */
const GIVEN: Readonly<Record<ScriptLanguage, ReadonlyArray<{ is: RegExp; by: 'value' | 'item' }>>> = {
  python: [
    { is: new RegExp(String.raw`^[ \t]*(?<one>[A-Za-z_]\w*)[ \t]*(?::[^=\n]+)?=[ \t]*(?<of>${CHAIN})[ \t]*(?:#.*)?$`, 'gm'), by: 'value' },
    { is: new RegExp(String.raw`\bfor[ \t]+(?:\w+[ \t]*,[ \t]*)?(?<one>[A-Za-z_]\w*)[ \t]+in[ \t]+(?:(?:enumerate|sorted|reversed|list)\([ \t]*)?(?<of>${CHAIN})`, 'g'), by: 'item' },
    { is: new RegExp(String.raw`(?<of>${CHAIN})[ \t]*,[ \t]*key[ \t]*=[ \t]*lambda[ \t]+(?<one>[A-Za-z_]\w*)`, 'g'), by: 'item' },
  ],
  javascript: [
    { is: new RegExp(String.raw`\b(?:const|let|var)\s+(?:(?<one>[A-Za-z_$][\w$]*)|\{(?<many>[^{}]*)\})\s*=\s*(?<of>${CHAIN})\s*(?:;|$)`, 'gm'), by: 'value' },
    { is: new RegExp(String.raw`\bfor\s*\(\s*(?:const|let|var)\s+(?:(?<one>[A-Za-z_$][\w$]*)|\{(?<many>[^{}]*)\})\s+of\s+(?<of>${CHAIN})`, 'g'), by: 'item' },
    { is: new RegExp(String.raw`(?<of>${CHAIN})\??\.(?:map|filter|forEach|some|every|find|findIndex|findLast|flatMap|sort|toSorted)\(\s*(?:async\s*)?\(?\s*(?:(?<one>[A-Za-z_$][\w$]*)|\{(?<many>[^{}]*)\})`, 'g'), by: 'item' },
  ],
}
const RUN: Readonly<Record<FunctionName, Record<ScriptLanguage, RegExp>>> = {
  run: {
    python: /\bdef[ \t]+run\([ \t]*(?<one>[A-Za-z_]\w*)/,
    javascript: /\brun\s*(?:=\s*(?:async\s*)?(?:function\b[^(]*)?)?\(?\s*(?:(?<one>[A-Za-z_$][\w$]*)|\{(?<many>[^{}]*)\})/,
  },
  judge: {
    python: /\bdef[ \t]+judge\([ \t]*(?<one>[A-Za-z_]\w*)/,
    javascript: /\bjudge\s*(?:=\s*(?:async\s*)?(?:function\b[^(]*)?)?\(?\s*(?:(?<one>[A-Za-z_$][\w$]*)|\{(?<many>[^{}]*)\})/,
  },
}
/** `a, b: c, d = 1` as the fields and the names that they get. */
const names = (list: string): Array<[field: string, name: string]> =>
  list.split(',').flatMap((one) => {
    const found = /^\s*([A-Za-z_$][\w$]*)\s*(?::\s*([A-Za-z_$][\w$]*))?/.exec(one)
    return found ? [[found[1]!, found[2] ?? found[1]!]] : []
  })

/** The names at this place: of two with the same name the nearest one above, or the first one below. */
function scopeAt(language: ScriptLanguage, text: string, offset: number, { input, name }: Shapes): { scope: Scope; run: string | null } {
  type Given = { at: number; shape: (scope: Scope) => DataSchema | undefined }
  const all = new Map<string, Given[]>()
  const give = (name: string, given: Given) => all.set(name, [...(all.get(name) ?? []), given])
  const take = (at: number, one: string | undefined, many: string | undefined, shape: Given['shape']) => {
    if (one !== undefined) give(one, { at, shape })
    for (const [field, name] of names(many ?? '')) give(name, { at, shape: (scope) => fieldOf(shape(scope), field) })
  }
  const run = RUN[name][language].exec(text)
  if (run) take(run.index, run.groups!.one, run.groups!.many, () => input)
  for (const { is, by } of GIVEN[language]) {
    for (const { index, groups } of text.matchAll(is)) take(index, groups!.one, groups!.many, (scope) => (by === 'value' ? shapeOf(groups!.of!, scope) : itemOf(shapeOf(groups!.of!, scope))))
  }
  const asked = new Set<string>()
  const scope: Scope = (name) => {
    // "x = x["lines"]" leads back to itself
    if (asked.has(name)) return undefined
    asked.add(name)
    const found = all.get(name) ?? []
    const shape = (found.findLast(({ at }) => at < offset) ?? found[0])?.shape(scope)
    asked.delete(name)
    return shape
  }
  return { scope, run: run?.groups!.one ?? null }
}

// --- Words ----------------------------------------------------------------------------------------------------------------------------------

function typeOf(shape: DataSchema): HintType {
  switch (shape.type) {
    case 'string': return shape.format === 'date' ? 'date' : shape.format === 'date-time' ? 'time' : shape.format !== 'decimal' ? 'text' : shape.currency || shape.currency_field ? 'money' : 'decimal'
    case 'integer': return 'whole'
    case 'boolean': return 'boolean'
    case 'array': return 'list'
    case 'object': return 'group'
  }
}
/** Days, moments and amounts are texts in the input, and this makes of them what a program calculates with. */
const MADE: Readonly<Record<ScriptLanguage, Partial<Record<HintType, string>>>> = {
  python: { date: 'A text. date.fromisoformat(…) makes a day of it.', time: 'A text. datetime.fromisoformat(…) makes a moment of it.', decimal: 'A text, so that no digit is lost. Decimal(…) makes a number of it.', money: 'A text, so that no cent is lost. Decimal(…) makes a number of it.' },
  javascript: { date: 'A text. new Date(…) makes a day of it.', time: 'A text. new Date(…) makes a moment of it.', decimal: 'A text, so that no digit is lost. Number(…) makes a number of it.', money: 'A text, so that no cent is lost. Number(…) makes a number of it.' },
}
const ENDS: Partial<Record<HintType, string>> = { date: 'A day, or a text such as "2027-03-01".', time: 'A moment with its time zone, or a text such as "2027-03-01T08:00:00Z".', decimal: 'An exact number as a text, such as "12.50". Python can give a Decimal.', money: 'An exact amount as a text, such as "12.50". Python can give a Decimal.' }

const words = (name: string, shape: DataSchema, group: ObjectData, abouts: Partial<Record<HintType, string>>): Pick<Hint, 'label' | 'title' | 'about' | 'type' | 'isOptional'> => {
  const type = typeOf(shape)
  const about = [shape.description, abouts[type]].filter(Boolean).join(' ')
  return { label: name, ...(shape.title !== undefined && { title: shape.title }), ...(about && { about }), type, ...((!group.required?.includes(name) || shape.nullable) && { isOptional: true }) }
}

// --- What is asked --------------------------------------------------------------------------------------------------------------------------

/** Whether this place is in a comment, or in a text that is no name of a field. */
function isInWords(language: ScriptLanguage, line: string): boolean {
  let quote = ''
  for (let at = 0; at < line.length; at++) {
    const sign = line[at]!
    if (quote !== '') {
      if (sign === '\\') at++
      else if (sign === quote) quote = ''
    } else if (sign === '"' || sign === "'" || sign === '`') quote = sign
    else if (language === 'python' ? sign === '#' : line.startsWith('//', at)) return true
  }
  return quote !== ''
}

/** What stands before the cursor in a line is read this far. */
const LONGEST_LINE = 1_000

const isName = (name: string): boolean => /^[A-Za-z_$][\w$]*$/.test(name)
const IN_BRACKETS = new RegExp(`(?<of>${CHAIN})(?<open>\\??\\.?\\[|\\.get\\()[ \\t]*(?<quote>["'])(?<word>[^"'\\n]*)$`)
const BEHIND_DOT = new RegExp(`(?<of>${CHAIN})\\??\\.(?<word>[\\w$]*)$`)

/** The names that the result has already, when this place is a name in `return { … }`. */
function inResult(text: string, offset: number): { has: Set<string>; quote: string; word: string } | null {
  const start = text.lastIndexOf('return', offset - 1)
  if (start < 0) return null
  const before = /^return\s*\(?\s*\{/.exec(text.slice(start))
  if (!before || start + before[0].length > offset) return null
  const inside = text.slice(start + before[0].length, offset)
  let depth = 0
  let quote = ''
  let from = 0
  for (let at = 0; at < inside.length; at++) {
    const sign = inside[at]!
    if (quote !== '') {
      if (sign === '\\') at++
      else if (sign === quote) quote = ''
    } else if (sign === '"' || sign === "'" || sign === '`') quote = sign
    else if ('([{'.includes(sign)) depth++
    else if (')]}'.includes(sign)) depth--
    else if (sign === ',' && depth === 0) from = at + 1
    if (depth < 0) return null
  }
  const own = depth === 0 ? /^\s*(["']?)([\w$-]*)$/.exec(inside.slice(from)) : null
  if (!own || (quote !== '' && own[1] !== quote)) return null
  const has = new Set([...inside.slice(0, from).matchAll(/(?:^|,)\s*["']?([\w$-]+)["']?\s*(?=[:,])/g)].map((match) => match[1]!))
  return { has, quote: own[1]!, word: own[2]! }
}

/** What can be written at this place of a script. Null when nothing is known about it. */
export function hintsInScript(files: PackageFiles, language: ScriptLanguage, id: string, text: string, offset: number): Hints | null {
  const shapes = shapesFor(files, language, id)
  const { input, output } = shapes
  const line = text.slice(Math.max(text.lastIndexOf('\n', offset - 1) + 1, offset - LONGEST_LINE), offset)
  const rest = /^[\w$-]*/.exec(text.slice(offset))![0]
  const next = text[offset + rest.length]
  const { scope, run } = scopeAt(language, text, offset, shapes)
  const of = (shape: DataSchema | undefined, insert: (name: string) => string, from: number): Hints | null =>
    shape?.type !== 'object' ? null : { from, to: offset + rest.length, hints: Object.entries(shape.properties).flatMap(([name, one]): Hint[] => {
      const written = insert(name)
      return written === '' ? [] : [{ ...words(name, one, shape, MADE[language]), kind: 'name', insert: written }]
    }) }

  const inBrackets = IN_BRACKETS.exec(line)
  const bracket = inBrackets?.groups
  if (bracket) {
    if (isInWords(language, line.slice(0, inBrackets!.index))) return null
    const close = next === bracket.quote ? '' : bracket.quote! + (bracket.open!.includes('(') ? ')' : ']')
    return of(shapeOf(bracket.of!, scope), (name) => name + close, offset - bracket.word!.length)
  }
  const result = inResult(text, offset)
  if (result) {
    const missing = Object.entries(output.properties).filter(([name]) => !result.has.has(name) && (result.quote !== '' || language === 'python' || isName(name)))
    if (missing.length === 0) return null
    const write = (name: string) => (result.quote !== '' ? (next === result.quote ? name : `${name}${result.quote}: `) : language === 'python' ? `"${name}": ` : name)
    const hints = missing.map(([name, shape]): Hint => ({ ...words(name, shape, output, ENDS), kind: 'field', insert: write(name), ...(output.required?.includes(name) && { isRequired: true }), isOptional: undefined }))
    return { from: offset - result.word.length, to: offset + rest.length, hints }
  }
  if (isInWords(language, line)) return null
  if (language === 'javascript') {
    const dot = BEHIND_DOT.exec(line)?.groups
    if (dot) return of(shapeOf(dot.of!, scope), (name) => (isName(name) ? name : ''), offset - dot.word!.length)
  }
  // The whole of "input["due"]", behind its first letters or between the brackets of a function
  const word = /(?:^|[^\w$.])([A-Za-z_]\w+|(?<=\())$/.exec(line)?.[1]
  if (word === undefined || run === null || (word !== '' && !run.startsWith(word))) return null
  const found = of(input, (name) => (language === 'javascript' && isName(name) ? `${run}.${name}` : `${run}["${name}"]`), offset - word.length)
  return found && { ...found, hints: found.hints.map((hint) => ({ ...hint, label: hint.insert!, kind: 'reference' })) }
}

/** What the field of the input is whose name is at this place. */
export function aboutInScript(files: PackageFiles, language: ScriptLanguage, id: string, text: string, offset: number): About | null {
  const from = offset - /[\w$-]*$/.exec(text.slice(0, offset))![0].length
  const to = offset + /^[\w$-]*/.exec(text.slice(offset))![0].length
  const name = text.slice(from, to)
  if (name === '') return null
  const shapes = shapesFor(files, language, id)
  const { output } = shapes
  const { scope } = scopeAt(language, text, offset, shapes)
  const line = text.slice(Math.max(text.lastIndexOf('\n', from - 1) + 1, from - LONGEST_LINE), from)
  const chain = IN_BRACKETS.exec(line) ?? (language === 'javascript' ? BEHIND_DOT.exec(line) : null)
  if (isInWords(language, line.slice(0, chain?.index ?? line.search(/["']?$/)))) return null
  const holder = chain?.groups?.of
  const [group, abouts] = holder !== undefined ? [shapeOf(holder, scope), MADE[language]] : inResult(text, from) ? [output, ENDS] : [undefined, {}]
  const shape = fieldOf(group, name) ?? (group === undefined && !/["']$/.test(line) ? scope(name) : undefined)
  if (!shape) return null
  const { title, about, type } = words(name, shape, group?.type === 'object' ? group : NOTHING, abouts)
  return { from, to, title: title ?? name, ...(about && { about }), type }
}
