/**
 * The ledger on PostgreSQL (GTW-3): `Ledger` of the contracts, and what the gateway needs beside it to find out what
 * became of a call without an answer. It never calls a business system itself: `resolve.ts` does that with the tools of
 * the gateway.
 *
 * What holds, whatever happens to the processes around it:
 *   - One key is claimed once. A second caller gets the first attempt.
 *   - The key and the reserved amounts are written together or not at all.
 *   - An attempt is marked as sent before the call, so a stopped process leaves a trace and never a silent call.
 *   - A result that is not proven keeps its amounts reserved.
 *
 * The actions of an area meet in the counters of their limits: whoever changes one holds its row until the transaction ends, and all others
 * wait. So each transaction changes them last, after the attempt and the record of the run. With the same order everywhere, no two wait for
 * each other.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type Actor, type Claim, type ClaimResult, type DoneThere, type Json, type JsonObject, type Ledger, LedgerRefused, type LeftUse, type LimitUse, type MessagesSent, type MessagesUse, type PartsBefore, type PartUse, type PlaceUse, type Problem, type SameLeft, type Settlement, type Turn } from '../contracts/index.ts'
import {
  addAttempt,
  addDoneThings,
  addNumbersOf,
  contradictAttempt,
  countReservations,
  endAttempt,
  endLooksAtFailures,
  wentOutBefore,
  takeMemoryOver,
  findAttempt,
  findAttemptOfRequest,
  findAttemptsReadAs,
  findContradictedFailure,
  findForgottenAttempt,
  findUndoOf,
  getAttempt,
  getCase,
  headOf,
  holdWorkingTalk,
  countAttemptsForPeople,
  listAttempts,
  listDoneBefore,
  listWrittenSince,
  memoriesOfRun,
  lockAttempt,
  markAttemptAnswered,
  markAttemptLooked,
  markAttemptSent,
  markAttemptWaits,
  keepAttemptMemory,
  noteAttempt,
  noteOtherwise,
  otherwiseIsOver,
  reserveAmount,
  type AreaTx,
  type AttemptEnd,
  type AttemptList,
  type AttemptRow,
  type Kept,
  type Store,
  talkOf,
} from '../store/index.ts'
import { signsIn } from '../content-checks/signs.ts'
import { isAmount } from './amount.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { forgottenKeys } from './forgotten.ts'
import { inputDigest, isUsableKey, keyDigest, sentKey, spelled } from './key.ts'
import { counterIdOf, usedOf } from './left.ts'
import { type SameInput, sameInput } from './same-input.ts'
import { addMessages, tooManyBefore } from './messages.ts'
import { Left } from './left-there.ts'
import { isTooMuch, Parts, type RequestOf } from './parts.ts'
import { TakenHours } from './hours.ts'
import { type Elsewhere, Places } from './places.ts'
import { canBeOne, readDigests } from './reads-alike.ts'
import { lookAgainIn, nextLookIn, SETTLED_LOOKS_MS, UNSEEN_MS } from './schedule.ts'
import { LATE_ANSWER_MS, MOST_SENDS, nextLookAt } from './states.ts'
import { thingNames } from './things.ts'
import type { ClaimOptions, Contradiction, ContradictionKind, CouldNotTell, Evidence, EvidenceFrom, EvidenceResult, KeptThere, LedgerAttempt, PersonsAnswer } from './types.ts'
import { turnOf, type Waiting } from './turns.ts'
import { windowOf, type Window } from './window.ts'

export interface LedgerOptions {
  store: Store
  /** All Runtimes of one database need clocks in step (NTP): a window ends by this clock. */
  now?: () => Date
  /** Called in the transaction of each change of an attempt, for the run record. When it rejects, nothing changed. */
  onChange?: (tx: AreaTx, change: LedgerChange) => Promise<void>
  /** The keys of the Runtime. Only with them it finds the actions of cases that were forgotten, and keeps no digest of a hidden value that somebody could guess, so a program always gives them. */
  keys?: RuntimeKeys
}

export type LedgerChange =
  | { what: 'claimed' | 'sent' | 'ended' | 'contradicted'; attempt: AttemptRow }
  /** A person looked for an `unknown` attempt and could not tell. The attempt is as it was. */
  | { what: 'looked_for'; attempt: AttemptRow; said: CouldNotTell; at: Date }

export interface SendOptions {
  /** How long the call may take. Until then no other worker goes on with the attempt. */
  answerWithinMs?: number
  /** How long late answers may take after that, when the action says it. */
  lateMs?: number
  /** `sent` of the attempt that the caller saw: it rejects when another worker was faster. */
  seen?: number
  /** A look has said that nothing is on its way and that this call does the rest (`Evidence`). So it may leave again, also when the system does not know its key. */
  goesOn?: boolean
}

export const ANSWER_WITHIN_MS = 60_000

type RowResult = { kind: EvidenceResult['kind']; attempt: AttemptRow }

/** Ends the transaction without a change and carries the answer out of it. */
class Without extends Error {
  constructor(readonly answer: { kind: 'exists' | 'key_reused' | 'reads_alike'; attempt: AttemptRow } | Exclude<ClaimResult, { attempt: unknown }>) {
    super('without a change')
  }
}

export interface InputDigests {
  /** What to keep of an input to know it again. `shown`: the same input, with signs in place of what the area hides. */
  digestOf(input: JsonObject, shown: JsonObject): string
  isSame(digest: string | undefined, input: JsonObject): boolean
}

const inputDigests = (same: SameInput): InputDigests => ({
  digestOf: (input, shown) => same.write(inputDigest(input), signsIn(JSON.stringify(shown)).length > 0),
  isSame: (digest, input) => digest !== undefined && same.is(digest, inputDigest(input)),
})

/** At most so often a claim looks who has the key: the holder can fail between two statements. */
const CLAIM_TRIES = 5

/** Who has a key, or one that reads alike. */
type Found = Extract<ClaimResult, { kind: 'exists' | 'key_reused' | 'reads_alike' }>

export class PostgresLedger implements Ledger {
  private readonly store: Store
  private readonly now: () => Date
  private readonly onChange: (tx: AreaTx, change: LedgerChange) => Promise<void>
  private readonly forgotten: (digest: string) => string[]
  private readonly nameOfThing: (name: string) => string
  private readonly parts: Parts
  private readonly readAs: ReturnType<typeof readDigests>
  private readonly places: Places
  private readonly hours: TakenHours
  readonly left: Left
  readonly inputs: InputDigests

  constructor(options: LedgerOptions) {
    this.store = options.store
    this.now = options.now ?? (() => new Date())
    this.onChange = options.onChange ?? (async () => {})
    this.forgotten = options.keys ? forgottenKeys(options.keys) : () => []
    this.inputs = inputDigests(sameInput(options.keys))
    this.nameOfThing = thingNames(options.keys)
    this.parts = new Parts(options.keys)
    this.readAs = readDigests(options.keys)
    this.places = new Places(options.keys)
    this.hours = new TakenHours(options.keys)
    this.left = new Left(options.keys)
  }

  async claim(claim: Claim, options: ClaimOptions = {}): Promise<ClaimResult> {
    const { areaId, runId } = claim.scope
    // the gateway refuses it before; a key with a gap would make different work look the same
    if (!isUsableKey(claim.key)) throw new TypeError('ledger: a key field has no value that can be used')
    const digests = { key: keyDigest(areaId, claim.actionId, claim.key), input: this.inputs.digestOf(claim.input, options.shown?.input ?? claim.input) }
    const input = await this.store.keep(areaId, `runs/${runId}`, options.shown?.input ?? claim.input)
    for (let i = 0; i < CLAIM_TRIES; i++) {
      try {
        const attempt = await this.store.inArea(areaId, (tx) => this.tryClaim(tx, claim, digests, input, options), 'ledger.claim')
        if (attempt) return { kind: 'claimed', attempt: await this.whole(areaId, attempt) }
      } catch (err) {
        if (!(err instanceof Without)) throw err
        return 'attempt' in err.answer ? { kind: err.answer.kind, attempt: await this.whole(areaId, err.answer.attempt) } : err.answer
      }
    }
    throw new Error('ledger: the holder of the key changed with every look')
  }

  /** Null: the attempt that had the key failed in this moment and let it go. */
  private async tryClaim(tx: AreaTx, claim: Claim, digests: { key: string; input: string }, input: Kept, options: ClaimOptions): Promise<AttemptRow | null> {
    const at = this.now()
    const { areaId, runId, caseId, releaseDigest } = claim.scope
    const readsAs = claim.readsAlike ? this.readAs(areaId, claim.actionId, await this.keyWithCase(tx, claim.scope, claim.readsAlike.key))[0] : null
    const mine = await addAttempt(tx, { id: Bun.randomUUIDv7(), runId, caseId, releaseDigest, requestKey: claim.requestKey, action: claim.actionId, key: digests.key, keyFields: options.shown?.key ?? claim.key, input, inputDigest: digests.input, keyIsSent: claim.keyIsSent, readsAs, undoes: options.undoes ?? null, makesUpFor: options.makesUpFor ?? null, note: options.note ?? {}, at })
    // a failure that happened after all keeps the key: another attempt would be the second booking
    // so does one whose case was forgotten since. If that happens in this moment, the row above waited for it
    const { leaves } = claim
    const own = { runId, requestKey: claim.requestKey }
    const [other, alike, left] = mine ? await Promise.all([this.findOver(tx, claim.actionId, digests.key), this.alikeIn(tx, claim), leaves && !leaves.isSeen ? this.left.before(tx, leaves, own, at) : null]) : [await findAttempt(tx, claim.actionId, digests.key), null, null]
    if (other) throw new Without({ kind: this.inputs.isSame(other.inputDigest, claim.input) ? 'exists' : 'key_reused', attempt: other })
    if (!mine) {
      const undo = options.undoes === undefined ? null : await findUndoOf(tx, options.undoes)
      if (undo) throw new Without({ kind: 'exists', attempt: undo })
      return null
    }
    if (alike && alike.id !== claim.readsAlike!.agreed) throw new Without({ kind: 'reads_alike', attempt: alike })
    if (left) throw new Without({ kind: 'left_before', before: left })

    const hasMemory = await endLooksAtFailures(tx, claim.actionId, digests.key)
    const attempt = (hasMemory ? await takeMemoryOver(tx, mine.id, later(at, -SETTLED_LOOKS_MS[0])) : null) ?? mine
    await Promise.all([this.onChange(tx, { what: 'claimed', attempt }), leaves && this.left.add(tx, mine.id, leaves, at)])
    await options.also?.(tx, mine.id)
    // the counters last (see the head of this file). Without its amounts nothing of this attempt stays
    for (const { use, counterId, window } of inOrder(claim.limits, at, caseId)) {
      const taken = await reserveAmount(tx, { attemptId: mine.id, counterId, limit: use.counter, window: window.key, windowEndsAt: window.end, currency: use.currency ?? '', amount: use.amount, max: use.max, at })
      if (taken.kind === 'over_limit') throw new Without({ kind: 'over_limit', counter: use.counter, left: taken.left })
      if (taken.kind === 'other_currency') throw new Without({ kind: 'refused', code: 'other_currency', message: `This limit counts ${taken.currency || 'pieces'}. An amount in ${use.currency ?? 'no currency'} is not converted.` })
    }
    if (claim.part) {
      const before = await this.parts.add(tx, mine.id, claim.part, at)
      if (isTooMuch(claim.part, before)) throw new Without({ kind: 'adds_up', before })
    }
    if (claim.place) {
      const found = await this.places.go(tx, mine.id, claim.place, at, claim.place.isAgreed === true)
      if (found) throw new Without({ kind: 'elsewhere', found })
    }
    if (claim.hours) {
      const before = await this.hours.take(tx, mine.id, claim.hours, at, own)
      if (before.length > 0) throw new Without({ kind: 'hour_taken', before })
    }
    if (claim.messages) {
      const before = await addMessages(tx, mine.id, claim.messages, at, own)
      if (before) throw new Without({ kind: 'many_messages', before })
    }
    return attempt
  }

  /** What went out before without a yes, when this one (`own`) is too much together with it. Null: nobody has to be asked. It is no promise: `claim` looks again. */
  async addsUp(areaId: string, part: PartUse, own: RequestOf): Promise<PartsBefore | null> {
    const before = await this.store.inArea(areaId, (tx) => this.parts.before(tx, part, this.now(), own), 'ledger.parts_before')
    return isTooMuch(part, before) ? before : null
  }

  /** Why somebody has to be asked where this one (`own`) goes. Null: it went there before. It is no promise: `claim` looks again. */
  async goesElsewhere(areaId: string, place: PlaceUse, own: RequestOf): Promise<Elsewhere | null> {
    return this.store.inArea(areaId, (tx) => this.places.elsewhere(tx, place, this.now(), own), 'ledger.places_before')
  }

  /** A person has said no: what stands there now stays, as long as it is this. `now`: whatever tells it from something else. */
  async keepAsItIs(areaId: string, attemptId: string, leaves: LeftUse, { approvalId, now }: { approvalId: string; now: string }): Promise<void> {
    await this.store.inArea(areaId, (tx) => this.left.keep(tx, attemptId, leaves, { at: this.now(), approvalId, now }), 'ledger.keep_as_it_is')
  }

  /** What somebody who gets this one has had before, when that is as much as the rule lets go out. Null: it can go out. It is no promise: `claim` looks again. */
  async hadMessages(areaId: string, messages: MessagesUse, own: RequestOf): Promise<MessagesSent | null> {
    return this.store.inArea(areaId, (tx) => tooManyBefore(tx, messages, this.now(), own), 'ledger.had_messages')
  }

  /** Who has this key now, without taking it: what `claim` would answer when it is not free, or when another one reads like it. Null: it is free. */
  async find(claim: Pick<Claim, 'scope' | 'actionId' | 'key' | 'input' | 'readsAlike'>): Promise<Found | null> {
    return (await this.findAndLeft(claim, null)).found
  }

  /** The same, and whether the last action has left the same at the same record as this request would (`own`). Both are one question to the database. Nobody has looked yet whether it still stands there. */
  async findAndLeft(claim: Pick<Claim, 'scope' | 'actionId' | 'key' | 'input' | 'readsAlike'>, own: { leaves: LeftUse; requestKey: string } | null): Promise<{ found: Found | null; left: SameLeft | null }> {
    const { areaId, runId } = claim.scope
    const key = keyDigest(areaId, claim.actionId, claim.key)
    const { held, left } = await this.store.inArea(areaId, async (tx) => {
      const [holder, alike, left] = await Promise.all([findAttempt(tx, claim.actionId, key), this.alikeIn(tx, claim), own && this.left.before(tx, own.leaves, { runId, requestKey: own.requestKey }, this.now())])
      const row = holder ?? (await this.findOver(tx, claim.actionId, key))
      return { left, held: row ? { row, isAlike: false } : alike && { row: alike, isAlike: true } }
    }, 'ledger.find')
    return { left, found: held && { kind: held.isAlike ? 'reads_alike' : this.inputs.isSame(held.row.inputDigest, claim.input) ? 'exists' : 'key_reused', attempt: await this.whole(areaId, held.row) } }
  }

  /** The newest attempt with a key that reads like this one and is another one: done, on its way, or nobody knows. Null: there is none. */
  private async alikeIn(tx: AreaTx, { scope, actionId, key, readsAlike }: Pick<Claim, 'scope' | 'actionId' | 'key' | 'readsAlike'>): Promise<AttemptRow | null> {
    if (!readsAlike) return null
    const [own, mine] = [keyDigest(scope.areaId, actionId, key), await this.keyWithCase(tx, scope, readsAlike.key)]
    const rows = await findAttemptsReadAs(tx, actionId, { digests: this.readAs(scope.areaId, actionId, mine), keys: [own, ...this.forgotten(own)] })
    for (const row of rows) {
      const keyFields = row.caseId === null ? row.keyFields : await this.keyWithCase(tx, { caseId: row.caseId }, row.keyFields)
      // The same signs in another case: the package has made that other work. Nobody can tell this any more when the values of that case are gone
      const isOtherWork = keyFields.length === 0 ? readsAlike.key.includes(scope.caseId) : isSpelledAlike(mine, keyFields)
      if (!isOtherWork && canBeOne(mine, keyFields)) return { ...row, keyFields: [...keyFields] }
    }
    return null
  }

  /**
   * Many packages tell the work by its case, and the case by the number: `key: ["${run.caseId}"]` and `case: { key: "${input.invoiceId}" }`. Another spelling
   * of the number is another case there, so the key of the case stands in the place of its id.
   */
  private async keyWithCase(tx: AreaTx, { caseId }: Pick<Claim['scope'], 'caseId'>, key: readonly string[]): Promise<readonly string[]> {
    if (!key.includes(caseId)) return key
    const known = await getCase(tx, caseId)
    return known === null ? key : key.map((part) => (part === caseId ? known.key : part))
  }

  /** An attempt that holds the key although its row is not in the way of another one. */
  private async findOver(tx: AreaTx, action: string, key: string): Promise<AttemptRow | null> {
    return (await findContradictedFailure(tx, action, key)) ?? (await findForgottenAttempt(tx, action, this.forgotten(key)))
  }

  /** The attempt that this request of the run made, unless it failed. */
  async findRequest(areaId: string, request: { runId: string; requestKey: string; actionId: string }): Promise<LedgerAttempt | null> {
    return (await this.requestAndBefore(areaId, request, [])).attempt
  }

  /** The same, and what of the actions `of` was done for the same piece of work, the newest first. Both are one question to the database: each action asks it. */
  async requestAndBefore(areaId: string, request: { runId: string; requestKey: string; actionId: string }, of: readonly string[]): Promise<{ attempt: LedgerAttempt | null; before: LedgerAttempt[] }> {
    const { row, rows } = await this.store.inArea(areaId, async (tx) => {
      const [row, ids] = await Promise.all([findAttemptOfRequest(tx, { ...request, action: request.actionId }), of.length > 0 ? listDoneBefore(tx, request.runId, of) : []])
      return { row, rows: await Promise.all(ids.map((id) => getAttempt(tx, id))) }
    }, 'ledger.find_request')
    const [attempt, ...before] = await Promise.all([row && this.whole(areaId, row), ...rows.filter((one) => one !== null).map((one) => this.whole(areaId, one))])
    return { attempt: attempt ?? null, before: before.filter((one) => one !== null) }
  }

  /** The attempt that takes this one back, unless it failed. */
  async undoOf(areaId: string, attemptId: string): Promise<LedgerAttempt | null> {
    const row = await this.store.inArea(areaId, (tx) => findUndoOf(tx, attemptId), 'ledger.undo_of')
    return row && this.whole(areaId, row)
  }

  /** What of these actions the run `runId` and those of the same piece of work have sent since, also what nobody knows yet and what takes something back. The newest first. */
  async writtenSince({ areaId, runId }: { areaId: string; runId: string }, actions: readonly string[], since: Date): Promise<LedgerAttempt[]> {
    const rows = await this.store.inArea(areaId, async (tx) => Promise.all((await listWrittenSince(tx, runId, actions, since)).map((id) => getAttempt(tx, id))), 'ledger.written_since')
    return Promise.all(rows.filter((row) => row !== null).map((row) => this.whole(areaId, row)))
  }

  async send(areaId: string, attemptId: string, options: SendOptions = {}): Promise<LedgerAttempt> {
    return this.change(areaId, attemptId, 'ledger.send', async (tx, a, now) => {
      if (a.state !== 'claimed' && a.state !== 'sent') throw new LedgerRefused(attemptId, a.state, 'sent', 'it is over')
      if (a.state === 'sent' && !a.keyIsSent && !options.goesOn) throw new LedgerRefused(attemptId, a.state, 'sent', 'the call may be on its way, and the system does not know its key')
      if (options.seen !== undefined && options.seen !== a.sent) throw new LedgerRefused(attemptId, a.state, 'sent', 'another worker sent it')
      const attempt = (await markAttemptSent(tx, attemptId, { at: now, answerBy: later(now, options.answerWithinMs ?? ANSWER_WITHIN_MS), lateMs: options.lateMs ?? LATE_ANSWER_MS }))!
      await this.onChange(tx, { what: 'sent', attempt })
      return attempt
    }).then((row) => this.whole(areaId, row))
  }

  async settle(areaId: string, attemptId: string, settlement: Settlement, by?: { actor: Actor; saw: string }): Promise<LedgerAttempt> {
    const to = settlement.state
    const { head, ...end } = settlement.state === 'done' ? { state: settlement.state, ...(await this.keepOutput(areaId, attemptId, settlement.output)) } : { state: settlement.state, problem: settlement.problem, head: undefined }
    return this.change(areaId, attemptId, 'ledger.settle', async (tx, a, now) => {
      if (a.state === to) return a
      const isPossible = (a.state === 'claimed' && to === 'failed') || a.state === 'sent' || (a.state === 'unknown' && by !== undefined)
      if (!isPossible) throw new LedgerRefused(attemptId, a.state, to, a.state === 'unknown' ? 'somebody has to say what they saw, and where' : a.state === 'claimed' ? 'it was not sent' : 'it has another end')
      if (head !== undefined) await addNumbersOf(tx, attemptId, head)
      const settledBy = to === 'unknown' ? null : by?.actor.kind === 'person' ? 'person' : a.state === 'unknown' ? 'check' : 'answer'
      return this.end(tx, a, now, { ...end, settledBy, ...(by ? { said: by } : {}) })
    }).then((row) => this.whole(areaId, row))
  }

  /**
   * Gives the key and the amounts back, because the call will not be made after all. Only while it did not leave: another
   * worker with the same request may have sent it meanwhile, and then the attempt comes back as it is.
   */
  async giveBack(areaId: string, attemptId: string, problem: Problem): Promise<LedgerAttempt> {
    return this.change(areaId, attemptId, 'ledger.give_back', async (tx, a, now) => (a.state === 'claimed' ? this.end(tx, a, now, { state: 'failed', settledBy: 'answer', problem }) : a)).then((row) => this.whole(areaId, row))
  }

  /** What a person saw in the business system. Only an `unknown` attempt can be answered; the first answer counts, and the next person sees it. */
  async answer(areaId: string, attemptId: string, said: PersonsAnswer): Promise<EvidenceResult> {
    assertWhole(said)
    return this.wholeResult(
      areaId,
      this.change(areaId, attemptId, 'ledger.answer', async (tx, a, now): Promise<RowResult> => {
        if (a.state !== 'unknown') return { kind: 'same', attempt: a }
        const by = { actor: { kind: 'person', id: said.person } as const, saw: `${said.where}: ${said.words}` }
        const end = said.saw === 'happened' ? ({ state: 'done', output: a.output ?? { inline: null }, notes: a.notes } as const) : ({ state: 'failed', problem: { code: 'person_saw_nothing', message: said.words } } as const)
        return { kind: 'settled', attempt: await this.end(tx, a, now, { ...end, settledBy: 'person', said: by }) }
      }),
    )
  }

  /**
   * A person looked and could not tell. Nothing is settled and the amounts stay reserved: the next person reads it, and the sweep asks the
   * system again soon. Null: it is not `unknown` any more.
   */
  async cannotTell(areaId: string, attemptId: string, said: CouldNotTell): Promise<LedgerAttempt | null> {
    assertWhole(said)
    const row = await this.change(areaId, attemptId, 'ledger.cannot_tell', async (tx, a, now) => {
      if (a.state !== 'unknown') return null
      await this.onChange(tx, { what: 'looked_for', attempt: a, said, at: now })
      return (await markAttemptLooked(tx, a.id, { answerBy: a.answerBy, keyIsSent: a.keyIsSent, looks: a.looks, lookedAt: a.lookedAt, lookAt: now }))!
    })
    return row && this.whole(areaId, row)
  }

  /**
   * Notes what the business system answered, or what a look at it showed. Unlike `settle` it takes everything that can be
   * seen at any time: what proves nothing leaves the attempt open until the time for late answers is over, and what does
   * not fit to the end of an attempt becomes a loud entry.
   */
  async saw(areaId: string, attemptId: string, evidence: Evidence, from: EvidenceFrom, runId?: string): Promise<EvidenceResult> {
    const did = evidence.saw === 'happened' || evidence.saw === 'said_done' ? evidence : null
    const { head: outside, ...kept } = did ? await this.keepOutput(areaId, attemptId, did.output, runId) : {}
    const output = did && { output: { inline: null }, ...kept, notes: did.notes ?? [] }
    return this.wholeResult(
      areaId,
      this.change(areaId, attemptId, 'ledger.saw', async (tx, a, now): Promise<RowResult> => {
        if (a.state === 'claimed') throw new LedgerRefused(attemptId, a.state, 'done', 'it was not sent')
        // the row of one that is over, or that has an answer already, does not change, and somebody may stand before just this number over there
        // (without another trip to the database for the very answer that the row has)
        const head = did && (a.answeredAt !== null || (a.state !== 'sent' && a.state !== 'unknown')) ? (hasAlready(a.output, output!.output, did.output) ? undefined : headOf(did.output)) : outside
        if (head !== undefined) await addNumbersOf(tx, attemptId, head)
        if (output !== null && a.answeredAt === null && (a.state === 'sent' || a.state === 'unknown')) await this.noteThings(tx, a, now, 'things' in evidence ? evidence.things : undefined)
        if (evidence.saw === 'said_done' && a.state === 'sent') return { kind: 'same', attempt: (await markAttemptAnswered(tx, a, { at: now, ...output! }))! }
        if (evidence.saw === 'happened' || evidence.saw === 'said_done') return this.happened(tx, a, now, from, evidence.saw === 'happened' ? (evidence.times ?? 1) : 1, { ...output!, ...(evidence.saw === 'happened' && evidence.otherwise && { kept: evidence.otherwise }) })
        if (evidence.saw === 'at_work') return { kind: 'same', attempt: a.state === 'sent' ? await this.waits(tx, a, now, evidence) : a }
        if (a.state !== 'sent') return evidence.saw === 'not_happened' ? this.didNotHappen(tx, a, now, from, evidence) : this.lookedAgain(tx, a, now, from, false)

        const clearIn = from === 'answer' && evidence.saw === 'unclear' && a.keyIsSent && a.sent < MOST_SENDS ? Math.min(evidence.clearInMs ?? 0, MOST_CLEAR_MS) : 0
        // a call is worth something only when it can say more than the one before it, and there are few of them
        const answerBy = clearIn > 0 ? later(now, clearIn) : from === 'answer' && now < a.answerBy! ? now : a.answerBy!
        const lateUntil = later(answerBy, a.lateMs)
        if (evidence.saw === 'not_happened' && evidence.ofAttempt) return this.didNotHappen(tx, a, now, from, evidence)
        const open = { answerBy, keyIsSent: a.keyIsSent, looks: a.looks, lookedAt: a.lookedAt }
        if (from === 'answer') {
          if (evidence.saw === 'not_happened' && a.sent === 1) return this.didNotHappen(tx, a, now, from, evidence)
          // a system that refuses the second call may have done the first one: no more calls, only looks
          const isRefused = evidence.saw === 'not_happened' && !evidence.notArrived
          return { kind: 'same', attempt: (await markAttemptLooked(tx, attemptId, { ...open, keyIsSent: a.keyIsSent && !isRefused, lookAt: answerBy }))! }
        }
        const isForGood = evidence.saw === 'unclear' && evidence.forGood === true && now >= answerBy
        if (now < lateUntil && !isForGood) return { kind: 'same', attempt: (await markAttemptLooked(tx, attemptId, { ...open, looks: a.looks + 1, lookedAt: now, lookAt: new Date(nextLookAt(answerBy.getTime(), a.lateMs, now.getTime())) }))! }
        // yes from the system and no from the look: a failure would free the key, and the next call could be the second one
        if (evidence.saw === 'not_happened' && a.answeredAt === null) return this.didNotHappen(tx, a, now, from, evidence)
        const problem = evidence.saw === 'not_happened' ? { code: 'not_shown', message: `The business system said that it did it, and it does not show it: ${evidence.message}` } : evidence
        const kept = evidence.saw === 'not_happened' ? evidence.otherwise : undefined
        const unknown = await this.end(tx, a, now, { state: 'unknown', settledBy: null, problem: problemOf(problem), output: a.output, notes: a.notes, otherwise: kept?.fields ?? [] })
        if (kept) await this.noteKept(tx, a, kept, now)
        return { kind: 'settled', attempt: unknown }
      }),
    )
  }

  /** With this, a start sees that what begins a run is the answer to the work of another one (`../triggers/rounds.ts`). */
  private async noteThings(tx: AreaTx, a: AttemptRow, now: Date, things: readonly DoneThere[] = []): Promise<void> {
    if (things.length === 0) return
    await addDoneThings(tx, { runId: a.runId, things: things.map(({ name, isMade }) => ({ thing: this.nameOfThing(name), isMade })), sentAt: a.sentAt ?? now, doneAt: now })
  }

  /** The task cannot go on before this is written, so the one that wakes what waits for it does not miss it. When it has gone on already, a look is due now. */
  private async waits(tx: AreaTx, a: AttemptRow, now: Date, { waitsFor, until }: Extract<Evidence, { saw: 'at_work' }>): Promise<AttemptRow> {
    const talk = talkOf(waitsFor)
    if (talk && now < until && (await holdWorkingTalk(tx, talk))) return (await markAttemptWaits(tx, a.id, { waitsFor, until }))!
    return (await markAttemptLooked(tx, a.id, { answerBy: now, keyIsSent: false, looks: a.looks, lookedAt: null, lookAt: now }))!
  }

  /** What a connector writes down about a call that is out, for the next call of the same attempt. Rejects when the attempt has its end. */
  async writeDown(areaId: string, attemptId: string, memory: JsonObject): Promise<void> {
    if (!(await this.store.inArea(areaId, (tx) => keepAttemptMemory(tx, attemptId, memory), 'ledger.write_down'))) throw new LedgerRefused(attemptId, 'unknown', 'sent', 'it is over')
  }

  /** The turn of an attempt with a thing that takes no condition with a change. `of`: what says which one it is. Null: others had it all the time. */
  turn(areaId: string, attemptId: string, of: Json, waiting: Waiting): Promise<Turn | null> {
    return turnOf(this.store, areaId, { name: inputDigest(of), holder: inputDigest(attemptId) }, waiting)
  }

  /** What connectors have written down in this run for the other attempts with these actions, and the turn that holds these off. Null: others had it all the time. */
  async inRun(areaId: string, attempt: { attemptId: string; runId: string }, of: { connection: string; actions: readonly string[] }, waiting: Waiting): Promise<{ turn: Turn; written: JsonObject[] } | null> {
    const turn = await this.turn(areaId, attempt.attemptId, ['in_run', attempt.runId, of.connection], waiting)
    return turn && { turn, written: await this.store.inArea(areaId, (tx) => memoriesOfRun(tx, attempt.runId, of.actions, attempt.attemptId), 'ledger.in_run') }
  }

  async get(areaId: string, attemptId: string): Promise<LedgerAttempt | null> {
    const row = await this.store.inArea(areaId, (tx) => getAttempt(tx, attemptId), 'ledger.get')
    return row && this.whole(areaId, row)
  }

  async open(areaId: string): Promise<LedgerAttempt[]> {
    return this.list(areaId, { list: 'open' })
  }

  /** What a person has to look at, the oldest first. */
  async unknown(areaId: string, limit = 100): Promise<LedgerAttempt[]> {
    return this.list(areaId, { list: 'unknown' }, limit)
  }

  /** The loud entries that nobody took note of, the oldest first. */
  async loud(areaId: string, limit = 100): Promise<LedgerAttempt[]> {
    return this.list(areaId, { list: 'loud' }, limit)
  }

  /** How many of both there are. */
  forPeople(areaId: string): Promise<number> {
    return this.store.inArea(areaId, (tx) => countAttemptsForPeople(tx), 'ledger.for_people')
  }

  /** The numbers of what is due for a look by itself, the longest waiting first. */
  async due(areaId: string, limit = 100): Promise<string[]> {
    return (await this.store.inArea(areaId, (tx) => listAttempts(tx, { list: 'due', at: this.now() }, limit), 'ledger.due')).map(({ id }) => id)
  }

  /** The operator took note of a loud entry. False: there is none, or somebody did already. */
  async noted(areaId: string, attemptId: string, person: string): Promise<boolean> {
    return this.store.inArea(areaId, (tx) => noteAttempt(tx, attemptId, person, this.now()), 'ledger.noted')
  }

  /**
   * Ends the claims of processes that stopped before the call: the call never left. Returns how many. One that cannot be ended does not hold up
   * the others. `mayHaveLeft`: the database came back from a backup, so nobody knows that. Then they become `sent`, and are looked for.
   */
  async endStaleClaims(areaId: string, olderThanMs: number, options: { limit?: number; mayHaveLeft?: boolean; onFailure?: (attemptId: string, err: unknown) => void } = {}): Promise<number> {
    const { limit = 100, mayHaveLeft = false, onFailure = () => {} } = options
    const stale = await this.store.inArea(areaId, (tx) => listAttempts(tx, { list: 'never_sent', at: later(this.now(), -olderThanMs) }, limit), 'ledger.stale')
    let ended = 0
    for (const { id } of stale) {
      const isEnded = await this.change(areaId, id, 'ledger.stale', async (tx, a, now) => {
        if (a.state !== 'claimed') return false
        if (mayHaveLeft) await markAttemptSent(tx, a.id, { at: now, answerBy: now, lateMs: LATE_ANSWER_MS })
        else await this.end(tx, a, now, { state: 'failed', settledBy: 'answer', problem: { code: 'never_sent', message: 'The Runtime stopped before the call.' } })
        return true
      }).catch((err: unknown) => {
        onFailure(id, err)
        return false
      })
      if (isEnded) ended++
    }
    return ended
  }

  /** What is used of a limit in the window of this moment. */
  async used(areaId: string, limit: Pick<LimitUse, 'counter' | 'per' | 'timeZone'>, caseId: string | null = null): Promise<{ reserved: string; spent: string; currency: string | null; window: Window }> {
    const { row, window } = await this.store.inArea(areaId, (tx) => usedOf(tx, limit, caseId, this.now()), 'ledger.used')
    return { reserved: row?.reserved ?? '0', spent: row?.spent ?? '0', currency: row?.currency || null, window }
  }

  private async list(areaId: string, which: AttemptList, limit?: number): Promise<LedgerAttempt[]> {
    const rows = await this.store.inArea(areaId, (tx) => listAttempts(tx, which, limit), `ledger.${which.list}`)
    return Promise.all(rows.map((row) => this.whole(areaId, row)))
  }

  /** The row with its input and output, which can lie in the object store. */
  private async whole(areaId: string, r: AttemptRow): Promise<LedgerAttempt> {
    return {
      attemptId: r.id,
      scope: { areaId, runId: r.runId, caseId: r.caseId, releaseDigest: r.releaseDigest },
      requestKey: r.requestKey,
      actionId: r.action,
      key: r.keyFields,
      state: r.state,
      sent: r.sent,
      output: r.output && r.state === 'done' ? await this.store.load(areaId, r.output) : null,
      notes: r.state === 'done' ? r.notes : [],
      otherwise: r.otherwise ?? [],
      problem: r.problem,
      settledBy: r.said,
      claimedAt: r.claimedAt.toISOString(),
      changedAt: r.changedAt.toISOString(),
      input: (await this.store.load(areaId, r.input)) as JsonObject,
      keyIsSent: r.keyIsSent,
      sentKey: sentKey(r.key),
      sentAt: r.sentAt,
      answerBy: r.answerBy,
      lateMs: r.lateMs,
      lookedAt: r.lookedAt,
      lookAt: r.lookAt,
      isAnswered: r.answeredAt !== null,
      undoes: r.undoes,
      note: r.note,
      endedBy: r.settledBy,
      contradiction: r.contradiction as Contradiction | null,
      notedBy: r.notedBy,
      waitsFor: r.waitsFor,
    }
  }

  private async wholeResult(areaId: string, result: Promise<RowResult>): Promise<EvidenceResult> {
    const { kind, attempt } = await result
    return { kind, attempt: await this.whole(areaId, attempt) }
  }

  /** Keeps a large output outside of the transaction. That it happened must not be lost when the output cannot be kept. `head`: of one that does not lie in its row. */
  private async keepOutput(areaId: string, attemptId: string, output: Json, knownRun?: string): Promise<{ output: Kept; head?: Json; problem?: Problem }> {
    const runId = knownRun ?? (await this.store.inArea(areaId, (tx) => getAttempt(tx, attemptId), 'ledger.get'))?.runId
    if (runId === undefined) throw noSuchAttempt()
    try {
      const kept = await this.store.keep(areaId, `runs/${runId}`, output)
      return { output: kept, ...(!('inline' in kept) && { head: headOf(output) }) }
    } catch (err) {
      // what the system called it is most of what somebody needs to look there
      return { output: { inline: null }, head: headOf(output), problem: { code: 'output_not_kept', message: `It was done. Its answer could not be kept (${err instanceof Error ? err.name : typeof err}).` } }
    }
  }

  /** Reads and holds the attempt for `work`. */
  private async change<T>(areaId: string, attemptId: string, name: string, work: (tx: AreaTx, a: AttemptRow, now: Date) => Promise<T>): Promise<T> {
    return this.store.inArea(
      areaId,
      async (tx) => {
        const attempt = await lockAttempt(tx, attemptId)
        if (!attempt) throw noSuchAttempt()
        return work(tx, attempt, this.now())
      },
      name,
    )
  }

  private async happened(tx: AreaTx, a: AttemptRow, now: Date, from: EvidenceFrom, times: number, { kept, ...seen }: { output: Kept; problem?: Problem; notes: string[]; kept?: KeptThere }): Promise<RowResult> {
    const isOpen = a.state === 'sent' || a.state === 'unknown'
    const kind: ContradictionKind | null = times > 1 ? 'more_than_once' : a.state === 'failed' ? 'happened_after_all' : null
    if (!isOpen && kind === null) return this.lookedAgain(tx, a, now, from)
    const before = a.contradiction as Contradiction | null
    if (before?.kind === kind && before.times >= times) return { kind: 'same', attempt: a }

    // what the system answered to the call says more than what a look read
    const output = a.answeredAt !== null && a.output ? { output: a.output, notes: a.notes, ...(a.state === 'sent' && a.problem ? { problem: a.problem } : {}) } : seen
    const settled = isOpen ? await this.end(tx, a, now, { state: 'done', settledBy: from, ...output, otherwise: kept?.fields ?? [] }) : null
    if (isOpen && kept) await this.noteKept(tx, a, kept, now)
    if (kind === null) {
      const grave = (kept?.fields ?? []).filter(({ isForPerson }) => isForPerson)
      if (!isOpen || grave.length === 0) return { kind: 'settled', attempt: settled! }
      // it happened once, and counts once: whoever is asked looks at what stands there
      return this.contradict(tx, a, { kind: 'kept_otherwise', at: now.toISOString(), from, times: 1, message: `It was done, and something else stands there than what was sent, in ${grave.map(({ field }) => `"${field}"`).join(', ')}.` }, true)
    }
    const message = kind === 'more_than_once' ? `The business system did it ${times} times.` : `It counted as failed (${a.problem?.message ?? 'without a reason'}), and it happened after all.`
    const contradiction = await this.contradict(tx, a, { kind, at: now.toISOString(), from, times, message })
    // the limit counts what really left the house, also when that is more than it allows
    await countReservations(tx, a.id, times, now)
    return contradiction
  }

  private async didNotHappen(tx: AreaTx, a: AttemptRow, now: Date, from: EvidenceFrom, seen: Problem): Promise<RowResult> {
    if (a.state === 'unknown' && a.answeredAt !== null) return this.lookedAgain(tx, a, now, from)
    if (a.state === 'sent' || a.state === 'unknown') return { kind: 'settled', attempt: await this.end(tx, a, now, { state: 'failed', settledBy: from, problem: problemOf(seen) }) }
    // somebody may have undone it since; only against the word of a person does a look say something new
    if (a.state === 'done' && a.settledBy === 'person' && a.contradiction === null) {
      return this.contradict(tx, a, { kind: 'did_not_happen', at: now.toISOString(), from, times: 0, message: `A person said that it happened, and the business system shows nothing: ${cut(seen.message)}` })
    }
    return this.lookedAgain(tx, a, now, from)
  }

  /** What the system keeps otherwise is known before the next one. */
  private async noteKept(tx: AreaTx, a: AttemptRow, { package: name, connection, fields, whole }: KeptThere, now: Date): Promise<void> {
    const of = { package: name, action: a.action, connection }
    if (fields.length > 0) await noteOtherwise(tx, of, fields, { runId: a.runId, attemptId: a.id, at: now })
    if (whole.length > 0) await otherwiseIsOver(tx, of, whole, now)
  }

  private async contradict(tx: AreaTx, a: AttemptRow, contradiction: Contradiction, looksOn = false): Promise<RowResult> {
    const attempt = (await contradictAttempt(tx, a.id, contradiction, looksOn))!
    await this.onChange(tx, { what: 'contradicted', attempt })
    return { kind: 'contradiction', attempt }
  }

  /**
   * Nothing new. After a look, the next one comes later. A look that was not due went on beside another one, and counts as the same. One that
   * the system did not answer (`hasSeen`) comes again soon when the attempt is over: its work can come while the system cannot be read.
   */
  private async lookedAgain(tx: AreaTx, a: AttemptRow, now: Date, from: EvidenceFrom, hasSeen = true): Promise<RowResult> {
    if (from === 'answer' || a.lookAt === null || a.lookAt > now) return { kind: 'same', attempt: a }
    const again = hasSeen || a.state === 'unknown' ? null : lookAgainIn(now.getTime() - a.changedAt.getTime())
    const looks = again === null ? a.looks + 1 : a.looks
    // whatever the reason for the first look was, the later ones belong to it
    const wait = again ?? nextLookIn(a.state, a.settledBy, looks, true)
    return { kind: 'same', attempt: (await markAttemptLooked(tx, a.id, { answerBy: a.answerBy, keyIsSent: a.keyIsSent, looks, lookedAt: a.lookedAt, lookAt: wait === null ? null : later(now, wait) }))! }
  }

  private async end(tx: AreaTx, a: AttemptRow, now: Date, end: Omit<AttemptEnd, 'at' | 'lookAt'>): Promise<AttemptRow> {
    const isAnother = await wentOutBefore(tx, { id: a.id, action: a.action, keys: [a.key, ...this.forgotten(a.key)] }, { since: later(now, -DOUBT_MS), looks: SETTLED_LOOKS_MS.length, unseenSince: later(now, -UNSEEN_MS) })
    // a call that never left is not looked at, unless the work of the one before it can still come
    const wait = a.state === 'claimed' && !isAnother ? null : nextLookIn(end.state, end.settledBy, 0, isAnother)
    const attempt = (await endAttempt(tx, a, { ...end, ...(end.problem ? { problem: problemOf(end.problem) } : {}), ...(end.said ? { said: { ...end.said, saw: cut(end.said.saw) } } : {}), at: now, lookAt: wait === null ? null : later(now, wait) }))!
    await this.onChange(tx, { what: 'ended', attempt })
    if (end.state !== 'unknown') await countReservations(tx, a.id, end.state === 'done' ? 1 : 0, now)
    return attempt
  }
}

/** Whether this answer, kept as `now`, is the one in the row. Its numbers were picked when it came there. */
const hasAlready = (row: Kept | undefined, now: Kept, answer: Json): boolean => row !== undefined && ('inline' in row ? row.inline !== null && Bun.deepEquals(row.inline, answer) : 'digest' in now && now.digest === row.digest)

function assertWhole({ person, where, words }: CouldNotTell): void {
  const missing = person.trim() === '' ? 'the person' : where.trim() === '' ? 'the place where the person looked' : words.trim() === '' ? 'what the person saw' : null
  if (missing) throw new TypeError(`ledger: an answer needs ${missing}`)
}

/** Whatever a system says, nobody waits longer for the next call. */
const MOST_CLEAR_MS = 5 * 60_000

/** So long after a failure that only a look or a person saw, its work can still come. */
const DOUBT_MS = SETTLED_LOOKS_MS.reduce((sum, ms) => sum + ms, 0)

const isSpelledAlike = (key: readonly string[], other: readonly string[]): boolean => key.length === other.length && key.every((part, at) => spelled(part) === spelled(other[at]!))
const noSuchAttempt = (): Error => new Error('ledger: there is no such attempt')
const later = (time: Date, ms: number): Date => new Date(time.getTime() + ms)

const MAX_MESSAGE = 4_000
/** A text of a business system or a person for a row: PostgreSQL takes no null byte and no half of a character of two. */
const cut = (text: string): string => (text.length > MAX_MESSAGE ? `${startOf(text, MAX_MESSAGE - 1)}…` : text).replaceAll('\0', '\uFFFD').toWellFormed()
const problemOf = (p: Problem): Problem => ({ code: cut(p.code), message: cut(p.message), ...(p.details === undefined ? {} : { details: p.details }) })

/** The limits with their windows, in the one order in which counters are locked. Refuses an amount that is none. */
function inOrder(limits: readonly LimitUse[], now: Date, caseId: string): Array<{ use: LimitUse; counterId: string; window: Window }> {
  const all = limits.map((use) => {
    if (!isAmount(use.max)) throw new TypeError(`ledger: the limit ${use.counter} has no amount`)
    if (!isAmount(use.amount)) throw new Without({ kind: 'refused', code: 'bad_amount', message: 'The amount has to be 0 or more, in digits, with at most 6 digits after the point, for example "120.50".' })
    const window = windowOf(use.per, now, use.timeZone, caseId)
    return { use, window, counterId: counterIdOf(use.counter, window) }
  })
  all.sort((a, b) => (a.counterId < b.counterId ? -1 : 1))
  for (const [i, { counterId, use }] of all.entries()) if (i > 0 && all[i - 1]!.counterId === counterId) throw new TypeError(`ledger: the limit ${use.counter} is named twice`)
  return all
}
