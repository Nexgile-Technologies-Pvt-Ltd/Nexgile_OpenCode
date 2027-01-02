/** What is made ready before the first page of a project (docs/cloud/home.md): the project, its code, documents and systems. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, SPEC_PROJECT_KEY_PATTERN, type SpecProjectListItem } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { AddingServer } from '../../knowledge/__tests__/fixtures/adding-server'
import { matchSpecsRoute } from '../../paths'
import { ProjectStarter, projectKeys, specNameOf, startableProjects, twinOf } from '../start-spec'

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
      return { 'specs.projects.create': { id: 'p-new', key: body.key } }[id]
    },
  } as unknown as SpecsClient
  return { calls, starter: new ProjectStarter(client, 'org') }
}

describe('ProjectStarter', () => {
  test('a project that is there is taken as it is: nothing is made and nothing is asked', async () => {
    const { calls, starter: start } = starter()
    expect(await start.prepare({ project: { id: 'p1', key: 'CHK' } })).toEqual({ project: { id: 'p1', key: 'CHK' }, documents: { ready: [], late: [], unreadable: [], files: [], refused: [] } })
    expect(calls).toEqual([])
  })
  test('a new project is private, and gets another key while the first one is taken', async () => {
    const { calls, starter: start } = starter(({ body }) => (body.key !== 'CUR3' ? refused(409, 'key_taken') : undefined))
    expect((await start.prepare({ project: { name: 'Customer Requests' } })).project.key).toBe('CUR3')
    expect(calls.map(call => call.body.key)).toEqual(['CUR', 'CUR2', 'CUR3'])
    expect(calls.every(call => call.id === 'specs.projects.create' && call.body.visibility === 'private')).toBe(true)
  })
  test('a service that knows letters of the app which this page does not know yet: the next key', async () => {
    const { calls, starter: start } = starter(({ body }) => (body.key === 'SHO' ? refused(422, 'key_reserved') : undefined))
    expect((await start.prepare({ project: { name: 'Shop' } })).project.key).toBe('SHO2')
    expect(calls.map(call => call.body.key)).toEqual(['SHO', 'SHO2'])
  })
  test('pressing again after a lost answer sends the same request, and a project that was made is not made twice', async () => {
    let lost = true
    const { calls, starter: start } = starter(() => (lost ? new TypeError('network') : undefined))
    const wanted = { project: { name: 'Shop' } }
    await expect(start.prepare(wanted)).rejects.toThrow('network')
    lost = false
    await start.prepare(wanted)
    await start.prepare(wanted)
    expect(calls).toHaveLength(2)
    expect(new Set(calls.map(call => call.key)).size).toBe(1)
  })
  test('a project that may not be made stops it', async () => {
    const { starter: start } = starter(() => refused(403, 'forbidden'))
    await expect(start.prepare({ project: { name: 'Shop' } })).rejects.toThrow('forbidden')
  })
})

describe('the name of a spec', () => {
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
})

describe('what is there already', () => {
  const file = (name: string) => new File(['words'], name)
  /** The files are read at the second look; `connected` answers for the repository. */
  function withDocuments(connected: () => unknown = () => ({ id: 'r1' })) {
    const calls: Call[] = []
    const server = new AddingServer()
    let looks = 0
    server.before = what => {
      // the files are read when they are looked at for the second time
      if (what.endsWith('.added') && ++looks === 2) for (const { file: one } of server.stored) one.status = one.name === 'secret.md' ? 'refused' : 'ready'
    }
    const client = {
      async call(id: string, { body, params, query }: { body?: Record<string, unknown>; params: Record<string, string>; query?: { since: string } }, options?: { idempotencyKey?: string }) {
        calls.push({ id, body: body ?? {}, params, key: options?.idempotencyKey ?? '' })
        if ((id.startsWith('specs.knowledge.') && !id.includes('.sources.')) || id === 'objects.completeMany') return server.client.call(id, { body, params, query } as never, options)
        if (id === 'specs.repositories.connect') {
          const answer = connected()
          if (answer instanceof Error) throw answer
          return answer
        }
        if (id === 'specs.knowledge.project.sources.list') return { sources: [{ id: 'place', sync: { run: { finishedAt: '2027-01-01T00:00:00Z' } } }], shared: [], ask: null }
        return { 'specs.projects.create': { id: 'p-new', key: 'SHO' } }[id]
      },
    } as unknown as SpecsClient
    let time = 0
    return { calls, starter: new ProjectStarter(client, 'org', { ...server.deps, hash: async (one: { name?: string }) => one.name!, put: async (url: string) => { for (const { versions } of server.stored) for (const version of versions) if (url.endsWith(`/${version.objectId}`)) version.arrived = true }, sleep: async (ms: number) => { time += ms }, now: () => time } as never) }
  }

  test('the code is connected and the documents are read before the first page, and what cannot be read is named', async () => {
    const { calls, starter: start } = withDocuments()
    const steps: string[] = []
    const { project, documents } = await start.prepare({ project: { name: 'Shop' }, repositoryId: 'repo', files: [file('rules.docx'), file('secret.md')], sourceIds: ['place'] }, step => steps.push(step.at === 'documents' ? `${step.at} ${step.read}/${step.total}` : step.at))
    expect(project).toMatchObject({ id: 'p-new', key: 'SHO' })
    expect([documents.ready.map(({ name }) => name), documents.late, documents.unreadable]).toEqual([['rules.docx'], [], ['secret.md']])
    expect(steps).toEqual(['project', 'code', 'documents 0/2', 'documents 2/2', 'places'])
    const order = calls.map(call => call.id)
    expect(order.indexOf('specs.repositories.connect')).toBeLessThan(order.indexOf('specs.knowledge.project.upload'))
    expect(order.lastIndexOf('specs.knowledge.project.added')).toBeLessThan(order.indexOf('specs.knowledge.project.sources.list'))
    expect(calls.find(call => call.id === 'specs.repositories.connect')).toMatchObject({ params: { projectId: 'p-new' }, body: { gitRepositoryId: 'repo' } })
  })
  test('the other systems are switched on in the project', async () => {
    const { calls, starter: start } = withDocuments()
    await start.prepare({ project: { id: 'p1', key: 'SHO' }, systemIds: ['library', 'register'] })
    expect(calls.map(call => call.id)).toEqual(['specs.systems.set', 'specs.systems.set'])
    expect(calls).toMatchObject([{ params: { projectId: 'p1', connectionId: 'library' }, body: { on: true } }, { params: { projectId: 'p1', connectionId: 'register' }, body: { on: true } }])
  })
  test('a repository that is connected already is no mistake; another refusal stops before anything else is made', async () => {
    const refusal = (reason: string) => new PlatformApiError({ status: 409, code: 'conflict' as never, message: 'conflict', routeId: 'specs.repositories.connect', details: { reason } })
    const there = withDocuments(() => refusal('repository_connected'))
    expect((await there.starter.prepare({ project: { id: 'p1', key: 'SHO' }, repositoryId: 'repo' })).project.id).toBe('p1')
    const other = withDocuments(() => refusal('connect_first'))
    await expect(other.starter.prepare({ project: { id: 'p1', key: 'SHO' }, repositoryId: 'repo' })).rejects.toThrow()
    expect(other.calls.map(call => call.id)).toEqual(['specs.repositories.connect'])
  })
  test('pressing again does not send the same documents again', async () => {
    const { calls, starter: start } = withDocuments()
    const files = [file('rules.docx')]
    const wanted = { project: { id: 'p1', key: 'SHO' }, files }
    await start.prepare(wanted)
    await start.prepare({ ...wanted, files: [...files] })
    expect(calls.filter(call => call.id === 'specs.knowledge.project.upload')).toHaveLength(1)
  })
})

test('the refusal of a name that is taken: the spec that is there, and the number for another one', () => {
  const taken = (details: Record<string, string>) => new PlatformApiError({ status: 409, code: 'conflict', message: 'taken', routeId: 'specs.specs.create', details })
  expect(twinOf(taken({ reason: 'slug_taken', slug: 'a-basket-that-stays', suggestedSlug: 'a-basket-that-stays-3' }))).toEqual({ slug: 'a-basket-that-stays', number: 3 })
  expect(twinOf(taken({ reason: 'slug_taken', slug: 'a-basket-that-stays' }))).toEqual({ slug: 'a-basket-that-stays', number: 2 })
  expect(twinOf(refused(409, 'conflict'))).toBeNull()
  expect(twinOf(new TypeError('network'))).toBeNull()
})

test('the keys tried for a project', () => {
  expect(projectKeys('Nexgile Checkout').slice(0, 3)).toEqual(['NC', 'NC2', 'NC3'])
  // CR-1 is a change request in every project
  expect(projectKeys('Checkout Revamp').slice(0, 3)).toEqual(['CHR', 'CHR2', 'CHR3'])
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
})
