/** The functions that read and write texts of other programs: JSON, CSV, base64, addresses, numbers of a language, and the hash of a text. */
import { CHECKED_NUMBERS, hasProblem, isCheckedNumber, isSignOfHidden } from '../checked-numbers/index.ts'
import { startOf } from '../cut/index.ts'
import { fromBase64, textOf as textOfBytes, toBase64 } from '../release/bytes.ts'
import { SEPARATORS, readCsvText, writeCsvLine } from './csv-text.ts'
import { parseDay, parseMoment } from './dates.ts'
import type { CheckedArg, Complain, ExprFunction, Tools } from './functions.ts'
import { readJsonText } from './json-text.ts'
import { LANGUAGE_NAMES, fromLanguage, inLanguage, isLanguage, languageLike } from './languages.ts'
import { MOST_ITEMS, MOST_TEXT, itemsOf, listOf, namedField, quoted, textIn, valueAt } from './list-functions.ts'
import { parseExact, round, writeExact } from './number.ts'
import { whyNoPattern, writeAs } from './number-pattern.ts'
import { NoShortForm, readShort, writeShort } from '../short-table/index.ts'
import { hexOf, hmacOf, sha256Of } from './sha256.ts'
import { BOOLEAN, DATE, DECIMAL, TEXT, TIME, WHOLE, isNumber, sayType } from './types.ts'
import type { ExprField, ExprType } from './types.ts'
import { isMissing } from './values.ts'
import type { Json, Value } from './values.ts'

const text = (value: string): Value => ({ kind: 'text', text: value })

function wantText(arg: CheckedArg | undefined, complain: Complain): void {
  if (arg?.type && arg.type.kind !== 'text') complain('wrong_type', `A text is expected here, and this is ${sayType(arg.type)}.`, arg)
}

/** The text exactly as it is: a hash of "é" as one character is another one than as two. */
function given(value: Value | undefined, tools: Tools): string {
  const is = textIn(value) ?? tools.fail('wrong_type', 'A text is expected here.')
  if (is.length > MOST_TEXT) return tools.fail('too_large', `This text has more than ${MOST_TEXT / 1_000_000} million characters.`)
  tools.spend(is.length >> 1)
  return is
}

const always = () => true

const ofText = (name: string, help: string, how: Pick<ExprFunction, 'rewrites' | 'opens'>, run: (is: string, tools: Tools) => string): ExprFunction => ({
  ...how,
  usage: `${name}(text)`,
  help,
  min: 1,
  max: 1,
  check: ([arg], complain) => (wantText(arg, complain), TEXT),
  run: ([value], tools) => text(run(given(value, tools), tools)),
})

function wantLanguage(arg: CheckedArg | undefined, complain: Complain): void {
  wantText(arg, complain)
  const name = quoted(arg)
  if (name === null || isLanguage(name)) return
  const near = languageLike(name)
  complain('wrong_arguments', `The numbers of the language "${startOf(name, 20)}" are not known here. The languages are ${LANGUAGE_NAMES.join(', ')}.${near ? ` Did you mean "${near}"?` : ''}`, arg)
}

function languageOf(value: Value | undefined, tools: Tools): string {
  const name = textIn(value) ?? ''
  return isLanguage(name) ? name : tools.fail('wrong_value', 'The numbers of this language are not known here.')
}

// ── tables ───────────────────────────────────────────────────────────────────

const CELLS: Readonly<Record<string, ExprType>> = { text: TEXT, whole: WHOLE, decimal: DECIMAL, date: DATE, time: TIME, boolean: BOOLEAN }

interface Column {
  field: string
  heading: string
  type: ExprType
  mayBeEmpty: boolean
}

const EXAMPLE = '"part, price: decimal", or with another heading "part = Part number"'

/** `part, price = Unit price: decimal, note: text?` */
function readColumns(source: string, withTypes: boolean): Column[] | { problem: string } {
  const columns: Column[] = []
  for (const one of source.split(',')) {
    const [, field = '', heading, type = 'text', may] = /^\s*([^=:]*?)\s*(?:=\s*([^:]*?)\s*)?(?::\s*(\w*)\s*(\?)?\s*)?$/.exec(one) ?? []
    if (field === '' || heading === '') return { problem: `The columns are written with a comma between them: ${EXAMPLE}.` }
    if (!withTypes && one.includes(':')) return { problem: 'The type of a column is known here. Write only its name.' }
    if (!Object.hasOwn(CELLS, type)) return { problem: `"${startOf(type, 20)}" is no type of a cell. Write one of ${Object.keys(CELLS).join(', ')}.` }
    if (columns.some((other) => other.field === field || other.heading === (heading ?? field))) return { problem: `The column "${startOf(field, 60)}" is there twice.` }
    columns.push({ field, heading: heading ?? field, type: CELLS[type]!, mayBeEmpty: may === '?' })
  }
  return columns
}

function columnsOf(arg: CheckedArg | undefined, withTypes: boolean, complain: Complain): Column[] | null {
  const source = quoted(arg)
  const read = source === null ? { problem: `The columns stand in quotes: ${EXAMPLE}.` } : readColumns(source, withTypes)
  if (!('problem' in read)) return read
  complain('wrong_arguments', read.problem, arg)
  return null
}

function wantSeparator(arg: CheckedArg | undefined, complain: Complain): void {
  if (arg && !SEPARATORS.includes(quoted(arg) ?? '')) complain('wrong_arguments', 'What stands between the cells is one of ",", ";", "|" and "\\t", in quotes.', arg)
}

/** What stands in a cell, or why it cannot be read. */
function cellValue(cell: string, { type }: Column, language: string | null): Json | undefined {
  switch (type.kind) {
    // a table for people has an apostrophe before such a text, and it is none of it
    case 'text': return language !== null && cell.startsWith("'") && FORMULA.test(cell.slice(1)) ? cell.slice(1) : cell
    case 'boolean': return cell === 'true' ? true : cell === 'false' ? false : undefined
    case 'date': return parseDay(cell) === null ? undefined : cell
    case 'time': return parseMoment(cell) === null ? undefined : cell
    default: {
      const number = language === null ? (parseExact(cell) ? cell : null) : fromLanguage(cell, language)
      if (number === null) return undefined
      if (type.kind !== 'whole') return number
      return /^-?\d+$/.test(number) && Number.isSafeInteger(Number(number)) ? Number(number) + 0 : undefined
    }
  }
}

/** A program for tables would read a text that begins like this as a formula, and do what it says. */
const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/

function writeCell(json: unknown, type: ExprType, language: string | null, tools: Tools): string {
  if (isMissing(json)) return ''
  if (typeof json === 'boolean' && type.kind === 'boolean') return String(json)
  if (type.kind === 'whole' || type.kind === 'decimal' || type.kind === 'money') {
    const number = parseExact(String(json))
    if (!number) return tools.fail('wrong_value', 'A cell of the table is no number.')
    const [plain, written] = [String(json), language === null ? String(json) : inLanguage(String(json), language)]
    if (written !== plain) tools.rewritten(plain)
    return written
  }
  if (typeof json !== 'string') return tools.fail('wrong_value', 'A cell of the table is no simple value.')
  // a cell writes each quotation mark twice
  if (json.includes('"')) tools.rewritten(json)
  // a table with numbers in a language is for people, who open it. One for a program has each text as it is
  return language !== null && FORMULA.test(json) ? `'${json}` : json
}

const rowOf = (columns: readonly Column[]): ExprType => ({ kind: 'object', fields: Object.fromEntries(columns.map(({ field, type, mayBeEmpty }): [string, ExprField] => [field, { type, ...(mayBeEmpty && { optional: true }) }])) })

const isCell = ({ kind }: ExprType): boolean => kind !== 'list' && kind !== 'object' && kind !== 'unknown'

/** What does not stand in the short form as it is: texts and names with a quotation mark, a backslash or a line break, and numbers such as 1e21. */
function* rewrittenByShort(value: Json): Generator<string> {
  if (typeof value === 'string') {
    if (JSON.stringify(value).length !== value.length + 2) yield value
  } else if (typeof value === 'number') {
    if (String(value).includes('e')) yield String(value)
  } else if (Array.isArray(value)) {
    for (const one of value) yield* rewrittenByShort(one)
  } else if (value !== null) {
    for (const [name, one] of Object.entries(value)) {
      yield* rewrittenByShort(name)
      yield* rewrittenByShort(one)
    }
  }
}

const KINDS_OF_NUMBER = CHECKED_NUMBERS.map((kind) => `"${kind}"`).join(', ')

export const TEXT_FUNCTIONS: Readonly<Record<string, ExprFunction>> = {
  is_right_number: {
    usage: 'is_right_number(text, "iban")',
    help: `True when the text is such a number, its form is right and its check digits fit. The kinds are ${KINDS_OF_NUMBER}. Spaces, dots and small letters do not matter. Whose number it is, nobody can see in it.`,
    min: 2,
    max: 2,
    check: ([value, kind], complain) => {
      wantText(value, complain)
      const is = quoted(kind)
      if (!isCheckedNumber(is ?? undefined)) complain('wrong_arguments', `Which number it is stands in quotes, and is one of ${KINDS_OF_NUMBER}.`, kind)
      return BOOLEAN
    },
    run: ([value, kind], tools) => {
      const [is, of] = [given(value, tools), textIn(kind) ?? undefined]
      if (!isCheckedNumber(of)) return tools.fail('wrong_value', 'There is no number with this name here.')
      // a condition, a rule and a step "data" know the true value. Elsewhere the answer would be about the sign that stands for it
      if (isSignOfHidden(is)) return tools.fail('hidden_value', 'The area hides this number, and here only its sign is known. Ask for it in a condition or in a step of the kind "data".')
      return { kind: 'boolean', is: !hasProblem(of, is) }
    },
  },
  hash: {
    usage: 'hash(text) or hash(text, "name of a key") or hash(text, "name of a key", "base64")',
    // whoever tries all phone numbers finds the one that has this hash, unless there is a key in it
    rewrites: (args) => args.length < 2,
    help: 'The SHA-256 of the text as 64 hexadecimal digits: the same for the same text, and nobody can read the text out of it. With a name, the HMAC with this hash key of the area, for a signature. Only a step "data" can use a key.',
    min: 1,
    max: 3,
    check: ([value, name, form], complain) => {
      wantText(value, complain)
      const is = quoted(name)
      if (name && is === null) complain('wrong_arguments', 'The name of the key stands in quotes. It cannot come from a value.', name)
      else if (is !== null && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(is)) complain('wrong_arguments', 'This is no name of a key. It stands in the settings of the area under "hashKeys", and has small letters, digits and "-".', name)
      if (form && !['hex', 'base64'].includes(quoted(form) ?? '')) complain('wrong_arguments', 'The bytes are written as "hex" or as "base64".', form)
      return TEXT
    },
    run: ([value, name, form], tools) => {
      const is = given(value, tools)
      const bytes = name === undefined ? sha256Of(is) : hmacOf(is, tools.hashKey(textIn(name) ?? ''))
      return text(textIn(form) === 'base64' ? toBase64(bytes) : hexOf(bytes))
    },
  },
  base64_encode: ofText('base64_encode', 'The text in base64, as some systems want it: base64_encode("a:b") is "YTpi".', { rewrites: always }, (is) => toBase64(new TextEncoder().encode(is))),
  base64_decode: ofText('base64_decode', 'The text that stands in base64. Something that is no base64 or no text is an error.', { opens: true }, (is, tools) => {
    const bytes = fromBase64(is.replace(/\s+/g, ''))
    return bytes === null ? tools.fail('wrong_value', 'This is no base64.') : (textOfBytes(bytes) ?? tools.fail('wrong_value', 'What stands in this base64 is no text.'))
  }),
  url_encode: ofText('url_encode', 'The text as it can stand in an address: url_encode("a b&c") is "a%20b%26c".', { rewrites: always }, (is) => encodeURIComponent(is.toWellFormed()).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)),
  url_decode: ofText('url_decode', 'The text that stands in a part of an address: url_decode("a%20b") is "a b". A "+" stays one.', { opens: true }, (is, tools) => {
    const wrong = /%(?![0-9A-Fa-f]{2})/.exec(is)
    if (wrong) return tools.fail('wrong_value', `At character ${wrong.index + 1} a "%" stands without two digits behind it.`)
    try {
      return decodeURIComponent(is)
    } catch {
      return tools.fail('wrong_value', 'What stands behind the "%" signs is no text.')
    }
  }),
  parse_json: {
    usage: 'parse_json(text)',
    help: 'The value that stands in a text of JSON. A number with digits after the point becomes a text such as "12.50", as amounts are. Say its shape with "schema" in a step "data", so that later steps can use its fields. A text that is no JSON is an error with its line.',
    min: 1,
    max: 1,
    opens: true,
    check: ([arg], complain) => (wantText(arg, complain), { kind: 'unknown' }),
    run: ([value], tools) => {
      const read = readJsonText(given(value, tools))
      return read.ok ? { kind: 'other', json: read.value } : tools.fail('wrong_value', `This text is no JSON: ${read.why}.`)
    },
  },
  parse_csv: {
    usage: 'parse_csv(text, "part, price: decimal") or parse_csv(text, "part, price: decimal", ";", "de")',
    help: 'The rows of a table that is written as CSV. The first line of the text has the headings. Each column has its name, " = " and its heading where that is another one, and its type: text, whole, decimal, date, time or boolean, with "?" where a cell may be empty. Behind it the sign between the cells, and the language of the numbers.',
    min: 2,
    max: 4,
    check: ([value, columns, separator, language], complain) => {
      wantText(value, complain)
      wantSeparator(separator, complain)
      if (language) wantLanguage(language, complain)
      const read = columnsOf(columns, true, complain) ?? []
      const wrong = read.find(({ field }) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(field))
      if (wrong) complain('wrong_arguments', `"${startOf(wrong.field, 60)}" cannot be the name of a field. Write a short name and the heading behind it: "part = ${startOf(wrong.field, 60)}".`, columns)
      return { kind: 'list', of: rowOf(read) }
    },
    run: ([value, columns, separator, language], tools) => {
      const is = given(value, tools)
      const wanted = readColumns(textIn(columns) ?? '', true)
      if ('problem' in wanted) return tools.fail('wrong_arguments', wanted.problem)
      const spoken = language === undefined ? null : languageOf(language, tools)
      const read = readCsvText(is, textIn(separator) ?? ',', MOST_ITEMS)
      if (!read.ok) return tools.fail(read.why.includes('more than') ? 'too_large' : 'wrong_value', `This text is no table: ${read.why}.`)
      const [head, ...rows] = read.value
      if (!head) return tools.fail('wrong_value', 'This text is no table: its first line with the headings is missing.')
      const places = wanted.map(({ heading }) => {
        const found = head.cells.flatMap((cell, index) => (cell.trim() === heading ? [index] : []))
        return found.length === 1 ? found[0]! : tools.fail('wrong_value', `The heading "${heading}" is ${found.length === 0 ? 'not' : 'twice'} in the first line of this table.`)
      })
      const items = rows.map(({ line, cells }) => {
        tools.spend(wanted.length * 4)
        if (cells.length !== head.cells.length) return tools.fail('wrong_value', `Line ${line} of this table has ${cells.length} cells, and the first line has ${head.cells.length}.`)
        return Object.fromEntries(wanted.flatMap((column, index): [string, Json][] => {
          const cell = cells[places[index]!]!
          const isEmpty = cell.trim() === ''
          if (isEmpty && column.mayBeEmpty) return []
          const json = cellValue(column.type.kind === 'text' ? cell : cell.trim(), column, spoken)
          return [[column.field, json ?? tools.fail('wrong_value', isEmpty ? `In line ${line} the cell "${column.heading}" is empty. Write "?" behind its type when it may be.` : `In line ${line} the cell "${column.heading}" is not ${sayType(column.type)}.`)]]
        }))
      })
      return { kind: 'list', items, of: rowOf(wanted) }
    },
  },
  to_csv: {
    usage: 'to_csv(list, "part, price") or to_csv(list, "part = Part number, price", ";", "de")',
    help: 'The items of a list as a table in CSV, with these fields as columns and a first line with the headings. Behind it the sign between the cells, and the language in which numbers are written: with a language the table is for people, and a text that a table program would take for a formula gets an apostrophe in front. An empty field is an empty cell.',
    min: 2,
    max: 4,
    check: ([from, columns, separator, language], complain) => {
      const list = listOf('to_csv', from, complain)
      wantSeparator(separator, complain)
      if (language) wantLanguage(language, complain)
      const read = columnsOf(columns, false, complain)
      if (!list || !read) return TEXT
      for (const { field } of read) {
        const cell = namedField('to_csv', list, columns, complain, field)
        if (!cell) break
        if (!isCell(cell.type)) complain('wrong_type', `A cell holds one simple value, and "${field}" is ${sayType(cell.type)}.`, columns)
      }
      return TEXT
    },
    run: ([from, columns, separator, language], tools) => {
      const list = itemsOf(from, tools)
      const wanted = readColumns(textIn(columns) ?? '', false)
      if ('problem' in wanted) return tools.fail('wrong_arguments', wanted.problem)
      const [between, spoken] = [textIn(separator) ?? ',', language === undefined ? null : languageOf(language, tools)]
      const lines = [writeCsvLine(wanted.map(({ heading }) => heading), between)]
      let length = 0
      for (const item of list.items) {
        const line = writeCsvLine(wanted.map(({ field }) => {
          const { json, type } = valueAt(item, list.of, field)
          return writeCell(json, type, spoken, tools)
        }), between)
        length += line.length
        tools.spend(wanted.length * 4 + (line.length >> 2))
        if (length > MOST_TEXT) return tools.fail('too_large', `This table becomes longer than ${MOST_TEXT / 1_000_000} million characters. Write a part of the list at a time: chunk(…).`)
        lines.push(line)
      }
      return text(lines.join(''))
    },
  },
  to_short_table: {
    usage: 'to_short_table(list)',
    help: 'A list or an object in a short form for a model: the names of the fields stand there once, and each entry is one line, as in orders[2]{id,total}. It is the open form TOON. An agent gets its lists like this by itself when its file says "lists".',
    min: 1,
    max: 1,
    check: ([from], complain) => {
      if (from?.type && from.type.kind !== 'list' && from.type.kind !== 'object' && from.type.kind !== 'unknown') complain('wrong_type', `A list or an object is expected here, and this is ${sayType(from.type)}.`, from)
      return TEXT
    },
    run: ([from], tools) => {
      const json = from?.kind === 'list' ? from.items : from?.kind === 'other' ? from.json : null
      if (typeof json !== 'object' || json === null) return tools.fail('wrong_type', 'A list or an object is expected here.')
      const whole = JSON.stringify(json)
      tools.spend(whole.length >> 1)
      if (whole.length > MOST_TEXT) return tools.fail('too_large', `This list has more than ${MOST_TEXT / 1_000_000} million characters. Write a part of it at a time: chunk(…).`)
      try {
        // a field without a value is not there, as everywhere
        const value = JSON.parse(whole) as Json
        const short = writeShort(value)
        for (const one of rewrittenByShort(value)) tools.rewritten(one)
        return text(short)
      } catch (error) {
        if (error instanceof NoShortForm) return tools.fail('wrong_value', `${error.message}.`)
        throw error
      }
    },
  },
  parse_short_table: {
    usage: 'parse_short_table(text)',
    help: 'The value that stands in a text of the short form that to_short_table writes. A number with digits after the point becomes a text such as "12.50", as amounts are. Say its shape with "schema" in a step "data", so that later steps can use its fields. A text that is not written like this is an error that names the line.',
    min: 1,
    max: 1,
    opens: true,
    check: ([arg], complain) => (wantText(arg, complain), { kind: 'unknown' }),
    run: ([value], tools) => {
      // a number keeps all of its digits, as in a text of JSON
      const read = readShort(given(value, tools), { plain: (written) => {
        const number = /^-?\d/.test(written) ? readJsonText(written) : null
        return number?.ok ? number.value : undefined
      } })
      return read.ok ? { kind: 'other', json: read.value } : tools.fail('wrong_value', `This text is no short table: ${read.why}.`)
    },
  },
  format_number: {
    usage: 'format_number(number, "de") or format_number(number, "de", 2)',
    rewrites: always,
    help: 'The number or amount as people write it in this language: format_number(1234.5, "de", 2) is "1.234,50". With digits it is rounded to so many after the point, and without them it keeps its own.',
    min: 2,
    max: 3,
    check: ([value, language, digits], complain) => {
      if (value?.type && !isNumber(value.type) && value.type.kind !== 'money') complain('wrong_type', `A number is expected here, and this is ${sayType(value.type)}.${value.type.kind === 'text' ? ' Write decimal(…) around it.' : ''}`, value)
      wantLanguage(language, complain)
      if (digits && (digits.expr.kind !== 'literal' || digits.expr.type !== 'whole' || Number(digits.expr.value) > 6)) complain('wrong_arguments', 'The number of digits is a whole number from 0 to 6.', digits)
      return TEXT
    },
    run: ([value, language, digits], tools) => {
      if (value?.kind !== 'number' && value?.kind !== 'money') return tools.fail('wrong_type', 'A number is expected here.')
      const written = writeExact(digits?.kind === 'number' ? round(value.number, Number(digits.number.num)) : value.number)
      if ('problem' in written) return tools.fail(written.problem === 'endless' ? 'endless_number' : 'too_large', 'This number has too many digits. Say how many are wanted after the point.')
      return text(inLanguage(written.text, languageOf(language, tools)))
    },
  },
  parse_number: {
    usage: 'parse_number(text, "de")',
    rewrites: always,
    help: 'The exact number that people wrote in this language: parse_number("1.234,50", "de") is 1234.50. Everything else is an error, and never another number.',
    min: 2,
    max: 2,
    check: ([value, language], complain) => {
      wantText(value, complain)
      wantLanguage(language, complain)
      return DECIMAL
    },
    run: ([value, language], tools) => {
      const spoken = languageOf(language, tools)
      const number = fromLanguage(given(value, tools), spoken)
      return number === null ? tools.fail('wrong_value', `The text is not a number that is written like ${inLanguage('1234.50', spoken)}.`) : { kind: 'number', number: parseExact(number)! }
    },
  },
  write_as: {
    usage: 'write_as(text, "K-0000000")',
    rewrites: always,
    help: 'The number of a customer or an order as your system writes it, where each 0 is the place of a digit: write_as("k 4711", "K-0000000") is "K-0004711", and so is write_as("4711", "K-0000000"). Other letters or too many digits are an error, and never another number.',
    min: 2,
    max: 2,
    check: ([value, pattern], complain) => {
      wantText(value, complain)
      const source = quoted(pattern)
      const why = source === null ? 'The pattern stands in quotes: "K-0000000".' : whyNoPattern(source)
      if (why !== null) complain('wrong_arguments', why, pattern)
      return TEXT
    },
    run: ([value, pattern], tools) => {
      const as = textIn(pattern) ?? ''
      if (whyNoPattern(as) !== null) return tools.fail('wrong_value', 'This is no pattern for a number.')
      return text(writeAs(given(value, tools), as) ?? tools.fail('wrong_value', `The text is no number that can be written like ${as}.`))
    },
  },
}
