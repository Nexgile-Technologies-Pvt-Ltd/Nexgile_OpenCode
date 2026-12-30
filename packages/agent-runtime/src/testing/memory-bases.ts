/** Knowledge bases without a database, as the step `keep-in-knowledge` sees them (KNW-10): for the tests of the interpreter. Nobody reads a document here, and everybody has every right. */
import type { DurableEngine } from '../contracts/index.ts'
import { type BaseDesk, type BaseOfStep, baseSignal, type DeedInBase, type DoneInBase, type LookedUp, type PlaceOfStep } from '../knowledge-bases/from-runs.ts'

export interface MemoryDocument {
  title: string
  /** How often it was put there. */
  versions: number
  version: number
  /** Of a file, its name. */
  text: string
  fields: Readonly<Record<string, readonly string[]>>
}

interface Deed extends DoneInBase {
  place: PlaceOfStep
  waits: boolean
}

export interface MemoryBasesOptions {
  /** Before a step looks or changes something. It throws a `NotKept` for one that may not. */
  onAsked?: (place: PlaceOfStep) => void
  /** Whether new documents wait for `bring` or `refuse`. Left out: they answer at once. */
  waits?: (place: PlaceOfStep) => boolean
}

export class MemoryBases implements BaseDesk {
  /** By `<base>/<key>`. */
  readonly documents = new Map<string, MemoryDocument>()
  /** Every change that was done, in its order. */
  readonly changes: Array<{ base: string; put: string[]; remove: string[]; place: PlaceOfStep }> = []
  /** How it tells a run. `MemoryWorkflows` sets it. */
  engine: () => Pick<DurableEngine, 'signal'> = () => ({ signal: () => Promise.reject(new Error('No engine is there.')) })
  private readonly deeds = new Map<string, Deed>()
  private version = 0

  constructor(private readonly options: MemoryBasesOptions = {}) {}

  isForTests = (): Promise<boolean> => Promise.resolve(false)

  async look(place: PlaceOfStep, { base }: BaseOfStep, keys: readonly string[]): Promise<LookedUp[]> {
    this.options.onAsked?.(place)
    return keys.map((key): LookedUp => {
      const one = this.documents.get(`${base}/${key}`)
      return one ? { key, isThere: true, title: one.title, version: one.version, address: this.addressOf({ base, name: key, version: one.version }) } : { key, isThere: false }
    })
  }

  async change(place: PlaceOfStep, { base }: BaseOfStep, { put, remove, waits }: DeedInBase): Promise<DoneInBase> {
    const known = this.deeds.get(idOf(place))
    if (known) return asDone(known)
    this.options.onAsked?.(place)
    const version = ++this.version
    const documents: DoneInBase['documents'] = [
      ...put.map(({ key, title }) => ({ name: key, title, what: 'put' as const, wasThere: this.documents.has(`${base}/${key}`), address: this.addressOf({ base, name: key, version }) })),
      ...remove.map((key) => ({ name: key, title: null, what: 'remove' as const, wasThere: this.documents.has(`${base}/${key}`) })),
    ]
    for (const { key, title, content, fields } of put) {
      this.documents.set(`${base}/${key}`, { title, version, versions: (this.documents.get(`${base}/${key}`)?.versions ?? 0) + 1, text: 'text' in content ? content.text : content.name, fields })
    }
    for (const key of remove) this.documents.delete(`${base}/${key}`)
    this.changes.push({ base, put: put.map(({ key }) => key), remove: [...remove], place })
    const deed: Deed = { place, waits, documents, change: version, version, result: this.options.waits?.(place) ? null : 'answers' }
    this.deeds.set(idOf(place), deed)
    return asDone(deed)
  }

  whatBecame = (place: PlaceOfStep): Promise<DoneInBase | null> => {
    const deed = this.deeds.get(idOf(place))
    return Promise.resolve(deed ? asDone(deed) : null)
  }

  addressOf({ base, name, version }: { base: string; name: string; version: number }): string {
    return `memory:/${base}/${name}@${version}`
  }

  forget(place: PlaceOfStep): Promise<void> {
    const deed = this.deeds.get(idOf(place))
    if (deed) deed.waits = false
    return Promise.resolve()
  }

  /** One that waits is over: it answers now, or something else has become of it. False: nothing waits. */
  async bring(result: NonNullable<DoneInBase['result']> = 'answers', isIt: (place: PlaceOfStep) => boolean = () => true): Promise<boolean> {
    const deed = [...this.deeds.values()].find((one) => one.result === null && isIt(one.place))
    if (!deed) return false
    deed.result = result
    if (!deed.waits) return true
    deed.waits = false
    const { scope: { runId }, step } = deed.place
    // the run can be over by now, and then there is nobody to tell
    await this.engine().signal({ runId, name: baseSignal(step), signalId: `${baseSignal(step)}:${result}`, value: result }).catch(() => {})
    return true
  }
}

const idOf = ({ scope: { runId }, step }: PlaceOfStep): string => `${runId}/${step}`
const asDone = ({ documents, result, change, version }: Deed): DoneInBase => structuredClone({ documents, result, change, version })
