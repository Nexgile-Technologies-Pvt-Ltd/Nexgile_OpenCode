/** A case with files for the browser tests: what came in, what was read in it, and what an agent has given. */
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader } from '@nexgile/agent-runtime/documents'
import { containerOf, createPageReader, formOfFile, type PageAnswer, type PageReader } from '@nexgile/agent-runtime/recognition'
import { giveFilesToRun } from '@nexgile/agent-runtime/store'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import type { Program } from '../program.ts'
import { draftIn, drawIn, type Drawing, handIn, pageWith, photo, readBy, writeIn, type Writing } from './handed-in.ts'
import { openRun } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { addEvents, scopeOf } from './recorded-run.ts'

export interface FileOfCase {
  name: string
  /** Its bytes. Without them, it is a small picture. */
  base64?: string
  /** An archive with these files. */
  zip?: Array<{ name: string; base64: string; hasPassword?: boolean }>
  /** What was read on each page, as `pageWith` has it. `real`: the program of the Runtime reads them, which takes a few seconds. Without it, nobody has read it. */
  pages?: string[][] | { real: number[] }
  /** What the record says that an agent got of it (FIL-3). Without it, no agent has got it yet. */
  read?: Pick<Extract<RunEvent, { type: 'file.read'; v: 2 }>, 'why' | 'holds' | 'noticed'>
}

export interface FilesOfCaseOptions {
  area: string
  caseKey?: string
  files: FileOfCase[]
  /** What the agent of the step "Read the letter" has given. */
  gives?: JsonObject
  /** What the run has written after that (`writeIn`), or had drawn (`drawIn`): with the same name, it is the next version. */
  writes?: Array<({ content: string; /** These fields of `data` get a file, counted from 0 among all of them. */ fills?: Record<string, number> } & Omit<Writing, 'area'>) | { draws: Drawing } | { /** It does not fit its shape, and only somebody who looks sees what came (BLD-5). */ unfit: Omit<Writing, 'area'> & Required<Pick<Writing, 'source'>> }>
  /** What the systems said after that about where files are now, `file` counted from 0 among all of them, and what was taken away there (FIL-5). */
  went?: Array<{ file: number; is: Partial<Placed> & Pick<Placed, 'connection' | 'kind' | 'there'> } | { gone: Pick<Placed, 'connection' | 'kind' | 'there'> }>
}
type Placed = Extract<RunEvent, { type: 'file.placed' }>

const real = createPageReader()
const wasRead = new Map<string, Promise<PageAnswer>>()
/** The same photo is read once for all tests. */
const reader: PageReader = {
  read(bytes, order) {
    const key = `${Bun.hash(bytes)} ${JSON.stringify(order)}`
    const answer = wasRead.get(key) ?? real.read(bytes, order)
    wasRead.set(key, answer)
    return answer
  },
}

/** The run goes on until a test ends it. Its files stand in the order in which they are given here, and after them those that it has written. */
export async function filesOfCase(program: Program, { area, caseKey, files, gives, writes = [], went = [] }: FilesOfCaseOptions): Promise<{ run: string; files: string[] }> {
  const startedBy = { kind: 'person' as const, id: 'person-1' }
  const release = { id: await installedRelease(program, {}, area), package: 'refund' }
  const run = await openRun(program, { area, startedBy, release, ...(caseKey !== undefined && { caseKey }) })
  const { caseId } = await scopeOf(program, run, area)
  const ids: string[] = []
  const names = new Map<string, string>()
  for (const [index, { name, base64, zip, pages, read }] of files.entries()) {
    const bytes = zip ? zipFile(zip.map(({ base64, ...file }) => ({ ...file, bytes: Buffer.from(base64, 'base64') }))) : base64 === undefined ? await photo() : Buffer.from(base64, 'base64')
    const file = await handIn(program, name, bytes, { id: startedBy.id, headers: {} }, true, area)
    await program.runtime.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id: file.id, field: `papers.${index + 1}` }], { runId: run, caseId }), 'test')
    ids.push(file.id)
    names.set(file.id, name)
    if (read) await program.runtime.record.append({ scope: await scopeOf(program, run, area), eventKey: `file.read:${file.id}`, actor: { kind: 'system' }, event: { type: 'file.read', v: 2, file: file.id, ...read, recognised: null } })
    if (pages === undefined) continue
    const [form, container] = [formOfFile(file), containerOf(file)]
    if (form === null && container === null) throw new Error(`Nobody can read pages of ${name}.`)
    const given = { id: file.id, bytes, ...(form === null ? { papers: await createDocumentReader().papers(container!, bytes) } : { form }) }
    const owner = { areaId: area, runId: run, caseId }
    if (Array.isArray(pages)) for (const [at, lines] of pages.entries()) await readBy(program, owner, given, [at + 1], { read: async () => ({ ok: true, read: { ...pageWith(lines), isBlank: lines.length === 0 } }) })
    else await readBy(program, owner, given, pages.real, reader)
  }
  if (gives) {
    const step = 'read-letter'
    await addEvents(program, await scopeOf(program, run, area), [
      { type: 'step.started', v: 1, step, kind: 'agent' },
      { type: 'step.finished', v: 1, step, result: 'done', output: gives, problem: null, observationIds: [] },
    ] satisfies RunEvent[])
  }
  for (const one of writes) {
    if ('unfit' in one) {
      const made = await draftIn(program, run, { area, ...one.unfit })
      ids.push(made.file)
      await addEvents(program, await scopeOf(program, run, area), [{ type: 'file.not_written', v: 1, step: 'write', ...made }])
      continue
    }
    const filled = 'fills' in one && one.fills ? { data: { ...one.data, ...Object.fromEntries(Object.entries(one.fills).map(([field, at]) => [field, ids[at]!])) } } : {}
    const made = 'draws' in one ? await drawIn(program, run, area, one.draws) : [await writeIn(program, run, one.content, { area, ...one, ...filled })]
    for (const { id, name } of made) {
      ids.push(id)
      names.set(id, name)
    }
  }
  await addEvents(program, await scopeOf(program, run, area), went.map((one, at): RunEvent => {
    const about = { v: 1 as const, requestKey: `put/${at}` }
    if ('gone' in one) return { type: 'file.taken_away', ...about, ...one.gone }
    const file = ids[one.file]!
    return { type: 'file.placed', ...about, file, folder: null, table: null, record: null, name: names.get(file)!, address: null, isNew: true, ...one.is }
  }))
  return { run, files: ids }
}
