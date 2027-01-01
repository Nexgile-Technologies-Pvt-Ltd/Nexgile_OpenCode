/** Whether a number has months (#2462): each sum in it has a day, and all of them begin by the same clock. */
import type { PackageNumber } from '../../schema/numbers.ts'
import type { FieldAt } from './number.ts'
import type { MapForReach } from './reach.ts'

const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)

/**
 * Null: it has. A letter of 23:30 by the clock of London is one of the next month in Berlin. So two sums are put side by side by months only when both say by which clock a day begins, and it is the
 * same one. A column with days alone has no clock: it is the day that somebody wrote down. A single sum has the clock of its table, as ever.
 */
export function whyNoDays(map: MapForReach & { numbers: Readonly<Record<string, Pick<PackageNumber, 'title'>>> }, parts: readonly { number: string; day: FieldAt | null }[]): string | null {
  const without = parts.find(({ day }) => day === null)
  if (without) return `Nobody has said on which day a row of "${own(map.numbers, without.number)?.title ?? without.number}" counts, so there are no months of it. Write "day" into its file.`
  const days = [...new Map(parts.map(({ day }) => [`${day!.object}\n${day!.field}`, day!])).values()]
  if (days.length < 2) return null
  const times = days.flatMap(({ object: id, field }) => {
    const object = own(map.objects, id)
    const schema = object && own(object.fields, field)
    return object && schema?.type === 'string' && schema.format === 'date-time' ? [{ id, title: object.title, zone: object.questions?.time_zone }] : []
  })
  const silent = times.find(({ zone }) => zone === undefined)
  if (silent) return `"${silent.title}" has times, and nobody has said by which clock a day begins there. So its months are not the ones of the other sums in this number. Write "time_zone" under "questions" of ontology/objects/${silent.id}.yaml.`
  const [first] = times
  const other = times.find(({ zone }) => zone !== first!.zone)
  return other ? `A day of "${first!.title}" begins by the clock of ${first!.zone}, and one of "${other.title}" by the clock of ${other.zone}. So their months are not the same time. Write the same "time_zone" into both of their files.` : null
}
