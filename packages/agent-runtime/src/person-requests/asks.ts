/**
 * "And please delete everything that you have about me", below a question about a parcel (#2215, docs/agents/requests-of-people.md): each letter that comes in
 * is read for such a sentence by a program without a model. It stands before a person at once, and the agent hears that it does. Whether it is a request, the
 * person says.
 */
import type { RequestLaw } from '@nexgile/agent-spec/content-rules'
import { asksAboutOwnData, notedAs, type OwnDataAsk } from '@nexgile/agent-spec/own-data'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock, Json } from '../contracts/index.ts'
import { addAreaEvent, CannotDecrypt, decrypt, encrypt, openCaseKey, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import {
  addPersonAsk, addTrouble, type AreaActor, type AreaTx, type AskState, countOpenAsks, decidePersonAsk, deleteTrouble, getPersonAsk, getRun, lawsOfNewestRequest, listAskedInRun, listCaseKeys, listPersonAsks, type PersonAskRow, type Store,
} from '../store/index.ts'
import { type Letter, textsIn } from './letters.ts'
import { type Day, duesOf, todayIn } from './times.ts'

export const MAY_HAVE_COME = 'request.may_have_come'
/** Whoever reads an old conversation finds what was answered long ago. After these days the time of every law is over, also the longer one. */
const OLDEST_MS = 92 * 86_400_000
/** So many are found in one answer of a system at most. */
const MOST_FOUND = 50

export interface FoundInLetter { what: OwnDataAsk; sentence: string; letter: Omit<Letter, 'text'> }
/** What lies encrypted. */
interface Said { sentence: string; name: string | null; contact: string | null }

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
const placeOf = (areaId: string, caseId: string): string => JSON.stringify(['person_ask', areaId, caseId])

export class LetterAsks {
  private readonly sealer: Sealer
  constructor(private readonly options: LetterAsksOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** Before the transaction that writes down what came in. The oldest letter first. */
  find(areaId: string, letters: () => readonly Letter[]): FoundInLetter[] {
    if (!this.options.isOn(areaId)) return []
    const now = this.options.clock.now().getTime()
    return letters().filter(({ at }) => at === null || now - at.getTime() <= OLDEST_MS).toSorted((a, b) => (a.at?.getTime() ?? now) - (b.at?.getTime() ?? now))
      .flatMap(({ text, ...letter }) => asksAboutOwnData(text).map((one) => ({ ...one, letter }))).slice(0, MOST_FOUND)
  }

  /** Of an answer, which needs no transaction of its own: whoever reads it once more finds the same. */
  keep(scope: Scope, found: readonly FoundInLetter[]): Promise<OwnDataAsk[]> {
    return found.length === 0 ? Promise.resolve([]) : this.options.store.inArea(scope.areaId, (tx) => this.write(tx, scope, found), 'person_asks.found')
  }

  /** Writes them down, in the transaction of what came in and after its run. Gives what people have before them now. */
  async write(tx: AreaTx, { areaId, caseId, runId }: Scope, found: readonly FoundInLetter[]): Promise<OwnDataAsk[]> {
    if (found.length === 0 || (!this.options.countsTests && (await getRun(tx, runId))?.isTest !== false)) return []
    const { clock, keys } = this.options
    const key = await openCaseKey(keys, tx, { areaId, caseId }, unwrapUnlessLost)
    // the data of this case is deleted, or nobody can open it
    if (key === null) return []
    const now = clock.now()
    let hasNews = false
    const withPeople = new Set<OwnDataAsk>()
    // two answers with letters of the same people hold their rows in the same order
    const inOrder = found.map((one) => ({ ...one, marks: this.marksOf({ areaId, caseId }, one.what, one.letter.sender) })).toSorted((a, b) => (a.marks[0]! < b.marks[0]! ? -1 : a.marks[0]! > b.marks[0]! ? 1 : 0))
    for (const { what, sentence, marks, letter: { at, by, sender, name, contact, file } } of inOrder) {
      // a clock over there that goes fast gives no day that has not been yet
      const cameAt = at === null || at > now ? now : at
      const said: Said = { sentence, name, contact }
      const { isNew, isWithPeople } = await addPersonAsk(tx, {
        id: Bun.randomUUIDv7(), what, cameAt, cameOn: todayIn(this.options.timeZoneOf(areaId), cameAt), cameBy: by, caseId, runId, foundAt: now,
        said: encrypt(key, placeOf(areaId, caseId), new TextEncoder().encode(JSON.stringify(said))), 
        marks, hasSender: sender !== null, words: this.sealer.digests(JSON.stringify([what, sentence]), ['words of a person_ask', areaId]),
        ...(file && { file: { id: file.id, mailMarks: this.marksOf({ areaId, caseId }, what, file.cameFrom) } }),
      })
      hasNews ||= isNew
      if (isWithPeople) withPeople.add(what)
    }
    if (hasNews) await addTrouble(tx, { code: MAY_HAVE_COME, about: {}, at: now, message: 'Somebody may have asked about their own data, in the middle of a letter. Look at it on the page "Requests of people": the days of the law count from the day on which the letter came.' })
    return [...withPeople]
  }

  private marksOf({ areaId, caseId }: Omit<Scope, 'runId'>, what: OwnDataAsk, sender: string | null): string[] {
    return this.sealer.digests(JSON.stringify([what, sender ?? { case: caseId }]), ['person_ask', areaId])
  }

  /**
   * Of what people have before them now, what stands in this work of an agent. `input`: of several letters, each is the work of one agent. Left out: it is
   * all that the run was given.
   */
  async inWork({ areaId, runId }: Pick<Scope, 'areaId' | 'runId'>, input?: Json): Promise<OwnDataAsk[]> {
    if (!this.options.isOn(areaId)) return []
    const all = await this.options.store.inArea(areaId, (tx) => listAskedInRun(tx, runId), 'person_asks.in_run')
    if (all.length === 0 || input === undefined) return all.map(({ what }) => what)
    const here = new Set(textsIn(input).flatMap((text) => asksAboutOwnData(text).map(({ what }) => what)))
    return all.filter(({ what, isOfInput }) => isOfInput || here.has(what)).map(({ what }) => what)
  }
}

export interface ShownAsk extends Pick<PersonAskRow, 'id' | 'what' | 'file' | 'cameAt' | 'caseId' | 'runId' | 'package' | 'workflow' | 'forPerson' | 'state' | 'request' | 'decidedBy' | 'decidedAt' | 'foundAt'> {
  came: Day
  by: PersonAskRow['cameBy']
  /** Null: the data of its case is deleted, or nobody can open it. */
  said: Said | null
  /** By when whoever wrote it needs an answer, by the laws of the newest request. Null: somebody has decided about it. */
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
      const cases = [...new Set(rows.map(({ caseId }) => caseId))].toSorted()
      const kept = cases.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, cases)
      const opened = new Map([...kept].map(([caseId, key]) => [caseId, unwrapUnlessLost(this.options.keys, { areaId, caseId }, key)]))
      return { asks: rows.map((row) => this.show(areaId, row, laws, opened.get(row.caseId) ?? null)), laws, open, oldest: oldestOn }
    }, 'person_asks.list')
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
    const due = row.state === 'open' ? duesOf(laws, notedAs(row.what), cameOn, timeZone)[0]!.due : null
    return { ...row, came: cameOn, by: cameBy, said: said && key && open(key, placeOf(areaId, row.caseId), said), due, isLate: due !== null && due < todayIn(timeZone, this.options.clock.now()) }
  }

  /** A person says that nobody asked anything there, or takes that back. `noted`: it is a request already. `same`: it stands so. */
  decide(areaId: string, id: string, is: 'none' | 'open', actor: AreaActor & { id: string }): Promise<'done' | 'same' | 'noted' | 'not_there'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const row = await getPersonAsk(tx, id, { hold: true })
      if (!row) return 'not_there'
      if (row.state === is) return 'same'
      if (row.state === 'noted') return 'noted'
      await decidePersonAsk(tx, id, { state: is, by: actor.id }, clock.now())
      await addAreaEvent(tx, clock, { type: is === 'none' ? 'request.none' : 'request.none_taken_back', v: 1, actor, details: { ask: id, what: row.what, came: row.cameOn } })
      await settle(tx)
      return 'done'
    }, 'person_asks.decide')
  }
}

/** In the transaction that notes the request. False: somebody else has decided about it. */
export async function noteAsk(tx: AreaTx, id: string, { request, by }: { request: number; by: string }, at: Date): Promise<boolean> {
  const row = await getPersonAsk(tx, id, { hold: true })
  if (row?.state !== 'open') return false
  await decidePersonAsk(tx, id, { state: 'noted', request, by }, at)
  await settle(tx)
  return true
}
/** When nothing waits any more, the operators need not read it. */
async function settle(tx: AreaTx): Promise<void> {
  if ((await countOpenAsks(tx)).open === 0) await deleteTrouble(tx, { code: MAY_HAVE_COME, about: {} })
}

function open(key: Uint8Array, place: string, said: Uint8Array): Said | null {
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(key, place, said))) as Said
  } catch (err) {
    if (err instanceof CannotDecrypt) return null
    throw err
  }
}
