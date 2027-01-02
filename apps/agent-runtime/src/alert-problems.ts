/** What is wrong with an alert, and its form alone cannot say (OBS-4): for the settings file, and for a page. */
import type { AlertRule, AlertWhen } from '@nexgile/agent-runtime/alerts'
import type { SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { ADDRESS_WORDS, webhookAddress } from '@nexgile/agent-runtime/programs'
import { type InsideRules, wayTo } from '@nexgile/agent-runtime/http'
import type { PlannedReport } from '@nexgile/agent-runtime/usage'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import type { AreaFeature } from './features.ts'
import type { Settings } from './settings.ts'

/** What an alert asks about is there only with this part. */
export const PART_OF_KIND: Partial<Record<AlertWhen['kind'], AreaFeature>> = { budget: 'budgets', score: 'quality', finding: 'quality', cost: 'usage', connection_away: 'connections', tries_over: 'schedules', calls_wrong: 'schedules', request_due: 'organization_rules', promise_due: 'organization_rules', danger_reported: 'organization_rules', came_back: 'organization_rules' }

/** What the form alone cannot say. `plain`: an address without encryption is taken too, on the machine of a developer. */
export function alertProblems({ when, tell }: AlertRule, features: readonly AreaFeature[], { plain }: { plain: boolean }): SettingProblem[] {
  const part = PART_OF_KIND[when.kind]
  return [
    ...(part === undefined || features.includes(part) ? [] : [{ path: ['when', 'kind'], message: `asks about a part that is off in this area. ${howToTurnOn([part])}` }]),
    ...addressProblems(tell, { plain }),
  ]
}

/** Of a budget that tells somebody when it is used up. */
export const tellProblems = ({ tell }: { tell?: unknown }, features: readonly AreaFeature[]): SettingProblem[] =>
  tell === undefined || features.includes('alerts') ? [] : [{ path: ['tell'], message: `needs a part that is off in this area. ${howToTurnOn(['alerts'])}` }]

/** Addresses that nothing is ever sent to, not even a test. */
export const addressProblems = (tell: AlertRule['tell'], { plain }: { plain: boolean }): SettingProblem[] =>
  tell.flatMap((way, place) => {
    if (way.by !== 'webhook') return []
    const url = webhookAddress(way.address, { plain })
    return typeof url === 'string' ? [{ path: ['tell', place, 'address'], message: ADDRESS_WORDS[url] }] : []
  })

/** The same of a report of the use that goes to a program by itself. */
export function problemsOfPlanned({ to }: Pick<PlannedReport, 'to'>, { plain }: { plain: boolean }): SettingProblem[] {
  const url = to.by === 'webhook' ? webhookAddress(to.address, { plain }) : null
  return typeof url === 'string' ? [{ path: ['to', 'address'], message: ADDRESS_WORDS[url] }] : []
}

/** On the machine of a developer, the programs that are called run on it too. */
const DEVELOPER_HOSTS = ['localhost', '127.0.0.1', '::1']
/** Hosts in the own network that may be called. */
export const hostsInside = ({ network, development }: Pick<Settings, 'network' | 'development'>): string[] => [...network.insideHosts, ...(development ? DEVELOPER_HOSTS : [])]

/** Why the Runtime never calls this address, or not with these settings. Null: it may. A name that nobody knows now may be known tomorrow. */
export async function closedPlace(address: string, settings: Pick<Settings, 'network' | 'development'>, more: Pick<InsideRules, 'lookup'> = {}): Promise<string | null> {
  const url = URL.parse(address)
  const way = url && (await wayTo(url, { insideHosts: hostsInside(settings), ...more }))
  if (!way || way.kind === 'open' || way.why === 'unknown') return null
  if (way.why === 'never') return 'leads to a place that the Runtime never calls'
  return `is in your own network. Whoever runs the installation allows that: network.insideHosts: [${url!.hostname}] in the settings of the Runtime`
}
