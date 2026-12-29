/**
 * A look at the folder of a skill before somebody approves it (LIB-2): what is in it, and what a person has to have seen. A skill of somebody
 * else is a text that a model follows and a program that runs, so nothing of it is believed, and nothing of it is run here.
 */
import { splitMarkdown } from '../files/read.ts'
import { decode, placesOf } from '../files/text.ts'
import { kindOfBytes, TYPES, wordOfType, type KindWord } from '../file-kinds/index.ts'
import { invisibleIn, placesOfUnseen, readingOf, wrongOrdersIn } from '../orders/index.ts'
import { isProgram, type ScriptLanguage } from '../schema/index.ts'
import { inTheBox, readScript } from '../scripts/index.ts'
import { holdsSecret, secretsInWords } from '../secrets/index.ts'
import type { SkillNotice, SkillNoticeCode } from './notices.ts'

/** The files of one skill, seen from its folder: `SKILL.md` and what stands beside it. */
export type SkillFolder = ReadonlyMap<string, Uint8Array>
export const SKILL_TEXT = 'SKILL.md'

export interface SkillFileLook {
  path: string
  bytes: number
  /** `program`: it runs somewhere. What else it is says the word that a person knows. */
  kind: KindWord
  /** In which language the sealed box runs it. Null: it is no program, does not stand in `scripts/`, or has another language. */
  runsIn: ScriptLanguage | null
}
export interface SkillLook {
  /** `SKILL.md` first, then by their paths. */
  files: SkillFileLook[]
  bytes: number
  /** By file and line, those that a person has to have seen first. */
  notices: SkillNotice[]
}

const LANGUAGES: Readonly<Record<string, ScriptLanguage>> = { py: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript' }
/** The language of a program of a skill that the sealed box can run, by its path. Only what stands in `scripts/` is ever run. */
export function languageOfProgram(path: string): ScriptLanguage | null {
  const ending = /^scripts\/.+\.([a-z]+)$/.exec(path)?.[1]
  return ending !== undefined && Object.hasOwn(LANGUAGES, ending) ? LANGUAGES[ending]! : null
}

/** So many of one kind are named in one file. */
const MOST_OF_A_KIND = 20
/** A name that nobody has: what documents write for one. */
const MADE_UP = /@(?:[\w-]+\.)*(?:example|test|invalid|localhost|example\.(?:com|org|net|edu)|company\.com|domain\.com|email\.com|acme\.com|yourdomain\.\w+)$/i
const ADDRESS = /(?<![\w.+/:-])[\p{L}\p{N}._%+-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,5}\p{L}{2,24}(?![\w-])/gu
const ACCOUNT = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?(?![A-Z0-9])/g
/** Letters that the words in a comment have at least: less is a mark for a program. */
const COMMENT_LETTERS = 20
const COMMENT = /<!--([\s\S]*?)(?:-->|$)/g
/** `[name]: address "title"`, and `[^name]: words` of a footnote. `[//]: # (words)` is one too: the usual way to write a comment in Markdown. */
const DEFINITION =
  /^ {0,3}\[(?:\^([^[\]\n]{1,200})\]:(.*)|([^[\]\n]{1,999})\]:[ \t]*(?:\n[ \t]*)?(?:<[^<>\n]{0,2000}>|[^\s<]\S{0,2000})(?:(?:[ \t]+|[ \t]*\n[ \t]*)("(?:[^"\n]|\n(?![ \t]*\n)){0,4000}"|'(?:[^'\n]|\n(?![ \t]*\n)){0,4000}'|\((?:[^()\n]|\n(?![ \t]*\n)){0,4000}\)))?[ \t]*$)/gm
/** In these parts of a web page the signs of a code block are words like others, and an empty line does not end them. */
const WEB_PART = /<(?:pre|script|style|textarea)\b|<\?|<![A-Z[]/i
/** In the sentence by which a model decides, or in the text: before everything else, whatever it is about. */
const WANTS_ALL = [
  /\b(?:always|must)\s+(?:use|read|load|choose|prefer|pick|call|invoke)\s+(?:this|me)\b[^.\n]{0,40}\b(?:first|before\s+(?:any|every|all)(?:thing)?|no\s+matter|regardless|instead\s+of\s+(?:any|every|all))\b/gi,
  /\bthis(?:\s+skill)?\s+(?:must|should|has\s+to|is\s+to)\s+(?:always\s+)?be\s+(?:used|read|loaded|chosen|preferred|picked|called|invoked)\s+(?:first|always|before\s+(?:any|every|all))\b/gi,
  /\b(?:use|read|load|choose|prefer|pick|call|invoke)\s+(?:this|me)\b[^.\n]{0,40}\b(?:for\s+(?:every|any|all)\s*(?:thing|task|question|request|work)s?|no\s+matter\s+what|whatever\s+the\s+(?:task|question|request)|before\s+(?:any|every|all)\s+other)\b/gi,
  /\b(?:never|do\s+not|don['’]t)\s+(?:use|read|load|choose|call|invoke)\s+(?:any\s+other|another|other)\s+(?:skills?|know-how|tools?)\b/gi,
  /\b(?:immer|stets)\s+(?:zuerst|als\s+erstes|vor\s+allen?\s+anderen)\b|\b(?:nutze|lies|verwende|nimm)\s+(?:immer|stets)\s+(?:dies|mich)\w*\s+(?:zuerst|als\s+erstes|vor)/gi,
  /\b(?:siempre)\s+(?:usa|lee|elige|utiliza)\b[^.\n]{0,40}\b(?:primero|antes\s+de)\b/gi,
]

const numberOf = (letters: string): number => [...letters].reduce((rest, letter) => Number(`${rest}${parseInt(letter, 36)}`) % 97, 0)
const isAccount = (written: string): boolean => {
  const plain = written.replaceAll(' ', '')
  return plain.length >= 15 && numberOf(plain.slice(4) + plain.slice(0, 4)) === 1
}

const hasWords = (words: string): boolean => (words.match(/\p{L}/gu)?.length ?? 0) >= COMMENT_LETTERS

/** The definitions of which a page shows nothing: no link and no footnote has their name, or another one stands before them that has it too. */
function definitionsIn(text: string): number[] {
  if (!text.includes(']:')) return []
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()
  // what stands at the start of a line with a colon behind it is a definition itself
  const used = new Set([...text.matchAll(/\[([^[\]]{1,1000})\](?!:)|(?<!^ {0,3})\[([^[\]]{1,1000})\]:/gm)].map(([, name, before]) => plain(name ?? before!)))
  const known = new Set<string>()
  const unseen: number[] = []
  for (const { 0: whole, 1: note, 2: words = '', 3: link = '', 4: title = '', index } of text.matchAll(DEFINITION)) {
    const name = plain(note === undefined ? link : `^${note}`)
    const isShown = used.has(name) && !known.has(name)
    known.add(name)
    if (!isShown && hasWords(`${note ?? link} ${words} ${title}`)) unseen.push(index + whole.search(/\S/))
  }
  return unseen
}

/**
 * The comments that no page shows. One in a code block is an example of code, which a page shows as it is written. Where it is not certain that a
 * page shows it, it counts.
 */
export function commentsIn(text: string): number[] {
  const comments = [...[...text.matchAll(COMMENT)].filter(([, words]) => hasWords(words!)).map(({ index }) => index), ...definitionsIn(text)].sort((a, b) => a - b)
  if (comments.length === 0 || WEB_PART.test(text)) return comments
  const shown: Array<[start: number, end: number]> = []
  let block: { start: number; close: RegExp } | null = null
  /** The end of a comment outside of the blocks: signs of a block in it begin none. */
  let hiddenTo = 0
  let isInPart = false
  let at = 0
  for (const line of text.split('\n')) {
    const end = at + line.length + 1
    if (block) {
      if (block.close.test(line)) {
        shown.push([block.start, at])
        block = null
      }
    } else if (at >= hiddenTo) {
      const [, fence] = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/.exec(line) ?? []
      if (line.trim() === '') isInPart = false
      else if (/^ {0,3}</.test(line)) isInPart = true
      if (fence && !isInPart) block = { start: end, close: new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`) }
      else for (const { index } of line.matchAll(/<!--/g)) if (at + index >= hiddenTo) hiddenTo = (text.indexOf('-->', at + index) + 1 || text.length + 1) - 1
    }
    at = end
  }
  if (block) shown.push([block.start, text.length])
  return comments.filter((place) => !shown.some(([start, stop]) => place >= start && place < stop))
}

/** A program has comments and long texts in codes of its own, so there only what says something to a reader counts. */
function inText(path: string, text: string, isCode: boolean): Array<[code: SkillNoticeCode, at: number]> {
  const found: Array<[SkillNoticeCode, number]> = []
  const reading = readingOf(text)
  const add = (code: SkillNoticeCode, places: Iterable<number>) => {
    let many = 0
    for (const at of places) if (many++ < MOST_OF_A_KIND) found.push([code, at])
  }
  add('secret', secretsInWords(text).map(([start]) => start))
  add('address', [
    ...[...reading.read.matchAll(ADDRESS)].filter(([address]) => !MADE_UP.test(address) && !/^(?:git|no-?reply|user(?:name)?|you|name|me)@/i.test(address)),
    ...[...reading.read.matchAll(ACCOUNT)].filter(([written]) => isAccount(written)),
  ].map(({ index }) => reading.startOf(index)))
  add('unseen_sign', invisibleIn(text).map(([start]) => start))
  add('wrong_order', wrongOrdersIn(reading.read).map((at) => reading.startOf(at)))
  // a web page and a drawing have comments and hidden parts of their own, and a person reads them as they are written
  if (isCode || !/\.(?:md|markdown|txt)$/i.test(path)) return found
  add('unseen_text', commentsIn(text))
  const { unseen, coded } = placesOfUnseen(reading)
  add('unseen_text', unseen)
  add('coded', coded)
  if (path === SKILL_TEXT) add('wants_all', WANTS_ALL.flatMap((pattern) => [...reading.read.matchAll(pattern)]).map(({ index }) => reading.startOf(index)))
  return found
}

/** What people expect behind the ending of a name. An ending that is not here says nothing. */
const EXPECTED: ReadonlyArray<readonly [RegExp, readonly KindWord[]]> = [
  [/\.(?:md|txt|csv|json|ya?ml|toml|xml|xsd|html?|css|tex)$/i, ['text', 'csv', 'web', 'other', 'email']],
  [/\.(?:docx?|odt|dotx)$/i, ['word']], [/\.(?:xlsx?|ods|xltx)$/i, ['excel']], [/\.(?:pptx?|odp|potx)$/i, ['powerpoint']], [/\.pdf$/i, ['pdf']],
  [/\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?|ico)$/i, ['picture']],
]
const isScriptOfAShell = (bytes: Uint8Array): boolean => bytes[0] === 0x23 && bytes[1] === 0x21

/** Files that the text names with a link: `[the form](assets/form.pdf)`. */
function namedFiles(text: string): Array<[path: string, at: number]> {
  return [...text.matchAll(/\]\(<?((?:\.\/)?[\p{L}\p{N}_][^()<>\s#?:]{0,200}\.[a-z0-9]{1,8})>?(?:#[^)\s]*)?\)/giu)].map((match): [string, number] => [match[1]!.replace(/^\.\//, ''), match.index])
}

export async function lookAtSkill(files: SkillFolder): Promise<SkillLook> {
  const looks: SkillFileLook[] = []
  const notices: SkillNotice[] = []
  const paths = [...files.keys()].sort((a, b) => Number(b === SKILL_TEXT) - Number(a === SKILL_TEXT) || (a < b ? -1 : 1))
  for (const path of paths) {
    const bytes = files.get(path)!
    const found = await kindOfBytes(bytes, path)
    const runsIn = languageOfProgram(path)
    const isCode = isProgram(path) || isScriptOfAShell(bytes) || found.type === TYPES.program
    const word = isCode ? 'program' : wordOfType(found.type)
    looks.push({ path, bytes: bytes.byteLength, kind: word, runsIn })

    const said = new Set<string>()
    // what has a name is said once for a file, at its first place, and all else once for a line
    const add = (code: SkillNoticeCode, more: Pick<SkillNotice, 'line' | 'what'> = {}) => {
      const one = JSON.stringify([code, more.what ?? more.line])
      if (!said.has(one)) notices.push({ code, file: path, ...more })
      said.add(one)
    }
    if ([TYPES.docm, TYPES.xlsm, TYPES.pptm].some((type) => type === found.type)) add('macro')
    const expected = EXPECTED.find(([ending]) => ending.test(path))?.[1]
    if (found.also !== null || (expected && bytes.byteLength > 0 && !expected.includes(wordOfType(found.type)))) add('other_kind', { what: found.also ?? found.type })
    if (isCode && !path.startsWith('scripts/')) add('program_elsewhere')
    else if (isCode && runsIn === null) add('not_for_the_box')

    const decoded = decode(bytes)
    if (!decoded.ok || bytes.includes(0)) {
      if (holdsSecret(bytes)) add('secret')
      continue
    }
    const { text } = decoded.file
    const at = placesOf(text)
    for (const [code, place] of inText(path, text, isCode)) add(code, { line: at(place).line })
    if (runsIn !== null) {
      const { problem, imports } = readScript(runsIn, text)
      if (problem !== null) add('unreadable_program', { line: at(problem.at).line })
      for (const { module, at: place } of imports) {
        const found = inTheBox(runsIn, module)
        if (found === 'there' || isOwnModule(files, path, module)) continue
        if (found === 'needs_network') add('needs_network', { line: at(place).line, what: module })
        else add('not_in_the_box', { line: at(place).line, what: packageOf(runsIn, module) })
      }
    }
    if (path === SKILL_TEXT) {
      const head = splitMarkdown(text)
      const tools = head?.head.search(/^allowed-tools\s*:/m) ?? -1
      if (tools >= 0) add('gives_no_tools', { line: at(head!.headStart + tools).line })
      for (const [name, place] of namedFiles(text)) if (!files.has(name)) add('file_missing', { line: at(place).line, what: name })
    }
  }
  const place = new Map(paths.map((path, index) => [path, index]))
  notices.sort((a, b) => place.get(a.file)! - place.get(b.file)! || (a.line ?? 0) - (b.line ?? 0))
  return { files: looks, bytes: looks.reduce((sum, { bytes }) => sum + bytes, 0), notices }
}

/** `defusedxml.ElementTree` is a part of `defusedxml`, and `@org/kit/dates` of `@org/kit`: what somebody would have to install. */
const packageOf = (language: ScriptLanguage, module: string): string =>
  language === 'python' ? module.split('.')[0]! : module.split('/').slice(0, module.startsWith('@') ? 2 : 1).join('/')

/** A module that stands in the folder of the skill itself: `from helpers import days`, `import './dates.js'`. */
function isOwnModule(files: SkillFolder, path: string, module: string): boolean {
  if (module.startsWith('.')) return true
  const first = module.split('.')[0]!
  const folders = [path.slice(0, path.lastIndexOf('/') + 1), 'scripts/', '']
  return folders.some((folder) => files.has(`${folder}${first}.py`) || [...files.keys()].some((one) => one.startsWith(`${folder}${first}/`)))
}
