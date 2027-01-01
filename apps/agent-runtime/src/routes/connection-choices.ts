/**
 * Several connections of an area under one name of a package (TOL-2, #2151): who may choose which, for the form of a start and for the page of the
 * administrators. The choices are a setting of the area, `connectionChoices.<package>_<connection>`: `settings.set` changes them.
 * docs/agents/connection-choices.md is the page.
 */
import { byTitle, type Choice, choicesOf, type ChoicesToSee, type ConnectionChoices, placeOfChoices } from '@nexgile/agent-runtime/connection-choices'
import { listAccessKeys } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { choicesNow, NOTHING_TO_CHOOSE } from '../area-settings/connection-choices.ts'
import { addressesOf } from '../area-settings/connections.ts'
import { hasFeature, WITH_CHOICES } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { rolesOf } from '../runs/may-see.ts'
import { Setting, settingsToSee } from './area-settings.ts'

/** As `connections.list` and `settings.list`: where a connection leads is for those who look after them, and who may choose what is for whoever reads the settings. */
const SEES_CONNECTIONS = ['builder', 'operator', 'auditor', 'administrator'] as const
const SEES_RIGHTS = ['auditor', 'administrator'] as const

const LeadsTo = z.object({
  /** The connection of the area. */
  connection: z.string(),
  /** Null: the area has it no more. */
  kind: z.string().nullable(),
  /** Of its address. Null: it has none, or more than a host. */
  host: z.string().nullable(),
  /** `works` and `away`: what its last test said. `paused`: somebody has paused it. `not_tested`: nobody knows. `gone`: the area has it no more, so runs with it wait. */
  state: z.enum(['works', 'away', 'paused', 'not_tested', 'gone']),
})
const Who = z.object({
  roles: z.array(z.string()),
  /** Access keys. `name` null: it is not there any more. */
  keys: z.array(z.object({ id: z.string(), name: z.string().nullable() })),
})

/** What the form of a start asks. */
export const FormChoices = z.object({
  /** As the package calls the connection, and as a start names it: `connections: { supplier: "south" }`. */
  name: z.string(),
  /** Null: the area has no words of its own for it. */
  title: z.string().nullable(),
  /** The key that a start without one gets. Null: a start without a choice is refused. */
  usual: z.string().nullable(),
  /** Those of this caller. An administrator and an auditor see the others too, with `isForYou: false`. */
  choices: z.array(z.object({
    key: z.string(),
    title: z.string(),
    isForYou: z.boolean(),
    /** Null: the caller does not look after connections. */
    leadsTo: LeadsTo.nullable(),
    /** Who may choose it. Null: everybody who may start the workflow, or the caller does not see it. */
    for: Who.nullable(),
  })),
})

type SeenConnection = z.output<typeof LeadsTo>
/** Where connections lead and whether they work, by what is known of them here: nobody is asked for it. */
async function connectionsIn(runtime: Runtime, area: string): Promise<(name: string) => SeenConnection> {
  const [rows, tests] = [runtime.areaSettings.of(area, 'connections'), await runtime.repairs.list(area)]
  const paused = new Set((await runtime.keptSecrets.list(area)).connections.flatMap(({ name, pausedAt }) => (pausedAt === null ? [] : [name])))
  return (name) => {
    const row = Object.hasOwn(rows, name) ? rows[name] : undefined
    if (!row) return { connection: name, kind: null, host: null, state: 'gone' }
    const test = tests.get(name)?.last?.test
    return { connection: name, kind: row.kind, host: hostOf(row), state: paused.has(name) ? 'paused' : !test ? 'not_tested' : test.ok ? 'works' : 'away' }
  }
}
function hostOf(row: Parameters<typeof addressesOf>[0]): string | null {
  const [first] = addressesOf(row)
  return (first?.address && URL.parse(first.address)?.host) || null
}

async function namesOfKeys(runtime: Runtime, area: string, rights: ReadonlyArray<Choice['for'] | null>): Promise<(who: Choice['for'] | null) => z.output<typeof Who> | null> {
  const known = rights.some((who) => who?.keys) ? new Map((await runtime.store.inArea(area, (tx) => listAccessKeys(tx, { limit: 1_000 }), 'choices.keys')).map(({ id, name }) => [id, name])) : new Map<string, string>()
  return (who) => (who ? { roles: who.roles ?? [], keys: (who.keys ?? []).map((id) => ({ id, name: known.get(id) ?? null })) } : null)
}

export async function choicesForForm(runtime: Runtime, caller: Caller, area: string, all: readonly ChoicesToSee[]): Promise<Array<z.output<typeof FormChoices>>> {
  if (all.length === 0) return []
  const roles = rolesOf(caller, area)
  const [seesConnections, seesRights] = [SEES_CONNECTIONS.some((role) => roles.has(role)), SEES_RIGHTS.some((role) => roles.has(role))]
  const leadsTo = seesConnections ? await connectionsIn(runtime, area) : () => null
  const who = seesRights ? await namesOfKeys(runtime, area, all.flatMap(({ choices }) => choices.map((one) => one.for))) : () => null
  return all.map(({ choices, ...one }) => ({
    ...one, choices: choices.filter(({ isForYou }) => isForYou || seesRights).map(({ connection, ...choice }) => ({ ...choice, leadsTo: leadsTo(connection), for: who(choice.for) })),
  }))
}

/** For the forms of schedules and of addresses for events: each workflow with what it can say. */
export const withChoices = <T extends { input: object; connections: readonly ChoicesToSee[] }>(runtime: Runtime, caller: Caller, area: string, workflows: readonly T[]) =>
  Promise.all(workflows.map(async (one) => ({ ...one, input: { ...one.input } as Record<string, unknown>, connections: await choicesForForm(runtime, caller, area, one.connections) })))

/** What the settings file says about new ones: by its own words for one that it does not name. */
const OF_A_NEW_ONE = 'connectionChoices.a_a'

const Named = z.object({
  package: z.string(),
  /** Null: no release has this package, neither an active one nor one that waits to be activated. */
  packageTitle: z.string().nullable(), connection: z.string(),
  /** Only a release that nobody has activated yet has this connection. What stands here holds as soon as it is active. */
  isWaiting: z.boolean(),
})

export const connectionChoiceRoutes = [
  route({
    id: 'connection_choices.list',
    method: 'GET',
    path: '/api/v1/areas/:area/connection-choices',
    feature: WITH_CHOICES,
    who: { kind: 'roles', roles: SEES_CONNECTIONS },
    summary: 'The names of packages behind which the area has several connections: which ones, where each leads, who may choose it, and the one that a start without a choice gets. With what a form for a new choice offers. An administrator changes them with `settings.set`.',
    answer: z.object({
      names: z.array(Named.extend({
        /** Its setting, with the number that a change names. */
        setting: Setting,
        title: z.string().nullable(),
        usual: z.string().nullable(),
        /** Starts at which nobody can say it, each with the key that they get. */
        starts: z.record(z.string(), z.string()),
        choices: z.array(z.object({ key: z.string(), title: z.string(), leadsTo: LeadsTo, for: Who.nullable() })),
        /** As the package asks for it, or as its choices have it. Null: neither says one. */
        kind: z.string().nullable(),
        /** No release has a connection of this name, neither the active one nor one that waits to be activated, so nobody can choose it. */
        isUnused: z.boolean(),
      })),
      /** Connections of the active packages, and of the releases that wait to be activated, that have no choices yet, with their kinds. */
      possible: z.array(Named.extend({ packageTitle: z.string(), kind: z.string() })),
      /** What a choice can lead to: the connections of the area. */
      connections: z.array(LeadsTo),
      /** Access keys that can be named, for an administrator and an auditor. */
      keys: z.array(z.object({ id: z.string(), name: z.string() })),
      /** You can change them here. */
      mayChange: z.boolean(),
    }),
    async handle({ runtime, area, caller }) {
      await runtime.areaSettings.look()
      const all: ConnectionChoices = choicesNow(runtime.settings, runtime.areaSettings)(area)
      const active = new Map((await runtime.releases.inUse(area, { active: true })).map((pkg) => [pkg.manifest.name, pkg]))
      // a release that needs one of several accounts cannot be activated before somebody has said which ones there are
      const waiting = new Map((await runtime.releases.toActivate(area)).map((pkg) => [pkg.manifest.name, pkg]))
      const needs = (name: string, connection: string) => {
        const has = (pkg: AgentPackage | undefined) => pkg?.connections?.connections[connection]
        const [now, next] = [has(active.get(name)), has(waiting.get(name))]
        return { kind: (now ?? next)?.kind ?? null, packageTitle: (active.get(name) ?? waiting.get(name))?.manifest.title ?? null, isWaiting: now === undefined && next !== undefined, isUnused: now === undefined && next === undefined }
      }
      const leadsTo = await connectionsIn(runtime, area)
      const who = await namesOfKeys(runtime, area, Object.values(all).flatMap(({ choices }) => Object.values(choices).map((one) => one.for ?? null)))
      const settings = new Map((await settingsToSee(runtime, area, Object.keys(all).map((key) => runtime.settingsDesk.one(area, `connectionChoices.${key}`)))).map((one) => [one.name, one]))
      const names = Object.entries(all).map(([key, { title, usual, starts, choices }]) => {
        const { package: name, connection } = placeOfChoices(key)
        const { kind, ...needed } = needs(name, connection)
        return {
          package: name, ...needed, connection, setting: settings.get(`connectionChoices.${key}`)!, title: title ?? null, usual: usual ?? null, starts: { ...starts },
          choices: Object.entries(choices).map(([own, one]) => ({ key: own, title: one.title ?? own, leadsTo: leadsTo(one.connection), for: who(one.for ?? null) })).sort(byTitle),
          kind: kind ?? Object.values(choices).map((one) => leadsTo(one.connection).kind).find((kind) => kind !== null) ?? null,
        }
      })
      const possible = [...active.values(), ...waiting.values()].flatMap((pkg) => Object.entries(pkg.connections?.connections ?? {}).flatMap(([connection, { kind }]) => {
        const { isWaiting } = needs(pkg.manifest.name, connection)
        // the active release has it too, so it stands there already
        const isTwice = !isWaiting && pkg !== active.get(pkg.manifest.name)
        return isTwice || NOTHING_TO_CHOOSE.has(kind) || Object.hasOwn(all, `${pkg.manifest.name}_${connection}`) ? [] : [{ package: pkg.manifest.name, packageTitle: pkg.manifest.title, connection, kind, isWaiting }]
      }))
      const byName = (a: { package: string; connection: string }, b: { package: string; connection: string }): number => a.package.localeCompare(b.package, 'en') || a.connection.localeCompare(b.connection, 'en')
      const connections = Object.entries(runtime.areaSettings.of(area, 'connections')).flatMap(([name, { kind }]) => (NOTHING_TO_CHOOSE.has(kind) ? [] : [leadsTo(name)])).sort((a, b) => a.connection.localeCompare(b.connection, 'en'))
      const keys = SEES_RIGHTS.some((role) => rolesOf(caller, area).has(role)) ? (await runtime.store.inArea(area, (tx) => listAccessKeys(tx, { workingAt: runtime.clock.now(), limit: 1_000 }), 'choices.keys')).map(({ id, name }) => ({ id, name })) : []
      return { names: names.sort(byName), possible: possible.sort(byName), connections, keys, mayChange: hasFeature(runtime.settings, area, 'settings') && caller.kind === 'person' && rolesOf(caller, area).has('administrator') && !runtime.settingsDesk.one(area, OF_A_NEW_ONE).isLocked }
    },
  }),
]
