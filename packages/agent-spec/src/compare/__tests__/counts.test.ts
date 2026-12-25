/** The expected numbers come from SciPy 1.18.1 (`stats.binom`, `stats.beta`) and statsmodels 0.15.0 (`mcnemar(exact=True)`). */
import { describe, expect, test } from 'bun:test'
import { atMost, casesNeeded, errorRateBelow, mcnemarExact } from '../counts.ts'

describe('McNemar, exact', () => {
  test.each([
    [1, 8, 0.0390625],
    [0, 5, 0.0625],
    [0, 0, 1],
    [0, 6, 0.03125],
    [3, 10, 0.09228515625],
    [12, 30, 0.007915897334896727],
    [25, 25, 1],
    [7, 8, 1],
    [40, 75, 0.001412957498607674],
    [600, 700, 0.0060157938610449395],
    [1200, 1300, 0.047681865221043444],
  ])('%d against %d: %d', (before, after, p) => {
    expect(mcnemarExact(before, after)).toBeCloseTo(p, 12)
    expect(mcnemarExact(after, before)).toBe(mcnemarExact(before, after))
  })

  test('10,000 cases take a moment and not a minute, and the smallest likelihood is not 0', () => {
    const started = performance.now()
    expect(mcnemarExact(5000, 5000)).toBe(1)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(mcnemarExact(0, 1000)).toBeGreaterThan(0)
  })

  test.each([[-1, 2], [1.5, 2], [NaN, 0], [0, Infinity]])('%d and %d are no numbers of cases', (before, after) => {
    expect(() => mcnemarExact(before, after)).toThrow(RangeError)
  })
})

describe('how many cases a claim needs', () => {
  test.each([
    [0.01, 0, 0.95, 299],
    [0.05, 0, 0.95, 59],
    [0.1, 0, 0.95, 29],
    [0.2, 0, 0.95, 14],
    [0.01, 1, 0.95, 473],
    [0.05, 2, 0.95, 124],
    [0.01, 0, 0.99, 459],
    [0.001, 0, 0.95, 2995],
    [0.1, 10, 0.95, 167],
    [0.02, 25, 0.9, 1632],
  ])('an error rate below %d with %d failures at a confidence of %d: %d', (errorRate, failures, confidence, cases) => {
    expect(casesNeeded({ errorRate, failures, confidence })).toBe(cases)
  })

  test('without more words: no failure, 95%', () => {
    expect(casesNeeded({ errorRate: 0.01 })).toBe(299)
  })

  test.each([[0], [1], [-0.1], [NaN]])('an error rate of %d cannot be shown', (errorRate) => {
    expect(() => casesNeeded({ errorRate })).toThrow(RangeError)
  })

  test.each([
    [0, 299, 0.95, 0.009969146792899269],
    [0, 1, 0.95, 0.95],
    [0, 50, 0.95, 0.05815507911697225],
    [3, 100, 0.95, 0.07571079374983004],
    [17, 40, 0.95, 0.5668609107163234],
    [50, 2000, 0.99, 0.03436852530357684],
    [5, 5, 0.95, 1],
    [0, 0, 0.95, 1],
  ])('%d failures in %d cases at a confidence of %d rule out more than %d', (failures, cases, confidence, rate) => {
    expect(errorRateBelow({ failures, cases, confidence })).toBeCloseTo(rate, 10)
  })

  test('more failures than cases cannot be', () => {
    expect(() => errorRateBelow({ failures: 2, cases: 1 })).toThrow(RangeError)
  })
})

test.each([
  [0, 10, 0.1, 0.34867844009999993],
  [3, 10, 0.5, 0.171875],
  [700, 5000, 0.15, 0.024185100592613678],
  [9, 10, 0.9, 0.6513215599],
  // 0.9795^100000 alone is too small for a number
  [2000, 100_000, 0.0205, 0.13447835731562507],
])('at most %d of %d with the chance %d: %d', (failures, cases, rate, chance) => {
  expect(atMost(failures, cases, rate)).toBeCloseTo(chance, 10)
})
