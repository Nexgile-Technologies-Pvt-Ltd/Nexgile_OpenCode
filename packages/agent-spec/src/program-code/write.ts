/** How each language writes a text and a value down (TLK-3). What a person has typed goes through here, so nothing of it can end a text early or become a part of the program. */
import type { ExampleFile, Field, ObjectTree, Tree } from './values.ts'

export type Written = 'python' | 'typescript' | 'java' | 'csharp' | 'json'
/** What stands in the place of a file. In a remark, the file is not handed in yet. */
export type FileWords = (file: ExampleFile, isRemark: boolean) => string

const REMARK = 'Optional:'
const inside = (text: string): string => JSON.stringify(text).slice(1, -1)
/** Signs that end a line in some languages and not in others. */
const lines = (text: string): string => text.replace(/[\u0085\u2028\u2029]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)
export const double = (text: string): string => `"${lines(inside(text))}"`
export const single = (text: string): string => `'${lines(inside(text)).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`

const CSHARP_WORDS = new Set(
  'abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while'.split(' '),
)

interface Style {
  text(text: string): string
  yes: string
  no: string
  nothing: string
  number(number: number): string
  open: string
  close: string
  /** One field, without what stands between two of them. */
  field(name: string, value: string): string
  list: [open: string, close: string]
  /** No sign after the last field: then a remark brings its own before it. */
  isStrict?: boolean
  remark: string
}
const jsLike = { yes: 'true', no: 'false', nothing: 'null', number: String, isStrict: false, remark: '//' }
/** Larger than what the language takes for a whole number without a sign for it. */
const long = (number: number): string => (Math.abs(number) > 2 ** 31 - 1 ? `${number}L` : String(number))

const STYLES: Readonly<Record<Exclude<Written, 'json'>, Style>> = {
  python: { text: double, yes: 'True', no: 'False', nothing: 'None', number: String, open: '{', close: '}', field: (name, value) => `${double(name)}: ${value}`, list: ['[', ']'], remark: '#' },
  // `__proto__: x` is no field of an object
  typescript: { ...jsLike, text: single, open: '{', close: '}', field: (name, value) => `${name === '__proto__' ? "['__proto__']" : name}: ${value}`, list: ['[', ']'] },
  java: { ...jsLike, number: long, text: double, open: 'Map.of(', close: ')', field: (name, value) => `${double(name)}, ${value}`, list: ['List.of(', ')'], isStrict: true },
  csharp: { ...jsLike, number: long, text: double, nothing: '(object?)null', open: 'new {', close: '}', field: (name, value) => `${CSHARP_WORDS.has(name) ? '@' : ''}${name} = ${value}`, list: ['new object?[] {', '}'] },
}
const STEP = '    '
const indented = (text: string, by: string): string => text.replaceAll('\n', `\n${by}`)

/** An object with its remarks, over several lines. */
export function writeObject(tree: ObjectTree, language: Exclude<Written, 'json'>, file: FileWords): string {
  const style = STYLES[language]
  const by = language === 'typescript' ? '  ' : STEP
  const valueOf = (value: Tree, isRemark: boolean): string => {
    switch (value.is) {
      case 'text': return style.text(value.text)
      case 'number': return style.number(value.number)
      case 'yes_no': return value.yes ? style.yes : style.no
      case 'nothing': return style.nothing
      case 'file': return file(value.file, isRemark)
      case 'list': return listOf(value.items.map((one) => valueOf(one, isRemark)), value.items.some(({ is }) => is === 'nothing'))
      case 'object': return objectOf(value.fields, isRemark)
    }
  }
  const listOf = (items: string[], hasNothing: boolean): string => {
    const [open, close] = language === 'java' && hasNothing ? ['Arrays.asList(', ')'] : style.list
    if (items.length === 0) return `${open.trimEnd()}${close}`.replace('{}', '{ }')
    const space = open.endsWith('{') ? ' ' : ''
    // an object that takes several lines stands in the list as it is
    return `${open}${space}${items.join(', ')}${space}${close}`
  }
  const objectOf = (fields: Field[], isRemark: boolean): string => {
    const given = fields.filter((one) => !one.isRemark)
    const [open, close, field] = language !== 'java' ? [style.open, style.close, style.field] : given.some(({ value }) => value.is === 'nothing')
      // `Map.of` takes nothing that is null, and no more than ten
      ? ['new HashMap<String, Object>() {{', '}}', (name: string, value: string) => `put(${double(name)}, ${value});`] as const
      : given.length > 10 ? ['Map.ofEntries(', ')', (name: string, value: string) => `Map.entry(${double(name)}, ${value})`] as const : [style.open, style.close, style.field] as const
    const between = open.endsWith('{{') ? '' : ','
    const shown = given.map(({ name, value }) => indented(field(name, valueOf(value, isRemark)), by))
    // inside of a remark, only what has to be there: a remark in a remark helps nobody
    const remarks = isRemark ? [] : fields.filter((one) => one.isRemark).map(({ name, value }) => field(name, valueOf(value, true)))
    if (shown.length + remarks.length === 0) return `${open}${close}`.replace('{}', '{ }').replace(/^\{ \}$/, '{}')
    const body = shown.map((one, index) => `${by}${one}${between !== '' && (!style.isStrict || index < shown.length - 1) ? between : ''}`)
    if (remarks.length > 0) {
      const words = remarks.map((one, index) => (style.isStrict && between !== '' ? `${shown.length + index > 0 ? ', ' : ''}${one}` : `${one}${between}`))
      body.push(`${by}${style.remark} ${REMARK}`, ...words.map((one) => `${by}${style.remark} ${one.replaceAll('\n', `\n${by}${style.remark} `)}`))
    }
    return `${open}\n${body.join('\n')}\n${close}`
  }
  return objectOf(tree.fields, false)
}

/** JSON has no remarks, so they come beside it, each with its place. A file is `\0<its number>\0`, for whoever puts the number of the real one there. */
export function writeJson(tree: ObjectTree, file: FileWords): { json: string; remarks: string[] } {
  const remarks: string[] = []
  const valueOf = (value: Tree, place: string, isRemark: boolean): string => {
    switch (value.is) {
      case 'text': return double(value.text)
      case 'number': return String(value.number)
      case 'yes_no': return String(value.yes)
      case 'nothing': return 'null'
      case 'file': return file(value.file, isRemark)
      case 'list': return `[${value.items.map((one, index) => valueOf(one, index === 0 ? place : '\0', isRemark)).join(', ')}]`
      case 'object': {
        const given = value.fields.filter((one) => !one.isRemark).map((one) => `${double(one.name)}: ${valueOf(one.value, `${place}${one.name}.`, isRemark)}`)
        // the second entry of a list has the same as the first
        if (!isRemark && !place.startsWith('\0')) for (const one of value.fields) if (one.isRemark) remarks.push(`${place === '' ? '' : `in ${double(place.slice(0, -1))}: `}${double(one.name)}: ${valueOf(one.value, '', true)}`)
        return `{${given.join(', ')}}`
      }
    }
  }
  const given = tree.fields.filter((one) => !one.isRemark).map((one) => `${double(one.name)}: ${valueOf(one.value, `${one.name}.`, false)}`)
  for (const one of tree.fields) if (one.isRemark) remarks.push(`${double(one.name)}: ${valueOf(one.value, '', true)}`)
  return { json: given.length === 0 ? '{}' : `{${given.length > 1 ? `\n  ${given.join(',\n  ')}\n` : given[0]}}`, remarks }
}

/** A part of a text for a shell: words as they are, or a variable that the shell fills in. */
export type ShellPart = string | { variable: string }

/** For `sh`, `bash` and `zsh`: in single quotes nothing has a meaning, and one of them ends the quotes for a moment. */
export const forSh = (parts: readonly ShellPart[]): string => parts.map((one) => (typeof one === 'string' ? `'${one.replaceAll("'", "'\\''")}'` : `"${one.variable}"`)).join('')
/**
 * For PowerShell. In single quotes only the quotes have a meaning, also the round ones, and Windows PowerShell gives a program every other sign than ASCII as `?`.
 * So the JSON names them by their numbers. The body goes over the input of the program: as an argument, the old one would lose its quotes.
 */
export const forPowerShell = (parts: readonly ShellPart[]): string => {
  const written = parts.map((one) => (typeof one === 'string' ? `'${plain(one).replaceAll("'", "''")}'` : one.variable))
  return written.length === 1 ? written[0]! : `(${written.join(' + ')})`
}
/** In JSON the same text, with nothing but ASCII. */
const plain = (json: string): string => json.replace(/[^\x00-\x7f]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)
/** A remark stands on one line, and in some shells a quote counts there too. */
export const shellRemark = (json: string): string => plain(json).replaceAll("'", '\\u0027').replaceAll('`', '\\u0060')
