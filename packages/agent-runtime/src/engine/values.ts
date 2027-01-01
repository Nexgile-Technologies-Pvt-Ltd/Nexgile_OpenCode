/**
 * Values that are too large for the engine's tables: inputs, results of steps, signals. They lie in the object store of the
 * Runtime, in a folder of the engine, and the engine keeps their digest.
 */
import { AtOnce } from '../clock/index.ts'
import type { Json } from '../contracts/index.ts'
import { sha256, StoreError, type ObjectStore } from '../store/index.ts'
import { LARGE_BYTES } from './large.ts'
import type { Patiently } from './outage.ts'

/** A value, or where it lies. */
export type KeptValue = { v: Json } | { digest: string; size: number }

/** How many bytes a value has, written as JSON. */
export const sizeOf = (kept: KeptValue): number => ('v' in kept ? JSON.stringify(kept.v).length : kept.size)

/** No id of an area begins with an underscore, so an area and a run of the engine never share a folder. */
const folderOf = (runId: string): string => `_engine/${/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/.test(runId) ? runId : `sha256-${sha256(runId)}`}`
/** Where the bytes of a value of a run lie. */
export const objectOf = (runId: string, digest: string): string => `${folderOf(runId)}/${digest}`

/** After a restart, many runs load what they had at the same moment. */
const loads = new AtOnce(3)

export class Values {
  constructor(
    private readonly objects: ObjectStore,
    private readonly inlineBytes: number,
    private readonly patiently: Patiently,
  ) {}

  async keep(runId: string, value: Json): Promise<KeptValue> {
    const text = JSON.stringify(value)
    // No text needs less than a byte for a character
    if (text.length <= this.inlineBytes && Buffer.byteLength(text) <= this.inlineBytes) return { v: value }
    const bytes = new TextEncoder().encode(text)
    const digest = sha256(bytes)
    await this.patiently(() => this.objects.put(objectOf(runId, digest), bytes))
    return { digest, size: bytes.length }
  }

  async load(runId: string, kept: KeptValue): Promise<Json> {
    if ('v' in kept) return kept.v
    const end = kept.size >= LARGE_BYTES ? await loads.turn() : () => {}
    try {
      const bytes = await this.patiently(() => this.objects.get(objectOf(runId, kept.digest)))
      if (bytes === null) throw new StoreError('value_lost', `The object store has no bytes for the value ${kept.digest} of the run ${runId}.`)
      if (bytes.length !== kept.size || sha256(bytes) !== kept.digest) throw new StoreError('value_lost', `The bytes of the value ${kept.digest} of the run ${runId} were changed in the object store.`)
      return JSON.parse(new TextDecoder().decode(bytes)) as Json
    } finally {
      end()
    }
  }

  /** Deletes what a run kept here. */
  forget(runId: string): Promise<number> {
    return forgetValuesOfRun(this.objects, runId)
  }
}

/** The same without the engine: for a command that deletes a whole area. */
export const forgetValuesOfRun = (objects: Pick<ObjectStore, 'deleteUnder'>, runId: string): Promise<number> => objects.deleteUnder(`${folderOf(runId)}/`)
