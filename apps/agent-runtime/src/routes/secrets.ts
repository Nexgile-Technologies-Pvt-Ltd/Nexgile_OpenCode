/**
 * The named secrets of an area (TOL-1): one page for all of them, and the same for programs, so that a pipeline can renew what it knows. A value goes in and never
 * comes out: no answer, no event and no line of the log holds one. docs/agents/named-secrets.md is the page.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { isPlaceName, OUTSIDE_PLACES } from '@nexgile/agent-runtime/outside-places'
import { pageServiceKind } from '@nexgile/agent-runtime/recognition'
import { daysUntil, DEFAULT_KEEP_HOURS, type Looks, MOST_KEEP_HOURS, type NamedRefusal, type PlaceOfNamed, RENEW_NOTICE_DAYS, SECRET_NAME, SECRET_PURPOSES, SECRET_PURPOSES_RULES, type SecretSetting } from '@nexgile/agent-runtime/secrets'
import { type ConnectionEventRow, namesOfIds, ROLES } from '@nexgile/agent-runtime/store'
import { KEY_PURPOSES, PROTECT_WAYS } from '@nexgile/agent-spec/protect'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { NEW_KEYS } from '@nexgile/protect'
import { z } from 'zod'
import { USES_OF } from '../area-settings/secret-uses.ts'
import { programOf } from '../channel-programs.ts'
import { hasFeature } from '../features.ts'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Day, Name, reason, RoleName, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import type { AnyRefused, KeyToMake, SecretRefused, SecretToSee } from '../secrets/desk.ts'
import { PLACES_OUTSIDE } from '../secrets/places.ts'
import { settingRefusal } from './area-settings.ts'
import { onlyInFile } from './connections.ts'
import { namesIn, personOf } from './people.ts'
import { namedRoles } from './roles-named.ts'

const AREA = '/api/v1/areas/:area'
const PAGE = 200
const HISTORY = 50
const OLD_DAYS = 365
const READS = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const SEES_ALL = { kind: 'roles', roles: ['auditor', 'administrator'] } as const
/** An access key too, for a pipeline. */
const RENEWS = { kind: 'roles', roles: ['administrator'] } as const
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const

/** Whoever did it. `key`: a program with an access key, by the name of that key. */
const Who = z.object({ kind: z.enum(['person', 'key', 'system']), /** Null: nobody knows it any more. */ name: z.string().nullable() })
const PlaceKind = z.enum(['stored', ...PLACES_OUTSIDE])
const Use = z.object({
  /** For `secrets.use` and `secrets.move`: `connections.shop`, `channels.slack#botToken`. */
  id: z.string(),
  of: z.enum(USES_OF),
  /** What people call it. */
  title: z.string(),
  /** By which its own page is found. Null: it has none, because the settings file alone has it. */
  page: z.string().nullable(),
  /** Which of its secrets it is. Null: it has one alone. */
  part: z.string().nullable(),
  from: z.enum(['file', 'page']),
  /** After a renewal it takes the value of before too, as long as that one goes on. False: only the new one, such as the password of an account. */
  takesOld: z.boolean(),
})
const Look = z.object({
  id: z.string(),
  /** `works`: it signs in with the value. `cannot_try`: nothing can ask it, and `message` says why. */
  state: z.enum(['works', 'refused', 'no_answer', 'cannot_try']),
  message: z.string().nullable(),
})
const Secret = z.object({
  name: z.string(),
  title: z.string().nullable(),
  about: z.string().nullable(),
  /** The role that looks after it. */
  owner: z.string().nullable(),
  /** Null: you may not see where it lies. */
  place: z.object({ kind: PlaceKind, /** What it is called there. Null: the Runtime keeps it. */ reference: z.string().nullable() }).nullable(),
  renewBy: Day.nullable(),
  /** It is a key for steps that encrypt (`lock`) and sign (`sign`), and `secrets.key` tells more of it, or a password with which files open (`files`). Null: it is one with which places sign in. */
  purposes: z.array(z.enum(SECRET_PURPOSES)).nullable(),
  /** Until the end of that day. Below 0: it is over. */
  daysLeft: z.int().nullable(),
  /** `file`: the settings file names it. It is fixed there, and only its value is given here. */
  from: z.enum(['file', 'page']),
  /** The number of its newest change: the next one names it. */
  change: z.number().nullable(),
  /** The Runtime can put a new value there. It only reads a variable and a file. */
  isWritable: z.boolean(),
  /** Who gave the value that holds, and when. Null: nobody has given one yet, or it came to its place without the Runtime. */
  value: z.object({ by: Who, at: Time, /** It is encrypted with an older key of `encryptionKeys`. */ hasOldKey: z.boolean() }).nullable(),
  /** The Runtime has a value for it, or reads it where it lies. */
  hasValue: z.boolean(),
  /** Until then the one before goes on beside it. */
  oldUntil: Time.nullable(),
  /** The new value that waits until every place has taken it. */
  next: z.object({
    /** `secrets.take` names it, so that nobody takes one that they have not seen. */
    id: z.string(),
    by: Who,
    at: Time,
    /** So long the one before goes on after it. */
    keepHours: z.int(),
    tested: z.object({ at: Time, places: z.array(Look) }).nullable(),
  }).nullable(),
  usedAt: Time.nullable(),
  uses: z.array(Use),
})
const HISTORY_OF = ['made', 'changed', 'removed', 'value_given', 'moved', 'new_put', 'new_tested', 'renewed', 'new_dropped', 'old_ended', 'old_key_given', 'old_key_deleted', 'renew_soon', 'deleted'] as const
const Event = z.object({
  number: z.int(),
  at: Time,
  by: Who,
  what: z.enum(HISTORY_OF),
  /** Of `moved`: the place whose own secret it was. */
  from: z.string().nullable(),
  /** Of `new_put`: so long the one before goes on. */
  keepHours: z.int().nullable(),
  /** Of `new_tested`: how many places took it, and how many not. */
  works: z.int().nullable(),
  refused: z.int().nullable(),
  /** Of `renewed`: it was taken although these places had not taken it, and why. */
  without: z.array(z.string()).nullable(),
  reason: z.string().nullable(),
  /** Of `old_key_given` and `old_key_deleted`: the number of the key. */
  key: z.string().nullable(),
  /** Of `renew_soon`: so many days before the day. 0: the day was over. */
  days: z.int().nullable(),
})

const OF_NAMED: Record<NamedRefusal, HttpErrorCode> = { not_there: 'not_found', only_read: 'conflict', not_usable: 'bad_request', same: 'conflict', waits_already: 'conflict', nothing_waits: 'conflict', places_missing: 'conflict', not_the_key: 'bad_request', too_many_kept: 'conflict', place_says_no: 'conflict' }
const OF_DESK: Record<SecretRefused['code'], HttpErrorCode> = { no_name: 'bad_request', exists: 'conflict', no_value: 'conflict', no_place: 'not_found', own: 'conflict', wrong_value: 'bad_request', second_first: 'conflict' }
function refusal(refused: AnyRefused): HttpError {
  const { code, message } = refused
  if (Object.hasOwn(OF_DESK, code)) {
    const { field } = refused as SecretRefused
    return new HttpError(OF_DESK[code as SecretRefused['code']], message, { reason: code, ...(field !== undefined && { fields: [{ field, message }] }) })
  }
  if (Object.hasOwn(OF_NAMED, code) && !('problems' in refused) && code !== 'not_there' && code !== 'not_usable' && code !== 'not_the_key') {
    const { places = [] } = refused as { places?: string[] }
    return new HttpError(OF_NAMED[code as NamedRefusal], message, { reason: code, ...(places.length > 0 && { fields: places.map((place) => ({ field: place, message: 'has not taken the new value' })) }) })
  }
  if (code === 'not_the_key') return new HttpError('bad_request', message, { reason: code, fields: [{ field: 'value', message }] })
  if (code === 'not_there') return notThere()
  if (code === 'not_usable' && !('problems' in refused)) return new HttpError('bad_request', message, { reason: code, fields: [{ field: 'value', message }] })
  const { code: asked, message: words, more } = settingRefusal(refused as Parameters<typeof settingRefusal>[0])
  return new HttpError(asked, words, { ...more, ...(more.fields && { fields: more.fields.map((one) => ({ ...one, field: one.field.replace(/^value\./, '') })) }) })
}
const notThere = (): HttpError => new HttpError('not_found', 'There is no such secret in this area.')

const seesAll = (caller: Caller, area: string): boolean => SEES_ALL.roles.some((role) => rolesOf(caller, area).has(role))
const zoneOf = ({ settings }: Runtime, area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone

/** Who the actors of rows and events are: `key:` and its id, `system`, or the id of a person. */
async function whoOf(runtime: Runtime, area: string, ids: readonly string[]): Promise<(id: string) => z.input<typeof Who>> {
  const names = await namesIn(runtime, area, ids.filter((id) => !id.startsWith('key:') && id !== 'system'))
  const keyIds = ids.flatMap((id) => (id.startsWith('key:') ? [id.slice(4)] : []))
  const keys = keyIds.length === 0 ? {} : (await runtime.store.inArea(area, (tx) => namesOfIds(tx, { keys: keyIds }), 'secrets.keys')).keys
  return (id) => (id === 'system' ? { kind: 'system', name: null } : id.startsWith('key:') ? { kind: 'key', name: keys[id.slice(4)] ?? null } : { kind: 'person', name: names.get(id) ?? null })
}
const actorsOf = (all: readonly SecretToSee[]): string[] => [...new Set(all.flatMap(({ value, next }) => [...(value ? [value.by] : []), ...(next ? [next.by] : [])]))]

type Addresses = ReadonlyMap<string, { id: string; title: string | null; workflowTitle: string | null; workflow: string }>
/** The event addresses by their names, when one of these secrets is used by one. */
const addressesOf = async (runtime: Runtime, area: string, all: readonly SecretToSee[]): Promise<Addresses> =>
  all.some(({ uses }) => uses.some(({ of }) => of === 'event_address')) ? new Map((await runtime.eventAddresses.list(area)).map((one) => [one.name, one])) : new Map()
/** How the page calls whoever uses a secret. */
function titleOfUse({ of, name }: SecretToSee['uses'][number], addresses: Addresses): string {
  const address = of === 'event_address' ? addresses.get(name) : undefined
  const title = of === 'channel' ? programOf(name)?.title : of === 'page_service' ? pageServiceKind(name)?.title : of === 'outside_place' && isPlaceName(name) ? OUTSIDE_PLACES[name].title : address ? (address.title ?? address.workflowTitle ?? address.workflow) : undefined
  return title ?? name
}

type Shown = (one: SecretToSee) => z.input<typeof Secret>
async function showing(runtime: Runtime, area: string, caller: Caller, all: readonly SecretToSee[]): Promise<Shown> {
  const isAll = seesAll(caller, area)
  const who = await whoOf(runtime, area, actorsOf(all))
  const addresses = await addressesOf(runtime, area, all)
  const [now, timeZone] = [runtime.clock.now(), zoneOf(runtime, area)]
  return ({ name, setting: { title = null, about = null, owner = null, place, renewBy = null, purposes = null }, value, next, uses, change, from, isWritable, oldUntil, usedAt }) => ({
    name, title, about, owner, renewBy, purposes, change, from, isWritable, oldUntil, usedAt,
    daysLeft: renewBy === null ? null : daysUntil(renewBy, now, timeZone),
    place: isAll ? placeToSee(place) : null,
    value: value && { by: who(value.by), at: value.at, hasOldKey: value.hasOldKey },
    hasValue: value !== null || place !== 'stored',
    next: next && isAll ? { id: next.id, by: who(next.by), at: next.at, keepHours: next.keepHours, tested: next.looks && testedToSee(next.looks) } : null,
    uses: uses.map((use) => {
      const { id, of, name: of_, part, from: said } = use
      return { id, of, part, from: said, takesOld: runtime.secretDesk.takesOld(area, use), title: titleOfUse(use, addresses), page: of === 'start' || of === 'check' ? null : of === 'event_address' ? (addresses.get(of_)?.id ?? null) : of_ }
    }),
  })
}
function placeToSee(place: PlaceOfNamed): z.input<typeof Secret>['place'] {
  if (place === 'stored') return { kind: 'stored', reference: null }
  const [[kind, reference]] = Object.entries(place) as [[(typeof PLACES_OUTSIDE)[number], string]]
  return { kind, reference }
}
const testedToSee = ({ at, places }: Looks) => ({ at: new Date(at), places })

/** Which of them is meant by a filter of the page. */
const FILTERS = {
  soon: ({ setting: { renewBy } }, { now, timeZone }) => renewBy !== undefined && daysUntil(renewBy, now, timeZone) <= RENEW_NOTICE_DAYS[0],
  // who names a key is not known here: a package does, and no setting
  unused: ({ uses, setting }) => uses.length === 0 && setting.purposes === undefined,
  old: ({ value }, { now }) => value !== null && now.getTime() - value.at.getTime() > OLD_DAYS * 86_400_000,
} satisfies Record<string, (one: SecretToSee, at: { now: Date; timeZone: string }) => boolean>
type Filter = keyof typeof FILTERS
const text = (word: string | undefined): string => lookedFor(word ?? '')
function fits({ name, setting: { title, about, owner }, uses }: SecretToSee, search: string, addresses: Addresses): boolean {
  const all = [name, title, about, owner, ...uses.flatMap((use) => [use.name, titleOfUse(use, addresses)])].map(text).join('\n')
  return lookedFor(search).split(/\s+/).every((word) => all.includes(word))
}

const Place = z.union([z.literal('stored'), ...PLACES_OUTSIDE.map((kind) => z.strictObject({ [kind]: z.string().min(1).max(1000) }))], { error: 'is "stored", or one of { vault, aws, azure, google, env, file } with what the secret is called there' })
/** A value of 64 KB, also with signs of several bytes. */
const Value = z.string().min(1, 'is empty').max(100_000)
const aboutIt = {
  title: Name.optional(),
  about: z.string().trim().min(1).max(1000).optional(),
  owner: RoleName.optional(),
  place: Place.default('stored'),
  renewBy: Day.optional(),
  /** `lock` and `sign`: a key for steps that encrypt and sign. `files`, always alone: a password with which files open. */
  purposes: z.array(z.enum(SECRET_PURPOSES)).min(1).max(KEY_PURPOSES.length).refine(...SECRET_PURPOSES_RULES[0]).refine(...SECRET_PURPOSES_RULES[1]).optional(),
}
/** A key that the Runtime makes for steps that encrypt and sign. */
const NewKey = z.strictObject({
  /** `secret`: 32 random bytes, for AES-256-GCM and for HMAC. */
  kind: z.enum(NEW_KEYS),
  /** Of a key of OpenPGP: whose it is, such as `Acme payroll <payroll@acme.test>`. */
  user: z.string().trim().min(1).max(200).optional(),
  /** Of a key of OpenPGP: the last day on which somebody encrypts for it. */
  until: Day.optional(),
})
const toMake = ({ kind, user, until }: z.output<typeof NewKey>): KeyToMake => ({ kind, user, ...(until !== undefined && { until: new Date(Date.parse(`${until}T00:00:00Z`) + 86_400_000) }) })
/** What anybody may know of a key. */
const Key = z.object({
  /** `secret`: random bytes. */
  kind: z.enum(['secret', 'rsa', 'ed25519', 'openpgp']),
  /** Its number, which stands behind the name of the secret in what was encrypted or signed with it. */
  id: z.string(),
  /** Of OpenPGP: all of its 40 letters, to compare with a partner. */
  fingerprint: z.string().nullable(),
  /** False: only the half that everybody may have, such as the one of a partner. It encrypts and checks, and neither opens nor signs. */
  isWhole: z.boolean(),
  /** What it can do. */
  can: z.array(z.enum(KEY_PURPOSES)),
  /** Of an RSA key. */
  bits: z.int().nullable(),
  /** Of OpenPGP: whose it is. */
  users: z.array(z.string()),
  until: Time.nullable(),
  /** What a partner gets. Null: it has no half that one may give away. */
  publicText: z.string().nullable(),
})
const ShortName = z.string().max(63).regex(SECRET_NAME, 'has small letters, digits and "-", and at most 63 of them')
const Why = reason('says nothing: write why, for the record')
const Change_ = z.int().min(1).max(2_147_483_647)
const PlaceId = z.string().min(3).max(500).regex(/^[A-Za-z]+\.[^\p{Cc}\p{Cs}]+$/u, 'is no place, such as "connections.shop"')
const settingOf = ({ title, about, owner, place, renewBy, purposes }: { [K in keyof typeof aboutIt]?: unknown }): SecretSetting =>
  Object.fromEntries(Object.entries({ title, about, owner, place, renewBy, purposes }).filter(([, one]) => one !== undefined)) as unknown as SecretSetting

/** What a secret is stands in the settings of the area. A value can be renewed without that part. */
function assertSettings({ settings }: Runtime, area: string): void {
  if (!hasFeature(settings, area, 'settings')) throw onlyInFile()
}

const NEEDS_FLOWS = 'Steps that encrypt and sign come with the new part "flows", which is not on in this area.'
const NEEDS_FILES = 'A password of files is for an area that takes files, and this one takes none.'
/** A key for steps is one of the part `flows`, and a password of files one of `files`. `before`: what the secret is now, and that stays as it is when the part was turned off. */
function assertKeysHere({ settings }: Runtime, area: string, { purposes }: { purposes?: readonly string[] | undefined }, before: SecretSetting | null = null): void {
  if (purposes === undefined || before?.purposes) return
  if (purposes.includes('files')) {
    if (!hasFeature(settings, area, 'files') && !hasFeature(settings, area, 'knowledge')) throw new HttpError('bad_request', NEEDS_FILES, { reason: 'part_off', fields: [{ field: 'purposes', message: NEEDS_FILES }] })
    return
  }
  if (!hasFeature(settings, area, 'flows')) throw new HttpError('bad_request', NEEDS_FLOWS, { reason: 'part_off', fields: [{ field: 'purposes', message: NEEDS_FLOWS }] })
}

const params = z.object({ area: z.string(), secret: z.string().max(100) })
const Made = z.object({ name: z.string(), /** The change waits until another administrator agrees. Null: it holds. */ proposal: z.string().nullable() })
const NO_VALUES = 'No value is in the answer.'

export const secretRoutes = [
  route({
    id: 'secrets.list',
    method: 'GET',
    path: `${AREA}/secrets`,
    feature: 'connections',
    who: READS,
    summary: `The secrets of the area with a name of their own: what each is for, who looks after it, where it lies, who uses it and by when it should be renewed. ${NO_VALUES}`,
    query: z.object({
      /** Words of the name, of the sentence, of the role or of what uses it. */
      search: Search.optional(),
      /** `soon`: to be renewed within 30 days, or too late already. `unused`: nobody uses it. `old`: its value is older than a year. */
      only: z.enum(['soon', 'unused', 'old']).optional(),
      /** `next` of the page before. */
      after: ShortName.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({
      secrets: z.array(Secret),
      next: z.string().nullable(),
      /** Of the whole area, whatever was looked for. */
      counts: z.object({ all: z.int(), soon: z.int(), unused: z.int(), old: z.int() }),
      /** Values that the Runtime still keeps, although the settings file does not name their secret any more. */
      leftBehind: z.array(z.object({ name: z.string(), by: Who, at: Time })),
      /** You can make, change and renew them here. */
      mayChange: z.boolean(),
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { search, only, after, limit } }) {
      const all = await runtime.secretDesk.list(area)
      const at = { now: runtime.clock.now(), timeZone: zoneOf(runtime, area) }
      const count = (filter: Filter): number => all.filter((one) => FILTERS[filter](one, at)).length
      const addresses = search === undefined ? new Map<string, never>() : await addressesOf(runtime, area, all)
      const found = all.filter((one) => (after === undefined || one.name > after) && (only === undefined || FILTERS[only](one, at)) && (search === undefined || fits(one, search, addresses)))
      const page = found.slice(0, limit)
      const left = seesAll(caller, area) ? await runtime.secretDesk.leftBehind(area) : []
      const [show, who] = [await showing(runtime, area, caller, page), await whoOf(runtime, area, left.map(({ by }) => by))]
      return {
        secrets: page.map(show), next: found.length > limit ? page.at(-1)!.name : null, counts: { all: all.length, soon: count('soon'), unused: count('unused'), old: count('old') },
        leftBehind: left.map(({ name, by, at: since }) => ({ name, by: who(by), at: since })), mayChange: mayChange(runtime, area, caller), timeZone: at.timeZone,
      }
    },
  }),
  route({
    id: 'secrets.choices',
    method: 'GET',
    path: `${AREA}/secret-choices`,
    feature: 'connections',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: `What a form for a secret offers: the names that there are already, the roles that can look after one, and the places outside that the settings file has opened to the area. ${NO_VALUES}`,
    answer: z.object({
      /** For a form that lets a place use one. */
      secrets: z.array(z.object({ name: z.string(), title: z.string().nullable(), hasValue: z.boolean() })),
      roles: z.array(z.string()),
      /** What the names there have to be, or how they begin when there is a `*` at the end. */
      places: z.array(z.object({ kind: z.enum(PLACES_OUTSIDE), names: z.array(z.string()) })),
      today: Day,
    }),
    async handle({ runtime, area }) {
      const { secretPlaces, roles } = runtime.settings.areas.find(({ id }) => id === area)!
      const [all, named] = await Promise.all([runtime.secretDesk.list(area), namedRoles(runtime, area)])
      return {
        // no place signs in with a key for steps
        secrets: all.filter(({ setting }) => setting.purposes === undefined).map(({ name, setting: { title = null, place }, value }) => ({ name, title, hasValue: value !== null || place !== 'stored' })),
        roles: [...ROLES, ...[...new Set([...named.keys(), ...Object.keys(roles)])].filter((role) => !(ROLES as readonly string[]).includes(role)).sort()],
        places: PLACES_OUTSIDE.flatMap((kind) => (secretPlaces[kind] ? [{ kind, names: secretPlaces[kind] }] : [])),
        today: dayOf(runtime.clock.now(), zoneOf(runtime, area)),
      }
    },
  }),
  route({
    id: 'secrets.make',
    method: 'POST',
    path: `${AREA}/secrets`,
    feature: 'connections',
    who: RENEWS,
    summary: `A new secret with a name, which connections, models, channels and other places can share. Its value is given with it, or later, or it lies outside already. ${NO_VALUES}`,
    body: z.strictObject({
      /** The short name that the settings use. Without it, it is made out of `title`. */
      name: ShortName.optional(),
      ...aboutIt,
      value: Value.optional(),
      /** In place of a value, of a secret with `purposes`: the Runtime makes the key. */
      newKey: NewKey.optional(),
      reason: Why,
    }).refine(({ name, title }) => name !== undefined || title !== undefined, { path: ['title'], message: 'is missing' })
      .refine(({ value, newKey }) => value === undefined || newKey === undefined, { path: ['value'], message: 'stands beside "newKey": write one of the two' }),
    anyText: 'a value can have any sign, and the one that no system takes is refused with a word for it',
    status: 201,
    errors: ['conflict', 'forbidden', 'too_large'],
    answer: Made,
    async handle({ runtime, area, caller, body: { name, value, newKey, reason: why, ...about } }) {
      assertSettings(runtime, area)
      assertKeysHere(runtime, area, about)
      const made = await runtime.secretDesk.make(area, { name, setting: settingOf(about), value: value ?? null, newKey: newKey && toMake(newKey), reason: why }, actorOf(caller))
      if (made.kind === 'refused') throw refusal(made)
      return { name: made.name, proposal: made.proposal }
    },
  }),
  route({
    id: 'secrets.move',
    method: 'POST',
    path: `${AREA}/secrets/move`,
    feature: 'connections',
    who: CHANGES,
    summary: `Makes a secret with a name out of the one that a place has for itself, such as a connection. Nobody types it again, and the place goes on with it. ${NO_VALUES}`,
    body: z.strictObject({ from: PlaceId, name: ShortName.optional(), ...aboutIt, reason: Why }).refine(({ name, title }) => name !== undefined || title !== undefined, { path: ['title'], message: 'is missing' }),
    status: 201,
    errors: ['not_found', 'conflict', 'forbidden'],
    answer: Made,
    async handle({ runtime, area, caller, body: { from, name, reason: why, ...about } }) {
      assertSettings(runtime, area)
      const made = await runtime.secretDesk.move(area, from, { name, setting: settingOf(about), reason: why, by: personOf(caller).id })
      if (made.kind === 'refused') throw refusal(made)
      return { name: made.name, proposal: made.proposal }
    },
  }),
  route({
    id: 'secrets.get',
    method: 'GET',
    path: `${AREA}/secrets/:secret`,
    feature: 'connections',
    who: READS,
    summary: `One secret of the area with every place that uses it, and the new value that waits. ${NO_VALUES}`,
    params,
    answer: Secret.extend({
      /** What stands in its value, when a place signs in with several parts: whoever renews it gives each. Null: it is one text. */
      fields: z.array(z.object({ name: z.string(), isRequired: z.boolean(), isLong: z.boolean() })).nullable(),
      /**
       * Whether the Runtime can read it outside at this moment. `held`: its key service does not answer, and the value that was read last goes on until `until`.
       * `away`: it does not answer, and calls that need the secret do not leave. `wrong`: it cannot be read, and `message` says why. Null: the Runtime keeps it itself, or you may not see where it lies.
       */
      outside: z.object({ state: z.enum(['answers', 'held', 'away', 'wrong']), readAt: Time.nullable(), until: Time.nullable(), message: z.string().nullable() }).nullable(),
      mayChange: z.boolean(),
      /** You see what was done with it. */
      seesHistory: z.boolean(),
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, params: { secret } }) {
      const found = await runtime.secretDesk.get(area, secret)
      if (!found) throw notThere()
      const outside = seesAll(caller, area) ? await runtime.secretDesk.lookOutside(area, secret) : null
      return {
        ...(await showing(runtime, area, caller, [found]))(found),
        outside: outside && { state: outside.state, readAt: 'readAt' in outside ? outside.readAt : null, until: 'until' in outside ? outside.until : null, message: 'message' in outside ? outside.message : null },
        fields: runtime.secretDesk.fieldsOf(area, found.uses)?.map(({ name, isRequired, isLong }) => ({ name, isRequired, isLong: isLong === true })) ?? null,
        mayChange: mayChange(runtime, area, caller), seesHistory: seesAll(caller, area), timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'secrets.history',
    method: 'GET',
    path: `${AREA}/secrets/:secret/history`,
    feature: 'connections',
    who: SEES_ALL,
    summary: `What was done with a secret, the newest first: who made, tested and renewed it, and when. Also of one that was deleted. ${NO_VALUES}`,
    params,
    query: z.object({ /** `next` of the page before. */ before: z.coerce.number().int().min(1).max(2_147_483_647).optional(), limit: z.coerce.number().int().min(1).max(PAGE).default(HISTORY) }),
    answer: z.object({ events: z.array(Event), next: z.int().nullable(), timeZone: z.string() }),
    async handle({ runtime, area, params: { secret }, query: { before, limit } }) {
      const rows = await runtime.secretDesk.history(area, secret, { before: before ?? null, limit: limit + 1 })
      if (rows.length === 0 && before === undefined && !(await runtime.secretDesk.get(area, secret))) throw notThere()
      const page = rows.slice(0, limit)
      const idOf = ({ actor }: ConnectionEventRow): string => (actor.kind === 'person' ? actor.id : actor.kind === 'access_key' ? `key:${actor.id}` : 'system')
      const who = await whoOf(runtime, area, page.map(idOf))
      return { events: page.flatMap((row) => eventToSee(row, who(idOf(row)))), next: rows.length > limit ? page.at(-1)!.number : null, timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'secrets.change',
    method: 'PUT',
    path: `${AREA}/secrets/:secret`,
    feature: 'connections',
    who: RENEWS,
    summary: `Changes what a secret is called, what it is for, who looks after it, where it lies and by when it should be renewed. Its value stays, and it moves to a place outside only when the same value lies there. ${NO_VALUES}`,
    params,
    body: z.strictObject({ ...aboutIt, /** `change` of the secret that you have seen. */ replaces: Change_.nullable(), reason: Why }),
    errors: ['not_found', 'conflict', 'forbidden'],
    answer: z.object({ change: z.number().nullable(), proposal: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { secret }, body: { replaces, reason: why, ...about } }) {
      assertSettings(runtime, area)
      const now = await runtime.secretDesk.get(area, secret)
      if (!now) throw notThere()
      assertKeysHere(runtime, area, about, now.setting)
      const answer = await runtime.secretDesk.change(area, secret, { setting: settingOf(about), replaces, reason: why }, actorOf(caller))
      if (answer.kind === 'refused') throw refusal(answer)
      return { change: answer.kind === 'changed' ? answer.number : null, proposal: answer.kind === 'waits' ? answer.proposal : null }
    },
  }),
  route({
    id: 'secrets.delete',
    method: 'DELETE',
    path: `${AREA}/secrets/:secret`,
    feature: 'connections',
    who: RENEWS,
    summary: 'Deletes a secret with its value. One that something uses is not deleted: the answer says who needs it. A value that the settings file left behind goes too.',
    params,
    body: z.strictObject({ /** `change` of the secret that you have seen. Without it, the newest one. */ replaces: Change_.nullable().default(null), reason: Why }),
    errors: ['not_found', 'conflict', 'forbidden'],
    answer: z.object({ /** The change waits until another administrator agrees. Null: it is gone. */ proposal: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { secret }, body: { replaces, reason: why } }) {
      assertSettings(runtime, area)
      const actor = actorOf(caller)
      if (!(await runtime.secretDesk.get(area, secret))) {
        if (await runtime.secretDesk.forget(area, secret, actor)) return { proposal: null }
        throw notThere()
      }
      const answer = await runtime.secretDesk.delete(area, secret, { replaces, reason: why }, actor)
      if (answer.kind === 'refused') throw refusal(answer)
      return { proposal: answer.kind === 'waits' ? answer.proposal : null }
    },
  }),
  route({
    id: 'secrets.put_value',
    method: 'POST',
    path: `${AREA}/secrets/:secret/value`,
    feature: 'connections',
    who: RENEWS,
    summary: `Puts a new value beside the one that holds. Nothing signs in with it before \`secrets.take\`. Where there is no value yet, it holds at once. ${NO_VALUES}`,
    params,
    body: z.strictObject({
      value: Value.optional(),
      /** In place of `value`, by the names of `fields`. */
      fields: z.record(z.string().max(100), z.string().max(100_000)).optional(),
      /** So long the one before goes on after the new one is taken. */
      keepHours: z.int().min(0).max(MOST_KEEP_HOURS).default(DEFAULT_KEEP_HOURS),
      /** The id of the new value that waits already, when yours takes its place. */
      replaces: z.string().max(100).nullable().default(null),
    }).refine(({ value, fields }) => (value === undefined) !== (fields === undefined), { path: ['value'], message: 'is missing, or stands beside "fields": write one of the two' }),
    anyText: 'a value can have any sign, and the one that no system takes is refused with a word for it',
    errors: ['not_found', 'conflict'],
    answer: z.object({ /** `waits`: test it, and take it then. `holds`: there was none before. */ state: z.enum(['waits', 'holds']), /** Of the one that waits. */ id: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { secret }, body: { value, fields, keepHours, replaces } }) {
      const put = await runtime.secretDesk.putNew(area, secret, value ?? fields!, { keepHours, replaces }, actorOf(caller))
      if (put.kind === 'refused') throw refusal(put)
      return { state: put.kind, id: put.kind === 'waits' ? put.id : null }
    },
  }),
  route({
    id: 'secrets.key',
    method: 'GET',
    path: `${AREA}/secrets/:secret/key`,
    feature: 'connections',
    who: READS,
    summary: 'What is known of a key for steps that encrypt and sign: which one it is, the half that a partner gets, the keys of before that still open what was encrypted with them, and the steps that use it. Never its secret half.',
    params,
    answer: z.object({
      /** Null: nobody has given one yet, or it cannot be read, and `problem` says why. */
      key: Key.nullable(),
      problem: z.string().nullable(),
      /** The new one that waits. Null: none does, or you may not see it. */
      next: Key.nullable(),
      /** The newest first. `at`: since then it encrypts nothing any more. */
      old: z.array(z.object({ id: z.string(), by: Who, at: Time })),
      /** Of the active releases of packages. */
      steps: z.array(z.object({ package: z.string(), workflow: z.string(), workflowTitle: z.string(), step: z.string(), stepTitle: z.string(), purpose: z.enum(KEY_PURPOSES), way: z.enum(PROTECT_WAYS) })),
    }),
    async handle({ runtime, area, caller, params: { secret } }) {
      const found = await runtime.secretDesk.keyOf(area, secret)
      if (!found) throw notThere()
      const { key, problem, next, old, steps } = found
      const who = await whoOf(runtime, area, old.map(({ by }) => by))
      return { key, problem, next: seesAll(caller, area) ? next : null, old: old.map(({ id, by, at }) => ({ id, by: who(by), at })), steps: steps.map(({ key: _, ...one }) => one) }
    },
  }),
  route({
    id: 'secrets.make_key',
    method: 'POST',
    path: `${AREA}/secrets/:secret/key`,
    feature: 'connections',
    who: RENEWS,
    summary: 'Makes a new key in the Runtime and puts it beside the one that holds, for a secret that is a key for steps. Nothing uses it before `secrets.take`. Where there is no key yet, it holds at once. Nobody ever gets its secret half.',
    params,
    body: NewKey.extend({
      /** So long a key that signs goes on beside the new one, for signatures on their way. One that encrypts opens for good what it has encrypted. */
      keepHours: z.int().min(0).max(MOST_KEEP_HOURS).default(DEFAULT_KEEP_HOURS),
      /** The id of the new one that waits already, when this one takes its place. */
      replaces: z.string().max(100).nullable().default(null),
    }),
    errors: ['not_found', 'conflict'],
    answer: z.object({ state: z.enum(['waits', 'holds']), id: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { secret }, body: { keepHours, replaces, ...key } }) {
      const put = await runtime.secretDesk.putNewKey(area, secret, toMake(key), { keepHours, replaces }, actorOf(caller))
      if (put.kind === 'refused') throw refusal(put)
      return { state: put.kind, id: put.kind === 'waits' ? put.id : null }
    },
  }),
  route({
    id: 'secrets.add_old_key',
    method: 'POST',
    path: `${AREA}/secrets/:secret/old-keys`,
    feature: 'connections',
    who: RENEWS,
    summary: 'Gives a key with which somebody has encrypted before, such as another program: from now on, texts that were encrypted with it are opened. It encrypts nothing.',
    params,
    body: z.strictObject({ value: Value }),
    anyText: 'a key can have any sign, and what is none is refused with a word for it',
    status: 201,
    errors: ['not_found', 'conflict'],
    answer: z.object({ /** The number of the key. */ id: z.string() }),
    async handle({ runtime, area, caller, params: { secret }, body: { value } }) {
      const kept = await runtime.secretDesk.addOldKey(area, secret, value, actorOf(caller))
      if (kept.kind === 'refused') throw refusal(kept)
      return { id: kept.id }
    },
  }),
  route({
    id: 'secrets.delete_old_key',
    method: 'DELETE',
    path: `${AREA}/secrets/:secret/old-keys/:key`,
    feature: 'connections',
    who: RENEWS,
    summary: 'Deletes a key of before. What was encrypted with it cannot be opened any more, by nobody.',
    params: params.extend({ key: z.string().regex(/^[0-9a-f]{16}$/) }),
    errors: ['not_found'],
    answer: z.object({}),
    async handle({ runtime, area, caller, params: { secret, key } }) {
      if (!(await runtime.secretDesk.dropOldKey(area, secret, key, actorOf(caller)))) throw new HttpError('not_found', 'This secret has no such key of before.')
      return {}
    },
  }),
  route({
    id: 'secrets.test',
    method: 'POST',
    path: `${AREA}/secrets/:secret/test`,
    feature: 'connections',
    who: RENEWS,
    summary: 'Asks every place that uses the secret whether it takes the new value, or the one that holds when none waits. It takes up to 40 seconds, and nothing is changed in any system.',
    params,
    errors: ['not_found', 'conflict'],
    answer: z.object({ /** Of the new value. False: none waits, and the one that holds was tried. */ isNew: z.boolean(), id: z.string().nullable(), at: Time, places: z.array(Look), /** Every place has taken it, or nothing can ask it. */ isGood: z.boolean() }),
    async handle({ runtime, area, caller, params: { secret } }) {
      const looks = await runtime.secretDesk.test(area, secret, actorOf(caller))
      if ('kind' in looks) throw refusal(looks)
      return { isNew: looks.isNew, id: looks.isNew ? looks.of : null, ...testedToSee(looks), isGood: looks.places.every(({ state }) => state === 'works' || state === 'cannot_try') }
    },
  }),
  route({
    id: 'secrets.take',
    method: 'POST',
    path: `${AREA}/secrets/:secret/take`,
    feature: 'connections',
    who: RENEWS,
    summary: 'The new value holds from now on for every place, and the one before goes on beside it for the time that was chosen. While a place has not taken the new one, this is refused and names the place.',
    params,
    body: z.strictObject({
      id: z.string().max(100),
      /** Why it is taken although a place has not taken it. That place fails until somebody repairs it. */
      anyway: Why.optional(),
      /** The next day by which it should be renewed. Without it, the day of before stays. */
      renewBy: Day.optional(),
    }),
    errors: ['not_found', 'conflict'],
    answer: z.object({ oldUntil: Time.nullable(), /** What became of `renewBy`. `waits`: another administrator agrees first. `fixed`: the day stands in the settings file. Null: none was given. */ renewBy: z.enum(['changed', 'waits', 'fixed']).nullable() }),
    async handle({ runtime, area, caller, params: { secret }, body: { id, anyway, renewBy } }) {
      const actor = actorOf(caller)
      const taken = await runtime.secretDesk.take(area, secret, { id, anyway: anyway ?? null }, actor)
      if (taken.kind === 'refused') throw refusal(taken)
      return { oldUntil: taken.oldUntil, renewBy: renewBy === undefined ? null : await runtime.secretDesk.renewBy(area, secret, renewBy, actor) }
    },
  }),
  route({
    id: 'secrets.drop',
    method: 'POST',
    path: `${AREA}/secrets/:secret/drop`,
    feature: 'connections',
    who: RENEWS,
    summary: 'The new value that waits goes, and the one that holds stays.',
    params,
    query: z.object({ /** The `id` of the one that the caller has seen. When another one waits by now, it stays. Left out: whichever waits. */ id: z.string().max(100).optional() }),
    errors: ['not_found', 'conflict'],
    answer: z.object({}),
    async handle({ runtime, area, caller, params: { secret }, query: { id } }) {
      const dropped = await runtime.secretDesk.drop(area, secret, actorOf(caller), id ?? null)
      if (dropped === 'other') throw new HttpError('conflict', 'Another new value waits by now, which you have not seen. It stays. Look at the page again.', { reason: 'waits_already' })
      if (!dropped) throw new HttpError('conflict', 'No new value waits for this secret.', { reason: 'nothing_waits' })
      return {}
    },
  }),
  route({
    id: 'secrets.end_old',
    method: 'POST',
    path: `${AREA}/secrets/:secret/end-old`,
    feature: 'connections',
    who: RENEWS,
    summary: 'The value of before does not go on any more, from the next call on.',
    params,
    errors: ['not_found', 'conflict'],
    answer: z.object({}),
    async handle({ runtime, area, caller, params: { secret } }) {
      if (!(await runtime.secretDesk.endOld(area, secret, actorOf(caller)))) throw new HttpError('conflict', 'No value of before goes on.', { reason: 'nothing_waits' })
      return {}
    },
  }),
  route({
    id: 'secrets.use',
    method: 'POST',
    path: `${AREA}/secrets/:secret/use`,
    feature: 'connections',
    who: CHANGES,
    summary: `Lets a place, such as a connection or a channel, sign in with this secret in place of one of its own, which is forgotten. Where that takes the value to a system to which it did not go yet, another administrator agrees first, unless you have given the value. ${NO_VALUES}`,
    params,
    body: z.strictObject({ place: PlaceId, reason: Why }),
    errors: ['not_found', 'conflict', 'forbidden'],
    answer: z.object({ proposal: z.string().nullable() }),
    async handle({ runtime, area, caller, params: { secret }, body: { place, reason: why } }) {
      assertSettings(runtime, area)
      const answer = await runtime.secretDesk.use(area, place, secret, { reason: why, by: personOf(caller).id })
      if (answer.kind === 'refused') throw refusal(answer)
      return { proposal: answer.proposal }
    },
  }),
]

/** An access key can do it too, and the pages of the Console are for people. */
const mayChange = ({ settings }: Runtime, area: string, caller: Caller): boolean => hasFeature(settings, area, 'settings') && rolesOf(caller, area).has('administrator')

const numberOf = (value: Json | undefined): number | null => (typeof value === 'number' ? value : null)
const textOf = (value: Json | undefined): string | null => (typeof value === 'string' ? value : null)
const listOf = (value: Json | undefined): string[] | null => (Array.isArray(value) ? value.map(String) : null)
function eventToSee({ number, at, type, details, settings }: ConnectionEventRow, by: z.input<typeof Who>): Array<z.input<typeof Event>> {
  const what = settings ? (settings.after === null ? 'removed' : settings.before === null ? 'made' : 'changed') : HISTORY_OF.find((one) => type === `secret.${one}`)
  // the value goes with its secret: that is one thing to people
  if (!what || what === 'removed') return []
  const refused = [...(listOf(details.refused) ?? []), ...(listOf(details.noAnswer) ?? [])]
  return [{
    number, at, by, what, from: textOf(details.from), keepHours: numberOf(details.keepHours), works: numberOf(details.works), refused: what === 'new_tested' ? refused.length : null,
    without: listOf(details.without), reason: textOf(details.reason), key: what === 'old_key_given' || what === 'old_key_deleted' ? textOf(details.number) : null, days: numberOf(details.days),
  }]
}
