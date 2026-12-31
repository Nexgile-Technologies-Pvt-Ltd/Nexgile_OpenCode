/**
 * The platform's own key for web push (EVR-1): `push_keys`, made at first use and wrapped with the master key as the signing keys
 * are (modules/keys/signing.ts), so an operator has nothing to set up and the key goes with the database to another cloud. One
 * key is current. A browser gives its subscription to one key: after `rotate` (`scripts/keys.ts rotate-push`) the app subscribes again
 * when it is opened next, and devices of the key before get messages until then.
 *
 * Two secrets are derived from each key, so that nothing else is kept: `seal`, which seals the address and keys of the devices
 * that subscribed with it, and `arrival`, which signs the token with which a device says that a message arrived.
 */
import { createECDH, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { Db, Tx } from '@nexgile/db'
import { calculateJwkThumbprint } from 'jose'
import type { AuditSink } from '../../audit/sink.ts'
import { aeadOpen, aeadSeal, AEAD_IV_BYTES, AEAD_TAG_BYTES } from '../../modules/keys/aead.ts'
import { bytes } from '../../modules/keys/crypto.ts'
import type { KeyProvider } from '../../modules/keys/provider.ts'
import { pushKeyAad } from './key-aad.ts'
import type { PushSubscriptionKeys, VapidKey } from './web-push.ts'

export interface PushKey extends VapidKey {
  retired: boolean
  seal: Uint8Array
  arrival: Uint8Array
}

interface Row {
  kid: string
  public_key: string
  private_wrapped: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  kek_id: string
  retired_at: Date | null
}

/** What is kept of a subscription. */
export interface DeviceSecret extends PushSubscriptionKeys {
  endpoint: string
}

const KEPT_MS = 60_000

export class PushKeys {
  private rows: { list: Row[]; at: number } | null = null
  private readonly opened = new Map<string, PushKey>()

  constructor(
    private readonly db: Db,
    private readonly provider: KeyProvider,
    private readonly now: () => number = Date.now,
  ) {}

  private async list(fresh = false): Promise<Row[]> {
    if (!fresh && this.rows && performance.now() - this.rows.at < KEPT_MS) return this.rows.list
    const list = await this.db.system('push.keys', (tx) => tx.named('push.keys_list')<Row>`select kid, public_key, private_wrapped, iv, tag, kek_id, retired_at from push_keys order by created_at desc`, { name: 'push.keys_list' })
    this.rows = { list: [...list], at: performance.now() }
    return this.rows.list
  }

  private async open(row: Row): Promise<PushKey> {
    const kept = this.opened.get(row.kid)
    if (kept) return { ...kept, retired: row.retired_at !== null }
    const privateKey = await this.provider.unwrap({ kekId: row.kek_id, ciphertext: bytes(row.private_wrapped), iv: bytes(row.iv), tag: bytes(row.tag) }, pushKeyAad(row.kid))
    const derived = (info: string) => new Uint8Array(hkdfSync('sha256', privateKey, new Uint8Array(0), info, 32))
    const key: PushKey = { kid: row.kid, publicKey: row.public_key, privateKey, retired: row.retired_at !== null, seal: derived('nexgile push device'), arrival: derived('nexgile push arrival') }
    this.opened.set(row.kid, key)
    return key
  }

  /** The key that browsers subscribe with now; the first call on an empty table makes it. */
  async current(): Promise<PushKey> {
    const now = (await this.list()).find((r) => r.retired_at === null) ?? (await this.list(true)).find((r) => r.retired_at === null)
    if (now) return this.open(now)
    await this.db.system(
      'push.keys',
      async (tx) => {
        await lock(tx)
        const [other] = await tx.named('push.keys_current')`select kid from push_keys where retired_at is null`
        if (!other) await this.insert(tx)
      },
      { name: 'push.keys_make' },
    )
    const made = (await this.list(true)).find((r) => r.retired_at === null)
    if (!made) throw new Error('No key for push messages')
    return this.open(made)
  }

  /** The key of a device; null when it is gone (its devices are then of no use). */
  async byId(kid: string): Promise<PushKey | null> {
    const row = (await this.list()).find((r) => r.kid === kid) ?? (await this.list(true)).find((r) => r.kid === kid)
    return row ? this.open(row) : null
  }

  /** A new current key. With `leaked` the devices of the ones before get nothing any more: whoever has the old key could write to them. */
  async rotate(opts: { leaked?: boolean; audit?: AuditSink } = {}): Promise<{ kid: string; ended: number }> {
    const result = await this.db.system(
      'push.keys',
      async (tx) => {
        await lock(tx)
        const at = new Date(this.now())
        await tx.named('push.keys_retire')`update push_keys set retired_at = ${at} where retired_at is null`
        const kid = await this.insert(tx)
        const ended = opts.leaked ? (await tx.named('push.keys_end_devices')`update push_devices set ended_at = ${at}, ended_why = 'key', sealed = null where ended_at is null and kid <> ${kid} returning 1`).length : 0
        await opts.audit?.record(
          { orgId: null, actor: { type: 'operator', id: 'keys.ts' }, action: 'keys.push_rotated', target: { type: 'push_key', id: kid }, outcome: 'success', details: { leaked: opts.leaked === true, devices_ended: ended } },
          tx,
        )
        return { kid, ended }
      },
      { name: 'push.keys_rotate' },
    )
    this.rows = null
    return result
  }

  private async insert(tx: Tx): Promise<string> {
    const pair = createECDH('prime256v1')
    pair.generateKeys()
    const point = new Uint8Array(pair.getPublicKey())
    // the private key comes without its leading zeros
    const privateKey = new Uint8Array(Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32))
    const kid = await calculateJwkThumbprint({ kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) })
    const wrapped = await this.provider.wrap(privateKey, pushKeyAad(kid))
    await tx.named('push.keys_insert')`
      insert into push_keys (kid, public_key, private_wrapped, iv, tag, kek_id, created_at)
      values (${kid}, ${b64(point)}, ${wrapped.ciphertext}, ${wrapped.iv}, ${wrapped.tag}, ${wrapped.kekId}, ${new Date(this.now())})`
    return kid
  }
}

async function lock(tx: Tx): Promise<void> {
  await tx.named('push.keys_lock')`select pg_advisory_xact_lock(hashtextextended('push.keys', 0))`
}

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64url')

// ─── What is kept of a device ───────────────────────────────────────────────

/** IV, tag and ciphertext in one column; the associated data is the device's id. */
export function sealDevice(key: Pick<PushKey, 'seal'>, deviceId: string, secret: DeviceSecret): Uint8Array {
  const s = aeadSeal(key.seal, new TextEncoder().encode(JSON.stringify([secret.endpoint, secret.p256dh, secret.auth])), `push-device:${deviceId}`)
  return new Uint8Array(Buffer.concat([s.iv, s.tag, s.ciphertext]))
}

export function openDevice(key: Pick<PushKey, 'seal'>, deviceId: string, sealed: Uint8Array): DeviceSecret {
  const b = bytes(sealed)
  const iv = b.subarray(0, AEAD_IV_BYTES)
  const tag = b.subarray(AEAD_IV_BYTES, AEAD_IV_BYTES + AEAD_TAG_BYTES)
  const plain = aeadOpen(key.seal, { iv, tag, ciphertext: b.subarray(AEAD_IV_BYTES + AEAD_TAG_BYTES) }, `push-device:${deviceId}`)
  const [endpoint, p256dh, auth] = JSON.parse(new TextDecoder().decode(plain)) as [string, string, string]
  return { endpoint, p256dh, auth }
}

// ─── "It arrived" ───────────────────────────────────────────────────────────

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** In the place of a message: the one that the person sends to try a device. */
export const TRY_MESSAGE = 'try'

export interface Arrival {
  kid: string
  deviceId: string
  /** Null for a message that only tried the device. */
  message: { orgId: string; id: string } | null
}

const mac = (key: Uint8Array, text: string): Uint8Array => new Uint8Array(createHmac('sha256', key).update(text, 'utf8').digest())

/** The token in a message with which its device says that it arrived. It says only that: it reads nothing and answers nothing. */
export function arrivalToken(key: Pick<PushKey, 'kid' | 'arrival'>, deviceId: string, message: { orgId: string; id: string } | null): string {
  const text = [key.kid, deviceId, message ? `${message.orgId}/${message.id}` : TRY_MESSAGE].join('.')
  return `${text}.${b64(mac(key.arrival, text))}`
}

/** What a token says, before its signature is checked; null when it is none. */
export function readArrivalToken(token: string): (Arrival & { text: string; signature: Uint8Array }) | null {
  const parts = token.split('.')
  if (parts.length !== 4) return null
  const [kid, deviceId, about, signature] = parts as [string, string, string, string]
  if (!/^[A-Za-z0-9_-]{43}$/.test(kid) || !ID.test(deviceId) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null
  const ids = about.split('/')
  if (about !== TRY_MESSAGE && !(ids.length === 2 && ids.every((id) => ID.test(id)))) return null
  return { kid, deviceId, message: about === TRY_MESSAGE ? null : { orgId: ids[0]!, id: ids[1]! }, text: [kid, deviceId, about].join('.'), signature: new Uint8Array(Buffer.from(signature, 'base64url')) }
}

export function arrivalIsFrom(key: Pick<PushKey, 'arrival'>, arrival: { text: string; signature: Uint8Array }): boolean {
  const want = mac(key.arrival, arrival.text)
  return want.length === arrival.signature.length && timingSafeEqual(want, arrival.signature)
}
