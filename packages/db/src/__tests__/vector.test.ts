/** LNG-1.1: what the database's pgvector allows, and the sentence that says what to do about a missing one. */
import { describe, expect, test } from 'bun:test'
import { readVectorSupport, VECTOR_GUIDE, vectorAdvice, vectorSupportOf, versionAtLeast } from '../vector.ts'

describe('versions', () => {
  test('are compared number by number, not as text', () => {
    expect(versionAtLeast('0.8.0', '0.8.0')).toBe(true)
    expect(versionAtLeast('0.10.0', '0.8.0')).toBe(true)
    expect(versionAtLeast('1.0', '0.8.0')).toBe(true)
    expect(versionAtLeast('0.8', '0.8.0')).toBe(true)
    expect(versionAtLeast('0.7.4', '0.8.0')).toBe(false)
    expect(versionAtLeast('0.6.0', '0.8.0')).toBe(false)
    expect(versionAtLeast('', '0.8.0')).toBe(false)
    expect(versionAtLeast('0.8.1-dev', '0.8.0')).toBe(true)
  })
})

describe('what the database can do', () => {
  test('ready only with 0.8 or later created in this database', () => {
    const state = (created: string | null, offered: string | null) => vectorSupportOf({ created, offered }).state
    expect(state('1.0.0', '1.0.0')).toBe('ready')
    expect(state('0.8.0', null)).toBe('ready')
    expect(state('0.6.0', '0.6.0')).toBe('too_old')
    expect(state('0.7.4', '0.8.7')).toBe('too_old')
    expect(state(null, '0.8.7')).toBe('not_created')
    expect(state(null, '0.6.0')).toBe('not_installed')
    expect(state(null, null)).toBe('not_installed')
  })

  test('reads both from the catalog, and nothing found is not installed', async () => {
    expect(await readVectorSupport(async () => [{ created: '0.8.7', offered: '1.0.0' }])).toEqual({ state: 'ready', created: '0.8.7', offered: '1.0.0' })
    expect(await readVectorSupport(async () => [])).toEqual({ state: 'not_installed', created: null, offered: null })
  })
})

describe('the advice', () => {
  const advice = (created: string | null, offered: string | null) => vectorAdvice(vectorSupportOf({ created, offered }))

  test('nothing to say when it is ready', () => {
    expect(advice('0.8.0', '0.8.0')).toBeNull()
  })

  test('each other state says that words still work, names the statement to run and the guide', () => {
    const lines = { created: advice(null, '1.0.0')!, none: advice(null, null)!, old: advice(null, '0.6.0')!, update: advice('0.7.0', '0.8.7')!, replace: advice('0.6.0', '0.6.0')! }
    for (const line of Object.values(lines)) {
      expect(line).toStartWith('search by meaning stays off and Knowledge is searched by words: ')
      expect(line).toEndWith(`(${VECTOR_GUIDE})`)
      expect(line).not.toContain('\n')
    }
    expect(lines.created).toContain("does not use the server's pgvector 1.0.0 yet")
    expect(lines.created).toContain('run CREATE EXTENSION vector in it')
    expect(lines.none).toContain('the server has no pgvector; install pgvector 0.8.0 or later on it, then')
    expect(lines.old).toContain('the server has only pgvector 0.6.0; install')
    expect(lines.update).toContain('uses pgvector 0.7.0')
    expect(lines.update).toContain('ALTER EXTENSION vector UPDATE')
    expect(lines.update).not.toContain('install it')
    expect(lines.replace).toContain('install it on the server, then')
  })
})
