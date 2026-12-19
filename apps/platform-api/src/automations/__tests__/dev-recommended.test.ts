/**
 * AUTO-2.2: the development catalogue (dev-recommended.ts): the shipped entries plus the folder's JSON files, read again
 * when they change; what it leaves out, and that only development uses it.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import { DEV_RECOMMENDED_DIR, DEV_RECOMMENDED_MAX_FILES, devEntryProblem, devRecommendedCatalogue } from '../dev-recommended.ts'
import { listedOf, type RecommendedCatalogue } from '../recommended-catalogue.ts'
import { CODE_DRIFT, fixtureSkillShips, REVIEW_DESIGN, UNSHIPPED } from './recommended-fixtures.ts'

let dir: string
let warned: Array<{ msg: string; fields?: Record<string, unknown> }>
const log = { warn: (msg: string, fields?: Record<string, unknown>) => void warned.push({ msg, fields }) }
const SHIPPED: RecommendedCatalogue = { entries: [CODE_DRIFT], skillShips: fixtureSkillShips }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dev-recommended-'))
  warned = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Write a file and move its time on, so a rewrite within the same millisecond is still seen. */
let tick = 1_700_000_000
function put(name: string, value: unknown) {
  const file = join(dir, name)
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  tick += 10
  utimesSync(file, tick, tick)
}

const ids = (c: RecommendedCatalogue) => c.entries.map((e) => `${e.id}@${e.version}`)

describe('the development catalogue', () => {
  test('is the folder of this checkout under infra/.data (which git ignores)', () => {
    expect(DEV_RECOMMENDED_DIR.replaceAll('\\', '/')).toEndWith('/infra/.data/dev-recommended-automations')
  })

  test('without the folder, or with an empty one: the shipped entries alone', () => {
    expect(ids(devRecommendedCatalogue(join(dir, 'missing'), log, SHIPPED))).toEqual(['fixture-code-drift@1'])
    expect(ids(devRecommendedCatalogue(dir, log, SHIPPED))).toEqual(['fixture-code-drift@1'])
    expect(warned).toEqual([])
  })

  test("a file's entry follows the shipped ones; a raised version, a new file and a removed one show at the next read", () => {
    const catalogue = devRecommendedCatalogue(dir, log, SHIPPED)
    put('review.json', REVIEW_DESIGN)
    expect(ids(catalogue)).toEqual(['fixture-code-drift@1', 'fixture-review-design@1'])
    expect(listedOf(catalogue).map((e) => e.id)).toEqual(['fixture-code-drift', 'fixture-review-design'])
    put('review.json', { ...REVIEW_DESIGN, version: 2, instructions: 'Read it again.' })
    expect(ids(catalogue)).toEqual(['fixture-code-drift@1', 'fixture-review-design@2'])
    expect(catalogue.entries[1]!.instructions).toBe('Read it again.')
    put('a-first.json', { ...UNSHIPPED, id: 'dev-triage' })
    // name order; an entry whose skill does not ship is in the catalogue but not listed, as a shipped one would be
    expect(ids(catalogue)).toEqual(['fixture-code-drift@1', 'dev-triage@3', 'fixture-review-design@2'])
    expect(listedOf(catalogue).map((e) => e.id)).toEqual(['fixture-code-drift', 'fixture-review-design'])
    rmSync(join(dir, 'review.json'))
    expect(ids(catalogue)).toEqual(['fixture-code-drift@1', 'dev-triage@3'])
    expect(warned).toEqual([])
  })

  test('reads the folder only when its files changed', () => {
    const catalogue = devRecommendedCatalogue(dir, log, SHIPPED)
    put('review.json', REVIEW_DESIGN)
    const first = catalogue.entries
    expect(catalogue.entries).toBe(first)
    put('review.json', { ...REVIEW_DESIGN, version: 3 })
    expect(catalogue.entries).not.toBe(first)
  })

  test("what it leaves out, with a warning naming the file and why; the others stay", () => {
    const catalogue = devRecommendedCatalogue(dir, log, SHIPPED)
    put('1-not-json.json', '{ "id": ')
    put('2-taken.json', { ...CODE_DRIFT, version: 9 })
    put('3-bad-id.json', { ...REVIEW_DESIGN, id: 'Not An Id' })
    put('4-repository.json', { ...CODE_DRIFT, id: 'dev-push', trigger: { type: 'code_push', branches: [], repositoryId: '00000000-0000-7000-8000-000000000001' } })
    put('5-bad-tool.json', { ...REVIEW_DESIGN, id: 'dev-bad-tool', tools: { comment_on_document: 'always' } })
    put('6-array.json', [REVIEW_DESIGN])
    put('7-good.json', REVIEW_DESIGN)
    put('notes.txt', 'not an entry')
    expect(ids(catalogue)).toEqual(['fixture-code-drift@1', 'fixture-review-design@1'])
    expect(warned.map((w) => w.fields?.file)).toEqual(['1-not-json.json', '2-taken.json', '3-bad-id.json', '4-repository.json', '5-bad-tool.json', '6-array.json'])
    for (const w of warned) expect(w).toMatchObject({ msg: 'A development recommended automation was left out', fields: { event: 'automations.dev_recommended_skipped' } })
    expect(String(warned[1]!.fields?.reason)).toContain('fixture-code-drift')
    expect(String(warned[3]!.fields?.reason)).toContain('names no repository')
    expect(String(warned[4]!.fields?.reason)).toContain('the API refuses it')
  })

  test(`reads at most ${DEV_RECOMMENDED_MAX_FILES} files, in name order`, () => {
    mkdirSync(dir, { recursive: true })
    for (let i = 0; i < DEV_RECOMMENDED_MAX_FILES + 3; i++) put(`e${String(i).padStart(2, '0')}.json`, { ...REVIEW_DESIGN, id: `dev-entry-${i}` })
    const entries = devRecommendedCatalogue(dir, log, SHIPPED).entries
    expect(entries).toHaveLength(1 + DEV_RECOMMENDED_MAX_FILES)
    expect(entries.at(-1)!.id).toBe(`dev-entry-${DEV_RECOMMENDED_MAX_FILES - 1}`)
  })

  test('devEntryProblem: a well-formed entry passes; each missing part is named', () => {
    const entry: RecommendedAutomationEntry = REVIEW_DESIGN
    expect(devEntryProblem(entry, [])).toBeNull()
    expect(devEntryProblem({ ...CODE_DRIFT, id: 'dev-push' }, [])).toBeNull()
    expect(devEntryProblem(null, [])).toBe('not a JSON object')
    expect(devEntryProblem({ ...entry, name: undefined }, [])).toContain('name')
    expect(devEntryProblem({ ...entry, skill: 3 }, [])).toContain('skill')
    expect(devEntryProblem({ ...entry, trigger: 'document_edited' }, [])).toContain('trigger')
    expect(devEntryProblem({ ...entry, tools: [] }, [])).toContain('tools')
    expect(devEntryProblem({ ...entry, restrictions: 'none' }, [])).toContain('restrictions')
    expect(devEntryProblem({ ...entry, version: 0 }, [])).toContain('version')
    expect(devEntryProblem(entry, [entry])).toContain('fixture-review-design')
  })
})
