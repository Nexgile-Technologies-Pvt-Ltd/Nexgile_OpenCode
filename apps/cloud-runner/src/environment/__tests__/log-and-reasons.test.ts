import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSecretMask, secretForms } from '@nexgile/shared/agent/secret-output'
import { ENVIRONMENT_BUILD_LIMITS } from '@nexgile/shared/protocol'
import { addressRuledOut, type RulesInForce, setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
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

  describe('a secret that is broken over lines', () => {
    const TOKEN = 'npm_9fKq27LmZx81RtVw55YbNc3dQa' // gitleaks:allow: a test value, not a secret (OPS-05)
    const secrets = { NPM_TOKEN: TOKEN, DATABASE_URL: 'postgres://shop:s3cr3t-pass@db.acme.test/shop' }
    const make = (more = {}) => {
      const forms = secretForms(secrets)
      return new BuildLog({ mask: () => createSecretMask(secrets), forms: () => forms, ...more })
    }
    const printed = (output: string, log = make()) => {
      const out = log.output(0)
      out.write(bytes(output))
      out.end()
      return { lines: texts(log), last: out.last(), text: out.text() }
    }
    /** No piece of a value of six characters or more is left. */
    const holdsNone = (text: string) => {
      for (const value of Object.values(secrets)) for (let at = 0; at + 6 <= value.length; at++) if (value.slice(at, at + 6) !== 'shop:s' && text.includes(value.slice(at, at + 6))) return value.slice(at, at + 6)
      return null
    }

    test('in two lines, at every place, also with spaces before the second one', () => {
      for (let at = 1; at < TOKEN.length; at++) {
        const { lines } = printed(`token is ${TOKEN.slice(0, at)}\n    ${TOKEN.slice(at)} and more\nnext\n`)
        expect([at, holdsNone(lines.join('\n'))]).toEqual([at, null])
        // Three characters may be shown already when the rest comes: nobody can do anything with them
        expect(lines).toEqual([at < 4 ? `token is ${TOKEN.slice(0, at)}` : 'token is [secret NPM_TOKEN]', '    [secret NPM_TOKEN] and more', 'next'])
      }
    })

    test('in many lines, as `fold` and base64 do it, and character by character as it comes', () => {
      const wrapped = `${TOKEN}`.match(/.{1,7}/g)!.join('\n')
      expect(printed(`a\n${wrapped}\nb\n`).lines).toEqual(['a', ...Array.from({ length: 5 }, () => '[secret NPM_TOKEN]'), 'b'])
      const encoded = Buffer.from(`user:${TOKEN}`).toString('base64').match(/.{1,20}/g)!.join('\n')
      expect(printed(`${encoded}\n`).lines.join('\n')).not.toContain(encoded.split('\n')[1]!)
      const log = make()
      const out = log.output(0)
      for (const c of `x ${TOKEN.slice(0, 10)}\r\n${TOKEN.slice(10)}\n`) out.write(bytes(c))
      out.end()
      expect(texts(log)).toEqual(['x [secret NPM_TOKEN]', '[secret NPM_TOKEN]'])
    })

    test('a line that only looks like the beginning of one is shown as it is, one line later or at the end', () => {
      const log = make()
      const out = log.output(0)
      out.write(bytes('install npm_9fKq\n'))
      expect(texts(log)).toEqual([])
      out.write(bytes('something else\n'))
      expect(texts(log)).toEqual(['install npm_9fKq', 'something else'])
      out.write(bytes('again npm_\n'))
      out.end()
      expect(texts(log)).toEqual(['install npm_9fKq', 'something else', 'again npm_'])
    })

    test('the end of a step that failed does not say it either, with or without a last end of line', () => {
      for (const end of ['', '\n']) {
        const { last, text } = printed(`npm error ${TOKEN.slice(0, 12)}\n${TOKEN.slice(12)}${end}`)
        expect(last).toBe('[secret NPM_TOKEN]')
        expect(holdsNone(text)).toBeNull()
      }
    })

    test('nor does the end of a flood that is cut in the middle of one, wherever that is', () => {
      const pair = `${TOKEN.slice(0, 11)}\n${TOKEN.slice(11)}\n`
      for (let shift = 0; shift < pair.length; shift++) {
        const { lines } = printed('x'.repeat(shift) + '\n' + pair.repeat(4_000), make({ headChars: 200, tailChars: 2_000 }))
        expect([shift, holdsNone(lines.join('\n'))]).toEqual([shift, null])
        expect(lines.some((l) => l.includes('lines are left out here'))).toBe(true)
      }
      // 32 floods of 128 KB: seconds, on a computer that has other things to do
    }, 60_000)

    test('costs next to nothing: 100,000 lines with ten secrets', () => {
      const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`S${i}`, `${i}-${TOKEN}-${TOKEN}`]))
      const forms = secretForms(many)
      const mask = createSecretMask(many)
      const log = new BuildLog({ mask: () => mask, forms: () => forms, headChars: 10_000_000, tailChars: 1_000 })
      const out = log.output(0)
      const chunk = bytes(Array.from({ length: 1_000 }, (_, i) => `[INFO] Compiling module ${i} of the shop with nothing special about it`).join('\n') + '\n')
      const started = performance.now()
      for (let i = 0; i < 100; i++) out.write(chunk)
      out.end()
      expect(texts(log).length).toBe(100_000)
      expect(performance.now() - started).toBeLessThan(8_000)
    })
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

  test('200 MB are read in moments, the runner answers meanwhile, and the end is there', async () => {
    const secret = 'tK9-zQ4r+Lm7/xW2vB8nP5cY1hJ6sD3f'
    const log = new BuildLog({ mask: () => createSecretMask({ NPM_TOKEN: secret }) })
    const out = log.output(0)
    const chunk = bytes(`0123456789012345678901234567890123456 é\nwith ${secret} in it\n`.repeat(800))
    const began = performance.now()
    let [size, count, longest] = [0, 0, 0]
    while (size < 200_000_000) {
      const one = performance.now()
      // Cut at every place of a line, a character and the secret
      const cut = count % chunk.length
      out.write(chunk.subarray(0, cut))
      out.write(chunk.subarray(cut))
      longest = Math.max(longest, performance.now() - one)
      size += chunk.length
      count++
    }
    out.write(bytes('the last line\nAnd now? '))
    expect(out.last()).toBe('And now? ')
    out.end()
    const lines = texts(log)
    // Half a minute before; far below also on a computer that does ten other things
    expect(performance.now() - began).toBeLessThan(10_000)
    expect(longest).toBeLessThan(2_000)
    expect(lines.slice(-2)).toEqual(['the last line', 'And now?'])
    expect(lines.some((l) => l.includes(secret) || l.includes('\uFFFD'))).toBe(false)
    expect(lines.slice(0, 2)).toEqual(['0123456789012345678901234567890123456 é', 'with [secret NPM_TOKEN] in it'])
    // Every line is there or counted
    const told = Number(/… (\d+) lines/.exec(lines.find((l) => l.startsWith('…'))!)![1])
    expect(told + lines.length - 1).toBe(count * 1_600 + 2)
  }, 30_000)

  test('a flood that ends before anything of it had to go is whole, and one without any end of a line keeps its end', () => {
    const log = new BuildLog({ mask: () => null, headChars: 100, tailChars: 50_000 })
    const out = log.output(0)
    const all = Array.from({ length: 2_000 }, (_, i) => `line ${i} €`)
    const text = bytes(`${all.join('\n')}\n`)
    for (let at = 0; at < text.length; at += 7) out.write(text.subarray(at, at + 7))
    out.end()
    expect(texts(log).filter((l) => !l.startsWith('…'))).toEqual(all)
    const dots = new BuildLog({ mask: () => null, headChars: 100, tailChars: 1_000 })
    const long = dots.output(0)
    long.write(bytes('start\n'))
    for (let i = 0; i < 100; i++) long.write(bytes('.'.repeat(64 * 1024)))
    long.write(bytes('END'))
    long.end()
    expect(texts(dots)[0]).toBe('start')
    expect(texts(dots).at(-1)!.endsWith('.END')).toBe(true)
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
    ['npm ci', 'npm error E403\nnpm error 403 403 Forbidden - GET https://npm.internal.test/x', 'step_failed', 'got a "no" from npm.internal.test'],
    ['npm ci', 'npm error code E401\nnpm error Incorrect or missing password for https://npm.internal.test/x', 'step_failed', 'Also for builds'],
    ['npm ci', 'error: GET https://npm.internal.test/npm - 403', 'step_failed', 'got a "no" from npm.internal.test'],
    ['npm ci', 'error: GET https://registry.npmjs.org/npm - 502', 'network', 'registry.npmjs.org'],
    ['npm ci', 'error: ConnectionRefused downloading package manifest npm', 'network', 'an address on the internet'],
    ['npm ci', 'npm error code E503\nnpm error 503 Service Unavailable - GET https://registry.npmjs.org/a/-/a-1.4.3.tgz\nnpm error A complete log', 'network', 'registry.npmjs.org'],
    ['pnpm i', ' ERR_PNPM_FETCH_503  GET https://registry.npmjs.org/left-pad: Service Unavailable - 503', 'network', 'registry.npmjs.org'],
    ['yarn', 'error Error: https://registry.yarnpkg.com/left-pad: Request failed "503 Service Unavailable"', 'network', 'registry.yarnpkg.com'],
    ['pip install x', 'ERROR: HTTP error 502 while getting https://files.pythonhosted.org/packages/x.whl', 'network', 'files.pythonhosted.org'],
    ['npm ci', 'http proxy: Blocked by the Nexgile network policy: npm.internal.test resolves to an address that may not be reached (private_address).', 'step_failed', 'network rules'],
    ['npm test', 'expected 503 to be 200\n  - GET /cart', 'step_failed', 'exit code 1'],
    ['pip install x', "HTTPSConnectionPool(host='pypi.test', port=443): Max retries exceeded (Caused by ProxyError('Tunnel connection failed: 403 Forbidden'))\nhost='pypi.test' Tunnel connection failed: 403", 'step_failed', 'network rules'],
    ['make', 'write /x: no space left on device', 'disk_full', 'larger machine'],
    ['sudo apt-get install -y ffmpeg', 'bash: sudo: command not found', 'needs_admin', 'administrator'],
    ['echo x > ~/.npmrc', '/bin/bash: line 1: /data/home/.npmrc: Read-only file system', 'step_failed', 'wanted to change /data/home/.npmrc, which no command may change'],
    ['touch ~/a', "touch: cannot touch '/data/home/a': Read-only file system", 'step_failed', 'wanted to change /data/home/a,'],
    ['node a.js', "Error: EROFS: read-only file system, open '/data/home/.npmrc'", 'step_failed', 'wanted to change /data/home/.npmrc,'],
    ['python a.py', "OSError: [Errno 30] Read-only file system: '/data/home/.pypirc'", 'step_failed', 'wanted to change /data/home/.pypirc,'],
    ['cp tool /usr/local/bin', "cp: cannot create regular file '/usr/local/bin/tool': Read-only file system", 'needs_admin', '/usr/local/bin/tool, which needs the rights of an administrator'],
    ['npm ci', "npm warn EROFS: read-only file system, mkdir '/data/home/.x'\nnpm error code ENOTFOUND\nnpm error request to https://registry.npmjs.org/a failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org", 'network', 'registry.npmjs.org'],
    ['apt-get update', 'E: List directory /var/lib/apt/lists/partial is missing. - Acquire (13: Permission denied)', 'needs_admin', 'administrator'],
    ['true', '', 'step_failed', 'exit code 1'],
    // MCH-12: a system in the company's network says itself what is wrong, whatever npm makes of it
    ['npm ci', 'npm error code E403\nnpm error 403 403 Forbidden - GET https://packages.acme.internal/npm/x\npackages.acme.internal is not open for this workspace. Ask Adam Admin, who can open it under Settings, Network access.', 'step_failed', 'asked for packages.acme.internal, a system in your network that is not open for this repository. An Owner or Admin opens it'],
    ['npm ci', 'npm error 502 Bad Gateway - GET https://packages.acme.internal/npm/x\npackages.acme.internal cannot be reached: the relay "berlin-1" in your network was heard of last 5 minutes ago. Whoever looks after it can start it again.', 'network', 'did not get through. packages.acme.internal cannot be reached: the relay "berlin-1"'],
  ] as const)('%s: %s', (command, output, code, says) => {
    const why = whyFailed(failed({ command, output, last: output.split('\n').at(-1)! }))
    expect(why.code).toBe(code)
    expect(why.message).toContain(says)
  })

  test.each([
    ['apt-get install -y x', 'This workspace does not reach deb.debian.org, where the packages of Debian are. Whoever may change it opens it', 'step_failed', 'asked for deb.debian.org, which the network rules'],
    ['sudo apt-get install -y x', 'E: Failed to fetch https://deb.debian.org/debian/pool/x.deb  Could not connect to deb.debian.org:443 (1.2.3.4). - connect (111: Connection refused)', 'network', 'no answer from deb.debian.org'],
    ['sudo apt-get install -y x', "Reading package lists...\nE: Unable to locate package x", 'step_failed', 'Unable to locate package x.'],
    ['sudo apt-get install -y x', "E: Failed to fetch https://deb.debian.org/debian/pool/x.deb  404  Not Found [IP: 1.2.3.4 443]", 'step_failed', 'exit code 1'],
    ['cp tool /usr/local/bin', "cp: cannot create regular file '/usr/local/bin/tool': Read-only file system", 'step_failed', 'needs "sudo" in front of the command'],
    ['./install.sh', 'This script must be run as root', 'step_failed', 'write "sudo" in front of the command'],
  ] as const)('with system packages: %s: %s', (command, output, code, says) => {
    const why = whyFailed(failed({ command, output, last: output.split('\n').at(-1)!, hasPackages: true }))
    expect(why.code).toBe(code)
    expect(why.message).toContain(says)
  })

  // "Add it to the allowed addresses" sent an administrator to a list where the address already stood
  test('an address that a set of rules does not name: which set, and its page', () => {
    const held: RulesInForce = { rules: { network: ['registry.npmjs.org', '*.pythonhosted.org'] }, saidBy: { network: ['Careful'] } }
    const ofStep = (output: string) => whyFailed(failed({ output, last: output }))
    const pip = "ProxyError('Tunnel connection failed: 403 Forbidden')"
    setRulesOfSessions(() => held)
    try {
      const sets = 'the rules of this workspace do not allow (set of rules: Careful). An administrator can add it to them in Settings > Rule sets'
      for (const output of [addressRuledOut('npm.test', 443, held), `curl: (22) 403\n${addressRuledOut('npm.test', 8443, { ...held, saidBy: {} })}`, "fatal: unable to access 'https://npm.test/a': CONNECT tunnel failed, response 403"]) {
        expect(ofStep(output)).toEqual({ code: 'step_failed', message: `The step "Libraries" asked for npm.test, which ${sets}.` })
      }
      // it is not known which address it was
      expect(ofStep(pip).message).toContain(`asked for an address, which ${sets}, or to the allowed addresses where the rules have it.`)
      // the rules name it, so the list of the organisation does not
      expect(ofStep("host='files.pythonhosted.org' Tunnel connection failed: 403").message).toContain('asked for files.pythonhosted.org, which the network rules of your organisation do not allow')
    } finally {
      setRulesOfSessions(null)
    }
    expect(ofStep(pip).message).toContain('asked for an address, which the network rules of your organisation do not allow. An administrator can add it to the allowed addresses.')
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

describe('one command', () => {
  const run = async (command: Parameters<typeof runCommand>[0], timeoutMs = 10_000) => {
    let out = ''
    const r = await runCommand(command, { cwd: tmpdir(), env: { PATH: process.env.PATH!, X: 'from env' }, writable: [], timeoutMs, onOutput: (c) => { out += new TextDecoder().decode(c) } }).ended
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
    const r = await runCommand({ line: 'true' }, { cwd: join(tmpdir(), 'not-there-at-all'), env: {}, writable: [], timeoutMs: 1_000, onOutput() {} }).ended
    expect(r.exitCode).toBeNull()
    expect(r.problem).toBeDefined()
  })
})
