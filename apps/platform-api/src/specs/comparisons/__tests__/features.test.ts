/** RPO-16: what a look reads of a feature document. */
import { describe, expect, test } from 'bun:test'
import { meaningText, overviewOf, textKeyOf } from '../features.ts'

describe('overviewOf', () => {
  test('is what stands before the rules, without headings', () => {
    expect(overviewOf('# Refunds\n\n## Overview\n\nCustomers get\ntheir money back.\n\n## Requirements\n\n1. A rule.\n')).toBe('Customers get their money back.')
  })
  test('is empty for a document that begins with its rules, or is empty', () => {
    expect(overviewOf('## Behaviour and rules\n\n- A rule.')).toBe('')
    expect(overviewOf('')).toBe('')
  })
})

describe('meaningText', () => {
  test('holds the title, the start of the overview and of the rules', () => {
    expect(meaningText({ title: 'Refunds', overview: 'Money goes back.', rules: ['One.', 'Two.'] })).toBe('Refunds\nMoney goes back.\nOne.\nTwo.')
    const long = meaningText({ title: 'T', overview: '😀'.repeat(2_000), rules: ['r'.repeat(9_000)] })
    expect(Array.from(long)).toHaveLength(1 + 1 + 700 + 1 + 1_500)
    expect(long.isWellFormed()).toBe(true)
  })
  test('another text has another key', () => {
    expect(textKeyOf('a')).not.toBe(textKeyOf('b'))
    expect(textKeyOf('a')).toMatch(/^[0-9a-f]{64}$/)
  })
})
