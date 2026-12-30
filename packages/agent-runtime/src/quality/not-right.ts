/** An answer out of tables was wrong: whoever answers for the meaning of its numbers and tables hears of it (DAT-6, docs/agents/questions.md, "Was that right?"). */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { missedOf, namesOf, peopleNamed, whoOf } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { addNotices, addTrouble, type AreaTx, type AskedEntry, getPersonInArea, listEventsOfFamily, listNotRightTold, putNotRight, setNotRightSeen, type Store, tellNotRightIn, type Told, type WrongAnswer } from '../store/index.ts'

export interface Releases { load(areaId: string, digest: string): Promise<AgentPackage | null> }

/** The numbers and tables of the business map that the queries of a run named, with their owners as the release of the run has them. */
export async function askedIn(store: Store, releases: Releases, areaId: string, runId: string): Promise<AskedEntry[]> {
  const { events } = await store.inArea(areaId, (tx) => listEventsOfFamily(tx, runId, ['database.asked']), 'quality.asked')
  const found = new Map<string, AskedEntry>()
  for (const { releaseDigest, details } of events) {
    const pkg = releaseDigest === null || details === undefined ? null : await releases.load(areaId, releaseDigest)
    if (!pkg) continue
    const { numbers, tables } = (await store.load(areaId, details!)) as unknown as { numbers: string[]; tables: string[] }
    for (const [kind, ids, all] of [['number', numbers, pkg.numbers], ['object', tables, pkg.objects]] as const) {
      for (const id of ids) {
        if (!Object.hasOwn(all, id)) continue
        const { title, owner } = all[id]!
        const entry = { package: pkg.manifest.name, entry: `${kind}/${id}`, title, owner: whoOf(owner) }
        found.set(`${entry.package} ${entry.entry}`, entry)
      }
    }
  }
  return [...found.values()]
}

/** Keeps it with the mark of the person, and writes one email to each owner who has nothing to look at yet for the same entry. */
export async function tellNotRight(tx: AreaTx, about: { runId: string; personId: string; wrong: WrongAnswer; entries: readonly AskedEntry[]; at: Date }): Promise<void> {
  for (const { owner, messageId } of await putNotRight(tx, about)) {
    const people = await peopleNamed(tx, [owner])
    if (people.length === 0) await tellNobody(tx, owner, [{ owner, messageId }], about.at)
    // who said it knows it
    else await addNotices(tx, { about: 'map', id: messageId }, 'not_right', people.map(({ id }) => id).filter((id) => id !== about.personId), about.at)
  }
}

/** Once a minute: who answers for an entry since its owner left, or since nobody did, hears what still waits. */
export async function tellNotRightAgain(tx: AreaTx, at: Date): Promise<void> {
  for (const { owner, people, missed } of await missedOf(tx, await listNotRightTold(tx))) {
    if (people.length === 0) {
      await tellNobody(tx, owner, missed, at)
      continue
    }
    const id = Bun.randomUUIDv7()
    await tellNotRightIn(tx, missed, id)
    await addNotices(tx, { about: 'map', id }, 'not_right', people.map((one) => one.id), at)
  }
}

async function tellNobody(tx: AreaTx, owner: string, told: readonly Told[], at: Date): Promise<void> {
  await tellNotRightIn(tx, told, null)
  await addTrouble(tx, { code: 'map.nobody', about: { owner }, message: `Entries of the business map need their owner, and there is nobody here who is "${owner}". Give somebody the role, or have another owner written into the entries.`, at })
}

export type SeenAnswer = 'seen' | 'not_owner' | 'not_there'

/** The owner has looked at what people said about answers with this entry. What came after `upTo` stays. */
export async function sawNotRight({ store, clock }: { store: Store; clock: Pick<Clock, 'now'> }, areaId: string, about: { package: string; entry: string; upTo: Date; personId: string }): Promise<SeenAnswer> {
  return store.inArea(areaId, async (tx) => {
    const person = await getPersonInArea(tx, about.personId)
    if (!person?.active) return 'not_owner'
    const at = clock.now()
    const count = await setNotRightSeen(tx, { ...about, owners: namesOf(person), at })
    if (count === 0) return 'not_there'
    await addAreaEvent(tx, clock, { type: 'map.answers_seen', v: 1, actor: { kind: 'person', id: person.id }, details: { package: about.package, entry: about.entry, answers: count } })
    return 'seen'
  }, 'map.answers_seen')
}
