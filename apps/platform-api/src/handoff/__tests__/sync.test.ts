/**
 * HND-02 step 7 without a database: a thread state's run status, the end it gives a run, when two changes are the same,
 * and the address a pull request is linked by.
 */
import { describe, expect, test } from 'bun:test'
import { CLOUD_RUN_ERRORS, CLOUD_RUN_FINAL_STATUSES } from '@nexgile/platform-client'
import { changeKey, prLinkUrl, runEndFor, runStatusFor, type ThreadChangeInput } from '../sync.ts'

const STATES = ['working', 'queued', 'needs_you', 'finished', 'blocked', 'failed', 'stopped', 'resolved'] as const

describe('runStatusFor', () => {
  test('working and queued run; needs you and blocked need the person; finished and resolved finish; failed and stopped end so', () => {
    expect(Object.fromEntries(STATES.map((s) => [s, runStatusFor(s)]))).toEqual({
      working: 'running',
      queued: 'running',
      needs_you: 'needs_you',
      finished: 'finished',
      blocked: 'needs_you',
      failed: 'failed',
      stopped: 'stopped',
      resolved: 'finished',
    })
  })
})

describe('runEndFor', () => {
  test('only a final state ends a run', () => {
    for (const state of STATES) {
      const end = runEndFor({ state })
      expect([state, end === null]).toEqual([state, !(CLOUD_RUN_FINAL_STATUSES as readonly string[]).includes(runStatusFor(state))])
    }
  })

  test('finished and resolved: finished, no code', () => {
    expect(runEndFor({ state: 'finished', summary: 'Added the toggle.' })).toEqual({ status: 'finished' })
    expect(runEndFor({ state: 'resolved' })).toEqual({ status: 'finished' })
  })

  test('failed: thread_failed with the summary, else the stop reason in words, else nothing', () => {
    expect(runEndFor({ state: 'failed', summary: 'The build broke.' })).toEqual({ status: 'failed', errorCode: 'thread_failed', errorMessage: 'The build broke.' })
    expect(runEndFor({ state: 'failed', stopReason: 'cost_limit' })).toMatchObject({ status: 'failed', errorCode: 'thread_failed', errorMessage: expect.stringMatching(/budget/i) })
    expect(runEndFor({ state: 'failed' })).toEqual({ status: 'failed', errorCode: 'thread_failed', errorMessage: null })
  })

  test('stopped: budget_reached ("Stopped at its budget."), stopped_by_person, else thread_stopped', () => {
    expect(runEndFor({ state: 'stopped', stopReason: 'cost_limit' })).toEqual({ status: 'stopped', errorCode: 'budget_reached', errorMessage: 'Stopped at its budget.' })
    expect(runEndFor({ state: 'stopped', stopReason: 'person' })).toMatchObject({ status: 'stopped', errorCode: 'stopped_by_person' })
    expect(runEndFor({ state: 'stopped', stopReason: 'workspace_stopped', summary: 'The workspace stopped.' })).toMatchObject({ status: 'stopped', errorCode: 'thread_stopped' })
    // the coordinator's own reason, when it gave one
    expect(runEndFor({ state: 'stopped', stopReason: 'coordinator', summary: 'Stopped by the coordinator: SHOP-2 has a pull request already.' })?.errorMessage).toBe('Stopped by the coordinator: SHOP-2 has a pull request already.')
    expect(runEndFor({ state: 'stopped', stopReason: 'coordinator' })?.errorMessage).toBe("The workstream's coordinator stopped it.")
    expect(runEndFor({ state: 'stopped' })).toEqual({ status: 'stopped', errorCode: 'thread_stopped', errorMessage: null })
  })

  test('every code it gives is one the run shows (CLOUD_RUN_ERRORS)', () => {
    for (const state of STATES)
      for (const stopReason of [undefined, 'cost_limit', 'person', 'other'])
        for (const summary of [undefined, 'x']) {
          const code = runEndFor({ state, stopReason, summary })?.errorCode
          if (code) expect(Object.hasOwn(CLOUD_RUN_ERRORS, code)).toBe(true)
        }
  })
})

describe('changeKey', () => {
  const base: Pick<ThreadChangeInput, 'state' | 'pr' | 'branch' | 'stopReason'> = { state: 'finished', pr: { url: 'https://github.com/a/b/pull/7', number: 7, state: 'open' }, branch: 'nexgile/thread-runner/k-1' }

  test('the same state, pull request and branch are the same change; the summary and the money are not part of it', () => {
    expect(changeKey(base)).toBe(changeKey({ ...base }))
    expect(changeKey({ ...base, summary: 'other', spentUsd: 3 } as typeof base)).toBe(changeKey(base))
  })

  test('another state, pull request state, address, branch or stop reason is another change', () => {
    const others = [
      { ...base, state: 'working' as const },
      { ...base, pr: { ...base.pr!, state: 'merged' as const } },
      { ...base, pr: { ...base.pr!, url: 'https://github.com/a/b/pull/8' } },
      { ...base, pr: undefined },
      { ...base, branch: 'other' },
      { ...base, state: 'stopped' as const, stopReason: 'person' },
    ]
    const keys = new Set([changeKey(base), ...others.map(changeKey)])
    expect(keys.size).toBe(others.length + 1)
  })

  test('at most 2,100 characters (the column)', () => {
    expect(changeKey({ ...base, pr: { url: `https://github.com/${'a'.repeat(5000)}`, number: 1, state: 'open' } }).length).toBe(2100)
  })
})

describe('prLinkUrl', () => {
  const pr = (url: string, number = 7) => ({ url, number })
  test("GitHub's address stays; another host's address of the run's repository becomes GitHub's, in the repository's own case", () => {
    expect(prLinkUrl('acme/app', pr('https://github.com/acme/app/pull/7'))).toBe('https://github.com/acme/app/pull/7')
    expect(prLinkUrl('Acme/App', pr('https://host.docker.internal:4112/acme/app/pull/7'))).toBe('https://github.com/Acme/App/pull/7')
    expect(prLinkUrl('acme/app', pr('https://ghe.example/acme/app/pull/7/'))).toBe('https://github.com/acme/app/pull/7')
  })

  test('anything else is passed on as reported (SPC-10 refuses what is not a GitHub pull request)', () => {
    expect(prLinkUrl('acme/app', pr('https://host.test/acme/other/pull/7'))).toBe('https://host.test/acme/other/pull/7')
    expect(prLinkUrl('acme/app', pr('https://host.test/acme/app/pull/8'))).toBe('https://host.test/acme/app/pull/8')
    expect(prLinkUrl('acme/app', pr('http://host.test/acme/app/pull/7'))).toBe('http://host.test/acme/app/pull/7')
    expect(prLinkUrl('acme/app', pr('https://host.test/x/acme/app/pull/7'))).toBe('https://host.test/x/acme/app/pull/7')
    expect(prLinkUrl('acme/app', pr('https://host.test/acme/app/issues/7'))).toBe('https://host.test/acme/app/issues/7')
    expect(prLinkUrl('acme/app', pr('not a url'))).toBe('not a url')
    expect(prLinkUrl(null, pr('https://host.test/acme/app/pull/7'))).toBe('https://host.test/acme/app/pull/7')
  })
})
