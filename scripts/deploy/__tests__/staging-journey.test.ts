/**
 * staging-journey.ts (OPS-03 step 4.7): it signs exactly the journey's four people in, hands the journey the folder,
 * their emails and the web app but never a password, removes the folder whatever happened, and refuses to run without
 * what the journey needs, and fails when the journey ran no step (a skip is not a pass). The real sign-in is
 * staging-sign-in.test.ts's; here it is a stand-in that writes the files, and the journey a stand-in that writes the
 * step log.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JOURNEY, journeyEnv, journeySteps, main, type JourneyDeps } from '../staging-journey.ts'

const PASSWORD = 'pw-journey-never-handed-on'
const USERS = JSON.stringify([
  { name: 'e2e-owner', email: 'e2e-owner@staff.test', password: PASSWORD },
  { name: 'specs-asha', email: 'specs-asha@staff.test', password: `${PASSWORD}-a` },
  { name: 'specs-ben', email: 'specs-ben@staff.test', password: `${PASSWORD}-b` },
  { name: 'specs-chen', email: 'specs-chen@staff.test', password: `${PASSWORD}-c` },
  { name: 'specs-vik', email: 'specs-vik@staff.test', password: `${PASSWORD}-v` },
])
const ENV = { NEXGILE_STAGING_TEST_USERS: USERS, E2E_PHASE4_MODEL_URL: 'http://fake-model.staging.internal:8080', PATH: '/usr/bin' }
const tmpRoot = mkdtempSync(join(tmpdir(), 'staging-journey-test-'))
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }))

interface Seen {
  signIn: string[][]
  run: { argv: readonly string[]; env: Record<string, string | undefined>; files: string[]; mode: number }[]
  logs: string[]
}

function deps(over: { signInCode?: number; runCode?: number; steps?: { pass: boolean }[] | null } = {}): { d: Partial<JourneyDeps>; seen: Seen } {
  const seen: Seen = { signIn: [], run: [], logs: [] }
  const report = join(mkdtempSync(join(tmpRoot, 'report-')), 'phase4-journey.json')
  // A step log left by an earlier run must not count as this run's
  writeFileSync(report, JSON.stringify({ journey: 'phase4', steps: [{ pass: true }] }))
  const d: Partial<JourneyDeps> = {
    tmp: tmpRoot,
    report,
    signIn: async argv => {
      seen.signIn.push(argv)
      const out = argv[argv.indexOf('--out') + 1]!
      for (const name of argv[argv.indexOf('--only') + 1]!.split(',')) writeFileSync(join(out, `${name}.json`), '{"cookies":[],"origins":[]}', { mode: 0o600 })
      return over.signInCode ?? 0
    },
    run: (argv, env) => {
      const dir = env.E2E_STORAGE_STATE_DIR!
      seen.run.push({ argv, env, files: readdirSync(dir).sort(), mode: statSync(dir).mode & 0o777 })
      const steps = over.steps === undefined ? [{ pass: true }, { pass: true }] : over.steps
      if (steps) writeFileSync(report, JSON.stringify({ journey: 'phase4', steps }))
      return over.runCode ?? 0
    },
    log: line => seen.logs.push(line),
    error: line => seen.logs.push(line),
  }
  return { d, seen }
}

describe('staging-journey.ts', () => {
  test('signs the four people in, runs the journey in Chromium with their emails and no password, then removes the folder', async () => {
    const { d, seen } = deps()
    expect(await main(['--base-url', 'https://app.staging.example.com'], ENV, d)).toBe(0)
    expect(seen.signIn).toHaveLength(1)
    expect(seen.signIn[0]!.slice(0, 2)).toEqual(['--base-url', 'https://app.staging.example.com'])
    expect(seen.signIn[0]![seen.signIn[0]!.indexOf('--only') + 1]).toBe('specs-asha,specs-ben,specs-chen,specs-vik')
    const run = seen.run[0]!
    expect(run.argv).toEqual(JOURNEY)
    expect(run.argv).toEqual(['bun', 'run', 'test:e2e:web', '--', '--project=chromium', '--grep', '@phase4'])
    expect(run.files).toEqual(['specs-asha.json', 'specs-ben.json', 'specs-chen.json', 'specs-vik.json'])
    // Windows keeps no POSIX modes (a folder reads 0o666 there), as in the cloud runner's tests
    if (process.platform !== 'win32') expect(run.mode).toBe(0o700)
    expect(JSON.parse(run.env.E2E_PHASE4_PEOPLE!)).toEqual({ asha: 'specs-asha@staff.test', ben: 'specs-ben@staff.test', chen: 'specs-chen@staff.test', vik: 'specs-vik@staff.test' })
    expect(run.env.NEXGILE_E2E_WEB_URL).toBe('https://app.staging.example.com')
    expect(run.env.E2E_PHASE4_MODEL_URL).toBe(ENV.E2E_PHASE4_MODEL_URL)
    expect(run.env.NEXGILE_STAGING_TEST_USERS).toBeUndefined()
    expect(JSON.stringify(run.env)).not.toContain(PASSWORD)
    expect(existsSync(run.env.E2E_STORAGE_STATE_DIR!)).toBe(false)
    expect(seen.logs.join('\n')).not.toContain(PASSWORD)
    expect(seen.logs.at(-1)).toBe('The journey passed: 2 steps')
  })

  test('a journey that ran no step fails the step: Playwright skipped it (staging before #580 B), and an old step log does not count', async () => {
    const { d, seen } = deps({ steps: null })
    expect(await main(['--base-url', 'https://app.staging.example.com'], ENV, d)).toBe(1)
    expect(seen.logs.at(-1)).toContain('the journey ran no step (Playwright skipped it')
    expect(seen.logs.at(-1)).toContain('#580 B')
    expect(existsSync(seen.run[0]!.env.E2E_STORAGE_STATE_DIR!)).toBe(false)
    const empty = deps({ steps: [] })
    expect(await main(['--base-url', 'https://app.staging.example.com'], ENV, empty.d)).toBe(1)
  })

  test('a step log with a failed step fails the step even when Playwright exits 0', async () => {
    const { d, seen } = deps({ steps: [{ pass: true }, { pass: false }] })
    expect(await main(['--base-url', 'https://app.staging.example.com'], ENV, d)).toBe(1)
    expect(seen.logs.at(-1)).toContain("1 of the journey's 2 steps failed")
  })

  test('journeySteps reads the step log, and counts nothing for a missing or broken one', () => {
    const file = join(mkdtempSync(join(tmpRoot, 'steps-')), 'log.json')
    expect(journeySteps(file)).toEqual({ total: 0, failed: 0 })
    writeFileSync(file, '{not json')
    expect(journeySteps(file)).toEqual({ total: 0, failed: 0 })
    writeFileSync(file, JSON.stringify({ steps: [{ pass: true }, { pass: false }, {}] }))
    expect(journeySteps(file)).toEqual({ total: 3, failed: 2 })
  })

  test("a failed journey fails the step with the journey's code, and the folder is still removed", async () => {
    const { d, seen } = deps({ runCode: 3 })
    expect(await main(['--base-url', 'https://app.staging.example.com'], ENV, d)).toBe(3)
    expect(existsSync(seen.run[0]!.env.E2E_STORAGE_STATE_DIR!)).toBe(false)
    expect(seen.logs.at(-1)).toContain('The journey failed (exit 3)')
  })

  test('a person not signed in stops it before the journey, and leaves no folder', async () => {
    const { d, seen } = deps({ signInCode: 1 })
    expect(await main(['--base-url', 'https://app.staging.example.com'], ENV, d)).toBe(1)
    expect(seen.run).toHaveLength(0)
    expect(readdirSync(tmpRoot).filter(n => n.startsWith('nexgile-phase4-'))).toEqual([])
  })

  test('refuses to run without the people, one of the four, or the fake model, and never with another address', async () => {
    const cases: [string[], Record<string, string | undefined>, string][] = [
      [['--base-url', 'https://app.staging.example.com'], { ...ENV, NEXGILE_STAGING_TEST_USERS: '' }, 'NEXGILE_STAGING_TEST_USERS is not set'],
      [['--base-url', 'https://app.staging.example.com'], { ...ENV, E2E_PHASE4_MODEL_URL: ' ' }, 'E2E_PHASE4_MODEL_URL is not set'],
      [['--base-url', 'https://app.staging.example.com'], { ...ENV, NEXGILE_STAGING_TEST_USERS: JSON.stringify(JSON.parse(USERS).filter((u: { name: string }) => u.name !== 'specs-vik')) }, 'lacks one of specs-asha, specs-ben, specs-chen, specs-vik'],
      [['--base-url', 'http://app.staging.example.com'], ENV, 'error:'],
      [['--base-url'], ENV, '--base-url <url> is the only argument'],
      [['--base-url', 'https://app.staging.example.com', '--extra', 'x'], ENV, '--base-url <url> is the only argument'],
    ]
    for (const [argv, env, message] of cases) {
      const { d, seen } = deps()
      expect({ argv, code: await main(argv, env, d) }).toEqual({ argv, code: 2 })
      expect(seen.logs.join('\n')).toContain(message)
      expect(seen.signIn).toHaveLength(0)
      expect(seen.run).toHaveLength(0)
    }
  })

  test("journeyEnv keeps the caller's environment but the passwords", () => {
    const env = journeyEnv({ ...ENV, CI: 'true' }, '/tmp/x', { asha: 'a@x.test' }, 'https://app.staging.example.com')
    expect(env).toEqual({ E2E_PHASE4_MODEL_URL: ENV.E2E_PHASE4_MODEL_URL, PATH: '/usr/bin', CI: 'true', E2E_STORAGE_STATE_DIR: '/tmp/x', E2E_PHASE4_PEOPLE: '{"asha":"a@x.test"}', NEXGILE_E2E_WEB_URL: 'https://app.staging.example.com' })
  })
})
