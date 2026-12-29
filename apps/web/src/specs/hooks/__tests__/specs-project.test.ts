/** What a page shows once its project could not be read: an open page stays while the server is out of reach. */
import { describe, expect, test } from 'bun:test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { afterFailedReading, type ProjectState } from '../useSpecsProject'

const refused = (status: number, code: string) => Object.assign(new Error('x'), { status, code })
const OUT_OF_REACH = [Object.assign(new Error('x'), { code: 'network' }), Object.assign(new Error('x'), { code: 'timeout' }), refused(503, 'unavailable'), refused(500, 'internal'), refused(429, 'rate_limited')]
const ready: ProjectState = { status: 'ready', project: { id: 'p1', key: 'SHOP' } as SpecProjectDetail }

describe('a project that could not be read', () => {
  test('an open page stays, with what was typed on it, when the server could not be asked again', () => {
    for (const error of OUT_OF_REACH) expect(afterFailedReading(ready, error, true)).toBe(ready)
  })

  test('it goes when the person may not see the project any more', () => {
    expect(afterFailedReading(ready, refused(404, 'not_found'), true)).toEqual({ status: 'notFound' })
    const error = refused(403, 'forbidden')
    expect(afterFailedReading(ready, error, true)).toEqual({ status: 'error', error })
  })

  test('a page that shows nothing yet says what is wrong, at the first reading and after Retry', () => {
    for (const error of OUT_OF_REACH) {
      expect(afterFailedReading({ status: 'loading' }, error, false)).toEqual({ status: 'error', error })
      expect(afterFailedReading({ status: 'error', error: new Error('before') }, error, true)).toEqual({ status: 'error', error })
      // the first reading of another visit to the page
      expect(afterFailedReading(ready, error, false)).toEqual({ status: 'error', error })
    }
  })
})
