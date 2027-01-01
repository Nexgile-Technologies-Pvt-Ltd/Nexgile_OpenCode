/**
 * All seven ways in which work starts from outside (docs/cloud/threads-from-outside.md), open for one person of an organisation: the API, another AI tool, Slack,
 * Teams, Jira, Linear, and a comment in a pull request. Each is the made-up service of the stack, connected on the pages where there is no shorter way.
 */
import { randomUUID } from 'node:crypto'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CoworkThread } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { setFlag } from '../../support/admin.ts'
import { setChatPrograms } from '../../support/chat-programs.ts'
import { turnDoors } from '../../support/door.ts'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { signedInRequestContext } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { linkMyGithub, letPeopleWriteAsThemselves } from '../../support/pull-requests.ts'
import { connectSlack, linkSlackAccount, slack, SLACK_BOT } from '../../support/slack.ts'
import { stack } from '../../support/stack.ts'
import { connectTeams, linkTeamsAccount, teams } from '../../support/teams.ts'
import { copiedIssues, order as inLinear, ownLinear, sessionsOf } from './own-issues.ts'
import { connected, copied, inStep, order as inJira, ownJira, ticketOf } from './own-jira.ts'
import { addProjectMember, clientOf, createProject, expect, type SpecsTeam } from './specs-fixtures.ts'

const SWITCHES = ['cloud.ticket_agents', 'cloud.comment_commands', 'cloud.person_commits'] as const
const CHANNEL = 'shop'
const [TEAM, ROOM] = ['Web shop', 'Shop']

/** What was asked through one way. */
export interface AskedOutside {
  /** All that the other side shows of it, and where its links lead. */
  says(): Promise<string>
}
export interface WayIn {
  name: 'the API' | 'another AI tool' | 'Slack' | 'Teams' | 'Jira' | 'Linear' | 'a comment'
  door: CoworkThread['door']
  asks(task: string): Promise<AskedOutside>
}

export interface SevenDoors {
  ways: WayIn[]
  /** The pull request of a colleague in which the comments are written. */
  pull: number
  close(): Promise<void>
}

/** Every switch of the doors, on or off for the organisation. */
export async function turnAllDoors(team: SpecsTeam, on: boolean): Promise<void> {
  for (const flag of SWITCHES) await setFlag(flag, ...(on ? ['--enabled', 'true', '--allow-org', team.orgSlug] : ['--remove-allow-org', team.orgSlug]))
  await setChatPrograms(team.owner.request, team.org, on)
  await turnDoors(team.org, on)
}

/** Opens all of them for `email`, who is in the team with a page of their own, and may work in a workspace with the repository. */
export async function sevenDoors(team: SpecsTeam, email: 'editor@acme.test', repository: { id: string; fullName: string }, fakeGithub: FakeGithubHelpers): Promise<SevenDoors> {
  const { org, orgId, owner } = team
  const person = team.people[email]!
  const login = 'acme-editor'
  await turnAllDoors(team, true)

  // ── the API and another tool: a token of the person ──
  const { request } = await signedInRequestContext(email)
  const { token } = await platformClient(request).call('me.apiTokens.create', { params: { orgId }, body: { name: 'build', scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })
  await request.dispose()
  const api = async <T>(method: string, path: string, body?: object): Promise<T> => {
    const answer = await fetch(`${stack.web}/api/v1/orgs/${orgId}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(body ? { 'idempotency-key': randomUUID() } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const said = (await answer.json()) as T
    if (!answer.ok) throw new Error(`the API answers ${answer.status}: ${JSON.stringify(said)}`)
    return said
  }
  const tool = new McpClient({ name: 'desk-assistant', version: '1.0.0' })
  await tool.connect(new StreamableHTTPClientTransport(new URL(`${stack.web}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  const call = async (name: string, input: object) => {
    const answer = (await tool.callTool({ name, arguments: input as Record<string, unknown> })) as { isError?: boolean; structuredContent?: { thread?: { id: string } }; content: Array<{ text: string }> }
    if (answer.isError) throw new Error(answer.content[0]!.text)
    return { text: answer.content[0]!.text, thread: answer.structuredContent?.thread }
  }

  // ── the chat programs: an administrator connects them on the page, and the person their account ──
  await slack.reset()
  await connectSlack(owner.page, org)
  await slack.does('channel', { name: CHANNEL, people: ['eddie', 'olivia'] })
  await slack.does('invite', { person: 'olivia', channel: CHANNEL })
  await slack.does('say', { person: 'eddie', text: 'link' })
  const inSlack = async () => (await slack.state()).channels.find((one) => one.type === 'im')?.members.find((one) => one !== SLACK_BOT)
  await expect.poll(inSlack).toBeTruthy()
  await linkSlackAccount(person.page, 'eddie', (await inSlack())!)
  await connectTeams(owner.page, org)
  const room = `${TEAM}/${ROOM}`
  await teams.does('team', { name: TEAM, owner: 'adam', channels: [ROOM] })
  await teams.does('join', { person: 'eddie', in: room })
  await teams.does('install', { person: 'adam', in: room })
  await teams.waitFor(room, null, 'Hello.')
  await teams.does('say', { person: 'eddie', text: 'link' })
  await linkTeamsAccount(person.page, 'eddie')

  // ── the trackers: a project of Specs with the repository, in which the person is an editor ──
  const client = clientOf(team)
  const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, projectId, email, 'editor')
  await client.call('specs.repositories.connect', { params: { orgId, projectId }, body: { gitRepositoryId: repository.id } })
  const mayBeGiven = async (trackerId: string, name: string) => {
    const params = { orgId, trackerId }
    const { sync } = await client.call('specs.trackerSync.get', { params })
    await client.call('specs.trackerSync.update', { params, body: { people: [{ accountId: sync.people.find((one) => one.name?.toLowerCase().includes(name))!.accountId, userId: person.userId }] } })
    const { item } = await client.call('ticketStarts.read', { params })
    expect((await client.call('ticketStarts.update', { params, body: { assigned: true, mentioned: true, version: item.version } })).item).toMatchObject({ missing: null, assigned: true })
  }
  const jira = await ownJira(0)
  const eddie = { name: 'Eddie Editor', email: `eddie-${jira.key.toLowerCase()}@fabrikam.test` }
  const agent = { name: jira.writer.split('@')[0]!, email: jira.writer }
  const ticket = async (title: string, more: object = {}) => (await inJira<{ key: string }>('ticket', { product: 'cloud', project: jira.key, title, type: 'Story', by: eddie, ...more })).key
  await ticket('His already', { assignee: eddie })
  const ofJira = await copied(team, projectId, await connected(team, jira), jira, 1)
  await inStep(team, ofJira, jira)
  await mayBeGiven(ofJira, 'eddie')
  const linear = await ownLinear()
  const issue = async (title: string, more: object = {}) => (await inLinear<{ issue: string }>('linearissue', { team: linear.place, title, by: 'eddie', ...more })).issue
  await issue('His already', { assignee: 'eddie' })
  const ofLinear = await copiedIssues(team, projectId, linear, 1)
  const params = { orgId, trackerId: ofLinear }
  const { clientId, secret } = linear.entered as { clientId: string; secret: string }
  await client.call('specs.trackerSync.update', { params, body: { on: true } })
  await client.call('specs.trackerSending.start', { params, body: { credential: { clientId, secret } } })
  const { sync } = await client.call('specs.trackerSync.makeWebhook', { params, body: { by: 'person' } })
  await client.call('specs.trackerSync.makeWebhook', { params, body: { by: 'person', secret: await linear.hook({ url: sync.webhook!.url!, secret: '' }) } })
  await mayBeGiven(ofLinear, 'eddie')

  // ── a comment: the person's account at the host, which may push, and the pull request of a colleague ──
  await letPeopleWriteAsThemselves(org, owner.request)
  await fakeGithub.setCollaboratorRole(repository.fullName, login, 'write')
  await linkMyGithub(person.page, org, login)
  const pull = await fakeGithub.openPullRequest(repository.fullName, { title: 'Round once', head: 'round-once', files: { 'rounding.txt': 'once\n' }, author: 'acme-owner' })
  const ofBot = async () => [...(await fakeGithub.issueComments(repository.fullName, pull)), ...(await fakeGithub.reviewComments(repository.fullName, pull))].filter((one) => one.user?.login?.endsWith('[bot]')).map((one) => one.body)

  const ways: WayIn[] = [
    { name: 'the API', door: 'api', async asks(task) {
      const { id } = await api<CoworkThread>('POST', '/threads', { repository: repository.fullName, task })
      return { says: async () => JSON.stringify(await api('GET', `/threads/${id}`)) }
    } },
    { name: 'another AI tool', door: 'mcp', async asks(task) {
      const { thread } = await call('start_code_thread', { repository: repository.fullName, task })
      return { says: async () => (await call('get_code_thread', { thread: thread!.id })).text }
    } },
    { name: 'Slack', door: 'slack', async asks(task) {
      const { ts } = await slack.does('say', { person: 'eddie', channel: CHANNEL, text: task })
      return { says: async () => (await slack.under(CHANNEL, ts)).map((one) => [one.text, ...one.buttons.map((button) => button.link)].join('\n')).join('\n\n') }
    } },
    { name: 'Teams', door: 'teams', async asks(task) {
      const { id } = await teams.does('say', { person: 'eddie', in: room, text: task })
      return { says: async () => (await teams.messages(room)).filter((one) => one.from === 'bot' && one.root === id).map((one) => [one.text, ...one.buttons.map((button) => button.link)].join('\n')).join('\n\n') }
    } },
    { name: 'Jira', door: 'ticket', async asks(task) {
      const key = await ticket(task)
      await inJira('ticket', { product: 'cloud', key, assignee: agent, by: eddie })
      return { says: async () => { const { comments, written } = await ticketOf(key); return [...comments, ...written.flatMap((one) => JSON.stringify(one.adf).match(/https?:[^"]+/g) ?? [])].join('\n') } }
    } },
    { name: 'Linear', door: 'ticket', async asks(task) {
      const key = await issue(task)
      await expect(async () => void (await inLinear('linearissue', { issue: key, agent: 'acme-agents', by: 'eddie' }))).toPass({ timeout: 60_000 })
      return { says: async () => (await sessionsOf(key)).map((one) => [one.status, ...one.activities.map((said) => said.body), ...one.links.map((link) => `${link.label}: ${link.url}`)].join('\n')).join('\n\n') }
    } },
    { name: 'a comment', door: 'comment', async asks(task) {
      const before = (await ofBot()).length
      await fakeGithub.changePullRequest(repository.fullName, pull, 'comment', { body: `/nexgile ${task}`, login })
      return { says: async () => (await ofBot()).slice(before).join('\n\n') }
    } },
  ]
  return { ways, pull, close: async () => { await tool.close(); await turnAllDoors(team, false) } }
}
