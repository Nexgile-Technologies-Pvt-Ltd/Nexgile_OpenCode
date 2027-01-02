/**
 * What people ask about their own data (GRD-2, #2180, docs/agents/requests-of-people.md): somebody of the area notes the request, says how they know who
 * asks, decides about each thing that was found, and answers. Nothing is looked for, copied or deleted before it is proven who asks. The record of the
 * area has the days and the kind of each request and never a name; who asks lies encrypted, and goes when nothing is open any more.
 */
import type { RequestAnswer, RequestKind, RequestLaw, RequestWhy } from '@nexgile/agent-spec/content-rules'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Clock, JsonObject } from '../contracts/index.ts'
import type { Asker } from '../knowledge-bases/index.ts'
import { addAreaEvent, personText, type RuntimeKeys, TextTooShort } from '../record/index.ts'
import { openSecret, sealSecret } from '../secrets/index.ts'
import {
  addPersonRequest, type AreaActor, type AreaTx, type CameBy, changePersonRequest, countFinds, countPersonRequests, decideFinds, endPersonRequest, type FindCount, type FindKey, type FindPlace, type FindRow, type FindState,
  getPersonRequest, holdArea, lawsOfNewestRequest, listFinds, listPersonRequests, type PersonRequestRow, type ProvenHow, type RequestChange, type Store,
} from '../store/index.ts'
import { noteAsk } from './asks.ts'
import { copyRequest } from './copy.ts'
import {
  type About, type ByHand, DECISIONS, type HandPlace, isLookedFor, needsDecisions, needsProof, type PersonWho, type Places, type ShownFind, type ShownRequest, waiting,
} from './kinds.ts'
import { type Day, duesOf, heardBy, isDay, latestOf, sendBy, todayIn } from './times.ts'

/**
 * Why something was not done:
 * - `not_there`: there is no such request. `changed`: somebody else was faster. `over`: it is answered, or nothing of it is open any more
 * - `bad_day`: it came on a day that is none, that has not been yet, or that is years ago. `too_short`: a text would be found everywhere
 * - `not_proven`: nobody has said yet how they know who asks. `no_proof_needed`: this kind of request needs none
 * - `not_looked`: a place was not looked through yet, or did not answer. `undecided`: nobody has said yet what becomes of something that was found
 * - `not_gone`: something is still to be deleted. `stays`: something of it stays, so not all of it was done. `by_hand`: a place that people look at is open
 * - `was_deleted`: something was deleted already, so it cannot be refused any more. `needs_why`: the reason is missing
 * - `not_longer`: it was put off once already, its day is over, or no law gives more time
 * - `ask_over`: the sentence in the letter was noted already, or somebody said that it is none
 * - `not_for_this`: a request of this kind has no such decision. `not_yours`: only who looks after the knowledge base may decide about its documents
 */
export type RequestRefusal =
  | 'not_there' | 'changed' | 'over' | 'bad_day' | 'too_short' | 'not_proven' | 'no_proof_needed' | 'not_looked' | 'undecided' | 'not_gone' | 'stays' | 'by_hand' | 'was_deleted' | 'needs_why' | 'not_longer' | 'not_for_this' | 'not_yours' | 'ask_over'

export class RequestRefused extends Error {
  override readonly name = 'RequestRefused'
  constructor(readonly code: RequestRefusal, message: string) {
    super(message)
  }
}

/** A request can come in late, but nobody notes one of ten years ago. */
const OLDEST_DAYS = 3 * 366
export const MOST_TEXTS = 10
const DAY_MS = 86_400_000

export interface RequestDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  timeZoneOf(areaId: string): string
  /** The systems that this area is connected with: a person looks there, because the program knows nothing of what they hold. */
  connectionsOf(areaId: string): Promise<string[]>
  /** Which of these documents this one may take out of their knowledge bases. The others are not named to them. */
  erasable(areaId: string, asker: Asker, documents: ReadonlyArray<{ base: string; name: string }>): Promise<Set<string>>
  /** Whose these knowledge bases are, by their ids. */
  ownersOf(areaId: string, bases: readonly string[]): Promise<ReadonlyMap<string, string>>
  /** There is something to look for, or to delete. */
  ring(areaId: string): void
}

/** Of a document in a knowledge base, as `erasable` names it. */
export const documentKey = ({ base, name }: { base: string; name: string }): string => JSON.stringify([base, name])

export const sealWho = (keys: RuntimeKeys, areaId: string, number: number, who: PersonWho) => sealSecret(keys, ['person_request', areaId, String(number)], JSON.stringify(who))
export const openWho = (keys: RuntimeKeys, areaId: string, { number, who }: Pick<PersonRequestRow, 'number' | 'who'>): PersonWho | null => who && (JSON.parse(openSecret(keys, ['person_request', areaId, String(number)], who)) as PersonWho)
export const sealAbout = (keys: RuntimeKeys, areaId: string, number: number, { place, id }: FindKey, about: About) => sealSecret(keys, ['person_request', areaId, String(number), place, id], JSON.stringify(about))
export const openAbout = (keys: RuntimeKeys, areaId: string, number: number, { place, id, about }: Pick<FindRow, 'place' | 'id' | 'about'>): About => JSON.parse(openSecret(keys, ['person_request', areaId, String(number), place, id], about)) as About

/** In a place that is newer than the request, nobody has looked yet. */
export function placesOf(row: Pick<PersonRequestRow, 'places'>): Places | null {
  if (Object.keys(row.places).length === 0) return null
  const places = row.places as unknown as Places
  return { ...places, looked: { ...waiting(), ...places.looked } }
}
export const asPlaces = (places: Places | null): JsonObject => (places ?? {}) as unknown as JsonObject

const SAID = {
  not_there: 'There is no such request in this area.',
  changed: 'Somebody else has changed this request meanwhile. Look at it again.',
  over: 'This request is over.',
  not_proven: 'Say first how you know that it is this person who asks.',
} as const
const refuse = (code: keyof typeof SAID): RequestRefused => new RequestRefused(code, SAID[code])

export interface NewRequest {
  /** Of the form that somebody sends: twice the same is one request. */
  key: string
  what: RequestKind
  laws: readonly RequestLaw[]
  came: Day
  by: CameBy
  who: PersonWho
  /** The sentence in a letter that somebody notes with it (`asks.ts`). */
  ask?: string | null
}
interface Seen { version: number }
export interface FindsAsked { place: FindPlace | null; state: FindState | null; after: FindKey | null; limit: number }
export interface RequestCounts { place: FindPlace; state: FindState; count: number; waits: number }

export class RequestDesk {
  constructor(private readonly options: RequestDeskOptions) {}

  private today(areaId: string): Day {
    return todayIn(this.options.timeZoneOf(areaId), this.options.clock.now())
  }

  show(areaId: string, row: PersonRequestRow): ShownRequest {
    const timeZone = this.options.timeZoneOf(areaId)
    const isOpen = row.state === 'open'
    const dues = isOpen ? duesOf(row.laws, row.what, row.cameOn, timeZone) : []
    const latest = isOpen && row.wasDueOn === null && this.today(areaId) <= row.dueOn ? latestOf(dues) : null
    return {
      number: row.number, what: row.what, laws: row.laws, came: row.cameOn, by: row.cameBy, who: openWho(this.options.keys, areaId, row), dues, due: row.dueOn, wasDue: row.wasDueOn,
      send: sendBy(row.dueOn, dues[0]?.law ?? null, timeZone), heard: isOpen ? heardBy(row.laws, row.what, row.cameOn) : null, latest, isLate: isOpen && row.dueOn < this.today(areaId),
      proof: row.provenHow && row.provenAt && { how: row.provenHow, at: row.provenAt }, needsProof: needsProof(row.what), state: row.state, work: row.work, after: row.after,
      answer: row.answer, why: row.why, words: row.words, answered: row.answeredOn, done: row.doneOn, places: placesOf(row), version: row.version, notedBy: row.notedBy, notedAt: row.notedAt,
    }
  }

  /** What is due first in front, or what was done last. `text`: only those of a person who is called so, or of whom this is known. */
  async list(areaId: string, { state, what = null, text = null, after = null, limit }: { state: 'open' | 'over'; what?: RequestKind | null; text?: string | null; after?: { day: Day; number: number } | null; limit: number }): Promise<{ requests: ShownRequest[]; counts: { open: number; late: number; over: number }; laws: RequestLaw[] }> {
    const { store } = this.options
    const wanted = lookedFor(text ?? '').trim() || null
    const { counts, laws } = await store.inArea(areaId, async (tx) => ({ counts: await countPersonRequests(tx, this.today(areaId)), laws: await lawsOfNewestRequest(tx) }), 'person_requests.count')
    const requests: ShownRequest[] = []
    // the names lie encrypted, so the database cannot look for them
    for (let behind = after; requests.length <= limit; ) {
      const rows = await store.inArea(areaId, (tx) => listPersonRequests(tx, { state, what, after: behind, limit: wanted === null ? limit + 1 : 500 }), 'person_requests.list')
      for (const row of rows) {
        const shown = this.show(areaId, row)
        if (wanted === null || String(row.number) === wanted.replace(/^#/, '') || (shown.who && [shown.who.name, shown.who.contact ?? '', ...shown.who.texts].some((one) => lookedFor(one).includes(wanted)))) requests.push(shown)
      }
      const last = rows.at(-1)
      if (wanted === null || !last || rows.length < 500) break
      behind = { day: state === 'over' ? last.doneOn! : last.dueOn, number: last.number }
    }
    return { requests: requests.slice(0, limit + 1), counts, laws }
  }

  async get(areaId: string, number: number): Promise<{ request: ShownRequest; counts: RequestCounts[] } | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const row = await getPersonRequest(tx, number)
      return row && { request: this.show(areaId, row), counts: countsOf(await countFinds(tx, number)) }
    }, 'person_requests.get')
  }

  async add(areaId: string, { key, what, laws, came, by, who, ask = null }: NewRequest, actor: AreaActor & { id: string }): Promise<{ number: number; isNew: boolean }> {
    const { store, clock, keys } = this.options
    const today = this.today(areaId)
    if (!isDay(came) || came > today || Date.parse(today) - Date.parse(came) > OLDEST_DAYS * DAY_MS) throw new RequestRefused('bad_day', 'Give the day on which the request came: today or a day of the last three years.')
    checkTexts(what, who)
    const sorted = [...new Set(laws)].toSorted()
    const due = duesOf(sorted, what, came, this.options.timeZoneOf(areaId))[0]!.due
    const connections = isLookedFor(what) ? await this.options.connectionsOf(areaId) : []
    const places: Places | null = isLookedFor(what) ? { looked: waiting(), byHand: handPlaces(connections), events: null, accounts: null } : null
    return store.inArea(areaId, async (tx) => {
      await holdArea(tx)
      const added = await addPersonRequest(tx, { key, what, laws: sorted, cameOn: came, cameBy: by, dueOn: due, places: asPlaces(places), notedBy: actor.id, at: clock.now(), who: (number) => sealWho(keys, areaId, number, who) })
      if (added.isNew) await addAreaEvent(tx, clock, { type: 'request.received', v: 1, actor, details: { request: added.number, what, laws: sorted, came, by, due } })
      // the same form once more, after its answer was lost, has noted it already
      if (added.isNew && ask !== null && (await noteAsk(tx, ask, { request: added.number, by: actor.id }, clock.now())) !== 'done') throw new RequestRefused('ask_over', 'Somebody else has looked at this sentence already: it is noted, or it is none.')
      return added
    }, 'person_requests.add')
  }

  /** Somebody stands up for it that it is this person who asks. From now on the program looks where something of them is. */
  prove(areaId: string, number: number, { version, how }: Seen & { how: ProvenHow }, actor: AreaActor & { id: string }): Promise<void> {
    return this.change(areaId, number, { version, needs: 'open' }, async (tx, row) => {
      if (!needsProof(row.what)) throw new RequestRefused('no_proof_needed', 'For this kind of request nobody has to prove who they are.')
      if (row.provenAt) throw refuse('changed')
      await addAreaEvent(tx, this.options.clock, { type: 'request.proven', v: 1, actor, details: { request: number, how } })
      return { provenHow: how, provenAt: this.options.clock.now(), work: 'look' }
    })
  }

  /** Looks through every place once more, also for other texts. What somebody has decided stays. */
  async lookAgain(areaId: string, number: number, { version, texts }: Seen & { texts: readonly string[] | null }, actor: AreaActor & { id: string }): Promise<void> {
    const connections = await this.options.connectionsOf(areaId)
    return this.change(areaId, number, { version, needs: 'not_over' }, async (tx, row) => {
      const places = placesOf(row)
      if (!places) throw new RequestRefused('not_for_this', 'For this kind of request nothing is looked for.')
      if (!row.provenAt) throw refuse('not_proven')
      const who = openWho(this.options.keys, areaId, row)!
      const now = { ...who, texts: texts ? [...texts] : who.texts }
      checkTexts(row.what, now)
      const known = new Map(places.byHand.map((one) => [one.place, one]))
      await addAreaEvent(tx, this.options.clock, { type: 'request.looked_again', v: 1, actor, details: { request: number, texts: now.texts.length } })
      return { who: sealWho(this.options.keys, areaId, number, now), work: 'look', places: asPlaces({ ...places, looked: waiting(), byHand: handPlaces(connections).map((one) => known.get(one.place) ?? one) }) }
    })
  }

  /** One more than `limit` when there are more. */
  async finds(areaId: string, number: number, { place, state, after, limit }: FindsAsked, asker: Asker): Promise<ShownFind[] | null> {
    const { store, keys } = this.options
    const rows = await store.inArea(areaId, async (tx) => ((await getPersonRequest(tx, number)) ? listFinds(tx, number, { place, state, after, limit: limit + 1 }) : null), 'person_requests.finds')
    if (!rows) return null
    const opened = rows.map((row) => ({ row, about: openAbout(keys, areaId, number, row) }))
    const { may, owners } = await this.rightsAt(areaId, asker, opened.map(({ about }) => about))
    return opened.map(({ row: { place: at, id, state: is, why, tries, by, changedAt }, about }) => ({
      place: at, id, about: may(about) ? about : null, owner: may(about) || !('base' in about) ? null : (owners.get(about.base) ?? null), state: is, why, tries, by, changedAt,
    }))
  }

  /** What the person has a right to see: everything that was found of them, one JSON object on each line. */
  copy(areaId: string, number: number, asker: Asker, actor: AreaActor, write: (line: string) => Promise<void> | void): Promise<{ things: number; notYours: number }> {
    return copyRequest({ ...this.options, rightsAt: (area, by, all) => this.rightsAt(area, by, all) }, areaId, number, asker, actor, write)
  }

  private async rightsAt(areaId: string, asker: Asker, all: readonly About[]): Promise<{ may(about: About): boolean; owners: ReadonlyMap<string, string> }> {
    const documents = all.flatMap((one) => (one.in === 'document' ? [{ base: one.base, name: one.name }] : one.in === 'question' ? [{ base: one.base, name: '' }] : []))
    if (documents.length === 0) return { may: () => true, owners: new Map() }
    const allowed = await this.options.erasable(areaId, asker, documents)
    return {
      may: (about) => (about.in === 'document' ? allowed.has(documentKey(about)) : about.in === 'question' ? allowed.has(documentKey({ base: about.base, name: '' })) : true),
      owners: await this.options.ownersOf(areaId, [...new Set(documents.map(({ base }) => base))]),
    }
  }

  /** What becomes of what was found: of these, or of everything in a place that nobody has said anything about (`ids` null). `left`: they are for whoever looks after their knowledge base. */
  async decide(areaId: string, number: number, { version, place, ids, as }: Seen & { place: FindPlace; ids: readonly string[] | null; as: Exclude<FindState, 'gone'> }, asker: Asker, actor: AreaActor & { id: string }): Promise<{ decided: number; left: number }> {
    let answer = { decided: 0, left: 0 }
    const mine = place === 'bases' ? await this.mineOf(areaId, number, ids, asker) : { ids, left: 0 }
    await this.change(areaId, number, { version, needs: 'not_over' }, async (tx, row) => {
      if (!DECISIONS[row.what].includes(as)) throw new RequestRefused('not_for_this', 'A request of this kind has no such decision.')
      if (row.answer === 'refused' && as === 'delete') throw refuse('over')
      const decided = await decideFinds(tx, number, { place, ids: mine.ids, as, by: actor.id }, this.options.clock.now())
      answer = { decided, left: mine.left }
      if (decided === 0) {
        if (mine.left > 0) throw new RequestRefused('not_yours', 'Only somebody who looks after this knowledge base may decide about its documents.')
        return null
      }
      await addAreaEvent(tx, this.options.clock, { type: 'request.decided', v: 1, actor, details: { request: number, place, as, count: decided } })
      // the program that looks now goes on, and deletes after it
      return (as === 'delete' || row.state === 'answered') && row.work !== 'look' ? { work: 'delete' } : {}
    })
    return answer
  }

  private async mineOf(areaId: string, number: number, ids: readonly string[] | null, asker: Asker): Promise<{ ids: string[]; left: number }> {
    const { store, keys } = this.options
    const wanted = ids && new Set(ids)
    const all: Array<{ id: string; about: About }> = []
    for (let after: FindKey | null = null; ; ) {
      const rows: FindRow[] = await store.inArea(areaId, (tx) => listFinds(tx, number, { place: 'bases', state: wanted ? null : 'found', after, limit: 1000 }), 'person_requests.finds')
      for (const row of rows) if (!wanted || wanted.has(row.id)) all.push({ id: row.id, about: openAbout(keys, areaId, number, row) })
      if (rows.length < 1000) break
      after = rows.at(-1)!
    }
    const { may } = await this.rightsAt(areaId, asker, all.map(({ about }) => about))
    const mine = all.filter(({ about }) => may(about)).map(({ id }) => id)
    return { ids: mine, left: all.length - mine.length }
  }

  /** What a person has found, or done, where the program cannot look. */
  place(areaId: string, number: number, { version, place, state }: Seen & { place: string; state: ByHand }, actor: AreaActor & { id: string }): Promise<void> {
    return this.change(areaId, number, { version, needs: 'not_over' }, async (tx, row) => {
      const places = placesOf(row)
      const one = places?.byHand.find((of) => of.place === place)
      if (!places || !one) throw new RequestRefused('not_there', 'This request has no such place.')
      if (!row.provenAt) throw refuse('not_proven')
      if (one.state === state) return null
      await addAreaEvent(tx, this.options.clock, { type: 'request.place', v: 1, actor, details: { request: number, place, state } })
      const now: HandPlace = { place: one.place, state, by: state === 'open' ? null : actor.id, at: state === 'open' ? null : this.options.clock.now().toISOString() }
      return { places: asPlaces({ ...places, byHand: places.byHand.map((of) => (of === one ? now : of)) }) }
    })
  }

  /** The person has heard, in the first time, why it takes longer: the day moves to the last one that its laws allow. */
  longer(areaId: string, number: number, { version }: Seen, actor: AreaActor & { id: string }): Promise<void> {
    return this.change(areaId, number, { version, needs: 'open' }, async (tx, row) => {
      const { latest } = this.show(areaId, row)
      if (latest === null) throw new RequestRefused('not_longer', 'This request cannot be put off: it was once already, its day is over, or no law gives more time.')
      await addAreaEvent(tx, this.options.clock, { type: 'request.longer', v: 1, actor, details: { request: number, was: row.dueOn, due: latest } })
      return { dueOn: latest, wasDueOn: row.dueOn }
    })
  }

  /** The person has got their answer. What waits for the end of a hold, or for a service that does not answer, is still deleted, and the request is over after it. */
  async answer(areaId: string, number: number, { version, answer, why, words }: Seen & { answer: RequestAnswer; why: RequestWhy | null; words: string | null }, actor: AreaActor & { id: string }): Promise<{ isOver: boolean }> {
    let isOver = false
    await this.change(areaId, number, { version, needs: 'open' }, async (tx, row) => {
      const counts = await countFinds(tx, number)
      const problem = mayAnswer(row, counts, answer, why)
      if (problem) throw problem
      const day = this.today(areaId)
      await addAreaEvent(tx, this.options.clock, { type: 'request.answered', v: 1, actor, details: { request: number, answer, ...(answer !== 'done' && { why }), ...(words && { words }), day, due: row.dueOn } })
      isOver = !counts.some(({ state }) => state === 'delete')
      const change: Change = { state: 'answered', answer, why: answer === 'done' ? null : why, words, answeredOn: day }
      return isOver ? { ...change, ends: day } : change
    })
    return { isOver }
  }

  private async change(areaId: string, number: number, { version, needs }: Seen & { needs: 'open' | 'not_over' }, work: (tx: AreaTx, row: PersonRequestRow) => Promise<Change | null>): Promise<void> {
    const { store, clock } = this.options
    const rings = await store.inArea(areaId, async (tx) => {
      const row = await getPersonRequest(tx, number, { hold: true })
      if (!row) throw refuse('not_there')
      if (row.state === 'over' || (needs === 'open' && row.state !== 'open')) throw refuse('over')
      if (row.version !== version) throw refuse('changed')
      const change = await work(tx, row)
      if (change === null) return false
      const { ends, ...rest } = change
      await changePersonRequest(tx, number, rest, clock.now())
      if (ends) await endRequest(tx, clock, number, ends)
      return !ends && rest.work !== undefined && rest.work !== null
    }, 'person_requests.change')
    if (rings) this.options.ring(areaId)
  }
}
type Change = RequestChange & { ends?: Day }

/** Nothing of it is open any more. Who asked, and what was found, goes with it. */
export async function endRequest(tx: AreaTx, clock: Pick<Clock, 'now'>, number: number, day: Day): Promise<void> {
  await endPersonRequest(tx, number, day, clock.now())
  await addAreaEvent(tx, clock, { type: 'request.done', v: 1, actor: { kind: 'system' }, details: { request: number, day } })
}

const handPlaces = (connections: readonly string[]): HandPlace[] =>
  [...[...new Set(connections)].toSorted().map((name): HandPlace['place'] => `connection:${name}`), 'studio' as const, 'copies' as const].map((place) => ({ place, state: 'open', by: null, at: null }))

function checkTexts(what: RequestKind, { texts }: PersonWho): void {
  if (texts.length === 0 && isLookedFor(what)) throw new RequestRefused('too_short', 'Say what is known of this person: a name, an address or a number.')
  for (const text of texts) {
    try {
      personText(text)
    } catch (err) {
      if (err instanceof TextTooShort) throw new RequestRefused('too_short', `${JSON.stringify(text)} would be found everywhere. ${err.message}.`)
      throw err
    }
  }
}

const countsOf = (counts: readonly FindCount[]): RequestCounts[] =>
  [...Map.groupBy(counts, ({ place, state }) => `${place} ${state}`).values()].map((some) => ({ place: some[0]!.place, state: some[0]!.state, count: sum(some), waits: sum(some.filter(({ why }) => why !== null && why !== 'record')) }))
const sum = (counts: readonly FindCount[]): number => counts.reduce((all, { count }) => all + count, 0)

/** Whether this answer is true. Null: it is. */
export function mayAnswer(row: Pick<PersonRequestRow, 'what' | 'provenAt' | 'places' | 'work'>, counts: readonly FindCount[], answer: RequestAnswer, why: RequestWhy | null): RequestRefused | null {
  const has = (...states: FindState[]): boolean => counts.some(({ state }) => states.includes(state))
  if (answer !== 'done' && why === null) return new RequestRefused('needs_why', 'Say why not all of it was done: the person has a right to know.')
  if (answer === 'refused') return has('delete', 'gone') ? new RequestRefused('was_deleted', 'Something of this person was deleted for this request, or is about to be. So it was done in part.') : null
  if (needsProof(row.what) && !row.provenAt) return refuse('not_proven')
  const places = placesOf(row)
  if (!places) return null
  if (row.work === 'look' || Object.values(places.looked).some(({ state }) => state !== 'looked')) return new RequestRefused('not_looked', 'Not every place was looked through yet. The page says which one is missing.')
  if (needsDecisions(row.what) && has('found')) return new RequestRefused('undecided', 'Say first what becomes of everything that was found.')
  if (answer === 'partly') return null
  if (has('delete')) return new RequestRefused('not_gone', 'Something is still to be deleted. The page says what it waits for.')
  if (row.work !== null) return new RequestRefused('not_looked', 'The program looks once more whether nothing is left. Wait for it.')
  if (has('stays')) return new RequestRefused('stays', 'Something of this person stays. So it was done in part.')
  const open = places.byHand.find(({ state }) => state === 'open')
  if (open) return new RequestRefused('by_hand', 'Say first what you found in the places in which the program cannot look.')
  return places.byHand.some(({ state }) => state === 'kept') && needsDecisions(row.what) ? new RequestRefused('stays', 'Something of this person stays. So it was done in part.') : null
}
