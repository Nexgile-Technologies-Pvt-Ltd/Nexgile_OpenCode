/**
 * A Runtime for real work that Nexgile runs (RDY-6, docs/agents/hosted-runtime.md): in a region that the customer chooses once, with a machine, a database, a bucket and keys of its own. It is another
 * kind than the trial (`studio-trials.ts`): it does not end and does not sleep, it reaches the systems that the customer allows, and it takes real releases and real data. An organisation has one.
 *
 * Under /api/v1/orgs/:orgId/studio/hosted, all of it behind the switch `studio.gaps.hst`, and refused in the same way where this installation offers none to the organisation:
 *
 * GET    /                      studio.hosted.get            studio.project.view     the Runtime, or what one would be
 * POST   /                      studio.hosted.order          studio.hosted.order     an Owner orders one
 * POST   /size                  studio.hosted.resize         studio.hosted.order     the other size, with a pause under a minute
 * PUT    /key                   studio.hosted.setKey         studio.hosted.order     whose key encrypts its keys
 * POST   /key/renew             studio.hosted.renewKey       studio.hosted.order     what is new gets a new key
 * PUT    /sign-in               studio.hosted.setSignIn      studio.runtime.manage   the customer's sign-in service
 * POST   /addresses             studio.hosted.allow          studio.runtime.manage   one more address that it may reach
 * POST   /addresses/remove      studio.hosted.disallow       studio.runtime.manage
 * PUT    /domain                studio.hosted.setDomain      studio.runtime.manage   an own name of the customer
 * POST   /domain/look           studio.hosted.lookAtDomain   studio.runtime.manage   looks now, not in a while
 * POST   /domain/use            studio.hosted.useDomain      studio.runtime.manage   from now on people come by it
 * GET    /settings              studio.hosted.settings       studio.runtime.manage   the customer's own part of the settings file, without the values of its secrets
 * PUT    /settings              studio.hosted.setSettings    studio.runtime.manage
 * POST   /leave                 studio.hosted.leave          studio.hosted.order     ends the work, and makes the export
 * POST   /stay                  studio.hosted.stay           studio.hosted.order     it was no end after all
 * POST   /end                   studio.hosted.end            studio.hosted.order     deletes everything of it now
 * GET    /export                studio.hosted.export         studio.hosted.order     where the file is, for a few minutes
 * GET    /export/keys           studio.hosted.exportKeys     studio.hosted.order     the keys that open what is encrypted in it
 *
 * What an Owner alone does asks for a sign-in of the last minutes. A change of something that somebody else changed meanwhile is refused (`was`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Email, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_HOSTED_LIMITS = {
  /** Runtimes at once in a region, when its settings do not say another number. */
  mostUsual: 100,
  addresses: 200,
  note: 200,
  /** Groups and people that are named as administrators in the order. */
  administrators: 20,
  /** Characters of the customer's part of the settings. */
  settings: 200_000,
  secrets: 100,
  secretValue: 10_000,
  /** The keys of a Runtime: those of before still open what they encrypted. */
  keys: 20,
  /** So long the export stays there before everything is deleted by itself. */
  leavingDays: 30,
  /** For what an Owner alone does, the sign-in is at most so old. */
  recentMinutes: 15,
} as const
const L = STUDIO_HOSTED_LIMITS

const Count = z.number().int().min(0)
const line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine(isOneLine, ONE_LINE_MESSAGE)

/** Every place that holds data of a customer. Each one names its region in the settings of the installation, and a program with one that does not does not start. */
export const STUDIO_HOSTED_STORES = ['machine', 'volume', 'database', 'files', 'exports', 'copies', 'logs'] as const
export type StudioHostedStore = (typeof STUDIO_HOSTED_STORES)[number]
export const STUDIO_HOSTED_SIZES = ['small', 'medium'] as const
export type StudioHostedSize = (typeof STUDIO_HOSTED_SIZES)[number]
/** How many people at once each size is made for. */
export const STUDIO_HOSTED_PEOPLE: Readonly<Record<StudioHostedSize, number>> = { small: 50, medium: 200 }

/**
 * `making`: the steps are under way. `ready`: it works. `changing`: it gets a new machine, and whoever comes waits. `stopped`: it does not work, and `stopped` says why.
 * `leaving`: it does not work any more, and its export is there. `ending`: everything of it is being deleted. `ended`: nothing of it is left, and `deleted` says since when.
 */
export const STUDIO_HOSTED_STATES = ['making', 'ready', 'changing', 'stopped', 'leaving', 'ending', 'ended'] as const
export type StudioHostedState = (typeof STUDIO_HOSTED_STATES)[number]
export const STUDIO_HOSTED_STEPS = ['ordered', 'machine', 'database', 'keys', 'sign_in', 'administrator', 'release'] as const
export type StudioHostedStep = (typeof STUDIO_HOSTED_STEPS)[number]
/** Why it does not work: the customer's own key cannot be used, or the organisation is shut. */
export const STUDIO_HOSTED_STOPS = ['key_away', 'shut'] as const
export type StudioHostedStop = (typeof STUDIO_HOSTED_STOPS)[number]
/**
 * What is wrong now. `no_room`: the region is full. `away`: the place does not answer. `broken`: its machine ended by itself. `slow`: it takes much longer than it should. `bucket`: its bucket or the key of it cannot be made.
 * `sign_in`: the customer's sign-in service does not answer. `settings`: it does not start with the settings of now and goes on with those of before. `key_away`: the customer's key does not answer; it is stopped when that lasts.
 * `export`: the export cannot be made. `lost`: its volume was lost, and none of the copies could be brought back by the platform: a person of ours works on it.
 */
export const STUDIO_HOSTED_PROBLEMS = ['no_room', 'away', 'broken', 'slow', 'bucket', 'sign_in', 'settings', 'key_away', 'export', 'lost'] as const
export type StudioHostedProblem = (typeof STUDIO_HOSTED_PROBLEMS)[number]
/** Why it ended: somebody of the organisation, the days after the export were over, or the organisation is deleted. */
export const STUDIO_HOSTED_ENDS = ['asked', 'over', 'organization'] as const
export type StudioHostedEnd = (typeof STUDIO_HOSTED_ENDS)[number]
/** What is deleted at the end, each with its time in the proof. `files` holds the exports too. */
export const STUDIO_HOSTED_PARTS = ['machine', 'volume', 'copies', 'database', 'files', 'keys', 'names', 'connection'] as const
export type StudioHostedPart = (typeof STUDIO_HOSTED_PARTS)[number]

export const STUDIO_HOSTED_KEY_PROVIDERS = ['aws-kms', 'gcp-kms', 'azure-key-vault', 'oci-vault'] as const
export type StudioHostedKeyProvider = (typeof STUDIO_HOSTED_KEY_PROVIDERS)[number]

/** `crm.acme.example`, `*.acme.example` or `db.acme.example:5432`. Without a port: 443 and 80. Never a number, so that a certificate can say who answers. */
export const StudioHostedAddress = z.string().trim().toLowerCase().min(1).max(260)
/** A name of the customer, such as `agents.acme.example`. */
export const StudioHostedDomain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-)){1,}$/, 'is a name such as agents.example.com')
  .refine((name) => !/^[\d.]+$/.test(name), 'is a name such as agents.example.com')

/** `waiting`: the name does not lead here yet. `certificate`: a certificate is being made. `ready`: it can be used. `used`: people come by it. */
export const STUDIO_HOSTED_DOMAIN_STATES = ['waiting', 'certificate', 'ready', 'used'] as const
export type StudioHostedDomainState = (typeof STUDIO_HOSTED_DOMAIN_STATES)[number]
/** `elsewhere`: the name leads to another place. `nowhere`: nobody knows the name. `refused`: the authority gave no certificate. `authority_away`: it does not answer. `not_renewed`: the certificate of now ends soon, and there is no new one. */
export const STUDIO_HOSTED_DOMAIN_PROBLEMS = ['elsewhere', 'nowhere', 'refused', 'authority_away', 'not_renewed'] as const
export type StudioHostedDomainProblem = (typeof STUDIO_HOSTED_DOMAIN_PROBLEMS)[number]

const HostedKey = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('ours') }),
  z.strictObject({ kind: z.literal('own'), provider: z.enum(STUDIO_HOSTED_KEY_PROVIDERS), id: z.string().trim().min(1).max(500).refine(isOneLine, ONE_LINE_MESSAGE) }),
])
export type StudioHostedKey = z.infer<typeof HostedKey>
/** A host that the gateway in front of the Runtime can let through: it goes by names, and does not begin with a list that holds a number. */
export function isNamedHost(hostname: string): boolean {
  const labels = hostname.replace(/\.$/, '').split('.')
  return hostname.length <= 253 && labels.every((label) => /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/i.test(label)) && !/^(?:\d+|0x[0-9a-f]*)$/i.test(labels.at(-1)!)
}
const Issuer = z.string().trim().min(1).max(500).refine((text) => {
  const url = URL.parse(text)
  return url !== null && isNamedHost(url.hostname) && !url.username && !url.password && !url.search && !url.hash && (url.protocol === 'https:' || (url.protocol === 'http:' && /^(?:localhost|.+\.localhost)$/.test(url.hostname)))
}, 'is an https address with the name of the service, not a number, and without "?" and "#"')

export const StudioHosted = z.strictObject({
  id: Id,
  state: z.enum(STUDIO_HOSTED_STATES),
  region: z.strictObject({ code: z.string().max(16), name: z.string().max(100) }),
  size: z.enum(STUDIO_HOSTED_SIZES),
  /** In their order, each with the moment when it was done. */
  steps: z.array(z.strictObject({ step: z.enum(STUDIO_HOSTED_STEPS), doneAt: Timestamp.nullable() })).length(STUDIO_HOSTED_STEPS.length),
  /** Counts the changes that people made: whoever changes something says which one they saw. */
  edits: Count,
  orderedBy: StudioPerson.nullable(),
  orderedAt: Timestamp,
  readyAt: Timestamp.nullable(),
  /** Where people open it. */
  address: z.string().max(500),
  /** To be registered at the sign-in service. */
  redirectAddress: z.string().max(600),
  key: z.strictObject({ kind: z.enum(['ours', 'own']), provider: z.enum(STUDIO_HOSTED_KEY_PROVIDERS).nullable(), id: z.string().max(500).nullable(), renewedAt: Timestamp }),
  /** Null: nobody said it yet. */
  signIn: z.strictObject({ issuer: z.string().max(500), clientId: z.string().max(200), hasSecret: z.boolean(), groupsClaim: z.string().max(200),
    /** An address counts although the service does not say that it is verified. */
    trustAddresses: z.boolean(),
    /** The services of before whose people are still found by their address, and the last day of it. */
    formerly: z.array(z.strictObject({ issuer: z.string().max(500), until: z.iso.date() })).max(10),
  }).nullable(),
  /** From where it calls out, for the firewall of the customer. */
  goesOutFrom: z.array(z.string().max(100)).max(100),
  /** What it may reach because the customer said so. */
  addresses: z.array(z.strictObject({ address: z.string().max(260), note: z.string().max(L.note), addedBy: StudioPerson.nullable(), addedAt: Timestamp })).max(L.addresses),
  /** What it reaches by itself, because it needs it. */
  ownAddresses: z.array(z.strictObject({ address: z.string().max(260), why: z.enum(['studio', 'files', 'copies', 'sign_in']) })).max(12),
  domain: z.strictObject({
    name: z.string().max(253),
    state: z.enum(STUDIO_HOSTED_DOMAIN_STATES),
    /** Where the name has to lead. */
    target: z.string().max(300),
    problem: z.enum(STUDIO_HOSTED_DOMAIN_PROBLEMS).nullable(),
    lookedAt: Timestamp.nullable(),
    validUntil: Timestamp.nullable(),
  }).nullable(),
  /** The version of the Runtime in it, once it answered. */
  version: z.string().max(60).nullable(),
  /** Its row among the Runtimes of the organisation. */
  runtimeId: Id.nullable(),
  /** It works and was not told yet what people changed last, such as its settings. That takes some seconds. */
  takesOver: z.boolean(),
  problem: z.enum(STUDIO_HOSTED_PROBLEMS).nullable(),
  stopped: z.enum(STUDIO_HOSTED_STOPS).nullable(),
  /** With `settings`: what the Runtime said about them. */
  refused: z.array(z.strictObject({ field: z.string().max(300), message: z.string().max(1_000) })).max(50),
  leaving: z.strictObject({
    askedBy: StudioPerson.nullable(),
    askedAt: Timestamp,
    /** Null: it is being made. */
    export: z.strictObject({ madeAt: Timestamp, bytes: Count, files: Count, sha256: z.string().length(64) }).nullable(),
    /** Everything is deleted then. */
    deletesAt: Timestamp.nullable(),
  }).nullable(),
  ended: z.strictObject({ why: z.enum(STUDIO_HOSTED_ENDS), by: StudioPerson.nullable() }).nullable(),
  /** The proof of the end: each part with the moment when the place said that it is not there any more. */
  deleted: z.strictObject({ at: Timestamp, parts: z.array(z.strictObject({ part: z.enum(STUDIO_HOSTED_PARTS), goneAt: Timestamp })).max(20) }).nullable(),
})
export type StudioHosted = z.infer<typeof StudioHosted>

export const StudioHostedLook = z.strictObject({
  /** The one of now, else the last one that ended. Null: there was none. */
  hosted: StudioHosted.nullable(),
  offer: z.strictObject({
    regions: z.array(z.strictObject({ code: z.string().max(16), name: z.string().max(100), isFull: z.boolean(), goesOutFrom: z.array(z.string().max(100)).max(100) })).max(50),
    /** The clouds in which the customer's own key can be, each with our login there, which the customer lets use the key. */
    keyProviders: z.array(z.strictObject({ provider: z.enum(STUDIO_HOSTED_KEY_PROVIDERS), login: z.string().max(500) })).max(STUDIO_HOSTED_KEY_PROVIDERS.length),
    /** Whether the customer can have an own name for it. */
    ownDomains: z.boolean(),
  }),
  /** Whether this person may order and end one, and whether they may change how it is reached and what it reaches. */
  may: z.strictObject({ order: z.boolean(), manage: z.boolean() }),
})
export type StudioHostedLook = z.infer<typeof StudioHostedLook>

const Administrators = z
  .strictObject({ groups: z.array(line(300)).max(L.administrators).default([]), people: z.array(Email).max(L.administrators).default([]) })
  .refine(({ groups, people }) => groups.length + people.length > 0, 'names nobody: a group of the sign-in service, or a person')
export const StudioHostedOrder = z.strictObject({
  region: z.string().min(1).max(16),
  size: z.enum(STUDIO_HOSTED_SIZES),
  key: HostedKey,
  /** The first area of the Runtime, for one team or one kind of work. */
  area: z.strictObject({ name: line(200), timeZone: TimeZone }),
  /** Who administers it: the first of them to sign in is the first administrator. */
  administrators: Administrators,
})
export type StudioHostedOrder = z.infer<typeof StudioHostedOrder>
/** `clientSecret`: null for a client without one. Left out: the one of before stays. */
export const StudioHostedSignIn = z.strictObject({
  was: Count, issuer: Issuer, clientId: line(200), clientSecret: z.string().min(1).max(L.secretValue).nullable().optional(), groupsClaim: line(200).default('groups'),
  /** Only for a service in which nobody can choose their own address. Without it somebody whose service does not say that their address is verified, as Microsoft Entra ID does not, has none here. */
  trustAddresses: z.boolean().default(false),
  /** Whether those who come through this service are the people of the one before. It is asked for when another service worked already. `same`: who comes is found once more by their address. */
  people: z.enum(['same', 'others']).optional(),
})
export type StudioHostedSignIn = z.infer<typeof StudioHostedSignIn>

/** The name of a secret in the settings, `{ env: ERP_KEY }`. */
export const StudioHostedSecretName = z.string().regex(/^(?!NEXGILE_)[A-Z][A-Z0-9_]{0,63}$/, 'is a name such as ERP_KEY: capital letters, digits and "_"')
export const StudioHostedSettings = z.strictObject({
  edits: Count,
  /** Those with which it works. */
  text: z.string().max(L.settings),
  /** The last ones, when it could not begin with them: `refused` of the Runtime says why. */
  refusedText: z.string().max(L.settings).nullable(),
  /** The names of its secrets. Nobody gets a value back. */
  secrets: z.array(StudioHostedSecretName).max(L.secrets),
})
export type StudioHostedSettings = z.infer<typeof StudioHostedSettings>
/** `secrets`: a value for each new one, and null for one that goes. The others stay as they are. */
export const StudioHostedSetSettings = z.strictObject({ was: Count, text: z.string().min(1).max(L.settings), secrets: z.record(StudioHostedSecretName, z.string().min(1).max(L.secretValue).nullable()).refine((all) => Object.keys(all).length <= L.secrets, `has more than ${L.secrets}`).default({}) })
export type StudioHostedSetSettings = z.infer<typeof StudioHostedSetSettings>

/** Whoever has the address gets the file, so it works for a few minutes only. */
export const StudioHostedExport = z.strictObject({ address: z.string().max(4_000), until: Timestamp })
export type StudioHostedExport = z.infer<typeof StudioHostedExport>
export const StudioHostedKeys = z.strictObject({ keys: z.array(z.strictObject({ id: z.string().max(63), key: z.string().max(100) })).max(L.keys) })
export type StudioHostedKeys = z.infer<typeof StudioHostedKeys>

const OrgParams = z.strictObject({ orgId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/hosted'
const Was = z.strictObject({ was: Count })
const people = studioPeople('runtimes')
const on = <const M extends 'GET' | 'POST' | 'PUT', const P extends string>(method: M, path: P) => ({ method, path: `${PATH}${path}` as `${typeof PATH}${P}`, params: OrgParams })

export const STUDIO_HOSTED_ROUTES = {
  'studio.hosted.get': defineRoute({ id: 'studio.hosted.get', ...on('GET', ''), response: StudioHostedLook, ...studioRead }),
  'studio.hosted.order': defineRoute({ id: 'studio.hosted.order', ...on('POST', ''), body: StudioHostedOrder, response: StudioHostedLook, status: 201, idempotency: 'supported', ...people }),
  'studio.hosted.resize': defineRoute({ id: 'studio.hosted.resize', ...on('POST', '/size'), idempotency: 'supported', body: Was.extend({ size: z.enum(STUDIO_HOSTED_SIZES) }), response: StudioHostedLook, ...people }),
  'studio.hosted.setKey': defineRoute({ id: 'studio.hosted.setKey', ...on('PUT', '/key'), idempotency: 'supported', body: Was.extend({ key: HostedKey }), response: StudioHostedLook, ...people }),
  'studio.hosted.renewKey': defineRoute({ id: 'studio.hosted.renewKey', ...on('POST', '/key/renew'), idempotency: 'supported', body: Was, response: StudioHostedLook, ...people }),
  'studio.hosted.setSignIn': defineRoute({ id: 'studio.hosted.setSignIn', ...on('PUT', '/sign-in'), idempotency: 'supported', body: StudioHostedSignIn, response: StudioHostedLook, ...people }),
  'studio.hosted.allow': defineRoute({ id: 'studio.hosted.allow', ...on('POST', '/addresses'), repeatable: true, body: z.strictObject({ address: StudioHostedAddress, note: z.string().trim().max(L.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine(isOneLine, ONE_LINE_MESSAGE).default('') }), response: StudioHostedLook, ...people }),
  'studio.hosted.disallow': defineRoute({ id: 'studio.hosted.disallow', ...on('POST', '/addresses/remove'), repeatable: true, body: z.strictObject({ address: StudioHostedAddress }), response: StudioHostedLook, ...people }),
  /** Null: it has none any more, and people come by the address of ours. */
  'studio.hosted.setDomain': defineRoute({ id: 'studio.hosted.setDomain', ...on('PUT', '/domain'), idempotency: 'supported', body: Was.extend({ domain: StudioHostedDomain.nullable() }), response: StudioHostedLook, ...people }),
  'studio.hosted.lookAtDomain': defineRoute({ id: 'studio.hosted.lookAtDomain', ...on('POST', '/domain/look'), repeatable: true, body: z.strictObject({}), response: StudioHostedLook, ...people }),
  'studio.hosted.useDomain': defineRoute({ id: 'studio.hosted.useDomain', ...on('POST', '/domain/use'), idempotency: 'supported', body: Was.extend({ use: z.boolean() }), response: StudioHostedLook, ...people }),
  'studio.hosted.settings': defineRoute({ id: 'studio.hosted.settings', ...on('GET', '/settings'), response: StudioHostedSettings, ...people }),
  'studio.hosted.setSettings': defineRoute({ id: 'studio.hosted.setSettings', ...on('PUT', '/settings'), idempotency: 'supported', body: StudioHostedSetSettings, response: StudioHostedSettings, ...people }),
  'studio.hosted.leave': defineRoute({ id: 'studio.hosted.leave', ...on('POST', '/leave'), idempotency: 'supported', body: Was, response: StudioHostedLook, ...people }),
  'studio.hosted.stay': defineRoute({ id: 'studio.hosted.stay', ...on('POST', '/stay'), idempotency: 'supported', body: Was, response: StudioHostedLook, ...people }),
  /** `hostedId`: which one is meant, so that a page of yesterday does not end the one of today. */
  'studio.hosted.end': defineRoute({ id: 'studio.hosted.end', ...on('POST', '/end'), repeatable: true, body: z.strictObject({ hostedId: Id }), response: StudioHostedLook, ...people }),
  'studio.hosted.export': defineRoute({ id: 'studio.hosted.export', ...on('GET', '/export'), response: StudioHostedExport, ...people }),
  'studio.hosted.exportKeys': defineRoute({ id: 'studio.hosted.exportKeys', ...on('GET', '/export/keys'), response: StudioHostedKeys, ...people }),
} as const
