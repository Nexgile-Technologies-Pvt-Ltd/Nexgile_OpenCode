/** In the browser the work is in the cloud, and the computer of the person can have a wrong clock: what the pages say about its times goes by the clock of the work. */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setHostClock } from '@nexgile/ui/host-clock'
import { newlyStartedTasks } from '../../../atoms/terminal-dock'
import { timestampAtEnd } from '../../../event-processor/helpers'
import { momentOf } from '../../automations/task-limit-fields'
import { computeNextRuns, upcomingRuns } from '../../automations/utils'
import { defaultOnceValue, fromLocalInputValue, nextRunAt, onceState } from '../schedule-view'

const HOUR = 3_600_000
afterEach(() => setHostClock(() => Date.now()))

describe.each([['two hours ahead', 2], ['three days behind', -72]] as const)('a computer whose clock is %s', (_, hours) => {
  /** The clock of the work, beside that of this computer. */
  const begin = (): number => {
    setHostClock(() => Date.now() - hours * HOUR)
    return Date.now() - hours * HOUR
  }

  test('a task for once waits until its time, and was missed after it', () => {
    const now = begin()
    const [soon, over] = [new Date(now + HOUR).toISOString(), new Date(now - HOUR).toISOString()]
    expect([onceState({ runAt: soon, enabled: true }, []), onceState({ runAt: over, enabled: true }, [])]).toEqual(['pending', 'missed'])
    expect([nextRunAt({ runAt: soon, enabled: true }, computeNextRuns), nextRunAt({ runAt: over, enabled: true }, computeNextRuns)]).toEqual([Date.parse(soon), null])
    expect([upcomingRuns({ enabled: true, runAt: soon }).length, upcomingRuns({ enabled: true, runAt: over }).length]).toEqual([1, 0])
  })

  test('the next times of a schedule are still to come, and so is the time that a new task for once begins with', () => {
    const now = begin()
    const [next] = computeNextRuns('*/5 * * * *', 1, 'UTC')
    expect(next!.getTime() - now).toBeGreaterThan(0)
    expect(next!.getTime() - now).toBeLessThanOrEqual(5 * 60_000 + 1_000)
    const once = Date.parse(fromLocalInputValue(defaultOnceValue())!) - now
    expect(once).toBeGreaterThan(0)
    expect(once).toBeLessThan(48 * HOUR)
  })

  test('a time of today says no day, what the agent just began opens its panel, and a new message stands at the end of the chat', () => {
    const now = begin()
    expect(momentOf(new Date(now).toISOString(), 'en-US')).toMatch(/^\d{2}:\d{2}/)
    const task = (startedAt: number) => ({ terminalId: 't', kind: 'task', running: true, startedAt }) as never
    expect([newlyStartedTasks(undefined, [task(now - 2_000)]).length, newlyStartedTasks(undefined, [task(now - HOUR)]).length]).toEqual([1, 0])
    // the answer of the server comes with its own time, and behind the question
    const asked = timestampAtEnd([{ timestamp: now - 60_000 }] as never)
    expect(asked).toBeGreaterThan(now - 60_000)
    expect(asked).toBeLessThanOrEqual(now + 1_000)
  })
})

describe('the source of these pages', () => {
  const src = join(import.meta.dir, '../../..')
  const lines = (folder: string, wrong: RegExp): string[] =>
    [...new Bun.Glob(`${folder}**/*.{ts,tsx}`).scanSync(src)]
      .map(file => file.replaceAll('\\', '/'))
      .filter(file => !/__tests__|\.test\.|^playground\//.test(file))
      .flatMap(file => readFileSync(join(src, file), 'utf8').split('\n').filter(line => wrong.test(line)).map(line => `${file}: ${line.trim()}`))

  test('a shared function that needs to know what time it is gets the time of the work', () => {
    // Without it they take this computer's own
    const asks = /(?<!function )\b(?:isSnoozed|tomorrowAtNine|matchesFilter|filterCounts|overviewGroups|unreadIds|artifactAiCallsToday|buildScheduleDraft|budgetEndWords|budgetEndLine|parseOnceText)\((?!.*\bnow\b)(?!.*\bhostNow\(\))(?!end, \{$)/
    expect(lines('', asks)).toEqual([])
    expect(readFileSync(join(src, 'components/app-shell/chat-display/BudgetEndCard.tsx'), 'utf8')).toContain('now: new Date(hostNow())')
  })

  test('what a chat, a thread or a task is stamped with here has the same clock as what the server stamps', () => {
    expect(lines('', /\b(?:seenAt|timestamp|lastMessageAt|archivedAt|pinnedAt)\b.*\bDate\.now\(\)/).filter(line => !line.startsWith('components/ui/EditPopover.tsx'))).toEqual([])
    expect(lines('', /Date\.now\(\) *- *Date\.parse|Date\.parse\([^)]*\) *[-<>]=? *Date\.now\(\)|getFullYear\(\) *!?={2,3} *new Date\(\)/)).toEqual([])
  })
})
