/**
 * The connections of an area as they are now, for the tests of a draft that somebody starts in Studio, for a round of simulated users and for a change that
 * is tried. All of these run in a program of their own with the settings file and an empty database, so what administrators have changed on a page comes to it
 * from here: the parts of the area, its connections, and for those that are marked for tests what they sign in with. Without that, the box "Tests of
 * packages and drafts may use it too" on the page of a connection would do nothing for them. The secrets go through the pipe between the two programs,
 * and into no file and no variable (`models-for-tests.ts` does the same for models).
 */
import { areaSignInOf, CallFailure } from '@nexgile/agent-runtime/connectors'
import type { AreaAccess } from '@nexgile/agent-runtime/connectors/area'
import type { GivenAccount } from '@nexgile/agent-runtime/connectors/person'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AreaSecrets, nameIn, type SecretPlace, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { z } from 'zod'
import type { ConnectionSettings, ConnectionsNow } from './connectors-part.ts'
import { AREA_FEATURES } from './features.ts'
import { IN_TEST } from './package-tests/in-test.ts'
import type { Settings } from './settings.ts'

const words = z.record(z.string(), z.string())
const Sent = z.strictObject({
  /** The parts that are on in the area, also those that an administrator turned on. */
  features: z.array(z.enum(AREA_FEATURES)),
  /** Those that the settings file does not say, or says otherwise, and those whose secret only the Runtime has. */
  connections: z.array(z.strictObject({
    name: z.string(), kind: z.string(), settings: z.record(z.string(), z.json()), forTests: z.boolean(), hasSecret: z.boolean(),
    test: z.union([z.literal(true), z.strictObject({ worlds: z.string(), system: z.string(), leaveOut: z.array(z.string()), account: z.string().optional() })]).optional(),
  })),
  /** What they sign in with, by the names of the connections. */
  secrets: words,
  /** The accounts of the area over there, by the names of the connections. */
  accounts: z.record(z.string(), z.strictObject({ access: z.string(), refresh: z.null(), seconds: z.null(), scope: z.string().nullable(), others: words })),
  /** Why one that is marked for tests cannot be reached all the same, in a sentence for whoever reads the report. */
  noWay: words,
})
export type ConnectionsForTests = z.output<typeof Sent>
export const connectionsSent = Sent

/** What the program of the tests gets beside its settings. */
export interface Lent {
  /** By the names that `withConnections` writes into the settings. */
  secrets: Readonly<Record<string, string>>
  accounts: ReadonlyMap<string, GivenAccount>
  noWay: ReadonlyMap<string, string>
}

const onlyHere = (place: SecretPlace | null): boolean => place !== null && (place === 'stored' || nameIn(place) !== null)

export interface ConnectionsForTestsDeps {
  settings: Pick<Settings, 'areas'>
  now: Pick<ConnectionsNow, 'look' | 'of' | 'ofFile'>
  secrets: Pick<AreaSecrets, 'look'>
  accounts: Pick<AreaAccess, 'lend'>
}

export async function connectionsForTests({ settings, now, secrets, accounts }: ConnectionsForTestsDeps, area: string): Promise<ConnectionsForTests> {
  await now.look()
  const sent: ConnectionsForTests = { features: [...(settings.areas.find(({ id }) => id === area)?.features ?? [])], connections: [], secrets: {}, accounts: {}, noWay: {} }
  for (const one of now.of(area).all) {
    const { name, kind, test } = one
    const isMarked = test !== undefined && !IN_TEST.has(kind)
    const needsAccount = isMarked && test === true && areaSignInOf(one.settings) !== null
    const isOfFile = Bun.deepEquals(one, now.ofFile(area, name))
    if (isOfFile && !(isMarked && (onlyHere(one.secret) || needsAccount))) continue
    // no worker can know the address and the key of a program that is there for a few minutes
    const isWorker = kind === 'worker'
    sent.connections.push({ name, kind, settings: one.settings, forTests: one.forTests, hasSecret: one.secret !== null, ...(isMarked && !isWorker && { test }) })
    if (!isMarked) continue
    if (isWorker) sent.noWay[name] = `The connection "${name}" leads to a worker, and no worker comes to tests that somebody starts in Studio. Run them with "nexgile-agents test", and add the report by hand.`
    else {
      const noWay = (await readInto(sent, one, area, secrets)) ?? (needsAccount ? await lendInto(sent, name, area, accounts) : null)
      if (noWay !== null) sent.noWay[name] = noWay
    }
  }
  return sent
}

/** The answer: why there is none. Whoever reads it sits in Studio, so where the secret lies is not in it. */
async function readInto(sent: ConnectionsForTests, { name, secret }: ConnectionSettings, area: string, secrets: ConnectionsForTestsDeps['secrets']): Promise<string | null> {
  if (secret === null) return null
  try {
    sent.secrets[name] = (await secrets.look(area, name)).value
    return null
  } catch (error) {
    if (!(error instanceof SecretUnreadable)) throw error
    if (error.code === 'not_there') return `Nobody has given the secret of the connection "${name}" yet. An administrator of the area does it on the page of the connection.`
    return `The secret of the connection "${name}" cannot be read${error.code === 'away' ? ' at the moment' : ''}. An administrator of the area sees on the page of the connection why.`
  }
}

async function lendInto(sent: ConnectionsForTests, name: string, area: string, accounts: ConnectionsForTestsDeps['accounts']): Promise<string | null> {
  try {
    const { access, scope = null, others = {} } = await accounts.lend(area, name)
    sent.accounts[name] = { access, refresh: null, seconds: null, scope, others: { ...others } }
    return null
  } catch (error) {
    if (!(error instanceof CallFailure)) throw error
    return error.message
  }
}

/** No variable of a machine has a name with a space, so none is meant by mistake. */
const placeOf = (name: string): string => `connection ${name}`

/** The settings with these connections in the place of those that the file gives the area. */
export function withConnections(settings: Settings, area: string, { features, connections }: ConnectionsForTests): Settings {
  const sent = connections.map(({ hasSecret, settings: own, ...one }): ConnectionSettings => ({ ...(one as Pick<ConnectionSettings, 'name' | 'kind' | 'forTests' | 'test'>), settings: own as JsonObject, secret: hasSecret ? { env: placeOf(one.name) } : null }))
  const names = new Set(sent.map(({ name }) => name))
  return { ...settings, areas: settings.areas.map((one) => (one.id === area ? { ...one, features: [...features], connections: [...one.connections.filter(({ name }) => !names.has(name)), ...sent] } : one)) }
}

export const lentBy = ({ secrets, accounts, noWay }: ConnectionsForTests): Lent => ({
  secrets: Object.fromEntries(Object.entries(secrets).map(([name, value]) => [placeOf(name), value])),
  accounts: new Map(Object.entries(accounts)),
  noWay: new Map(Object.entries(noWay)),
})
