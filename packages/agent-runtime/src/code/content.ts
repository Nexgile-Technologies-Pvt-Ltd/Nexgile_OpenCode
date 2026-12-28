/** The checks of the content for a program in a sealed box: what it prints and writes comes from outside, and with sites, what it knows can leave. */
import { type ContentNote, saysSomething } from '../content-checks/note.ts'
import type { BoxCall, BoxFile, ContentChecks, ContentPlace, Json, RunScope } from '../contracts/index.ts'

export type NoteOfContent = Pick<ContentNote, 'verdict' | 'found' | 'harms' | 'marks' | 'gaps' | 'raisesApproval'> & { place: Exclude<ContentPlace, 'to_model'> }

/** The text of a file, or null for a picture, a workbook and everything else that is none. */
function textOf(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

interface Texts {
  texts: Record<string, string>
  files: readonly BoxFile[]
}

/** The texts and files as they may go on. `isHeld`: they may not. Values that the area hides have a sign in their place. */
async function look(content: ContentChecks, { areaId, caseId }: RunScope, place: NoteOfContent['place'], { texts, files }: Texts, signal: AbortSignal): Promise<{ texts: Record<string, string>; files: BoxFile[]; isHeld: boolean; note: NoteOfContent | null }> {
  const read = files.map(({ name, bytes }) => ({ name, text: textOf(bytes) }))
  const { value, ...found } = await content.check({ areaId, caseId, place, value: { ...texts, files: read } as Json }, signal)
  const pictures = read.flatMap(({ text }, index) => (text === null ? [`/files/${index}`] : []))
  const note: ContentNote = pictures.length === 0 ? found : { ...found, gaps: [...found.gaps, { kind: 'picture', count: pictures.length, paths: pictures.slice(0, 20) }] }
  const { files: names, ...rest } = value as unknown as Record<string, string> & { files: Array<{ name: string; text: string | null }> }
  return {
    texts: rest as Record<string, string>,
    // the bytes of a text that nothing was hidden in stay as they were
    files: files.map(({ bytes }, index) => ({ name: names[index]!.name, bytes: names[index]!.text === read[index]!.text ? bytes : new TextEncoder().encode(names[index]!.text!) })),
    // nobody is asked for a program, so what a person would have to allow does not go on
    isHeld: note.verdict !== 'pass',
    note: saysSomething(note) ? { place, verdict: note.verdict, found: note.found, ...(note.harms && { harms: note.harms }), marks: note.marks, gaps: note.gaps, raisesApproval: note.raisesApproval } : null,
  }
}

/** Of a program that may reach sites: with its files, it can send out whatever it knows. */
export async function checkIn(content: ContentChecks, scope: RunScope, box: BoxCall, signal: AbortSignal): Promise<{ box: BoxCall; isHeld: boolean; note: NoteOfContent | null }> {
  const { texts, files, isHeld, note } = await look(content, scope, 'to_system', { texts: { program: box.program }, files: box.files }, signal)
  return { box: { ...box, program: texts.program!, files }, isHeld, note }
}

export async function checkOut(content: ContentChecks, scope: RunScope, { output, errors, files }: { output: string; errors: string; files: readonly BoxFile[] }, signal: AbortSignal): Promise<{ shown: { output: string; errors: string; files: BoxFile[] } | null; note: NoteOfContent | null }> {
  const { texts, files: checked, isHeld, note } = await look(content, scope, 'from_outside', { texts: { output, errors }, files }, signal)
  return { shown: isHeld ? null : { output: texts.output!, errors: texts.errors!, files: checked }, note }
}
