/**
 * The way of the command to the system (RDY-3): a connector of its own, with the account for tests that whoever sits in front of it has signed in with.
 * It is no part of the Runtime, which never loads it: there, only the gateway calls a system, also for a check. The command knows no installation, no
 * area and no database, so there is no approval, no limit and no record here that it could pass by.
 */
import type { DoorsOf, Order } from '@nexgile/agent-connectors/proof'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { type AppConnectorOptions, createAppConnector, doorsOver, timed, type WayOut } from '../../packages/agent-runtime/src/connectors/app/index.ts'
import type { HttpConnection } from '../../packages/agent-runtime/src/connectors/http/way.ts'
import type { JsonObject } from '../../packages/agent-runtime/src/contracts/index.ts'
import type { Fetch } from '../../packages/agent-runtime/src/http/index.ts'

export interface ConnectorDoorsOptions {
  /** With its settings and its secret, as somebody has given them. Null: it is not there any more. */
  connectionOf(): Promise<HttpConnection | null>
  fetch?: Fetch
  now?: () => Date
  /** For a test: the functions of the catalogue by its clock, and no pause where a system wants one between two calls. */
  code?: Pick<AppConnectorOptions, 'functions' | 'prepares' | 'shows' | 'paces'>
}

/** The check tries all that the catalogue offers, also what an area has to name by itself (`when_named`): whoever sits here has asked for it. */
export function alsoNamed({ actions, starts = {} }: AppDescription): { actions?: string[]; starts?: string[] } {
  return Object.values(actions).some((one) => one.when_named) ? { actions: Object.keys(actions), starts: Object.keys(starts) } : {}
}

export const connectorDoors = ({ connectionOf, fetch = globalThis.fetch, now = () => new Date(), code }: ConnectorDoorsOptions): DoorsOf => ({ app, own, files, hears, took }) => {
  let allowed: JsonObject = {}
  let isTidying = false
  const connector = createAppConnector({
    apps: { [app.id]: app }, now, hears, ...code,
    connectionOf: async () => {
      const connection = await connectionOf()
      // the check goes only to what it has made itself, or what somebody has named for it: exactly that is allowed, call by call, where the settings say nothing
      if (!connection) return null
      const { only, actions, ...settings } = connection.settings
      // what the check has made it may take away, also when the settings let nobody delete
      return { ...connection, settings: { ...alsoNamed(app), ...settings, ...(isTidying ? { actions: Object.keys(app.actions) } : Array.isArray(actions) && { actions: [...actions, ...own] }), only: isTidying ? allowed : { ...allowed, ...(only as JsonObject | undefined) } } }
    },
    fetch: timed(fetch, now, took),
  })
  const allow = ({ action, allowed: values, takesAway }: Order) => void ([allowed, isTidying] = [{ [action]: values }, takesAway === true])
  const out: WayOut = {
    ...connector,
    read: (call, order) => (allow(order), connector.read(call)),
    write: (call, order) => (allow(order), connector.write(call)),
    shows: (call, order) => (allow(order), connector.shows!(call)),
    findWrite: (call, order) => (allow(order), connector.findWrite!(call)),
  }
  return doorsOver(out, { areaId: 'check', connection: app.name, forPerson: null }, { app, files })
}
