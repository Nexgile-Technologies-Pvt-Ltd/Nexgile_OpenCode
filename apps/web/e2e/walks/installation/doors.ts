/**
 * The three doors of the long walk (../story.ts) in an installation for one customer, whose company lets nobody in from outside: Slack over the line that the platform opens by itself, the company's own
 * Jira, and a program of the company with a token. The made-up Slack and the made-up Jira stand behind their names in the closed network (infra/single-customer/walk/wall.ts), and the walk tells them what
 * their people do.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { isPlatformApiError } from '@nexgile/platform-client'
import { DEV_SLACK_APP } from '../../../../../infra/dev/fake-apps/slack.ts'
import { COMPANY, MESSAGES_PORT, MORE_PEOPLE, OUTSIDE, PEOPLE_PORTS } from '../../../../../infra/single-customer/walk/names.ts'
import { WALL } from '../../../../../infra/single-customer/walk/network.ts'
import { MADE_UP_CHATS } from '../../support/made-up-chats.ts'
import { en } from '../../support/session-checks.ts'
import { linkSlackAccount, slack, SLACK_BOT } from '../../support/slack.ts'
import type { Door, DoorName } from '../doors.ts'
import { client, withToken } from './people.ts'

export interface Company {
  slug: string
  orgId: string
  /** The owner's page. */
  page: Page
  asker: { page: Page; userId: string }
  /** Somebody who may look at everything and start nothing. */
  reader: Page
  repository: { id: string; fullName: string }
}

/** The names that the doors need, beside those of the installation itself. */
export const DOOR_HOSTS = [COMPANY.jira, ...Object.values(OUTSIDE)]
const LONG = 240_000
const CHANNEL = 'shop-bugs'

const SLACK: Door = {
  name: 'Slack', task: 'DOR-5', first: 'A message in the channel, over the line that the platform opened itself',
  ask: async (title, words) => (await slack.does('say', { person: 'mia', channel: CHANNEL, text: `${title}. ${words}` })).ts,
  write: async (asked, words) => { await slack.does('say', { person: 'mia', channel: CHANNEL, text: words, thread_ts: asked }) },
  says: async (asked, words) => { await slack.waitFor(CHANNEL, asked, words, LONG) },
  refused: async (words) => {
    const { ts } = await slack.does('say', { person: 'eddie', channel: CHANNEL, text: words })
    return (await slack.waitFor(CHANNEL, ts, 'Connect your account first')).text
  },
  close: async () => {},
}
/** The app is made in Slack from the file of the page, let in there, and connected with its two values; then a channel gets its repository. */
async function slackDoor({ page, slug, asker, repository }: Company): Promise<Door> {
  await page.goto(`/o/${slug}/settings/chat-programs`)
  await page.locator('[data-chat-connect]').click()
  const form = page.getByRole('dialog')
  await form.locator('[data-choice="way:line"]').check()
  // Slack's own pages are not looked at: nobody of the walk comes to them from the closed network
  const make = form.locator('[data-chat-make]')
  await expect(make).toHaveAttribute('href', /^https:\/\/api\.slack\.com\/apps\?.*socket_mode_enabled%22%3Atrue/)
  await slack.does('file', { manifest: JSON.parse(new URL((await make.getAttribute('href'))!).searchParams.get('manifest_json')!) })
  expect((await fetch(`${MADE_UP_CHATS}/api.slack.com/apps/${DEV_SLACK_APP.appId}/install`, { method: 'POST', body: new URLSearchParams(), redirect: 'manual' })).status).toBe(303)
  await form.locator('[data-chat-field="botToken"]').fill(DEV_SLACK_APP.botToken)
  await form.locator('[data-chat-field="appToken"]').fill(DEV_SLACK_APP.appToken)
  await form.locator('[data-chat-connect-now]').click()
  await expect(form).toBeHidden({ timeout: 30_000 })
  await expect(page.locator('[data-chat-program]')).toHaveAttribute('data-state', 'works')
  await slack.does('channel', { name: CHANNEL, people: ['mia', 'eddie', 'olivia'] })
  await slack.does('invite', { person: 'olivia', channel: CHANNEL })
  const row = page.getByRole('table', { name: en('web.chatPrograms.rooms.title') }).getByRole('row').filter({ hasText: CHANNEL })
  await expect(async () => {
    await page.reload()
    await expect(row).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 90_000 })
  await row.locator('[data-chat-change]').click()
  const change = page.getByRole('dialog')
  await change.locator('select').first().selectOption({ label: repository.fullName })
  await change.locator('[data-chat-save]').click()
  await expect(change).toHaveCount(0)
  await expect(row).toContainText(repository.fullName)

  await slack.does('say', { person: 'mia', text: 'link' })
  const mia = (await slack.state()).channels.find((one) => one.type === 'im')!.members.find((one) => one !== SLACK_BOT)!
  await linkSlackAccount(asker.page, 'mia', mia)
  return SLACK
}

/** Orders something of the company's Jira: by its own name, whatever address the walk has to ask. */
async function inJira<T = Record<string, unknown>>(command: 'jira' | 'ticket' | 'token' | 'webhook', body: object): Promise<T> {
  const answer = await fetch(`http://${WALL}:${PEOPLE_PORTS.jira}/_dev/${command}`, { method: 'POST', headers: { 'x-fake-host': 'localhost' }, body: JSON.stringify({ product: 'datacenter', ...body }) })
  if (!answer.ok) throw new Error(`the made-up Jira refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A project of Specs follows the company's Jira, and its tickets may be given to the agent. */
async function jiraDoor({ page, orgId, asker, repository }: Company): Promise<Door> {
  const can = client(page)
  // names that nobody of the made-up Jira has: an account is found by its name below
  const [astrid, stranger] = [{ name: MORE_PEOPLE.asker.name, email: 'astrid@jira.acme.test' }, { name: 'A Stranger', email: 'stranger@jira.acme.test' }]
  const agent = { name: 'agent', email: 'agent@jira.acme.test' }
  const [reader, project] = ['reader@jira.acme.test', 'BASKET']
  const [token, writerToken] = [`made-up-${randomUUID()}`, `made-up-${randomUUID()}`]
  await inJira('token', { of: 'jira', token, person: reader })
  await inJira('token', { of: 'jira', token: writerToken, person: agent.email, editor: true })
  const { id: externalId } = await inJira<{ id: string }>('jira', { project, name: 'Shop', types: ['Story', 'Bug'], readers: [reader, agent.email, astrid.email, stranger.email] })
  const add = async (title: string, more: object = {}) => (await inJira<{ key: string }>('ticket', { project, title, type: 'Story', by: astrid, ...more })).key
  // theirs, so that the account is known
  await add('Somebody has read this', { assignee: astrid })

  const { id: projectId } = await can.call('specs.projects.create', { params: { orgId }, body: { name: 'Shop', key: 'SHP', visibility: 'organisation', description: null } })
  await can.call('specs.members.put', { params: { orgId, projectId, userId: asker.userId }, body: { role: 'editor' } })
  await can.call('specs.repositories.connect', { params: { orgId, projectId }, body: { gitRepositoryId: repository.id } })
  const { connection } = await can.call('specs.knowledgeConnections.create', { params: { orgId }, body: { kind: 'jira_datacenter', name: 'Our Jira', address: `https://${COMPANY.jira}`, credential: { token }, places: [project] } }, { idempotencyKey: randomUUID() })
  const { tracker } = await can.call('specs.trackers.add', { params: { orgId, projectId }, body: { connectionId: connection.id, externalId } }, { idempotencyKey: randomUUID() })
  const params = { orgId, trackerId: tracker.id }
  await expect.poll(async () => (await can.call('specs.trackers.get', { params })).tracker.run?.state, { timeout: 90_000 }).toBe('done')
  await can.call('specs.trackerSync.update', { params, body: { on: true } })
  await can.call('specs.trackerSending.start', { params, body: { credential: { token: writerToken } } })
  const made = await can.call('specs.trackerSync.makeWebhook', { params, body: { by: 'person' } })
  await inJira('webhook', { project, url: `http://127.0.0.1:${MESSAGES_PORT}${new URL(made.sync.webhook!.url!).pathname}`, secret: made.secret })
  const { sync } = await can.call('specs.trackerSync.get', { params })
  await can.call('specs.trackerSync.update', { params, body: { people: [{ accountId: sync.people.find((one) => one.name === astrid.name)!.accountId, userId: asker.userId }] } })
  const { item } = await can.call('ticketStarts.read', { params })
  const { item: on } = await can.call('ticketStarts.update', { params, body: { assigned: true, mentioned: true, version: item.version } })
  expect([on.missing, on.assigned, on.mentioned]).toEqual([null, true, true])

  const comments = async (key: string) => (await inJira<{ comments: string[] }>('ticket', { key })).comments
  const says = (key: string, words: RegExp) => expect.poll(() => comments(key), { timeout: LONG, message: `the ticket says ${String(words)}` }).toEqual(expect.arrayContaining([expect.stringMatching(words)]))
  return {
    name: 'Jira', task: 'DOR-7', first: 'A ticket of the company\'s own Jira is given to the agent',
    ask: async (title, words) => {
      const key = await add(title, { text: words })
      await inJira('ticket', { key, assignee: agent, by: astrid })
      return key
    },
    write: async (key, words) => { await inJira('ticket', { key, comment: words, by: astrid }) },
    says,
    refused: async (words) => {
      const key = await add('Somebody asks', { text: words, by: stranger })
      await inJira('ticket', { key, assignee: agent, by: stranger })
      await says(key, /cannot take work from you/)
      return (await comments(key)).at(-1)!
    },
    close: async () => {},
  }
}

/** A program of the company, with a token of whoever asks. */
async function apiDoor({ orgId, page, asker, reader, repository }: Company): Promise<Door> {
  const params = { orgId }
  // the program has no browser that is signed in: it asks from a page of the company, without its cookies
  const programOf = async (person: Page) => withToken(page, (await client(person).call('me.apiTokens.create', { params, body: { name: 'build', scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })).token)
  const program = await programOf(asker.page)
  const start = (who: typeof program, more: { title?: string; task: string }) => who.call('threads.start', { params, body: { repository: repository.fullName, ...more } }, { idempotencyKey: randomUUID() })
  return {
    name: 'API', task: 'DOR-2', first: 'A call to the API',
    ask: async (title, task) => (await start(program, { title, task })).id,
    write: async (threadId, text) => { await program.call('threads.send', { params: { ...params, threadId }, body: { text } }, { idempotencyKey: randomUUID() }) },
    says: async (threadId, words) => expect.poll(async () => JSON.stringify(await program.call('threads.read', { params: { ...params, threadId } })), { timeout: LONG, message: `the API says ${String(words)}` }).toMatch(words),
    refused: async (task) => {
      const error = await start(await programOf(reader), { task }).then(() => null, (reason: unknown) => reason)
      if (!isPlatformApiError(error)) throw new Error(`the platform did not refuse it: ${String(error)}`)
      return error.message
    },
    close: async () => {},
  }
}

/** Each of them, set up as its people do it. */
export const DOORS: Readonly<Record<DoorName, (company: Company) => Promise<Door>>> = { Slack: slackDoor, Jira: jiraDoor, API: apiDoor }
