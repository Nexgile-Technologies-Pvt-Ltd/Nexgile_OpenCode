/** A running export is read until it ends, and the reading stops with its page (`follow-export.ts`, SPC-13 and SCP-9). */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type SpecExport } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { followExport, type ExportEnd } from '../follow-export'

const running = { status: 'running', pullRequest: null } as unknown as SpecExport
const opened = { status: 'opened', pullRequest: { number: 7, url: 'https://github.com/acme/shop/pull/7' } } as unknown as SpecExport
const refusal = (status: number, code: string) => new PlatformApiError({ status, code: code as never, message: code, requestId: 'r' })

/** Answers one after the other; the last one stays. */
function follow(answers: (SpecExport | Error)[], o: { limitMs?: number } = {}) {
  let calls = 0
  const client = {
    call: async () => {
      const answer = answers[Math.min(calls++, answers.length - 1)]!
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as SpecsClient
  const ends: ExportEnd[] = []
  const stop = followExport(client, 'o', 'x', end => ends.push(end), { everyMs: 1, limitMs: o.limitMs ?? 5_000 })
  return { ends, stop, calls: () => calls }
}
const until = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i++) await Bun.sleep(1)
}

describe('followExport', () => {
  test('reads until the pull request is there, then no more', async () => {
    const f = follow([running, running, opened])
    await until(() => f.ends.length > 0)
    expect(f.ends).toMatchObject([{ kind: 'pullRequest', number: 7, url: 'https://github.com/acme/shop/pull/7', updated: false }])
    await Bun.sleep(10)
    expect(f.calls()).toBe(3)
    expect(f.ends.length).toBe(1)
  })

  test('a read that failed for a moment is tried again; one that cannot pass ends it', async () => {
    const f = follow([refusal(503, 'unavailable'), opened])
    await until(() => f.ends.length > 0)
    expect(f.ends[0]?.kind).toBe('pullRequest')
    const gone = follow([refusal(404, 'not_found')])
    await until(() => gone.ends.length > 0)
    expect(gone.ends[0]?.kind).toBe('failed')
    expect(gone.calls()).toBe(1)
  })

  test('after the limit it says that it takes longer than usual', async () => {
    const f = follow([running], { limitMs: 20 })
    await until(() => f.ends.length > 0)
    expect(f.ends).toEqual([{ kind: 'failed', problem: { key: 'specs.repo.export.slow', retryable: true } }])
  })

  test('stopped, it reads and says nothing more', async () => {
    const f = follow([running])
    await until(() => f.calls() > 0)
    f.stop()
    const calls = f.calls()
    await Bun.sleep(15)
    expect(f.calls()).toBeLessThanOrEqual(calls + 1)
    expect(f.ends).toEqual([])
  })
})
