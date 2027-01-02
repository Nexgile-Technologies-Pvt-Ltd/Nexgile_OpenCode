/**
 * The secrets of an area with a name of their own (TOL-1): several connections, models and channels share one, and it is renewed once for all of them.
 * What one is for, who looks after it and where it lies is a setting of the area (`secrets.<name>`). This file looks after the values: the one that
 * holds, the new one that waits beside it until every place has taken it, and the one before, which goes on for a while. A value goes in and never
 * comes out again. (docs/agents/named-secrets.md)
 */
import { KEY_PURPOSES, type KeyPurpose } from '@nexgile/agent-spec/protect'
import { type AboutKey, aboutKey, ProtectProblem } from '@nexgile/protect'
import { z } from 'zod'
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, deleteNamedSecret, deleteOldSecrets, deleteStoredSecret, getSecret, holdSettings, listKeptKeys, listNamedSecrets, listSecretEvents, listSecrets, putOldOfNamed, putSecret, type SecretRow, type SecretSummary, setHomeOfSecret, setNextOfSecret, type Store,
} from '../store/index.ts'
import type { AreaSecrets } from './area-secrets.ts'
import { MOST_OLD_DAYS, usableAsSecret } from './kept.ts'
import { namedOfRow, nextOfRow, rowOfKept, rowOfNamed, rowOfNext } from './named-keys.ts'
import { type PlaceOfNamed, placeOfNamed, SECRET_NAME, type ServiceName } from './places.ts'
import type { KeyService } from './service.ts'
import { openSecret, sealSecret } from './stored.ts'
import { SecretUnreadable } from './unreadable.ts'

/** In one area. */
export const MOST_SECRETS = 1000
/** So many keys of before stay with one secret. A key that is renewed each week has as many after two years. */
export const MOST_KEPT_KEYS = 100
/** So long the one before goes on when nobody says how long. */
export const DEFAULT_KEEP_HOURS = 24
export const MOST_KEEP_HOURS = MOST_OLD_DAYS * 24

/** What a secret can be for that no connection gets: a key for steps that encrypt and sign, or a password with which files open (docs/agents/locked-files.md). */
export const SECRET_PURPOSES = [...KEY_PURPOSES, 'files'] as const
export type SecretPurpose = (typeof SECRET_PURPOSES)[number]
const isForKey = (one: SecretPurpose): one is KeyPurpose => one !== 'files'
/** Those of a key. Empty: it is none. */
export const keyPurposesOf = (purposes: readonly SecretPurpose[] | undefined): KeyPurpose[] => (purposes ?? []).filter(isForKey)
export const opensFiles = ({ purposes }: { purposes?: readonly SecretPurpose[] | undefined }): boolean => purposes?.includes('files') === true
export const SECRET_PURPOSES_RULES = [
  [(all: readonly SecretPurpose[]) => new Set(all).size === all.length, 'names a purpose twice'],
  [(all: readonly SecretPurpose[]) => all.length === 1 || !all.includes('files'), 'is a password of files or a key, and not both'],
] as const
/** Longer is no password that somebody types in. */
export const LONGEST_PASSWORD = 500

const DAY = /^\d{4}-\d{2}-\d{2}$/
const words = (most: number) => z.string().trim().min(1).max(most)
/** Of what does not even look like one, the pattern says it. */
const isDay = (text: string): boolean => {
  if (!DAY.test(text)) return true
  const at = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text)
}
export const renewDay = z.string().regex(DAY, 'is no day, such as "2027-06-30"').refine(isDay, 'is no day, such as "2027-06-30"')
/** What the area says of one. Never its value. */
export const secretSetting = z.strictObject({
  title: words(200).describe('What people call it. Without it, its name.').optional(),
  about: words(1000).describe('What it is for, in one sentence.').optional(),
  owner: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a role: small letters, digits and "-", at most 64').describe('The role that looks after it.').optional(),
  place: placeOfNamed.describe('Where it lies. "stored": the Runtime keeps it encrypted.').default('stored'),
  purposes: z.array(z.enum(SECRET_PURPOSES)).min(1).refine(...SECRET_PURPOSES_RULES[0]).refine(...SECRET_PURPOSES_RULES[1])
    .describe('It is there for this and for nothing else. "lock": a key for steps that encrypt and decrypt. "sign": a key for steps that sign and check signatures. "files", always alone: a password with which files open. No connection gets it, so it never leaves the Runtime.').optional(),
  renewBy: renewDay.describe('The day by which it should be renewed.').optional(),
})
export type SecretSetting = z.output<typeof secretSetting>
export type SecretSettings = Readonly<Record<string, SecretSetting>>
/** As the settings file writes it: without what goes without saying. */
export const writeSecret = ({ place, ...rest }: SecretSetting): JsonObject => ({ ...(Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) as JsonObject), ...(place !== 'stored' && { place: place as Json }) })
/** Whoever renews it there does so without the Runtime: it reads a variable and a file, and cannot write them. */
export const isWritable = (place: PlaceOfNamed): boolean => place === 'stored' || !('env' in place || 'file' in place)

/** What a place says to a value: it works with it, its system refuses it, it gives no answer now, or nothing can ask it. */
export type LookState = 'works' | 'refused' | 'no_answer' | 'cannot_try'
export interface PlaceLook {
  /** Of the place that uses it, such as `connections.shop`. */
  id: string
  state: LookState
  /** For people. Null: nothing has to be said. Never a value. */
  message: string | null
}
export interface Looks {
  /** Of the value that was looked at. */
  of: string
  at: string
  places: PlaceLook[]
}

/** The new value that waits. */
export interface NextValue {
  /** Another one has another id: whoever takes one has seen the tests of this one. */
  id: string
  by: string
  at: Date
  keepHours: number
  looks: Looks | null
}
/** What is known of the value of a secret. */
export interface NamedValue {
  /** Null: nobody has given it yet, or the Runtime only reads where it lies. */
  value: { by: string; at: Date; hasOldKey: boolean; /** The place outside has had it from somebody else. */ isOwn: boolean } | null
  /** Until then the one before holds beside it. Null: there is none. */
  oldUntil: Date | null
  next: NextValue | null
  usedAt: Date | null
}

/** A key that the secret had before. */
export interface KeptKey {
  /** The number that stands in the texts that were locked with it. */
  id: string
  by: string
  at: Date
}

export type NamedRefusal =
  /** Nobody has given the area a secret with this name. */
  | 'not_there'
  /** It lies where the Runtime can only read. */
  | 'only_read'
  /** The value cannot be a secret. */
  | 'not_usable'
  /** It is the value that holds already. */
  | 'same'
  /** Another new value waits that the person has not seen. */
  | 'waits_already'
  /** No new value waits, or not the one that was tested. */
  | 'nothing_waits'
  /** Some places have not taken the new one. `places` names them. */
  | 'places_missing'
  /** Its place outside gives no answer, or lets the Runtime not write. */
  | 'place_says_no'
  /** It is a key that cannot do what the setting says, or it is no key. */
  | 'not_the_key'
  /** The secret has as many keys of before as one may have. */
  | 'too_many_kept'
export interface NamedRefused {
  kind: 'refused'
  code: NamedRefusal
  message: string
  places?: string[]
}
const refuse = (code: NamedRefusal, message: string, places?: string[]): NamedRefused => ({ kind: 'refused', code, message, ...(places && { places }) })

export interface NamedSecretsDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  secrets: Pick<AreaSecrets, 'lookAtNamedOne'>
  services: Partial<Record<ServiceName, KeyService>>
}

/** Whoever acts, as the rows have it. */
export const nameOfSecretActor = (actor: AreaActor): string => (actor.kind === 'person' ? actor.id : actor.kind === 'access_key' ? `key:${actor.id}` : 'system')
const NOTHING_WAITS = 'No new value waits for this secret, or it is another one than the one that you have seen. Look at the page again.'
const GONE = 'The area has no secret with this name.'
const TOO_MANY_KEPT = `This secret has ${MOST_KEPT_KEYS} keys of before, which is as many as one may have. Delete those first with which nothing is locked any more.`
const idOf = ({ version, changedAt }: Pick<SecretSummary, 'version' | 'changedAt'>): string => `${version}.${changedAt.getTime()}`

export class NamedSecrets {
  constructor(private readonly deps: NamedSecretsDeps) {}

  /** What is known of the values of the area, by the names of the secrets. */
  async list(areaId: string, only: string | null = null): Promise<Map<string, NamedValue>> {
    const [rows, more] = await this.deps.store.inArea(areaId, async (tx) => [await listSecrets(tx), await listNamedSecrets(tx, only)] as const, 'named_secrets.list')
    const next = new Map(rows.flatMap((row) => (nextOfRow(row.name) === null ? [] : [[nextOfRow(row.name)!, row] as const])))
    const known = new Map<string, NamedValue>()
    const now = this.deps.clock.now()
    for (const row of rows) {
      const name = namedOfRow(row.name)
      if (name === null || (only !== null && name !== only)) continue
      known.set(name, { value: this.shown(row), oldUntil: row.oldUntil && row.oldUntil > now ? row.oldUntil : null, next: null, usedAt: more.get(name)?.usedAt ?? null })
    }
    for (const [name, row] of next) {
      if (only !== null && name !== only) continue
      const about = more.get(name)
      const looks = about?.looks as Looks | null | undefined
      const one = known.get(name) ?? { value: null, oldUntil: null, next: null, usedAt: null }
      known.set(name, { ...one, next: { id: idOf(row), by: row.changedBy, at: row.changedAt, keepHours: about?.keepHours ?? DEFAULT_KEEP_HOURS, looks: looks?.of === idOf(row) ? looks : null } })
    }
    return known
  }

  private shown({ source, changedBy, changedAt, keyId }: SecretSummary): NamedValue['value'] {
    // the row of a place outside is as old as the setting, and not as the value
    if (source !== 'stored' && changedBy === OF_THE_SETTINGS) return null
    return { by: changedBy, at: changedAt, hasOldKey: keyId !== null && keyId !== this.deps.keys.current, isOwn: source === 'stored' }
  }

  /** Gives the first value, together with the setting that makes the secret: nobody uses it yet, so nothing has to be tested. */
  async putFirst(tx: AreaTx, areaId: string, name: string, text: string, actor: AreaActor): Promise<NamedRefused | null> {
    const usable = usableAsNamed(text)
    if ('kind' in usable) return usable
    await this.put(tx, areaId, name, usable.value, { by: nameOfSecretActor(actor), at: this.deps.clock.now() })
    await this.note(tx, 'secret.value_given', actor, name)
    return null
  }

  /**
   * Makes the value out of the secret that one connection had for itself. It stays the value of whoever has given it, and `home` says where it went: it
   * may go on to do so, and anywhere else only when a second administrator agrees.
   */
  async putMoved(tx: AreaTx, areaId: string, name: string, { value, by, at, home, from }: { value: string; by: string; at: Date; home: string | null; from: string }, actor: AreaActor): Promise<void> {
    await this.put(tx, areaId, name, value, { by, at })
    await setHomeOfSecret(tx, name, home)
    await this.note(tx, 'secret.moved', actor, name, { from })
  }

  private async put(tx: AreaTx, areaId: string, name: string, value: string, { by, at, oldUntil = null }: { by: string; at: Date; oldUntil?: Date | null }): Promise<void> {
    const row = rowOfNamed(name)
    await putSecret(tx, { name: row, source: 'stored', ...sealSecret(this.deps.keys, ['secret', areaId, row], value), by, at, oldUntil })
  }

  /**
   * Puts a new value beside the one that holds. Nobody uses it before `take`. Where no value is yet, it holds at once. `replaces`: the id of the one
   * that waits already, when somebody has seen it.
   */
  async putNext(areaId: string, name: string, place: PlaceOfNamed, text: string, { keepHours = DEFAULT_KEEP_HOURS, replaces = null, purposes }: { keepHours?: number; replaces?: string | null; purposes?: readonly SecretPurpose[] | undefined }, actor: AreaActor): Promise<{ kind: 'waits'; id: string } | { kind: 'holds' } | NamedRefused> {
    if (!isWritable(place)) return refuse('only_read', 'It lies in a variable or a file of the machine, which the Runtime only reads. Whoever runs the Runtime renews it there.')
    const usable = usableAsNamed(text)
    if ('kind' in usable) return usable
    const wrong = await fitsPurposes(usable.value, purposes)
    if (wrong) return wrong
    const now = await this.valueNow(areaId, name, place)
    if (now !== null && 'kind' in now) return now
    if (now?.value === usable.value) return refuse('same', 'This is the value that holds already.')
    const { store, clock, keys } = this.deps
    return store.inArea(areaId, async (tx) => {
      if (!(await holdSettings(tx))) return refuse('not_there', GONE)
      const row = rowOfNext(name)
      const holds = await getSecret(tx, rowOfNamed(name))
      if (holds === null) {
        await this.put(tx, areaId, name, usable.value, { by: nameOfSecretActor(actor), at: clock.now() })
        await this.note(tx, 'secret.value_given', actor, name)
        return { kind: 'holds' }
      }
      const waits = await getSecret(tx, row)
      if (waits) {
        // the same request once more
        if (this.isValue(areaId, waits, usable.value)) return { kind: 'waits', id: idOf(waits) }
        if (idOf(waits) !== replaces) return refuse('waits_already', 'A new value waits already that you have not seen. Look at the page again: take it, or put yours in its place.')
      }
      const at = clock.now()
      const version = await putSecret(tx, { name: row, source: 'stored', ...sealSecret(keys, ['secret', areaId, row], usable.value), by: nameOfSecretActor(actor), at })
      await setNextOfSecret(tx, name, { keepHours, looks: null })
      await this.note(tx, 'secret.new_put', actor, name, { keepHours })
      return { kind: 'waits', id: idOf({ version, changedAt: at }) }
    }, 'named_secrets.put_next')
  }

  /** The new value that waits, for a test of the places that use the secret, or else the one that holds. */
  async toTry(areaId: string, name: string): Promise<{ id: string | null; value: string }> {
    const next = await this.deps.store.inArea(areaId, (tx) => getSecret(tx, rowOfNext(name)), 'named_secrets.to_try')
    if (next) return { id: idOf(next), value: this.open(areaId, next, next) }
    return { id: null, value: (await this.deps.secrets.lookAtNamedOne(areaId, name)).value }
  }

  /** Keeps what the places say to the new value. False: another one waits by now, and nothing was said of that. */
  async putLooks(areaId: string, name: string, looks: Looks, actor: AreaActor): Promise<boolean> {
    return this.deps.store.inArea(areaId, async (tx) => {
      await holdSettings(tx)
      const next = await getSecret(tx, rowOfNext(name))
      if (!next || idOf(next) !== looks.of) return false
      const keepHours = (await listNamedSecrets(tx, name)).get(name)?.keepHours ?? DEFAULT_KEEP_HOURS
      await setNextOfSecret(tx, name, { keepHours, looks: looks as unknown as Json })
      const by = (state: LookState): string[] => looks.places.filter((one) => one.state === state).map(({ id }) => id)
      await this.note(tx, 'secret.new_tested', actor, name, { works: by('works').length, refused: by('refused'), noAnswer: by('no_answer'), notTried: by('cannot_try') })
      return true
    }, 'named_secrets.put_looks')
  }

  /**
   * The new value holds from now on for every place, and the one before goes on beside it for the time that was chosen. `usedNow`: the places that use the
   * secret at this moment, so that one that came after the test counts as missing. `anyway`: some places have not taken it, and the person says why it is
   * taken all the same.
   */
  async take(areaId: string, name: string, place: PlaceOfNamed, { id, anyway = null, usedNow, purposes }: { id: string; anyway?: string | null; usedNow(tx: AreaTx): Promise<string[]>; /** One that locks opens what it has locked for good. */ purposes?: readonly SecretPurpose[] | undefined }, actor: AreaActor): Promise<{ kind: 'renewed'; oldUntil: Date | null } | NamedRefused> {
    const { store, clock, keys } = this.deps
    const staysForGood = purposes?.includes('lock') === true
    /** The new one with what was said of it, or why it cannot be taken. */
    const look = async (tx: AreaTx, isWritten = false): Promise<{ next: SecretRow; missing: string[]; oldUntil: Date } | { renewed: Date | null } | NamedRefused> => {
      if (!(await holdSettings(tx))) return refuse('not_there', GONE)
      const next = await getSecret(tx, rowOfNext(name))
      if (!next || idOf(next) !== id) {
        // the answer to the first request may have been lost
        const last = (await listSecretEvents(tx, name, { limit: 20 })).find(({ type, details }) => type === 'secret.renewed' && details.number === id)
        return last ? { renewed: typeof last.details.oldUntil === 'string' ? new Date(last.details.oldUntil) : null } : refuse('nothing_waits', NOTHING_WAITS)
      }
      const about = (await listNamedSecrets(tx, name)).get(name)
      const looks = about?.looks as Looks | null | undefined
      const said = new Map(looks?.of === id ? looks.places.map((one) => [one.id, one.state]) : [])
      const missing = (await usedNow(tx)).filter((place) => said.get(place) !== 'works' && said.get(place) !== 'cannot_try')
      if (missing.length > 0 && anyway === null && !isWritten) return refuse('places_missing', missing.length === 1 ? 'One place has not taken the new value.' : `${missing.length} places have not taken the new value.`, missing)
      if (staysForGood && !isWritten && (await listKeptKeys(tx, name)).length >= MOST_KEPT_KEYS) return refuse('too_many_kept', TOO_MANY_KEPT)
      return { next, missing, oldUntil: new Date(clock.now().getTime() + (about?.keepHours ?? DEFAULT_KEEP_HOURS) * 3_600_000) }
    }
    const first = await store.inArea(areaId, async (tx) => {
      const looked = await look(tx)
      return 'next' in looked && place === 'stored' ? this.finish(tx, areaId, name, looked, { ...looked, anyway, id, staysForGood }, null, actor) : looked
    }, 'named_secrets.take')
    if ('kind' in first) return first
    if ('renewed' in first) return { kind: 'renewed', oldUntil: first.renewed }

    // in a key service: the one before is kept here, because only the service has it, and under this name it has the new one from now on
    const value = this.open(areaId, first.next, first.next)
    const outside = place as Exclude<PlaceOfNamed, 'stored'>
    let before: string
    try {
      before = await this.readOutside(outside)
      if (before !== value) {
        const sealed = sealSecret(keys, ['secret', areaId, rowOfNamed(name)], before)
        const kept = await store.inArea(areaId, async (tx) => {
          const row = await getSecret(tx, rowOfNamed(name))
          await putOldOfNamed(tx, name, { ...sealed, until: first.oldUntil })
          return row
        }, 'named_secrets.keep_old')
        await this.writeOutside(outside, value).catch(async (error: unknown) => {
          // nothing was renewed, so what stood beside the one that holds stands there again
          await store.inArea(areaId, async (tx) => {
            if (kept?.old && kept.oldUntil) await putOldOfNamed(tx, name, { ...kept.old, until: kept.oldUntil })
            else await deleteOldSecrets(tx, { name: rowOfNamed(name) })
          }, 'named_secrets.old_again')
          throw error
        })
      }
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      return refuse('place_says_no', error.message)
    }
    return store.inArea(areaId, async (tx) => {
      const looked = await look(tx, true)
      if ('kind' in looked) return looked
      if ('renewed' in looked) return { kind: 'renewed' as const, oldUntil: looked.renewed }
      return this.finish(tx, areaId, name, looked, { ...looked, anyway, id, staysForGood }, { place: outside, before: before === value ? null : before }, actor)
    }, 'named_secrets.taken')
  }

  private async finish(
    tx: AreaTx, areaId: string, name: string, { next }: { next: SecretRow }, { missing, oldUntil, anyway, id, staysForGood }: { missing: string[]; oldUntil: Date; anyway: string | null; id: string; staysForGood: boolean },
    outside: { place: Exclude<PlaceOfNamed, 'stored'>; before: string | null } | null, actor: AreaActor,
  ): Promise<{ kind: 'renewed'; oldUntil: Date | null }> {
    const { clock, keys } = this.deps
    const at = clock.now()
    // whoever has given the value knows it, and whoever says that it holds from now on has not read it
    const by = next.changedBy
    const row = rowOfNamed(name)
    const until = oldUntil > at ? oldUntil : null
    if (staysForGood) {
      const holds = outside === null ? await getSecret(tx, row) : null
      const before = outside !== null ? outside.before : holds?.ciphertext ? this.open(areaId, holds, holds) : null
      if (before !== null) await this.keep(tx, areaId, name, before, { by, at })
    }
    if (outside === null) await this.put(tx, areaId, name, this.open(areaId, next, next), { by, at, oldUntil: until })
    else {
      const kept = await getSecret(tx, row)
      const old = outside.before !== null ? sealSecret(keys, ['secret', areaId, row], outside.before) : (kept?.old ?? null)
      const [[source, reference]] = Object.entries(outside.place) as [[ServiceName, string]]
      // another version is read anew at once, by every copy of the program
      await putSecret(tx, { name: row, source, reference, by, at })
      if (old && until) await putOldOfNamed(tx, name, { ...old, until })
    }
    await deleteStoredSecret(tx, rowOfNext(name))
    await setNextOfSecret(tx, name, { keepHours: null, looks: null })
    await setHomeOfSecret(tx, name, null)
    await this.note(tx, 'secret.renewed', actor, name, { number: id, oldUntil: until?.toISOString() ?? null, ...(missing.length > 0 && { without: missing, reason: anyway }) })
    return { kind: 'renewed', oldUntil: until }
  }

  /** Keeps a key of before, which opens what was locked with it. What was no key has locked nothing. */
  private async keep(tx: AreaTx, areaId: string, name: string, value: string, { by, at }: { by: string; at: Date }): Promise<AboutKey | null> {
    const about = await aboutKey(value).catch((error: unknown) => {
      if (error instanceof ProtectProblem) return null
      throw error
    })
    // the half of a partner opens nothing, so nobody needs the one of before
    if (about === null || !about.isWhole || !about.can.includes('lock')) return null
    const row = rowOfKept(name, about.id)
    await putSecret(tx, { name: row, source: 'stored', ...sealSecret(this.deps.keys, ['secret', areaId, row], value), by, at })
    return about
  }

  /** The keys of before that still open texts, the newest first. Never one of them itself. */
  async keptKeys(areaId: string, name: string): Promise<KeptKey[]> {
    return (await this.deps.store.inArea(areaId, (tx) => listKeptKeys(tx, name), 'named_secrets.kept')).map(({ id, by, at }) => ({ id, by, at }))
  }

  /** Gives a key with which somebody has locked before, such as one of another program: from now on it opens, and it locks nothing. */
  async addKept(areaId: string, name: string, place: PlaceOfNamed, text: string, actor: AreaActor): Promise<{ kind: 'kept'; id: string } | NamedRefused> {
    const usable = usableAsNamed(text)
    if ('kind' in usable) return usable
    const wrong = await fitsPurposes(usable.value, ['lock'])
    if (wrong) return wrong
    const { id, isWhole } = await aboutKey(usable.value)
    if (!isWhole) return refuse('not_the_key', 'This is only the half of a key that everybody may have. What was locked with it opens with the other half.')
    const now = await this.valueNow(areaId, name, place)
    if (now !== null && 'kind' in now) return now
    if (now?.value === usable.value) return refuse('same', 'This is the key that holds already.')
    return this.deps.store.inArea(areaId, async (tx) => {
      if (!(await holdSettings(tx))) return refuse('not_there', GONE)
      const kept = await listKeptKeys(tx, name)
      // the same request once more
      if (kept.some((one) => one.id === id)) return { kind: 'kept', id }
      if (kept.length >= MOST_KEPT_KEYS) return refuse('too_many_kept', TOO_MANY_KEPT)
      await this.keep(tx, areaId, name, usable.value, { by: nameOfSecretActor(actor), at: this.deps.clock.now() })
      await this.note(tx, 'secret.old_key_given', actor, name, { number: id })
      return { kind: 'kept', id }
    }, 'named_secrets.add_kept')
  }

  /** What was locked with this key of before cannot be opened any more. False: there is none. */
  async dropKept(areaId: string, name: string, id: string, actor: AreaActor): Promise<boolean> {
    return this.deps.store.inArea(areaId, async (tx) => {
      await holdSettings(tx)
      if (!(await deleteStoredSecret(tx, rowOfKept(name, id)))) return false
      await this.note(tx, 'secret.old_key_deleted', actor, name, { number: id })
      return true
    }, 'named_secrets.drop_kept')
  }

  /** The new value goes, and the one that holds stays. False: none waits. */
  async dropNext(areaId: string, name: string, actor: AreaActor, seen: string | null = null): Promise<boolean | 'other'> {
    return this.deps.store.inArea(areaId, async (tx) => {
      await holdSettings(tx)
      const next = seen === null ? null : await getSecret(tx, rowOfNext(name))
      if (next && idOf(next) !== seen) return 'other'
      if (!(await deleteStoredSecret(tx, rowOfNext(name)))) return false
      await setNextOfSecret(tx, name, { keepHours: null, looks: null })
      await this.note(tx, 'secret.new_dropped', actor, name)
      return true
    }, 'named_secrets.drop_next')
  }

  /** The one before does not go on any more, from the next call on. False: there is none. */
  async endOld(areaId: string, name: string, actor: AreaActor): Promise<boolean> {
    return this.deps.store.inArea(areaId, async (tx) => {
      await holdSettings(tx)
      if ((await deleteOldSecrets(tx, { name: rowOfNamed(name) })).length === 0) return false
      await this.note(tx, 'secret.old_ended', actor, name)
      return true
    }, 'named_secrets.end_old')
  }

  /** Null: nobody has given it yet. */
  private async valueNow(areaId: string, name: string, place: PlaceOfNamed): Promise<{ value: string } | NamedRefused | null> {
    try {
      return { value: (await this.deps.secrets.lookAtNamedOne(areaId, name)).value }
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      // one that nobody can open any more is there to be replaced, and so is one that nobody has given
      if (place === 'stored') return null
      return refuse('place_says_no', error.message)
    }
  }

  private serviceOf(place: Exclude<PlaceOfNamed, 'stored'>): [KeyService, string] {
    const [[source, reference]] = Object.entries(place) as [[ServiceName, string]]
    const service = this.deps.services[source]
    if (!service) throw new SecretUnreadable('not_allowed', `The settings of the installation have no access to this key service ("secrets.${source}").`)
    return [service, reference]
  }
  private async readOutside(place: Exclude<PlaceOfNamed, 'stored'>): Promise<string> {
    const [service, reference] = this.serviceOf(place)
    return service.read(reference)
  }
  private async writeOutside(place: Exclude<PlaceOfNamed, 'stored'>, value: string): Promise<void> {
    const [service, reference] = this.serviceOf(place)
    await service.write(reference, value)
  }

  private open(areaId: string, { name }: Pick<SecretRow, 'name'>, { ciphertext, keyId }: Pick<SecretRow, 'ciphertext' | 'keyId'>): string {
    return openSecret(this.deps.keys, ['secret', areaId, name], { ciphertext: ciphertext!, keyId: keyId! })
  }
  private isValue(areaId: string, row: SecretRow, value: string): boolean {
    try {
      return this.open(areaId, row, row) === value
    } catch (error) {
      if (error instanceof SecretUnreadable) return false
      throw error
    }
  }

  private async note(tx: AreaTx, type: string, actor: AreaActor, name: string, more: JsonObject = {}): Promise<void> {
    // a field with the name "secret" would be hidden in the record
    await addAreaEvent(tx, this.deps.clock, { type, v: 1, actor, details: { named: name, ...more } })
  }
}

/**
 * Whether this person has given all that a place gets with this secret: the value, and the one before it, with which a system is asked that refuses the new
 * one. Of a value in a key service nobody can say who has put it there last.
 */
export const isAllOf = ({ source, changedBy, old }: Pick<SecretRow, 'source' | 'changedBy' | 'old'>, by: string): boolean => source === 'stored' && changedBy === by && (old === null || old.by === by)

/** Who has "changed" the row of a secret that lies outside: nobody knows since when its value is there. */
export const OF_THE_SETTINGS = 'settings'

/** Takes all of it away, in the transaction that takes the setting away. Whoever calls it knows that nothing uses it. */
export const forgetNamedSecret = (tx: AreaTx, name: string): Promise<void> => deleteNamedSecret(tx, name)

const CAN_ONLY = { lock: 'This key can only sign, and the secret is there to encrypt. Take one with 32 random bytes, or one of RSA or OpenPGP.', sign: 'This key can only encrypt, and the secret is there to sign.' } as const
/** Whether a value can be used for this. Null: it can, or nobody has said what it is for. */
export async function fitsPurposes(value: string, all: readonly SecretPurpose[] | undefined): Promise<NamedRefused | null> {
  if (all === undefined) return null
  const purposes = keyPurposesOf(all)
  if (purposes.length === 0) return value.length > LONGEST_PASSWORD ? refuse('not_usable', `The password of a file has at most ${LONGEST_PASSWORD} letters.`) : null
  try {
    const { can, kind } = await aboutKey(value)
    const missing = purposes.find((one) => !can.includes(one))
    if (missing === undefined) return null
    return refuse('not_the_key', missing === 'lock' && kind === 'secret' ? 'A key for AES-256-GCM has 32 bytes, written in hex or base64, and this text is none. "openssl rand -base64 32" makes one, and this page does too.' : CAN_ONLY[missing])
  } catch (error) {
    if (error instanceof ProtectProblem) return refuse('not_the_key', error.message)
    throw error
  }
}

/** What a person or a program gave as the value of one, or what is wrong with it. */
export function usableAsNamed(text: string): { value: string } | NamedRefused {
  const usable = usableAsSecret(text)
  if ('problem' in usable) return refuse('not_usable', `The value ${usable.problem}.`)
  if (usable.value.trim() === '') return refuse('not_usable', 'The value has nothing but blanks.')
  return usable.value.includes('\0') ? refuse('not_usable', 'The value has a sign in it that nobody can see, and no system takes it.') : { value: usable.value }
}

/** A name for a secret out of what people call it: "Shop key (EU)" becomes `shop-key-eu`. Empty: nothing of it can be one. */
export function secretNameOf(title: string): string {
  const plain = title.normalize('NFKD').replace(/ß/g, 'ss').replace(/\p{M}/gu, '').toLowerCase()
  const name = plain.replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 63).replace(/-+$/, '')
  return SECRET_NAME.test(name) ? name : ''
}
