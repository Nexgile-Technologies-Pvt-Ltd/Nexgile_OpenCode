/** What commands see of the databases (MCH-6), and the script that fills one. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandOptions } from '../../environment/run-command.ts'
import { databasesInstalled, offerClients, offerPorts, prepareServicesFolder, servicesFiles, writeVariables, type ServicesFiles } from '../folder.ts'
import { scriptRunner } from '../run-script.ts'

let root: string
let files: ServicesFiles
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'services-folder-'))
  files = servicesFiles(join(root, 'run'))
  prepareServicesFolder(files)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the folder', () => {
  test('is new with each start of the runner, and holds the passwords of the servers beside what commands see', () => {
    writeFileSync(join(files.own, 'old'), 'x')
    writeFileSync(join(files.ports, '5432'), '')
    prepareServicesFolder(files)
    expect(readdirSync(files.own)).toEqual([])
    expect(readdirSync(files.ports)).toEqual([])
    if (process.platform !== 'win32') expect(statSync(files.own).mode & 0o777).toBe(0o700)
    expect(files.own.startsWith(`${files.shared}/`)).toBe(false)
  })
  test('ports come and go one by one; what is no port stays', () => {
    writeFileSync(join(files.ports, 'ports.sock'), '')
    offerPorts(files, [5432, 6379])
    const { ino } = statSync(join(files.ports, '5432'))
    offerPorts(files, [5432, 3306])
    expect(readdirSync(files.ports).sort()).toEqual(['3306', '5432', 'ports.sock'])
    // Not made anew: a bridge that watches the folder would close it for a moment
    expect(statSync(join(files.ports, '5432')).ino).toBe(ino)
  })
  test('the variables are a whole file at any moment, and none when there are none', () => {
    writeVariables(files, [{ name: 'A', value: '1' }])
    expect(JSON.parse(readFileSync(files.variables, 'utf8'))).toEqual({ A: '1' })
    writeVariables(files, [])
    expect(readdirSync(files.shared).sort()).toEqual(['bin', 'ports', 'run'])
  })
  // The programs are scripts of the image, which is Linux; a computer with Windows has no databases beside a workspace (docs/cloud/own-machines-windows-macos.md)
  test.skipIf(process.platform === 'win32')('programs of those that are on; MySQL\'s know who they are, unless somebody says it', () => {
    const home = join(root, 'home')
    mkdirSync(join(home, 'bin'), { recursive: true })
    for (const name of ['mysql', 'mysqldump', 'redis-cli']) writeFileSync(join(home, 'bin', name), '#!/bin/sh\necho "$@"\n', { mode: 0o755 })
    mkdirSync(join(home, 'lib/postgresql/16/bin'), { recursive: true })
    writeFileSync(join(home, 'lib/postgresql/16/bin/pg_dump'), '', { mode: 0o755 })
    offerClients(files, home, { postgres: { port: 5432, version: '16' }, mysql: { port: 3306, version: '8.4' } })
    expect(readlinkSync(join(files.bin, 'psql'))).toBe(join(home, 'bin/psql'))
    // A dump of the newest program does not go into an older server
    expect(readlinkSync(join(files.bin, 'pg_dump'))).toBe(join(home, 'lib/postgresql/16/bin/pg_dump'))
    expect(existsSync(join(files.bin, 'redis-cli'))).toBe(false)
    const says = (name: string) => (...args: string[]) => Bun.spawnSync([join(files.bin, name), ...args]).stdout.toString().trim()
    const said = says('mysql')
    expect(said('-e', 'select 1')).toBe(`--defaults-extra-file=${join(files.shared, 'my.cnf')} -e select 1`)
    expect(said('--no-defaults', '-u', 'x')).toBe('--no-defaults -u x')
    expect(readFileSync(join(files.shared, 'my.cnf'), 'utf8')).toBe('[client]\nuser=app\nhost=127.0.0.1\n')
    offerClients(files, home, { redis: { port: 6399, version: '7' } })
    expect(says('redis-cli')('GET', 'a  b')).toBe('-p 6399 GET a  b')
    expect(existsSync(join(files.bin, 'psql'))).toBe(false)
    offerClients(files, home, {})
    expect(readdirSync(files.bin)).toEqual([])
  })
  test('an image without the programs has no databases', () => {
    expect(databasesInstalled(join(root, 'nothing'))).toBe(false)
  })
})

describe('the script that fills one', () => {
  const run = (script: string, end: { exitCode: number | null; problem?: string } = { exitCode: 0 }) => {
    const seen: { argv: string[]; o: CommandOptions }[] = []
    const lines: string[] = []
    let stopped = 0
    const work = new AbortController()
    const promise = scriptRunner((command, o) => {
      seen.push({ argv: (command as { argv: string[] }).argv, o })
      let finish: () => void = () => undefined
      const ended = new Promise<void>((resolve) => { finish = resolve })
      if (script !== 'hang') queueMicrotask(() => { for (const part of script.match(/[^]{1,4}/g) ?? []) o.onOutput(Buffer.from(part)); finish() })
      return { ended: ended.then(() => ({ timedOut: false, stopped: stopped > 0, ...end })), stop: () => { stopped++; finish() } }
    })('/w/shop/db/seed.sh', '/w/shop', work.signal, line => { lines.push(line) })
    return { promise, seen, lines, work, stops: () => stopped }
  }
  test('runs in the checkout that has it, and each of its lines is in the log', async () => {
    const { promise, seen, lines } = run('first\r\nsecond 🌍\nlast')
    await promise
    expect(seen[0]!.argv).toEqual(['bash', '/w/shop/db/seed.sh'])
    expect(seen[0]!.o).toMatchObject({ cwd: '/w/shop', writable: [] })
    expect(lines).toEqual(['first', 'second 🌍', 'last'])
  })
  test('one that fails says its last line', async () => {
    await expect(run('fine\nno table orders\n\n', { exitCode: 3 }).promise).rejects.toThrow('It ended with exit code 3: no table orders')
    await expect(run('', { exitCode: 1 }).promise).rejects.toThrow('It ended with exit code 1.')
    await expect(run('', { exitCode: null, problem: 'no sandbox' }).promise).rejects.toThrow('no sandbox')
  })
  test('ends when the database is turned off meanwhile', async () => {
    const { promise, work, stops } = run('hang')
    work.abort(new Error('turned off'))
    await expect(promise).rejects.toThrow('turned off')
    expect(stops()).toBe(1)
  })
})
