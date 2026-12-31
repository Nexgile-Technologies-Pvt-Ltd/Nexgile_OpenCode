import { describe, expect, test } from 'bun:test'
import { createSecretMask } from '@nexgile/shared/agent/secret-output'
import { ENVIRONMENT_BUILD_LIMITS } from '@nexgile/shared/protocol'
import { BuildLog } from '../build-log.ts'
import { bashArgs, runCommand } from '../run-command.ts'
import { whyFailed, type FailedStep } from '../why-failed.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const texts = (log: BuildLog) => log.after(0, Infinity).lines.map((l) => l.text)

describe('the log of a build', () => {
  test('lines come in order, with their step, and are asked for from where one stopped', () => {
    const log = new BuildLog({ mask: () => null, now: () => new Date('2026-12-30T10:00:00Z') })
    log.say('Cloning')
    const out = log.output(0)
    out.write(bytes('one\ntw'))
    out.write(bytes('o\nthree'))
    out.end()
    log.say('Done', 0)
    expect(log.after(0).lines).toEqual([
      { seq: 1, step: null, at: '2026-12-30T10:00:00.000Z', text: 'Cloning' },
      { seq: 2, step: 0, at: '2026-12-30T10:00:00.000Z', text: 'one' },
      { seq: 3, step: 0, at: '2026-12-30T10:00:00.000Z', text: 'two' },
      { seq: 4, step: 0, at: '2026-12-30T10:00:00.000Z', text: 'three' },
      { seq: 5, step: 0, at: '2026-12-30T10:00:00.000Z', text: 'Done' },
    ])
    expect(log.after(3).lines.map((l) => l.seq)).toEqual([4, 5])
    expect(log.after(99)).toEqual({ lines: [], more: false })
  })

  test('a long log is given out in pieces, and no line is lost or told twice', () => {
    const log = new BuildLog({ mask: () => null })
    for (let i = 0; i < 100; i++) log.say(`line ${i} ${'x'.repeat(100)}`)
    const seen: number[] = []
    for (let after = 0; ;) {
      const part = log.after(after, 1_000)
      seen.push(...part.lines.map((l) => l.seq))
      after = seen.at(-1)!
      if (!part.more) break
    }
    expect(seen).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
  })

  test('of colours, of bars that draw themselves again and of other languages only the words stay', () => {
    const log = new BuildLog({ mask: () => null })
    const out = log.output(0)
    out.write(bytes('\u001b[32mgreen\u001b[0m\r\n10%\r50%\r100% done\r\n\u001b]0;title\u0007after\n'))
    const euro = bytes('Größe 5 €\n')
    out.write(euro.slice(0, 3))
    out.write(euro.slice(3, 11))
    out.write(euro.slice(11))
    out.end()
    expect(texts(log)).toEqual(['green', '100% done', 'after', 'Größe 5 €'])
  })

  test('a step that prints without an end keeps its beginning and its end', () => {
    const log = new BuildLog({ mask: () => null, headChars: 200, tailChars: 100 })
    const out = log.output(0)
    for (let i = 0; i < 1_000; i++) out.write(bytes(`line ${String(i).padStart(4, '0')}\n`))
    out.end()
    const lines = texts(log)
    expect(lines[0]).toBe('line 0000')
    expect(lines.at(-1)).toBe('line 0999')
    expect(lines.length).toBeLessThan(40)
    expect(lines.find((l) => l.startsWith('…'))).toContain('lines are left out')
  })

  test('a secret is replaced, also where one line without an end is cut into pieces', () => {
    const secret = 'tK9-zQ4r+Lm7/xW2vB8nP5cY1hJ6sD3f'
    const log = new BuildLog({ mask: () => createSecretMask({ NPM_TOKEN: secret }), headChars: 10_000_000 })
    const out = log.output(0)
    // At every place around the cuts of a piece, and longer than what is kept of an open line
    const line = `${'a'.repeat(ENVIRONMENT_BUILD_LIMITS.lineChars - 10)}${secret}${'b'.repeat(200_000)}${secret}${'c'.repeat(100_000)}`
    for (let i = 0; i < line.length; i += 777) out.write(bytes(line.slice(i, i + 777)))
    out.write(bytes(`\n${'d'.repeat(ENVIRONMENT_BUILD_LIMITS.lineChars - 10)}${secret}\nplain ${secret} end\n`))
    out.end()
    const all = texts(log).join('')
    expect(all.includes(secret)).toBe(false)
    expect(texts(log).at(-1)).toBe('plain [secret NPM_TOKEN] end')
    expect(all.split('[secret NPM_TOKEN]')).toHaveLength(5)
  })
})

const failed = (over: Partial<FailedStep>): FailedStep => ({ label: 'Libraries', command: 'npm ci', kind: 'step', exitCode: 1, timedOut: false, minutes: 30, output: '', last: '', ...over })

describe('why a step failed', () => {
  test.each([
    ['npm ci', 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/left-pad failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org', 'network', 'registry.npmjs.org'],
    ['curl x', 'curl: (6) Could not resolve host: example.test', 'network', 'example.test'],
    ['go build', 'dial tcp: lookup proxy.golang.org on 127.0.0.11:53: no such host', 'network', 'proxy.golang.org'],
    ['npm ci', 'npm error E403\nnpm error 403 403 Forbidden - GET https://npm.internal.test/x', 'step_failed', 'npm.internal.test'],
    ['pip install x', "HTTPSConnectionPool(host='pypi.test', port=443): Max retries exceeded (Caused by ProxyError('Tunnel connection failed: 403 Forbidden'))\nhost='pypi.test' Tunnel connection failed: 403", 'step_failed', 'network rules'],
    ['make', 'write /x: no space left on device', 'disk_full', 'larger machine'],
    ['sudo apt-get install -y ffmpeg', 'bash: sudo: command not found', 'needs_admin', 'administrator'],
    ['apt-get update', 'E: List directory /var/lib/apt/lists/partial is missing. - Acquire (13: Permission denied)', 'needs_admin', 'administrator'],
    ['true', '', 'step_failed', 'exit code 1'],
  ] as const)('%s: %s', (command, output, code, says) => {
    const why = whyFailed(failed({ command, output, last: output.split('\n').at(-1)! }))
    expect(why.code).toBe(code)
    expect(why.message).toContain(says)
  })

  test('a question that nobody can answer is quoted', () => {
    expect(whyFailed(failed({ timedOut: true, exitCode: null, last: 'Ok to proceed? (y) ' })).message).toContain('did not end within 30 minutes')
    const asked = whyFailed(failed({ timedOut: true, exitCode: null, last: 'Overwrite the file? [y/n] ' }))
    expect(asked.code).toBe('step_timeout')
    expect(asked.message).toContain('Overwrite the file?')
    expect(whyFailed(failed({ timedOut: true, exitCode: null, minutes: 1, last: 'working' })).message).toContain('1 minute and')
  })

  test('the check has codes of its own', () => {
    expect(whyFailed(failed({ kind: 'check' })).code).toBe('check_failed')
    expect(whyFailed(failed({ kind: 'check', timedOut: true })).code).toBe('check_timeout')
    expect(whyFailed(failed({ kind: 'check', exitCode: 127 })).message).toContain('names a program that is not there')
  })
})

const linux = process.platform === 'linux' ? describe : describe.skip
linux('one command', () => {
  const run = async (command: Parameters<typeof runCommand>[0], timeoutMs = 10_000) => {
    let out = ''
    const r = await runCommand(command, { cwd: '/tmp', env: { PATH: process.env.PATH!, X: 'from env' }, writable: [], timeoutMs, onOutput: (c) => { out += new TextDecoder().decode(c) } }).ended
    return { ...r, out }
  }

  test('a line goes through bash, a list of words does not', async () => {
    expect(await run({ line: 'echo "$X" | tr a-z A-Z' })).toEqual({ exitCode: 0, timedOut: false, stopped: false, out: 'FROM ENV\n' })
    expect((await run({ argv: ['echo', '$X', 'a b', '; false'] })).out).toBe('$X a b ; false\n')
    expect(bashArgs({ line: 'x' })).toEqual(['-c', 'x'])
  })

  test('strict: the first command that fails ends the line, also in a pipe', async () => {
    expect(await run({ line: 'false\necho on', strict: true })).toMatchObject({ exitCode: 1, out: '' })
    expect(await run({ line: 'false | cat\necho on', strict: true })).toMatchObject({ exitCode: 1, out: '' })
    expect(await run({ line: 'false\necho on' })).toMatchObject({ exitCode: 0, out: 'on\n' })
  })

  test('nobody answers it, and it has no terminal', async () => {
    expect(await run({ line: 'read answer; echo "[$answer]"; test -t 0 || echo none' })).toMatchObject({ exitCode: 0, out: '[]\nnone\n' })
  })

  test('one that does not listen to the end of its time is killed', async () => {
    const started = performance.now()
    expect(await run({ line: 'trap "" TERM; while :; do sleep 0.2; done' }, 200)).toMatchObject({ timedOut: true, stopped: false })
    expect(performance.now() - started).toBeLessThan(9_000)
  }, 15_000)

  test('what it leaves running does not hold the build', async () => {
    const started = performance.now()
    expect(await run({ line: 'sleep 60 & echo ok' })).toMatchObject({ exitCode: 0, out: 'ok\n' })
    expect(performance.now() - started).toBeLessThan(3_000)
  })

  test('a folder that is not there is a problem of its own', async () => {
    const r = await runCommand({ line: 'true' }, { cwd: '/tmp/not-there-at-all', env: {}, writable: [], timeoutMs: 1_000, onOutput() {} }).ended
    expect(r.exitCode).toBeNull()
    expect(r.problem).toBeDefined()
  })
})
