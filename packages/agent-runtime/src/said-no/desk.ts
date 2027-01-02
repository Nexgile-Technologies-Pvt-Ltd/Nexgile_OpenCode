/**
 * Who has said no to what agents do with them (docs/agents/said-no.md): somebody of the area notes it, or a program of the company tells it, by an address,
 * a telephone number or the number of a customer. Nobody can read it here again: whoever has the address in front of them asks whether it stands there.
 */
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock } from '../contracts/index.ts'
import { noteAsk } from '../person-requests/asks.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import { addSaidNo, type AreaActor, type AreaTx, countSaidNo, endSaidNo, getPersonRequest, getSaidNo, holdArea, listMarksOf, listSaidNo, type SaidNoRow, type SaidNoTo, saidNoOf, type Store } from '../store/index.ts'
import { formsOf, formsTyped, type NotAMark, type WrittenMark } from './marks.ts'
import { keptPrints, openMark, printsOf, sealMark } from './prints.ts'

/**
 * `not_there`: there is no such no. `over`: it was taken back already. `no_request`: there is no such request in this area. `no_marks`: nothing says who it is.
 * `ask_over`: somebody else has looked at this letter already. `not_this`: it says nothing of a death, or the entry is for something else. The others say what
 * is wrong with the mark at `place`.
 */
export type SaidNoRefusal = 'not_there' | 'over' | 'no_request' | 'no_marks' | 'ask_over' | 'not_this' | NotAMark
export class SaidNoRefused extends Error {
  override readonly name = 'SaidNoRefused'
  constructor(readonly code: SaidNoRefusal, message: string, /** Of a mark, from 0. */ readonly place: number | null = null) {
    super(message)
  }
}
const WHY: Record<NotAMark, string> = {
  not_one: 'is no address, no telephone number or no number of somebody.',
  no_country: 'needs its country, such as +49 in front: without it, the number is not found where it is written with it.',
  too_short: 'is too short: it would be found in the data of others.',
}

export interface NewSaidNo {
  what: SaidNoTo
  marks: readonly WrittenMark[]
  /** The request of this person behind it. */
  request: number | null
  /** Of `died`: the letter that says it, as `person_asks.list` names it. Somebody has looked at it then. */
  ask?: string | null
}
export interface SaidNoDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
}

export class SaidNoDesk {
  private readonly sealer: Sealer

  constructor(private readonly options: SaidNoDeskOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** One more than `limit` when there are more. `text`: only what holds for whoever this is, such as an address. */
  async list(areaId: string, { state, what = null, request = null, text = null, after = null, limit }: { state: 'open' | 'over'; what?: SaidNoTo | null; request?: number | null; text?: string | null; after?: number | null; limit: number }): Promise<{ list: SaidNoRow[]; counts: { open: number; over: number } }> {
    const prints = text === null ? null : formsTyped(text).flatMap((form) => printsOf(this.sealer, areaId, form))
    return this.options.store.inArea(areaId, async (tx) => ({
      list: prints?.length === 0 ? [] : await listSaidNo(tx, { state, what, request, prints, after, limit: limit + 1 }), counts: await countSaidNo(tx),
    }), 'said_no.list')
  }

  get(areaId: string, number: number): Promise<SaidNoRow | null> {
    return this.options.store.inArea(areaId, (tx) => getSaidNo(tx, number), 'said_no.get')
  }

  /** `isNew` false: the same holds for them already. So a program can tell all it knows every night. */
  add(areaId: string, said: NewSaidNo, actor: AreaActor & { id: string }): Promise<{ number: number; isNew: boolean }> {
    return this.note(areaId, said, actor, null)
  }

  /** After a restore: a no that the copy does not know holds again. `by`: who noted it. `again`: the event that said it first. */
  addAgain(areaId: string, said: NewSaidNo, { by, again }: { by: AreaActor & { id: string }; again: string }): Promise<{ number: number; isNew: boolean }> {
    return this.note(areaId, said, by, again)
  }

  /** By what they are known, as it was written. Null: it was taken back. For `ChangesSince`, which keeps it beside the database for a restore. */
  async marksOf(tx: AreaTx, number: number): Promise<WrittenMark[] | null> {
    const marks = await listMarksOf(tx, number)
    return marks.length === 0 ? null : marks.map((mark) => openMark(this.sealer, tx.area, number, mark))
  }

  private async note(areaId: string, { what, marks, request, ask = null }: NewSaidNo, actor: AreaActor & { id: string }, again: string | null): Promise<{ number: number; isNew: boolean }> {
    const { store, clock } = this.options
    if (marks.length === 0) throw new SaidNoRefused('no_marks', 'Name an address, a telephone number or the number by which this person is known.')
    const read = marks.map((mark, place) => {
      const forms = formsOf(mark)
      if (typeof forms === 'string') throw new SaidNoRefused(forms, `The ${place + 1}. entry ${WHY[forms]}`, place)
      return { kind: mark.kind, is: mark.is.trim(), prints: keptPrints(this.sealer, areaId, forms), all: forms.flatMap((form) => printsOf(this.sealer, areaId, form)) }
    })
    return store.inArea(areaId, async (tx) => {
      await holdArea(tx)
      const lookedAt = async (number: number): Promise<void> => {
        if (ask === null) return
        const is = what === 'died' ? await noteAsk(tx, ask, { saidNo: number, by: actor.id }, clock.now()) : 'other'
        if (is === 'over') throw new SaidNoRefused('ask_over', 'Somebody else has looked at this letter already.')
        if (is === 'other') throw new SaidNoRefused('not_this', 'This is no letter that says that somebody has died, or the entry is for something else.')
      }
      if (request !== null && !(await getPersonRequest(tx, request))) {
        // the copy does not know the request either
        if (again !== null) request = null
        else throw new SaidNoRefused('no_request', 'There is no such request in this area.')
      }
      const before = await this.same(tx, what, request, read.map(({ all }) => all))
      if (before !== null) {
        await lookedAt(before)
        return { number: before, isNew: false }
      }
      const notedBy = actor.kind === 'access_key' ? `key:${actor.id}` : actor.id
      const number = await addSaidNo(tx, { what, request, notedBy, at: clock.now(), marks: (of) => read.map(({ kind, is, prints }, index) => ({ kind, prints, written: sealMark(this.sealer, areaId, of, index + 1, is) })) })
      await addAreaEvent(tx, clock, { type: 'no.said', v: 1, actor: again === null ? actor : { kind: 'system' }, details: { no: number, what, request, marks: [...new Set(read.map(({ kind }) => kind))], ...(again !== null && { again }) } })
      await lookedAt(number)
      return { number, isNew: true }
    }, 'said_no.add')
  }

  /** An open no to the same that knows each of these marks already. One with a request of its own is another one: whoever looks at the request sees it there. */
  private async same(tx: AreaTx, what: SaidNoTo, request: number | null, marks: ReadonlyArray<readonly string[]>): Promise<number | null> {
    const known = (await saidNoOf(tx, marks.flat())).filter((one) => one.what === what)
    for (const number of new Set(known.map((one) => one.number))) {
      const prints = new Set(known.filter((one) => one.number === number).map(({ print }) => print))
      if (!marks.every((of) => of.some((print) => prints.has(print)))) continue
      if (request === null || (await getSaidNo(tx, number))!.request === request) return number
    }
    return null
  }

  /** They have taken it back. By what they were known goes with it. */
  async end(areaId: string, number: number, actor: AreaActor & { id: string }): Promise<void> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      await holdArea(tx)
      const row = await getSaidNo(tx, number, { hold: true })
      if (!row) throw new SaidNoRefused('not_there', 'There is no such entry in this area.')
      if (row.endedAt) throw new SaidNoRefused('over', 'This was taken back already.')
      await endSaidNo(tx, number, actor.id, clock.now())
      await addAreaEvent(tx, clock, { type: 'no.ended', v: 1, actor, details: { no: number, what: row.what } })
    }, 'said_no.end')
  }
}
