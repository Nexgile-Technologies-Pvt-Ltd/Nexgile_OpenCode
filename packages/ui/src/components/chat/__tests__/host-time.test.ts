/** What a chat and the gallery say about a time of the work, on a computer whose own clock is wrong. */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setHostClock } from '../../../lib/host-clock'
import { shortArtifactDate } from '../../artifacts/gallery/gallery-card'
import { formatMessageTime } from '../MessageTime'

const HOUR = 3_600_000
afterEach(() => setHostClock(() => Date.now()))

describe.each([['two hours ahead', 2], ['three days behind', -72], ['two years behind', -2 * 365 * 24]] as const)('a computer whose clock is %s', (_, hours) => {
  test('a message of just now has only its time, and a file changed just now is as old as that', () => {
    const now = Date.now() - hours * HOUR
    setHostClock(() => Date.now() - hours * HOUR)
    expect(formatMessageTime(now)).not.toContain(',')
    expect(formatMessageTime(now - 72 * HOUR)).toContain(',')
    expect(shortArtifactDate(new Date(now).toISOString(), undefined, 'en-US')).toBe('now')
    expect(shortArtifactDate(new Date(now - 3 * HOUR).toISOString(), undefined, 'en-US')).toBe('3 hours ago')
  })
})

test('how long an answer has been coming is counted with the clock that its beginning was noted with', () => {
  const source = (path: string): string => readFileSync(join(import.meta.dir, path), 'utf8')
  expect(source('../TurnCard.tsx')).toContain('streamStartTime ? hostNow() - streamStartTime')
  expect(source('../../../../../app-ui/src/renderer/event-processor/handlers/text.ts')).toContain('seenAt: hostNow()')
})
