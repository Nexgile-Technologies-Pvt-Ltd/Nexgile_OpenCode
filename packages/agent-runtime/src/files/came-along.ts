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
import { type FileGiver, type FileRow, findCameFile, getFile, giveFilesToRun, type AreaTx, type Store, StoreError } from '../store/index.ts'
import { sha256 } from '../store/objects.ts'
import type { Files } from './files.ts'
import { kindsIn, mostOf, whyRefused } from './in-input.ts'
import { mostFor } from './rules.ts'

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
/** `field`: where it stands in the answer, for people. `types` and `maxBytes`: what the package takes there. */
interface FieldOfAnswer {
  field: string
  types?: readonly string[]
  maxBytes?: number | null
}
export type FileOfAnswer = CameAlong & FieldOfAnswer

const PATIENCE_MS = 5 * 60_000
const LOOK_MS = 5_000

export class StoredCameAlong {
  constructor(private readonly options: CameAlongOptions) {}

  mostIn(areaId: string): number {
    return this.options.files.mostOf(areaId, false)
  }

  /**
   * A file that is still on its way, part by part. It has a number of its own from now on, and belongs to nobody until `keep` gets this number: what
   * no answer names is deleted with the other files that nobody has begun with.
   */
  async take(areaId: string, connection: string, { name, mediaType }: Pick<CameAlong, 'name' | 'mediaType'>, bytes: AsyncIterable<Uint8Array>, allowed: number): Promise<CameAlong | { why: string }> {
    const { files } = this.options
    const most = Math.min(allowed, this.mostIn(areaId))
    const by: FileGiver = { kind: 'connection', id: connection }
    const begun = await files.begin({ areaId, by, name: name ?? 'file', type: mediaType ?? undefined, size: most })
    if (begun.kind === 'refused') return { why: begun.reason === 'too_many_files' ? `Too many files of "${connection}" are on their way.` : begun.message }
    const { id } = begun.file
    let isWhole = false
    try {
      const received = await files.receive({ areaId, id, by, from: 0, bytes, isEnd: true })
      isWhole = received.kind === 'received'
      if (received.kind === 'received') return { name, mediaType, taken: id }
      return { why: received.reason === 'more_than_said' ? `It has more than ${mostOf(most)}.` : received.message }
    } finally {
      if (!isWhole) await files.drop(areaId, id, by)
    }
  }

  /** For each file its number, or why nobody gets it. */
  async keep(scope: RunScope, from: CameFrom, files: readonly FileOfAnswer[], signal: AbortSignal): Promise<Array<{ id: string } | { why: string }>> {
    const until = this.options.clock.now().getTime() + (this.options.patienceMs ?? PATIENCE_MS)
    const kept: Array<{ id: string } | { why: string }> = []
    // one after the other: each lies whole in the memory
    for (const [at, file] of files.entries()) {
      kept.push('taken' in file ? await this.keepTaken(scope, from, file, until, signal) : await this.keepOne(scope, from, file, numberOf(scope, from.key, at, file.bytes), until, signal))
    }
    return kept
  }

  /** The same file that came once more has the number of the first time, so whoever looks again whether something has changed sees that nothing has. */
  private async keepTaken(scope: RunScope, from: CameFrom, { taken: id, ...to }: FileOfAnswer & { taken: string }, until: number, signal: AbortSignal): Promise<{ id: string } | { why: string }> {
    const { files, store } = this.options
    const { areaId, runId } = scope
    const by: FileGiver = { kind: 'connection', id: from.connection }
    const kept = await this.whenLooked(scope, from, id, to, until, signal, async () => {
      const file = await files.get(areaId, id, by)
      const earlier = file?.digest ? await store.inArea(areaId, (tx) => findCameFile(tx, { runId, connection: from.connection, field: to.field, name: file.name, digest: file.digest! }), 'files.came_before') : null
      return earlier !== null && earlier !== id ? earlier : null
    })
    if (kept === null) return { why: 'Its bytes are gone here.' }
    if (!('id' in kept) || kept.id !== id) await files.drop(areaId, id, by)
    return kept
  }

  private async keepOne(scope: RunScope, from: CameFrom, { name, mediaType, bytes, ...to }: FileOfAnswer & { bytes: Uint8Array }, id: string, until: number, signal: AbortSignal): Promise<{ id: string } | { why: string }> {
    const { files } = this.options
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
      const kept = await this.whenLooked(scope, from, id, to, until, signal)
      if (kept !== null) return kept
      // deleted meanwhile, or another program still takes it in
      await pause(this.options.clock, 1_000, signal)
    }
  }

  /** What became of a file whose bytes are here. `earlier`: asked right before it is given to the run. Null: it is not here as a whole. */
  private async whenLooked(scope: RunScope, from: CameFrom, id: string, { field, types, maxBytes }: FieldOfAnswer, until: number, signal: AbortSignal, earlier: () => Promise<string | null> = async () => null): Promise<{ id: string } | { why: string } | null> {
    const { files, clock } = this.options
    const { areaId } = scope
    const by: FileGiver = { kind: 'connection', id: from.connection }
    for (;;) {
      signal.throwIfAborted()
      let file = await files.get(areaId, id, by)
      if (file?.state === 'waiting') file = await files.whenLookedAt(areaId, file, LOOK_MS)
      if (file?.state === 'refused') return { why: whyRefused(file) }
      if (file?.state === 'ready') {
        const why = whyNotThere(file, types, maxBytes === undefined ? undefined : mostFor(maxBytes, this.mostIn(areaId)))
        if (why !== null) return { why }
        const before = await earlier()
        if (before !== null) return { id: before }
        if (await this.give(scope, from, id, field)) return { id }
        return { why: 'It belongs to another case.' }
      }
      if (clock.now().getTime() >= until) return { why: 'Nobody could look into it in time. An operator sees why under "Troubles".' }
      if (file?.state !== 'waiting') return null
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

/** What a field of the package says of the files that it takes holds for one that comes from a system too. */
function whyNotThere({ type, size }: Pick<FileRow, 'type' | 'size'>, types: readonly string[] | undefined, most = Infinity): string | null {
  if (!takesType(null, type)) return 'It holds a program, and none is taken here.'
  if (size > most) return `It is larger than ${mostOf(most)}.`
  return takesType(types, type) ? null : `By its content it is "${type}". Only these are taken here: ${kindsIn(types!)}.`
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
