/**
 * The local stack's made-up Figma (`infra/dev/fake-documents.ts`) for a test: a file and an account of the test's own, so
 * that tests can run beside each other, and the connection to it (DSI-5).
 */
import { randomUUID } from 'node:crypto'
import type { FigmaFile, RequirementSource } from '@nexgile/platform-client'
import { stack } from '../../support/stack.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'

/** Orders something of the made-up Figma. */
export async function order<T = Record<string, unknown>>(command: 'figma' | 'frame' | 'token', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

export interface Frame {
  id: string
  /** What **Copy link to selection** gives. */
  link: string
}

/** A file of this test alone, and an account that may only look at it. */
export async function ownFigma(name = 'Checkout') {
  const tag = randomUUID().slice(0, 8)
  const [file, person, token] = [`own${tag}`, `reader-${tag}@fabrikam.test`, `made-up-${randomUUID()}`]
  await order('token', { of: 'figma', token, person })
  const { address } = await order<{ address: string }>('figma', { file, name, readers: [person] })
  return {
    file,
    name,
    address,
    token,
    person,
    frame: (frame: string, at?: [number, number], state?: 'Error') => order<Frame>('frame', { file, name: frame, at, state }),
    change: (frame: Frame, change: { words?: Record<string, string>; moveBy?: [number, number]; ready?: boolean; remove?: true }) => order<Frame>('frame', { file, id: frame.id, ...change }),
    /** So many of its slow calls does Figma still answer to the account; null: as many as it likes. */
    limit: (calls: number | null, retryAfter?: number) => order('figma', { person, calls, retryAfter }),
    share: (readers: string[]) => order('figma', { file, readers }),
  }
}
export type Figma = Awaited<ReturnType<typeof ownFigma>>

/** The connection and the project's file, through the API, for the tests that are not about them. */
export async function chosen(team: SpecsTeam, projectId: string, figma: Figma): Promise<FigmaFile> {
  const client = clientOf(team)
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'figma', name: 'Our Figma', credential: { token: figma.token } } }, { idempotencyKey: randomUUID() })
  return (await client.call('specs.figma.addFile', { params: { orgId: team.orgId, projectId }, body: { connectionId: connection.id, link: figma.address } }, { idempotencyKey: randomUUID() })).file
}

/** Names a frame as the source of a place, and waits until its picture is there. */
export async function shown(team: SpecsTeam, documentId: string, anchor: string, frame: Frame): Promise<RequirementSource> {
  const params = { orgId: team.orgId, documentId }
  const made = await clientOf(team).call('specs.sources.create', { params, body: { anchor, target: { kind: 'frame', link: frame.link } } }, { idempotencyKey: randomUUID() })
  const read = async () => (await clientOf(team).call('specs.sources.list', { params, query: {} })).items.find((s) => s.id === made.id)!
  await expect.poll(async () => (await read()).frame?.seen?.picture, { timeout: 60_000, intervals: [500] }).toBe('here')
  return read()
}
