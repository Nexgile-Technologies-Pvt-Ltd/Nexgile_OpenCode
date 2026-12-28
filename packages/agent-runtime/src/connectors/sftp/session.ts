/**
 * One connection to a server over SSH, and what SFTP does on it (https://datatracker.ietf.org/doc/html/draft-ietf-secsh-filexfer-02, version 3, which
 * nearly every server speaks). The driver is `ssh2`. It is opened for one call and closed after it.
 */
import { createHash, createPrivateKey } from 'node:crypto'
import { connect } from 'node:net'
import ssh2, { type Client, type SFTPWrapper, type Stats } from 'ssh2'
import { z } from 'zod'
import { within } from '../deadline.ts'
import { CallFailure, networkFailure, SIGN_IN_NEEDED } from '../failure.ts'
import type { SftpSettings } from './settings.ts'

/** Each question asks for so much, which every server gives. So many are on their way at once: a file does not wait for the way there and back each time. */
const PART_BYTES = 32 * 1024
const ON_THE_WAY = 24

const KeySchema = z.strictObject({ private_key: z.string().max(100_000), private_key_password: z.string().max(10_000).optional() })
const STATUS = { eof: 1, noSuchFile: 2, permissionDenied: 3, failure: 4, noConnection: 6, connectionLost: 7, unsupported: 8 }

/** The server says no. `status` is its number for it. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'Refusal'
  }
  get isMissing(): boolean {
    return this.status === STATUS.noSuchFile
  }
}

export interface Entry {
  name: string
  size: number | null
  changedAt: string | null
  is: 'file' | 'folder' | 'other'
}

type SignIn = { password: string } | { privateKey: string; passphrase?: string }

/** Rejects with what is wrong, and never says what is there. */
export function signInOf({ sign_in: way = 'password' }: SftpSettings, secret: string, system: string): SignIn {
  if (way === 'password') return { password: secret }
  const bad = (why: string) => new CallFailure('not_sent', 'bad_connection', `The secret of the connection to ${system} ${why}`)
  const given = KeySchema.safeParse(jsonIn(secret) ?? { private_key: secret })
  if (!given.success) throw bad('has to be a private key, or JSON with the fields "private_key" and, when the key is locked, "private_key_password".')
  const { private_key: text, private_key_password: passphrase } = given.data
  const usable = keyFor(text, passphrase)
  if (usable === null) throw bad('is no private key that can be read. It has to be one of OpenSSH or PEM, and a locked one needs its password.')
  return { privateKey: usable, ...(passphrase !== undefined && { passphrase }) }
}

const isKey = (text: string, passphrase?: string): boolean => !(ssh2.utils.parseKey(text, passphrase) instanceof Error)
/** The driver knows the forms of OpenSSH. A key in the general form (PKCS #8) becomes one of them, when there is one for its kind. */
function keyFor(text: string, passphrase: string | undefined): string | null {
  if (isKey(text, passphrase)) return text
  try {
    const key = createPrivateKey({ key: text, ...(passphrase !== undefined && { passphrase }) })
    const own = key.export({ type: key.asymmetricKeyType === 'ec' ? 'sec1' : 'pkcs1', format: 'pem' } as { type: 'pkcs1'; format: 'pem' }) as string
    return isKey(own) ? own : null
  } catch {
    return null
  }
}

function jsonIn(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

const fingerprintOf = (key: Buffer): string => `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
const entryOf = (name: string, stats: Pick<Stats, 'mode' | 'size' | 'mtime'>): Entry => {
  // a server may leave out what kind of thing it is. Then the first letter of nothing helps, and it is taken for something else
  const kind = (stats.mode ?? 0) & 0o170000
  return { name, size: stats.size ?? null, changedAt: stats.mtime ? new Date(stats.mtime * 1000).toISOString().replace('.000Z', 'Z') : null, is: kind === 0o100000 ? 'file' : kind === 0o040000 ? 'folder' : 'other' }
}

export class Session {
  /** Rejects when the connection ends by itself. */
  private readonly lost: Promise<never>

  private constructor(
    private readonly client: Client,
    private readonly sftp: SFTPWrapper,
    private readonly signal: AbortSignal,
    private readonly system: string,
    lost: Promise<never>,
  ) {
    this.lost = lost
  }

  /** `step` hears how far it got: for the test of a connection. */
  static async open(settings: SftpSettings, signIn: SignIn, { system, signal, step }: { system: string; signal: AbortSignal; step?(what: 'reached' | 'known'): void }): Promise<Session> {
    const client = new ssh2.Client()
    const gone = Promise.withResolvers<never>()
    gone.promise.catch(() => {})
    let shown: string | null = null
    let isIn = false
    const socket = connect({ host: settings.host, port: settings.port ?? 22 })
    try {
      const ready = new Promise<void>((resolve, reject) => {
        const failed = (error: unknown) => {
          const why = isIn ? new CallFailure('not_known', 'connection_lost', `The connection to ${system} broke before the answer was there.`, true) : error instanceof CallFailure ? error : failureOf(error, system, shown, settings)
          reject(why)
          gone.reject(why)
        }
        socket.once('error', failed)
        client.on('error', failed)
        client.once('close', () => failed(new Error('closed')))
        client.once('ready', () => {
          isIn = true
          resolve()
        })
        // many servers ask for the password in a conversation
        client.on('keyboard-interactive', (_name, _words, _language, prompts, answer) => answer(prompts.map(() => ('password' in signIn ? signIn.password : ''))))
        socket.once('connect', () => {
          step?.('reached')
          client.connect({
            sock: socket, username: settings.user, ...signIn, tryKeyboard: 'password' in signIn, readyTimeout: 0, keepaliveInterval: 10_000, keepaliveCountMax: 3,
            hostVerifier: (key: Buffer) => {
              shown = fingerprintOf(key)
              const isKnown = shown === settings.host_key || shown === settings.next_host_key
              try {
                if (isKnown) step?.('known')
              } catch (error) {
                // whoever only asks for the key goes no further
                failed(error)
                return false
              }
              return isKnown
            },
          })
        })
      })
      await within(ready, signal)
      const sftp = await within(Promise.race([gone.promise, new Promise<SFTPWrapper>((resolve, reject) => client.sftp((error, own) => (error ? reject(new CallFailure('not_sent', 'server_refused', `${system} takes the account and gives it no files: it has no SFTP for it.`)) : resolve(own))))]), signal)
      return new Session(client, sftp, signal, system, gone.promise)
    } catch (error) {
      client.destroy()
      socket.destroy()
      throw error
    }
  }

  close(): void {
    this.client.end()
    // a server that says nothing more is not waited for
    setTimeout(() => this.client.destroy(), 1_000).unref()
  }

  destroy(): void {
    this.client.destroy()
  }

  /** The true path, without links and "..". */
  realPath(path: string): Promise<string> {
    return this.ask((done) => this.sftp.realpath(path, done))
  }

  /** Null: there is nothing. What a link points to is not looked at. */
  async entry(path: string, name: string): Promise<Entry | null> {
    try {
      return entryOf(name, await this.ask<Stats>((done) => this.sftp.lstat(path, done)))
    } catch (error) {
      if (error instanceof Refusal && error.isMissing) return null
      throw error
    }
  }

  /** What is in a folder. Null: more than `most`. */
  async list(path: string, most: number): Promise<Entry[] | null> {
    const handle = await this.ask<Buffer>((done) => this.sftp.opendir(path, done))
    const found: Entry[] = []
    try {
      for (;;) {
        const next = await this.ask<Array<{ filename: string; attrs: Stats }> | false>((done) => this.sftp.readdir(handle, done as never)).catch((error: unknown) => {
          if (error instanceof Refusal && error.status === STATUS.eof) return false as const
          throw error
        })
        if (!next || next.length === 0) return found
        for (const { filename, attrs } of next) if (filename !== '.' && filename !== '..') found.push(entryOf(filename, attrs))
        if (found.length > most) return null
      }
    } finally {
      await this.closed(handle)
    }
  }

  /** The bytes of a file, in order, with several parts on their way at once. */
  async *read(path: string): AsyncGenerator<Uint8Array> {
    const handle = await this.ask<Buffer>((done) => this.sftp.open(path, 'r', done))
    const waiting: Array<Promise<Buffer>> = []
    try {
      let at = 0
      const ask = () => {
        const part = this.part(handle, at)
        // one that nobody waits for any more has no other place for its error
        part.catch(() => {})
        waiting.push(part)
        at += PART_BYTES
      }
      for (ask(); waiting.length > 0; ) {
        const part = await waiting.shift()!
        if (part.length > 0) yield part
        // it is the last one. What was asked behind it is empty
        if (part.length < PART_BYTES) return
        while (waiting.length < ON_THE_WAY) ask()
      }
    } finally {
      await Promise.allSettled(waiting)
      await this.closed(handle)
    }
  }

  /** A server may give less than it was asked for, and only the end of the file is the end. */
  private async part(handle: Buffer, from: number): Promise<Buffer> {
    const bytes = Buffer.alloc(PART_BYTES)
    let filled = 0
    while (filled < PART_BYTES) {
      const got = await this.ask<number>((done) => this.sftp.read(handle, bytes, filled, PART_BYTES - filled, from + filled, (error, count) => done(error, count))).catch((error: unknown) => {
        if (error instanceof Refusal && error.status === STATUS.eof) return 0
        throw error
      })
      if (got === 0) break
      filled += got
    }
    return bytes.subarray(0, filled)
  }

  /** A new file with these bytes. One with this name is a no. */
  async write(path: string, bytes: AsyncIterable<Uint8Array>): Promise<void> {
    const handle = await this.ask<Buffer>((done) => this.sftp.open(path, 'wx', done))
    const waiting = new Set<Promise<void>>()
    let failed: unknown = null
    try {
      let at = 0
      for await (const given of bytes) {
        for (let from = 0; from < given.length; from += PART_BYTES) {
          // the driver sends it later, and whoever gave the bytes may use their place again
          const part = Buffer.from(given.subarray(from, from + PART_BYTES))
          const place = at
          at += part.length
          const sent: Promise<void> = this.ask<void>((done) => this.sftp.write(handle, part, 0, part.length, place, (error) => done(error, undefined)))
            .catch((error: unknown) => { failed ??= error })
            .finally(() => waiting.delete(sent))
          waiting.add(sent)
          if (waiting.size >= ON_THE_WAY) await Promise.race(waiting)
          if (failed) throw failed
        }
      }
      await Promise.all(waiting)
      if (failed) throw failed
    } finally {
      await Promise.all(waiting)
      await this.closed(handle)
    }
  }

  /** A server refuses it when something has this name already. */
  rename(from: string, to: string): Promise<void> {
    return this.ask((done) => this.sftp.rename(from, to, (error) => done(error, undefined)))
  }

  /** Takes the place of what is there, in one step. False: this server knows no such step. */
  async replace(from: string, to: string): Promise<boolean> {
    try {
      await this.ask<void>((done) => this.sftp.ext_openssh_rename(from, to, (error) => done(error, undefined)))
      return true
    } catch (error) {
      if (error instanceof Refusal && error.status === STATUS.unsupported) return false
      throw error
    }
  }

  makeFolder(path: string): Promise<void> {
    return this.ask((done) => this.sftp.mkdir(path, (error) => done(error, undefined)))
  }

  remove(path: string): Promise<void> {
    return this.ask((done) => this.sftp.unlink(path, (error) => done(error, undefined)))
  }

  private closed(handle: Buffer): Promise<void> {
    return this.ask<void>((done) => this.sftp.close(handle, (error) => done(error, undefined))).catch(() => undefined)
  }

  private ask<T>(send: (done: (error: Error | null | undefined, value: T) => void) => void): Promise<T> {
    const answer = new Promise<T>((resolve, reject) => {
      try {
        send((error, value) => (error ? reject(this.refusalOf(error)) : resolve(value)))
      } catch (error) {
        // the driver says by throwing that the server lacks a step of its own, or that the line has ended
        reject(error instanceof Error && /does not support/i.test(error.message) ? new Refusal(STATUS.unsupported, error.message) : new CallFailure('not_known', 'connection_lost', `The connection to ${this.system} has ended.`, true))
      }
    })
    return within(Promise.race([answer, this.lost]), this.signal)
  }

  private refusalOf(error: Error & { code?: unknown }): Error {
    const { code } = error
    if (typeof code !== 'number' || code === STATUS.noConnection || code === STATUS.connectionLost) return new CallFailure('not_known', 'connection_lost', `The connection to ${this.system} broke before the answer was there.`, true)
    return new Refusal(code, error.message)
  }
}

function failureOf(error: unknown, system: string, shown: string | null, settings: SftpSettings): CallFailure {
  const { level } = (typeof error === 'object' && error !== null ? error : {}) as { level?: unknown }
  if (shown !== null && shown !== settings.host_key && shown !== settings.next_host_key) {
    return new CallFailure('not_sent', 'not_trusted', `${system} shows another key than the one in the settings: ${shown}. Ask whoever runs the server whether this is theirs. Until then nothing is sent there, not even the password.`)
  }
  if (level === 'client-authentication') return new CallFailure('not_sent', SIGN_IN_NEEDED, `${system} does not accept the account of the connection.`)
  const failure = networkFailure(error, system)
  // nothing of the call has left before the account is taken
  return failure.kind === 'not_sent' ? failure : new CallFailure('not_sent', 'not_reachable', `The connection to ${system} ended before the account was taken.`, true)
}
