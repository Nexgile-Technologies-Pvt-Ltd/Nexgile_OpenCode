/**
 * Files that come with the answer of a system, such as an agent of another platform (OPN-3). Each comes in as every other file does: somebody looks
 * into it, and only then it belongs to the run. Its number takes its place in the answer.
 *
 * - Repeat: the same answer of the same call gives the same numbers, and nothing is kept twice.
 * - Restart: as a repeat. What had come in until then is used.
 * - The program for viruses is away: the call waits some minutes for it. After that the file is left out: an answer is not held for days.
 */
import { takesType } from '@nexgile/agent-spec/file-kinds'
import { pause } from '../clock/index.ts'
import type { CameAlong, Clock, RunEvent, RunScope } from '../contracts/index.ts'
import { type FileGiver, type FileRow, getFile, giveFilesToRun, type AreaTx, type Store, StoreError } from '../store/index.ts'
import { sha256 } from '../store/objects.ts'
import type { Files } from './files.ts'
import { whyRefused } from './in-input.ts'

export interface CameAlongOptions {
  store: Store
  files: Files
  clock: Clock
  record: { appendIn(tx: AreaTx, entry: { scope: RunScope; eventKey: string; actor: { kind: 'system' }; event: RunEvent }): Promise<unknown> }
  /** So long somebody looks at the files of one answer. */
  patienceMs?: number
}

/** `key`: names the call and its answer. */
export interface CameFrom {
  key: string
  requestKey: string
  connection: string
}
/** `field`: where it stands in the answer, for people. */
export type FileOfAnswer = CameAlong & { field: string }

const PATIENCE_MS = 5 * 60_000
const LOOK_MS = 5_000

export class StoredCameAlong {
  constructor(private readonly options: CameAlongOptions) {}

  /** For each file its number, or why nobody gets it. */
  async keep(scope: RunScope, from: CameFrom, files: readonly FileOfAnswer[], signal: AbortSignal): Promise<Array<{ id: string } | { why: string }>> {
    const until = this.options.clock.now().getTime() + (this.options.patienceMs ?? PATIENCE_MS)
    const kept: Array<{ id: string } | { why: string }> = []
    // one after the other: each lies whole in the memory
    for (const [at, file] of files.entries()) kept.push(await this.keepOne(scope, from, file, numberOf(scope, from.key, at, file.bytes), until, signal))
    return kept
  }

  private async keepOne(scope: RunScope, from: CameFrom, { name, mediaType, bytes, field }: FileOfAnswer, id: string, until: number, signal: AbortSignal): Promise<{ id: string } | { why: string }> {
    const { files, clock } = this.options
    const { areaId } = scope
    const by: FileGiver = { kind: 'connection', id: from.connection }
    for (;;) {
      signal.throwIfAborted()
      let file = await files.get(areaId, id, by)
      if (file === null) {
        const begun = await files.begin({ areaId, by, name: name ?? 'file', type: mediaType ?? undefined, size: bytes.length }, id).catch(whenThere)
        // another program has begun with the same file in this moment: this one goes on with what is there now
        if (begun === null) continue
        if (begun.kind === 'refused') return { why: begun.reason === 'too_many_files' ? `Too many files of "${from.connection}" are on their way.` : begun.message }
        file = begun.file
      }
      // when another program takes the same bytes in at this moment, the next round sees what became of it
      if (file.state === 'coming') await files.receive({ areaId, id, by, from: file.received, bytes: rest(bytes, file.received) })
      file = await files.get(areaId, id, by)
      if (file?.state === 'waiting') file = await files.whenLookedAt(areaId, file, LOOK_MS)
      if (file?.state === 'refused') return { why: whyRefused(file) }
      if (file?.state === 'ready') {
        if (!takesType(null, file.type)) return { why: 'It holds a program, and none is taken here.' }
        if (await this.give(scope, from, id, field)) return { id }
        return { why: 'It belongs to another case.' }
      }
      if (clock.now().getTime() >= until) return { why: 'Nobody could look into it in time. An operator sees why under "Troubles".' }
      await pause(clock, 1_000, signal)
    }
  }

  private give(scope: RunScope, { requestKey, connection }: CameFrom, id: string, field: string): Promise<boolean> {
    const { store, record } = this.options
    const { areaId, runId, caseId } = scope
    return store.inArea(areaId, async (tx) => {
      const isNew = await giveFilesToRun(tx, [{ id, field }], { runId, caseId })
      const file = await getFile(tx, id)
      if (file?.runId !== runId) return false
      if (isNew) await record.appendIn(tx, { scope, eventKey: `file.came:${id}`, actor: { kind: 'system' }, event: eventOfCame(file, { requestKey, connection }) })
      return true
    }, 'files.came_along')
  }
}

function whenThere(error: unknown): null {
  if (error instanceof StoreError && error.rule === 'files_pkey') return null
  throw error
}

const eventOfCame = ({ id, field, name, type, size, digest, lookedBy }: FileRow, from: Pick<CameFrom, 'requestKey' | 'connection'>): RunEvent => ({ type: 'file.came', v: 1, ...from, file: id, field: field!, name, mediaType: type, size, digest: digest!, lookedBy })

/** In the form of every number of a file: the same answer of the same call always gets the same ones. */
function numberOf({ areaId, runId }: RunScope, key: string, at: number, bytes: Uint8Array): string {
  const hex = sha256(new TextEncoder().encode(JSON.stringify([areaId, runId, key, at, sha256(bytes)])))
  return `file-${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
async function* rest(bytes: Uint8Array, from: number): AsyncGenerator<Uint8Array> {
  yield bytes.subarray(from)
}
