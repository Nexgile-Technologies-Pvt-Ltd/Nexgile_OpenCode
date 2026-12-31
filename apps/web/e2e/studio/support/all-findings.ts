/**
 * An organisation with several agents in real work, for the browser tests of the page over all of them (EVA-8): projects with an agent each, a Runtime in which their
 * releases work, what each one did and how judges marked it. Everything is made up.
 */
import { createHash } from 'node:crypto'
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { StudioLinkAgentDay } from '@nexgile/agent-spec/studio-link'
import type { WrongGroup } from '@nexgile/agent-spec/improve'
import type { StudioProject } from '@nexgile/platform-client'
import { platformScript, stackSetting } from '../../support/admin.ts'
import { platformClient } from '../../support/platform.ts'
import { AREA, DAY_MS, look } from './findings.ts'
import { ImproveRuntime } from './improve.ts'
import type { TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export interface Team {
  /** Of its package. */
  name: string
  /** Of its project. */
  title: string
  agents: ReadonlyArray<{ id: string; title: string }>
}
export type Placed = Team & { project: Pick<StudioProject, 'id'> }

const VERSION = '1.8.0'
const digestOf = (team: Team): string => createHash('sha256').update(team.name).digest('hex')
/** The smallest package with these agents. */
export const filesOf = ({ name, title, agents }: Team): TextFile[] => [
  { path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: ${name}\nversion: 0.1.0\ntitle: ${JSON.stringify(title)}\ndescription: Works for the shop.\nowner: role:lead\n` },
  ...agents.map((agent) => ({
    path: `agents/${agent.id}.yaml`, content: `id: ${agent.id}\ntitle: ${JSON.stringify(agent.title)}\ndescription: Works for the shop.\ninstructions: |\n  Say what stands in the form.\nmodel: main\nmode: read_only\n`,
  })),
]

/** Changes the stack's own database as its owner: `code` is a program with `sql` and `v`. For what only time or a second machine would bring. */
export const inDatabase = (code: string, v: object): Promise<string> => {
  const [, username, password] = /^postgres(?:ql)?:\/\/([^:@/]+):([^@/]+)@/.exec(stackSetting('TEST_DATABASE_URL') ?? '') ?? []
  return platformScript(['-e', `
    const v = ${JSON.stringify(v)}
    const db = new Bun.SQL(Object.assign(new URL(process.env.DATABASE_URL), { username: ${JSON.stringify(username)}, password: ${JSON.stringify(password)} }).href, { max: 1 })
    await db.begin(async (sql) => { await sql\`set local session_replication_role = replica\`; ${code} })
    await db.end()
  `])
}

/** The release that works in the area was made of the first version of its project, so Studio knows its agents. */
const released = (org: StudioOrg, teams: readonly Placed[]): Promise<string> => inDatabase(`
  for (const one of v.teams) await sql\`
    insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, asked_at, asked_words, reviewed_at, reviewed_words, statement, taken_back_at, taken_back_words, published_at, signed_with, file_digest, file_bytes)
    values (\${Bun.randomUUIDv7()}, \${v.org}, \${one.id}, 1, \${one.name}, \${v.version}, \${one.digest}, 'taken_back', now(), 'x', now(), 'x', 'x', now(), 'x', now(), gen_random_uuid(), \${'b'.repeat(64)}, 1)\`
`, { org: org.id, version: VERSION, teams: teams.map((team) => ({ id: team.project.id, name: team.name, digest: digestOf(team) })) })

/** Each team in a project of its own, and one Runtime in which all of them work. */
export async function working(request: APIRequestContext, org: StudioOrg, teams: readonly Team[], name = 'Finance machine'): Promise<{ runtime: ImproveRuntime; placed: Placed[] }> {
  const placed: Placed[] = []
  for (const team of teams) placed.push({ ...team, project: await platformClient(request).call('studio.projects.create', { params: { orgId: org.id }, body: { title: team.title, files: filesOf(team) } }) })
  await released(org, placed)
  const area = { id: AREA, isTest: false, open: 3, active: teams.map((team) => ({ package: team.name, version: VERSION, digest: digestOf(team) })) }
  const runtime = await ImproveRuntime.connect(request, org, name, { link: 14, areas: [area, { id: 'try-out', isTest: true, open: 0, active: [], improves: [AREA], models: [{ role: 'main', model: 'careful-1' }] }] } as never)
  return { runtime, placed }
}

/** What an agent did on each of these days, today last, and the mean mark of its judges. */
export const daysOf = (team: Pick<Team, 'name'>, agent: string, days: ReadonlyArray<{ runs: number; mark?: number; usd?: string }>): Array<Partial<StudioLinkAgentDay>> => days.map(({ runs, mark, usd = '0' }, at) => ({
  day: new Date(Date.now() - (days.length - 1 - at) * DAY_MS).toISOString().slice(0, 10), area: AREA, package: team.name, agent, runs, costUsd: usd, ...(mark !== undefined && { quality: { judged: runs, sum: String(Math.round(mark * runs * 100) / 100) } }),
}))
export async function tells(runtime: ImproveRuntime, days: Array<Partial<StudioLinkAgentDay>>): Promise<void> {
  for (let at = 0; at < days.length; at += 400) expect((await runtime.agents({ days: days.slice(at, at + 400) })).status).toBe(200)
}
/** A look that somebody asked for, and what it found in a project. */
export const found = (request: APIRequestContext, org: StudioOrg, team: Placed, runtime: ImproveRuntime, groups: readonly WrongGroup[]): ReturnType<typeof look> => look(request, org, team.project, runtime, groups)

export const allPath = (org: StudioOrg, query: Record<string, string> = {}, page: '' | '/all' | '/report' | '/messages' | '/audit' = ''): string => `/o/${org.slug}/studio/findings${page}${Object.keys(query).length > 0 ? `?${new URLSearchParams(query)}` : ''}`
export const isThere = (page: Page): Promise<void> => expect(page.locator('[data-findings-of-all][data-ready]')).toBeVisible()
export const lines = (page: Page): Locator => page.locator('[data-agent]')
export const line = (page: Page, name: string): Locator => lines(page).filter({ has: page.getByRole('link', { name, exact: true }) })
export const cell = (of: Locator, name: string): Locator => of.locator(`[data-cell="${name}"]`)
export const box = (page: Page, name: 'worst' | 'told' | 'months'): Locator => page.locator(`[data-findings-card="${name}"]`)
/** Chooses a value of a filter, as a person does with the mouse. */
export async function filterBy(page: Page, name: string, choice: string): Promise<void> {
  const filter = page.locator(`[data-registry-filter="${name}"]`)
  await filter.getByRole('button').click()
  await filter.locator(`[data-choice="${choice}"]`).click()
}
