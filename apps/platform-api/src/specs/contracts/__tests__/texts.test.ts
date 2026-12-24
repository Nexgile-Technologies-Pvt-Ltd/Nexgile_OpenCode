/**
 * The files a contract is read with (DSI-1): those the project has, at most 50 of them. A reference to a file the
 * project does not have is no reason not to check the contract, however many there are (an API split into a file for
 * each path, of which only the index was added): the check says of each that it leads to nothing.
 */
import { expect, test } from 'bun:test'
import { ResultCache } from '../../checks/runner.ts'
import type { ContractWork } from '../runner.ts'
import { fileOf, MAX_REACHED_FILES, TooManyReferences, withReferences, type ContractFiles } from '../texts.ts'

const PATH = 'things/api/index.yaml'
const wanted = Array.from({ length: MAX_REACHED_FILES + 30 }, (_, i) => `things/api/paths/p${i}.yaml`)
/** A file names those it refers to, one on each line. */
const work = { files: new ResultCache<string[]>(16), runner: { run: async ({ text }: { text: string }) => text.split('\n').filter(Boolean) } } as unknown as ContractWork
const start = fileOf(PATH, wanted.join('\n'))
const project = (has: number): ContractFiles => ({ find: async (paths) => paths.filter((p) => wanted.indexOf(p) < has).map((p) => fileOf(p, '')) })

test('references to files the project does not have do not count', async () => {
  const none = await (await withReferences(work, start, project(0))).input()
  expect(none).toEqual({ path: PATH, text: wanted.join('\n'), others: [] })
  const some = await (await withReferences(work, start, project(MAX_REACHED_FILES))).input()
  expect(some!.others).toHaveLength(MAX_REACHED_FILES)
})

test('more files of the project than are read together end it', async () => {
  await expect(withReferences(work, start, project(MAX_REACHED_FILES + 1))).rejects.toBeInstanceOf(TooManyReferences)
})
