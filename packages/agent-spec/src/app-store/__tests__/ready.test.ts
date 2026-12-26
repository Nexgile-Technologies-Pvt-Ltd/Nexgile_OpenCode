import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { moduleOf, modulePath, SUMMARIES, summariesModule } from '../../../scripts/templates.ts'
import { checkPackage } from '../../check/index.ts'
import { readPackage } from '../../files/index.ts'
import { TEMPLATE_IDS } from '../../templates/index.ts'
import { filesOfReady, isReadyId, OWN_READY_IDS, privatePlaces, READY, READY_IDS, type ReadyId, STORE_AREAS, summariesOfReady, summaryOf } from '../index.ts'

const root = join(import.meta.dir, '../../..')
const text = (value: Uint8Array | undefined) => new TextDecoder().decode(value)
async function open(id: ReadyId, name?: string) {
  const read = readPackage(await filesOfReady(id, name))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

describe.each([...READY])('$id', ({ id, title, description }) => {
  test('the check finds nothing, not even a warning', async () => {
    const { ok, findings } = checkPackage(await filesOfReady(id), { cedar })
    expect(findings).toEqual([])
    expect(ok).toBeTrue()
  })

  test('the store says the title and the description of the package', async () => {
    const { manifest } = await open(id)
    expect({ title: manifest.title, description: manifest.description }).toEqual({ title, description })
  })

  test('it has tests of whole cases, limits for every workflow, and asks for one model only', async () => {
    const pkg = await open(id)
    expect(Object.values(pkg.tests).filter(({ workflow }) => workflow !== undefined).length).toBeGreaterThanOrEqual(8)
    expect(Object.values(pkg.workflows).every(({ budget, deadline }) => budget && deadline)).toBeTrue()
    expect(summaryOf(pkg).needs.models.map(({ name }) => name)).toEqual(['main'])
  })

  test('nothing in it is a secret, an address or a person', async () => {
    expect(privatePlaces(await filesOfReady(id), [])).toEqual({ places: [], rest: 0 })
  })
})

describe.each([...OWN_READY_IDS])('the files of %s', (id) => {
  test('the module that a browser reads is that of the files', () => {
    expect(readFileSync(modulePath(id), 'utf8') === moduleOf(id), 'Run bun packages/agent-spec/scripts/templates.ts and commit the result.').toBeTrue()
  })

  test('a new package has its own name, and nothing else is changed', async () => {
    const [files, folder] = [await filesOfReady(id, 'letters-of-june'), filesOf(join(root, 'ready', id))]
    expect([...files.keys()].sort()).toEqual([...folder.keys()].sort())
    expect([...files].filter(([path, bytes]) => text(bytes) !== text(folder.get(path))).map(([path]) => path)).toEqual(['agent-package.yaml'])
    expect((await open(id, 'letters-of-june')).manifest.name).toBe('letters-of-june')
  })
})

test('there are at least twelve, one or more for every area of work, in the order of the areas', () => {
  expect(READY.length).toBeGreaterThanOrEqual(12)
  expect([...new Set(READY.map(({ area }) => area))]).toEqual([...STORE_AREAS])
})

test('every folder is in the list, and nothing is in it twice', () => {
  expect(readdirSync(join(root, 'ready')).sort()).toEqual([...OWN_READY_IDS].sort())
  expect(READY.map(({ id }) => id).sort()).toEqual([...READY_IDS].sort())
  expect(new Set(READY_IDS).size).toBe(READY.length)
  expect(TEMPLATE_IDS.every(isReadyId)).toBeTrue()
  expect(isReadyId('toString')).toBeFalse()
})

test('what the page says about them is what their files say', async () => {
  expect(readFileSync(SUMMARIES, 'utf8') === summariesModule(), 'Run bun packages/agent-spec/scripts/templates.ts and commit the result.').toBeTrue()
  const said = await summariesOfReady()
  expect(Object.keys(said).sort()).toEqual([...READY_IDS].sort())
  expect(said.offer).toEqual(summaryOf(await open('offer')))
})
