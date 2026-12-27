/** From one sentence to a spec that is being written (docs/cloud/home.md): the project, the spec and the agent's draft. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, SPEC_PROJECT_KEY_PATTERN, type SpecProjectListItem } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { matchSpecsRoute, specStartPath } from '../../paths'
import { matchShellRoute } from '../../../shell/router'
import { projectKeys, SpecStarter, startableProjects } from '../start-spec'

const refused = (status: number, code: string) => new PlatformApiError({ status, code: code as never, message: code, routeId: 'specs.specs.create' })

type Call = { id: string; body: Record<string, unknown>; params: Record<string, string>; key: string }

function starter(answer: (call: Call, index: number) => unknown = () => undefined) {
  const calls: Call[] = []
  const client = {
    async call(id: string, { body, params }: Omit<Call, 'id' | 'key'>, { idempotencyKey }: { idempotencyKey: string }) {
      const call = { id, body, params, key: idempotencyKey }
      calls.push(call)
      const own = answer(call, calls.length - 1)
      if (own instanceof Error) throw own
      if (own !== undefined) return own
      return { 'specs.projects.create': { id: 'p-new', key: body.key }, 'specs.specs.create': { id: 's1', slug: 'pay-by-invoice' }, 'specs.agentJobs.create': { id: 'j1' } }[id]
    },
  } as unknown as SpecsClient
  return { calls, starter: new SpecStarter(client, 'org') }
}

describe('SpecStarter', () => {
  test('in a project that is there: the spec is named after the first sentence and holds all the words, and the agent drafts', async () => {
    const { calls, starter: start } = starter()
    expect(await start.start({ text: ' Companies pay by invoice. Within 30 days. ', project: { id: 'p1', key: 'CHK' } })).toEqual({ projectKey: 'CHK', spec: { id: 's1', slug: 'pay-by-invoice' }, drafting: true })
    expect(calls.map(call => [call.id, call.params.projectId])).toEqual([['specs.specs.create', 'p1'], ['specs.agentJobs.create', 'p1']])
    expect(calls[0]!.body).toMatchObject({ name: 'Companies pay by invoice', type: 'feature', flow: 'requirements-first', description: 'Companies pay by invoice. Within 30 days.' })
    expect(calls[1]!.body).toEqual({ kind: 'draft', target: 'requirements', specId: 's1' })
  })
  test('a new project is private, and gets another key while the first one is taken', async () => {
    const { calls, starter: start } = starter(({ id, body }) => (id === 'specs.projects.create' && body.key !== 'CR3' ? refused(409, 'key_taken') : undefined))
    expect((await start.start({ text: 'A basket that stays', project: { name: 'Checkout Revamp' } })).projectKey).toBe('CR3')
    const made = calls.filter(call => call.id === 'specs.projects.create')
    expect(made.map(call => call.body.key)).toEqual(['CR', 'CR2', 'CR3'])
    expect(made.every(call => call.body.visibility === 'private')).toBe(true)
  })
  test('pressing again after a lost answer goes on in the same project with the same request, so nothing is made twice', async () => {
    let lost = true
    const { calls, starter: start } = starter(({ id }) => (id === 'specs.specs.create' && lost ? new TypeError('network') : undefined))
    const wanted = { text: 'A basket that stays', project: { name: 'Shop' } }
    await expect(start.start(wanted)).rejects.toThrow('network')
    lost = false
    await start.start(wanted)
    const keys = (id: string) => calls.filter(call => call.id === id).map(call => call.key)
    expect(keys('specs.projects.create')).toHaveLength(1)
    expect(keys('specs.specs.create')).toHaveLength(2)
    expect(new Set(keys('specs.specs.create')).size).toBe(1)
  })
  test('an agent that cannot draft now does not stop the spec; another refusal does', async () => {
    const without = starter(({ id }) => (id === 'specs.agentJobs.create' ? refused(409, 'agent_not_ready') : undefined))
    expect((await without.starter.start({ text: 'A basket', project: { id: 'p1', key: 'CHK' } })).drafting).toBe(false)
    const { starter: start } = starter(({ id }) => (id === 'specs.projects.create' ? refused(403, 'forbidden') : undefined))
    await expect(start.start({ text: 'A basket', project: { name: 'Shop' } })).rejects.toThrow()
  })
})

test('the keys tried for a project', () => {
  expect(projectKeys('Checkout Revamp').slice(0, 3)).toEqual(['CR', 'CR2', 'CR3'])
  expect(projectKeys('結帳')[0]).toBe('PRJ')
  for (const key of projectKeys('A very long name of a project with many many words inside')) expect(key).toMatch(SPEC_PROJECT_KEY_PATTERN)
})

test('a spec begins in a project the person may write in, the one with the latest work first', () => {
  const project = (name: string, myRole: string, lastActivityAt: string, kind = 'project') => ({ id: name, name, myRole, lastActivityAt, kind }) as unknown as SpecProjectListItem
  expect(startableProjects([
    project('Old', 'editor', '2026-01-01T00:00:00Z'), project('Read only', 'viewer', '2026-12-01T00:00:00Z'),
    project('Programme', 'admin', '2026-12-02T00:00:00Z', 'programme'), project('New', 'admin', '2026-12-03T00:00:00Z'),
  ]).map(({ name }) => name)).toEqual(['New', 'Old'])
})

test('the address of the page', () => {
  expect(matchSpecsRoute('start')).toEqual({ page: 'start' })
  expect(matchSpecsRoute('START')).not.toEqual({ page: 'start' })
  expect(matchShellRoute(specStartPath('acme')).name).toBe('specs')
})
