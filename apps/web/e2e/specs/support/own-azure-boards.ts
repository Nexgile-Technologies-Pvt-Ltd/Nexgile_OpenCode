/**
 * The local stack's made-up Azure DevOps (`infra/dev/fake-azure-devops.ts`) for a test: an organisation of the test's own
 * with a project of work items, a person who may read them and one who may change them, each with a token (JSY-4).
 */
import { randomUUID } from 'node:crypto'
import { stack } from '../../support/stack.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'

/** Orders something of the made-up Azure DevOps. */
export async function orderBoards<T = Record<string, unknown>>(command: 'app' | 'user' | 'token' | 'board' | 'work_item' | 'service_hook' | 'fail', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeAzureDevOps}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

/** A space and letters of another language, as projects there have. */
const PROJECT = 'Rückgaben & Zahlung'

/** The organisation: `tokens` read, change, and read with the scope to change as well. */
export async function ownBoards(process: 'Agile' | 'Scrum' | 'CMMI' | 'Basic' = 'Scrum') {
  const tag = randomUUID().slice(0, 8)
  const organisation = `fabrikam-${tag}`
  const [reader, writer] = [`reader-${tag}@fabrikam.test`, `writer-${tag}@fabrikam.test`]
  const tokens = { reader: `made-up-${randomUUID()}`, writer: `made-up-${randomUUID()}`, both: `made-up-${randomUUID()}` }
  const { id } = await orderBoards<{ id: string }>('board', { organisation, project: PROJECT, process })
  await orderBoards('user', { organisation, identity: reader, projects: { [PROJECT]: 'reader' } })
  await orderBoards('user', { organisation, identity: writer, projects: { [PROJECT]: 'contributor' } })
  await orderBoards('token', { organisation, token: tokens.reader, person: reader, scopes: ['vso.project', 'vso.work'] })
  await orderBoards('token', { organisation, token: tokens.both, person: reader, scopes: ['vso.project', 'vso.work_write'] })
  await orderBoards('token', { organisation, token: tokens.writer, person: writer, scopes: ['vso.project', 'vso.work_write'] })
  return { organisation, address: `https://dev.azure.com/${organisation}`, project: PROJECT, id, reader, writer, tokens }
}
export type Boards = Awaited<ReturnType<typeof ownBoards>>

/** Adds a work item, or changes the one with this `id`; its number. */
export const workItem = async (boards: Boards, says: Record<string, unknown>) => (await orderBoards<{ id: number }>('work_item', { organisation: boards.organisation, ...(says.id ? {} : { project: boards.project }), ...says })).id
/** What a work item says there. */
export const seenThere = (boards: Boards, id: number) => orderBoards<{ title: string; type: string; state: string; fields: Record<string, unknown> }>('work_item', { organisation: boards.organisation, id })
/** Its page there. */
export const pageThere = (boards: Boards, id: number) => `${boards.address}/_workitems/edit/${id}`

/** Connects it with the token that reads and copies its project, through the API, for the tests that are not about that. */
export async function copiedBoards(team: SpecsTeam, projectId: string, boards: Boards, tickets: number): Promise<string> {
  const { orgId } = team
  const client = clientOf(team)
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId }, body: { kind: 'azure_devops', name: 'Our boards', address: boards.address, credential: { token: boards.tokens.reader }, places: [] } }, { idempotencyKey: randomUUID() })
  const { tracker } = await client.call('specs.trackers.add', { params: { orgId, projectId }, body: { connectionId: connection.id, externalId: boards.id } }, { idempotencyKey: randomUUID() })
  await expect(async () => {
    const { tracker: now } = await client.call('specs.trackers.get', { params: { orgId, trackerId: tracker.id } })
    expect([now.run?.state, now.tickets]).toEqual(['done', tickets])
  }).toPass({ timeout: 45_000 })
  return tracker.id
}
