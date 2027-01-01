/** The checks of the content for a program in a sealed box: what it prints and writes comes from outside, and with sites, what it knows can leave. */
import { isRawJson, parseJson, rawJson } from '@nexgile/agent-spec/json-text'
import { type ContentNote, keptNote, saysSomething } from '../content-checks/note.ts'
import { isTooDeep } from '../content-checks/depth.ts'
import type { BoxCall, BoxFile, ContentChecks, ContentPlace, Json, RunScope } from '../contracts/index.ts'

export type NoteOfContent = Pick<ContentNote, 'verdict' | 'found' | 'harms' | 'checks' | 'marks' | 'gaps' | 'raisesApproval'> & { place: Exclude<ContentPlace, 'to_model'> }

/** The text of a file. Null: its bytes are no text. */
function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * What a file holds: the values of a file `.json`, because a number that is hidden in its text would leave no JSON behind, the text of another
 * one, or null for a picture, a workbook and everything else that is none.
 */
function valueOf({ name, bytes }: BoxFile): Json {
  const text = textOf(bytes)
  if (text === null || !name.endsWith('.json')) return text
  try {
    const value = parseJson(text)
    return typeof value === 'object' && value !== null && !isTooDeep(value) ? value : text
  } catch {
    return text
  }
}

/** The files with other names and values in the place of theirs. The bytes of a file in which nothing is different stay as they were. */
const withValues = (files: readonly BoxFile[], before: readonly Json[], now: ReadonlyArray<{ name: string; value: Json }>): BoxFile[] =>
  files.map(({ bytes }, index) => {
    const { name, value } = now[index]!
    if (value === null || JSON.stringify(value) === JSON.stringify(before[index]!)) return { name, bytes }
    return { name, bytes: new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(withNumbers(value, textOf(bytes)!))) }
  })

/** A number with more digits than JavaScript holds was looked at as a text. In the file, it is the number that the program wrote. */
function withNumbers(value: Json, file: string): unknown {
  const put = (now: unknown, was: unknown): unknown => {
    if (isRawJson(was)) return now === was.rawJSON ? was : now
    if (Array.isArray(now) && Array.isArray(was)) return now.map((one, index) => put(one, was[index]))
    if (typeof now !== 'object' || now === null || typeof was !== 'object' || was === null) return now
    // by their places, because the name of a field can be hidden too
    const before = Object.values(was)
    return Object.fromEntries(Object.entries(now).map(([name, one], index) => [name, put(one, before[index])]))
  }
  return put(value, parseJson(file, (digits) => rawJson(digits)))
}

/** What a step hands to its program, and what it makes of the answer before anything of it is kept. */
export interface KnownFiles {
  /** With the true values of what the area hides. */
  files: readonly BoxFile[]
  /** The lines of the program with them, when values stand in it: what a model wrote behind the name of a program of a skill. */
  program?: string
  /** The files of the answer as the step can use them, before the content checks look at them. */
  taken(files: readonly BoxFile[]): readonly BoxFile[]
  /** The errors as a person can use them, before the content checks look at them. */
  said(errors: string): string
  /** The signs again in the place of the true values. */
  hide<Made extends Json>(made: Made): Made
}

export function hidden({ hide }: Pick<KnownFiles, 'hide'>, { output, errors, files }: Shown): Shown {
  const before = files.map(valueOf)
  return { output: hide(output), errors: hide(errors), files: withValues(files, before, files.map(({ name }, index) => ({ name: hide(name), value: hide(before[index]!) }))) }
}

/** What a program printed and wrote. */
interface Shown {
  output: string
  errors: string
  files: readonly BoxFile[]
}

interface Texts {
  texts: Record<string, string>
  files: readonly BoxFile[]
}

/** The texts and files as they may go on. `isHeld`: they may not. Values that the area hides have a sign in their place. */
async function look(content: ContentChecks, { areaId, caseId, runId }: RunScope, place: NoteOfContent['place'], { texts, files }: Texts, signal: AbortSignal): Promise<{ texts: Record<string, string>; files: BoxFile[]; isHeld: boolean; note: NoteOfContent | null }> {
  const read = files.map((file) => ({ name: file.name, value: valueOf(file) }))
  const { value, ...found } = await content.check({ areaId, caseId, place, value: { ...texts, files: read } as Json, about: { run: runId } }, signal)
  const pictures = read.flatMap(({ value: is }, index) => (is === null ? [`/files/${index}`] : []))
  const note: ContentNote = pictures.length === 0 ? found : { ...found, gaps: [...found.gaps, { kind: 'picture', count: pictures.length, paths: pictures.slice(0, 20) }] }
  const { files: names, ...rest } = value as unknown as Record<string, string> & { files: Array<{ name: string; value: Json }> }
  return {
    texts: rest as Record<string, string>,
    files: withValues(files, read.map(({ value: is }) => is), names),
    // nobody is asked for a program, so what a person would have to allow does not go on
    isHeld: note.verdict !== 'pass',
    note: saysSomething(note) ? { place, ...keptNote(note) } : null,
  }
}

/** Of a program that may reach sites: with its files, it can send out whatever it knows. */
export async function checkIn(content: ContentChecks, scope: RunScope, box: BoxCall, signal: AbortSignal): Promise<{ box: BoxCall; isHeld: boolean; note: NoteOfContent | null }> {
  const { texts, files, isHeld, note } = await look(content, scope, 'to_system', { texts: { program: box.program }, files: box.files }, signal)
  return { box: { ...box, program: texts.program!, files }, isHeld, note }
}

export async function checkOut(content: ContentChecks, scope: RunScope, { output, errors, files }: Shown, signal: AbortSignal): Promise<{ shown: Shown | null; note: NoteOfContent | null }> {
  const { texts, files: checked, isHeld, note } = await look(content, scope, 'from_outside', { texts: { output, errors }, files }, signal)
  return { shown: isHeld ? null : { output: texts.output!, errors: texts.errors!, files: checked }, note }
}
