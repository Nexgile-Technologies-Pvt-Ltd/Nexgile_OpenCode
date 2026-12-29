import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { moduleOf, modulePath, SUMMARIES, summariesModule } from '../../../scripts/templates.ts'
import { checkPackage } from '../../check/index.ts'
import { readPackage } from '../../files/index.ts'
import { oldTests } from '../../make-tests/index.ts'
import { TEMPLATE_IDS } from '../../templates/index.ts'
import { filesOfReady, INDUSTRIES, INDUSTRY_READY_IDS, isReadyId, OWN_READY_IDS, privatePlaces, READY, READY_IDS, type ReadyId, STORE_AREAS, summariesOfReady, summaryOf, whatToChange } from '../index.ts'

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
    expect(Object.values(pkg.tests).filter(({ workflow, talk }) => workflow !== undefined || talk !== undefined).length).toBeGreaterThanOrEqual(8)
    expect(Object.values(pkg.workflows).every(({ budget, deadline }) => budget && deadline)).toBeTrue()
    expect(summaryOf(pkg).needs.models.map(({ name }) => name)).toEqual(['main'])
  })

  test('nothing in it is a secret, an address or a person', async () => {
    expect(privatePlaces(await filesOfReady(id), [])).toEqual({ places: [], rest: 0 })
  })

  test('the page says what a company changes in it, and each place is there', async () => {
    const [files, change] = [await filesOfReady(id), await whatToChange(id)]
    expect(change.length).toBeGreaterThanOrEqual(3)
    expect(change.map(({ file }) => file).filter((file) => !files.has(file))).toEqual([])
    expect(new Set(change.map(({ file }) => file)).size).toBe(change.length)
    // A sentence, and not only a name
    expect(change.map(({ what }) => what).filter((what) => !/^[A-Z].{15,}\.$/s.test(what))).toEqual([])
  })
})

describe.each([...INDUSTRY_READY_IDS])('%s, for one industry', (id) => {
  test('it has at least 25 tests: whole cases, its agents alone, and the edges of its rules', async () => {
    const tests = Object.values((await open(id)).tests)
    expect(tests.length).toBeGreaterThanOrEqual(25)
    expect(tests.filter(({ agent }) => agent !== undefined).length).toBeGreaterThanOrEqual(2)
    expect(tests.filter(({ made_from }) => made_from !== undefined).length).toBeGreaterThanOrEqual(4)
  })

  test('the made tests are those of the rules as they are now', async () => {
    expect(await oldTests(await open(id))).toEqual([])
  })

  test('the example that somebody finds in the start form of a trial is a normal case', async () => {
    const whole = Object.values((await open(id)).tests).filter((one) => 'workflow' in one && one.workflow !== undefined).map((one) => one.id).sort()
    expect(whole[0]).toBe('a-normal-case')
  })

  test('somebody tries to talk an agent into something, nobody answers, and somebody writes in German', async () => {
    const { tests, agents } = await open(id)
    const text = Object.keys(tests).join(' ')
    expect(text).toContain('hidden-order')
    expect(text).toContain('in-german')
    expect(Object.values(tests).some(({ answers }) => (answers ?? []).some(({ answer }) => answer === 'none'))).toBeTrue()
    // Whoever reads a text of a stranger is told that it is no order
    for (const { instructions } of Object.values(agents)) expect(instructions.replace(/\s+/g, ' ')).toContain('order for you')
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

test('fourteen are for every company, one or more for every area of work, in the order of the areas', () => {
  const general = READY.filter(({ industry }) => industry === undefined)
  expect(general).toHaveLength(14)
  expect([...new Set(general.map(({ area }) => area))]).toEqual([...STORE_AREAS])
})

test('four are for each industry, behind the others and in the order of the industries', () => {
  expect(READY).toHaveLength(38)
  expect(READY.slice(14).map(({ industry }) => industry)).toEqual(INDUSTRIES.flatMap((industry) => [industry, industry, industry, industry]))
  expect(READY.slice(14).map(({ id }) => id)).toEqual([...INDUSTRY_READY_IDS])
  for (const { id, area } of READY) expect(STORE_AREAS, id).toContain(area)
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
