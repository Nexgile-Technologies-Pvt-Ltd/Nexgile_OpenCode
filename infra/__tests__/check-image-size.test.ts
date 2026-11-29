/**
 * infra/runner/check-image-size.ts (RUN-02): the runner image's size record and its 10% growth budget.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareSize, formatBytes, historyArgs, parseTarget, readRecord, RECORD_PATH, sumLayerSizes, updateRecord, type SizeRecord } from '../runner/check-image-size.ts'

const record: SizeRecord = {
  budgetPercent: 10,
  platforms: { 'linux/amd64': { bytes: 1_000_000_000, recorded: '2026-11-29', revision: 'abc' } },
}

describe('sumLayerSizes', () => {
  test('adds one number of bytes per line, empty layers and blank lines included', () => {
    expect(sumLayerSizes('0\n81920\n104000000\n0\n\n')).toBe(104_081_920)
    expect(sumLayerSizes('')).toBe(0)
  })

  test('refuses a human-readable size (history run without --human=false)', () => {
    expect(() => sumLayerSizes('1.48GB\n0B\n')).toThrow('not a number of bytes: 1.48GB')
  })
})

describe('compareSize', () => {
  test('passes at the record and up to the budget, with the change in percent', () => {
    expect(compareSize(record, 'linux/amd64', 1_000_000_000)).toMatchObject({ ok: true, changePercent: 0 })
    const grown = compareSize(record, 'linux/amd64', 1_100_000_000)
    expect(grown.ok).toBe(true)
    expect(grown.message).toContain('+10.0%')
    const smaller = compareSize(record, 'linux/amd64', 900_000_000)
    expect(smaller).toMatchObject({ ok: true })
    expect(smaller.message).toContain('-10.0%')
  })

  test('fails one byte over the budget, saying what to do', () => {
    const result = compareSize(record, 'linux/amd64', 1_100_000_001)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('1 byte more than the +10% budget allows (1100000000 bytes)')
    expect(result.message).toContain('--write')
  })

  test('fails for a platform with no record', () => {
    const result = compareSize(record, 'linux/arm64', 5)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('no size is recorded for it')
  })

  test('another budget', () => {
    expect(compareSize({ ...record, budgetPercent: 5 }, 'linux/amd64', 1_060_000_000).ok).toBe(false)
  })
})

describe('updateRecord', () => {
  test('records the measured platforms, keeps the others and the budget, sorted by platform', () => {
    const next = updateRecord(record, { 'linux/arm64': 2, 'linux/amd64': 3 }, 'def', '2026-12-01')
    expect(next).toEqual({
      budgetPercent: 10,
      platforms: {
        'linux/amd64': { bytes: 3, recorded: '2026-12-01', revision: 'def' },
        'linux/arm64': { bytes: 2, recorded: '2026-12-01', revision: 'def' },
      },
    })
    expect(Object.keys(updateRecord(record, { 'linux/arm64': 2 }, 'x', 'y').platforms)).toEqual(['linux/amd64', 'linux/arm64'])
    expect(record.platforms['linux/arm64']).toBeUndefined()
  })
})

describe('parseTarget and readRecord', () => {
  test('platform=image', () => {
    expect(parseTarget('linux/amd64=nexgile/cloud-runner:dev')).toEqual({ platform: 'linux/amd64', image: 'nexgile/cloud-runner:dev' })
    expect(parseTarget('linux/arm64=reg.example/x@sha256:1=2')).toEqual({ platform: 'linux/arm64', image: 'reg.example/x@sha256:1=2' })
    for (const bad of ['nexgile/cloud-runner:dev', 'linux/s390x=img', 'linux/amd64=', '=img']) expect(() => parseTarget(bad)).toThrow()
  })

  test('a missing record is empty with the default budget; a malformed one is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'image-size-'))
    expect(readRecord(join(dir, 'none.json'))).toEqual({ budgetPercent: 10, platforms: {} })
    writeFileSync(join(dir, 'bad.json'), JSON.stringify({ budgetPercent: 0, platforms: {} }))
    expect(() => readRecord(join(dir, 'bad.json'))).toThrow('positive budgetPercent')
  })

  test('the repository has a record for both platforms within a sane range', () => {
    expect(existsSync(RECORD_PATH)).toBe(true)
    const repo = readRecord()
    expect(repo.budgetPercent).toBe(10)
    for (const platform of ['linux/amd64', 'linux/arm64']) {
      const entry = repo.platforms[platform]
      expect(entry, platform).toBeDefined()
      expect(entry!.bytes).toBeGreaterThan(500_000_000)
      expect(entry!.bytes).toBeLessThan(10_000_000_000)
      expect(entry!.recorded).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry!.revision).toMatch(/^[0-9a-f]{40}$/)
    }
  })

  test('historyArgs names the platform (an image of another platform shows 0-byte layers without it)', () => {
    expect(historyArgs('linux/arm64', 'img', true)).toEqual(['history', '--platform', 'linux/arm64', '--human=false', '--format', '{{.Size}}', 'img'])
    expect(historyArgs('linux/arm64', 'img', false)).toEqual(['history', '--human=false', '--format', '{{.Size}}', 'img'])
  })

  test('formatBytes', () => {
    expect(formatBytes(3_559_583_744)).toBe('3.56 GB')
    expect(formatBytes(81_900_000)).toBe('81.9 MB')
  })
})
