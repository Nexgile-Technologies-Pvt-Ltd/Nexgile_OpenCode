import { readdirSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { FILES, NOT_HERE } from './talks-too.ts'

const inFolder = readdirSync(import.meta.dir).flatMap((name) => /^(.+)\.integration\.ts$/.exec(name)?.[1] ?? [])
const named = [...Object.keys(FILES), ...NOT_HERE]

// new: into `FILES` when its runs come from `world.ts` of this folder, and into `NOT_HERE` when they do not
test('each test of the gateway is in one of the two lists of talks-too.ts', () => {
  expect({ inNoList: inFolder.filter((name) => !named.includes(name)), withoutFile: named.filter((name) => !inFolder.includes(name)), twice: named.filter((name, at) => named.indexOf(name) !== at) }).toEqual({ inNoList: [], withoutFile: [], twice: [] })
})
