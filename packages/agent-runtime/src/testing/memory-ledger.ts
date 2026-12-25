import {
  type Actor,
  type Attempt,
  type Claim,
  type ClaimResult,
  type Clock,
  type Ledger,
  LedgerRefused,
  type Settlement,
} from '../contracts/index.ts'
// The pure parts of the ledger, file by file: its index brings the database
import { isAmount } from '../ledger/amount.ts'
import { inputDigest, isUsableKey, keyDigest } from '../ledger/key.ts'
import { windowOf } from '../ledger/window.ts'
import { ManualClock } from './manual-clock.ts'

const DIGITS = 6
/** An amount in millionths, so that nothing is rounded. */
const units = (amount: string): bigint => {
  const [whole, part = ''] = amount.split('.')
  return BigInt(whole + part.padEnd(DIGITS, '0'))
}
const amountOf = (value: bigint): string => {
  const text = value.toString().padStart(DIGITS + 1, '0')
  return `${text.slice(0, -DIGITS)}.${text.slice(-DIGITS)}`.replace(/\.?0+$/, '')
}

interface Kept {
  attempt: Attempt
  key: string
  input: string
  keyIsSent: boolean
  uses: Array<{ counter: string; amount: bigint }>
}

/** What a ledger has written down. It outlives the ledger, as a database does. */
export class MemoryLedgerStore {
  readonly attempts: Kept[] = []
  /** What is reserved and confirmed, by area, counter and window. */
  readonly counters = new Map<string, { currency: string | null; used: bigint }>()
}

/** A ledger without a database. `ledgerTests` hold it to the same promises as the real one. */
export class MemoryLedger implements Ledger {
  /** Set it to see what happens when the database does not answer: every method rejects with it. */
  broken: Error | null = null

  constructor(
    private readonly clock: Clock = new ManualClock(),
    readonly store = new MemoryLedgerStore(),
  ) {}

  async claim(claim: Claim): Promise<ClaimResult> {
    this.answers()
    const { scope, actionId } = claim
    if (!isUsableKey(claim.key)) throw new TypeError('ledger: a key field has no value that can be used')
    const key = keyDigest(scope.areaId, actionId, claim.key)
    const input = inputDigest(claim.input)
    const holder = this.holderOf(key)
    if (holder) return { kind: holder.input === input ? 'exists' : 'key_reused', attempt: structuredClone(holder.attempt) }

    const now = this.clock.now()
    const uses: Kept['uses'] = []
    for (const use of claim.limits) {
      if (!isAmount(use.max)) throw new TypeError(`ledger: the limit ${use.counter} has no amount`)
      if (!isAmount(use.amount)) return { kind: 'refused', code: 'bad_amount', message: 'The amount has to be 0 or more, in digits, for example "120.50".' }
      const counter = JSON.stringify([scope.areaId, use.counter, windowOf(use.per, now, use.timeZone, scope.caseId).key])
      if (uses.some(one => one.counter === counter)) throw new TypeError(`ledger: the limit ${use.counter} is named twice`)
      const kept = this.store.counters.get(counter)
      if (kept && kept.currency !== use.currency) return { kind: 'refused', code: 'other_currency', message: `This limit counts ${kept.currency ?? 'pieces'}. An amount in ${use.currency ?? 'no currency'} is not converted.` }
      const left = units(use.max) - (kept?.used ?? 0n)
      if (units(use.amount) > left) return { kind: 'over_limit', counter: use.counter, left: amountOf(left > 0n ? left : 0n) }
      uses.push({ counter, amount: units(use.amount) })
    }
    // Nothing stands in the way any more: from here on, all of it or nothing
    for (const [at, { counter, amount }] of uses.entries()) {
      const used = this.store.counters.get(counter)?.used ?? 0n
      this.store.counters.set(counter, { currency: claim.limits[at]!.currency, used: used + amount })
    }
    const time = now.toISOString()
    const attempt: Attempt = {
      attemptId: `attempt-${this.store.attempts.length + 1}`,
      scope: { ...scope },
      requestKey: claim.requestKey,
      actionId,
      key: [...claim.key],
      state: 'claimed',
      sent: 0,
      output: null,
      problem: null,
      settledBy: null,
      claimedAt: time,
      changedAt: time,
    }
    this.store.attempts.push({ attempt, key, input, keyIsSent: claim.keyIsSent, uses })
    return { kind: 'claimed', attempt: structuredClone(attempt) }
  }

  async send(areaId: string, attemptId: string): Promise<Attempt> {
    const kept = this.find(areaId, attemptId)
    const { state } = kept.attempt
    if (state !== 'claimed' && state !== 'sent') throw new LedgerRefused(attemptId, state, 'sent', 'it is over')
    if (state === 'sent' && !kept.keyIsSent) throw new LedgerRefused(attemptId, state, 'sent', 'the call may be on its way, and the system does not know its key')
    return this.change(kept, { state: 'sent', sent: kept.attempt.sent + 1 })
  }

  async settle(areaId: string, attemptId: string, settlement: Settlement, by?: { actor: Actor; saw: string }): Promise<Attempt> {
    const kept = this.find(areaId, attemptId)
    const { state } = kept.attempt
    const to = settlement.state
    if (state === to) return structuredClone(kept.attempt)
    const isPossible = state === 'sent' || (state === 'claimed' && to === 'failed') || (state === 'unknown' && by !== undefined)
    if (!isPossible) throw new LedgerRefused(attemptId, state, to, state === 'unknown' ? 'somebody has to say what they saw, and where' : state === 'claimed' ? 'it was not sent' : 'it has another end')
    if (to === 'failed') for (const { counter, amount } of kept.uses) this.store.counters.get(counter)!.used -= amount
    return this.change(kept, { state: to, output: settlement.state === 'done' ? settlement.output : null, problem: settlement.state === 'done' ? null : settlement.problem, settledBy: by ?? null })
  }

  async get(areaId: string, attemptId: string): Promise<Attempt | null> {
    this.answers()
    const kept = this.store.attempts.find(({ attempt }) => attempt.attemptId === attemptId && attempt.scope.areaId === areaId)
    return kept ? structuredClone(kept.attempt) : null
  }

  async open(areaId: string): Promise<Attempt[]> {
    this.answers()
    return this.store.attempts.filter(({ attempt }) => attempt.scope.areaId === areaId && attempt.state !== 'done' && attempt.state !== 'failed').map(({ attempt }) => structuredClone(attempt))
  }

  /** The attempt that has this key now, if there is one, and whether it has this input. Only a double can look without claiming. */
  async holder(claim: Pick<Claim, 'scope' | 'actionId' | 'key' | 'input'>): Promise<{ attempt: Attempt; sameInput: boolean } | null> {
    this.answers()
    const kept = this.holderOf(keyDigest(claim.scope.areaId, claim.actionId, claim.key))
    return kept ? { attempt: structuredClone(kept.attempt), sameInput: kept.input === inputDigest(claim.input) } : null
  }

  private holderOf(key: string): Kept | undefined {
    return this.store.attempts.find(kept => kept.key === key && kept.attempt.state !== 'failed')
  }

  private answers(): void {
    if (this.broken) throw this.broken
  }

  private find(areaId: string, attemptId: string): Kept {
    this.answers()
    const kept = this.store.attempts.find(({ attempt }) => attempt.attemptId === attemptId && attempt.scope.areaId === areaId)
    if (!kept) throw new Error('ledger: there is no such attempt')
    return kept
  }

  private change(kept: Kept, change: Partial<Attempt>): Attempt {
    Object.assign(kept.attempt, structuredClone(change), { changedAt: this.clock.now().toISOString() })
    return structuredClone(kept.attempt)
  }
}
