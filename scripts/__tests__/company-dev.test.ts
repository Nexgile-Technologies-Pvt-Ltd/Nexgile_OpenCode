/** `bun run company:dev` (PRV-1, #2476): what it understands, and what it refuses in a sentence. `infra/dev/company/__tests__` tests the rows. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FIXED_NUMBER } from '../../infra/dev/company/numbers.ts'
import { parseArgs, WrongUse } from '../company-dev.ts'
import { STACK_PORTS } from '../cloud-dev/ports.ts'

const ROOT = join(import.meta.dir, '../..')
const SCRIPT = join(ROOT, 'scripts/company-dev.ts')
const run = (args: string[], env: Record<string, string> = {}): { code: number; out: string } => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, '--no-env-file', SCRIPT, ...args], { cwd: ROOT, env: { ...process.env, ...env } })
  return { code: exitCode, out: `${stdout}${stderr}` }
}

describe('what somebody types', () => {
  test('starts everything in full size when nothing is said', () => {
    expect(parseArgs([])).toEqual({ command: 'up', size: 'full', seed: FIXED_NUMBER, standIns: false, yes: false, system: null, question: null })
    expect(parseArgs(['--size=small', '--number=0', '--stand-ins'])).toMatchObject({ command: 'up', size: 'small', seed: 0, standIns: true })
    expect(parseArgs(['stop'])).toMatchObject({ command: 'stop', system: null })
    expect(parseArgs(['stop', 'erp'])).toMatchObject({ command: 'stop', system: 'erp' })
    expect(parseArgs(['answers', 'turnover-november'])).toMatchObject({ command: 'answers', question: 'turnover-november' })
  })
  test.each([
    [['--size=huge'], '--size is one of full, small'], [['--size=toString'], '--size is one of'], [['--number='], 'whole number'], [['--number=-1'], 'whole number'], [['--number=1.5'], 'whole number'], [['--number=2147483648'], 'whole number'],
    [['--staging'], 'There is no option --staging'], [['strat'], 'There is no command “strat”'], [['stop', 'hr'], 'There is no system “hr”'], [['start'], 'Say which system'], [['status', 'crm'], 'too much'], [['stop', 'crm', 'erp'], 'too much'],
  ])('%p is refused', (args, says) => {
    expect(() => parseArgs(args)).toThrow(WrongUse)
    expect(() => parseArgs(args)).toThrow(says)
  })
})

describe('the command', () => {
  test('says in one sentence what is wrong, without the way through the code', () => {
    const { code, out } = run(['strat'])
    expect(code).toBe(2)
    expect(out.trim().split('\n')).toHaveLength(1)
    expect(out).not.toContain(' at ')
  })
  test('deletes nothing before somebody says so', () => { expect(run(['reset'])).toEqual({ code: 2, out: expect.stringContaining('reset --yes') }) })
  test.each(['staging', 'production'])('does not run in %s', (NEXGILE_ENV) => { expect(run(['status'], { NEXGILE_ENV })).toEqual({ code: 1, out: expect.stringContaining('development and test only') }) })
  test('reads none of the files with the addresses of staging', () => { expect(readFileSync(SCRIPT, 'utf8')).not.toMatch(/staging-db|fly-workspaces/) })
})

test('the guide names every command, option, port and account', () => {
  const guide = readFileSync(join(ROOT, 'docs/agents/made-up-company.md'), 'utf8')
  for (const word of ['status', 'answers', 'check', 'stop', 'start', 'reset --yes', '--size=small', '--number=', '--stand-ins', 'lumina_reader', 'lumina_person', 'lumina_writer']) expect(guide).toContain(word)
  for (const { env, default: port } of STACK_PORTS.filter(({ env }) => env.startsWith('NEXGILE_DEV_COMPANY_'))) { expect(guide).toContain(env); expect(guide).toContain(String(port)) }
})
