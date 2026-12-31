/** The second place of a region (RDY-7), as a folder and as buckets: the same words mean the same in both, the Runtime's own key deletes nothing there, and the key of a machine beside it writes nothing. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { encodedPath, signedHeaders, type Access } from '../../aws.ts'
import { bucketOf, bucketsOf } from '../../buckets.ts'
import { madeUpS3, type MadeUpS3 } from '../../__tests__/made-up-s3.ts'
import { type CopiesPlace, copiesPlaceOf } from '../place.ts'

const [A, B] = ['0190aaaa-0000-7000-8000-000000000001', '0190aaaa-0000-7000-8000-000000000002']
const FILES = ['base/one/data', 'base/one/head', 'files/a b/1', 'files/a-b/1', 'files/a/1', 'files/a/2', 'gone/a', 'log/x/000000010000000000000001']
let folder: string
let s3: MadeUpS3
const config = () => ({ address: s3.url, usersAddress: `${s3.url}/`, region: 'eu-west-1', access: s3.admin })
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'copies-'))
  s3 = madeUpS3()
})
afterAll(async () => {
  s3.stop()
  await rm(folder, { recursive: true, force: true })
})

/** What a machine asks with its key. */
const ask = async (method: 'GET' | 'PUT' | 'DELETE', id: string, key: string, access: Access, body = ''): Promise<number> => {
  const path = `/${bucketOf(id, 'copies')}${key === '' ? '' : `/${encodedPath(key)}`}`
  const answer = await fetch(`${s3.url}${path}`, { method, ...(body && { body }), headers: signedHeaders({ method, host: new URL(s3.url).host, path, body }, access, { service: 's3', region: 'eu-west-1', now: new Date() }) })
  await answer.arrayBuffer()
  return answer.status
}
const namesIn = async (place: CopiesPlace, id: string, prefix = ''): Promise<string[]> => (await Array.fromAsync(place.list(id, prefix))).map(({ key }) => key)

const PLACES = {
  folder: { place: () => copiesPlaceOf({ folder })!, async write(id: string, key: string, body: string) {
    const path = join(folder, id, key)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, body)
  } },
  buckets: { place: () => copiesPlaceOf({ buckets: config() })!, async write(id: string, key: string, body: string) { expect(await ask('PUT', id, key, s3.admin, body)).toBe(200) } },
} as const

for (const kind of ['folder', 'buckets'] as const) {
  describe(`as ${kind}`, () => {
    const { place: placeOf, write } = PLACES[kind]
    test('what lies there comes in the order of its names, by its beginning, and only of this Runtime', async () => {
      const place = placeOf()
      for (const id of [A, B]) await place.make(id)
      // in another order than they are listed
      for (const key of [...FILES].reverse()) await write(A, key, `of ${key}`)
      await write(B, 'base/other/head', 'x')
      expect(await namesIn(place, A)).toEqual(FILES)
      expect(await namesIn(place, A, 'files/a/')).toEqual(['files/a/1', 'files/a/2'])
      expect(await namesIn(place, A, 'nothing/')).toEqual([])
      const [first] = await Array.fromAsync(place.list(A, 'base/one/'))
      expect(first!.bytes).toBe('of base/one/data'.length)
      expect(Math.abs(first!.at.getTime() - Date.now())).toBeLessThan(60_000)
    })

    test('one file goes, also twice; then everything of this Runtime, and nothing of another one', async () => {
      const place = placeOf()
      await place.drop(A, 'files/a b/1')
      await place.drop(A, 'files/a b/1')
      expect(await namesIn(place, A)).toEqual(FILES.filter((key) => key !== 'files/a b/1'))
      expect(await place.remove(A)).toBe(FILES.length - 1)
      expect([await namesIn(place, A), await namesIn(place, B)]).toEqual([[], ['base/other/head']])
      // a program that was stopped in between comes again
      expect(await place.remove(A)).toBe(0)
      expect(await place.remove(B)).toBe(1)
    })
  })
}

test('there is none where none is set', () => expect(copiesPlaceOf(null)).toBeNull())

test('a folder says when a file was written', async () => {
  await PLACES.folder.write(A, 'since/one', 'x')
  const then = new Date(Date.UTC(2026, 10, 1))
  await utimes(join(folder, A, 'since/one'), then, then)
  expect((await Array.fromAsync(copiesPlaceOf({ folder })!.list(A, '')))[0]!.at).toEqual(then)
  await copiesPlaceOf({ folder })!.remove(A)
  expect(await readdir(folder)).toEqual([])
})

test('the key of the Runtime writes and reads and deletes nothing, the one beside it only reads, and neither opens another place', async () => {
  const place = copiesPlaceOf({ buckets: config() })!
  const files = bucketsOf(config())
  const [mine, other] = [await place.make(A), await place.make(B)]
  const [writer, reader] = [mine.writer!, mine.reader!]
  const ofFiles = await files.make(A)
  expect(place.at(A, reader)).toEqual({ bucket: { endpoint: s3.url, region: 'eu-west-1', name: bucketOf(A, 'copies'), ...reader } })
  expect([await ask('PUT', A, 'base/one/head', writer, 'x'), await ask('GET', A, 'base/one/head', writer), await ask('GET', A, 'base/one/head', reader)]).toEqual([200, 200, 200])
  // whoever breaks into the Runtime does not reach its copies
  expect([await ask('DELETE', A, 'base/one/head', writer), await ask('DELETE', A, '', writer)]).toEqual([403, 403])
  expect([await ask('PUT', A, 'base/one/head', reader, 'y'), await ask('DELETE', A, 'base/one/head', reader)]).toEqual([403, 403])
  // not those of others, and not with the key of the files
  for (const key of [other.writer!, other.reader!, ofFiles]) expect([await ask('GET', A, 'base/one/head', key), await ask('PUT', A, 'base/one/head', key, 'y')]).toEqual([403, 403])
  // made once more, the keys of before open nothing
  const again = await place.make(A)
  expect([await ask('GET', A, 'base/one/head', writer), await ask('GET', A, 'base/one/head', reader), await ask('GET', A, 'base/one/head', again.reader!)]).toEqual([403, 403, 200])
  expect(await place.remove(A)).toBe(1)
  for (const key of [again.writer!, again.reader!]) expect(await ask('GET', A, 'base/one/head', key)).toBe(403)
  await Promise.all([place.remove(B), files.remove(A)])
  expect([s3.buckets.size, s3.users.size]).toEqual([0, 0])
})
