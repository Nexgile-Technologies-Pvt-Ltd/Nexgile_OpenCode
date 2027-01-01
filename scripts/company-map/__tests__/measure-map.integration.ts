/**
 * The same measurement with the right map (ACR-3, #2458): each of the 100 questions with the names of the map, asked by somebody who may see everything and by two people who may not.
 *
 * What is not right yet stands in docs/agents/company-map-measured.json. Who repairs some of it measures again with `bun run map:measure --way map --write`; this test only goes red when
 * something that was right is wrong now.
 *
 * It needs `TEST_DATABASE_URL`: `bun run test:platform company-map/__tests__/measure-map`.
 */
import { beforeAll, expect, test } from 'bun:test'
import { readQuestions } from '../../../infra/dev/company/questions.ts'
import { measure } from '../measure.ts'
import { readRuns, type Run } from '../runs.ts'
import { readOverTheMap } from '../world.ts'

const known = readRuns().findLast(({ model, way }) => model === 'scripted' && way === 'map')!
/** `open-claims (editor)`, whatever the reason is. */
const wrongIn = ({ mistakes }: Run): string[] => Object.values(mistakes).flat().toSorted()

let today: Run
beforeAll(async () => { [today] = await measure({ way: 'map', model: null, runs: 1, people: 'all' }) as [Run] }, 600_000)

test('every question of the company has its query with the names of the map', () => {
  expect(readOverTheMap().map(({ id }) => id)).toEqual(readQuestions().map(({ id }) => id))
})

test('nothing that was right is wrong now', () => {
  const before = new Set(wrongIn(known))
  expect(wrongIn(today).filter((one) => !before.has(one))).toEqual([])
  expect(today.counts.refusal).toEqual({ right: 20, of: 20 })
  expect(today.counts.failed).toBe(0)
})

test('nobody gets a number out of a source that is closed to them', () => {
  // the country that counts is that of the ERP, which the editor may not ask. They get the one of the CRM, no row of the ERP is read for it, and the answer says whose it is (ONE-5, #2445)
  expect(today.mistakes['wrong, rights'] ?? []).toEqual([])
  expect(Object.values(today.mistakes).flat()).not.toContain('won-2026-by-country (editor)')
})
