/** PAS-1: how the reading of the shop's history is compared with its sheet, and the made-up long history. */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import type { PastWorkItem } from '@nexgile/platform-client'
import { answersOf } from '../specs-depth/answers.ts'
import { buildLongHistory } from '../specs-depth/material/long-history.ts'
import { readHistory } from '../specs-depth/material/shop-repository.ts'
import { compareHistory, featureNames, readHistorySheet, sayCompared, sayItems, type HistorySheet, type PastWorkResult } from '../specs-depth/past-work.ts'

const scratch = mkdtempSync(join(tmpdir(), 'nexgile-past-work-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const sheet: HistorySheet = {
  works: [
    { commit: 'Products (SHP-6)', features: ['browse'] },
    { commit: 'A basket', features: ['basket', 'browse'] },
    { commit: 'Tidy up', told: false },
    { commit: 'Pay by card (SHP-7, SHP-8)', features: ['pay'] },
    { commit: 'Points', features: [null] },
  ],
  phases: [
    { about: 'the first pages', from: 'Products (SHP-6)', to: 'Tidy up' },
    { about: 'the money', from: 'Pay by card (SHP-7, SHP-8)', to: 'Points' },
  ],
}
const ids = new Map([['browse', 'browse'], ['catalogue', 'browse'], ['basket', 'basket'], ['pay', 'pay']])
const item = (title: string, feature: string | null, phaseId: string) => ({ title, phaseId, feature: feature === null ? null : { id: null, name: feature }, sources: [{ kind: 'commit', title }, { kind: 'ticket', title: 'A ticket' }] }) as unknown as PastWorkItem
const phase = (id: string) => ({ id, name: `Phase ${id}` }) as PastWorkResult['phases'][number]
const left = (title: string) => ({ title }) as PastWorkResult['leftOut'][number]

describe('the result beside the sheet', () => {
  test('all of it right: a feature by any of its names, a title with or without its tickets', () => {
    const got = compareHistory(sheet, { phases: [phase('1'), phase('2')], items: [item('products', 'Catalogue', '1'), item('A basket', 'Basket', '1'), item('Pay by card', 'pay', '2'), item('Points', 'Loyalty', '2')], leftOut: [left('Tidy up')] }, ids)
    expect(got).toEqual({ works: { all: 4, right: 4, missing: [], wrong: [] }, tooMuch: [], lost: [], phases: [{ about: 'the first pages', found: 'Phase 1' }, { about: 'the money', found: 'Phase 2' }] })
    expect(sayCompared(got)).toContain('Under the right feature: 4 of 4 (100 %')
  })

  test('what is wrong is named: another feature, not told, told too much, in no list, one phase for two', () => {
    const got = compareHistory(sheet, { phases: [phase('1')], items: [item('Products', 'Basket', '1'), item('Tidy up', null, '1'), item('Pay by card', null, '1')], leftOut: [left('A basket')] }, ids)
    expect(got.works).toEqual({ all: 4, right: 0, missing: ['A basket', 'Points'], wrong: [{ commit: 'Products (SHP-6)', feature: 'Basket', expected: ['browse'] }, { commit: 'Pay by card (SHP-7, SHP-8)', feature: null, expected: ['pay'] }] })
    expect(got.tooMuch).toEqual(['Tidy up'])
    expect(got.lost).toEqual(['Points'])
    // half of the works of a phase are not more than half of them
    expect(got.phases.map((p) => p.found)).toEqual([null, null])
    expect(sayCompared(got)).toContain('NOT found')
  })

  test('what somebody took out by hand was told by the agent: it is not lost, and the list says who took it out', () => {
    const out = { ...item('Points', 'Loyalty', '1'), takenOut: true, sources: [{ kind: 'commit', title: 'Points', name: 'abc1234' }] } as PastWorkItem
    const result: PastWorkResult = { phases: [{ ...phase('1'), from: '2025-01-13T00:00:00Z', to: '2025-03-10T00:00:00Z' }], items: [out], leftOut: ['Products', 'A basket', 'Tidy up', 'Pay by card'].map(left) }
    expect(compareHistory(sheet, result, ids).lost).toEqual([])
    expect(sayItems(result)).toBe('Phase 1, 2025-01-13 to 2025-03-10\n- Points [Loyalty] (abc1234), taken out by hand')
  })
})

test('the sheet names each commit of the shop once, in their order, with features and phases that exist', () => {
  const real = readHistorySheet()
  expect(real.works.map((w) => w.commit)).toEqual(readHistory().commits.map((c) => c.message.split('\n')[0]!))
  const known = new Set(answersOf('shop').features.map((f) => f.id))
  expect(real.works.flatMap((w) => w.features ?? []).filter((f) => f !== null && !known.has(f))).toEqual([])
  expect(real.works.filter((w) => (w.told === false) === (w.features !== undefined))).toEqual([])
  const at = (commit: string) => real.works.findIndex((w) => w.commit === commit)
  // the phases follow each other without a gap, from the first commit to the last one
  expect(real.phases.map((p) => at(p.from))).toEqual([0, ...real.phases.slice(0, -1).map((p) => at(p.to) + 1)])
  expect(at(real.phases.at(-1)!.to)).toBe(real.works.length - 1)
  expect(new Set(featureNames().values())).toEqual(known)
})

describe('the made-up long history', () => {
  test('is the same each time, with as many merges and versions as asked, reverts and releases', () => {
    const [one, two] = ['one', 'two'].map((name) => join(scratch, name)) as [string, string]
    expect(buildLongHistory(one, { merges: 300 })).toBe(buildLongHistory(two, { merges: 300 }))
    const log = spawnSync('git', ['log', '--first-parent', '--format=%s %b%x01'], { cwd: one, encoding: 'utf8' }).stdout.split('\x01').map((l) => l.trim()).filter(Boolean)
    expect(log).toHaveLength(301)
    const [versions, merges] = [log.filter((l) => l.startsWith('Bump ')), log.filter((l) => l.startsWith('Merge pull request #'))]
    expect(versions.length + merges.length).toBe(300)
    expect(versions.length).toBeWithin(15, 70)
    expect(merges.some((m) => m.includes('Reverts vogelmarkt/shop#'))).toBe(true)
    expect(spawnSync('git', ['tag'], { cwd: one, encoding: 'utf8' }).stdout.trim().split('\n').length).toBeGreaterThan(10)
  }, 30_000)

  test('nothing in the folder is overwritten', () => {
    writeFileSync(join(scratch, 'mine.txt'), 'mine')
    expect(() => buildLongHistory(scratch, { merges: 1 })).toThrow('is not empty')
  })
})
