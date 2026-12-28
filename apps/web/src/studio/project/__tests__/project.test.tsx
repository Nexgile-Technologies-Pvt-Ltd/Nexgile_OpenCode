/**
 * The page of a project (STU-4) without a browser: what it reads and when, and what it says when the project was deleted. In the browser:
 * apps/web/e2e/studio/canvas.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { NO_APPS } from '@nexgile/agent-spec/apps'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { checkFiles } from '../check'
import { DeletedProject } from '../ProjectPage'
import { ProjectStore } from '../project-store'
import { PROJECT_VIEWS } from '../../paths'
import { VIEWS } from '../views'

setupI18n()

const AT = '2026-12-20T08:00:00.000Z'
const project = (version: number, title = 'Refund') => ({
  id: IDS.created, title, description: '', version, files: 1, sizeBytes: 5, createdAt: AT, createdBy: null, updatedAt: AT, updatedBy: { id: IDS.user, name: 'Olivia' }, deleted: null,
})
const pack = (version: number, content: string) => ({ version, files: [{ path: 'models.yaml', content, sizeBytes: 5, sha256: 'a'.repeat(64), since: version }] })
const BASE = `/api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}`

function setUp() {
  const server = { project: { status: 200, body: project(1) } as Answer | (() => Promise<Answer>), packages: { 1: pack(1, 'größe') } as Record<number, unknown> }
  const { fetch, requests } = fakeFetch(({ path }) => {
    const version = /versions\/(\d+)\/package$/.exec(path)?.[1]
    if (!version) return typeof server.project === 'function' ? server.project() : server.project
    return server.packages[Number(version)] ? { status: 200, body: server.packages[Number(version)] } : errorAnswer(500, 'internal')
  })
  const store = new ProjectStore(createWebPlatformClient({ onUnauthorized: () => {}, fetch }), IDS.acme, IDS.created)
  return { server, store, asked: () => requests.splice(0).map(({ method, path }) => `${method} ${path.replace(BASE, '')}`), text: () => new TextDecoder().decode(store.getSnapshot().open?.files.get('models.yaml')) }
}

describe('what the page reads', () => {
  test('the project and the files of its newest version, once', async () => {
    const { store, asked, text } = setUp()
    expect(store.getSnapshot()).toEqual({ open: null, error: null, reading: true })
    await Promise.all([store.read(), store.read()])
    expect(asked()).toEqual(['GET ', 'GET /versions/1/package'])
    expect([store.getSnapshot().open?.version, text(), store.getSnapshot().reading]).toEqual([1, 'größe', false])
  })
  test('a newer version keeps the files that did not change: what was read of them is known (#1555)', async () => {
    const { server, store } = setUp()
    const file = (path: string, content: string) => ({ path, content, sizeBytes: 5, sha256: 'a'.repeat(64), since: 1 })
    const version = (number: number, files: object[]) => {
      server.packages[number] = { version: number, files }
      server.project = { status: 200, body: project(number) }
    }
    version(1, [file('a.yaml', 'größe'), file('b.yaml', 'same length 1'), file('gone.yaml', 'x')])
    await store.read()
    const before = store.getSnapshot().open!.files
    version(2, [file('a.yaml', 'größe'), file('b.yaml', 'same length 2'), file('new.yaml', 'größe')])
    await store.read()
    const { files } = store.getSnapshot().open!
    expect([...files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes), bytes === before.get(path)])).toEqual([['a.yaml', 'größe', true], ['b.yaml', 'same length 2', false], ['new.yaml', 'größe', false]])
  })
  test('coming back asks for the project only, and for the files when there is a newer version', async () => {
    const { server, store, asked, text } = setUp()
    await store.read()
    asked()
    const { files } = store.getSnapshot().open!
    server.project = { status: 200, body: project(1, 'Another title') }
    await store.read()
    expect(asked()).toEqual(['GET '])
    // The same files: nothing that is drawn from them is drawn again
    expect(store.getSnapshot().open!.files).toBe(files)
    expect(store.getSnapshot().open!.project.title).toBe('Another title')
    server.project = { status: 200, body: project(2) }
    server.packages[2] = pack(2, 'newer')
    await store.read()
    expect(asked()).toEqual(['GET ', 'GET /versions/2/package'])
    expect([store.getSnapshot().open?.version, text()]).toEqual([2, 'newer'])
  })
  test('a newer version that cannot be read keeps the old one with the problem, and the next try gets it', async () => {
    const { server, store, text } = setUp()
    await store.read()
    server.project = { status: 200, body: project(2) }
    await store.read()
    expect([store.getSnapshot().open?.version, store.getSnapshot().open?.project.version, text()]).toEqual([1, 1, 'größe'])
    expect(store.getSnapshot().error).not.toBeNull()
    server.packages[2] = pack(2, 'newer')
    await store.read()
    expect([store.getSnapshot().open?.version, text(), store.getSnapshot().error]).toEqual([2, 'newer', null])
  })
})

describe('a page that looks for newer versions by itself', () => {
  const watched = async () => {
    const world = setUp()
    await world.store.read()
    world.asked()
    let drawn = 0
    world.store.subscribe(() => { drawn++ })
    return { ...world, drawn: () => { const now = drawn; drawn = 0; return now } }
  }
  test('draws nothing again while there is nothing new, and has a newer version with its files', async () => {
    const { server, store, asked, text, drawn } = await watched()
    await store.look()
    await store.look()
    expect([asked(), drawn()]).toEqual([['GET ', 'GET '], 0])
    server.project = { status: 200, body: project(1, 'Another title') }
    await store.look()
    expect([asked(), drawn(), store.getSnapshot().open!.project.title]).toEqual([['GET '], 1, 'Another title'])
    server.project = { status: 200, body: project(2) }
    server.packages[2] = pack(2, 'newer')
    await store.look()
    expect([asked(), drawn(), text(), store.getSnapshot().reading]).toEqual([['GET ', 'GET /versions/2/package'], 1, 'newer', false])
  })
  test('says nothing about a network that is away for a moment, and says it when it stays away', async () => {
    const { server, store, drawn } = await watched()
    const away = errorAnswer(500, 'internal')
    server.project = away
    await store.look()
    await store.look()
    expect([store.getSnapshot().error, drawn()]).toEqual([null, 0])
    server.project = { status: 200, body: project(1) }
    await store.look()
    server.project = away
    await store.look()
    await store.look()
    expect(store.getSnapshot().error).toBeNull()
    await store.look()
    expect(store.getSnapshot().error).not.toBeNull()
    // The picture stays, and the word goes away by itself
    expect(store.getSnapshot().open?.version).toBe(1)
    server.project = { status: 200, body: project(1) }
    await store.look()
    expect(store.getSnapshot().error).toBeNull()
  })
  test('says at once what is locked and what the person may do, also where the newer version waits', async () => {
    const { server, store, asked, text } = await watched()
    const lock = { id: IDS.beta, path: '', reason: 'The audit', by: null, at: '2026-12-28T09:00:00.000Z', version: 2, until: null, ended: null }
    server.project = { status: 200, body: { ...project(2, 'Another title'), locks: [lock], may: 'look' } }
    await store.look(false)
    expect(asked()).toEqual(['GET '])
    const { open } = store.getSnapshot()
    expect([open!.version, open!.project.title, open!.project.version, open!.project.may, open!.project.locks?.map(({ reason }) => reason), text()]).toEqual([1, 'Refund', 1, 'look', ['The audit'], 'größe'])
    server.project = { status: 200, body: project(2) }
    await store.look(false)
    expect([store.getSnapshot().open!.project.locks, store.getSnapshot().open!.version]).toEqual([undefined, 1])
  })
  test('says at once that the project was deleted', async () => {
    const { server, store } = await watched()
    server.project = errorAnswer(404, 'not_found')
    await store.look()
    expect(store.getSnapshot().error).toMatchObject({ status: 404 })
  })
  test('a person who asks meanwhile gets an answer of their own, which may be newer', async () => {
    const { server, store, asked, text } = await watched()
    const [isAsked, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<Answer>()]
    server.project = () => (isAsked.resolve(), answer.promise)
    const look = store.look()
    await isAsked.promise
    // Saved while the look was on its way, which still says what was there before
    server.project = { status: 200, body: project(2) }
    server.packages[2] = pack(2, 'saved by me')
    const read = store.read()
    expect(store.getSnapshot().reading).toBe(true)
    // Whoever else asks waits for the same answer
    expect([store.read() === read, store.look() === read]).toEqual([true, true])
    // Not beside it: the older answer could come last and take the newer one away
    await Bun.sleep(0)
    expect(asked()).toEqual(['GET '])
    answer.resolve({ status: 200, body: project(1, 'Another title') })
    await look
    expect([store.getSnapshot().reading, text(), store.getSnapshot().open?.project.title]).toEqual([true, 'größe', 'Another title'])
    await read
    expect(asked()).toEqual(['GET ', 'GET /versions/2/package'])
    expect([text(), store.getSnapshot().reading]).toEqual(['saved by me', false])
  })
  test('after a change of the project the answer is a new one, also when the page was asking already', async () => {
    const { server, store, asked } = await watched()
    const [isAsked, answer] = [Promise.withResolvers<void>(), Promise.withResolvers<Answer>()]
    server.project = () => (isAsked.resolve(), answer.promise)
    const before = store.read()
    await isAsked.promise
    server.project = { status: 200, body: project(1, 'Renamed') }
    const after = store.readAfter()
    answer.resolve({ status: 200, body: project(1, 'Refund') })
    await before
    expect(store.getSnapshot().open?.project.title).toBe('Refund')
    await after
    expect([asked(), store.getSnapshot().open?.project.title, store.getSnapshot().reading]).toEqual([['GET ', 'GET '], 'Renamed', false])
  })
})

test('a deleted project: by whom, until when it can be brought back, and the button for who may', () => {
  const error = (by: unknown, goneAt = '2099-01-19T08:00:00.000Z') => ({ status: 404, code: 'not_found', details: { reason: 'project_deleted', deleted: { at: AT, by, goneAt } } })
  const render = (given: unknown, may: boolean) =>
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><DeletedProject error={given} orgSlug="acme-dev" onBringBack={may ? async () => {} : null} /></I18nextProvider>)
  const full = render(error({ id: IDS.user, name: 'Olivia' }), true)
  expect(full).toContain('Olivia deleted it.')
  expect(full).toMatch(/It can be brought back until Jan 19, 2099/)
  expect(full).toContain('Bring it back</button>')
  expect(full).toContain('href="/o/acme-dev/studio"')
  const viewer = render(error({ id: IDS.user, name: null }), false)
  expect(viewer).toContain('Somebody deleted it.')
  expect(viewer).not.toContain('<button')
  expect(render({ status: 404 }, false)).toContain('Somebody deleted it.')
  // the daily job may have begun to delete it for good
  const over = render(error({ id: IDS.user, name: 'Olivia' }, '2026-01-19T08:00:00.000Z'), true)
  expect(over).toContain('Olivia deleted it. The 30 days in which it could be brought back are over.')
  expect(over).not.toContain('<button')
})

test('the findings are those of the check that a release has to pass, with their lines and how they are repaired', () => {
  const folder = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1/refund')
  const files = new Map(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return [relative(folder, path).split(sep).join('/'), new Uint8Array(readFileSync(path))]
  }))
  const change = (from: string, to: string) => {
    const text = new TextDecoder().decode(files.get('workflows/refund.yaml'))
    expect(text).toContain(from)
    return checkFiles(new Map([...files, ['workflows/refund.yaml', new TextEncoder().encode(text.replace(from, to))]]), NO_APPS)
  }
  expect(checkFiles(files, NO_APPS).findings).toEqual([])
  const [wrong, ...more] = change('steps.read-letter.', 'steps.read-letters.').findings
  expect(more).toEqual([])
  expect(wrong).toMatchObject({ file: 'workflows/refund.yaml', line: expect.any(Number), severity: 'error', message: expect.stringContaining('read-letter'), fix: expect.stringMatching(/./) })
  // Two files that do not fit together: no file alone is wrong
  const withoutRule = new Map(files)
  withoutRule.delete('ontology/rules/refund-allowed.yaml')
  expect(checkFiles(withoutRule, NO_APPS).read.ok).toBe(true)
  expect(checkFiles(withoutRule, NO_APPS).findings).toContainEqual(expect.objectContaining({ code: 'UNKNOWN_NAME', file: 'workflows/refund.yaml' }))
  // Behind hundreds of mistakes of a file before it (#1716): a step without a finding looks right in the picture
  const before = `id: a\ntitle: A\ntime_zone: Europe/Berlin\ncase: { key: "\${run.id}" }\ntriggers: []\ninput: { type: object, properties: {} }\ndeadline: 1d\nsteps:\n  - { id: end, title: End, kind: end, result: ok }\noutput: { all: [${Array.from({ length: 300 }, () => '"${input.none}"').join(', ')}] }\n`
  files.set('workflows/a.yaml', new TextEncoder().encode(before))
  const behind = change('steps.read-letter.', 'steps.read-letters.').findings
  expect(behind.filter(({ file }) => file === 'workflows/a.yaml')).toHaveLength(300)
  expect(behind.filter(({ file }) => file === 'workflows/refund.yaml')).toEqual([wrong!])
  files.delete('workflows/a.yaml')
  const unknown = change('kind: rule', 'kind: dream')
  expect(unknown.read.ok).toBe(false)
  expect(unknown.findings).toContainEqual(expect.objectContaining({ file: 'workflows/refund.yaml', message: unknown.read.problems[0]!.message }))
  expect(unknown.findings.length).toBeGreaterThan(0)
})

test('every view has its page, its icon and a word', () => {
  expect(Object.keys(VIEWS)).toEqual([...PROJECT_VIEWS])
  for (const { label } of Object.values(VIEWS)) expect(i18n.exists(label), label).toBe(true)
})
