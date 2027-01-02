/**
 * YAML as a package has it: one document of plain values. What only makes a file hard to read or dangerous is refused: anchors and
 * aliases (a small file can grow to gigabytes with them), tags, directives, several documents, and numbers that YAML would change.
 */
import { isAlias, isMap, isScalar, isSeq, parseDocument, visit, type Document, type Node, type Pair, type YAMLError } from 'yaml'
import { startOf } from '../cut/index.ts'
import { MOST_PROBLEMS, PACKAGE_LIMITS, type Problem, type ProblemPath } from '../schema/index.ts'

/** A problem at a place of the text. */
export interface TextProblem extends Problem {
  offset: number
}

export interface YamlFile {
  value: unknown
  document: Document.Parsed
  problems: TextProblem[]
  /** Nothing below can be trusted: the text is no YAML, or it has a part that is refused. */
  unreadable: boolean
}

/**
 * The last texts that were read, with their documents, which nobody changes. A change reads the file as it was and checks the one it has
 * written, the page then shows this one, and reading takes most of the time of all three.
 */
const LAST = new Map<string, Document.Parsed>()
const LAST_READ = { files: 4, length: 100_000 }

function documentOf(text: string): Document.Parsed {
  const known = LAST.get(text)
  const document = known ?? parseDocument(text, { keepSourceTokens: true, prettyErrors: false, logLevel: 'error', uniqueKeys: false })
  if (text.length > LAST_READ.length) return document
  LAST.delete(text)
  LAST.set(text, document)
  if (LAST.size > LAST_READ.files) LAST.delete(LAST.keys().next().value!)
  return document
}

const quoted = (text: string) => JSON.stringify(text)

/** Where the form of a file needs a blank or a quotation mark: at the start of a line, or behind a sign of YAML. There stand others that a web page or Word has made. */
const COPIED = /(?:^|[:,[{-])[ ]*(?:([^\P{Zs} ]|[\u200B\uFEFF\u2060])|([“”„«»‘’]))/gmu

/** The first blank or quotation mark in these lines that looks right and is none for YAML. */
function sayCopied(text: string, from: number, to: number): { message: string; offset: number; isMark: boolean } | null {
  COPIED.lastIndex = from === 0 ? 0 : text.lastIndexOf('\n', from - 1) + 1
  const found = COPIED.exec(text)
  const end = text.indexOf('\n', to)
  if (!found || (end >= 0 && found.index > end)) return null
  const sign = found[1] ?? found[2]!
  const offset = found.index + found[0].length - sign.length
  if (found[2]) return { offset, isMark: true, message: `Here stands ${sign}, as Word writes a quotation mark. Write straight quotes: "…".` }
  return { offset, isMark: false, message: `Here stands U+${sign.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}, which looks like a blank or like nothing and is none for a program. Write the blank again with the keyboard.` }
}

/** For these there are words of their own, and a quotation mark in the line may be right. */
const SAID: ReadonlySet<string> = new Set(['MULTIPLE_DOCS', 'TAB_AS_INDENT', 'MULTILINE_IMPLICIT_KEY', 'BLOCK_AS_IMPLICIT_KEY', 'BAD_INDENT', 'BLOCK_IN_FLOW'])

/** Lines that are no part of a file and came into it all the same: Git leaves them where two people changed the same place, and a chat puts them around what it writes. */
const STRAY: ReadonlyArray<readonly [RegExp, (line: string) => string]> = [
  [/^(?:<{7}|={7}|>{7})(?: .*)?$/m, () => 'Here Git has joined two versions of this file, and nobody has decided yet. Keep the lines of one of them, and take out those that begin with "<<<<<<<", "=======" and ">>>>>>>".'],
  [/^ {0,3}(?:```|~~~).*$/m, (line) => `The line ${quoted(startOf(line.trim(), 20))} came along from the page or the chat that this was copied from. Take it out, and the one like it at the end.`],
]
function sayStray(text: string): { message: string; offset: number } | null {
  for (const [pattern, say] of STRAY) {
    const found = pattern.exec(text)
    if (found) return { offset: found.index, message: say(found[0]) }
  }
  return null
}

/** What a line says that was meant as a field or as an item of a list, and is neither for YAML: then it takes the line for a text that goes on below. */
const SLIPS: ReadonlyArray<readonly [RegExp, (...found: string[]) => string]> = [
  [/^(?:\/\/|--)/, () => 'Write "#" in front of a comment.'],
  [/^-(?=[A-Za-z"'$][^:]*:(?: |$))/, () => 'Write a blank behind "-": "- id: …".'],
  [/^[*•]\s/, () => 'Write "- " in front of an item of a list.'],
  [/^(?:- +)?([A-Za-z_][\w-]*):(?=[^\s/])/, (name) => `Write a blank behind "${name}:".`],
  [/^(?:- +)?([A-Za-z_][\w-]*) *=/, (name) => `Write ":" and a blank in place of "=": "${name}: …".`],
  [/^(?:- +)?([A-Za-z_][\w-]*)(?: [^:]*)?$/, (name) => `There is no ":" in this line. Write ":" and a blank behind the name of the field: "${name}: …".`],
]
function saySlip(text: string, at: number): { message: string; offset: number } | null {
  const from = text.lastIndexOf('\n', at - 1) + 1
  const end = text.indexOf('\n', from)
  const line = text.slice(from, end < 0 ? text.length : end).trimEnd()
  const begins = line.trimStart()
  for (const [pattern, say] of SLIPS) {
    const found = pattern.exec(begins)
    if (found) return { offset: from + line.length - begins.length, message: say(...found.slice(1)) }
  }
  return null
}

/** Where the text in quotes begins that goes on up to this place, because nobody has closed it. */
function openQuote(document: Document.Parsed, to: number): number | null {
  let found: number | null = null
  visit(document, { Scalar: (_, node) => void (/^QUOTE/.test(node.type ?? '') && node.range![0] < to && node.range![1] >= to && (found = node.range![0])) })
  return found
}

/** The words for the mistakes that people make. All others get the words of the library. */
function sayError(error: YAMLError, text: string, document: Document.Parsed): { message: string; offset: number } {
  const [from, to] = error.pos
  const stray = sayStray(text)
  if (stray) return stray
  const copied = sayCopied(text, from, to)
  if (copied && (!copied.isMark || !SAID.has(error.code))) return copied
  const part = text.slice(from, to)
  const line = part.lastIndexOf('\n')
  switch (error.code) {
    case 'MULTIPLE_DOCS':
      return { offset: from, message: /^---\s*$/.test(text.slice(from)) ? 'Nothing follows the "---" at the end of this file. Take it out.' : 'This file holds a second document after "---". Write one thing into each file.' }
    case 'BAD_SCALAR_START':
      return { offset: from, message: `Without quotes, no text begins with ${text[from]}. Put the whole text in quotes: "${text[from]}…".` }
    case 'TAB_AS_INDENT':
      return { offset: from, message: 'This line begins with a tab. Use spaces.' }
    case 'MULTILINE_IMPLICIT_KEY':
    case 'BLOCK_AS_IMPLICIT_KEY':
    case 'BAD_INDENT':
    case 'BLOCK_IN_FLOW': {
      const end = /must be sufficiently indented and end with an? ([\]}])/.exec(error.message)?.[1]
      if (end) return { offset: from, message: `A "${end === ']' ? '[' : '{'}" above this line is not closed. Write "${end}" behind its last value. When it goes on here, begin this line further to the right than the field.` }
      const before = text.slice(text.lastIndexOf('\n', from - 1) + 1, from)
      if (line < 0 && /:[ \t]+$/.test(before)) return { offset: from, message: 'There is a second ": " in this line. Put the text in quotes, or write the inner field into a line of its own.' }
      const slip = line < 0 ? null : saySlip(text, from)
      if (slip) return slip
      const start = line < 0 ? from : from + line + 1
      const offset = start + /^ */.exec(text.slice(start))![0].length
      return { offset, message: 'The indentation of this line does not fit the lines above it. All fields of one group begin in the same column.' }
    }
    case 'MISSING_CHAR': {
      const [, mark] = /^Missing closing (['"])quote/.exec(error.message) ?? []
      const opened = mark ? openQuote(document, from) : null
      if (opened !== null) return { offset: opened, message: `The quotation mark that stands here is never closed. Write ${mark} at the end of the text.` }
      if (/^Implicit map keys need/.test(error.message)) return saySlip(text, from) ?? { offset: from, message: 'This line is no field. Write a name, ":" and a blank in front of the value: "title: …".' }
      return other()
    }
    case 'UNEXPECTED_TOKEN': {
      const before = text.slice(text.lastIndexOf('\n', from - 1) + 1, from).trimEnd()
      const mark = before.at(-1)
      if (mark === '"' || mark === "'") return { offset: from, message: `The text ends before this place, at the quotation mark. ${mark === '"' ? 'Write \\" for a quotation mark inside it.' : "Write '' for a single one inside it."}` }
      if (mark === '|' || mark === '>') return { offset: from, message: `Behind "${mark}" the line ends. Write the text into the lines below, further to the right.` }
      if (part.startsWith('-')) return { offset: from, message: 'A list begins in the line below its field. Put it there, or put the text in quotes.' }
      return other()
    }
    case 'BAD_DQ_ESCAPE':
      return { offset: from, message: 'Between double quotes, "\\" begins a sign that is written out. Write "\\\\" for the sign itself, or put the text in single quotes.' }
    case 'BAD_ALIAS':
      return saySlip(text, from) ?? other()
    default:
      return other()
  }
  function other(): { message: string; offset: number } {
      // { amount: ${input.amount} }: YAML takes the inner bracket for a new group
      if (text.startsWith('${', from - 1)) return { offset: from - 1, message: 'Inside "{ }" or "[ ]" a value from the case stands in quotes: "${…}". Put quotes around it.' }
      return { offset: from, message: `This is no YAML: ${error.message.split('\n')[0]!.replace(/ at line \d+, column \d+:?$/, '')}.`.replace(/\.\.$/, '.') }
  }
}

const tooDeep = `This file is deeper than ${PACKAGE_LIMITS.depth} levels. Make it flatter, or move a part into a file of its own.`

/** Reads the text of one YAML file. It never throws. */
export function readYaml(text: string): YamlFile {
  let document: Document.Parsed
  try {
    document = documentOf(text)
  } catch {
    // The library calls itself for each level, so a file of brackets ends its stack.
    return { value: undefined, document: parseDocument(''), unreadable: true, problems: [{ path: [], code: 'too_large', offset: 0, message: tooDeep }] }
  }
  const refused = (offset: number, message: string, code: Problem['code'] = 'wrong_value', path: ProblemPath = []): TextProblem => ({ path, code, offset, message })
  const unreadable = (...problems: TextProblem[]): YamlFile => ({ value: undefined, document, problems, unreadable: true })
  const error = [...document.errors].sort((a, b) => a.pos[0] - b.pos[0] || Number(a.code !== 'MULTILINE_IMPLICIT_KEY') - Number(b.code !== 'MULTILINE_IMPLICIT_KEY'))[0]
  if (error) {
    if (/call stack|recursion/i.test(error.message)) return unreadable(refused(0, tooDeep, 'too_large'))
    // One mistake often makes several errors: the first one is the mistake, the others come from it.
    const { offset, message } = sayError(error, text, document)
    return unreadable(refused(offset, message))
  }
  if (/^%/m.test(text.slice(0, document.contents?.range?.[0] ?? text.length))) return unreadable(refused(Math.max(0, text.search(/^%/m)), 'Lines with "%" are not possible in a package. Take this line out.'))
  if (document.contents === null || (isScalar(document.contents) && document.contents.value === null)) return unreadable(refused(0, 'This file is empty.', 'missing'))

  const problems: TextProblem[] = []
  let bad = false
  let count = 0
  /** A text that comes again is kept once: the steps of a large workflow name each other thousands of times, and each name needs three times its size. */
  const texts = new Map<string, string>()
  const once = (text: string): string => {
    const kept = texts.get(text)
    if (kept === undefined) texts.set(text, text)
    return kept ?? text
  }
  const stop = (offset: number, message: string, path: ProblemPath) => {
    bad = true
    if (problems.length < MOST_PROBLEMS) problems.push(refused(offset, message, 'wrong_value', path))
    return null
  }
  const valueOf = (node: Node | null, path: ProblemPath, at: number): unknown => {
    if (++count > PACKAGE_LIMITS.values || path.length > PACKAGE_LIMITS.depth) {
      if (!bad) problems.push(refused(at, count > PACKAGE_LIMITS.values ? `This file holds more than ${PACKAGE_LIMITS.values} values.` : tooDeep, 'too_large', path.slice(0, 5)))
      bad = true
      return null
    }
    if (node === null) return null
    const offset = node.range?.[0] ?? at
    if (isAlias(node)) return stop(offset, `"*${node.source}" stands for another part of this file. That is not possible in a package. Write the part out here, or put the text in quotes: ${quoted(`*${node.source}`)}.`, path)
    if (node.anchor !== undefined) return stop(offset, `"&${node.anchor}" gives a name to this part of the file. That is not possible in a package. Take it out, or put the text in quotes.`, path)
    if (node.tag !== undefined) return stop(offset, `"${node.tag.replace('tag:yaml.org,2002:', '!!')}" is not possible in a package. Take it out, and put a text in quotes.`, path)
    if (isMap(node)) {
      const value: Record<string, unknown> = {}
      for (const { key, value: inner } of node.items as Pair<Node, Node | null>[]) {
        const place = key?.range?.[0] ?? offset
        if (!isScalar(key) || key.anchor !== undefined || key.tag !== undefined) stop(place, text.startsWith('{{', place - 1) ? 'Write a value from the case as "${…}" and not as "{{…}}".' : 'The name of a field is one word.', path)
        else if (typeof key.value !== 'string') stop(place, `Put the name of this field in quotes: "${key.source}".`, path)
        // The library would compare each name with all others, which takes minutes for a large file.
        else if (Object.hasOwn(value, key.value)) stop(place, `The field ${quoted(key.value)} is there twice in the same group. Take one of them out.`, path)
        else {
          const item = valueOf(inner, [...path, key.value], place)
          if (key.value === '__proto__') Object.defineProperty(value, key.value, { value: item, enumerable: true, configurable: true, writable: true })
          else value[key.value] = item
        }
      }
      return value
    }
    if (isSeq(node)) return (node.items as (Node | null)[]).map((item, index) => valueOf(item, [...path, index], offset))
    if (!isScalar(node)) return stop(offset, 'This cannot be read.', path)
    const { value, source = '' } = node
    if (typeof value === 'number' && String(value) !== source) {
      const number = Number.isSafeInteger(value) ? ` For the number, write ${value}.` : ''
      if (problems.length < MOST_PROBLEMS) problems.push(refused(offset, `Without quotes, ${source} is read as the number ${value}. Put it in quotes: ${quoted(source)}.${number}`, 'wrong_type', path))
      return source
    }
    return typeof value === 'string' ? once(value) : value
  }
  const value = valueOf(document.contents, [], 0)
  return { value: bad ? undefined : value, document, problems, unreadable: bad }
}

/**
 * Where a problem of a value stands in the text: at the value itself, at the name of a field that is too much, and at the group or the
 * item that lacks a field.
 */
export function offsetOf(document: Document.Parsed, { path, code }: Pick<Problem, 'path' | 'code'>): number {
  let node: unknown = document.contents
  let found = document.contents?.range?.[0] ?? 0
  for (const [index, name] of path.entries()) {
    const last = index === path.length - 1
    if (isMap(node)) {
      const pair = (node.items as Pair<Node, Node | null>[]).find(({ key }) => isScalar(key) && key.value === name)
      if (!pair) return found
      found = pair.key.range![0]
      node = pair.value
      if (last && code === 'unknown_field') return found
      if (last && pair.value && !(isMap(pair.value) && !pair.value.flow) && !(isSeq(pair.value) && !pair.value.flow) && pair.value.range![1] > pair.value.range![0]) found = pair.value.range![0]
    } else if (isSeq(node) && typeof name === 'number') {
      const item = node.items[name] as Node | null | undefined
      if (!item) return found
      found = item.range![0]
      node = item
    } else {
      return found
    }
  }
  return found
}

/** The hint for a plain word that YAML does not read as a text: `title: null`. */
export function quotesHint(document: Document.Parsed, path: ProblemPath): string {
  const node = document.getIn(path, true)
  return isScalar(node) && node.value === null && node.source ? ` If you mean the word, put it in quotes: ${quoted(node.source)}.` : ''
}
