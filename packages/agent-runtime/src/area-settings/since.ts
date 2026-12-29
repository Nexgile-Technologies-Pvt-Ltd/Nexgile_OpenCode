/**
 * Since when a part of a setting has been as it is now, such as the price of a model (CNX-2, #2010). A change holds the whole value of its name, so its
 * date alone does not say it: whoever gives a model more time to think saves its price again. So the changes are read one after the other, and a part
 * keeps the date of the first one that had it for as long as each later one has it too. A change is never changed again: what was read once stays in
 * memory, and only new ones are read.
 */
import type { Json } from '../contracts/json.ts'
import type { SettingRow } from '../store/index.ts'

export interface PartSince {
  at: Date
  /** The id of the person who saved it. */
  by: string
  /** It came with the first change after the settings file. So it may stand in the file as well, and nobody has changed it. */
  isOfFirst: boolean
}

export interface ChangesToRead {
  changesAfter(areaId: string, startsWith: string, after: number): Promise<{ rows: SettingRow[]; last: number | null }>
  numberOf(areaId: string): number
}

type Parts = ReadonlyMap<string, PartSince>
interface Read {
  /** The number of the last change that was read. */
  last: number
  /** The newest change of the area at that moment, whatever its name. */
  number: number
  names: ReadonlyMap<string, Parts>
}
const NOTHING: Read = { last: 0, number: 0, names: new Map() }

export class PartsSince {
  private readonly areas = new Map<string, Promise<Read>>()

  /**
   * `partsOf`: the parts of a value, each as a text that is another one when the part is.
   * `keeps`: what a later change does not have any more stays too, before the parts of the newest one, and those that went last stand nearest to them.
   */
  constructor(private readonly parts: { changes: ChangesToRead; startsWith: string; partsOf(value: Json): string[]; keeps?: boolean }) {}

  /** By the name of the setting. A name that nobody has changed, or for which the file holds again, is not there. */
  async of(areaId: string): Promise<ReadonlyMap<string, Parts>> {
    // one after the other, so two who ask at once do not read the same
    const reading = (this.areas.get(areaId) ?? Promise.resolve(NOTHING)).catch(() => NOTHING).then((read) => this.readOn(areaId, read))
    this.areas.set(areaId, reading)
    return (await reading).names
  }

  private async readOn(areaId: string, before: Read): Promise<Read> {
    const { changes, startsWith, partsOf, keeps = false } = this.parts
    const number = changes.numberOf(areaId)
    if (number === before.number) return before
    // after a database came back from a backup its numbers begin again
    const from = number < before.number ? NOTHING : before
    const names = new Map(from.names)
    let { last } = from
    for (;;) {
      const page = await changes.changesAfter(areaId, startsWith, last)
      for (const { name, value, at, by } of page.rows) {
        const known = names.get(name)
        if (value === null && !keeps) names.delete(name)
        if (value === null) continue
        const parts = new Map(partsOf(value).map((part) => [part, known?.get(part) ?? { at, by, isOfFirst: known === undefined }]))
        names.set(name, keeps ? new Map([...[...(known ?? [])].filter(([part]) => !parts.has(part)), ...parts]) : parts)
      }
      if (page.last === null) return { last, number, names }
      last = page.last
    }
  }
}
