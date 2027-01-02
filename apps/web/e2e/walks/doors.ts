/**
 * The doors of the long walk from outside to a merged pull request (LST-1): a channel of Slack, a ticket of Jira and a program with a token. Each one is set up
 * once for its organisation, as its people do it, and then used only from outside: somebody asks for work, reads what comes back, and writes again.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { CoworkThread } from '@nexgile/platform-client'
import { connected, copied, inStep, order, ownJira, ticketOf } from '../specs/support/own-jira.ts'
import { createProject, type SpecsTeam } from '../specs/support/specs-fixtures.ts'
import { setFlag } from '../support/admin.ts'
import { setChatPrograms } from '../support/chat-programs.ts'
import { expect, type TestOrg } from '../support/fixtures.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { connectSlack, linkSlackAccount, slack, SLACK_BOT } from '../support/slack.ts'
import { stack } from '../support/stack.ts'

export const DOOR_NAMES = ['Slack', 'Jira', 'API'] as const
export type DoorName = (typeof DOOR_NAMES)[number]

/** Who asks. In the made-up Slack they are `mia`. */
export interface Asker {
  email: string
  userId: string
  /** Their own browser. */
  page: Page
}

export interface Door {
  name: DoorName
  /** The task that made it, and what somebody does there, as the page of the walk says it. */
  task: string
  first: string
  /** Somebody asks for work; what it is known by there. */
  ask(title: string, words: string): Promise<string>
  /** They write once more. */
  write(asked: string, words: string): Promise<void>
  /** Waits until what stands there has these words. */
  says(asked: string, words: RegExp): Promise<void>
  /** Somebody asks who may not; what they are told. */
  refused(words: string): Promise<string>
  close(): Promise<void>
}

/** A door of the developers' stack, at which somebody can also read everything that came back. */
export interface OpenDoor extends Door {
  answers(asked: string): Promise<string[]>
}

export interface Place {
  org: TestOrg
  /** The owner's page. */
  page: Page
  asker: Asker
  repository: { id: string; fullName: string }
}

const LONG = 240_000
const CHANNEL = 'shop-bugs'

/** One made-up Slack serves the whole stack, so one walk at a time has it. */
async function slackDoor({ org, page, asker }: Place): Promise<OpenDoor> {
  await slack.reset()
  await setChatPrograms(page.request, org, true)
  await connectSlack(page, org)
  await slack.does('channel', { name: CHANNEL, people: ['mia', 'eddie', 'olivia'] })
  await slack.does('invite', { person: 'olivia', channel: CHANNEL })
  await slack.does('say', { person: 'mia', text: 'link' })
  const mia = (await slack.state()).channels.find(one => one.type === 'im')!.members.find(one => one !== SLACK_BOT)!
  await linkSlackAccount(asker.page, 'mia', mia)
  return {
    name: 'Slack', task: 'DOR-5', first: 'A message in the channel',
    ask: async (title, words) => (await slack.does('say', { person: 'mia', channel: CHANNEL, text: `${title}. ${words}` })).ts,
    write: async (asked, words) => { await slack.does('say', { person: 'mia', channel: CHANNEL, text: words, thread_ts: asked }) },
    says: async (asked, words) => { await slack.waitFor(CHANNEL, asked, words, LONG) },
    answers: async asked => (await slack.under(CHANNEL, asked)).map(({ text }) => text),
    refused: async (words) => {
      // somebody whose account nobody knows
      const { ts } = await slack.does('say', { person: 'eddie', channel: CHANNEL, text: words })
      return (await slack.waitFor(CHANNEL, ts, 'Connect your account first')).text
    },
    close: async () => { await setChatPrograms(page.request, org, false) },
  }
}

const TICKETS = 'cloud.ticket_agents'

async function jiraDoor({ org, page, asker, repository }: Place): Promise<OpenDoor> {
  await setFlag(TICKETS, '--enabled', 'true', '--allow-org', org.slug)
  const client = platformClient(page.request)
  const team = { org, orgId: org.id, orgSlug: org.slug, owner: { page }, people: {} } as unknown as SpecsTeam
  const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP', visibility: 'organisation' })
  // work items get somebody who works in the project
  await client.call('specs.members.put', { params: { orgId: org.id, projectId, userId: asker.userId }, body: { role: 'editor' } })
  await client.call('specs.repositories.connect', { params: { orgId: org.id, projectId }, body: { gitRepositoryId: repository.id } })
  const jira = await ownJira(0)
  const tag = jira.key.toLowerCase()
  const [eddie, stranger] = [{ name: 'Eddie Editor', email: `eddie-${tag}@fabrikam.test` }, { name: 'A Stranger', email: `stranger-${tag}@elsewhere.test` }]
  const agent = { name: jira.writer.split('@')[0]!, email: jira.writer }
  const add = async (title: string, more: Record<string, unknown> = {}) =>
    (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, title, type: 'Story', by: eddie, ...more })).key
  await add('Theirs already', { assignee: eddie })
  const change = (key: string, body: Record<string, unknown>) => order('ticket', { product: 'cloud', key, ...body })
  const trackerId = await copied(team, projectId, await connected(team, jira), jira, 1)
  const params = { orgId: org.id, trackerId }
  await inStep(team, trackerId, jira)
  const { sync } = await client.call('specs.trackerSync.get', { params })
  await client.call('specs.trackerSync.update', { params, body: { people: [{ accountId: sync.people.find(one => one.name === eddie.name)!.accountId, userId: asker.userId }] } })
  const { item } = await client.call('ticketStarts.read', { params })
  const { item: on } = await client.call('ticketStarts.update', { params, body: { assigned: true, mentioned: true, version: item.version } })
  expect([on.missing, on.assigned, on.mentioned]).toEqual([null, true, true])
  const says = async (key: string, words: RegExp) =>
    expect.poll(async () => (await ticketOf(key)).comments, { timeout: LONG, message: `the ticket says ${String(words)}` }).toEqual(expect.arrayContaining([expect.stringMatching(words)]))
  return {
    name: 'Jira', task: 'DOR-7', first: 'A ticket is given to the agent',
    ask: async (title, words) => {
      const key = await add(title, { text: words })
      await change(key, { assignee: agent, by: eddie })
      return key
    },
    write: async (key, words) => { await change(key, { comment: words, by: eddie }) },
    says,
    answers: async key => (await ticketOf(key)).comments,
    refused: async (words) => {
      const key = await add('Somebody asks', { text: words, by: stranger })
      await change(key, { assignee: agent, by: stranger })
      await says(key, /cannot take work from you/)
      return (await ticketOf(key)).comments.at(-1)!
    },
    close: async () => { await setFlag(TICKETS, '--remove-allow-org', org.slug) },
  }
}

async function apiDoor({ org, asker, repository }: Place): Promise<OpenDoor> {
  const tokenOf = async (email: string) => {
    const { request } = await signedInRequestContext(email)
    try {
      return (await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'build', scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })).token
    } finally {
      await request.dispose()
    }
  }
  const call = async <T = CoworkThread>(token: string, method: string, path: string, body?: object): Promise<{ status: number; body: T & { error?: { code: string; message: string } } }> => {
    const answer = await fetch(`${stack.web}/api/v1/orgs/${org.id}${path}`, {
      method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: answer.status, body: await answer.json() }
  }
  const token = await tokenOf(asker.email)
  const good = async <T = CoworkThread>(...asked: [string, string, object?]): Promise<T> => {
    const { status, body } = await call<T>(token, ...asked)
    if (status >= 300) throw new Error(`${asked[0]} ${asked[1]} was answered with ${status}: ${JSON.stringify(body)}`)
    return body
  }
  return {
    name: 'API', task: 'DOR-2', first: 'A call to the API',
    ask: async (title, words) => (await good('POST', '/threads', { repository: repository.fullName, title, task: words })).id,
    write: async (id, words) => { await good('POST', `/threads/${id}/messages`, { text: words }) },
    says: async (id, words) =>
      expect.poll(async () => JSON.stringify(await good('GET', `/threads/${id}`)), { timeout: LONG, message: `the API says ${String(words)}` }).toMatch(words),
    answers: async id => [(await good('GET', `/threads/${id}`)).report ?? ''],
    refused: async (words) => {
      const { status, body } = await call(await tokenOf('viewer@acme.test'), 'POST', '/threads', { repository: repository.fullName, task: words })
      expect(status).toBeGreaterThanOrEqual(400)
      return body.error!.message
    },
    close: async () => {},
  }
}

export const openDoor = (name: DoorName, place: Place): Promise<OpenDoor> => ({ Slack: slackDoor, Jira: jiraDoor, API: apiDoor })[name](place)
