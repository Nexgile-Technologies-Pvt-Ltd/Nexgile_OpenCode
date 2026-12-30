/** What a base needs its owner for: a new version waits, or the approval by which agents decide ends. One email says it, once. */
import { randomUUIDv7 } from 'bun'
import { dayAfter, dayOf, END_NOTICE_DAYS } from '../ledger/index.ts'
import { missedBy, peopleNamed } from '../people/index.ts'
import { addNotices, type AreaTx, type BaseNeed, type BaseRow, getArea, getVersion, listBases, listWorse, noteBaseTold, settleTroubles, type VersionRow } from '../store/index.ts'

/** `inUse`: the version that answers. `day`: in the time zone of the area. Pure. */
export function needOfBase({ needsApproval, latest, inUse }: Pick<BaseRow, 'needsApproval' | 'latest' | 'inUse'>, version: Pick<VersionRow, 'approvedUntil' | 'decidedAt'> | null, day: string, timeZone: string): BaseNeed | null {
  if (!needsApproval) return null
  if (latest > inUse) return 'waits'
  const until = version?.approvedUntil ?? null
  if (until === null) return null
  if (day > until) return 'over'
  const isNear = (from: string) => until <= dayAfter(from, END_NOTICE_DAYS)
  // whoever approved it for so few days knows when it ends
  return isNear(day) && !(version!.decidedAt && isNear(dayOf(version!.decidedAt, timeZone))) ? 'ends' : null
}

const NOBODY = 'bases.nobody'

/** While nobody has the role of an owner, the operators read it under Problems, and the owner hears it as soon as there is one. So does whoever follows an owner who heard it. */
export async function tellBaseOwners(tx: AreaTx, at: Date): Promise<void> {
  const { timeZone } = (await getArea(tx))!
  const day = dayOf(at, timeZone)
  const alone: Array<{ about: { base: string; owner: string }; message: string }> = []
  const bases = await listBases(tx)
  for (const base of bases.filter(({ needsApproval, told }) => needsApproval || told !== null)) {
    const need = needOfBase(base, await getVersion(tx, base.id, base.inUse), day, timeZone)
    if (need === null) {
      if (base.told !== null) await noteBaseTold(tx, base.id, null, null)
      continue
    }
    const people = await peopleNamed(tx, [base.owner])
    if (people.length === 0) {
      const what = need === 'waits' ? 'a new version waits' : need === 'over' ? 'no agent decides by it any more, because its approval is over' : 'its approval ends soon'
      alone.push({ about: { base: base.id, owner: base.owner }, message: `The knowledge base "${base.id}" needs its owner: ${what}. There is nobody here who is "${base.owner}". Give somebody this role, or give the base another owner.` })
    } else if (need !== base.told || (await missedBy(tx, people, [base.messageId])).size > 0) {
      const id = randomUUIDv7()
      await noteBaseTold(tx, base.id, need, id)
      await addNotices(tx, { about: 'base', id }, 'changed', people.map((one) => one.id), at)
    }
  }
  // of a search that got worse the owner hears from whoever has measured it (`measurer.ts`)
  const worse = await listWorse(tx, bases.map(({ id }) => id))
  for (const { id, owner } of bases) {
    if (!worse.has(id) || alone.some(({ about }) => about.base === id) || (await peopleNamed(tx, [owner])).length > 0) continue
    alone.push({ about: { base: id, owner }, message: `The knowledge base "${id}" needs its owner: since ${worse.get(id)!.isOfModel ? 'another model compares the meaning' : `its version ${worse.get(id)!.version}`}, fewer of its known questions find the right part. There is nobody here who is "${owner}". Give somebody this role, or give the base another owner.` })
  }
  await settleTroubles(tx, NOBODY, alone, at)
}
