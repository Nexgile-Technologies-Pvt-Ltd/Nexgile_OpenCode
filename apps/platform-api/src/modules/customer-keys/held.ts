/**
 * The customers' keys as one process uses them (CTL-9): the keyring asks here when a data key lies under one. Nothing of a data key stays here; what stays is the
 * sign-in of each key for at most five minutes, and for a few seconds that it failed.
 *
 * How long something can be read after the right was taken away, when this process heard nothing of it: a sign-in that is five minutes old opens the key once
 * more at most, and what it opened is kept for five minutes, or for ten while the key service does not answer: never more than fifteen.
 */
import type { OrgTx } from '@nexgile/db'
import type { CustomerKeySettings } from '@nexgile/platform-client'
import type { Logger } from '../../observability/logger.ts'
import { type CustomersKeys, KeyUnavailableError, type WrappedKey } from '../keys/provider.ts'
import { type CloudDeps, CustomerKeyAt, CustomerKeyError } from './cloud.ts'
import { keyPlaceIn } from './store.ts'

/** A key that said no, or nothing, is not asked again by every request. */
const FAILED_MS = 5_000
/**
 * So long whoever holds a connection to the database waits for a data key, counted from when the key service was asked. All organisations share the connections: a
 * service that says nothing takes up to a quarter of a minute to be given up, and the requests of its organisation alone would hold them all for that long.
 */
export const HOLDS_MOST_MS = 2_000
/** Keys with their sign-in in memory; the one that was used longest ago goes first. */
const HELD_MAX = 2_000

/**
 * What lies in `org_keys` inside the platform's own wrapping. A first byte for the form, then the lengths of `iv` and `tag`, then the three: Azure needs them,
 * the two others keep everything in the ciphertext. Which key wrapped it is not in it: that is `customer_key_id`.
 */
export function pack({ iv, tag, ciphertext }: Pick<WrappedKey, 'iv' | 'tag' | 'ciphertext'>): Uint8Array {
  return new Uint8Array(Buffer.concat([Uint8Array.of(1, iv.length, tag.length), iv, tag, ciphertext]))
}
export function unpack(packed: Uint8Array, kekId: string): WrappedKey {
  const [form, iv = 0, tag = 0] = packed
  if (form !== 1 || packed.length <= 3 + iv + tag) throw new KeyUnavailableError('decrypt_failed')
  return { kekId, iv: packed.slice(3, 3 + iv), tag: packed.slice(3 + iv, 3 + iv + tag), ciphertext: packed.slice(3 + iv + tag) }
}

interface Held {
  orgId: string
  at: CustomerKeyAt
  failed: { until: number; error: CustomerKeyError } | null
  /** One call at a time for the same data key, however many wait for it, and when it began. */
  asked: Map<string, { since: number; dek: Promise<Uint8Array> }>
}

export interface HeldDeps extends CloudDeps {
  logger: Logger
}

export class HeldCustomerKeys implements CustomersKeys {
  private readonly held = new Map<string, Held>()
  constructor(private readonly deps: HeldDeps) {}

  /** A key that nobody saved yet, or that is asked anew: nothing of it is kept. */
  fresh(orgId: string, organization: string, settings: CustomerKeySettings): CustomerKeyAt {
    return new CustomerKeyAt(this.deps, { orgId, organization, settings })
  }

  forget(orgId: string): void {
    for (const [id, one] of this.held) if (one.orgId === orgId) this.held.delete(id)
  }
  forgetAll(): void {
    this.held.clear()
  }

  async forNew(tx: OrgTx): Promise<string | null> {
    const [row] = await tx.named('customer_keys.for_new')<{ id: string }>`select id from org_customer_keys where org_id = ${tx.orgId} and state in ('moving_in', 'in_use') for share`
    return row?.id ?? null
  }

  async wrap(tx: OrgTx, keyId: string, dek: Uint8Array, aad: string): Promise<Uint8Array> {
    const one = await this.of(tx, keyId)
    return this.guard(tx.orgId, one, async () => pack(await one.at.wrap(dek, aad)))
  }

  async unwrap(tx: OrgTx | string, keyId: string, packed: Uint8Array, aad: string): Promise<Uint8Array> {
    const one = typeof tx === 'string' ? this.held.get(keyId) : await this.of(tx, keyId)
    // only what is not in memory needs the database: whoever has no transaction asks again with one
    if (!one) throw new KeyUnavailableError('own_key_no_answer')
    let asked = one.asked.get(aad)
    if (!asked) {
      asked = { since: performance.now(), dek: this.guard(one.orgId, one, () => one.at.unwrap(unpack(packed, one.at.place.settings.key), aad)).finally(() => one.asked.delete(aad)) }
      one.asked.set(aad, asked)
    }
    // a copy for each: whoever is done with a data key overwrites it
    return new Uint8Array(await (typeof tx === 'string' ? asked.dek : inTime(asked.dek, asked.since + HOLDS_MOST_MS - performance.now())))
  }

  private async of(tx: OrgTx, keyId: string): Promise<Held> {
    const known = this.held.get(keyId)
    if (known) {
      this.held.delete(keyId)
      this.held.set(keyId, known)
      return known
    }
    const place = await keyPlaceIn(tx, keyId)
    if (!place) throw new KeyUnavailableError('missing_key')
    while (this.held.size >= HELD_MAX) this.held.delete(this.held.keys().next().value!)
    const one: Held = { orgId: tx.orgId, at: new CustomerKeyAt(this.deps, place), failed: null, asked: new Map() }
    this.held.set(keyId, one)
    return one
  }

  private async guard<T>(orgId: string, one: Held, work: () => Promise<T>): Promise<T> {
    if (one.failed && one.failed.until > this.deps.now()) throw unavailable(one.failed.error)
    try {
      const done = await work()
      one.failed = null
      return done
    } catch (error) {
      if (!(error instanceof CustomerKeyError)) throw error
      one.failed = { until: this.deps.now() + FAILED_MS, error }
      this.deps.logger.warn("An organisation's own key did not do what it was asked", { event: 'customer_key_failed', org_id: orgId, fault: error.fault, said: error.said })
      throw unavailable(error)
    }
  }
}

const unavailable = (error: CustomerKeyError): KeyUnavailableError => new KeyUnavailableError(error.isRefusal ? 'own_key_refused' : 'own_key_no_answer', undefined, error.fault)

/** What comes within `ms`, else that nobody answered. The call goes on: whoever waits for it without a connection gets what it brings. */
function inTime<T>(answer: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(unavailable(new CustomerKeyError('no_answer', null))), Math.max(0, ms))
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}
