/**
 * The alerts of an area as settings `alerts.<name>` (OBS-4, #2050). A page changes them as freely as the settings file: an alert gives no right, and its
 * messages hold no text of a case. What signs a webhook and the address of a chat never stand in a value: they are stored encrypted beside it.
 */
import { ALERT_ID, type AlertRule, type AlertRules, alertSchema, MOST_ALERTS, NOT_SENT, wayKey, wayName, writeAlert } from '@nexgile/agent-runtime/alerts'
import { type KeyedKind, keyedKind } from '@nexgile/agent-runtime/area-settings'
import type { Clock, Json } from '@nexgile/agent-runtime/contracts'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { deleteTrouble, dropAlertSecrets } from '@nexgile/agent-runtime/store'
import { alertProblems, closedPlace } from '../alert-problems.ts'
import { readValue, type Settings } from '../settings.ts'

export function alertsKind({ areas, development, network }: Pick<Settings, 'areas' | 'development' | 'network'>, clock: Pick<Clock, 'now'>): KeyedKind<AlertRule> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const NONE: AlertRules = {}
  return keyedKind<AlertRule>({
    key: ALERT_ID,
    isThere: (id) => byId.get(id)?.features.includes('alerts') ?? false,
    console: { how: 'free' },
    second: 'never',
    forRuns: 'at_once',
    ofFile: (id) => byId.get(id)?.alerts ?? NONE,
    read(id, value) {
      const reading = readValue<AlertRule>(alertSchema, value)
      if (!reading.ok) return reading
      const problems = alertProblems(reading.value, byId.get(id)?.features ?? [], { plain: development !== null })
      return problems.length > 0 ? { ok: false, problems } : reading
    },
    write: (rule) => writeAlert(rule) as Json,
    needs(_id, would, now, key) {
      const own = Object.hasOwn(would, key) ? would[key]! : undefined
      if (!own) return []
      const { when } = own
      const isGone = when.kind === 'budget' && when.budget !== undefined && !Object.hasOwn(now('budgets') as object, when.budget)
      return [
        ...(Object.keys(would).length > MOST_ALERTS ? [{ path: [], message: `would be more than ${MOST_ALERTS} alerts in this area` }] : []),
        ...(isGone ? [{ path: ['when', 'budget'], message: 'is no budget of this area' }] : []),
      ]
    },
    // said at once when somebody writes it down, and looked at again before each call
    async look(_id, { tell }) {
      const found = await Promise.all(tell.map(async (way, place) => ({ place, problem: way.by === 'webhook' ? await closedPlace(way.address, { network, development }) : null })))
      return found.flatMap(({ place, problem }) => (problem === null ? [] : [{ path: ['tell', place, 'address'], message: problem }]))
    },
    // a way that nobody goes any more takes its secret with it, and what the page Problems says of it
    async apply(tx, { key: alert, before, after, by }) {
      const stay = after?.tell ?? []
      const dropped = await dropAlertSecrets(tx, alert, stay.map(wayKey))
      if (dropped > 0) await addAreaEvent(tx, clock, { type: 'alert.secrets_removed', v: 1, actor: { kind: 'person', id: by }, details: { alert, ways: dropped } })
      const nameOf = (way: AlertRule['tell'][number]): string => wayName({ by: way.by, target: way.by === 'webhook' ? way.address : way.by === 'email' ? '' : way.name })
      const names = new Set(stay.map(nameOf))
      for (const way of before?.tell ?? []) if (!names.has(nameOf(way))) await deleteTrouble(tx, { code: NOT_SENT, about: { alert, way: nameOf(way) } })
    },
  })
}
