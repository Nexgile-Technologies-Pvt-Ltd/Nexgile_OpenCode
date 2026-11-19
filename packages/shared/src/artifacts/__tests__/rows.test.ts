/**
 * ART-46 (#279): the rows a page keeps, beside its versions: limits, all-or-none batches, and
 * what survives a restart.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ARTIFACT_ROW_LIMITS,
  ArtifactRowsError,
  artifactRowsFile,
  checkRowWrites,
  isRowName,
  readArtifactCollection,
  readArtifactRow,
  readArtifactRows,
  writeArtifactRows,
} from '../rows'
import { createArtifact, readArtifactConfig } from '../store'

let root: string
let id: string

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'artifact-rows-'))
  const created = await createArtifact(root, {
    type: 'html',
    name: 'Bug tracker',
    description: 'Open bugs.',
    icon: 'bug',
    content: '<!doctype html><html><head><title>Bugs</title></head><body></body></html>',
    owner: { kind: 'session', sessionId: 'chat-1' },
    provenance: { sessionId: 'chat-1', turnId: 'msg-1', place: 'chat', createdBy: 'agent' },
    author: 'agent',
  } as never)
  id = created.config.id
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const failure = async (promise: Promise<unknown>): Promise<ArtifactRowsError> => {
  try {
    await promise
  } catch (error) {
    if (error instanceof ArtifactRowsError) return error
    throw error
  }
  throw new Error('expected a refusal')
}

describe('names', () => {
  it('take 1 to 64 letters, digits, "_", "-" or "." ("." not first)', () => {
    for (const ok of ['bugs', 'a', 'Bug_2', 'bugs-open', 'v1.2', '_x', '-x', 'x'.repeat(64)]) expect({ ok, valid: isRowName(ok) }).toEqual({ ok, valid: true })
    for (const bad of ['', '.hidden', 'x'.repeat(65), 'a b', 'a/b', 'é', 42, null]) expect({ bad, valid: isRowName(bad) }).toEqual({ bad, valid: false })
  })
})

describe('checkRowWrites', () => {
  it('turns ops into writes and names the one that is not', () => {
    expect(checkRowWrites([{ op: 'add', collection: 'bugs', data: { title: 'Crash' } }])).toEqual([{ op: 'add', collection: 'bugs', data: { title: 'Crash' } }])
    expect(() => checkRowWrites([])).toThrow('No write was given.')
    expect(() => checkRowWrites([{ op: 'add', collection: 'bugs', data: 1 }, { op: 'nope', collection: 'bugs' }])).toThrow('write 2 has no op')
    expect(() => checkRowWrites([{ op: 'update', collection: 'bugs', id: 'a', data: 3 }])).toThrow('must be an object of the fields to change')
  })

  it('takes JSON values only', () => {
    for (const data of [undefined, Number.NaN, Infinity, () => 1, new Date(), new Map(), { a: undefined }, [1, undefined]]) {
      expect(() => checkRowWrites([{ op: 'add', collection: 'c', data }])).toThrow('is not a JSON value')
    }
    let deep: unknown = 1
    for (let i = 0; i < ARTIFACT_ROW_LIMITS.depth + 1; i++) deep = [deep]
    expect(() => checkRowWrites([{ op: 'add', collection: 'c', data: deep }])).toThrow('levels deep')
    let ok: unknown = 1
    for (let i = 0; i < ARTIFACT_ROW_LIMITS.depth - 1; i++) ok = [ok]
    expect(() => checkRowWrites([{ op: 'add', collection: 'c', data: ok }])).not.toThrow()
  })

  it('refuses a 65 KB row naming the limit, and more than 100 writes', () => {
    const big = { text: 'x'.repeat(65 * 1024) }
    expect(() => checkRowWrites([{ op: 'add', collection: 'c', data: big }])).toThrow('a row holds at most 64 KB')
    const many = Array.from({ length: 101 }, () => ({ op: 'add', collection: 'c', data: 1 }))
    expect(() => checkRowWrites(many)).toThrow('one batch takes at most 100')
  })
})

describe('writeArtifactRows', () => {
  it('adds, sets, updates and deletes; makes no version; survives a restart', async () => {
    let n = 0
    const random = () => `r${++n}`
    const now = () => '2026-11-19T10:00:00.000Z'
    const first = await writeArtifactRows(root, id, [
      { op: 'add', collection: 'bugs', data: { title: 'Crash on save', open: true } },
      { op: 'add', collection: 'bugs', data: { title: 'Typo', open: true } },
      { op: 'set', collection: 'people', id: 'ana', data: { name: 'Ana' } },
    ], 'user', { random, now })
    expect(first).toEqual({ rev: 1, added: ['r1', 'r2'], collections: ['bugs', 'people'] })

    const second = await writeArtifactRows(root, id, [
      { op: 'update', collection: 'bugs', id: 'r1', data: { open: false } },
      { op: 'delete', collection: 'bugs', id: 'r2' },
    ], 'agent', { now })
    expect(second).toEqual({ rev: 2, added: [], collections: ['bugs'] })

    expect((await readArtifactConfig(root, id)).currentVersion).toBe(1)
    // A fresh read from disk is what a restarted app sees
    expect(await readArtifactRows(root, id)).toEqual({
      rev: 2,
      collections: [
        { name: 'bugs', rows: [{ id: 'r1', data: { title: 'Crash on save', open: false }, updatedAt: now(), by: 'agent' }] },
        { name: 'people', rows: [{ id: 'ana', data: { name: 'Ana' }, updatedAt: now(), by: 'user' }] },
      ],
    })
    expect(await readArtifactRow(root, id, 'people', 'ana')).toMatchObject({ data: { name: 'Ana' } })
    expect(await readArtifactRow(root, id, 'people', 'bo')).toBeUndefined()
    expect(await readArtifactCollection(root, id, 'nothing')).toEqual({ rev: 2, rows: [] })
  })

  it('applies none of a batch when one write is refused', async () => {
    await writeArtifactRows(root, id, [{ op: 'set', collection: 'bugs', id: 'keep', data: { title: 'Keep me' } }], 'user')
    const before = readFileSync(artifactRowsFile(root, id), 'utf8')
    // The third write updates a row that is not there
    const error = await failure(writeArtifactRows(root, id, [
      { op: 'add', collection: 'bugs', data: { title: 'One' } },
      { op: 'delete', collection: 'bugs', id: 'keep' },
      { op: 'update', collection: 'bugs', id: 'missing', data: { open: false } },
    ], 'agent'))
    expect(error.code).toBe('not_found')
    expect(error.message).toContain('Write 3')
    expect(readFileSync(artifactRowsFile(root, id), 'utf8')).toBe(before)
    // A write that is not one (checked before anything is read)
    const bad = await failure(writeArtifactRows(root, id, [
      { op: 'add', collection: 'bugs', data: { title: 'Two' } },
      { op: 'add', collection: '.bad', data: 1 },
    ], 'agent'))
    expect(bad.code).toBe('bad_request')
    expect(readFileSync(artifactRowsFile(root, id), 'utf8')).toBe(before)
  })

  it('keeps all rows under 4 MB and at most 64 collections', async () => {
    const row = { text: 'x'.repeat(60 * 1024) }
    for (let batch = 0; batch < 6; batch++) {
      await writeArtifactRows(root, id, Array.from({ length: 10 }, () => ({ op: 'add', collection: 'big', data: row })), 'user')
    }
    const before = readFileSync(artifactRowsFile(root, id), 'utf8')
    const error = await failure(writeArtifactRows(root, id, Array.from({ length: 10 }, () => ({ op: 'add', collection: 'big', data: row })), 'user'))
    expect(error.code).toBe('too_large')
    expect(error.message).toContain('over 4 MB')
    expect(readFileSync(artifactRowsFile(root, id), 'utf8')).toBe(before)

    const other = await createArtifact(root, {
      type: 'html', name: 'Other tracker page', description: 'Other.', icon: 'list', content: '<!doctype html><html><head><title>x</title></head><body></body></html>',
      owner: { kind: 'session', sessionId: 'chat-1' }, provenance: { sessionId: 'chat-1', turnId: 'm', place: 'chat', createdBy: 'agent' }, author: 'agent',
    } as never)
    await writeArtifactRows(root, other.config.id, Array.from({ length: 64 }, (_, i) => ({ op: 'add', collection: `c${i}`, data: i })), 'user')
    const tooMany = await failure(writeArtifactRows(root, other.config.id, [{ op: 'add', collection: 'c64', data: 64 }], 'user'))
    expect(tooMany.message).toContain('at most 64 collections')
  })

  it('a delete of a row that is not there changes nothing', async () => {
    expect(await writeArtifactRows(root, id, [{ op: 'delete', collection: 'bugs', id: 'none' }], 'user')).toEqual({ rev: 0, added: [], collections: [] })
    expect(existsSync(artifactRowsFile(root, id))).toBe(false)
  })

  it('keeps a name like __proto__ as a name', async () => {
    await writeArtifactRows(root, id, [{ op: 'set', collection: '__proto__', id: 'constructor', data: { polluted: true } }], 'user')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(await readArtifactRow(root, id, '__proto__', 'constructor')).toMatchObject({ data: { polluted: true } })
  })

  it('refuses an artifact that does not exist, a file it cannot read and one from a newer app', async () => {
    expect((await failure(writeArtifactRows(root, 'no-such-artifact', [{ op: 'add', collection: 'c', data: 1 }], 'user'))).code).toBe('not_found')
    writeFileSync(artifactRowsFile(root, id), '{ torn')
    expect((await failure(readArtifactRows(root, id))).code).toBe('unreadable')
    writeFileSync(artifactRowsFile(root, id), JSON.stringify({ rowsVersion: 99, rev: 1, next: 1, collections: {} }))
    expect((await failure(writeArtifactRows(root, id, [{ op: 'add', collection: 'c', data: 1 }], 'user'))).code).toBe('newer')
  })

  it('writes one batch after another, never interleaved', async () => {
    const batches = Array.from({ length: 20 }, (_, i) => writeArtifactRows(root, id, [{ op: 'add', collection: 'log', data: i }], 'user'))
    const revs = (await Promise.all(batches)).map((written) => written.rev).sort((a, b) => a - b)
    expect(revs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect((await readArtifactCollection(root, id, 'log')).rows.map((row) => row.data)).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })
})
