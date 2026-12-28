/** From a package back to files. A file whose value did not change is given back byte for byte, in another one only the changed lines differ. */
import { PACKAGE_LIMITS, PACKAGE_PARTS, PART_NAMES, filePath, idProblemOf, ofNoSkill, readPart, skillOfFile, type PartName } from '../schema/index.ts'
import { areNoBytes, bytesOfWords, NOT_A_TEXT, wordsOf } from './bytes.ts'
import { editYaml, same } from './edit.ts'
import { freshBlock } from './fresh.ts'
import type { Schema } from './order.ts'
import { contentOf, splitMarkdown, type FileProblem, type OpenPackage, type PackageFiles, type PackageModel } from './read.ts'
import { decode, encode, type TextFile } from './text.ts'

export type WriteResult =
  | { ok: true; files: Map<string, Uint8Array>; /** The paths that are new or have other bytes. */ changed: string[]; removed: string[] }
  | { ok: false; problems: FileProblem[] }

type Values = Map<string, { part: PartName; id: string | undefined; value: unknown }>

function valuesOf(model: PackageModel): Values {
  const values: Values = new Map()
  for (const part of PART_NAMES) {
    if (PACKAGE_PARTS[part].after === undefined) {
      if (model[part] !== undefined) values.set(filePath(part), { part, id: undefined, value: model[part] })
    } else {
      for (const [id, value] of Object.entries(model[part] ?? {})) if (value !== undefined) values.set(filePath(part, id), { part, id, value })
    }
  }
  return values
}

const nameField = (part: PartName) => (part === 'skills' ? 'name' : 'id')
const unnamed = (part: PartName, value: unknown) => (typeof value === 'object' && value !== null ? { ...value, [nameField(part)]: undefined } : value)

/** The parts whose files say one text, or bytes, and have no fields. */
const isWhole = (part: PartName): boolean => PACKAGE_PARTS[part].format === 'text' || PACKAGE_PARTS[part].format === 'file'

const tooLarge = (bytes: Uint8Array) => `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one would have ${bytes.byteLength}.`

/** Reads again what was written, before anybody keeps it. */
function checkWritten(part: PartName, id: string | undefined, value: unknown, text: string): void {
  const content = contentOf(PACKAGE_PARTS[part].format, text)
  if ('message' in content || !same(content.value, part === 'policies' ? (value as string).replaceAll('\r\n', '\n') : value)) throw new Error(`${filePath(part, id)} would not say what it should.`)
}

/** What is wrong with a value before it is written: what this version does not know is never written. */
function wrongIn(part: PartName, id: string | undefined, value: unknown): FileProblem[] {
  const file = filePath(part, id)
  const read = readPart(PACKAGE_PARTS[part].schema, value)
  if (!read.ok) return read.problems.map((problem) => ({ ...problem, file }))
  if (PACKAGE_PARTS[part].format === 'file' && areNoBytes(value as string)) return [{ file, path: [], code: 'wrong_value', message: `These are not the bytes of a file: only Base64 can stand behind "${NOT_A_TEXT}".` }]
  const inside = (value as Record<string, unknown>)[nameField(part)]
  if (id === undefined || isWhole(part) || inside === id) return []
  return [{ file, path: [nameField(part)], code: 'wrong_value', message: `This is "${String(inside)}", but the file is called "${id}". Both have to be the same.` }]
}

/** Whether a file can be changed field by field. One that is a list, or empty, or a single word, is written anew. */
function saysFields(part: PartName, text: string): boolean {
  if (isWhole(part)) return true
  const content = contentOf(PACKAGE_PARTS[part].format, text)
  if ('message' in content || content.yaml?.unreadable) throw new Error('A file that cannot be read is not changed.')
  return typeof content.value === 'object' && content.value !== null && !Array.isArray(content.value)
}

/** The text of a file that says `value`: a changed copy of `before`, or a new one. */
export function textFor(part: PartName, value: unknown, before: string | undefined): string {
  const { format, schema } = PACKAGE_PARTS[part]
  // a file of a skill is what somebody has made, to the last byte
  if (format === 'file') return value as string
  const lines = (text: string) => text.replaceAll('\r\n', '\n')
  if (format === 'text') return lines(value as string)
  const yaml = schema as Schema
  if (format === 'yaml') return before === undefined ? `${freshBlock(value, yaml, 0)}\n` : editYaml(before, value, yaml)
  const { body, ...head } = value as { body: string }
  const parts = before === undefined ? null : splitMarkdown(before)
  if (before === undefined || parts === null) return `---\n${freshBlock(head, yaml, 0)}\n---\n\n${lines(body)}`
  return before.slice(0, parts.headStart) + editYaml(parts.head, head, yaml) + before.slice(parts.headStart + parts.head.length, parts.bodyStart) + lines(body)
}

/**
 * The text of one file that says `value`: a new one, or `before` with only the changed lines different. For who changes one thing and does
 * not want to read the whole package for it. A `before` that nobody can read is an error of the caller: see `unreadableBecause`.
 *
 * With `draft: true` the value may still miss something, as every file of a project may. Without it, it has to be complete.
 */
export function writeFile(part: PartName, id: string, value: unknown, before?: string, { draft = false } = {}): { ok: true; text: string } | { ok: false; problems: FileProblem[] } {
  const problems = draft ? [] : wrongIn(part, id, value)
  if (problems.length > 0) return { ok: false, problems }
  if (PACKAGE_PARTS[part].format === 'file') {
    const bytes = bytesOfWords(value as string)
    return bytes.byteLength > PACKAGE_LIMITS.fileBytes ? { ok: false, problems: [{ file: filePath(part, id), path: [], code: 'too_large', message: tooLarge(bytes) }] } : { ok: true, text: wordsOf(bytes) }
  }
  const decoded = before === undefined ? undefined : decode(new TextEncoder().encode(before))
  const file: TextFile | undefined = decoded?.ok ? decoded.file : undefined
  const text = textFor(part, value, file && saysFields(part, file.text) ? file.text : undefined)
  checkWritten(part, id, value, text)
  const bytes = encode(text, file)
  if (bytes.byteLength > PACKAGE_LIMITS.fileBytes) return { ok: false, problems: [{ file: filePath(part, id), path: [], code: 'too_large', message: tooLarge(bytes) }] }
  return { ok: true, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) }
}

/**
 * The files of a package after a change. `before` is what `readPackage` gave, and `model` a changed copy of its model; without `before`
 * all files are new.
 *
 * Every changed value is checked first: what this version does not know is never written. A file that could not be read is given back as
 * it is, and nothing is written over it.
 */
export function writePackage(model: PackageModel, before?: OpenPackage): WriteResult {
  const problems: FileProblem[] = []
  for (const [name, value] of Object.entries(model)) {
    if (value === undefined) continue
    if (!Object.hasOwn(PACKAGE_PARTS, name)) problems.push({ file: '', path: [name], code: 'unknown_field', message: `A package has no part "${name}".` })
    else if (PACKAGE_PARTS[name as PartName].after !== undefined && (typeof value !== 'object' || value === null || Array.isArray(value))) problems.push({ file: '', path: [name], code: 'wrong_type', message: `"${name}" holds the files of one kind by their ids.` })
  }
  if (problems.length > 0) return { ok: false, problems }

  const next = valuesOf(model)
  const old = before ? valuesOf(before.model) : (new Map() as Values)
  const removed = [...old.keys()].filter((path) => !next.has(path))
  const files = new Map<string, Uint8Array>()
  const written = new Map<string, Uint8Array>()
  for (const [path, bytes] of before?.files ?? []) if (before!.broken.has(path)) files.set(path, bytes)
  if (model.manifest === undefined && !files.has(filePath('manifest'))) problems.push({ file: filePath('manifest'), path: [], code: 'missing', message: 'A package has a head. Give the model a "manifest".' })

  for (const [path, { part, id, value }] of next) {
    const known = old.get(path)
    if (known && (known.value === value || same(known.value, value))) {
      files.set(path, before!.files.get(path)!)
      continue
    }
    const refuse = (code: FileProblem['code'], message: string, at: FileProblem['path'] = []) => problems.push({ file: path, path: at, code, message })
    if (before?.broken.has(path)) {
      refuse('wrong_value', 'This file has a mistake that has to be repaired first. It is not written over.')
      continue
    }
    const wrongId = id === undefined ? null : idProblemOf(part, id)
    if (wrongId) {
      refuse('wrong_value', wrongId)
      continue
    }
    const wrong = wrongIn(part, id, value)
    if (wrong.length > 0) {
      problems.push(...wrong)
      continue
    }
    if (PACKAGE_PARTS[part].format === 'file') {
      const bytes = bytesOfWords(value as string)
      if (bytes.byteLength > PACKAGE_LIMITS.fileBytes) refuse('too_large', tooLarge(bytes))
      files.set(path, bytes)
      written.set(path, bytes)
      continue
    }
    // A thing with a new id is a new file. It keeps the comments of the old one when nothing else in it has changed.
    const source = known ? path : removed.find((other) => old.get(other)!.part === part && PACKAGE_PARTS[part].format !== 'text' && same(unnamed(part, old.get(other)!.value), unnamed(part, value)))
    const decoded = source === undefined ? undefined : decode(before!.files.get(source)!)
    const file: TextFile | undefined = decoded?.ok ? decoded.file : undefined
    const text = textFor(part, value, file?.text)
    checkWritten(part, id, value, text)
    const bytes = encode(text, file)
    if (bytes.byteLength > PACKAGE_LIMITS.fileBytes) refuse('too_large', tooLarge(bytes))
    files.set(path, bytes)
    written.set(path, bytes)
  }
  // a skill that is taken out takes its folder with it: nobody could read the package again
  const isAlone = (id: string) => idProblemOf('skillFiles', id) === null && !files.has(filePath('skills', skillOfFile(id).skill)) && !next.has(filePath('skills', skillOfFile(id).skill))
  const orphans = Object.keys(model.skillFiles ?? {}).filter(isAlone)
  for (const [, [first]] of Map.groupBy(orphans, (id) => skillOfFile(id).skill)) problems.push(ofNoSkill(first!))
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, files: inOrder(files, before?.files), changed: [...written.keys()], removed }
}

/** The files in the order they had, and the new ones after them. */
function inOrder(files: Map<string, Uint8Array>, before?: PackageFiles): Map<string, Uint8Array> {
  const sorted = new Map<string, Uint8Array>()
  for (const path of before?.keys() ?? []) if (files.has(path)) sorted.set(path, files.get(path)!)
  for (const [path, bytes] of files) sorted.set(path, bytes)
  return sorted
}
