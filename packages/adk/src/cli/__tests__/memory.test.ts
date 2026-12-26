/** A package that is read again, by "dev" after each change or by "diff" beside another one: only what is different is read. */
import { packPackage } from '@nexgile/agent-spec/release'
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Surroundings } from '../command.ts'
import { MEMORY } from '../findings.ts'
import { checkFolder, openPackage } from '../folder.ts'
import { readSide } from '../side.ts'
import { edit, refund } from './exit-codes.ts'

const cwd = mkdtempSync(join(tmpdir(), 'nexgile-memory-'))
afterAll(() => rmSync(cwd, { recursive: true, force: true }))
const around = { cwd, env: {} } as unknown as Surroundings
const ACTION = 'ontology/actions/book-refund.yaml'
/** The files that no longer are what was read before. */
const others = (before: ReadonlyMap<string, Uint8Array>, after: ReadonlyMap<string, Uint8Array>) => [...after].filter(([path, bytes]) => before.get(path) !== bytes).map(([path]) => path)

test('a folder, the same folder after a change, another folder and an archive', async () => {
  for (const name of ['a', 'b']) refund(join(cwd, name))
  const first = await openPackage('a', around)
  const { package: read } = checkFolder(first)
  expect(others(first.files, (await openPackage('a', around)).files)).toEqual([])

  edit(join(cwd, 'a', ACTION), '5000.00', '8000.00')
  const second = await openPackage('a', around)
  expect(others(first.files, second.files)).toEqual([ACTION])
  const { package: now } = checkFolder(second)
  expect([read!.actions['book-refund']!.limit, now!.actions['book-refund']!.limit]).toMatchObject([{ max: '5000.00' }, { max: '8000.00' }])
  expect(Object.entries(now!.rules).every(([id, rule]) => rule === read!.rules[id])).toBe(true)

  const other = await readSide('b', around)
  expect(others(second.files, other.files)).toEqual([ACTION])
  const packed = packPackage(other.files)
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  mkdirSync(join(cwd, 'dist'))
  writeFileSync(join(cwd, 'dist/b.tar.gz'), packed.archive)
  const archive = await readSide('dist/b.tar.gz', around)
  expect(others(other.files, archive.files)).toEqual([])
  expect(archive.package!.workflows).toEqual(other.package!.workflows)
  expect(archive.package!.workflows['refund']).toBe(other.package!.workflows['refund'])
})

test('a file with a mistake is read each time, and its finding comes again', async () => {
  refund(join(cwd, 'c'))
  edit(join(cwd, 'c', ACTION), 'max: "5000.00"', 'max: many')
  const findings = async () => checkFolder(await openPackage('c', around)).findings.map(({ file, line, code }) => [file, line, code])
  const found = await findings()
  expect(found.length).toBeGreaterThan(0)
  expect(await findings()).toEqual(found)
  const { files } = await openPackage('c', around)
  expect([MEMORY.right.has(files.get(ACTION)!), MEMORY.right.has(files.get('connections.yaml')!)]).toEqual([false, true])
})
