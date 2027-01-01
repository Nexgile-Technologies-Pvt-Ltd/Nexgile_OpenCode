/**
 * The made-up incidents (`infra/dev/fake-incidents`) in real workspaces (AUT-6, #2353): a repository for each story, its Grafana as a source, a Specs project with an address for its alarms, and an
 * agent that looks into them. Then the alarms come, and what each agent found out is compared with what is true.
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { AddIncidentAgentBody, Incident, Workspace } from '@nexgile/platform-client'
import { GRAFANA_TOKEN } from '../../../../infra/dev/fake-incidents/grafana.ts'
import { isTrueCause } from '../../../../infra/dev/fake-incidents/judge.ts'
import { publish } from '../../../../infra/dev/fake-incidents/repository.ts'
import type { Story } from '../../../../infra/dev/fake-incidents/stories.ts'
import { expect, type FakeGithubHelpers, type InstalledApp, type TestOrg } from './fixtures.ts'
import type { ConsoleGuard } from './guards.ts'
import { allowFakeOAuth, engineWorkspace, FAKE_OAUTH_HOST, openRpc } from './sources.ts'
import { REPO_ROOT } from './people.ts'
import { stack } from './stack.ts'
import { asOwner, createAndOpen, type ModelEndpoint } from './workspace.ts'

const MINUTE = 60_000
const IN_ONE = 4
const PORT = process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'
const INCIDENTS = `http://127.0.0.1:${PORT}/incidents`
/** The webhook of a channel of the made-up Slack. */
const HOOK = `https://hooks.slack.com/services/T0MADEUPTM/B0MADEUPBOT/${['general', 'made', 'up'].join('-')}`

export interface Told {
  story: Story
  run: string
  /** Its Grafana among the sources of the workspace. */
  slug: string
  agentId: string
  project: { id: string; key: string }
  address: string
  repository: { id: string; fullName: string }
}
export interface StoryWorld {
  org: TestOrg
  workspaces: Workspace[]
  installed: InstalledApp
  told: Told[]
  /** When the alarms of the stories come. */
  alarmAt: number
}

async function order(command: string, body: object): Promise<Record<string, unknown>> {
  const answer = await fetch(`${INCIDENTS}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the made-up incidents refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as Record<string, unknown>
}

/** Everything as a team has it before anything breaks. The workspaces run; `sleep` lets them sleep. */
export async function openStories(
  page: Page, org: TestOrg, deps: { fakeGithub: FakeGithubHelpers; model: ModelEndpoint; guard?: ConsoleGuard }, stories: readonly Story[], over: (story: Story) => Partial<AddIncidentAgentBody> = () => ({}),
): Promise<StoryWorld> {
  // the workspace, its sources and the agents are ready before that
  const alarmAt = Math.ceil((Date.now() + (stories.length > IN_ONE ? 4 : 3) * MINUTE) / MINUTE) * MINUTE
  const beganAt = (story: Story) => alarmAt - story.alarmAt * MINUTE
  await allowFakeOAuth(org)
  const installed = await deps.fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const gitRoot = join(REPO_ROOT, 'infra', '.data', 'git')
  const names = stories.map((story) => `shop-${story.id}`)
  for (const [n, story] of stories.entries()) {
    const form = new URLSearchParams({ owner: installed.account, name: names[n]!, description: '', visibility: 'private', grant: 'on' })
    await fetch(`${stack.fakeGithub}/new`, { method: 'POST', body: form, redirect: 'manual' })
    const repository = `${installed.account}/${names[n]!}`
    if (!existsSync(join(gitRoot, `${repository}.git`))) throw new Error(`the fake GitHub made no repository ${repository}`)
    await publish(story, beganAt(story), repository, { gitRoot, github: stack.fakeGithub })
  }
  const params = { orgId: org.id }
  const repositories = await asOwner(org, async (client) => {
    await client.call('repositories.sync', { params, body: {} })
    let found: Array<{ id: string; fullName: string }> = []
    const connected = async () => {
      found = (await client.call('repositories.list', { params, query: { limit: 100 } })).items
      return names.filter((name) => found.some(({ fullName }) => fullName === `${installed.account}/${name}`)).length
    }
    await expect.poll(connected, { timeout: 60_000, message: 'the repositories of the stories are connected' }).toBe(names.length)
    return names.map((name) => found.find(({ fullName }) => fullName === `${installed.account}/${name}`)!)
  })
  // a workspace holds five repositories
  const told: Told[] = []
  const workspaces: Workspace[] = []
  for (let from = 0; from < stories.length; from += IN_ONE) {
    const mine = stories.slice(from, from + IN_ONE)
    const { workspace } = await createAndOpen(page, org, deps, { name: from === 0 ? 'Night watch' : `Night watch ${from / IN_ONE + 1}`, repositoryIds: repositories.slice(from, from + IN_ONE).map(({ id }) => id) })
    workspaces.push(workspace)
    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    for (const [k, story] of mine.entries()) {
      const n = from + k
      const run = `${story.id}-${randomUUID().slice(0, 8)}`
      await order('begin', { run, story: story.id, beganAt: beganAt(story) })
      const { slug } = await rpc.call<{ slug: string }>('sources:create', engine, {
        name: `Grafana ${story.id}`, provider: 'grafana', type: 'mcp', mcp: { transport: 'http', url: `http://${FAKE_OAUTH_HOST}:${PORT}/incidents/${run}/mcp`, authType: 'bearer' },
      })
      await rpc.call('sources:saveCredentials', engine, slug, GRAFANA_TOKEN)
      const repository = { id: repositories[n]!.id, fullName: repositories[n]!.fullName }
      told.push(await asOwner(org, async (client) => {
        const once = { idempotencyKey: randomUUID() }
        const project = await client.call('specs.projects.create', { params, body: { name: `Shop ${story.id}`, key: `S${String.fromCharCode(65 + n)}`, visibility: 'organisation' } }, once)
        const { url } = await client.call('specs.feedbackAlarms.make', { params: { ...params, projectId: project.id }, body: { madeAt: null } })
        const agent = await client.call('incidents.agents.add', {
          params,
          body: {
            name: `Look into ${story.id}`, projectIds: [project.id], repositoryIds: [repository.id], workspaceId: workspace.id, sources: [slug], timeZone: 'UTC', budgetUsd: 3, tell: { to: 'webhook', address: HOOK }, ...over(story),
          },
        })
        return { story, run, slug, agentId: agent.id, project: { id: project.id, key: project.key }, address: url, repository }
      }))
    }
  }
  return { org, workspaces, installed, told, alarmAt }
}

export async function sleep({ org, workspaces }: Pick<StoryWorld, 'org' | 'workspaces'>): Promise<void> {
  await asOwner(org, (client) => Promise.all(workspaces.map(async ({ id }) => {
    const params = { orgId: org.id, workspaceId: id }
    await client.call('workspaces.stop', { params })
    await expect.poll(async () => (await client.call('workspaces.get', { params })).workspace.state, { timeout: 120_000, message: 'the workspace sleeps' }).toBe('stopped')
  })))
}

/** The alarm of a story, once more, or that it is over. */
export async function ring({ run, address }: Pick<Told, 'run' | 'address'>, status: 'firing' | 'resolved' = 'firing'): Promise<void> {
  const { alarm } = await order('alarm', { run, address, status })
  if (alarm !== 200) throw new Error(`the platform did not take the alarm: ${String(alarm)}`)
}
/** What the agent did at the made-up Grafana. */
export async function lookedAt({ run }: Pick<Told, 'run'>): Promise<{ calls: Array<{ tool: string; isWrite: boolean }>; writes: number }> {
  const answer = await fetch(`${INCIDENTS}/_dev/record?run=${run}`)
  return (await answer.json()) as { calls: Array<{ tool: string; isWrite: boolean }>; writes: number }
}

export interface Outcome {
  told: Told
  incident: Incident
  /** From the alarm to the first message that the channel took. */
  seconds: number
  isTrue: boolean
}
const isDone = ({ messages, report, state }: Incident): boolean => messages.some((one) => one.state !== 'waiting') && (report !== null || state === 'failed' || state === 'not_looked')

/** Rings all of them at once and waits until each has told the channel what it found out. */
export async function ringAll(world: StoryWorld, { minutes = 10, told = world.told }: { minutes?: number; told?: readonly Told[] } = {}): Promise<Outcome[]> {
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, world.alarmAt - Date.now())))
  const begun = Date.now()
  await Promise.all(told.map((one) => ring(one)))
  const done = new Map<string, Outcome>()
  const look = () => asOwner(world.org, async (client) => {
    const params = { orgId: world.org.id }
    for (const one of told.filter(({ run }) => !done.has(run))) {
      const [row] = (await client.call('incidents.list', { params, query: { project: one.project.id } })).items
      if (!row) continue
      const incident = await client.call('incidents.get', { params: { ...params, incidentId: row.id } })
      if (!isDone(incident)) continue
      done.set(one.run, { told: one, incident, seconds: Math.round((Date.now() - begun) / 1_000), isTrue: incident.report !== null && isTrueCause(one.story, incident.report) })
    }
    return done.size
  })
  await expect.poll(look, { timeout: minutes * MINUTE, intervals: [2_000], message: 'every agent told the channel what it found out' }).toBe(told.length)
  return told.map(({ run }) => done.get(run)!)
}

export const p95 = (numbers: readonly number[]): number => [...numbers].sort((a, b) => a - b)[Math.ceil(numbers.length * 0.95) - 1]!
/** One line for each story, for the record of the run. */
export const inWords = (outcomes: readonly Outcome[]): string =>
  outcomes.map(({ told, incident, seconds, isTrue }) => {
    const { report, state, why, spentUsd } = incident
    const causes = (report?.causes ?? []).slice(0, 2).map(({ what, change }) => `${change ? `${change.name} ` : ''}${what}`)
    return [told.story.id, isTrue ? 'true' : 'NOT TRUE', `${seconds} s`, spentUsd === null ? 'cost unknown' : `$${spentUsd.toFixed(4)}`, why ? `${state} (${why})` : state, causes.join(' | ') || report?.summary || ''].join('; ')
  }).join('\n')
