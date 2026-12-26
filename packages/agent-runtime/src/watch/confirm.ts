/** The owner of an entry says that it is still right, although its source is not as it was (ONT-7). */
import { changesFor, nameOfChange, type Evidence } from '@nexgile/agent-ontology/evidence'
import type { Clock, Json } from '../contracts/index.ts'
import { namesOf } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { deleteFinding, type FindingRow, getEvidence, getPersonInArea, holdEntryStates, hurrySourceLook, listFindings, putEntryFacts, type SourceKind, type Store } from '../store/index.ts'
import { settleEntry } from './states.ts'

export type EntryAnswer =
  | 'confirmed'
  /** Nothing about this entry waits for its owner any more. */
  | 'not_there'
  /** The source has changed since the person read about it. */
  | 'changed_again'
  | 'not_owner'
  /** Its last day comes or is over: only a new version of the entry can say a later one. */
  | 'needs_version'

export interface Confirmation extends Pick<FindingRow, 'package' | 'entry' | 'kind' | 'source'> {
  /** `FindingRow.seen` of what the person has read. */
  seen: string
  personId: string
}

/**
 * From now on the entry is compared with its source as it is now. Who the person is and which roles they have is read here, so a role that
 * was taken this minute counts no more.
 */
export async function confirmEntry({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string, about: Confirmation): Promise<EntryAnswer> {
  return store.inArea(areaId, async (tx) => {
    await holdEntryStates(tx)
    const finding = (await listFindings(tx, { only: [about], kind: about.kind, source: about.source }))[0]
    // while the second look at a table is still to come, nobody has been asked anything
    if (!finding || finding.state === 'waiting') return 'not_there'
    const person = await getPersonInArea(tx, about.personId)
    if (!person?.active || !namesOf(person).includes(finding.owner)) return 'not_owner'
    if (finding.kind === 'dates') return 'needs_version'
    if (finding.seen !== about.seen) return 'changed_again'

    const at = clock.now()
    const evidence = (await getEvidence(tx, finding)) as unknown as Evidence
    const source = { kind: finding.kind as SourceKind, source: finding.source }
    // what is missing, or cannot be right by the words of the entry, is there at the next look too: the owner has accepted exactly that
    const accepted = changesFor(evidence.facts, evidence).map(nameOfChange)
    await putEntryFacts(tx, source, [{ package: finding.package, entry: finding.entry, digest: finding.digest, facts: evidence.facts as unknown as Json, accepted }], at)
    await deleteFinding(tx, finding)
    await settleEntry(tx, finding, at)
    await hurrySourceLook(tx, source, at)
    await addAreaEvent(tx, clock, { type: 'map.confirmed', v: 1, actor: { kind: 'person', id: person.id }, details: { package: finding.package, entry: finding.entry, ...source, changes: finding.changes.map(({ code, place }) => ({ code, place })) } })
    return 'confirmed'
  }, 'map.confirm')
}
