/**
 * DSI-6: how often the personal data finder is right and wrong. A new pattern that finds less, or that marks ordinary
 * technical documents, fails here; so does a guide that shows other numbers than the finder gives.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GUIDE, measureDocuments, measureRates, ratesTable, tableInGuide } from '../personal-data/rates.ts'

const ROOT = resolve(import.meta.dir, '../..')

describe('the rates of the personal data finder', () => {
  const rates = measureRates()

  test('finds at least 95 % of every kind and marks at most 2 % of the near misses', () => {
    expect(rates.filter((r) => r.found < 0.95 || r.wrong > 0.02)).toEqual([])
  })

  test('the guide shows these numbers (bun scripts/personal-data/rates.ts --write)', () => {
    expect(tableInGuide(readFileSync(join(ROOT, GUIDE), 'utf8'))).toBe(ratesTable(rates))
  })

  test('marks fewer than 5 % of the documents of this repository', () => {
    const { documents, marked } = measureDocuments()
    expect(documents).toBeGreaterThan(200)
    expect({ marked, few: marked.length / documents < 0.05 }).toEqual({ marked, few: true })
  }, 60_000) // it reads every document of the repository
})
