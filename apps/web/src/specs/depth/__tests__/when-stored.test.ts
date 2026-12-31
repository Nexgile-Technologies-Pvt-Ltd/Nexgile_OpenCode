/** DPH-6: an answer to a case of a requirement that was typed a moment ago waits until its text is stored. */
import { describe, expect, test } from 'bun:test'
import { sayProblem } from '../use-page-cases'
import { TRIES_AFTER_MS, whenStored } from '../when-stored'

const refused = (reason: string) => Object.assign(new Error(reason), { status: 409, code: 'stale_revision', details: { reason } })
const tried = async (answers: ReadonlyArray<Error | string>) => {
  const waits: number[] = []
  let sent = 0
  const send = async () => {
    const answer = answers[Math.min(sent++, answers.length - 1)]!
    if (typeof answer !== 'string') throw answer
    return answer
  }
  const got = await whenStored(send, async (ms) => void waits.push(ms)).catch((error: Error) => error)
  return { got, sent, waits }
}

describe('an answer to a requirement that is not stored yet', () => {
  test('is sent again until the text is stored, and only then', async () => {
    expect(await tried(['stored'])).toEqual({ got: 'stored', sent: 1, waits: [] })
    expect(await tried([refused('requirement_gone'), refused('requirement_gone'), 'stored'])).toEqual({ got: 'stored', sent: 3, waits: [...TRIES_AFTER_MS.slice(0, 2)] })
  })

  test('stops after a while, and says that it is not stored: nobody else changed it', async () => {
    const { got, sent, waits } = await tried([refused('requirement_gone')])
    expect(sent).toBe(TRIES_AFTER_MS.length + 1)
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(12_000)
    expect(sayProblem(got)).toBe('specs.depth.problem.unsaved')
  })

  test('another refusal is not tried again', async () => {
    const other = refused('state_changed')
    expect(await tried([other, 'never'])).toEqual({ got: other, sent: 1, waits: [] })
    expect(await tried([refused('requirement_gone'), other, 'never'])).toMatchObject({ got: other, sent: 2 })
    expect(sayProblem(other)).toBe('specs.depth.problem.changed')
  })
})
