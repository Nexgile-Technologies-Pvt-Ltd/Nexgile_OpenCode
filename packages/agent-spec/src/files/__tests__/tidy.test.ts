/** A program with little memory tidies up between two pieces of work with a package. How much that saves is measured in packages/agent-runtime/src/releases. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { checkPackage } from '../../check/index.ts'
import { fixtureRoot } from '../../schema/__tests__/fixtures.ts'
import { readPackage, tidiesUp } from '../index.ts'
import { between } from '../tidy.ts'

const MB = 1024 * 1024
let end = () => {}
afterEach(() => end())

test('each time it has grown by 50 MB since the last time', () => {
  let used = 100 * MB
  let times = 0
  end = tidiesUp(() => used, () => (times++, (used -= 20 * MB)))
  const grownBy = (megabytes: number) => ((used += megabytes * MB), between(), times)
  // 149, 150, 130 and 49, 180 MB
  expect([grownBy(0), grownBy(49), grownBy(1), grownBy(49), grownBy(1), grownBy(0)]).toEqual([0, 0, 1, 1, 2, 2])
  end()
  expect([grownBy(1_000), grownBy(1_000)]).toEqual([2, 2])
})

test('a package is read and checked with a pause after each file and between the parts of the check, and the answer is the same', () => {
  const files = filesOf(join(fixtureRoot, 'refund'))
  const answer = () => {
    const read = readPackage(files)
    return [read.package.model, checkPackage(read, { cedar })]
  }
  const without = answer()
  let pauses = 0
  // it is asked at each pause how much it has
  end = tidiesUp(() => (pauses++, 0), () => {})
  readPackage(files)
  const reading = pauses
  expect(reading).toBeGreaterThan(files.size)
  expect(answer()).toEqual(without)
  expect(pauses - 2 * reading).toBeGreaterThan(10)
})
