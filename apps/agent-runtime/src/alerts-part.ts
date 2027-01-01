/**
 * Alerts in the program (OBS-4): asks what the alerts of each area ask, all fifteen seconds, and sends what is due. Every copy of the program does it, and
 * the database says which of them does what. docs/agents/alerts.md is the page.
 */
import { AlertDesk, alertOfCalls, alertOfTries, alertsOfBudgets } from '@nexgile/agent-runtime/alerts'
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import { pause } from '@nexgile/agent-runtime/clock'
import type { ConnectionRepairs } from '@nexgile/agent-runtime/connectors/area'
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import type { Store } from '@nexgile/agent-runtime/store'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { hostsInside } from './alert-problems.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { Inbox } from './inbox-part.ts'
import { errorWords, type Log } from './log.ts'
import { workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface AlertTimes {
  /** Between two looks at everything that the alerts ask. */
  roundMs: number
  /** Between two looks at what has to be sent again. What a look has found goes out at once. */
  sendMs: number
  cleanMs: number
}
/** So a cause is known within two minutes, also right after a program has ended and another one goes on. */
const TIMES: AlertTimes = { roundMs: 15_000, sendMs: 5_000, cleanMs: 6 * 3_600_000 }

export interface AlertsBase {
  settings: Pick<Settings, 'address' | 'areas' | 'development' | 'encryptionKeys' | 'network'>
  areaSettings: AreaSettingsNow
  store: Store
  budgets: Pick<BudgetDesk, 'list'>
  stops: Pick<Stops, 'covering'>
  repairs: Pick<ConnectionRepairs, 'look'>
  mailer: Inbox['mailer']
  network: Pick<OpenNetwork, 'fetch' | 'isOverProxy'>
  /** The tests of a package, and a run that is played back: nobody is told of what is made up. */
  isMadeUp: boolean
  clock: Clock
  log: Log
}

export function createAlerts({ settings, areaSettings, store, budgets, stops, repairs, mailer, network, isMadeUp, clock, log }: AlertsBase, times: Partial<AlertTimes> = {}): { alerts: AlertDesk; part: Part } {
  const { roundMs, sendMs, cleanMs } = { ...TIMES, ...times }
  const isOn = (area: string): boolean => !isMadeUp && hasFeature(settings, area, 'alerts')
  const { origin, path } = settings.address
  const alerts = new AlertDesk({
    store, clock, keys: settings.encryptionKeys, mailer, log, address: `${origin}${path}`,
    // those of the budgets and of the runs that are tried again beside those of the page Alerts: all are told the same way
    rulesOf: (area) => {
      if (!isOn(area)) return {}
      const own = areaSettings.of(area, 'alerts')
      return { ...own, ...(hasFeature(settings, area, 'budgets') && alertsOfBudgets(areaSettings.of(area, 'budgets'))), ...(mailer && hasFeature(settings, area, 'schedules') && { ...alertOfTries(own), ...alertOfCalls(own) }) }
    },
    budgetsOf: async (area) => (await budgets.list(area))?.budgets ?? [],
    isStopped: async (areaId) => (await stops.covering({ areaId })) !== null,
    testConnection: (area, connection, signal) => repairs.look(area, connection, signal),
    sending: { fetch: network.fetch, inside: { insideHosts: hostsInside(settings), isOverProxy: network.isOverProxy } },
  })

  /** Does it again and again. What goes wrong once is done the next time. */
  const loop = async (area: string, signal: AbortSignal, everyMs: number, what: string, work: () => Promise<unknown>): Promise<void> => {
    while (!signal.aborted) {
      await work().catch((err: unknown) => signal.aborted || log.warn('alerts_failed', { area, what, ...errorWords(err) }))
      await pause(clock, everyMs, signal).catch(() => {})
    }
  }
  const where = whereWaits({ store, clock }, 'alerts.where', ['alertMessages'])
  const send = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted && (await where.isIn(area)) && (await alerts.send(area, signal)) > 0);
  }
  const run = (area: string, signal: AbortSignal): Promise<unknown> => {
    // an area without an alert asks its tables nothing more
    let hasWork = true
    return Promise.all([
      // a system that does not answer holds up no other question
      loop(area, signal, roundMs, 'connections', () => alerts.lookAtConnections(area, signal)),
      loop(area, signal, roundMs, 'round', async () => {
        hasWork = await alerts.round(area)
        if (hasWork) await send(area, signal)
      }),
      loop(area, signal, sendMs, 'send', async () => void (hasWork && (await send(area, signal)))),
      loop(area, signal, cleanMs, 'clean', () => alerts.clean(area)),
    ])
  }
  const work = workWhereOn({ areas: settings.areas, isOn, areaSettings, work: run })
  return {
    alerts,
    part: { name: 'alerts', start: async () => work.start(), stop: () => work.stop() },
  }
}
