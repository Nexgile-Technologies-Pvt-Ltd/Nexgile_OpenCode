/** BRW-08: a recording's time on the Browser panel's toolbar. */
import { describe, expect, it } from 'bun:test'
import { recordingElapsedNow, recordingTimeLabel, type BrowserRecordingInfo } from '../browser-recording'

describe('recording time (BRW-08)', () => {
  it('reads as m:ss, then h:mm:ss', () => {
    expect(recordingTimeLabel(0)).toBe('0:00')
    expect(recordingTimeLabel(7_900)).toBe('0:07')
    expect(recordingTimeLabel(754_000)).toBe('12:34')
    expect(recordingTimeLabel(3_723_000)).toBe('1:02:03')
    expect(recordingTimeLabel(-5)).toBe('0:00')
  })

  it('counts on from the info while recording, and stands still while paused', () => {
    const info: BrowserRecordingInfo = { format: 'gif', by: 'user', startedAt: 0, paused: false, elapsedMs: 4_000 }
    expect(recordingElapsedNow(info, 10_000, 12_500)).toBe(6_500)
    expect(recordingElapsedNow({ ...info, paused: true }, 10_000, 12_500)).toBe(4_000)
    expect(recordingElapsedNow(info, 10_000, 9_000)).toBe(4_000)
  })
})
