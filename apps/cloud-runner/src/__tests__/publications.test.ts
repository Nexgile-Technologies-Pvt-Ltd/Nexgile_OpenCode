/**
 * SHW-3 on the runner: `publications:make` and `publications:piece`. The page itself is drawn by `@nexgile/server-core/artifacts/published-page`, whose
 * tests are there; here it is a stand-in, but for one that goes the whole way over a real store.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PUBLICATION_LIMITS } from '@nexgile/platform-client'
import { PUBLICATION_MADE_KEPT_MS, PUBLICATION_PIECE_BYTES, PublicationMade, type PublicationsMakeResult } from '@nexgile/platform-client/internal'
import { ArtifactExportError, ArtifactPageNotBuiltError, type PublishedPage } from '@nexgile/server-core/artifacts/published-page'
import { getArtifactService } from '@nexgile/server-core/artifacts/service'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { ArtifactStoreError } from '@nexgile/shared/artifacts/store'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { madeFiles, PUBLICATIONS_FEATURE, registerPublicationHandlers, RunnerPublications } from '../publications.ts'

const NAME = 'Umsätze 📊 der Filialen'
const lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) }) })
afterAll(() => {
  restoreLog()
  expect(lines.length).toBeGreaterThan(5)
  expect(lines.join('\n')).not.toContain('Filialen')
})

let dir: string
let now: number
let drawn: number
let full: boolean
let mayLeave = true
let page: () => PublishedPage | Promise<PublishedPage>
let runner: RunnerPublications
const base: PublishedPage = { id: 'c1', name: NAME, type: 'html', version: 3, html: `<p>${NAME}`, collections: [], declares: [], needs: [], keys: [], personal: [] }
const rows = [{ name: 'notes', rows: [{ id: 'a', data: { text: 'ü' }, updatedAt: '2027-01-01T00:00:00.000Z', by: 'user' as const }] }]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-publications-'))
  now = 1_000_000
  drawn = 0
  full = false
  mayLeave = true
  page = () => base
  runner = new RunnerPublications({ configDir: dir, workspace: () => ({ id: 'w', rootPath: dir }), diskFull: () => full, mayLeave: async () => mayLeave, used: () => {}, now: () => now, draw: async () => { drawn += 1; return page() } })
})
afterEach(() => {
  setDisabledFeatures([])
  rmSync(dir, { recursive: true, force: true })
})

const made = (result: PublicationsMakeResult): PublicationMade => PublicationMade.parse(result)
async function whole(of: PublicationMade, file: 'page' | 'rows'): Promise<Buffer> {
  const size = file === 'page' ? of.pageBytes : of.rowsBytes
  const pieces: Buffer[] = []
  for (let offset = 0; offset < size; offset += PUBLICATION_PIECE_BYTES) pieces.push(Buffer.from((await runner.piece({ makeId: of.makeId, file, offset })).base64!, 'base64'))
  return Buffer.concat(pieces)
}

describe('make and piece', () => {
  it('the page and the rows, byte for byte, with the hash of both', async () => {
    page = () => ({ ...base, html: `${NAME}${'x'.repeat(PUBLICATION_PIECE_BYTES)}`, collections: rows, declares: ['db'], needs: ['files'], keys: [{ label: 'a key', line: 2 }], personal: [{ kind: 'email', count: 1, lines: [1] }] })
    const one = made(await runner.make({ creationId: 'c1' }))
    expect(one).toMatchObject({ creationId: 'c1', name: NAME, type: 'html', version: 3, declares: ['db'], needs: ['files'], keys: [{ label: 'a key', line: 2 }], personal: [{ kind: 'email', count: 1, lines: [1] }] })
    const [html, kept] = [await whole(one, 'page'), await whole(one, 'rows')]
    expect(html.toString()).toBe(`${NAME}${'x'.repeat(PUBLICATION_PIECE_BYTES)}`)
    expect(JSON.parse(kept.toString())).toEqual(rows)
    expect(createHash('sha256').update(html).update('\0').update(kept).digest('hex')).toBe(one.sha256)
    await expect(runner.piece({ makeId: one.makeId, file: 'page', offset: one.pageBytes })).rejects.toThrow('past the end')
    expect(await runner.piece({ makeId: randomUUID(), file: 'page', offset: 0 })).toEqual({ base64: null })
  })

  it('the page that a person looked at is still there after the creation changed', async () => {
    const seen = made(await runner.make({ creationId: 'c1' }))
    page = () => ({ ...base, version: 4, html: 'other' })
    expect(made(await runner.make({ creationId: 'c1', sha256: seen.sha256 })).makeId).toBe(seen.makeId)
    expect((await whole(seen, 'page')).toString()).toBe(base.html)
    expect(made(await runner.make({ creationId: 'c1' }))).toMatchObject({ version: 4 })
    // Of another creation it is not taken, whatever hash somebody names
    expect(made(await runner.make({ creationId: 'c2', sha256: seen.sha256 })).makeId).not.toBe(seen.makeId)
  })

  it('kept for a quarter of an hour after somebody asked last, and eight at the most', async () => {
    const one = made(await runner.make({ creationId: 'c1' }))
    now += PUBLICATION_MADE_KEPT_MS - 1
    expect((await runner.piece({ makeId: one.makeId, file: 'page', offset: 0 })).base64).not.toBeNull()
    now += PUBLICATION_MADE_KEPT_MS + 1
    page = () => ({ ...base, html: 'newer' })
    await runner.make({ creationId: 'c1' })
    expect(await runner.piece({ makeId: one.makeId, file: 'page', offset: 0 })).toEqual({ base64: null })
    expect(await madeFiles(dir)).toHaveLength(1)
    for (let i = 0; i < 12; i++) {
      now += 1
      await runner.make({ creationId: `d${i}` })
    }
    expect((await madeFiles(dir)).length).toBeLessThanOrEqual(8)
    await runner.tidy()
    expect(await madeFiles(dir)).toEqual([])
  })

  it('two who look at once: drawn once', async () => {
    const { promise, resolve } = Promise.withResolvers<PublishedPage>()
    page = () => promise
    const both = [runner.make({ creationId: 'c1' }), runner.make({ creationId: 'c1' })]
    resolve(base)
    const [a, b] = (await Promise.all(both)).map(made)
    expect([drawn, a!.makeId === b!.makeId]).toEqual([1, true])
  })

  it('a page that takes long is drawn once for each version', async () => {
    let from: string | null = 'version 3'
    runner = new RunnerPublications({ configDir: dir, workspace: () => ({ id: 'w', rootPath: dir }), diskFull: () => full, mayLeave: async () => mayLeave, used: () => {}, now: () => now, draw: async () => (drawn++, page()), drawnFrom: async () => from })
    const first = made(await runner.make({ creationId: 'c1' }))
    expect(made(await runner.make({ creationId: 'c1' }))).toEqual(first)
    expect(drawn).toBe(1)
    // Another creation that is like it, another version, a rule that forbids it now, and one that was forgotten
    await runner.make({ creationId: 'c2' })
    expect(drawn).toBe(2)
    from = 'version 4'
    expect(made(await runner.make({ creationId: 'c1' })).makeId).not.toBe(first.makeId)
    expect(drawn).toBe(3)
    mayLeave = false
    expect(await runner.make({ creationId: 'c1' })).toEqual({ state: 'none', problem: 'not_allowed' })
    mayLeave = true
    now += PUBLICATION_MADE_KEPT_MS + 1
    await runner.make({ creationId: 'c1' })
    expect(drawn).toBe(4)
  })

  it('why there is none', async () => {
    const problem = async () => ((await runner.make({ creationId: 'c1' })) as { problem?: string }).problem
    page = () => { throw new ArtifactPageNotBuiltError(1) }
    expect(await problem()).toBe('not_built')
    page = () => { throw new ArtifactStoreError('not_found', 'no') }
    expect(await problem()).toBe('not_found')
    page = () => { throw new ArtifactExportError('unreadable', 'no') }
    expect(await problem()).toBe('unreadable')
    page = () => ({ ...base, html: 'x'.repeat(PUBLICATION_LIMITS.pageBytes + 1) })
    expect(await problem()).toBe('too_large')
    page = () => base
    full = true
    expect(await problem()).toBe('disk_full')
    full = false
    mayLeave = false
    expect(await problem()).toBe('not_allowed')
    mayLeave = true
    page = () => { throw new TypeError('a mistake of ours') }
    await expect(runner.make({ creationId: 'c1' })).rejects.toThrow('a mistake of ours')
    page = () => base
    expect(await problem()).toBeUndefined()
  })

  it('half a surrogate in the page: the bytes and the hash agree', async () => {
    page = () => ({ ...base, html: 'a\ud83db' })
    const one = made(await runner.make({ creationId: 'c1' }))
    expect((await whole(one, 'page')).toString()).toBe('a\ufffdb')
  })
})

describe('the calls', () => {
  const PERSON = randomUUID()
  const handlers = new Map<string, HandlerFn>()
  const call = (channel: string, args: unknown, userId: string | null = PERSON) =>
    handlers.get(channel)!({ principal: { kind: 'platform', ...(userId && { actingFor: { sub: userId } }) } } as unknown as RequestContext, args)
  const server = { handle: (channel: string, fn: HandlerFn) => handlers.set(channel, fn) } as unknown as RpcServer

  it('for a person of the platform, and for nobody else', async () => {
    registerPublicationHandlers(server, runner)
    const one = made((await call(RPC_CHANNELS.publications.MAKE, { creationId: 'c1' })) as PublicationsMakeResult)
    expect(await call(RPC_CHANNELS.publications.PIECE, { makeId: one.makeId, file: 'page', offset: 0 })).toEqual({ base64: Buffer.from(base.html).toString('base64') })
    await expect((async () => call(RPC_CHANNELS.publications.MAKE, { creationId: 'c1' }, null))()).rejects.toThrow('published for a person')
    await expect((async () => call(RPC_CHANNELS.publications.PIECE, { makeId: one.makeId, file: 'page', offset: 0 }, null))()).rejects.toThrow('published for a person')
  })

  it('arguments that are none, and the switch', async () => {
    registerPublicationHandlers(server, runner)
    for (const args of [undefined, {}, { creationId: '../x' }, { creationId: 'c1', more: 1 }, { creationId: 'c1', sha256: 'no' }]) await expect((async () => call(RPC_CHANNELS.publications.MAKE, args))()).rejects.toThrow()
    for (const args of [{ makeId: '../../x', file: 'page', offset: 0 }, { makeId: randomUUID(), file: 'config.json', offset: 0 }, { makeId: randomUUID(), file: 'page', offset: -1 }]) {
      await expect((async () => call(RPC_CHANNELS.publications.PIECE, args))()).rejects.toThrow()
    }
    expect(drawn).toBe(0)
    setDisabledFeatures([PUBLICATIONS_FEATURE])
    await expect(runner.make({ creationId: 'c1' })).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
  })

  it('a runner without it says so', async () => {
    registerPublicationHandlers(server, null)
    await expect((async () => call(RPC_CHANNELS.publications.MAKE, { creationId: 'c1' }))()).rejects.toThrow()
  })
})

it('the whole way over a real store', async () => {
  const written = await getArtifactService().create({ id: 'w', rootPath: dir }, { name: NAME, type: 'doc', icon: 'note', description: 'A document.', content: '# Umsätze\n\nMehr als im Mai.' } as never, { kind: 'agent', facts: { sessionId: 'chat-1', turnId: 'm1' } } as never)
  if (!('config' in written)) throw new Error(JSON.stringify(written))
  const { config } = written
  const real = new RunnerPublications({ configDir: dir, workspace: () => ({ id: 'w', rootPath: dir }), diskFull: () => false, used: () => {} })
  const answer = await real.make({ creationId: config.id })
  expect(answer.state).toBe('made')
  const one = made(answer)
  expect(one).toMatchObject({ name: NAME, type: 'doc', version: 1, rowsBytes: 0 })
  expect(Buffer.from((await real.piece({ makeId: one.makeId, file: 'page', offset: 0 })).base64!, 'base64').toString()).toContain('Mehr als im Mai.')
})
