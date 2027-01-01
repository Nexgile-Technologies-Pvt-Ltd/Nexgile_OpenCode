/** CTL-10 (#2390): `update.sh` with a made-up `docker` that writes down what it was asked and fails where a test says so. The walk runs it with a real one. */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'update-'))
const at = (name: string) => join(dir, 'cowork', name)
const compose = (version: string) => `name: cowork\nx-version: "${version}"\n`
const DOCKER = `#!/bin/sh
echo "$*" | sed "s/^compose --progress quiet //; s/^--project-directory . -f versions\\/\\([^/]*\\)\\/compose.yaml/\\1:/" >> "$SAID"
case "$*" in *"$FAILS"*) exit 1 ;; esac
`

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true })
  for (const version of ['1', '2']) {
    mkdirSync(at(`versions/${version}`), { recursive: true })
    writeFileSync(at(`versions/${version}/compose.yaml`), compose(version))
  }
  writeFileSync(at('compose.yaml'), compose('1'))
  copyFileSync(join(import.meta.dir, '../update.sh'), at('update.sh'))
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin/docker'), DOCKER, { mode: 0o755 })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function update(to: string[], fails = 'nothing of it'): { code: number; out: string; said: string[]; runs: string } {
  const said = join(dir, 'said')
  const done = Bun.spawnSync(['sh', at('update.sh'), ...to], { cwd: tmpdir(), env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, SAID: said, FAILS: fails } })
  return { code: done.exitCode, out: `${done.stdout}${done.stderr}`, said: existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n') : [], runs: readFileSync(at('compose.yaml'), 'utf8') }
}

const onWindows = process.platform === 'win32'

test.skipIf(onWindows)('the tables come first, then one copy of the platform after the other, and everything else last', () => {
  const { code, out, said, runs } = update(['2'])
  expect([code, runs]).toEqual([0, compose('2')])
  expect(said.map((line) => line.replace(/ --wait.*?(?= platform|$)/, ''))).toEqual([
    '2: --profile machine --profile by-hand pull --quiet --policy missing', '2: run --rm --no-deps prepare', '2: run --rm --no-deps logins', '2: run --rm --no-deps migrate', '2: run --rm --no-deps buckets',
    '2: up -d --no-deps platform-1', '2: up -d --no-deps platform-2', 'up -d',
  ])
  expect(out).toContain('Back: sh update.sh 1')
})

test.skipIf(onWindows)('whatever fails before the first copy answers: the version that runs goes on, and its copy comes back', () => {
  for (const step of ['pull', 'prepare', 'logins', 'migrate', 'buckets']) {
    const { code, out, said, runs } = update(['2'], step)
    expect([step, code, runs]).toEqual([step, 1, compose('1')])
    expect(out).toContain('Nothing changed: version 1 goes on.')
    expect(said.filter((line) => line.includes('up -d'))).toEqual([])
    rmSync(join(dir, 'said'))
  }
  const { code, said, runs } = update(['2'], 'versions/2/compose.yaml up')
  expect([code, runs]).toEqual([1, compose('1')])
  expect(said.at(-1)).toStartWith('up -d --no-deps')
  expect(said.some((line) => line.endsWith('platform-2'))).toBe(false)
})

test.skipIf(onWindows)('a version that is not there is refused before anything is asked', () => {
  for (const to of [[], ['3'], ['../1'], ['']]) {
    const { code, out, said } = update(to)
    expect([to, code, said]).toEqual([to, 2, []])
    expect(out).toContain('versions/ holds 1 2')
  }
})
