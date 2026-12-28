/** From one sentence to a spec that is being written (docs/cloud/home.md): the project, the spec and the agent's draft. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, SPEC_PROJECT_KEY_PATTERN, type SpecProjectListItem } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { asksForAgentPanel, matchSpecsRoute, newSpecPath, specPath, specStartPath } from '../../paths'
import { matchShellRoute } from '../../../shell/router'
import { projectKeys, SpecStarter, specNameOf, startableProjects, twinOf } from '../start-spec'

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
    expect(await start.start({ text: ' Companies pay by invoice. Within 30 days. ', project: { id: 'p1', key: 'CHK' } })).toEqual({ projectKey: 'CHK', spec: { id: 's1', slug: 'pay-by-invoice' }, drafting: true, missing: { late: [], unreadable: [] } })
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
  test('the same idea again: the refusal names the spec that is there, and another one gets a number', async () => {
    const taken = new PlatformApiError({ status: 409, code: 'conflict', message: 'taken', routeId: 'specs.specs.create', details: { reason: 'slug_taken', slug: 'a-basket-that-stays', suggestedSlug: 'a-basket-that-stays-3' } })
    const { calls, starter: start } = starter(({ id, body }) => (id === 'specs.specs.create' && body.name === 'A basket that stays' ? taken : undefined))
    const wanted = { text: 'A basket that stays. On every device.', project: { id: 'p1', key: 'CHK' } }
    const refusal = await start.start(wanted).catch((error: unknown) => error)
    expect(twinOf(refusal)).toEqual({ slug: 'a-basket-that-stays', number: 3 })
    await start.start({ ...wanted, number: 3 })
    const specs = calls.filter(call => call.id === 'specs.specs.create')
    expect(specs.map(call => call.body.name)).toEqual(['A basket that stays', 'A basket that stays (3)'])
    expect(specs[1]!.body.description).toBe(wanted.text)
    expect(twinOf(refused(409, 'conflict'))).toBeNull()
    expect(twinOf(new TypeError('network'))).toBeNull()
  })
  test('a long name keeps room for the number', () => {
    const name = specNameOf('word '.repeat(40), 12)
    expect(name.endsWith('… (12)')).toBe(true)
    expect(name.length).toBeLessThanOrEqual(60)
  })
  test('a sentence that is too long for a name ends with one of its parts, and only without one in the middle of it', () => {
    const cut = 'Patients get a reminder of their visit the day before'
    for (const joint of [', so that nobody forgets it', '; nobody forgets it then', ' – by email or by text message', ' (by email or by text message)', '، so that nobody forgets it']) expect(specNameOf(cut + joint)).toBe(cut)
    expect(specNameOf(`${cut}, so that nobody forgets it`, 2)).toBe(`${cut} (2)`)
    // a part that is longer than the name may be
    expect(specNameOf(`${cut} by email, so that nobody forgets it`)).toBe(`${cut} by…`)
    // the last part that fits, and not one of two words
    expect(specNameOf('A patient who is late, or who is ill, can ask for another day of the visit')).toBe('A patient who is late, or who is ill')
    expect(specNameOf('On Monday, patients who forgot their visit can ask for another day of it')).toEndWith('…')
    expect(specNameOf('Reminders, the day before')).toBe('Reminders, the day before')
  })
  test('an agent that cannot draft now does not stop the spec; another refusal does', async () => {
    const without = starter(({ id }) => (id === 'specs.agentJobs.create' ? refused(409, 'agent_not_ready') : undefined))
    expect((await without.starter.start({ text: 'A basket', project: { id: 'p1', key: 'CHK' } })).drafting).toBe(false)
    const { starter: start } = starter(({ id }) => (id === 'specs.projects.create' ? refused(403, 'forbidden') : undefined))
    await expect(start.start({ text: 'A basket', project: { name: 'Shop' } })).rejects.toThrow()
  })
})

describe('what is there already', () => {
  const file = (name: string) => new File(['words'], name)
  /** The files are read at the second look; `connected` answers for the repository. */
  function withDocuments(connected: () => unknown = () => ({ id: 'r1' })) {
    const calls: Call[] = []
    const looks = new Map<string, number>()
    const known = (id: string, status: string) => ({ id, name: id, status })
    const client = {
      async call(id: string, { body, params }: { body?: Record<string, unknown>; params: Record<string, string> }, options?: { idempotencyKey?: string }) {
        calls.push({ id, body: body ?? {}, params, key: options?.idempotencyKey ?? '' })
        const names = ((body?.files ?? []) as Array<{ name: string }>).map(one => one.name)
        if (id === 'specs.knowledge.project.upload') return { files: names.map(name => known(name, 'uploading')), uploads: names.map(name => ({ fileId: name, objectId: name, url: 'https://store.test', headers: {} })) }
        if (id === 'specs.knowledge.get') {
          const look = (looks.get(params.fileId!) ?? 0) + 1
          looks.set(params.fileId!, look)
          return { file: known(params.fileId!, look === 1 ? 'processing' : params.fileId === 'secret.md' ? 'refused' : 'ready') }
        }
        if (id === 'specs.repositories.connect') {
          const answer = connected()
          if (answer instanceof Error) throw answer
          return answer
        }
        if (id === 'specs.knowledge.project.sources.list') return { sources: [{ id: 'place', sync: { run: { finishedAt: '2027-01-01T00:00:00Z' } } }], shared: [], ask: null }
        return { 'specs.projects.create': { id: 'p-new', key: 'SHO' }, 'specs.specs.create': { id: 's1', slug: 'basket' }, 'specs.agentJobs.create': { id: 'j1' } }[id]
      },
    } as unknown as SpecsClient
    let time = 0
    return { calls, starter: new SpecStarter(client, 'org', { hash: async () => 'a'.repeat(64), put: async () => {}, sleep: async (ms: number) => { time += ms }, now: () => time } as never) }
  }

  test('the code is connected and the documents are read before the spec is made, and the agent is given them', async () => {
    const { calls, starter: start } = withDocuments()
    const steps: string[] = []
    const started = await start.start({ text: 'A basket', project: { name: 'Shop' }, repositoryId: 'repo', files: [file('rules.docx'), file('secret.md')], sourceIds: ['place'] }, step => steps.push(step.at === 'documents' ? `${step.at} ${step.read}/${step.total}` : step.at))
    expect(started).toMatchObject({ drafting: true, missing: { late: [], unreadable: ['secret.md'] } })
    expect(steps).toEqual(['project', 'code', 'documents 0/2', 'documents 0/2', 'documents 2/2', 'places', 'spec'])
    const order = calls.map(call => call.id)
    expect(order.indexOf('specs.repositories.connect')).toBeLessThan(order.indexOf('specs.knowledge.project.upload'))
    expect(order.lastIndexOf('specs.knowledge.get')).toBeLessThan(order.indexOf('specs.specs.create'))
    expect(calls.find(call => call.id === 'specs.repositories.connect')).toMatchObject({ params: { projectId: 'p-new' }, body: { gitRepositoryId: 'repo' } })
    expect(calls.at(-1)!.body).toEqual({ kind: 'draft', target: 'requirements', specId: 's1', sources: [{ kind: 'knowledgeFile', id: 'rules.docx' }] })
  })
  test('the other systems are switched on in the project before the agent writes', async () => {
    const { calls, starter: start } = withDocuments()
    await start.start({ text: 'A basket', project: { id: 'p1', key: 'SHO' }, systemIds: ['library', 'register'] })
    expect(calls.map(call => call.id)).toEqual(['specs.systems.set', 'specs.systems.set', 'specs.specs.create', 'specs.agentJobs.create'])
    expect(calls.slice(0, 2)).toMatchObject([{ params: { projectId: 'p1', connectionId: 'library' }, body: { on: true } }, { params: { projectId: 'p1', connectionId: 'register' }, body: { on: true } }])
  })
  test('a repository that is connected already is no mistake; another refusal stops before anything else is made', async () => {
    const refusal = (reason: string) => new PlatformApiError({ status: 409, code: 'conflict' as never, message: 'conflict', routeId: 'specs.repositories.connect', details: { reason } })
    const there = withDocuments(() => refusal('repository_connected'))
    expect((await there.starter.start({ text: 'A basket', project: { id: 'p1', key: 'SHO' }, repositoryId: 'repo' })).spec.id).toBe('s1')
    const other = withDocuments(() => refusal('connect_first'))
    await expect(other.starter.start({ text: 'A basket', project: { id: 'p1', key: 'SHO' }, repositoryId: 'repo' })).rejects.toThrow()
    expect(other.calls.map(call => call.id)).toEqual(['specs.repositories.connect'])
  })
  test('pressing again does not send the same documents again', async () => {
    const { calls, starter: start } = withDocuments()
    const files = [file('rules.docx')]
    const wanted = { text: 'A basket', project: { id: 'p1', key: 'SHO' }, files }
    await start.start(wanted)
    await start.start({ ...wanted, files: [...files] })
    expect(calls.filter(call => call.id === 'specs.knowledge.project.upload')).toHaveLength(1)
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

test('the page of a new spec opens with the Agent tab, and any other address of it does not', () => {
  const path = newSpecPath('acme', 'SHO', 'basket')
  expect(path).toBe(`${specPath('acme', 'SHO', 'basket', 'requirements')}?panel=agent`)
  expect([path.slice(path.indexOf('?')), '', '?panel=history', '?thread=1'].map(asksForAgentPanel)).toEqual([true, false, false, false])
})

test('the address of the page', () => {
  expect(matchSpecsRoute('start')).toEqual({ page: 'start' })
  expect(matchSpecsRoute('START')).not.toEqual({ page: 'start' })
  expect(matchShellRoute(specStartPath('acme')).name).toBe('specs')
})
