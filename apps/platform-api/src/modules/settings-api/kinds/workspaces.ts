/** Settings: Environments, Own machines, and Automations. */
import type { RouteResponse, Routes } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { readOrgPause } from '../../../automations/store.ts'
import { ApiError } from '../../../http/errors.ts'
import { driver, everyPage, only, those, type Calls, type Found } from '../driver.ts'
import { afterMade, needed, refused } from './shared.ts'

type Environment = RouteResponse<Routes['environments.list']>['items'][number]
const environment = (e: Environment): Found<SettingsValue<'environments'>> => ({
  id: e.id,
  value: { name: e.name, repositoryId: e.describedBy === 'repository' ? (e.repositories[0]?.id ?? null) : null, folder: e.folder, description: e.description, resourceClass: e.resourceClass, timeZone: e.timeZone },
  about: { repositories: e.repositories.map((r) => r.fullName), describedBy: e.describedBy, isNightly: e.nightly, workspaces: e.workspaces, createdAt: e.createdAt },
  seen: e.version,
})

type Pool = RouteResponse<Routes['machines.list']>['pools'][number]
const pool = (p: Pool): Found<SettingsValue<'machine-pools'>> => ({
  id: p.id,
  value: { name: p.name, usedBy: p.usedBy, repositoryIds: p.repositories.map((r) => r.id).sort(), userIds: p.people.map((u) => u.userId).sort(), onlyHere: p.onlyHere, whenFull: p.whenFull },
  about: { machines: p.machines, waiting: p.waiting },
  seen: p.version,
})

type Automation = RouteResponse<Routes['specs.automations.list']>['items'][number]
const automation = (a: Automation): Found<SettingsValue<'automations'>> => ({
  id: a.id,
  value: { projectId: a.projectId, name: a.name, isOn: a.enabled, triggers: a.triggers, action: a.action, restrictions: a.restrictions } as SettingsValue<'automations'>,
  about: { state: a.state, pausedReason: a.pausedReason, runAs: a.runAs?.name ?? null, nextRunAt: a.nextRunAt, updatedAt: a.updatedAt },
  seen: a.updatedAt,
})
async function automations(c: Calls): Promise<Found<SettingsValue<'automations'>>[]> {
  const projects = await everyPage((cursor) => c.call('specs.projects.list', { query: { limit: 100, ...(cursor && { cursor }) } }))
  const all: Found<SettingsValue<'automations'>>[] = []
  for (const p of projects) if (p.kind !== 'programme') all.push(...(await c.call('specs.automations.list', { params: { projectId: p.id } })).items.map(automation))
  return all
}

type Watcher = RouteResponse<Routes['incidents.agents.list']>['items'][number]
const incidentAgent = (a: Watcher): Found<SettingsValue<'incident-agents'>> => ({
  id: a.id,
  value: {
    name: a.name,
    isOn: a.isOn,
    projectIds: a.projects.map((p) => p.id).sort(),
    tools: [...a.tools].sort(),
    severities: [...a.severities].sort(),
    services: [...a.services].sort(),
    environments: [...a.environments].sort(),
    repositoryIds: a.repositories.map((r) => r.id).sort(),
    sources: [...a.sources].sort(),
    readCommands: a.readCommands,
    secrets: [...a.secrets].sort(),
    note: a.note,
    mayRepair: a.mayRepair,
    budgetUsd: a.budgetUsd,
    perDay: a.perDay,
    timeZone: a.timeZone,
    ...(a.workspace && { workspaceId: a.workspace.id }),
    tell: a.tell,
    roomId: a.roomId,
  },
  about: { otherProjects: a.otherProjects, tells: a.tells, actsFor: a.actsFor?.displayName ?? null, problem: a.problem },
  seen: a.version,
})
/** Where it reports, as the page sends it. */
function tellOf({ tell, address, roomId }: SettingsValue<'incident-agents'>) {
  if (tell === 'webhook') return { to: tell, address: address ?? needed('address', 'it can be read by nobody, so it is written whenever something about it changes') }
  if (address !== undefined) refused('address', 'belongs to "webhook" alone')
  if (tell === 'channel') return { to: tell, roomId: roomId ?? needed('roomId', 'it says which channel') }
  return roomId === null ? { to: tell } : refused('roomId', 'belongs to "channel" alone')
}

export const workspaces = [
  driver('environments', {
    routes: { read: ['environments.list'], create: ['environments.create'], change: ['environments.update'], delete: ['environments.delete'] },
    list: async (c) => ({ items: (await c.call('environments.list')).items.map(environment) }),
    async create(c, { name, repositoryId, folder, description, ...value }) {
      return (await c.call('environments.create', { body: { ...value, ...(name && { name }), ...(repositoryId && { repositoryId }), ...(folder && { folder }), ...(description !== null && { description }) } })).environment.id
    },
    change: async (c, was, value, changed) =>
      void (await c.call('environments.update', { params: { environmentId: was.id }, body: { ...those(value, changed, 'name', 'resourceClass', 'timeZone'), ...(changed.has('description') && { description: value.description ?? '' }), version: was.seen as number } })),
    delete: async (c, was) => c.call('environments.delete', { params: { environmentId: was.id } }),
  }),
  driver('machine-pools', {
    routes: { read: ['machines.list'], create: ['machines.pools.create'], change: ['machines.pools.update'], delete: ['machines.pools.remove'] },
    list: async (c) => ({ items: (await c.call('machines.list')).pools.map(pool) }),
    create: async (c, value) => (await c.call('machines.pools.create', { body: value })).pool.id,
    change: async (c, was, value) => void (await c.call('machines.pools.update', { params: { poolId: was.id }, body: { ...value, version: was.seen as number } })),
    delete: async (c, was) => c.call('machines.pools.remove', { params: { poolId: was.id }, body: {} }),
  }),
  only('automation-pause', {
    read: 'specs.automations.pauseState',
    write: ['specs.automations.pauseAll', 'specs.automations.resumeAll'],
    async get(c) {
      const { orgPause } = await c.call('specs.automations.pauseState')
      return { value: { isPaused: orgPause !== null }, about: { pausedAt: orgPause?.pausedAt ?? null } }
    },
    set: (c, value) => c.call(value.isPaused ? 'specs.automations.pauseAll' : 'specs.automations.resumeAll'),
    lock: (tx) => readOrgPause(tx, { forUpdate: true }),
  }),
  driver('automations', {
    routes: {
      read: ['specs.projects.list', 'specs.automations.list'],
      create: ['specs.automations.create'],
      change: ['specs.automations.update', 'specs.automations.enable', 'specs.automations.disable'],
      delete: ['specs.automations.delete'],
    },
    list: async (c) => ({ items: await automations(c) }),
    // two projects can have an automation of the same name
    twin: async (c, value) => (await automations(c)).find((a) => a.value.projectId === value.projectId && a.value.name.toLowerCase() === value.name.toLowerCase())?.id ?? null,
    async create(c, { projectId, isOn, ...value }) {
      try {
        return (await c.call('specs.automations.create', { params: { projectId }, body: { ...value, enabled: isOn } })).automation.id
      } catch (err) {
        // the page is inside the project; here the project is a field
        if (err instanceof ApiError && err.code === 'not_found') refused('projectId', 'is not a project that you may see')
        throw err
      }
    },
    async change(c, was, value, changed) {
      const fields = those(value, changed, 'name', 'triggers', 'action', 'restrictions')
      if (Object.keys(fields).length > 0) await c.call('specs.automations.update', { params: { automationId: was.id }, body: { ...fields, expectedUpdatedAt: was.seen as string } })
      if (changed.has('isOn')) await c.call(value.isOn ? 'specs.automations.enable' : 'specs.automations.disable', { params: { automationId: was.id } })
    },
    delete: async (c, was) => void (await c.call('specs.automations.delete', { params: { automationId: was.id } })),
  }),
  driver('incident-agents', {
    routes: { read: ['incidents.agents.list'], create: ['incidents.agents.add', 'incidents.agents.change'], change: ['incidents.agents.change'], delete: ['incidents.agents.remove'] },
    list: async (c) => ({ items: (await c.call('incidents.agents.list')).items.map(incidentAgent) }),
    async create(c, value) {
      const { isOn, tell: _, address: _address, roomId: _roomId, workspaceId = null, ...body } = value
      const made = await c.call('incidents.agents.add', { body: { ...body, workspaceId, tell: tellOf(value) } })
      return afterMade(made.id, async () => !isOn && c.call('incidents.agents.change', { params: { agentId: made.id }, body: { version: made.version, isOn } }))
    },
    async change(c, was, value, changed) {
      const fields = those(value, changed, 'name', 'isOn', 'projectIds', 'tools', 'severities', 'services', 'environments', 'repositoryIds', 'sources', 'readCommands', 'secrets', 'note', 'mayRepair', 'budgetUsd', 'perDay', 'timeZone', 'workspaceId')
      const tells = ['tell', 'address', 'roomId'].some((f) => changed.has(f)) && { tell: tellOf(value) }
      await c.call('incidents.agents.change', { params: { agentId: was.id }, body: { version: was.seen as number, ...fields, ...tells } })
    },
    delete: async (c, was) => void (await c.call('incidents.agents.remove', { params: { agentId: was.id } })),
  }),
]
