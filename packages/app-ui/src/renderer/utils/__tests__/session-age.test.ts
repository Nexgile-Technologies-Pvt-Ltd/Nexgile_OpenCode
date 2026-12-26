/** The short age of a chat ("7m") on a computer whose clock is not that of the computer the work runs on. */
import { afterEach, describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { setHostClock } from '@nexgile/ui/host-clock'
import { formatShortRelativeTime } from '../../components/automations/utils'
import { formatShortAge } from '../session'

setupI18n()
const MINUTE = 60_000
afterEach(() => setHostClock(() => Date.now()))

describe('how old something of the work is', () => {
  test('counts with this computer\'s clock where the work is here, too', () => {
    expect(formatShortAge(Date.now() - 7 * MINUTE)).toBe('7m')
    expect(formatShortRelativeTime(Date.now() - 7 * MINUTE)).toBe('7m ago')
  })

  test('counts with the clock of the work when this computer is twelve minutes fast or slow', () => {
    for (const wrong of [12 * MINUTE, -12 * MINUTE]) {
      const work = () => Date.now() - wrong
      setHostClock(work)
      expect(formatShortAge(work() - 5000)).toBe('5s')
      expect(formatShortAge(work() - 7 * MINUTE)).toBe('7m')
      expect(formatShortRelativeTime(work() - 5000)).toBe('Just now')
    }
  })
})
