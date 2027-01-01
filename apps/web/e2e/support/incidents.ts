/**
 * Alerts and incidents (AUT-6) for the browser tests: a Specs project whose alarms come in, an agent that hears them, and incidents that stand in the database as the platform writes them, so that
 * every state can be looked at without a thread. The whole way with threads in containers is `cowork-incidents-stories.e2e.ts`.
 */
import { randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import type { AddIncidentAgentBody, IncidentAgent, IncidentReport } from '@nexgile/platform-client'
import { literal, systemSql } from '../specs/support/chat-turns.ts'
import { setFlag } from './admin.ts'
import { connectRepositories } from './code-findings.ts'
import { expect, type TestOrg } from './fixtures.ts'
import { madeUpWorkspaces } from './made-up-workspaces.ts'
import { platformClient } from './platform.ts'

const FLAGS = ['cloud.incident_agent', 'cloud.start_outside'] as const
/** Turns the page on or off for the organisation, and waits until the platform has heard it. */
export async function setIncidents(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>, on: boolean): Promise<void> {
  await setFlag('cloud.incident_agent', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await setFlag('cloud.start_outside', ...(on ? ['--enabled', 'true', '--allow-org', org.slug] : ['--deny-org', org.slug]))
  await expect.poll(async () => { const { flags } = await platformClient(request).call('flags.org', { params: { orgId: org.id } }); return FLAGS.map((flag) => flags[flag]) }, { timeout: 30_000 }).toEqual([on, on])
}

export interface IncidentWorld {
  org: TestOrg
  project: { id: string; key: string; name: string }
  /** Where a monitoring sends its alarms: with a secret in it. */
  address: string
  repositories: Array<{ id: string; fullName: string }>
  workspace: { id: string; name: string }
}
export async function incidentWorld(request: APIRequestContext, org: TestOrg, names: readonly string[] = ['shop']): Promise<IncidentWorld> {
  const client = platformClient(request)
  const params = { orgId: org.id }
  const { workspace, ids } = await connectRepositories(request, org, names)
  const project = await client.call('specs.projects.create', { params, body: { name: 'Web shop', key: 'SHOP', visibility: 'organisation' } }, { idempotencyKey: randomUUID() })
  const { url } = await client.call('specs.feedbackAlarms.make', { params: { ...params, projectId: project.id }, body: { madeAt: null } })
  const [made] = await madeUpWorkspaces(org, org.owner.userId, ['Night watch'])
  await systemSql(ids.map((id, n) => `insert into workspace_repositories (workspace_id, org_id, repository_id, position) values ('${made!.id}', '${org.id}', '${id}', ${n})`))
  return { org, project: { id: project.id, key: project.key, name: project.name }, address: url, repositories: names.map((name, n) => ({ id: ids[n]!, fullName: `${workspace}/${name}` })), workspace: made! }
}
export const agentOf = (request: APIRequestContext, world: IncidentWorld, over: Partial<AddIncidentAgentBody> = {}): Promise<IncidentAgent> =>
  platformClient(request).call('incidents.agents.add', {
    params: { orgId: world.org.id },
    body: { name: 'Look into alerts', projectIds: [world.project.id], repositoryIds: [world.repositories[0]!.id], workspaceId: world.workspace.id, tell: { to: 'nobody' }, timeZone: 'Europe/Berlin', ...over },
  })

const MINUTE = 60_000
export interface MadeUpIncident {
  title: string
  service?: string
  environment?: string
  /** How many minutes ago it began. */
  ago?: number
  state?: string
  why?: string
  isOver?: boolean
  isStorm?: boolean
  times?: number
  report?: IncidentReport
  repair?: { state: string; number?: number; url?: string; why?: string }
  events?: Array<{ kind: string; at: number; data?: object; by?: string }>
  messages?: Array<{ kind: string; at: number; text: string; links?: Array<{ label: string; url: string }>; state?: string; problem?: string }>
}
/** The addresses of the pages, in the order of the incidents. Times in minutes are counted from the beginning of each. */
export async function madeUpIncidents(world: Pick<IncidentWorld, 'org'> & { project: Pick<IncidentWorld['project'], 'id'>; repositories: ReadonlyArray<{ id: string }> }, agentId: string | null, incidents: readonly MadeUpIncident[], first = 1): Promise<string[]> {
  const org_id = world.org.id
  const rows: Record<'incidents' | 'incident_events' | 'incident_messages', object[]> = { incidents: [], incident_events: [], incident_messages: [] }
  const ids = incidents.map((one, n) => {
    const id = randomUUID()
    const began = Date.now() - (one.ago ?? 60) * MINUTE
    const at = (minutes: number) => new Date(began + minutes * MINUTE).toISOString()
    const { report, repair } = one
    rows.incidents.push({
      org_id, id, number: first + n, agent_id: agentId, project_id: world.project.id, title: one.title, service: one.service ?? 'checkout', environment: one.environment ?? 'production', severity: 'critical', tool: 'grafana',
      is_storm: one.isStorm ?? false, repository_ids: [world.repositories[0]!.id], state: one.state ?? 'reported', why: one.why ?? null, began_at: at(0), first_alarm_at: at(3), last_alarm_at: at(3), over_at: one.isOver ? at(20) : null, round: 1,
      begun_at: at(3), report: report ?? null, report_at: report ? at(7) : null, reports: report ? 1 : 0, says: 0, repair_state: repair?.state ?? null, repair_why: repair?.why ?? null, repair_round: repair ? 1 : 0,
      repair_number: repair?.number ?? null, repair_url: repair?.url ?? null, draft_version: 0, version: 1, created_at: at(3), changed_at: at(7),
    })
    const events = one.events ?? [{ kind: 'alarm', at: 3, data: { text: one.title, source: 'Grafana', n: one.times ?? 1 } }, ...(report ? [{ kind: 'report', at: 7 }] : [])]
    for (const { kind, at: minutes, data, by } of events) rows.incident_events.push({ org_id, id: randomUUID(), incident_id: id, at: at(minutes), kind, data: data ?? {}, is_news: false, by_user: by ?? null })
    for (const [m, message] of (one.messages ?? []).entries()) {
      rows.incident_messages.push({ org_id, id: randomUUID(), incident_id: id, kind: message.kind, n: m + 1, place: '#incidents', content: { text: message.text, links: message.links ?? [] }, state: message.state ?? 'sent', problem: message.problem ?? null, tries: 1, wanted_at: at(message.at), sent_at: at(message.at) })
    }
    return id
  })
  // a command line of the machine takes 128 kB, so many rows go in parts
  const PART = 40
  for (const [table, list] of Object.entries(rows)) for (let from = 0; from < list.length; from += PART) {
    await systemSql([`insert into ${table} select * from jsonb_populate_recordset(null::${table}, ${literal(JSON.stringify(list.slice(from, from + PART)))}::jsonb)`])
  }
  return ids
}

const GRAFANA = 'https://grafana.example'
/** An alarm of Grafana that reached Specs `times` times. Ring it before there is an agent, or a thread looks into it. The id of the item. */
export async function alarmInSpecs(request: APIRequestContext, world: IncidentWorld, summary: string, times: number): Promise<string> {
  const labels = { alertname: 'CheckoutErrors', service: 'checkout', severity: 'critical' }
  const data = { receiver: 'specs', status: 'firing', groupKey: '{}', orgId: 1, commonLabels: labels, externalURL: GRAFANA, alerts: [{ status: 'firing', labels, annotations: { summary }, startsAt: new Date().toISOString(), dashboardURL: `${GRAFANA}/d/checkout`, fingerprint: 'c0ffee' }] }
  const answer = await request.post(world.address, { data, headers: { 'user-agent': 'Grafana' } })
  if (!answer.ok()) throw new Error(`the alarm was not taken: ${answer.status()} ${await answer.text()}`)
  const { items } = await platformClient(request).call('specs.feedback.list', { params: { orgId: world.org.id, projectId: world.project.id }, query: {} })
  await systemSql([`update feedback_items set times = ${times} where id = '${items[0]!.id}'`])
  return items[0]!.id
}
export const belongsTo = (world: IncidentWorld, incidentId: string, itemId: string): Promise<string> =>
  systemSql([`insert into incident_alarms (org_id, item_id, incident_id, added_at, seen_times, seen_state, seen_began_at) values ('${world.org.id}', '${itemId}', '${incidentId}', now(), 1, 'firing', now())`])

const at = (ago: number) => new Date(Date.now() - ago * MINUTE).toISOString()
/** The report of the drawing of #2353, with pages of the repository that is connected. */
export const reportOf = (world: IncidentWorld, over: Partial<IncidentReport> = {}): IncidentReport => {
  const change = { name: '#209 "Keep vouchers in Redis"', url: `https://bitbucket.org/${world.repositories[0]!.fullName}/pull-requests/209` }
  return {
    title: 'Checkout answers 500 since 3:02', since: at(60), found: true, summary: 'Pull request #209 opens a connection for each request. The first error came four minutes after it went live.', effect: '34 % of the orders fail.',
    causes: [
      { what: '#209 opens a connection for each request', kind: 'code', change: { ...change, at: at(64) }, speaksFor: [{ text: 'Redis: 10,000 of 10,000 connections', source: { name: 'graph', url: `${GRAFANA}/d/redis` } }, { text: 'Error "max number of clients"', source: { name: 'log', url: `${GRAFANA}/explore?checkout` } }], speaksAgainst: [] },
      { what: 'The payment provider is slow', kind: 'outside', speaksFor: [{ text: 'Two time-outs', source: { name: 'log', url: `${GRAFANA}/explore?checkout` } }], speaksAgainst: [{ text: 'Their status page is green, other calls are fast', source: { name: 'status page' } }] },
    ],
    doNow: 'Take #209 back, or raise the limit of Redis.', repair: 'Use one connection for all requests.', notLooked: [], later: ['Watch the number of connections'],
    times: [{ at: at(64), text: '#209 went live', source: { name: 'deployment 8812' } }, { at: at(60), text: 'First "max number of clients"', source: { name: 'log of checkout', url: `${GRAFANA}/explore?checkout` } }],
    ...over,
  }
}
