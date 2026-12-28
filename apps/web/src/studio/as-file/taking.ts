/** What becomes of a file that a person takes in (FLW-8): files of a project, words for what was refused, and what a save sends. Pure. */
import type { TFunction } from 'i18next'
import { MOST_FILE_BYTES, type NotTaken } from '@nexgile/agent-spec/as-file'
import { MOST_BPMN_BYTES, type BpmnFlow, type BpmnLeft, type BpmnNote, type BpmnRead } from '@nexgile/agent-spec/bpmn'
import { edit, idFrom, type Command } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_LIMITS, partOfPath, type Json } from '@nexgile/agent-spec/schema'
import type { StudioSave } from '@nexgile/platform-client'
import { formatBytes, formatList, formatNumber } from '../../format'
import { newThing } from '../edit/new-things'
import type { Judged } from './reading'

/** What the page says instead of taking a file in. Where files of a package have mistakes, they stand below it, each with its place. */
export function refusedWords(t: TFunction, refused: NotTaken): string {
  switch (refused.why) {
    case 'too_large': return t('studio.asFile.refused.too_large', { max: formatBytes(MOST_FILE_BYTES) })
    case 'no_package': return refused.inside === undefined ? t('studio.asFile.refused.no_package') : t('studio.asFile.refused.inside', { file: refused.inside })
    case 'several': return t('studio.asFile.refused.several', { folders: formatList(refused.folders) })
    case 'files': return t('studio.asFile.refused.files', { count: refused.problems.length })
    case 'other': return t(`studio.asFile.other.${refused.what}`)
    default: return t(`studio.asFile.refused.${refused.why}`)
  }
}
export const bpmnRefusedWords = (t: TFunction, { why, line }: Extract<BpmnRead, { ok: false }>): string => t(`studio.asFile.bpmn.refused.${why}`, { line: formatNumber(line ?? 1), max: formatBytes(MOST_BPMN_BYTES) })
export const bpmnLeftWords = (t: TFunction, { why, steps }: BpmnLeft): string => t(`studio.asFile.bpmn.left.${why}`, { steps: formatNumber(steps), most: formatNumber(PACKAGE_LIMITS.steps) })

export function bpmnNoteWords(t: TFunction, note: BpmnNote): string {
  const { about } = note
  return t(`studio.asFile.bpmn.note.${about}`, { ...('text' in note && { text: note.text }), ...('branch' in note && { branch: note.branch }) })
}

/** What a program wrote is no Markdown of ours, and names nobody: a sign that means something gets a backslash. */
const plain = (text: string): string => text.replace(/[\\`*_[\]<>#|@]/g, (sign) => `\\${sign}`)
const cut = (text: string, most: number): string => {
  const signs = [...text]
  return signs.length <= most ? text : `${signs.slice(0, most - 1).join('')}…`
}

/**
 * The notes of a drawing as notes on our picture: one for each step, and one for the whole procedure. A package has room for so many. What has
 * none stands together in the note of the procedure.
 */
function notesOf(t: TFunction, flow: BpmnFlow, room: number): Array<{ step: string | null; text: string }> {
  const line = (note: BpmnNote) => `- ${bpmnNoteWords(t, 'text' in note ? { ...note, text: plain(note.text), ...('branch' in note && { branch: plain(note.branch) }) } as BpmnNote : note)}`
  const byStep = new Map<string | null, string[]>()
  for (const note of flow.notes) byStep.set(note.step, [...(byStep.get(note.step) ?? []), line(note)])
  if (byStep.size > room) return room > 0 ? [{ step: null, text: cut(flow.notes.map(line).join('\n'), PACKAGE_LIMITS.noteText) }] : []
  return [...byStep].map(([step, lines]) => ({ step, text: cut(lines.join('\n'), PACKAGE_LIMITS.noteText) }))
}

export interface FlowsFrom {
  /** Of the file, which stands at the notes as the one who wrote them. */
  name: string
  flows: readonly BpmnFlow[]
  /** The title of a project that has no head yet. */
  title: string
  day: string
}
/** The project with the procedures of a drawing in it, as drafts. */
export function withFlows(t: TFunction, before: PackageFiles, { name, flows, title, day }: FlowsFrom): PackageFiles {
  const head = filePath('manifest')
  const commands: Command[] = before.has(head) ? [] : [{ do: 'setField', file: head, path: [], value: newThing('manifest', idFrom(title, 'project', new Set()), { title, files: before, day }) }]
  const taken = new Set([...before.keys()].flatMap((path) => (partOfPath(path)?.part === 'notes' ? [partOfPath(path)!.id!] : [])))
  let room = PACKAGE_LIMITS.notes - taken.size
  for (const flow of flows) {
    commands.push({ do: 'addThing', part: 'workflows', id: flow.id, value: flow.value as Json })
    for (const { step, text } of notesOf(t, flow, room)) {
      const id = idFrom(step === null ? flow.id : `${flow.id}-${step}`, 'note', taken)
      taken.add(id)
      room--
      const at: Json = step === null ? { workflow: flow.id, x: 0, y: 0 } : { workflow: flow.id, step }
      commands.push({ do: 'addThing', part: 'notes', id, value: { text, colour: 'blue', at, by: cut(name, PACKAGE_LIMITS.title), on: day } })
    }
  }
  return commands.reduce((files, command) => {
    const done = edit(files, command)
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }, before)
}

const HEAD = filePath('manifest')
/** A project that begins with a drawing is called as the person calls it. That of a package keeps the head that it has: nothing in it changes. */
export function titled(files: PackageFiles, title: string): PackageFiles {
  const done = edit(files, { do: 'setField', file: HEAD, path: ['title'], value: title })
  return done.ok ? done.files : files
}

/** The text of a file with everything in it, also the sign at its beginning that some programs write (BOM): out and in again is the same. */
const decoder = () => new TextDecoder('utf-8', { ignoreBOM: true })
export function textsOf(files: PackageFiles, paths: Iterable<string> = files.keys()): Array<{ path: string; content: string }> {
  const text = decoder()
  return [...paths].map((path) => ({ path, content: text.decode(files.get(path)) }))
}

export const saysTheSame = ({ added, changed, deleted }: Pick<Judged, 'added' | 'changed' | 'deleted'>): boolean => added.length + changed.length + deleted.length === 0

/** Only what is different goes out. The message names the file and stays with this version. */
export const saveOf = (base: number, after: PackageFiles, { added, changed, deleted }: Pick<Judged, 'added' | 'changed' | 'deleted'>, message: string): StudioSave =>
  ({ base, message, named: true, files: textsOf(after, [...added, ...changed]), deleted: [...deleted] })
