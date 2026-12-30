/**
 * Which fields the records of a system have in one company, kept for a day: an administrator over there changes them seldom, and every change and
 * every search needs them. One account can see other fields than another one, so each has its own.
 */
import { noKind, type FieldReaders, type PrepareParts, type KindName, type RecordKind } from '@nexgile/agent-connectors/run'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import type { ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'

const KEEP_MS = 24 * 60 * 60_000
/** A field that is not there can be new. For one that nobody ever makes, nobody is asked again and again. */
const AGAIN_MS = 60_000
const MOST = 500

type Asker = Pick<ToolCall, 'areaId' | 'connection' | 'forPerson'>
interface Kept {
  at: number
  found: Promise<RecordKind | null>
}

export class CompanyFields {
  private readonly kept = new Map<string, Kept>()

  constructor(
    private readonly readers: FieldReaders,
    private readonly now: () => Date,
  ) {}

  /** `names`: those that somebody needs. `anew`: for whoever has changed them just now. A `BadInput` when there is no such kind. */
  async of(app: AppDescription, { areaId, connection, forPerson }: Asker, kind: string, there: Pick<PrepareParts, 'ask' | 'settings'>, names: readonly string[] | 'anew' = []): Promise<RecordKind> {
    const key = JSON.stringify([areaId, connection, forPerson, app.id, kind])
    const kept = this.kept.get(key)
    const age = kept ? this.now().getTime() - kept.at : Infinity
    if (kept && names !== 'anew' && age < KEEP_MS) {
      const found = await kept.found
      const isWhole = found !== null && names.every((name) => found.fields.some((one) => one.name === name))
      if (isWhole || age < AGAIN_MS) return found ?? nothing(app, kind)
    }
    const found = this.readerOf(app).of(kind, there)
    const mine: Kept = { at: this.now().getTime(), found }
    this.kept.delete(key)
    this.kept.set(key, mine)
    if (this.kept.size > MOST) this.kept.delete(this.kept.keys().next().value!)
    try {
      return (await found) ?? nothing(app, kind)
    } catch (error) {
      // the next one asks for itself
      if (this.kept.get(key) === mine) this.kept.delete(key)
      throw error
    }
  }

  /**
   * Forgets what is older than a minute, and says whether there was something. For a call that was refused: since then, an administrator over there may
   * have hidden a field, or added a choice.
   */
  forgetOld({ areaId, connection, forPerson }: Asker): boolean {
    const [whose, old] = [`${JSON.stringify([areaId, connection, forPerson]).slice(0, -1)},`, this.now().getTime() - AGAIN_MS]
    const found = [...this.kept].filter(([key, { at }]) => key.startsWith(whose) && at <= old)
    for (const [key] of found) this.kept.delete(key)
    return found.length > 0
  }

  async kinds(app: AppDescription, there: Pick<PrepareParts, 'ask' | 'settings'>): Promise<KindName[]> {
    const listed = app.fields_of?.kinds
    if (listed) return Object.entries(listed).map(([kind, { en }]) => ({ kind, title: en }))
    return (await this.readerOf(app).kinds?.(there)) ?? []
  }

  private readerOf(app: AppDescription) {
    if (!Object.hasOwn(this.readers, app.id)) throw new CallFailure('not_sent', 'no_action', `This version of the Runtime cannot read the fields of ${app.name}.`)
    return this.readers[app.id]!
  }
}

const nothing = (app: AppDescription, kind: string): never => {
  throw noKind(app.name, kind)
}
