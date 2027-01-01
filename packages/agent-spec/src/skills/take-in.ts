/**
 * Skills that somebody else has written, as they come (LIB-2): a zip or a tar with one or more folders, one file `SKILL.md`, or a folder of a
 * repository. The open form of skills is a folder with a `SKILL.md`, whose head has `name` and `description`. Such a folder comes in as it is, to
 * the last byte. Where its head says something that a package does not know, that line stays out and the person hears of it.
 */
import { parseDocument, isMap, isScalar, isSeq } from 'yaml'
import { MOST_FILE_BYTES, NoArchive, type ArchiveEntry, type NoArchiveWhy } from '../as-file/entries.ts'
import { entriesOfTar, isGzip, isTar } from '../as-file/untar.ts'
import { entriesOfZip, isZip } from '../as-file/unzip.ts'
import { startOf } from '../cut/index.ts'
import { bytesOfDraft, unreadableBecause, valueOfFile } from '../files/one-file.ts'
import { pathProblem } from '../files/paths.ts'
import { splitMarkdown } from '../files/read.ts'
import { decode, encode } from '../files/text.ts'
import { onOneLine } from '../files/scalar.ts'
import { idFrom } from '../edit/steps.ts'
import { filePath, idProblem, isOfASystem, PACKAGE_LIMITS, readPart, SkillSchema, skillPathProblem } from '../schema/index.ts'
import { SKILL_TEXT } from './look.ts'

/** What is different from the folder as it came. */
export type SkillNote =
  /** The head has a field that a package does not know. */
  | { code: 'field_left'; field: string }
  /** The value of a field was written in another way: a number as a text, a list in one line. */
  | { code: 'field_written'; field: string }
  /** The head was no right YAML, such as a sentence with ": " in it, and has quotes now. */
  | { code: 'head_written' }
  | { code: 'renamed'; from: string; to: string }
  | { code: 'link_left'; file: string }
  /** Another `SKILL.md` below the first one. It comes in as a file of the skill. */
  | { code: 'inner_skill'; file: string }
export interface SkillMistake {
  /** Seen from the folder of the skill. Empty: the skill as a whole. */
  file: string
  message: string
  line?: number
}

export interface FoundSkill {
  /** Where it stood in the archive or the repository. Empty: at the top. */
  folder: string
  name: string
  description: string
  files: Map<string, Uint8Array>
  notes: SkillNote[]
  /** Why it cannot come in. Empty: it can. */
  mistakes: SkillMistake[]
}
export type SkillsFound =
  /** `hidden`: files that a system or a program keeps for itself. They stay out. */
  | { ok: true; skills: FoundSkill[]; hidden: number }
  | { ok: false; why: NoArchiveWhy | 'too_large' | 'empty' | 'no_skill' | 'other' }
  /** A name in it leads out of its folder. */
  | { ok: false; why: 'leaves'; file: string }

/** A file whose bytes are only asked for when it comes in. */
export type SkillEntry = Pick<ArchiveEntry, 'name' | 'kind' | 'size' | 'read'>

const plainOf = (name: string): string => name.normalize('NFC').replace(/^(?:\.\/)+/, '').replaceAll(/\/{2,}/g, '/')
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)
const isText = (path: string): boolean => path.slice(path.lastIndexOf('/') + 1).toLowerCase() === 'skill.md'

/** The skills in a list of files, by their folders. A folder inside another skill belongs to that one. */
export function skillsAmong(entries: readonly SkillEntry[]): SkillsFound {
  const all = entries.filter(({ kind }) => kind !== 'folder').map((entry) => ({ entry, path: plainOf(entry.name) }))
  if (all.length === 0) return { ok: false, why: 'empty' }
  const leaving = all.find(({ path }) => path.startsWith('/') || path.includes('\\') || /^[a-z]:/i.test(path) || path.split('/').includes('..'))
  if (leaving) return { ok: false, why: 'leaves', file: startOf(leaving.path, 200) }
  const texts = all.filter(({ entry, path }) => entry.kind === 'file' && isText(path) && !isOfASystem(path)).map(({ path }) => folderOf(path))
  const folders = [...new Set(texts)].filter((folder) => !texts.some((other) => other !== folder && folder.startsWith(other))).sort()
  if (folders.length === 0) return { ok: false, why: 'no_skill' }
  let hidden = 0
  const skills = folders.map((folder) => {
    const own = all.filter(({ path }) => path.startsWith(folder)).map(({ entry, path }) => ({ entry, path: path.slice(folder.length) }))
    const seen = own.filter(({ path }) => !isOfASystem(path))
    hidden += own.length - seen.length
    return skillFrom(folder.slice(0, -1), seen)
  })
  return { ok: true, skills, hidden }
}

/** `name`: how the file is called on the person's machine. It decides nothing where the bytes say what the file is. */
export function skillsIn(name: string, file: Uint8Array): SkillsFound {
  if (file.length === 0) return { ok: false, why: 'empty' }
  if (file.length > MOST_FILE_BYTES) return { ok: false, why: 'too_large' }
  try {
    if (isZip(file)) return skillsAmong(entriesOfZip(file))
    if (isGzip(file) || isTar(file)) return skillsAmong(entriesOfTar(file))
  } catch (error) {
    if (error instanceof NoArchive) return { ok: false, why: error.why }
    throw error
  }
  const decoded = decode(file)
  if (!/\.(?:md|markdown|txt)$/i.test(name) || !decoded.ok || !splitMarkdown(decoded.file.text)) return { ok: false, why: 'other' }
  return { ok: true, skills: [skillFrom('', [{ path: SKILL_TEXT, entry: { name: SKILL_TEXT, kind: 'file', size: file.length, read: () => file } }])], hidden: 0 }
}

function skillFrom(folder: string, entries: ReadonlyArray<{ path: string; entry: SkillEntry }>): FoundSkill {
  const notes: SkillNote[] = []
  const mistakes: SkillMistake[] = []
  const files = new Map<string, Uint8Array>()
  const wrong = (file: string, message: string, line?: number) => mistakes.push({ file, message, ...(line !== undefined && { line }) })
  const taken = new Map<string, { path: string; entry: SkillEntry }>()
  for (const { path: from, entry } of entries) {
    const path = isText(from) && !from.includes('/') ? SKILL_TEXT : from
    if (entry.kind !== 'file') {
      notes.push({ code: 'link_left', file: from })
      continue
    }
    if (path !== SKILL_TEXT && isText(path)) notes.push({ code: 'inner_skill', file: path })
    const problem = path === SKILL_TEXT ? null : (skillPathProblem(path) ?? pathProblem(filePath('skillFiles', `x/${path}`)))
    const same = taken.get(path.toLowerCase())
    if (problem !== null) wrong(from, problem)
    else if (same) wrong(from, same.path === from ? 'This file is there twice.' : `"${same.path}" is there as well. The two are one file on Windows and macOS.`)
    else taken.set(path.toLowerCase(), { path, entry })
  }
  const own = [...taken.values()]
  if (own.length - 1 > PACKAGE_LIMITS.filesOfSkill) wrong('', `A skill has at most ${PACKAGE_LIMITS.filesOfSkill} files beside its text. This one has ${own.length - 1}.`)
  const bytes = own.reduce((sum, { entry }) => sum + entry.size, 0)
  if (bytes > PACKAGE_LIMITS.bytesOfSkill) wrong('', `The files of a skill have at most ${PACKAGE_LIMITS.bytesOfSkill} bytes together (10 MB). These have ${bytes}.`)
  for (const { path, entry } of own) if (entry.size > PACKAGE_LIMITS.fileBytes) wrong(path, `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one has ${entry.size}.`)
  // what is too large is never unpacked
  if (mistakes.length === 0) for (const { path, entry } of own) files.set(path, entry.read())

  const folderName = folder.slice(folder.lastIndexOf('/') + 1)
  const text = files.get(SKILL_TEXT)
  const head = text === undefined ? null : headOf(folderName, text, notes)
  if (head === null) return { folder, name: idFrom(folderName, 'skill', new Set()), description: '', files, notes, mistakes }
  if ('mistake' in head) wrong(SKILL_TEXT, head.mistake.message, head.mistake.line)
  else files.set(SKILL_TEXT, head.bytes)
  return { folder, name: head.name, description: head.description, files, notes, mistakes }
}

type Head = { name: string; description: string } & ({ bytes: Uint8Array } | { mistake: { message: string; line?: number } })

/** The text of a skill as a package takes it. The same bytes, when its head says nothing else than a package knows. */
function headOf(folderName: string, bytes: Uint8Array, notes: SkillNote[]): Head {
  const nothing = { name: idFrom(folderName, 'skill', new Set()), description: '' }
  const decoded = decode(bytes)
  if (!decoded.ok) return { ...nothing, mistake: { message: decoded.message } }
  const { text } = decoded.file
  const parts = splitMarkdown(text)
  if (!parts) return { ...nothing, mistake: { message: 'This file begins with a head between two lines of "---", with "name" and "description".', line: 1 } }

  let written = parts.head
  let read = fieldsOf(written)
  if (read === null) {
    written = withQuotes(parts.head)
    read = fieldsOf(written)
    if (read === null) return { ...nothing, mistake: { message: 'The head of this file cannot be read. It has lines such as "name: refund-letters".', line: 2 } }
    notes.push({ code: 'head_written' })
  }
  const value: Record<string, unknown> = {}
  for (const [field, { said, isPlain }] of read) {
    const known = KNOWN[field]
    const as = known?.(said)
    if (as === undefined) {
      notes.push({ code: 'field_left', field: startOf(field, 100) })
      continue
    }
    if (!isPlain && field !== 'name') notes.push({ code: 'field_written', field })
    value[field] = as
  }
  const wish = typeof value.name === 'string' ? value.name : ''
  const name = idProblem(wish) === null ? wish : idFrom(wish || folderName, 'skill', new Set())
  if (wish !== '' && wish !== name) notes.push({ code: 'renamed', from: startOf(wish, 200), to: name })
  value.name = name
  const path = filePath('skills', name)
  const all = { ...value, body: text.slice(parts.bodyStart) }
  const { problems } = readPart(SkillSchema, all) as { problems?: Array<{ path: readonly unknown[]; message: string }> }
  const description = typeof value.description === 'string' ? value.description : ''
  if (problems && problems.length > 0) {
    const [{ path: at, message }] = problems as [{ path: readonly unknown[]; message: string }]
    return { name, description, mistake: { message: typeof at[0] === 'string' && at[0] !== 'body' ? `"${at[0]}": ${message}` : message } }
  }
  const before = written === parts.head ? bytes : encode(text.slice(0, parts.headStart) + written + text.slice(parts.headStart + parts.head.length), decoded.file)
  const isSame = before === bytes && unreadableBecause(path, bytes).length === 0 && JSON.stringify(sorted(valueOfFile(path, bytes))) === JSON.stringify(sorted(all))
  return { name, description, bytes: isSame ? bytes : bytesOfDraft(path, all, before) }
}

const sorted = (value: unknown): unknown => (typeof value === 'object' && value !== null ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)) : value)

const asText = (most: number) => (said: unknown) => (typeof said === 'string' && said.trim() !== '' && [...said].length <= most ? said : undefined)
/** What a package keeps of each field of the open form. Undefined: it stays out. */
const KNOWN: Readonly<Record<string, (said: unknown) => unknown>> = {
  name: (said) => (typeof said === 'string' ? said : ''),
  description: (said) => (typeof said === 'string' ? said : ''),
  license: asText(PACKAGE_LIMITS.skillNote),
  compatibility: asText(PACKAGE_LIMITS.skillNote),
  'allowed-tools': (said) => asText(PACKAGE_LIMITS.value)(Array.isArray(said) ? said.join(' ') : said),
  metadata(said) {
    if (typeof said !== 'object' || said === null || Array.isArray(said)) return undefined
    const entries = Object.entries(said)
    const fits = entries.length > 0 && entries.length <= PACKAGE_LIMITS.skillMetadata && entries.every(([name, one]) => name !== '' && name.length <= PACKAGE_LIMITS.title && typeof one === 'string' && one.length <= PACKAGE_LIMITS.value)
    return fits ? said : undefined
  },
}

/** The fields of a head. A number stands there as it was written: version 1.10 is not version 1.1. Null: it is no list of fields. */
function fieldsOf(head: string): Map<string, { said: unknown; /** It is written as a package writes it. */ isPlain: boolean }> | null {
  const document = parseDocument(head, { uniqueKeys: false })
  if (document.errors.length > 0 || !isMap(document.contents)) return null
  const fields = new Map<string, { said: unknown; isPlain: boolean }>()
  for (const { key, value } of document.contents.items) {
    let isPlain = true
    const saidBy = (node: unknown): unknown => {
      if (isScalar(node)) {
        if (typeof node.value === 'string' || node.value === null) return node.value ?? ''
        isPlain = false
        return node.source ?? String(node.value)
      }
      if (isSeq(node)) {
        isPlain = false
        return node.items.map(saidBy)
      }
      if (isMap(node)) return Object.fromEntries(node.items.map((item) => [String(isScalar(item.key) ? item.key.value : item.key), saidBy(item.value)]))
      return ''
    }
    fields.set(String(isScalar(key) ? key.value : key), { said: saidBy(value), isPlain })
  }
  return fields
}

/** Many heads have a sentence with ": " or a "#" in it and no quotes around it. Its author meant the whole line. */
const withQuotes = (head: string): string =>
  head.split('\n').map((line) => {
    const [, name, said] = /^([A-Za-z][\w-]*):[ \t]+(.*?)[ \t]*$/.exec(line) ?? []
    return name === undefined || said === undefined || /^["'|>[{&*!]/.test(said) ? line : `${name}: ${onOneLine(said, true)}`
  }).join('\n')
