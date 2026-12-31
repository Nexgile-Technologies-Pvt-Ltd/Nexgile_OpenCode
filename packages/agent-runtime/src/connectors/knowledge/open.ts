/** A knowledge base, or several that are searched as one, as the work of a run may see them: with the version that answers it. */
import type { Clock, FoundDocument, LeftOut } from '../../contracts/index.ts'
import { settingsOutside } from '../../knowledge-bases/allowed.ts'
import { approvedOn } from '../../knowledge-bases/approval.ts'
import { addressOfPart } from '../../knowledge-bases/part-address.ts'
import { type Asker, isOpenTo, NO_READER, readerOf, rightsOf } from '../../knowledge-bases/rights.ts'
import { dayOf } from '../../ledger/index.ts'
import { personIn } from '../../people/testers.ts'
import type { OutsideIndex, OutsideOfBases } from '../../search/index.ts'
import {
  type AreaTx, type BaseRow, type FoundDocumentRow, getArea, getVersion, ownVersionsOf, type SearchSettings, startOfWork, type StartOfWork, type Store, versionsAt, type VersionRow,
} from '../../store/index.ts'
import type { AboutRow } from '../from-index.ts'
import { CallFailure } from '../failure.ts'
import { numberOfDocument } from './account.ts'

export interface Open {
  base: BaseRow
  /** The company has this index already, and the documents of the base stand there. */
  index: OutsideIndex | null
  /** How it is searched. Null: from before there were settings. */
  settings: SearchSettings | null
  /** Null: no version has ever answered, or the documents stand in an index of the company. */
  version: VersionRow | null
  reader: readonly string[]
  /** The day, in the time zone of the area. */
  day: string
  timeZone: string
}
export type Asking = { areaId: string; forPerson: string | null; from?: { runId: string } }

/** All of a work searches in the version that answered when it began, or in the one that has what the work itself has put into the base (KNW-10). */
async function versionsOf(tx: AreaTx, bases: readonly string[], work: StartOfWork): Promise<Map<string, VersionRow>> {
  const [versions, own] = [await versionsAt(tx, bases, work.startedAt), await ownVersionsOf(tx, bases, work.id)]
  for (const [base, number] of own) {
    if (number <= (versions.get(base)?.number ?? 0)) continue
    const version = await getVersion(tx, base, number)
    if (version) versions.set(base, version)
  }
  return versions
}

export interface OpenParts {
  store: Store
  clock: Pick<Clock, 'now'>
  outside?: Pick<OutsideOfBases, 'of'>
}
/** Those of `basesIn` in which this work may search. None is there, and none is for this work: the same refusal. */
export function openBases({ store, clock, outside }: OpenParts, { areaId, forPerson, from }: Asking, basesIn: (tx: AreaTx) => Promise<BaseRow[]>, none: string): Promise<Open[]> {
  return store.inArea(areaId, async (tx) => {
    const [rows, work, person] = [await basesIn(tx), from ? await startOfWork(tx, from.runId) : null, forPerson === null ? null : await personIn(tx, forPerson)]
    const asker: Asker | null = person?.active ? { kind: 'person', id: person.id, roles: new Set(person.roles) } : null
    const open = work === null ? [] : rows.filter((base) => isOpenTo(base, work.package) && (forPerson === null || (asker !== null && rightsOf(base, asker).search)))
    if (work === null || open.length === 0) throw new CallFailure('refused', 'no_base', none)
    const indexes = new Map(open.map(({ id }) => [id, outside?.of(areaId, id) ?? null]))
    const versions = await versionsOf(tx, open.flatMap(({ id }) => (indexes.get(id) ? [] : [id])), work)
    const { timeZone } = (await getArea(tx))!
    const [reader, day] = [asker ? readerOf(asker) : NO_READER, dayOf(clock.now(), timeZone)]
    const bases: Open[] = []
    for (const base of open) {
      const [index, version] = [indexes.get(base.id) ?? null, versions.get(base.id) ?? null]
      bases.push({ base, index, version, settings: index ? await settingsOutside(tx, base) : (version?.settings ?? null), reader, day, timeZone })
    }
    return bases
  }, 'bases.open')
}

/** Where a person reads a document of a base in a version. */
export type AddressOf = (place: { areaId: string; base: string; name: string; version: number }) => string
export const aboutOf = (addressOf: AddressOf, areaId: string, { base, version }: Open) => ({ name, about }: Pick<FoundDocumentRow, 'name' | 'about'>): AboutRow => ({
  page: numberOfDocument(base.id, name), version: String(about.version), changedAt: (about.changedAt ?? null) as string | null, notes: about.notes as string[],
  ...(about.address === null || about.address === undefined ? { address: addressOf({ areaId, base: base.id, name, version: version?.number ?? 0 }) } : { address: about.address as string, addressAt: (place) => addressOfPart(about, place)! }),
})

/** What the owner of the base has said about this version, when that still holds. */
export function approvedOf({ base, version, day }: Open): FoundDocument['approved'] {
  const until = approvedOn(base, version, day)
  return until === null ? undefined : { owner: base.owner, until }
}
export const whyNotApproved = ({ base, version }: Open): LeftOut => (base.needsApproval && version !== null && version.approvedUntil !== null ? 'not_now' : 'not_approved')

/** `title`: of a source. Whoever hears this could read them there an hour ago. */
export const notAsked = (title: string): string => `Nobody could say now who may read some documents of "${title}", so they are left out. Say that something can be missing.`
