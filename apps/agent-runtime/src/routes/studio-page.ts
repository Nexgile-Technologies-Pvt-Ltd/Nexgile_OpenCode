/**
 * The page "Studio" (FIN-6, #2101), docs/agents/connect-studio.md: with whom this Runtime is connected, and whose signature under a release counts.
 * It is there when the settings file says so (`studio.onPages`), and everything on it is of the whole Runtime. So only who administers every area
 * connects it or leaves, and asks that a key is trusted; another one of them agrees. One of them alone takes a key back.
 */
import { readPublicKey } from '@nexgile/agent-spec/release'
import { pairingCodeIn, STUDIO_LINK_LIMITS, StudioLinkReleases } from '@nexgile/agent-spec/studio-link'
import { eachOf } from '@nexgile/agent-runtime/clock'
import { getStudioLink, getStudioReleases, listReleases, ROLES } from '@nexgile/agent-runtime/store'
import { leaveStudio, pairRuntime, StudioAway, StudioRefused } from '@nexgile/agent-runtime/studio-link'
import { ASK_DAYS } from '@nexgile/agent-runtime/studio-trust'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Name, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { codeStays } from '../studio-command.ts'
import { isStudioOnPages } from '../studio-trust-part.ts'
import { VERSION } from '../version.ts'
import { administersAll, namesIn, personOf } from './people.ts'

const PairingCode = z.string().max(200).transform((text, ctx): string => {
  const code = pairingCodeIn(text)
  if (code !== null) return code
  ctx.addIssue({ code: 'custom', message: 'is no code of Studio. It looks like ABCD-EFGH-JKMN-PQRS' })
  return z.NEVER
})
const KeyId = z.string().regex(/^[0-9a-f]{64}$/)
/** Who took a step. `name` null: they have no role in this area any more. */
const Step = z.object({ id: z.string(), name: z.string().nullable(), at: Time, reason: z.string() })

const StudioPage = z.object({
  /** Where Studio is, as the settings file says it. */
  address: z.string(),
  /** Null: this Runtime is not connected. */
  connection: z.object({
    /** What the people in Studio call this Runtime, and their organisation. */
    name: z.string(),
    organization: z.string(),
    connectedAt: Time,
    connectedBy: z.string(),
    heardAt: Time.nullable(),
    /** Why Studio does not hear this Runtime any more, such as `runtime_unknown`. Then a new code connects it again. */
    refused: z.string().nullable(),
    clockBehindMs: z.int(),
    /** Of a Runtime with very many areas Studio hears of the first ones in its settings: of how many, and whether this is one of them. */
    areas: z.object({ all: z.int(), told: z.int(), isThisOne: z.boolean() }),
  }).nullable(),
  /** The keys that count here, and those that somebody took back. */
  keys: z.array(z.object({
    /** The SHA-256 of the public key, as the page with the key in Studio shows it too. */
    id: KeyId,
    name: z.string(),
    /** `ended`: its time is over. Such a time stands only in the settings file. */
    state: z.enum(['active', 'revoked', 'ended']),
    /** `file`: the settings file names it, and no page changes it. */
    from: z.enum(['file', 'page']),
    /** From this time on nothing new is installed with it. */
    until: z.iso.datetime({ offset: true }).nullable(),
    asked: Step.nullable(),
    agreed: Step.nullable(),
    /** Null for one with `revoked` of the page: a line about it is missing in the database, so nobody knows whether somebody took it back, and it does not count. */
    takenBack: Step.nullable(),
    /** What works with it now, in the areas in which the caller has a role: whoever takes the key back stops it. */
    active: z.array(z.object({ area: z.object({ id: z.string(), name: z.string() }), package: z.string(), version: z.string(), openRuns: z.int() })),
  })),
  /** Keys with which the organisation in Studio signs or has signed its releases, and which do not count here. */
  offered: z.array(z.object({ id: KeyId, name: z.string(), publicKey: z.string(), /** Since then another one signs. Null: it signs now. */ replacedAt: z.iso.datetime().nullable() })),
  /** Somebody asked that this key is trusted, and nobody else has said yes or no yet. */
  requests: z.array(z.object({ request: z.int(), id: KeyId, name: z.string(), publicKey: z.string(), by: Step, /** After it, the request is over. */ until: Time })),
  /** Whoever asks is an administrator of every area. */
  mayDecide: z.boolean(),
})

/** As if the page were not there: the settings file does not have it. */
function assertOnPages(runtime: Runtime): asserts runtime is Runtime & { studio: NonNullable<Runtime['studio']> } {
  if (!isStudioOnPages(runtime.settings) || !runtime.studio) throw new HttpError('not_found', 'There is nothing here.')
}
function assertDecides(runtime: Runtime, caller: Caller): void {
  assertOnPages(runtime)
  if (!administersAll(runtime, caller)) throw new HttpError('forbidden', 'This holds in every area of this Runtime, so it needs the role administrator in all of them.', { reason: 'not_every_area' })
}

const AT_ONCE = 200
/** Areas that are read at the same time: one after the other, whoever has two hundred of them waits for seconds, and the others who ask the database meanwhile need their connections. */
const AREAS_AT_ONCE = 4

/** What is active in the areas of the caller, by the id of each key that has signed it: all of it, because somebody who takes a key away looks here for what stands still then. */
async function activeByKey({ store, settings }: Runtime, caller: Caller): Promise<Map<string, z.output<typeof StudioPage>['keys'][number]['active']>> {
  const found = new Map<string, z.output<typeof StudioPage>['keys'][number]['active']>()
  if (caller.kind !== 'person') return found
  const mine = settings.areas.filter(({ id }) => caller.areas.has(id))
  const active = new Map<string, Awaited<ReturnType<typeof listReleases>>>()
  await eachOf(mine, AREAS_AT_ONCE, async ({ id: areaId }) => {
    active.set(areaId, await store.inArea(areaId, async (tx) => {
      const all: Awaited<ReturnType<typeof listReleases>> = []
      for (;;) {
        const last = all.at(-1)
        const page = await listReleases(tx, { isActive: true, limit: AT_ONCE, ...(last && { before: last }) })
        all.push(...page)
        if (page.length < AT_ONCE) return all
      }
    }, 'studio.active'))
  })
  for (const { id: areaId, name: areaName } of mine) {
    for (const { package: name, version, keyIds, openRuns } of active.get(areaId)!) {
      for (const id of keyIds) found.set(id, [...(found.get(id) ?? []), { area: { id: areaId, name: areaName }, package: name, version, openRuns }])
    }
  }
  return found
}

/** The keys that Studio has told of, the one that signs now first. Their ids are made here: a person compares them with what the page in Studio shows. */
async function keysOfStudio(list: Awaited<ReturnType<typeof getStudioReleases>>): Promise<z.input<typeof StudioPage>['offered']> {
  const keys = list ? (StudioLinkReleases.parse(list).keys ?? []) : []
  const read = await Promise.all(keys.map(async ({ name, publicKey, replacedAt }) => {
    const id = (await readPublicKey(publicKey))?.id
    return id === undefined ? [] : [{ id, name, publicKey, replacedAt }]
  }))
  return read.flat()
}

async function pageFor(runtime: Runtime, area: string, caller: Caller): Promise<z.input<typeof StudioPage>> {
  assertOnPages(runtime)
  const { store, studioTrust, settings, clock } = runtime
  const { inFile, keys: ofPage, requests } = studioTrust.now
  const [link, list] = await store.asAdministrator(async (tx) => [await getStudioLink(tx), await getStudioReleases(tx)] as const, 'studio.page')
  const names = await namesIn(runtime, area, [...ofPage.flatMap(({ asked, agreed, ended }) => [asked.by, agreed.by, ...(ended !== null && ended !== 'lines_missing' ? [ended.by] : [])]), ...requests.map(({ by }) => by)])
  const step = ({ by, at, reason: why }: { by: string; at: Date; reason: string }) => ({ id: by, name: names.get(by) ?? null, at, reason: why })
  const active = await activeByKey(runtime, caller)
  const now = clock.now().getTime()
  const counts = new Set([...inFile.keys(), ...ofPage.filter(({ ended }) => ended === null).map(({ signingKey }) => signingKey)])
  const offered = link ? await keysOfStudio(list) : []
  return {
    address: settings.studio!.address,
    connection: link && { name: link.name, organization: link.organization, connectedAt: link.pairedAt, connectedBy: link.pairedBy, heardAt: link.heardAt, refused: link.refused, clockBehindMs: link.clockBehindMs, areas: { all: settings.areas.length, told: Math.min(settings.areas.length, STUDIO_LINK_LIMITS.areas), isThisOne: settings.areas.findIndex(({ id }) => id === area) < STUDIO_LINK_LIMITS.areas } },
    keys: [
      ...[...inFile].map(([id, { name, state, valid_until: until }]) => ({ id, name, from: 'file' as const, state: state === 'revoked' ? ('revoked' as const) : until !== undefined && Date.parse(until) <= now ? ('ended' as const) : ('active' as const), until: until ?? null, asked: null, agreed: null, takenBack: null, active: active.get(id) ?? [] })),
      ...ofPage.map(({ signingKey: id, name, asked, agreed, ended }) => ({ id, name, from: 'page' as const, state: ended === null ? ('active' as const) : ('revoked' as const), until: null, asked: step(asked), agreed: step(agreed), takenBack: ended === 'lines_missing' ? null : ended && step(ended), active: ended === null ? (active.get(id) ?? []) : [] })),
    ],
    offered: offered.filter(({ id }) => !counts.has(id)),
    requests: requests.map(({ request, signingKey: id, name, publicKey, by, at, reason: why }) => ({ request, id, name, publicKey, by: step({ by, at, reason: why }), until: new Date(at.getTime() + ASK_DAYS * 86_400_000) })),
    mayDecide: administersAll(runtime, caller),
  }
}

const DECIDES = { kind: 'roles', roles: ['administrator'], people: true } as const
const Reason = z.strictObject({ reason: reason('Say why.') })
const InRequest = z.object({ area: z.string(), request: z.coerce.number().int().min(1).max(2 ** 31 - 1) })
const GONE = 'Somebody has answered this request already, or it was taken back. Look at the page again.'
const NAME_TAKEN = 'Another key that counts here has this name already. Give this one a name of its own.'
const IN_FILE = 'The settings file of the installation names this key ("releases.keys"), and only the file says whether it counts.'

export const studioPageRoutes = [
  route({
    id: 'studio.page',
    method: 'GET',
    path: '/api/v1/areas/:area/studio',
    who: { kind: 'roles', roles: ROLES },
    summary: 'With whom in Studio this Runtime is connected, which keys of releases count here, and which of them wait for a second person. It is there when the settings file says `studio.onPages: true`.',
    answer: StudioPage,
    handle: ({ runtime, area, caller }) => pageFor(runtime, area, caller),
  }),
  route({
    id: 'studio.connect',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/connection',
    who: DECIDES,
    summary: `Connects this Runtime with the organisation in Studio that made the code, as the command \`studio pair\` does: only for an administrator of every area. A code works once, and for ${STUDIO_LINK_LIMITS.codeMinutes} minutes. \`error.reason\`: \`code_invalid\`, \`there_is_one\`, \`studio_off\`, \`refused\`, \`studio_away\` (the code was not used up) or \`answer_lost\` (it may have been).`,
    body: z.strictObject({ code: PairingCode }),
    errors: ['bad_request', 'conflict', 'unavailable'],
    answer: StudioPage,
    handle: async ({ runtime, area, caller, body: { code } }) => {
      assertDecides(runtime, caller)
      const { store, clock, settings, studioTrust } = runtime
      const { address } = settings.studio!
      const by = personOf(caller)
      const result = await pairRuntime({ store, clock, keys: settings.encryptionKeys, fetch: runtime.network.fetch, address }, { code, version: VERSION, by: caller.kind === 'person' ? caller.name : by.id, also: (tx, link) => studioTrust.noteIn(tx, 'connected', link, by) }).catch((err: unknown) => {
        if (err instanceof StudioRefused && err.code === 'code_invalid') throw new HttpError('bad_request', `Studio does not take this code. It is wrong, was used, or is older than ${STUDIO_LINK_LIMITS.codeMinutes} minutes. Make a new one in Studio.`, { reason: 'code_invalid' })
        if (err instanceof StudioRefused && err.code === 'studio_off') throw new HttpError('conflict', 'Studio is turned off there at the moment. The code can be used later, while it is fresh.', { reason: 'studio_off' })
        if (err instanceof StudioRefused) throw new HttpError('conflict', `Studio refused it (${err.code}). Is this version of the Runtime too old for it?`, { reason: 'refused' })
        if (err instanceof StudioAway) throw new HttpError('unavailable', `Studio cannot be reached at ${address} (${err.saidCode}).`, { reason: codeStays(err) ? 'studio_away' : 'answer_lost', headers: { 'retry-after': '15' } })
        throw err
      })
      if (result.kind === 'there_is_one') throw new HttpError('conflict', `This Runtime is connected already, with ${JSON.stringify(result.link.organization)}. A Runtime belongs to one organisation.`, { reason: 'there_is_one' })
      await studioTrust.look().catch(() => {})
      return pageFor(runtime, area, caller)
    },
  }),
  route({
    id: 'studio.leave',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/connection/end',
    who: DECIDES,
    summary: 'Forgets the connection with Studio, as the command `studio leave` does: only for an administrator of every area. What is installed goes on, and the keys that count here stay as they are. The Runtime is removed in Studio too, by somebody there.',
    body: Reason,
    errors: ['conflict'],
    answer: StudioPage,
    handle: async ({ runtime, area, caller, body }) => {
      assertDecides(runtime, caller)
      const { store, studioTrust } = runtime
      const by = personOf(caller)
      const left = await leaveStudio(store, (tx, link) => studioTrust.noteIn(tx, 'left', link, by, body.reason))
      if (!left) throw new HttpError('conflict', 'This Runtime is not connected with Studio.', { reason: 'not_connected' })
      await studioTrust.look().catch(() => {})
      return pageFor(runtime, area, caller)
    },
  }),
  route({
    id: 'studio.ask_key',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/keys',
    who: DECIDES,
    summary: `Asks that releases with this key may be installed in every area of this Runtime. Nothing changes before another administrator of every area agrees, within ${ASK_DAYS} days. \`error.reason\`: \`not_a_key\`, \`private_key\`, \`in_file\`, \`trusted\`, \`asked_before\` or \`name_taken\`.`,
    body: z.strictObject({ name: Name, publicKey: z.string().trim().min(1).max(1000), reason: reason('Say why.') }),
    errors: ['bad_request', 'conflict'],
    answer: StudioPage,
    handle: async ({ runtime, area, caller, body }) => {
      assertDecides(runtime, caller)
      const { kind } = await runtime.studioTrust.ask(body, personOf(caller).id, body.reason)
      switch (kind) {
        case 'asked': return pageFor(runtime, area, caller)
        case 'private_key': throw new HttpError('bad_request', 'This is a private key. Never give it to anybody. If you sent it anywhere, make a new one. The public key begins with "-----BEGIN PUBLIC KEY-----".', { reason: kind })
        case 'not_a_key': throw new HttpError('bad_request', 'This is no public Ed25519 key. Its file begins with "-----BEGIN PUBLIC KEY-----".', { reason: kind })
        case 'in_file': throw new HttpError('conflict', IN_FILE, { reason: kind })
        case 'trusted': throw new HttpError('conflict', 'This key counts here already.', { reason: kind })
        case 'asked_before': throw new HttpError('conflict', 'Somebody asked for this key already, and it waits for a second person.', { reason: kind })
        case 'name_taken': throw new HttpError('conflict', NAME_TAKEN, { reason: kind })
        case 'off': throw new HttpError('not_found', 'There is nothing here.')
      }
    },
  }),
  route({
    id: 'studio.agree_key',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/keys/requests/:request/agree',
    who: DECIDES,
    summary: 'The second yes, from another administrator of every area than the one who asked. From now on releases with this key can be installed, in every running copy of the Runtime within seconds. `error.reason`: `gone`, `too_old`, `own`, `in_file` or `name_taken`.',
    params: InRequest,
    body: Reason,
    errors: ['conflict'],
    answer: StudioPage,
    handle: async ({ runtime, area, caller, params: { request }, body }) => {
      assertDecides(runtime, caller)
      const { kind } = await runtime.studioTrust.answer(request, true, personOf(caller).id, body.reason)
      if (kind === 'own') throw new HttpError('forbidden', 'You asked for this yourself. Somebody else who administers every area has to agree.', { reason: kind })
      if (kind !== 'done') throw new HttpError('conflict', kind === 'too_old' ? `This request is older than ${ASK_DAYS} days. Ask again, and look at the key again.` : kind === 'in_file' ? IN_FILE : kind === 'name_taken' ? NAME_TAKEN : GONE, { reason: kind })
      return pageFor(runtime, area, caller)
    },
  }),
  route({
    id: 'studio.refuse_key',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/keys/requests/:request/refuse',
    who: DECIDES,
    summary: 'Does not agree, and says why. Whoever asked takes the request back with it.',
    params: InRequest,
    body: Reason,
    errors: ['conflict'],
    answer: StudioPage,
    handle: async ({ runtime, area, caller, params: { request }, body }) => {
      assertDecides(runtime, caller)
      const { kind } = await runtime.studioTrust.answer(request, false, personOf(caller).id, body.reason)
      if (kind !== 'done') throw new HttpError('conflict', GONE, { reason: 'gone' })
      return pageFor(runtime, area, caller)
    },
  }),
  route({
    id: 'studio.end_key',
    method: 'POST',
    path: '/api/v1/areas/:area/studio/keys/:key/end',
    who: DECIDES,
    summary: 'Takes back that a key counts: one administrator of every area is enough for it. Nothing with it is installed or started any more, and its open runs stop until an operator decides, as after `state: revoked` in the settings file.',
    params: z.object({ area: z.string(), key: KeyId }),
    body: Reason,
    errors: ['conflict'],
    answer: StudioPage,
    handle: async ({ runtime, area, caller, params: { key }, body }) => {
      assertDecides(runtime, caller)
      if (runtime.studioTrust.now.inFile.has(key)) throw new HttpError('conflict', IN_FILE, { reason: 'in_file' })
      if (!(await runtime.studioTrust.end(key, personOf(caller).id, body.reason))) throw new HttpError('conflict', 'This key does not count here any more, or never did.', { reason: 'gone' })
      return pageFor(runtime, area, caller)
    },
  }),
]

/** Whether the key that signs in Studio now counts here. Null: Studio has not said which it is, or it has none. */
export async function isSignerTrusted({ studioTrust, clock }: Pick<Runtime, 'studioTrust' | 'clock'>, list: Awaited<ReturnType<typeof getStudioReleases>>): Promise<boolean | null> {
  const id = (await keysOfStudio(list)).find(({ replacedAt }) => replacedAt === null)?.id
  if (!id) return null
  const { inFile, keys } = studioTrust.now
  const inSettings = inFile.get(id)
  if (inSettings) return inSettings.state !== 'revoked' && (inSettings.valid_until === undefined || Date.parse(inSettings.valid_until) > clock.now().getTime())
  return keys.some(({ signingKey, ended }) => signingKey === id && ended === null)
}
