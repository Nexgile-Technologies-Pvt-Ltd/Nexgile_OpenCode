/** `bun run test:day` (../on-another-day.ts): which moment it takes, and that the clock moves while every wait stays as long as it was. */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildClock, clockEnv, main, readArgs } from '../on-another-day.ts'

/** New Year's Day 2027, 08:15:30 in UTC. */
const NOW = Date.parse('2027-01-01T08:15:30Z')
const asked = (...args: string[]) => readArgs([...args, 'some.test.ts'], NOW, 'UTC')
/** The moment that the clock shows then, or what is wrong. */
const moment = (...args: string[]) => {
  const read = asked(...args)
  return 'problem' in read ? read.problem : new Date(NOW + read.ahead * 1000).toISOString().slice(0, 19)
}

describe('which moment it takes', () => {
  test('a day, at this time of day or at another one', () => {
    expect(moment('2028-02-29')).toBe('2028-02-29T08:15:30')
    expect(moment('2028-02-29', '--at=23:59')).toBe('2028-02-29T23:59:00')
    expect(moment('+45')).toBe('2027-02-15T08:15:30')
    expect(moment('-1')).toBe('2026-12-31T08:15:30')
    expect(moment('+45', '--at=00:00')).toBe('2027-02-15T00:00:00')
  })

  test('in a time zone, where it can be another day already', () => {
    // 21:15 in Auckland, where summer time holds until April
    expect(moment('2028-02-29', '--zone=Pacific/Auckland')).toBe('2028-02-29T08:15:30')
    expect(moment('2028-02-29', '--zone=Pacific/Auckland', '--at=11:00')).toBe('2028-02-28T22:00:00')
    // 00:15 in Los Angeles: seven hours and not eight behind UTC on that day in June
    expect(moment('2027-06-30', '--zone=America/Los_Angeles')).toBe('2027-06-30T07:15:30')
  })

  test('on the two nights in which the clock jumps', () => {
    const berlin = (day: string, at: string) => moment(day, `--at=${at}`, '--zone=Europe/Berlin')
    expect([berlin('2027-03-28', '01:30'), berlin('2027-03-28', '03:30')]).toEqual(['2027-03-28T00:30:00', '2027-03-28T01:30:00'])
    // 02:30 is not there in March, and is there twice in October
    expect([berlin('2027-03-28', '02:30'), berlin('2027-10-31', '02:30')]).toEqual(['2027-03-28T01:30:00', '2027-10-31T00:30:00'])
  })

  test('what it does not understand, it says', () => {
    expect(moment('2027-02-29')).toBe('2027-02-29 is not a day like 2028-02-29 or +45')
    expect(moment('2027-13-01')).toBe('2027-13-01 is not a day like 2028-02-29 or +45')
    expect(moment('tomorrow')).toBe('tomorrow is not a day like 2028-02-29 or +45')
    expect(moment('+1', '--at=24:00')).toBe('24:00 is not a time of day like 01:30')
    expect(moment('+1', '--zone=Berlin')).toBe('Berlin is not a time zone like Europe/Berlin')
    expect(moment('+1', '--database')).toBe('--database is not known here')
    expect(readArgs([], NOW)).toEqual({ problem: 'say which day' })
    expect(readArgs(['+1'], NOW)).toEqual({ problem: 'say which tests: all of them take hours' })
  })

  test('a database test is known by its name, another filter by --db', () => {
    const db = (...files: string[]) => (readArgs(['+1', ...files], NOW) as { db: boolean }).db
    expect([db('a/b.integration.ts'), db('--db', 'specs/handoff'), db('a/b.test.ts')]).toEqual([true, true, false])
  })
})

test('a wrong call ends with 2 and shows how it is called', async () => {
  const wrong: string[] = []
  expect(await main(['2027-02-30', 'x'], { say: () => {}, wrong: (line) => wrong.push(line) })).toBe(2)
  expect(wrong.join('\n')).toContain('bun run test:day <day>')
})

const dir = mkdtempSync(join(tmpdir(), 'nexgile-another-day-'))
const built = buildClock(dir)
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))

describe.skipIf('problem' in built)('the clock', () => {
  const library = 'library' in built ? built.library : ''
  const AHEAD = 424 * 86_400
  const run = (script: string, ahead = AHEAD) => {
    const r = Bun.spawnSync([process.execPath, '-e', script], { env: { ...process.env, ...clockEnv(library, ahead, '') } })
    expect(r.stderr.toString()).toBe('')
    return r.stdout.toString().trim()
  }

  test('a program and what it starts have the other day, also with an environment of its own', () => {
    const at = run(`
      import { execFileSync, spawn } from 'node:child_process'
      const env = { PATH: process.env.PATH }
      console.log(Date.now() / 1000)
      console.log(Bun.spawnSync(['date', '+%s']).stdout.toString().trim())
      console.log(Bun.spawnSync(['date', '+%s'], { env }).stdout.toString().trim())
      console.log((await new Response(Bun.spawn({ cmd: ['date', '+%s'], env, stdout: 'pipe' }).stdout).text()).trim())
      console.log(execFileSync('date', ['+%s'], { env, encoding: 'utf8' }).trim())
      // a program that starts another one
      console.log(execFileSync(process.execPath, ['-e', "console.log(Bun.spawnSync(['date', '+%s'], { env: { PATH: process.env.PATH } }).stdout.toString())"], { env, encoding: 'utf8' }).trim())
      spawn('date', ['+%s'], { env, stdio: 'inherit' })`).split('\n').map(Number)
    expect(at).toHaveLength(7)
    for (const one of at) expect(Math.abs(one * 1000 - Date.now() - AHEAD * 1000)).toBeLessThan(30_000)
  }, 30_000)

  for (const [name, ahead] of [['ahead', AHEAD], ['behind', -AHEAD]] as const) {
    test(`a wait until a moment of the day is as long as it was, with the clock ${name}`, () => {
      // 300 ms, with the two ways in which a program gives such a moment: of the clock that was moved, and of the one that was not
      const waited = run(`
        import { dlopen, ptr } from 'bun:ffi'
        const { symbols } = dlopen(${JSON.stringify(library)}, { sem_timedwait: { args: ['ptr', 'ptr'], returns: 'i32' } })
        for (const back of [0, ${ahead} * 1000]) {
          const moment = Date.now() + 300 - back
          const before = performance.now()
          const ended = symbols.sem_timedwait(ptr(new Uint8Array(64)), ptr(new BigInt64Array([BigInt(Math.floor(moment / 1000)), BigInt(moment % 1000) * 1000000n])))
          console.log(ended, Math.round(performance.now() - before))
        }`, ahead).split('\n').map((line) => line.split(' ').map(Number))
      expect(waited).toHaveLength(2)
      for (const [ended, ms] of waited) {
        expect(ended).toBe(-1)
        expect(ms).toBeGreaterThan(200)
        expect(ms).toBeLessThan(10_000)
      }
    }, 30_000)
  }
})
