/** Settings: AI, Connections, Databases, Chat programs, and what agents may do outside. */
import { type DataWay, KnowledgeConnectionCreateBody, type RouteResponse, type Routes, saidByRelay } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { ApiError } from '../../../http/errors.ts'
import { lockAiSettings } from '../../ai-settings/service.ts'
import { lockLibrarySettings } from '../../../skills-library/store.ts'
import { driver, everyPage, only, those, type Calls, type Found } from '../driver.ts'
import { afterMade, needed, said } from './shared.ts'

type Ai = RouteResponse<Routes['ai.connections.list']>['items'][number]
// what the page shows of the key (its last characters) is not given
const ai = (a: Ai): Found<SettingsValue<'ai-connections'>> => ({
  id: a.id,
  value: {
    slug: a.slug,
    name: a.name,
    presetId: a.presetId,
    providerType: a.providerType,
    baseUrl: a.baseUrl,
    models: a.models,
    defaultModel: a.defaultModel,
    modelDetails: a.modelDetails ?? {},
    workspaceScope: a.workspaceScope,
    workspaceIds: [...a.workspaceIds].sort(),
  } as SettingsValue<'ai-connections'>,
  about: { createdAt: a.createdAt, updatedAt: a.updatedAt, lastError: a.lastError && { code: a.lastError.code, at: a.lastError.at } },
  stamp: a.version,
  seen: a.version,
})

/** A switch that an organisation has once, with the only field `enabled`. */
type Switches = 'orgs.coworkSpecs' | 'orgs.specsWebSearch' | 'orgs.describePictures'
const aSwitch = (kind: 'cowork-specs' | 'web-search' | 'pictures', of: Switches) =>
  only(kind, { read: `${of}.get`, write: `${of}.set`, get: async (c) => ({ value: await c.call(`${of}.get`) }), set: (c, value) => c.call(`${of}.set`, { body: value }) })

type Knowledge = RouteResponse<Routes['specs.knowledgeConnections.list']>['connections'][number]
const knowledge = (k: Knowledge): Found<SettingsValue<'knowledge-connections'>> => ({
  id: k.id,
  value: {
    kind: k.kind,
    name: k.name,
    tenant: k.tenant,
    clientId: k.clientId,
    address: k.address,
    through: k.through ?? null,
    credentialExpiresAt: k.credentialExpiresAt,
    places: k.places.map((p) => p.ref).sort(),
    tools: (k.tools ?? []).filter((t) => t.on).map((t) => t.name).sort(),
    isPaused: k.state === 'paused',
  },
  about: { state: k.state, account: k.account, signIn: k.credential, lastCheckedAt: k.lastCheckedAt, problem: k.lastErrorCode, sources: k.sourceCount, files: k.fileCount, offers: (k.tools ?? []).map((t) => t.name), updatedAt: k.updatedAt },
  stamp: k.updatedAt,
})
const forms = new Map(KnowledgeConnectionCreateBody.options.map((form) => [form.shape.kind.value as string, form.shape as Record<string, unknown>]))

type Target = RouteResponse<Routes['specs.publishTargets.list']>['targets'][number]
const target = (t: Target): Found<SettingsValue<'publish-targets'>> => ({
  id: t.id,
  value: { kind: t.kind, name: t.name, tenant: t.tenant, clientId: t.clientId, address: t.address, place: t.place.url, through: t.through ?? null, credentialExpiresAt: t.credentialExpiresAt },
  about: { place: t.place.name, state: t.state, signIn: t.credential, problem: t.problem, elsewhere: t.elsewhere, lastCheckedAt: t.lastCheckedAt, projects: t.projects, createdAt: t.createdAt },
  stamp: t.credential,
})

type Data = RouteResponse<Routes['data.list']>['items'][number]
/** Where a database is, as it is written: how its account signs in stands beside it, and what the relay says of its system is no setting. */
function placeOf({ settings, relay }: Data): Pick<SettingsValue<'data-connections'>, 'way' | 'settings'> {
  const { sign_in: way, ...rest } = settings ?? {}
  const said = relay ? saidByRelay(relay).filter((name) => name !== 'host') : []
  return { way: way as DataWay, settings: Object.fromEntries(Object.entries(rest).filter(([name]) => !said.includes(name))) }
}
const data = (d: Data): Found<SettingsValue<'data-connections'>> => ({
  id: d.id,
  value: {
    name: d.name,
    about: d.about,
    system: d.system,
    ...placeOf(d),
    relaySystemId: d.relay?.systemId ?? null,
    seen: d.seen,
    hidden: d.hidden,
    trustedViews: d.trustedViews,
    limits: d.limits,
    price: d.price,
    audience: d.audience,
    people: d.people.flatMap((p) => (p.id ? [p.id] : [])).sort(),
    isPaused: d.state === 'paused',
  } as Omit<SettingsValue<'data-connections'>, 'secret'> as SettingsValue<'data-connections'>,
  about: { state: d.state, account: d.account, isChecking: d.isChecking, secretSetAt: d.secretSetAt, updatedAt: d.updatedAt },
  stamp: d.secretSetAt,
  seen: d.version,
})
const changeData = async (c: Calls, id: string, version: number, value: SettingsValue<'data-connections'>, changed: ReadonlySet<string>) => {
  const isElsewhere = ['way', 'settings', 'secret', 'relaySystemId'].some((f) => changed.has(f))
  await c.call('data.update', {
    params: { connectionId: id },
    body: {
      expectedVersion: version,
      ...those(value, changed, 'name', 'about', 'seen', 'hidden', 'trustedViews', 'limits', 'price', 'isPaused'),
      ...(isElsewhere && { place: { way: value.way, settings: value.settings, relaySystemId: value.relaySystemId, ...(changed.has('secret') && { secret: value.secret }) } }),
      ...((changed.has('audience') || changed.has('people')) && { audience: { of: value.audience, people: value.people } }),
    },
  })
}

type PersonSource = RouteResponse<Routes['personSources.list']>['items'][number]
const personSource = (s: PersonSource): Found<SettingsValue<'person-sources'>> => ({
  id: s.id,
  value: { mode: s.mode, unattended: s.unattended },
  about: { name: s.name, kind: s.kind, address: s.address, people: s.people, workspaces: s.workspaces, at: s.at },
  seen: s.version,
})

type Program = RouteResponse<Routes['chatPrograms.list']>['items'][number]
const program = (p: Program): Found<SettingsValue<'chat-programs'>> => ({ id: p.id, value: { isPaused: p.state === 'paused' }, about: { name: p.name, kind: p.kind, state: p.state, rooms: p.rooms, linked: p.linked, createdAt: p.createdAt }, seen: p.version })

type Room = RouteResponse<Routes['chatPrograms.rooms']>['items'][number]
const room = (r: Room): Found<SettingsValue<'chat-rooms'>> => ({
  id: r.id,
  value: { repositoryId: r.repository?.id ?? null, who: r.who, people: r.people.map((p) => p.userId).sort(), shows: r.shows },
  about: { name: r.name, programId: r.programId, isPrivate: r.isPrivate, isThere: r.isThere },
  seen: r.version,
})

type Start = RouteResponse<Routes['ticketStarts.list']>['items'][number]
const start = (s: Start): Found<SettingsValue<'ticket-starts'>> => ({
  id: s.trackerId,
  value: { assigned: s.assigned, mentioned: s.mentioned, roles: [...s.startedBy.roles].sort(), people: s.startedBy.people.map((p) => p.userId).sort(), repositoryId: s.repository?.id ?? null },
  about: { name: s.name, kind: s.kind, key: s.key, project: s.project.name, missing: s.missing, problem: s.problem },
  seen: s.version,
})

/** One of a list that has pages. */
const among = async <T, V>(read: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>, as: (one: T) => Found<V>, id: string): Promise<Found<V> | null> => (await everyPage(read)).map(as).find((f) => f.id === id) ?? null

export const tools = [
  driver('ai-connections', {
    routes: { read: ['ai.connections.list'], create: ['ai.connections.create'], change: ['ai.connections.update', 'ai.connections.rotateKey'], delete: ['ai.connections.delete'] },
    list: async (c) => ({ items: (await c.call('ai.connections.list')).items.map(ai) }),
    async create(c, { baseUrl, defaultModel, ...value }) {
      return (await c.call('ai.connections.create', { body: { ...value, ...said({ baseUrl, defaultModel }) } })).connection.id
    },
    async change(c, was, value, changed) {
      const { apiKey: _, ...rest } = value
      const fields = [...changed].filter((f) => f !== 'apiKey')
      if (fields.length > 0) await c.call('ai.connections.update', { params: { connectionId: was.id }, body: { expectedVersion: was.seen as number, ...those(rest, changed, 'name', 'presetId', 'providerType', 'baseUrl', 'models', 'defaultModel', 'modelDetails', 'workspaceScope', 'workspaceIds') } })
      if (changed.has('apiKey')) await c.call('ai.connections.rotateKey', { params: { connectionId: was.id }, body: { apiKey: value.apiKey } })
    },
    delete: async (c, was) => c.call('ai.connections.delete', { params: { connectionId: was.id } }),
    lock: lockAiSettings,
  }),
  only('ai-use', { read: 'ai.policy.get', write: 'ai.use.put', get: async (c) => ({ value: { usesAi: (await c.call('ai.policy.get')).usesAi !== false } }), set: (c, value) => c.call('ai.use.put', { body: value }), lock: lockAiSettings }),
  only('ai-policy', {
    read: 'ai.policy.get',
    write: 'ai.policy.put',
    async get(c) {
      const { version, updatedAt, ...value } = (await c.call('ai.policy.get')).policy
      return { value, about: { updatedAt }, seen: version }
    },
    set: (c, value, was) => c.call('ai.policy.put', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  only('ai-models', {
    read: 'ai.modelWords.get',
    write: 'ai.modelWords.put',
    async get(c) {
      const { chosen, version, updatedAt, gone } = await c.call('ai.modelWords.get')
      return { value: { models: chosen }, about: { updatedAt, gone }, seen: version }
    },
    set: (c, value, was) => c.call('ai.modelWords.put', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  only('ai-hosted-model', {
    read: 'ai.hostedModel.get',
    write: 'ai.hostedModel.put',
    async get(c) {
      const { enabled, offered, inUse } = (await c.call('ai.hostedModel.get')).hostedModel
      return { value: { enabled }, about: { offered, inUse } }
    },
    set: (c, value) => c.call('ai.hostedModel.put', { body: value }),
    lock: lockAiSettings,
  }),
  only('dictation', {
    read: 'ai.dictation.get',
    write: 'ai.dictation.put',
    async get(c) {
      const { place, isGone, version, updatedAt } = await c.call('ai.dictation.get')
      return { value: { place }, about: { isGone, updatedAt }, seen: version }
    },
    set: (c, value, was) => c.call('ai.dictation.put', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  only('talk', {
    read: 'talk.get',
    write: 'talk.put',
    async get(c) {
      const { place, minutesPerDay, isGone, version, updatedAt } = await c.call('talk.get')
      return { value: { place, minutesPerDay }, about: { isGone, updatedAt }, seen: version }
    },
    set: (c, value, was) => c.call('talk.put', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  only('helpers', { read: 'orgs.agentHelpers.get', write: 'orgs.agentHelpers.set', get: async (c) => ({ value: await c.call('orgs.agentHelpers.get') }), set: (c, value) => c.call('orgs.agentHelpers.set', { body: value }) }),
  aSwitch('cowork-specs', 'orgs.coworkSpecs'),
  aSwitch('web-search', 'orgs.specsWebSearch'),
  aSwitch('pictures', 'orgs.describePictures'),
  only('skills-library', {
    read: 'skills.library.settings.get',
    write: 'skills.library.settings.update',
    async get(c) {
      const { reviewRequired, scanLevel } = await c.call('skills.library.settings.get')
      return { value: { reviewRequired, scanLevel } }
    },
    set: (c, value, _was, changed) => c.call('skills.library.settings.update', { body: those(value, changed, 'reviewRequired', 'scanLevel') }),
    lock: lockLibrarySettings,
  }),
  driver('knowledge-connections', {
    routes: {
      read: ['specs.knowledgeConnections.list'],
      create: ['specs.knowledgeConnections.create', 'specs.knowledgeConnections.update', 'specs.knowledgeConnections.pause'],
      change: ['specs.knowledgeConnections.update', 'specs.knowledgeConnections.setCredential', 'specs.knowledgeConnections.pause', 'specs.knowledgeConnections.resume'],
      delete: ['specs.knowledgeConnections.delete'],
    },
    list: async (c) => ({ items: (await c.call('specs.knowledgeConnections.list')).connections.map(knowledge) }),
    async create(c, { through, places, tools: on, isPaused, ...value }) {
      const form = forms.get(value.kind)!
      // each kind has its own fields: the form of the page says which one is missing or too much
      const body = { ...said({ ...value, relay: through }), ...(('places' in form || places.length > 0) && { places }) }
      const { id } = (await c.call('specs.knowledgeConnections.create', { body: body as never })).connection
      return afterMade(id, async () => {
        if (on.length > 0) await c.call('specs.knowledgeConnections.update', { params: { connectionId: id }, body: { tools: on } })
        if (isPaused) await c.call('specs.knowledgeConnections.pause', { params: { connectionId: id } })
      })
    },
    async change(c, was, value, changed) {
      const to = { params: { connectionId: was.id } }
      if (['clientId', 'credential', 'credentialExpiresAt', 'acceptExcessRights'].some((f) => changed.has(f))) {
        const credential = value.credential ?? needed('credential', 'what is kept can be read by nobody, so what belongs to it is written with it')
        await c.call('specs.knowledgeConnections.setCredential', { ...to, body: { credential, ...said({ clientId: value.clientId, acceptExcessRights: value.acceptExcessRights }), credentialExpiresAt: value.credentialExpiresAt } })
      }
      const fields = those(value, changed, 'name', 'places', 'tools')
      if (Object.keys(fields).length > 0) await c.call('specs.knowledgeConnections.update', { ...to, body: { ...fields, expected: those(was.value, changed, 'places', 'tools') } })
      if (changed.has('isPaused')) await c.call(value.isPaused ? 'specs.knowledgeConnections.pause' : 'specs.knowledgeConnections.resume', to)
    },
    // the files that were copied stay; a person can delete them too on the page
    delete: async (c, was) => c.call('specs.knowledgeConnections.delete', { params: { connectionId: was.id }, query: { copies: 'keep' } }),
  }),
  driver('person-sources', {
    routes: { read: ['personSources.list'], change: ['personSources.update'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('personSources.list', { query: page })
      return { items: items.map(personSource), nextCursor }
    },
    find: (c, id) => among((cursor) => c.call('personSources.list', { query: { limit: 100, ...(cursor && { cursor }) } }), personSource, id),
    change: async (c, was, value) => void (await c.call('personSources.update', { params: { sourceId: was.id }, body: { ...value, version: was.seen as number } })),
  }),
  only('outside-actions', {
    read: 'specs.outsideActionKinds.get',
    write: 'specs.outsideActionKinds.set',
    get: async (c) => ({ value: { kinds: (await c.call('specs.outsideActionKinds.get')).kinds.filter((k) => k.isAllowed).map((k) => k.kind).sort() } }),
    set: (c, value) => c.call('specs.outsideActionKinds.set', { body: value }),
    ownTransaction: true,
  }),
  driver('publish-targets', {
    routes: { read: ['specs.publishTargets.list'], create: ['specs.publishTargets.create'], change: ['specs.publishTargets.setCredential'], delete: ['specs.publishTargets.delete'] },
    list: async (c) => ({ items: (await c.call('specs.publishTargets.list')).targets.map(target) }),
    // each kind has its own fields: the form of the page says which one is missing or too much
    create: async (c, { through, ...value }) => (await c.call('specs.publishTargets.create', { body: said({ ...value, relay: through }) as never })).target.id,
    async change(c, was, { credential, clientId, credentialExpiresAt }) {
      await c.call('specs.publishTargets.setCredential', { params: { targetId: was.id }, body: { credential: credential ?? needed('credential', 'what is kept can be read by nobody, so what belongs to it is written with it'), ...said({ clientId }), credentialExpiresAt } })
    },
    delete: async (c, was) => c.call('specs.publishTargets.delete', { params: { targetId: was.id } }),
  }),
  driver('data-connections', {
    routes: { read: ['data.list'], create: ['data.create', 'data.update'], change: ['data.update'], delete: ['data.delete'] },
    async list(c) {
      const { items, may } = await c.call('data.list')
      // whoever may only ask questions sees which ones there are, and not how they are set
      if (!may.manage) throw new ApiError('forbidden', undefined, { details: { right: 'data.manage' } })
      return { items: items.map(data) }
    },
    async create(c, value) {
      const { name, about, system, way, settings, secret, relaySystemId, ...rest } = value
      const { connection } = await c.call('data.create', { body: { name, about, system, way, settings, secret, relaySystemId } })
      const { value: is } = data(connection)
      const others = new Set(Object.entries(rest).flatMap(([f, v]) => (v === undefined || JSON.stringify(v) === JSON.stringify(is[f as keyof typeof is]) ? [] : [f])))
      return afterMade(connection.id, async () => others.size > 0 && changeData(c, connection.id, connection.version, value, others))
    },
    change: (c, was, value, changed) => changeData(c, was.id, was.seen as number, value, changed),
    delete: async (c, was) => void (await c.call('data.delete', { params: { connectionId: was.id } })),
  }),
  driver('chat-programs', {
    routes: { read: ['chatPrograms.list'], change: ['chatPrograms.update'], delete: ['chatPrograms.remove'] },
    list: async (c) => ({ items: (await c.call('chatPrograms.list')).items.map(program) }),
    change: async (c, was, value) => void (await c.call('chatPrograms.update', { params: { programId: was.id }, body: { paused: value.isPaused, version: was.seen as number } })),
    delete: async (c, was) => void (await c.call('chatPrograms.remove', { params: { programId: was.id } })),
  }),
  driver('chat-rooms', {
    routes: { read: ['chatPrograms.rooms'], change: ['chatPrograms.updateRoom'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('chatPrograms.rooms', { query: page })
      return { items: items.map(room), nextCursor }
    },
    find: (c, id) => among((cursor) => c.call('chatPrograms.rooms', { query: { limit: 100, ...(cursor && { cursor }) } }), room, id),
    change: async (c, was, value, changed) => void (await c.call('chatPrograms.updateRoom', { params: { roomId: was.id }, body: { ...those(value, changed, 'repositoryId', 'who', 'people', 'shows'), version: was.seen as number } })),
  }),
  only('ticket-answers', {
    read: 'ticketStarts.list',
    write: 'ticketStarts.updateWriting',
    async get(c) {
      const { version, ...value } = (await c.call('ticketStarts.list', { query: { limit: 1 } })).writes
      return { value, seen: version }
    },
    set: (c, value, was) => c.call('ticketStarts.updateWriting', { body: { ...value, version: was.seen as number } }),
  }),
  driver('ticket-starts', {
    routes: { read: ['ticketStarts.list'], change: ['ticketStarts.update'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('ticketStarts.list', { query: page })
      return { items: items.map(start), nextCursor }
    },
    find: (c, id) => among((cursor) => c.call('ticketStarts.list', { query: { limit: 100, ...(cursor && { cursor }) } }), start, id),
    change: async (c, was, value, changed) =>
      void (await c.call('ticketStarts.update', {
        params: { trackerId: was.id },
        body: { ...those(value, changed, 'assigned', 'mentioned', 'repositoryId'), ...((changed.has('roles') || changed.has('people')) && { startedBy: { roles: value.roles, people: value.people } }), version: was.seen as number },
      })),
  }),
]
