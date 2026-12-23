/**
 * The local stack's made-up Jira (`infra/dev/fake-documents.ts`) for a test: a Jira project and an account of the test's
 * own, so that tests can run beside each other, and the connection to it (JSY-1).
 */
import { randomUUID } from 'node:crypto'
import { stack } from '../../support/stack.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'

/** Orders something of the made-up Jira. */
export async function order<T = Record<string, unknown>>(command: 'jira' | 'ticket' | 'webhook' | 'token' | 'fail', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A Jira project of this test alone, and an account that may read it. */
export async function ownJira(tickets = 0, types: readonly string[] = ['Epic', 'Story', 'Bug', 'Anforderung']) {
  const tag = randomUUID().slice(0, 6).toUpperCase()
  const [key, person, token] = [`J${tag}`, `reader-${tag.toLowerCase()}@fabrikam.test`, `made-up-${randomUUID()}`]
  await order('token', { product: 'cloud', of: 'jira', token, person, scopes: ['read:jira-work', 'read:jira-user'] })
  const { id } = await order<{ id: string }>('jira', { product: 'cloud', project: key, name: `Shop ${tag}`, tickets, types, readers: [person] })
  return { key, id, name: `Shop ${tag}`, token }
}
export type Jira = Awaited<ReturnType<typeof ownJira>>

/** The same through the API, for the tests that are not about connecting. */
export async function connected(team: SpecsTeam, jira: Jira): Promise<string> {
  const { connection } = await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'jira_cloud', name: 'Our Jira', address: 'https://fabrikam.atlassian.net', credential: { token: jira.token }, places: [jira.key] } }, { idempotencyKey: randomUUID() })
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
