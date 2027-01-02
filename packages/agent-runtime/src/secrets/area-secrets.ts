/**
 * The secrets of an area (GTW-7), for the one connector that needs one now. Nothing here gives a secret to an agent, a prompt, an event or a
 * log, and no message holds a value.
 *
 * What an administrator changes holds for the next call. A file, a variable and the database are read each time. A key service of the
 * customer is asked again after a minute; when it is away, the last value holds for some more minutes, and not after a restart.
 */
import { readFile, stat } from 'node:fs/promises'
import type { Clock } from '../contracts/index.ts'
import { momentOf } from '../ledger/window.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addTrouble, deleteTroubles, getArea, getSecret, listKeptKeys, noteSecretUse, readAsSet, type SecretRow, type Store } from '../store/index.ts'
import { isAKey, rowOfKept, rowOfNamed } from './named-keys.ts'
import { isReference, type OuterSource, type PlaceSource, type ServiceName } from './places.ts'
import { codeOf, type KeyService } from './service.ts'
import { openSecret } from './stored.ts'
import { MOST_BYTES, SecretUnreadable, textOfSecret } from './unreadable.ts'

export interface AreaSecretsDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  env: Record<string, string | undefined>
  services: Partial<Record<ServiceName, KeyService>>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  /** Whether a named secret is a key for steps that encrypt and sign. Without it, none is. */
  isKey?(areaId: string, secret: string): boolean | 'files'
}

export interface ReadSecret {
  value: string
  /** It ended with a line break, which is cut: a common mistake with files. */
  wasCut: boolean
}

/** What a connector signs in with. `old`: the one before, which an administrator lets go on for a while. */
export interface SecretsToTry {
  value: string
  old: OldSecret | null
  /** Another copy of the program has changed the settings a moment ago: what was read of them before this secret may not hold any more. */
  isNewer?: boolean
}
export interface OldSecret {
  value: string
  /** When nobody uses it any more. */
  until?: Date
  /** The system has refused the new one, so this one is used. The operators hear of it. */
  used(): void
}

/** A value from a key service is not asked for again within this time. */
export const FRESH_MS = 60_000
/** While the service is away, the last value holds for this long after it was read. */
export const HOLDS_MS = 15 * 60_000
/** A service that is away is not asked at each call. */
const AWAY_MS = 5_000
/** The system does not take the new secret of a connection, so the one before signs in. Another secret ends it, and so does a good test. */
export const NEW_REFUSED_TROUBLE = 'secret.new_refused'
/** Operators hear of the same thing once in this time. */
const TELL_AGAIN_MS = 10 * 60_000
/** A program notes at most so often that a named secret was used. */
const NOTE_AGAIN_MS = 60_000

interface Kept {
  value: string
  readAt: number
  askAgainAt: number
  /** The service did not answer the last question. */
  isHeld?: boolean
}

/** Whether a secret can be read where it lies outside, for the page of it. */
export type OutsideLook =
  | { state: 'answers' }
  /** The service is away. What was read last goes on until then. */
  | { state: 'held'; readAt: Date; until: Date }
  /** It is away, or slower than anybody waits for a page, and nothing of it is kept here. */
  | { state: 'away' }
  | { state: 'wrong'; message: string }
/** Whoever opens a page does not wait longer for a key service. */
const LOOK_MS = 2_000

const NOT_SENT = 'calls that need it do not leave'
const SERVICES: Record<ServiceName, string> = { vault: 'HashiCorp Vault', aws: 'AWS Secrets Manager', azure: 'Azure Key Vault', google: 'Google Secret Manager' }

/** One that is read. `named`: the secret of the area behind it, which other places can use too. */
interface Looked {
  secret: ReadSecret
  before: OldSecret | null
  named: string | null
  /** `SecretsToTry` */
  isNewer: boolean
}
export interface PlaceToRead {
  source: PlaceSource
  reference: string
}

export class AreaSecrets {
  private readonly kept = new Map<string, Kept>()
  private readonly asked = new Map<string, Promise<string>>()
  private readonly told = new Map<string, number>()
  /** What was read well the last time, and whether its line break was cut. */
  private readonly well = new Map<string, boolean>()
  private readonly noted = new Map<string, number>()
  /** Of `trying`. */
  private instead: { areaId: string; secret: string; value: string; row: string | null } | null = null

  constructor(private readonly deps: AreaSecretsDeps) {}

  /**
   * The same secrets, only that this named one has another value: for a test of each place that uses it, before that value holds. Nobody is told what
   * goes wrong with it, because whoever tests sees it, and the one before never steps in. `row`: of a connection that does not use it yet, and signs in
   * with this value for the test, too.
   */
  trying(areaId: string, secret: string, value: string, row: string | null = null): AreaSecrets {
    const other = new AreaSecrets(this.deps)
    other.instead = { areaId, secret, value, row }
    return other
  }

  /** The value of a secret of the area. Rejects with `SecretUnreadable`, and tells the operators of the area why. */
  read(areaId: string, name: string): Promise<string> {
    return this.orTell(areaId, name, NOT_SENT, () => this.lookAtBoth(areaId, name))
  }

  /** The same with the one before, as long as that one may be used. */
  async toTry(areaId: string, name: string): Promise<SecretsToTry> {
    let more: Pick<SecretsToTry, 'old' | 'isNewer'> = { old: null }
    const value = await this.orTell(areaId, name, NOT_SENT, async () => {
      const looked = await this.lookAtBoth(areaId, name)
      more = { old: looked.before, ...(looked.isNewer && { isNewer: true }) }
      return looked
    })
    return { value, ...more }
  }

  /** One that an administrator gives, with the one before as long as that one may be used. Null: nobody has given it yet, which is no news. */
  async given(areaId: string, name: string, effect: string): Promise<string[] | null> {
    if (!(await readAsSet(this.deps.store, areaId, (tx) => getSecret(tx, name), 'secrets.given')).read) return null
    return this.withOld(areaId, name, effect, () => this.lookAtBoth(areaId, name))
  }

  /** The same for a secret that is no row of the area, because the settings themselves say where it lies. `effect`: what does not work without it. */
  readPlace(areaId: string, name: string, place: PlaceToRead, effect: string): Promise<string> {
    return this.orTell(areaId, name, effect, () => this.atPlace(areaId, name, place))
  }

  /** The same with the one before, as long as that one may be used: whoever checks a signature takes both. */
  readBoth(areaId: string, name: string, place: PlaceToRead, effect: string): Promise<string[]> {
    return this.withOld(areaId, name, effect, () => this.atPlace(areaId, name, place))
  }

  /** The same for somebody who waits for the answer: nobody else is told. */
  async lookAtPlace(areaId: string, name: string, place: PlaceToRead): Promise<ReadSecret> {
    return (await this.atPlace(areaId, name, place)).secret
  }

  private async atPlace(areaId: string, name: string, { source, reference }: PlaceToRead): Promise<Looked> {
    if (source === 'named') {
      this.refuseKey(areaId, reference)
      return this.lookAtNamed(areaId, reference, name)
    }
    return { secret: clean(await this.outside(areaId, name, source, reference, 1)), before: null, named: null, isNewer: false }
  }

  private async withOld(areaId: string, name: string, effect: string, read: () => Promise<Looked>): Promise<string[]> {
    let old: OldSecret | null = null
    const value = await this.orTell(areaId, name, effect, async () => {
      const looked = await read()
      old = looked.before
      return looked
    })
    return [value, ...(old ? [(old as OldSecret).value] : [])]
  }

  private async orTell(areaId: string, name: string, effect: string, read: () => Promise<Looked>): Promise<string> {
    try {
      const { secret: { value, wasCut }, named } = await read()
      if (named !== null) await this.noteUse(areaId, named)
      if (wasCut) await this.tell(areaId, 'secret.line_break', name, `The value of the secret "${name}" ends with a line break. It is cut for each call. Take it out where the secret lies.`)
      await this.isRead(areaId, name, { wasCut })
      return value
    } catch (error) {
      this.well.delete(JSON.stringify([areaId, name]))
      if (error instanceof SecretUnreadable) await this.tell(areaId, 'secret.unreadable', name, `The secret "${name}" cannot be read, so ${effect}. ${error.message}`)
      throw error
    }
  }

  /** What the operators were told of it is over, when this program told it, or perhaps the one before it. */
  private async isRead(areaId: string, name: string, { wasCut }: { wasCut: boolean }): Promise<void> {
    const key = JSON.stringify([areaId, name])
    if (this.instead || this.well.get(key) === wasCut) return
    this.well.set(key, wasCut)
    const over = ['secret.unreadable', ...(wasCut ? [] : ['secret.line_break'])].map((code) => ({ code, about: { secret: name } }))
    for (const told of this.told.keys()) if (over.some(({ code }) => told.startsWith(JSON.stringify([areaId, code, name]).slice(0, -1)))) this.told.delete(told)
    await this.deps.store.inArea(areaId, (tx) => deleteTroubles(tx, over), 'secrets.over').catch(() => this.well.delete(key))
  }

  /** The same for an administrator who has just written it: nobody else is told. */
  async look(areaId: string, name: string): Promise<ReadSecret> {
    return (await this.lookAtBoth(areaId, name)).secret
  }

  /** Of a named secret itself, for whoever looks after it: nobody is told, and it is no use of it. */
  async lookAtNamedOne(areaId: string, secret: string): Promise<{ value: string; old: string | null }> {
    const { secret: { value }, before } = await this.lookAtNamed(areaId, secret, secret)
    return { value, old: before?.value ?? null }
  }

  /**
   * A key for steps that encrypt and sign (STP-1), with the one before as long as that one may be used. No other method gives one away: what a connection
   * or an address names by mistake, or by a change past the settings, is refused, so a key never leaves the Runtime.
   */
  readKey(areaId: string, secret: string, effect: string): Promise<string[]> {
    return this.withOld(areaId, `protect.${secret}`, effect, () => this.lookAtNamed(areaId, secret, secret))
  }
  private refuseKey(areaId: string, secret: string): void {
    const isKey = this.deps.isKey?.(areaId, secret)
    if (isKey) throw new SecretUnreadable('not_allowed', isAKey(secret, isKey))
  }

  /** The keys that a named secret had before and that still open what was locked with them (STP-1), the newest first. One that nobody can open any more is left out: the others open their texts all the same. */
  async keptOf(areaId: string, secret: string): Promise<Array<{ id: string; value: string }>> {
    const rows = await this.deps.store.inArea(areaId, (tx) => listKeptKeys(tx, secret), 'secrets.kept')
    return rows.flatMap(({ id, ciphertext, keyId }) => {
      try {
        return [{ id, value: openSecret(this.deps.keys, ['secret', areaId, rowOfKept(secret, id)], { ciphertext, keyId }) }]
      } catch (error) {
        if (!(error instanceof SecretUnreadable)) throw error
        this.deps.log.warn('kept_key_unreadable', { area: areaId, secret, key: id, why: error.message })
        return []
      }
    })
  }

  private async lookAtBoth(areaId: string, name: string): Promise<Looked> {
    const { instead } = this
    if (instead?.areaId === areaId && instead.row === name) return { secret: clean(instead.value), before: null, named: null, isNewer: false }
    const { read: { row, shared }, isNewer } = await readAsSet(this.deps.store, areaId, async (tx) => {
      const row = await getSecret(tx, name)
      return { row, shared: row?.source === 'named' ? await getSecret(tx, rowOfNamed(row.reference!)) : null }
    }, 'secrets.read')
    if (!row) throw new SecretUnreadable('not_there', `The area has no secret "${name}".`)
    if (row.source === 'named') this.refuseKey(areaId, row.reference!)
    return row.source === 'named' ? this.ofNamed(areaId, row.reference!, shared, name, isNewer) : { ...(await this.valueOf(areaId, row, name)), named: null, isNewer }
  }

  /** How a named secret does that lies outside. Nobody is told, and it is no use of it. Null: the Runtime keeps it itself, or there is none. */
  async lookOutside(areaId: string, secret: string): Promise<OutsideLook | null> {
    const row = await this.deps.store.inArea(areaId, (tx) => getSecret(tx, rowOfNamed(secret)), 'secrets.read')
    if (!row || row.source === 'stored' || row.source === 'named') return null
    const { name, source, reference, version } = row
    const slow = Promise.withResolvers<'slow'>()
    const timer = setTimeout(() => slow.resolve('slow'), LOOK_MS)
    const failure = await Promise.race([slow.promise, this.outside(areaId, name, source as OuterSource, reference!, version).then(clean).then(() => null, (error: unknown) => {
      if (error instanceof SecretUnreadable) return error
      throw error
    })]).finally(() => clearTimeout(timer))
    const kept = this.kept.get(keptAs(areaId, name, source as OuterSource, reference!, version))
    if (kept && (failure === 'slow' || (failure === null && kept.isHeld))) return { state: 'held', readAt: new Date(kept.readAt), until: new Date(kept.readAt + HOLDS_MS) }
    if (failure === null) return { state: 'answers' }
    return failure === 'slow' || failure.code === 'away' ? { state: 'away' } : { state: 'wrong', message: failure.message }
  }

  /** `user`: what uses it, as its row or its setting is called. */
  private async lookAtNamed(areaId: string, secret: string, user: string): Promise<Looked> {
    const { read, isNewer } = await readAsSet(this.deps.store, areaId, (tx) => getSecret(tx, rowOfNamed(secret)), 'secrets.read')
    return this.ofNamed(areaId, secret, read, user, isNewer)
  }

  private async ofNamed(areaId: string, secret: string, row: SecretRow | null, user: string, isNewer: boolean): Promise<Looked> {
    const { instead } = this
    if (instead?.areaId === areaId && instead.secret === secret) return { secret: clean(instead.value), before: null, named: null, isNewer }
    if (!row) throw new SecretUnreadable('not_there', `The area has no secret with the name "${secret}", or nobody has given its value yet.`)
    return { ...(await this.valueOf(areaId, row, user)), named: secret, isNewer }
  }

  private async valueOf(areaId: string, row: SecretRow, user: string): Promise<Pick<Looked, 'secret' | 'before'>> {
    const { name, source, reference, version } = row
    let text: string
    if (source === 'stored') text = openSecret(this.deps.keys, ['secret', areaId, name], { ciphertext: row.ciphertext!, keyId: row.keyId! })
    else text = await this.outside(areaId, name, source as OuterSource, reference!, version)
    return { secret: clean(text), before: this.before(areaId, row, user) }
  }

  private before(areaId: string, { name, version, old, oldUntil }: SecretRow, user: string): OldSecret | null {
    if (!old || !oldUntil || oldUntil <= this.deps.clock.now()) return null
    try {
      const value = openSecret(this.deps.keys, ['secret', areaId, name], old)
      const used = () => void this.tell(areaId, NEW_REFUSED_TROUBLE, user, (timeZone) => `The system behind the connection "${user}" does not take its new secret, so calls sign in with the one before. That one goes on until ${momentOf(oldUntil, timeZone)}. After that, the calls fail. An administrator tests the new one on the page of the connection.`, { row: name, version })
      return { value, until: oldUntil, used }
    } catch (error) {
      // the new one is there, and it is the one that counts
      if (error instanceof SecretUnreadable) return null
      throw error
    }
  }

  private async outside(areaId: string, name: string, source: OuterSource, reference: string, version: number): Promise<string> {
    if (source === 'file') return readSecretFile(reference)
    if (source === 'environment') {
      const value = this.deps.env[reference]
      if (value === undefined) throw new SecretUnreadable('not_there', `The variable "${reference}" is not set.`)
      return value
    }
    const service = this.deps.services[source]
    if (!service) throw new SecretUnreadable('not_allowed', `The settings of the installation have no access to ${SERVICES[source]} ("secrets.${source}").`)
    if (!isReference(source, reference)) throw new SecretUnreadable('not_usable', `"${reference}" is no place in ${SERVICES[source]}.`)
    return this.fromService(keptAs(areaId, name, source, reference, version), service, reference)
  }

  private async fromService(key: string, service: KeyService, reference: string): Promise<string> {
    const at = this.deps.clock.now().getTime()
    const kept = this.kept.get(key)
    if (kept && at < kept.askAgainAt) return kept.value
    let asked = this.asked.get(key)
    if (!asked) {
      // it belongs to nobody alone: a call that is canceled takes it from no other
      asked = service.read(reference).finally(() => this.asked.delete(key))
      this.asked.set(key, asked)
    }
    try {
      const value = await asked
      const now = this.deps.clock.now().getTime()
      for (const [other, { readAt }] of this.kept) if (now - readAt >= HOLDS_MS) this.kept.delete(other)
      this.kept.set(key, { value, readAt: now, askAgainAt: now + FRESH_MS })
      return value
    } catch (error) {
      const now = this.deps.clock.now().getTime()
      if (kept && error instanceof SecretUnreadable && error.code === 'away' && now - kept.readAt < HOLDS_MS) {
        kept.askAgainAt = now + AWAY_MS
        kept.isHeld = true
        this.deps.log.warn('key_service_away', { why: error.message, holds_for_s: Math.round((HOLDS_MS - (now - kept.readAt)) / 1000) })
        return kept.value
      }
      // what the service took back holds no more
      this.kept.delete(key)
      throw error
    }
  }

  /** A program that uses it all the time notes it once a minute. That nobody can note it stops no call. */
  private async noteUse(areaId: string, secret: string): Promise<void> {
    const at = this.deps.clock.now()
    const key = JSON.stringify([areaId, secret])
    if (at.getTime() - (this.noted.get(key) ?? -Infinity) < NOTE_AGAIN_MS) return
    this.noted.set(key, at.getTime())
    await this.deps.store.inArea(areaId, (tx) => noteSecretUse(tx, secret, at), 'secrets.used').catch(() => this.noted.delete(key))
  }

  /** `of`: it is said of this version of a secret, so once there is another one it is no news any more. */
  private async tell(areaId: string, code: string, name: string, message: string | ((timeZone: string) => string), of: { row: string; version: number } | null = null): Promise<void> {
    if (this.instead) return
    const { store, clock, log } = this.deps
    const at = clock.now()
    const key = JSON.stringify([areaId, code, name, typeof message === 'string' ? message : null, of])
    const last = this.told.get(key)
    if (last !== undefined && at.getTime() - last < TELL_AGAIN_MS) return
    for (const [other, time] of this.told) if (at.getTime() - time >= TELL_AGAIN_MS) this.told.delete(other)
    this.told.set(key, at.getTime())
    try {
      await store.inArea(areaId, async (tx) => {
        if (of !== null && (await getSecret(tx, of.row))?.version !== of.version) return
        await addTrouble(tx, { code, about: { secret: name }, message: typeof message === 'string' ? message : message((await getArea(tx))!.timeZone), at })
      }, 'secrets.tell')
    } catch (error) {
      this.told.delete(key)
      log.warn('operators_not_told', { area: areaId, code, why: error instanceof Error ? error.name : 'unknown error' })
    }
  }
}

const keptAs = (areaId: string, name: string, source: OuterSource, reference: string, version: number): string => JSON.stringify([areaId, name, source, reference, version])

/** `wasCut`: somebody has to take the line break out where the secret lies. A secret of several lines, such as a private key, is a file that ends with one as it should. */
export function clean(text: string): ReadSecret {
  const value = text.replace(/(?<![\r\n])[\r\n]+$/, '')
  if (value === '') throw new SecretUnreadable('not_there', 'Its value is empty.')
  return { value, wasCut: value !== text && !/[\r\n]/.test(value) }
}

async function readSecretFile(path: string): Promise<string> {
  const place = `The file "${path}"`
  let bytes: Uint8Array
  try {
    const about = await stat(path)
    if (!about.isFile()) throw new SecretUnreadable('not_usable', `${place} is no file.`)
    if (about.size > MOST_BYTES) throw new SecretUnreadable('not_usable', `${place} has more than ${MOST_BYTES / 1024} KB, so it is no secret that can be used.`)
    bytes = await readFile(path)
  } catch (error) {
    if (error instanceof SecretUnreadable) throw error
    throw new SecretUnreadable('not_there', `${place} cannot be read (${codeOf(error)}).`)
  }
  return textOfSecret(bytes, place)
}
