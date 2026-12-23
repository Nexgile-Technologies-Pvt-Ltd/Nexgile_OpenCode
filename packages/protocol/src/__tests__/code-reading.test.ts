import { describe, expect, test } from 'bun:test'
import { checkCodeReadingOpenRequest, CODE_READING_ERROR_MESSAGES, CODE_READING_LIMITS } from '../code-reading'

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
