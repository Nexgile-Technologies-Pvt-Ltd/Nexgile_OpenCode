/** CTL-10 (#2390): `database/start.sh` with a made-up `docker-entrypoint.sh`. The walk kills a real first start. */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'database-'))
const [data, backup] = [join(dir, 'data'), join(dir, 'backup')]
const now = join(data, 'now')
const put = (path: string, words = '') => (mkdirSync(join(path, '..'), { recursive: true }), writeFileSync(path, words))

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  put(join(dir, 'start.sh'), readFileSync(join(import.meta.dir, '../database/start.sh'), 'utf8').replaceAll('/var/lib/postgresql', dir))
  // `install` gives the folders to a user that only the image has
  put(join(dir, 'bin/install'), '#!/bin/sh\nfor one; do case $one in /*) mkdir -p "$one" ;; esac; done\n')
  put(join(dir, 'bin/docker-entrypoint.sh'), '#!/bin/sh\necho "starts: $*"\n')
  for (const name of readdirSync(join(dir, 'bin'))) chmodSync(join(dir, 'bin', name), 0o755)
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function start(): { code: number; out: string } {
  const done = Bun.spawnSync(['sh', join(dir, 'start.sh'), 'postgres', '-cssl=on'], { env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, PGDATA: now } })
  return { code: done.exitCode, out: `${done.stdout}${done.stderr}` }
}

const onWindows = process.platform === 'win32'

test.skipIf(onWindows)('a new installation and one that was made start, and nothing is moved', () => {
  expect(start()).toEqual({ code: 0, out: 'starts: postgres -cssl=on\n' })
  put(join(now, 'PG_VERSION'), '17')
  put(join(now, 'made'))
  expect(start()).toEqual({ code: 0, out: 'starts: postgres -cssl=on\n' })
  expect(readdirSync(data)).toEqual(['now'])
})

test.skipIf(onWindows)('a database whose first start ended half way is made again, as often as it happens', () => {
  for (const [name, words] of [['PG_VERSION', 'first'], ['base/1', 'second']] as const) {
    put(join(now, name), words)
    const { code, out } = start()
    expect(code).toBe(0)
    expect(out).toContain('it is made again')
    expect(out).toContain('starts: postgres -cssl=on')
    expect(existsSync(now)).toBe(false)
    expect(readFileSync(join(data, 'unfinished', name), 'utf8')).toBe(words)
  }
  expect(readdirSync(join(data, 'unfinished'))).toEqual(['base'])
})

test.skipIf(onWindows)('where there are copies nothing is made again: a database without the mark goes on, one that is gone is named', () => {
  mkdirSync(join(backup, 'base/20270101T000000Z'), { recursive: true })
  put(join(now, 'PG_VERSION'), '17')
  expect(start()).toEqual({ code: 0, out: 'starts: postgres -cssl=on\n' })
  rmSync(now, { recursive: true })
  const gone = start()
  expect(gone.code).toBe(1)
  expect(gone.out).toContain('restore latest')
})

test('the mark is the last step of the first start, and the image runs it', () => {
  expect(readFileSync(join(import.meta.dir, '../compose.yaml'), 'utf8')).toContain('./database/made.sh:/docker-entrypoint-initdb.d/made.sh:ro')
  expect(readFileSync(join(import.meta.dir, '../database/made.sh'), 'utf8')).toContain('touch "$PGDATA/made"')
})
