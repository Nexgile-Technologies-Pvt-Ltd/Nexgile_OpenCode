/**
 * What an agent that calculates with code needs beside the box (SBX-3): the bytes of its folder, a place for what its programs write, and what is
 * kept of each program, so that a decision can rest on it and a person can run it once more.
 */
import { type CodeDesk, FolderFileLost, problemOf, type RanCode, runAside } from '../code/index.ts'
import { type BoxFile, type BoxLimits, type Clock, isHiddenFromAgents, type Json, type Observations, type RunScope } from '../contracts/index.ts'
import { FileParts, type Files } from '../files/index.ts'
import { withReadable } from './known.ts'
import { type FileFound, bytesOf, fileOfCase, toRead } from '../people/case-files.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { sha256, type Store } from '../store/index.ts'
import { bytesOfValue, type FolderFile, type FolderPlace, ONLY_FOR_PROGRAMS } from './folder.ts'
import { idFrom } from './ids.ts'
import { type Made, type MadeBy, MadeFiles } from './made-files.ts'

/** The tool behind an answer of a program, as an observation names it. */
export const CALCULATE = { kind: 'code', id: 'calculate' } as const
/** What a command on a workbench printed is the work of a program too (TOL-4): no system has said it. */
export const ON_WORKBENCH = { kind: 'code', id: 'workbench' } as const
/** What a person reads at everything that a program of an agent has given. */
export const CALCULATED = 'Calculated by code of the agent'
/** What programs of a step write for each other, of one program. More of it is not kept. */
export const MOST_FOR_PROGRAMS = 20 * 1024 * 1024

/** A file of the case as it lies in the folder. */
export interface CaseFileInFolder {
  /** It stays in the system of this name (STP-7), so it is not in the folder, and `digest` is empty. */
  staysIn?: string
  id: string
  name: string
  bytes: number
  digest: string
  /** Somebody made it up for a try or a test, and only its text is there. */
  isTold: boolean
}

/** What a program gave, before anything of it is kept. */
export interface Ran extends RanCode {
  program: string
  /** What lay in the folder when it began. */
  folder: readonly FolderFile[]
}

/** What became of one file of a program. */
export type Written = Pick<FolderFile, 'name' | 'bytes' | 'digest'> & {
  /** Null: it is not kept, and `note` says why. */
  from: Extract<FolderPlace, { kind: 'case' | 'program' }> | null
  made: Extract<Made, { kind: 'made' }> | null
  note: string | null
}

export interface KeptRun {
  /** The number of the observation. */
  receipt: string
  written: Written[]
}

/** The answer of an observation of a program. The bytes of a file stand in it only when it is no file of the case. */
export interface CalculationAnswer {
  program: string
  folder: FolderFile[]
  exit: number | null
  output: string
  errors: string
  files: Array<Pick<FolderFile, 'name' | 'bytes' | 'digest'> & { file: string | null; content: string | null }>
}

export interface Calculations {
  readonly desk: CodeDesk
  /** Those of the files that this case has, in the order of `ids`. */
  filesOf(scope: RunScope, ids: readonly string[]): Promise<CaseFileInFolder[]>
  /**
   * The bytes of a folder. Throws `FolderFileLost`.
   *
   * - Repeat and restart: the same bytes.
   */
  open(scope: RunScope, folder: readonly FolderFile[]): Promise<BoxFile[]>
  /**
   * Keeps what a program gave: its files for people as files of the case, and everything together as an observation.
   *
   * - Repeat: the same is kept once.
   * - Restart: the program runs again. What it gives then counts; a file of the first time with the same name is replaced.
   */
  keep(by: MadeBy, ran: Ran): Promise<KeptRun>
}

/** What came out when a person let a program run once more. `isSame`: as it was in the run. */
export type RunAgain =
  | { kind: 'ran'; isSame: boolean; output: { text: string; isSame: boolean }; errors: { text: string; isSame: boolean }; exit: number | null; /** The words when it was broken off. */ brokeOff: string | null; files: Array<{ name: string; bytes: number; is: 'same' | 'other' | 'new' | 'missing' }>; tookMs: number }
  | { kind: 'not_now'; why: 'stopped' | 'busy' | 'away' }
  /** `gone`: what it was given, or what it gave, is not kept any more. */
  | { kind: 'gone' }
  | { kind: 'refused'; message: string }

/** A program that a person lets run once more. */
export interface AgainCall {
  scope: RunScope
  workflowId: string
  agentId: string
  /** The number under which the program was kept (`code.kept`). */
  receipt: string
  /** Those that it had. */
  limits: Partial<BoxLimits>
}

export class StoredCalculations implements Calculations {
  private readonly made: MadeFiles
  private readonly parts: FileParts

  constructor(
    private readonly deps: { desk: CodeDesk; store: Store; keys: RuntimeKeys; clock: Pick<Clock, 'now'>; files: Pick<Files, 'lookAt'>; observations: Pick<Observations, 'keep' | 'answers'> },
  ) {
    this.made = new MadeFiles(deps)
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  get desk(): CodeDesk {
    return this.deps.desk
  }

  async filesOf({ areaId, caseId }: RunScope, ids: readonly string[]): Promise<CaseFileInFolder[]> {
    if (ids.length === 0) return []
    const found = await this.deps.store.inArea(areaId, async (tx) => {
      const files: Array<[string, FileFound | null]> = []
      for (const id of ids) {
        const file = await fileOfCase(tx, caseId, id)
        files.push([id, file && toRead(file)])
      }
      return files
    }, 'calculations.files')
    return found.flatMap(([id, file]) => {
      const row = file && (file.ofRun ?? file.ofAnswer)
      const link = file?.ofRun?.link
      if (row && link?.stays) return [{ id, name: row.name, bytes: row.size, digest: '', isTold: false, staysIn: link.title }]
      // a program that an agent wrote prints what it likes, and the agent reads that
      return row && row.digest !== null && !(file.ofRun && isHiddenFromAgents(file.ofRun)) ? [{ id, name: row.name, bytes: row.size, digest: row.digest, isTold: row.told !== null }] : []
    })
  }

  async open(scope: RunScope, folder: readonly FolderFile[]): Promise<BoxFile[]> {
    const { store, observations } = this.deps
    const { areaId, caseId } = scope
    const ofOthers = [...new Set(folder.flatMap(({ from }) => (from.kind === 'answer' || from.kind === 'program' ? [from.id] : [])))]
    const answers = new Map((await observations.answers(scope, ofOthers)).map((answer, index) => [ofOthers[index]!, answer]))
    const files: BoxFile[] = []
    for (const { name, digest, from } of folder) {
      const bytes = await this.bytesAt(from, name, answers, async (id) => {
        const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'calculations.open')
        // somebody may have opened it since, and a folder has the one with which it began
        return found && bytesOf(this.parts, store, areaId, found.ofRun?.digest === digest ? found : toRead(found))
      })
      if (bytes === null || sha256(bytes) !== digest) throw new FolderFileLost(`The file "${name}" is not here any more, so the program cannot work with it.`)
      files.push({ name, bytes })
    }
    return files
  }

  /** The same program with the same files, beside the run: neither the run nor its record changes. */
  async again({ scope, workflowId, agentId, receipt, limits }: AgainCall, signal: AbortSignal): Promise<RunAgain> {
    const [kept] = await this.deps.observations.answers(scope, [receipt])
    if (!kept || kept.tool.kind !== 'code' || kept.tool.id !== CALCULATE.id) return { kind: 'gone' }
    const before = kept.output as unknown as CalculationAnswer
    let files: BoxFile[]
    let known: Awaited<ReturnType<typeof withReadable>>
    try {
      files = await this.open(scope, before.folder)
      known = await withReadable(this.desk.options.content, scope, { program: before.program, folder: before.folder, files })
    } catch (error) {
      if (error instanceof FolderFileLost) return { kind: 'gone' }
      throw error
    }
    const answer = await runAside(this.desk, { scope, workflowId, agentId, key: `${receipt}/again`, writtenBy: 'agent', language: 'python', program: before.program, files, ...(known.holds && { known: async () => known }), limits, takesLess: true }, signal)
    if (answer.kind === 'not_now') return answer
    if (answer.kind === 'refused' || answer.kind === 'lost') return { kind: 'refused', message: answer.message }
    const now = answer.kind === 'ended' ? answer.files : []
    const digestOf = new Map(before.files.map(({ name, digest }) => [name, digest]))
    const compared = [
      ...now.map(({ name, bytes, digest }) => ({ name, bytes, is: !digestOf.has(name) ? ('new' as const) : digestOf.get(name) === digest ? ('same' as const) : ('other' as const) })),
      ...before.files.filter(({ name }) => !now.some((file) => file.name === name)).map(({ name, bytes }) => ({ name, bytes, is: 'missing' as const })),
    ]
    const [output, errors] = [{ text: answer.output, isSame: answer.output === before.output }, { text: answer.errors, isSame: answer.errors === before.errors }]
    const exit = answer.kind === 'ended' ? answer.exit : null
    return {
      kind: 'ran', isSame: output.isSame && errors.isSame && exit === before.exit && compared.every(({ is }) => is === 'same'), output, errors, exit, files: compared, tookMs: answer.times.tookMs,
      brokeOff: answer.kind === 'broke_off' ? problemOf(answer)!.message : null,
    }
  }

  private async bytesAt(from: FolderPlace, name: string, answers: ReadonlyMap<string, { output: Json } | null>, ofCase: (id: string) => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
    switch (from.kind) {
      case 'input':
        return bytesOfValue(from.value)
      case 'case':
        return ofCase(from.id)
      case 'answer': {
        const answer = answers.get(from.id)
        return answer ? bytesOfValue(answer.output) : null
      }
      case 'program': {
        const { files } = (answers.get(from.id)?.output ?? { files: [] }) as unknown as Pick<CalculationAnswer, 'files'>
        const content = files.find((file) => file.name === name)?.content ?? null
        return content === null ? null : new Uint8Array(Buffer.from(content, 'base64'))
      }
    }
  }

  async keep(by: MadeBy, { program, folder, exit, output, errors, files }: Ran): Promise<KeptRun> {
    const { observations, clock } = this.deps
    const { scope, requestKey } = by
    const kept: Array<Omit<Written, 'from'> & { isForPrograms: boolean; content: string | null }> = []
    let room = MOST_FOR_PROGRAMS
    for (const file of files) {
      const about = { name: file.name, bytes: file.bytes.length, digest: sha256(file.bytes) }
      const made: Made = file.name.startsWith(ONLY_FOR_PROGRAMS) ? { kind: 'not_for_people' } : await this.made.add(by, file)
      if (made.kind === 'made') {
        kept.push({ ...about, made, note: null, isForPrograms: false, content: null })
        continue
      }
      const fits = about.bytes <= room
      if (fits) room -= about.bytes
      const notes = [...(made.kind === 'not_made' ? [`${made.why}, so no person gets it`] : []), ...(fits ? [] : [`is too large to be kept for your next programs, which get ${MOST_FOR_PROGRAMS / 1024 / 1024} MB from one program at most`])]
      kept.push({ ...about, made: null, note: notes.length > 0 ? notes.join('; it ') : null, isForPrograms: fits, content: fits ? Buffer.from(file.bytes).toString('base64') : null })
    }
    const answer: CalculationAnswer = {
      program, folder: [...folder], exit, output, errors,
      files: kept.map(({ name, bytes, digest, made, content }) => ({ name, bytes, digest, file: made?.id ?? null, content })),
    }
    const receipt = idFrom('obs', [scope.areaId, scope.runId, requestKey, sha256(new TextEncoder().encode(JSON.stringify(answer)))])
    await observations.keep({ observationId: receipt, scope, tool: CALCULATE, input: {}, forPerson: null, at: clock.now().toISOString(), version: null, output: answer as unknown as Json })
    return { receipt, written: kept.map(({ isForPrograms, content: _, ...file }) => ({ ...file, from: file.made ? { kind: 'case', id: file.made.id } : isForPrograms ? { kind: 'program', id: receipt } : null })) }
  }
}
