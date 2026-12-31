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

const NUMBER_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
/** The numbers in the condition of a row, those of an expression among them. 0 and 1 are seldom a limit that a company changes. */
const numbersOf = (value: unknown): number[] =>
  typeof value === 'number' ? (value > 1 ? [value] : []) : typeof value === 'string' ? (value.match(/(?<![\w.])\d+(\.\d+)?(?![\w.])/g) ?? []).map(Number).filter((one) => one > 1) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbersOf) : []
/** What a person reads of the output of a row. A number alone is a value and no text. */
const textsOf = (then: Record<string, unknown>): string[] => Object.values(then).filter((one): one is string => typeof one === 'string' && /[a-z] /i.test(one))
const repeats = (words: string, limit: number): boolean =>
  (words.match(/\d[\d.,]*\d|\d/g) ?? []).some((one) => Number(one.replaceAll(',', '')) === limit) || (limit <= 12 && new RegExp(`\\b${NUMBER_WORDS[limit - 2]}\\b`, 'i').test(words))
test('a limit that its words repeat is found, as a number and in letters', () => {
  expect([numbersOf({ again: { at_least: 3 }, due: { expr: 'days_between(${input.due}, ${input.today}) >= 35' }, pays: { more: '3000.00' }, sent: 0 })]).toEqual([[3, 35, 3000]])
  expect([repeats('It came back three times.', 3), repeats('Above 3,000 euros.', 3000), repeats('Above 3000.00 euros.', 3000), repeats('It came back ${input.again} times.', 3), repeats('It has 30 stars.', 3)]).toEqual([true, true, true, false, false])
})

const summaries = await summariesOfReady()
describe.each([...READY])('$id', ({ id, title, description }) => {
  // What the systems of the catalogue can do is known in @nexgile/agent-connectors, which holds the projects that use them against it (ready-projects.test.ts)
  const apps = Object.values(summaries[id].needs.connections).filter(({ kind }) => kind === 'app')
  test('the check finds nothing, not even a warning', async () => {
    const { ok, findings } = checkPackage(await filesOfReady(id), { cedar })
    expect(findings.map(({ file, code, path }) => [file, code, path[0], path.at(-1)])).toEqual(apps.map(() => ['connections.yaml', 'UNKNOWN_NAME', 'connections', 'app']))
    expect(ok).toBe(apps.length === 0)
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

  test('whoever changes a limit in a rule finds the old number nowhere in its words, or the rule says that it stands there too', async () => {
    const wrong: string[] = []
    for (const { id: rule, description = '', table } of Object.values((await open(id)).rules)) {
      for (const row of table?.rows ?? []) {
        for (const limit of numbersOf(row.when)) for (const words of textsOf(row.then)) if (repeats(words, limit) && !description.includes('Change both.')) wrong.push(`${rule}, ${row.id}, ${limit}: ${words}`)
      }
    }
    expect(wrong).toEqual([])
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

test('seventeen are for every company, one or more for every area of work, in the order of the areas', () => {
  const general = READY.filter(({ industry }) => industry === undefined)
  expect(general).toHaveLength(17)
  expect([...new Set(general.map(({ area }) => area))]).toEqual([...STORE_AREAS])
})

test('four are for each industry, behind the others and in the order of the industries', () => {
  expect(READY).toHaveLength(41)
  expect(READY.slice(17).map(({ industry }) => industry)).toEqual(INDUSTRIES.flatMap((industry) => [industry, industry, industry, industry]))
  expect(READY.slice(17).map(({ id }) => id)).toEqual([...INDUSTRY_READY_IDS])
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
