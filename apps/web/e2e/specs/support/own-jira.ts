/**
 * The local stack's made-up Jira (`infra/dev/fake-documents.ts`) for a test: a Jira project and an account of the test's
 * own, so that tests can run beside each other, and the connection to it (JSY-1).
 */
import { randomUUID } from 'node:crypto'
import { stack } from '../../support/stack.ts'
import { clientOf, createProject, expect, type SpecsTeam } from './specs-fixtures.ts'

export const SITE = 'https://fabrikam.atlassian.net'

/** Orders something of the made-up Jira. */
export async function order<T = Record<string, unknown>>(command: 'jira' | 'ticket' | 'webhook' | 'token' | 'fail' | 'space' | 'page', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A Jira project of this test alone, an account that may read it (and what is limited to its `groups`, JSY-3), and one that may write there (JSY-2.2). */
export async function ownJira(tickets = 0, types: readonly string[] = ['Epic', 'Story', 'Bug', 'Anforderung'], groups: readonly string[] = []) {
  const tag = randomUUID().slice(0, 6).toUpperCase()
  const [key, person, token] = [`J${tag}`, `reader-${tag.toLowerCase()}@fabrikam.test`, `made-up-${randomUUID()}`]
  const [writer, writerToken] = [`writer-${tag.toLowerCase()}@fabrikam.test`, `made-up-${randomUUID()}`]
  await order('token', { product: 'cloud', of: 'jira', token, person, groups, scopes: ['read:jira-work', 'read:jira-user'] })
  await order('token', { product: 'cloud', of: 'jira', token: writerToken, person: writer, editor: true, scopes: ['read:jira-work', 'write:jira-work', 'read:jira-user'] })
  const { id } = await order<{ id: string }>('jira', { product: 'cloud', project: key, name: `Shop ${tag}`, tickets, types, readers: [person, writer] })
  return { key, id, name: `Shop ${tag}`, token, writer, writerToken }
}
/** A list to choose from that every new ticket of the project wants, and the project's components, offered to the types named; the field's id. */
export async function wantsCostCentre(jira: { key: string }, componentsOf: readonly string[]): Promise<string> {
  const id = `customfield_${20_000 + Math.floor(Math.random() * 900_000)}`
  await order('jira', {
    product: 'cloud', project: jira.key,
    fields: [{ id, name: 'Cost centre', type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' }],
    screen: [{ id, required: true, options: ['4100 Sales', '4200 Service'] }, { id: 'components', types: componentsOf, options: ['Checkout', 'Search', 'Stock'] }],
  })
  return id
}
export type Jira = Awaited<ReturnType<typeof ownJira>>

/** The same through the API, for the tests that are not about connecting. */
export async function connected(team: SpecsTeam, jira: Jira): Promise<string> {
  const { connection } = await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'jira_cloud', name: 'Our Jira', address: SITE, credential: { token: jira.token }, places: [jira.key] } }, { idempotencyKey: randomUUID() })
  return connection.id
}

/** Copies the tickets into the project and waits until they are there. */
export async function copied(team: SpecsTeam, projectId: string, connectionId: string, jira: Jira, tickets: number): Promise<string> {
  const { tracker } = await clientOf(team).call('specs.trackers.add', { params: { orgId: team.orgId, projectId }, body: { connectionId, externalId: jira.id } }, { idempotencyKey: randomUUID() })
  await expect(async () => {
    const { tracker: now } = await clientOf(team).call('specs.trackers.get', { params: { orgId: team.orgId, trackerId: tracker.id } })
    expect([now.run?.state, now.tickets]).toEqual(['done', tickets])
  }).toPass({ timeout: 45_000 })
  return tracker.id
}

/** A project with the copy of a Jira of three tickets, and two work items that link the first two (JSY-2). */
export async function shop(team: SpecsTeam): Promise<{ jira: Jira; projectId: string; trackerId: string; share: string; total: string }> {
  const { id: projectId } = await createProject(team, { name: 'Shop', key: 'SHP' })
  const jira = await ownJira(0, ['Bug', 'Anforderung'])
  const add = async (ticket: Record<string, unknown>) => (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, ...ticket })).key
  const share = await add({ title: 'Share a basket', type: 'Anforderung', status: 'In Progress', priority: 'High', due: '2027-03-31', labels: ['basket'], assignee: { name: 'Eddie Editor', email: 'eddie@fabrikam.test' } })
  const total = await add({ title: 'The total is wrong', type: 'Bug' })
  await add({ title: 'Nobody links this one', type: 'Bug' })
  const trackerId = await copied(team, projectId, await connected(team, jira), jira, 3)
  const client = clientOf(team)
  for (const [title, ticket] of [['My words for a basket', share], ['My words for a total', total]] as const) {
    const { key } = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title, status: 'ready' } }, { idempotencyKey: randomUUID() })
    await client.call('specs.workItems.addLink', { params: { orgId: team.orgId, key }, body: { kind: 'external', url: `${SITE}/browse/${ticket}`, title: ticket } })
  }
  return { jira, projectId, trackerId, share, total }
}

/** What a ticket says in the made-up Jira. */
export const ticketOf = (key: string) => order<{ title: string; type: string; status: string; priority: string; labels: string[]; text: string | null; comments: string[]; written: Array<{ id: string; by: string; adf: unknown }>; fields: Record<string, unknown> }>('ticket', { product: 'cloud', key })

/** Tickets and work items in step, a token that may write, and a webhook: what an agent in the tickets needs (DOR-7). */
export async function inStep(team: SpecsTeam, trackerId: string, jira: Jira): Promise<void> {
  const params = { orgId: team.orgId, trackerId }
  const client = clientOf(team)
  await client.call('specs.trackerSync.update', { params, body: { on: true } })
  await client.call('specs.trackerSending.start', { params, body: { credential: { token: jira.writerToken } } })
  const { sync, secret } = await client.call('specs.trackerSync.makeWebhook', { params, body: { by: 'person' } })
  await order('webhook', { product: 'cloud', project: jira.key, url: sync.webhook!.url, secret })
}
