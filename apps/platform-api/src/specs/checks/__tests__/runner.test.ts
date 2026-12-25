/**
 * The checks threads of platform-api (SPC-08 step 8): a run answers the findings of `runSpecChecks` with ART-23's
 * credential check added; a run that never ends is stopped at its time and the thread replaced; a run that throws is
 * `failed`; the runner keeps working after both; too many waiting runs are `busy`; the cache keeps the last results.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { ChecksCache, ChecksStopped, ChecksUnavailable, createChecksRunner, ResultCache } from '../runner.ts'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Sign in.',
  '',
  '### Requirement 1: Sign in',
  '',
  '**User Story:** As a user, I want to sign in, so that I see my work.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. the system should respond fast',
  '2. WHEN the user signs in THEN THE system SHALL show the dashboard within 2 seconds',
  '',
].join('\n')

const runner = createChecksRunner({ timeoutMs: 1000, workers: 1, maxQueued: 2 })
afterAll(() => runner.close())

describe('the checks runner', () => {
  test('a run answers the findings, with the credential check the browser cannot run', async () => {
    const withKey = REQUIREMENTS.replace('Sign in.', 'Sign in with ghp_0123456789abcdefABCDEF0123456789abcd.') // gitleaks:allow: a test value, not a secret (OPS-05)
    const result = await runner.run([{ kind: 'requirements', markdown: withKey }], { name: 'demo', type: 'feature' })
    const codes = result.findings.map((f) => `${f.code}@${f.line}`)
    expect(codes).toContain('EARS_FORM@13')
    expect(codes).toContain('SPEC_SECRET@5')
    const secret = result.findings.find((f) => f.code === 'SPEC_SECRET')!
    // the rule's name, never the value
    expect(JSON.stringify(secret)).not.toContain('ghp_')
  })

  test('a run that never ends is stopped at its time, and the next run gets a new thread', async () => {
    const started = performance.now()
    const error = await runner.run([{ kind: 'requirements', markdown: REQUIREMENTS }], {}, { fault: 'hang' }).then(
      () => null,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(ChecksStopped)
    expect((error as ChecksStopped).durationMs).toBeGreaterThanOrEqual(990)
    expect(performance.now() - started).toBeLessThan(3000)
    const after = await runner.run([{ kind: 'requirements', markdown: REQUIREMENTS }], {})
    expect(after.findings.some((f) => f.code === 'EARS_FORM')).toBe(true)
  })

  test('a run that throws is failed, and the runner keeps working', async () => {
    const error = await runner.run([{ kind: 'requirements', markdown: REQUIREMENTS }], {}, { fault: 'throw' }).then(
      () => null,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(ChecksUnavailable)
    expect((error as ChecksUnavailable).reason).toBe('failed')
    expect((await runner.run([{ kind: 'requirements', markdown: REQUIREMENTS }], {})).findings.length).toBeGreaterThan(0)
  })

  test('runs past the queue are busy at once', async () => {
    const files = [{ kind: 'requirements' as const, markdown: REQUIREMENTS }]
    const runs = [runner.run(files, {}), runner.run(files, {}), runner.run(files, {})]
    const fourth = await runner.run(files, {}).then(
      () => null,
      (e: unknown) => e,
    )
    expect(fourth).toBeInstanceOf(ChecksUnavailable)
    expect((fourth as ChecksUnavailable).reason).toBe('busy')
    await Promise.all(runs)
  })

  test('a closed runner answers closed', async () => {
    const closed = createChecksRunner({ workers: 1 })
    closed.close()
    const error = await closed.run([], {}).then(
      () => null,
      (e: unknown) => e,
    )
    expect((error as ChecksUnavailable).reason).toBe('closed')
  })
})

describe('the checks cache', () => {
  test('keeps the most recently used results', () => {
    const cache = new ChecksCache(2)
    const result = (n: number) => ({ diagnostics: [], earsIssues: [], analysis: null, bugfix: null, placeholders: [], frontMatter: [], traceability: null, languages: [], findings: [], omitted: n })
    cache.set('a', result(1))
    cache.set('b', result(2))
    expect(cache.get('a')?.omitted).toBe(1)
    cache.set('c', result(3))
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')?.omitted).toBe(1)
    expect(cache.get('c')?.omitted).toBe(3)
    expect(cache.size).toBe(2)
  })

  test('whoever asks while a run goes on gets its result, and a run that failed is made again', async () => {
    const cache = new ResultCache<string>(2)
    let runs = 0
    const slow = async () => {
      runs++
      await Bun.sleep(5)
      return `run ${runs}`
    }
    expect(cache.going('a')).toBeUndefined()
    const [first, second] = [cache.once('a', slow), cache.once('a', slow)]
    expect(await cache.going('a')).toBe('run 1')
    expect(await Promise.all([first, second, cache.once('a', slow), cache.going('a')])).toEqual(['run 1', 'run 1', 'run 1', 'run 1'])
    expect(cache.get('a')).toBe('run 1')

    const failing = () => {
      runs++
      throw new Error(`no ${runs}`)
    }
    expect((await Promise.allSettled([cache.once('b', failing), cache.once('b', failing)])).map((r) => (r as PromiseRejectedResult).reason.message)).toEqual(['no 2', 'no 2'])
    expect(cache.going('b')).toBeUndefined()
    expect(await cache.once('b', slow)).toBe('run 3')
  })
})
