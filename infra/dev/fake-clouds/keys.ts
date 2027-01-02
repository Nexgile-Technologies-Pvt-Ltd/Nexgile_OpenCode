/**
 * The keys of the made-up clouds (CTL-9): what stands behind Amazon's Key Management Service, Google's Cloud KMS and Azure's Key Vault alike. Each key has versions that
 * encrypt for real, a state that its owner changes, and the record that the real services keep of every use. How each of them is asked, what it checks and what it
 * says stands in its own file, with the documents.
 */
import { constants, createCipheriv, createDecipheriv, generateKeyPairSync, type KeyObject, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto'

export type KeyUse = 'wrap' | 'unwrap' | 'describe'
/** `leaving`: it waits for its deletion. `gone`: it was deleted. */
export type KeyStanding = 'on' | 'off' | 'leaving' | 'gone'

export interface KeyRecord {
  at: string
  use: KeyUse
  /** Who asked, as the cloud knows them. */
  who: string
  /** What the key was used for, where the cloud writes it down: the context, or the bytes beside the text. */
  context: string | null
  /** Null: it did what it was asked. */
  refused: string | null
}

interface Version {
  id: string
  secret: Uint8Array
  pair?: { privateKey: KeyObject; publicKey: KeyObject }
  isOn: boolean
}

export class FakeKey {
  standing: KeyStanding = 'on'
  versions: Version[] = []
  readonly records: KeyRecord[] = []
  /** The next calls that are answered with this status, as a service with too much to do answers. */
  failing: { times: number; status: number } | null = null
  /** How long each answer takes. */
  slowMs = 0

  constructor(readonly name: string, private readonly kind: 'aes' | 'rsa') {
    this.turn()
  }

  /** A new version, which new texts are encrypted with; the old ones still open what they closed. */
  turn(): string {
    const id = this.kind === 'aes' ? String(this.versions.length + 1) : crypto.randomUUID().replaceAll('-', '')
    this.versions.push({ id, secret: new Uint8Array(randomBytes(32)), isOn: true, ...(this.kind === 'rsa' && { pair: generateKeyPairSync('rsa', { modulusLength: 2048 }) }) })
    return id
  }
  get now(): Version {
    return this.versions.at(-1)!
  }
  version(id: string): Version | undefined {
    return this.versions.find((one) => one.id === id)
  }

  /** The number of the version, the nonce, the text and its tag; `beside` has to be the same to open it. */
  close(plain: Uint8Array, beside: string): Uint8Array {
    const { secret } = this.now
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', secret, nonce)
    cipher.setAAD(Buffer.from(beside))
    const text = Buffer.concat([cipher.update(plain), cipher.final()])
    const number = Buffer.alloc(4)
    number.writeUInt32BE(this.versions.length)
    return new Uint8Array(Buffer.concat([number, nonce, text, cipher.getAuthTag()]))
  }
  /** Null: this key did not close it, or not with this beside it. */
  open(closed: Uint8Array, beside: string): { plain: Uint8Array; version: Version } | null {
    if (closed.length < 4 + 12 + 16) return null
    const from = Buffer.from(closed)
    const version = this.versions[from.readUInt32BE() - 1]
    if (!version) return null
    try {
      const cipher = createDecipheriv('aes-256-gcm', version.secret, from.subarray(4, 16), { authTagLength: 16 })
      cipher.setAAD(Buffer.from(beside))
      cipher.setAuthTag(from.subarray(-16))
      return { plain: new Uint8Array(Buffer.concat([cipher.update(from.subarray(16, -16)), cipher.final()])), version }
    } catch {
      return null
    }
  }

  private static readonly OAEP = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' } as const
  closeFor(version: Version, plain: Uint8Array): Uint8Array {
    return new Uint8Array(publicEncrypt({ key: version.pair!.publicKey, ...FakeKey.OAEP }, plain))
  }
  openFor(version: Version, closed: Uint8Array): Uint8Array | null {
    try {
      return new Uint8Array(privateDecrypt({ key: version.pair!.privateKey, ...FakeKey.OAEP }, closed))
    } catch {
      return null
    }
  }

  write(use: KeyUse, who: string, context: string | null, refused: string | null, now: number): void {
    this.records.push({ at: new Date(now).toISOString(), use, who, context, refused })
    if (this.records.length > 5_000) this.records.splice(0, 1_000)
  }

  /** The status that this call fails with, as the developer asked for it; null: it is answered. */
  async trouble(): Promise<number | null> {
    if (this.slowMs > 0) await Bun.sleep(this.slowMs)
    if (!this.failing || this.failing.times <= 0) return null
    this.failing.times -= 1
    return this.failing.status
  }

  change({ standing, turn, slowMs, failing, versionsOff }: KeyChange): void {
    if (standing) this.standing = standing
    if (turn) this.turn()
    if (slowMs !== undefined) this.slowMs = slowMs
    if (failing !== undefined) this.failing = failing
    if (versionsOff) for (const version of this.versions) version.isOn = !versionsOff.includes(version.id)
  }

  /** As it may be shown: nothing of what it encrypts with. */
  shown() {
    return { name: this.name, standing: this.standing, versions: this.versions.map(({ id, isOn }) => ({ id, isOn })), failing: this.failing, slowMs: this.slowMs, records: this.records.slice(-200) }
  }
}

/** What somebody does with a key in the console of their cloud, and what a bad day does to it (`POST /_dev/key`). */
export interface KeyChange {
  standing?: KeyStanding
  turn?: true
  slowMs?: number
  failing?: { times: number; status: number } | null
  /** The versions that are switched off; all others are on. */
  versionsOff?: string[]
}

export type Keys = Map<string, FakeKey>
/** Those that are named, as they were before where they were there already: changing who may use a key does not change the key. */
export function keysNamed(names: readonly string[], kind: 'aes' | 'rsa'): Keys {
  return new Map(names.map((name) => [name, new FakeKey(name, kind)]))
}
