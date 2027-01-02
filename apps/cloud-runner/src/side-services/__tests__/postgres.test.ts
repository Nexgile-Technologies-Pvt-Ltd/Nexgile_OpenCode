/** What the runner writes beside the files of a PostgreSQL (MCH-6). The server itself is tried in the runner's image. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Postgres } from '../postgres.ts'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'side-postgres-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('a program in the server may write in its folder, and a link that it leaves there leads the runner to no file of its own', async () => {
  const data = join(root, 'data')
  mkdirSync(data)
  const hidden = join(root, 'hidden')
  writeFileSync(hidden, 'of the runner')
  symlinkSync(hidden, join(data, 'nexgile.conf'))
  const server = new Postgres({
    launch: (() => { throw new Error('nothing is launched here') }) as never,
    home: join(root, 'home'), version: '17', data, run: join(root, 'run'), own: root, password: 'a', adminPassword: 'b', say: () => {}, crashed: () => {},
  })
  await expect(server.start()).rejects.toThrow('nothing is launched here')
  expect(readFileSync(hidden, 'utf8')).toBe('of the runner')
  expect(lstatSync(join(data, 'nexgile.conf')).isFile()).toBe(true)
  expect(readFileSync(join(data, 'nexgile.conf'), 'utf8')).toContain('max_connections')
})
