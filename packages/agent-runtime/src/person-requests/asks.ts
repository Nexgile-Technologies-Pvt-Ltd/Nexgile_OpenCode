/**
 * "And please delete everything that you have about me", below a question about a parcel (#2215, docs/agents/requests-of-people.md): each letter that comes in
 * is read for such a sentence by a program without a model. It stands before a person at once, and the agent hears that it does. Whether it is a request, the
 * person says. In the same way a letter is read for the words that somebody has died (docs/agents/somebody-has-died.md), and that a person is to answer
 * (docs/agents/for-a-person.md).
 */
import type { RequestLaw } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import { wantsPerson } from '@nexgile/agent-spec/for-a-person'
import { asksAboutOwnData, notedAs } from '@nexgile/agent-spec/own-data'
import { deathsIn } from '@nexgile/agent-spec/passed-away'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock, Json } from '../contracts/index.ts'
import { amongOthers, type NamedLetter, namesOf } from '../danger/names.ts'
import { type MarkInLetter, marksInLetter } from '../passed-away/marks.ts'
import { addAreaEvent, CannotDecrypt, decrypt, encrypt, openCaseKey, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import {
  addPersonAsk, addTrouble, type AreaActor, type AreaTx, type AskGroup, type AskState, countOpenAsks, decidePersonAsk, deleteTrouble, getPersonAsk, getRun, groupOf, lawsOfNewestRequest, type LetterAsk, listAskedInRun, listCaseKeys, listPersonAsks, listPersonAsksOf, type PersonAskRow, type Store,
} from '../store/index.ts'
import { type Letter, textsIn } from './letters.ts'
import { type Day, duesOf, todayIn } from './times.ts'

export const MAY_HAVE_COME = 'request.may_have_come'
export const SOMEBODY_DIED = 'request.somebody_died'
export const PERSON_WANTED = 'request.person_wanted'
/** As it stands on the page Problems. */
const TROUBLES: Readonly<Record<AskGroup, { code: string; message: string }>> = {
  died: { code: SOMEBODY_DIED, message: 'A letter says that somebody has died. Look at it on the page "Requests of people": until a person has, what agents send out because of it waits, and once you note who it is, no agent writes to them any more.' },
  person: { code: PERSON_WANTED, message: 'Somebody has written that they want an answer from a person, and from no program. Look at it on the page "Requests of people", and say there when a person has answered: until then no agent writes to them without a yes.' },
  data: { code: MAY_HAVE_COME, message: 'Somebody may have asked about their own data, in the middle of a letter. Look at it on the page "Requests of people": the days of the law count from the day on which the letter came.' },
}
/** Whoever reads an old conversation finds what was answered long ago. After these days the time of every law is over, also the longer one. */
const OLDEST_MS = 92 * 86_400_000
/** That somebody has died stays true. After a year whoever was to know it knows it. */
const OLDEST_DEATH_MS = 366 * 86_400_000
/** So many are found in one answer of a system at most. */
const MOST_FOUND = 50

export interface FoundInLetter {
  what: LetterAsk
  sentence: string
  letter: Omit<Letter, 'text'>
  /** Of `died`: by what the company may know them, what it is about, and what the letters of others beside it are about. */
  died?: { marks: MarkInLetter[]; about: NonNullable<ReturnType<typeof amongOthers>> }
}
/** What lies encrypted. `marks` and `near`: of `died`. `near`: what it is about and what others beside it were about, as short digests. */
export interface Said { sentence: string; name: string | null; contact: string | null; marks?: MarkInLetter[]; near?: { names: string[]; others: string[] } }
/** So much of a letter is kept. */
const LONGEST_SENTENCE = 600

export interface LetterAsksOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** Whether the area has the page for requests. Without it nobody would look, so nothing is looked for. */
  isOn(areaId: string): boolean
  timeZoneOf(areaId: string): string
  /** In a Runtime for development every run is a test, and its requests are there to be tried. Elsewhere nobody has to look at what came for a test. */
  countsTests?: boolean
}
type Scope = { areaId: string; caseId: string; runId: string }

/** An older letter takes the place of a newer one in its row, so this names the case and not the row. */
export const placeOf = (areaId: string, caseId: string): string => JSON.stringify(['person_ask', areaId, caseId])

export class LetterAsks {
  private readonly sealer: Sealer
  constructor(private readonly options: LetterAsksOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** Before the transaction that writes down what came in. The oldest letter first. */
  find(areaId: string, letters: () => ReadonlyArray<Letter & NamedLetter>, { among, isOfColleague = false, isTalk = false }: { among?: ReadonlyArray<Letter & NamedLetter>; isOfColleague?: boolean; /** A conversation goes on: whoever wants a person there hears at once how they reach one. */ isTalk?: boolean } = {}): FoundInLetter[] {
    if (!this.options.isOn(areaId)) return []
    const today = this.options.clock.now()
    const now = today.getTime()
    const all = letters()
    return all.toSorted((a, b) => (a.at?.getTime() ?? now) - (b.at?.getTime() ?? now)).flatMap((one): FoundInLetter[] => {
      const { text, names: _, ...letter } = one
      const age = one.at === null ? 0 : now - one.at.getTime()
      const asCame = one.file === undefined ? one : { ...one, sender: one.file.cameFrom }
      const deaths = isOfColleague || age > OLDEST_DEATH_MS ? [] : deathsIn(text, { year: today.getUTCFullYear() })
      const person = isOfColleague || isTalk || age > OLDEST_MS ? null : wantsPerson(text)
      return [
        ...(person === null ? [] : [{ what: 'person' as const, sentence: startOf(person, LONGEST_SENTENCE), letter }]),
        ...(age > OLDEST_MS ? [] : asksAboutOwnData(text)).map((ask) => ({ ...ask, letter })),
        ...(deaths.length === 0 ? [] : [{ what: 'died' as const, sentence: startOf([...new Set(deaths.map(({ sentence }) => sentence))].join(' '), LONGEST_SENTENCE), letter, died: { marks: marksInLetter(text, one.contact), about: amongOthers(asCame, among ?? all) ?? { names: namesOf(asCame), others: [] } } }]),
      ]
    }).slice(0, MOST_FOUND)
  }

  /** Of an answer, which needs no transaction of its own: whoever reads it once more finds the same. */
  keep(scope: Scope, found: readonly FoundInLetter[]): Promise<LetterAsk[]> {
    return found.length === 0 ? Promise.resolve([]) : this.options.store.inArea(scope.areaId, (tx) => this.write(tx, scope, found), 'person_asks.found')
  }

  /** Writes them down, in the transaction of what came in and after its run. Gives what people have before them now. */
  async write(tx: AreaTx, { areaId, caseId, runId }: Scope, found: readonly FoundInLetter[]): Promise<LetterAsk[]> {
    if (found.length === 0 || (!this.options.countsTests && (await getRun(tx, runId))?.isTest !== false)) return []
    const { clock, keys } = this.options
    const key = await openCaseKey(keys, tx, { areaId, caseId }, unwrapUnlessLost)
    // the data of this case is deleted, or nobody can open it
    if (key === null) return []
    const now = clock.now()
    const news = new Set<AskGroup>()
    const withPeople = new Set<LetterAsk>()
    // two answers with letters of the same people hold their rows in the same order
    const inOrder = found.map((one) => ({ ...one, marks: this.marksOf({ areaId, caseId }, one.what, one.letter.sender) })).toSorted((a, b) => (a.marks[0]! < b.marks[0]! ? -1 : a.marks[0]! > b.marks[0]! ? 1 : 0))
    for (const { what, sentence, died, marks, letter: { at, by, sender, name, contact, file } } of inOrder) {
      // a clock over there that goes fast gives no day that has not been yet
      const cameAt = at === null || at > now ? now : at
      const said: Said = { sentence, name, contact, ...(died && { marks: died.marks, near: { names: this.names(areaId, died.about.names, 1), others: this.names(areaId, died.about.others, 1) } }) }
      const { isNew, isWithPeople } = await addPersonAsk(tx, {
        id: Bun.randomUUIDv7(), what, cameAt, cameOn: todayIn(this.options.timeZoneOf(areaId), cameAt), cameBy: by, caseId, runId, foundAt: now,
        said: encrypt(key, placeOf(areaId, caseId), new TextEncoder().encode(JSON.stringify(said))), 
        marks, hasSender: sender !== null, words: this.sealer.digests(JSON.stringify([what, sentence]), ['words of a person_ask', areaId]),
        isAlone: died?.about.others.length === 0,
        ...(file && { file: { id: file.id, mailMarks: this.marksOf({ areaId, caseId }, what, file.cameFrom) } }),
      })
      if (isNew) news.add(groupOf(what))
      if (isWithPeople) withPeople.add(what)
    }
    for (const of of ['died', 'person', 'data'] as const) if (news.has(of)) await addTrouble(tx, { ...TROUBLES[of], about: {}, at: now })
    return [...withPeople]
  }

  /** `keys`: of so many keys, the current one first. Short: there can be many beside each other. */
  private names(areaId: string, names: readonly string[], keys = Number.POSITIVE_INFINITY): string[] {
    return names.flatMap((name) => this.sealer.digests(name, ['names beside a death', areaId]).slice(0, keys).map((digest) => digest.slice(0, 16)))
  }

  private marksOf({ areaId, caseId }: Omit<Scope, 'runId'>, what: LetterAsk, sender: string | null): string[] {
    return this.sealer.digests(JSON.stringify([what, sender ?? { case: caseId }]), ['person_ask', areaId])
  }

  /**
   * Of what people have before them now, what stands in this work of an agent. `input`: of several letters, each is the work of one agent. Left out: it is
   * all that the run was given.
   */
  async inWork({ areaId, runId }: Pick<Scope, 'areaId' | 'runId'>, input?: Json): Promise<LetterAsk[]> {
    if (!this.options.isOn(areaId)) return []
    const all = await this.options.store.inArea(areaId, (tx) => listAskedInRun(tx, runId), 'person_asks.in_run')
    if (all.length === 0 || input === undefined) return all.map(({ what }) => what)
    const year = this.options.clock.now().getUTCFullYear()
    const here = new Set(textsIn(input).flatMap((text): LetterAsk[] => [...asksAboutOwnData(text).map(({ what }) => what), ...(deathsIn(text, { year }).length > 0 ? ['died' as const] : []), ...(wantsPerson(text) === null ? [] : ['person' as const])]))
    return all.filter(({ what, isOfInput }) => isOfInput || here.has(what)).map(({ what }) => what)
  }
}

export interface ShownAsk extends Pick<PersonAskRow, 'id' | 'what' | 'file' | 'cameAt' | 'caseId' | 'runId' | 'package' | 'workflow' | 'forPerson' | 'state' | 'request' | 'saidNo' | 'decidedBy' | 'decidedAt' | 'foundAt'> {
  came: Day
  by: PersonAskRow['cameBy']
  /** Null: the data of its case is deleted, or nobody can open it. */
  said: Said | null
  /** By when whoever wrote it needs an answer, by the laws of the newest request. Null: somebody has decided about it, or it asks for nothing. */
  due: Day | null
  isLate: boolean
}

export class AskDesk {
  constructor(private readonly options: LetterAsksOptions) {}

  async list(areaId: string, asked: { state: AskState; after: { at: Date; id: string } | null; limit: number }): Promise<{ asks: ShownAsk[]; laws: RequestLaw[]; open: number; oldest: Day | null }> {
    const { store } = this.options
    return store.inArea(areaId, async (tx) => {
      const rows = await listPersonAsks(tx, { ...asked, limit: asked.limit + 1 })
      const laws = await lawsOfNewestRequest(tx)
      const { open, oldestOn } = await countOpenAsks(tx)
      return { asks: await this.showAll(tx, rows, laws), laws, open, oldest: oldestOn }
    }, 'person_asks.list')
  }
  private async showAll(tx: AreaTx, rows: readonly PersonAskRow[], laws: readonly RequestLaw[]): Promise<ShownAsk[]> {
    const cases = [...new Set(rows.map(({ caseId }) => caseId))].toSorted()
    const kept = cases.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, cases)
    const opened = new Map([...kept].map(([caseId, key]) => [caseId, unwrapUnlessLost(this.options.keys, { areaId: tx.area, caseId }, key)]))
    return rows.map((row) => this.show(tx.area, row, laws, opened.get(row.caseId) ?? null))
  }

  /** Those with these numbers, the oldest letter first. */
  of(areaId: string, ids: readonly string[]): Promise<ShownAsk[]> {
    return this.options.store.inArea(areaId, async (tx) => this.showAll(tx, await listPersonAsksOf(tx, ids), await lawsOfNewestRequest(tx)), 'person_asks.of')
  }

  async get(areaId: string, id: string): Promise<ShownAsk | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const row = await getPersonAsk(tx, id)
      if (!row) return null
      const key = (await listCaseKeys(tx, [row.caseId])).get(row.caseId)
      return this.show(areaId, row, await lawsOfNewestRequest(tx), key ? unwrapUnlessLost(this.options.keys, { areaId, caseId: row.caseId }, key) : null)
    }, 'person_asks.get')
  }

  private show(areaId: string, { cameOn, cameBy, said, ...row }: PersonAskRow, laws: readonly RequestLaw[], key: Uint8Array | null): ShownAsk {
    const timeZone = this.options.timeZoneOf(areaId)
    const due = row.state === 'open' && row.what !== 'died' && row.what !== 'person' ? duesOf(laws, notedAs(row.what), cameOn, timeZone)[0]!.due : null
    return { ...row, came: cameOn, by: cameBy, said: said && key && openSaid(key, placeOf(areaId, row.caseId), said), due, isLate: due !== null && due < todayIn(timeZone, this.options.clock.now()) }
  }

  /**
   * A person says that nobody asked anything there, or takes that back. `noted`, only of `person`: a person has answered. Gives `noted`: it is a request already.
   * `same`: it stands so. `other`: this is noted elsewhere.
   */
  decide(areaId: string, id: string, is: 'none' | 'open' | 'noted', actor: AreaActor & { id: string }): Promise<'done' | 'same' | 'noted' | 'other' | 'not_there'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const row = await getPersonAsk(tx, id, { hold: true })
      if (!row) return 'not_there'
      if (is === 'noted' && row.what !== 'person') return 'other'
      if (row.state === is) return 'same'
      if (row.state === 'noted' && row.what !== 'person') return 'noted'
      await decidePersonAsk(tx, id, { state: is, by: actor.id }, clock.now())
      await addAreaEvent(tx, clock, { type: is === 'noted' ? 'request.person_answered' : is === 'none' ? 'request.none' : row.state === 'noted' ? 'request.person_answered_taken_back' : 'request.none_taken_back', v: 1, actor, details: { ask: id, what: row.what, came: row.cameOn } })
      await settle(tx, row.what)
      return 'done'
    }, 'person_asks.decide')
  }
}

/**
 * In the transaction that notes the request, or whoever has died in the list of those to whom no agent writes. `over`: somebody else has decided about it.
 * `other`: it says something else, and what it says is noted elsewhere.
 */
export async function noteAsk(tx: AreaTx, id: string, { by, ...as }: ({ request: number } | { saidNo: number }) & { by: string }, at: Date): Promise<'done' | 'over' | 'other'> {
  const row = await getPersonAsk(tx, id, { hold: true })
  if (row !== null && groupOf(row.what) !== ('saidNo' in as ? 'died' : 'data')) return 'other'
  // the answer got lost on the way, and the same is sent a second time
  if (row?.state === 'noted' && 'saidNo' in as && row.saidNo === as.saidNo) return 'done'
  if (row?.state !== 'open') return 'over'
  await decidePersonAsk(tx, id, { state: 'noted', ...as, by }, at)
  await settle(tx, row.what)
  return 'done'
}
/** When nothing of the kind waits any more, the operators need not read it. */
async function settle(tx: AreaTx, what: LetterAsk): Promise<void> {
  const of = groupOf(what)
  if ((await countOpenAsks(tx, { of })).open === 0) await deleteTrouble(tx, { code: TROUBLES[of].code, about: {} })
}

export function openSaid(key: Uint8Array, place: string, said: Uint8Array): Said | null {
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(key, place, said))) as Said
  } catch (err) {
    if (err instanceof CannotDecrypt) return null
    throw err
  }
}
