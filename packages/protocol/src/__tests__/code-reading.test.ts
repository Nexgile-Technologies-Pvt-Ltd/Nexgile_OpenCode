import { describe, expect, test } from 'bun:test'
import { checkCodeReadingOpenRequest, checkCodeReadingSearchRequest, CODE_READING_ERROR_MESSAGES, CODE_READING_LIMITS, CODE_READING_SEARCH_ERROR_MESSAGES } from '../code-reading'

describe('repositories opened on demand (RPO-5.1)', () => {
  test('a request names a repository by its id and a chat or a job, nothing else', () => {
    const session = 'chat:0190a000-0000-7000-8000-0000000000c1'
    expect(checkCodeReadingOpenRequest({ repositoryId: '0190a000-0000-7000-8000-000000000001', session, more: 1 })).toEqual({ repositoryId: '0190a000-0000-7000-8000-000000000001', session })
    for (const bad of [null, 'x', [], { repositoryId: '', session }, { repositoryId: 'a/b', session }, { repositoryId: 'a'.repeat(101), session }, { repositoryId: 'r', session: 'chat:' }, { repositoryId: 'r', session: 'user:0190a000-0000' }, { repositoryId: 'r', session: `${session} ` }]) {
      expect(() => checkCodeReadingOpenRequest(bad)).toThrow(TypeError)
    }
  })

  test('the sentence about the disk names the limit the runner works with', () => {
    expect(CODE_READING_ERROR_MESSAGES.low_disk).toContain(`${CODE_READING_LIMITS.minFreeBytes / 1024 ** 3} GB`)
    for (const message of Object.values(CODE_READING_ERROR_MESSAGES)) expect(message).toMatch(/^[A-Z].*\.$/)
  })
})

describe('a search over all repositories (RPO-5.2)', () => {
  const session = 'chat:0190a000-0000-7000-8000-0000000000c1'
  const ok = { query: 'applyVat', repositoryIds: ['a', 'b'], session }

  test('takes words, the repositories by id (each once) and a chat or a job; waits the longest time unless it is told less', () => {
    expect(checkCodeReadingSearchRequest({ ...ok, repositoryIds: ['a', 'b', 'a'], more: 1 })).toEqual({ query: 'applyVat', repositoryIds: ['a', 'b'], session, waitMs: CODE_READING_LIMITS.searchWaitMs })
    expect(checkCodeReadingSearchRequest({ ...ok, waitMs: 0 }).waitMs).toBe(0)
    expect(checkCodeReadingSearchRequest({ ...ok, query: '東京 🎉' }).query).toBe('東京 🎉')
    expect(checkCodeReadingSearchRequest({ ...ok, repositoryIds: Array.from({ length: 200 }, (_, i) => `r${i}`) }).repositoryIds).toHaveLength(200)
  })

  test('refuses anything else', () => {
    const bad = [
      null, 'x', [], {},
      { ...ok, query: '' }, { ...ok, query: ' \t' }, { ...ok, query: 'x'.repeat(301) }, { ...ok, query: 7 },
      { ...ok, repositoryIds: [] }, { ...ok, repositoryIds: 'a' }, { ...ok, repositoryIds: ['../x'] }, { ...ok, repositoryIds: [1] }, { ...ok, repositoryIds: Array.from({ length: 201 }, (_, i) => `r${i}`) },
      { ...ok, session: 'user:0190a000-0000' }, { query: 'x', repositoryIds: ['a'] },
      { ...ok, waitMs: -1 }, { ...ok, waitMs: CODE_READING_LIMITS.searchWaitMs + 1 }, { ...ok, waitMs: Number.NaN }, { ...ok, waitMs: '5' },
    ]
    for (const request of bad) expect(() => checkCodeReadingSearchRequest(request)).toThrow(TypeError)
  })

  test('says in a sentence why a repository was not searched', () => {
    for (const message of Object.values(CODE_READING_SEARCH_ERROR_MESSAGES)) expect(message).toMatch(/^[A-Z].*\.$/)
  })
})
