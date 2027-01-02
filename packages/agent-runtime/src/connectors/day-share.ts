/** How much of a day the settings of a connection leave to the Runtime, for whoever shows it. The way over HTTP (`http/way.ts`) goes by the same. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { ConnectionRow } from '../store/index.ts'
import type { DayShare } from './http/day.ts'
import { KEPT_FOR_OTHERS } from './settings.ts'
import { isApp } from './sql/settings.ts'

/** Their calls are counted. A database, a folder and an MCP server have no number of calls for a day that a company shares. */
const COUNTED: readonly string[] = ['http', 'app', 'servicenow', 'sharepoint', 'git', 'a2a', 'web']
const numberIn = (value: unknown): number | null => (typeof value === 'number' ? value : null)

/** Whether the system says with each answer how many calls of the day the whole company has used. */
function saysDay(kind: string, { app, system }: Record<string, unknown>): boolean {
  if (kind === 'sql') return system === 'salesforce'
  return kind === 'app' && typeof app === 'string' && Object.hasOwn(APPS, app) && APPS[app]!.pace?.says_day !== undefined
}

/** Null: nobody counts the calls of a connection like this. */
export function dayShareOf({ kind, settings }: Pick<ConnectionRow, 'kind' | 'settings'>): DayShare | null {
  const isCounted = COUNTED.includes(kind) || (kind === 'sql' && typeof settings.system === 'string' && isApp(settings.system))
  return isCounted ? { perDay: numberIn(settings.per_day), keptForOthers: saysDay(kind, settings) ? (numberIn(settings.kept_for_others) ?? KEPT_FOR_OTHERS) : null } : null
}
