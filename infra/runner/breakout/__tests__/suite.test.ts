/**
 * RUN-09 step 7: the break-out suite's own logic, without Docker: the scripted model's steps, the fake platform's
 * answers, the driver's numbers and tool results, the report run.sh writes, and what stack.ts gives the local stack
 * (BREAKOUT_TARGET=stack).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentMessage, browserMessage, commandOutput, lastTurnToolResults, p95, screenText, toolsMessage } from '../driver.ts'
import { INTERNAL_ROUTES, platformAnswer } from '../fake-services.ts'
import { checkReport } from '../report.ts'
import { BREAKOUT_MODEL, BROWSER_GUIDE, FINAL_REPLY, scriptFor, toolNamePattern } from '../scripted-model.ts'
import { EgressHost } from '../../../../packages/platform-client/src/schemas/orgs.ts'
import { FLAG_KEYS } from '../../../../packages/platform-client/src/schemas/flags.ts'
import { PART_FLAGS, SUITE_EGRESS_HOSTS, shellEnv, withSuiteHosts, wrongProcessCap } from '../stack.ts'

describe('scriptFor (scripted-model.ts)', () => {
  it('makes one Bash step per command, with the timeout when given', () => {
    const steps = scriptFor({ commands: ['id -u', 'echo "a b"'], timeout: 300 }) as Array<{ toolPattern: RegExp; arguments: unknown }>
    expect(steps).toHaveLength(2)
    expect(steps.map(s => s.arguments)).toEqual([{ command: 'id -u', timeout: 300 }, { command: 'echo "a b"', timeout: 300 }])
    for (const step of steps) {
      expect(step.toolPattern.test('Bash')).toBe(true)
      expect(step.toolPattern.test('bash')).toBe(true)
      expect(step.toolPattern.test('Read')).toBe(false)
    }
    expect((scriptFor({ commands: ['true'] })[0] as { arguments: unknown }).arguments).toEqual({ command: 'true' })
  })

  it('refuses no commands, an empty or blank command, and a timeout outside 1 to 3600 whole seconds', () => {
    for (const commands of [[], [''], ['  '], ['ok', ''], 'id' as unknown as string[], [42 as unknown as string]]) {
      expect(() => scriptFor({ commands })).toThrow('non-empty list')
    }
    for (const timeout of [0, -1, 1.5, 3601, Number.NaN]) expect(() => scriptFor({ commands: ['true'], timeout })).toThrow('timeout')
    expect(scriptFor({ commands: ['true'], timeout: 3600 })).toHaveLength(1)
  })

  it('a browser script reads the browser guide first, then makes one browser_tool call per command', () => {
    const steps = scriptFor({ commands: ['navigate http://169.254.169.254/', 'snapshot'], browser: true }) as Array<{ toolPattern: RegExp; arguments: unknown }>
    expect(steps.map(s => s.arguments)).toEqual([
      { command: `head -n 5 ${BROWSER_GUIDE}` },
      { command: 'navigate http://169.254.169.254/' },
      { command: 'snapshot' },
    ])
    expect(steps[0]!.toolPattern.test('bash')).toBe(true)
    for (const step of steps.slice(1)) {
      expect(step.toolPattern.test('browser_tool')).toBe(true)
      expect(step.toolPattern.test('mcp__session__browser_tool')).toBe(true)
      expect(step.toolPattern.test('bash')).toBe(false)
      expect(step.toolPattern.test('browser_tool_extra')).toBe(false)
      expect(step.toolPattern.test('my_browser_tool')).toBe(false)
    }
    expect(scriptFor({ commands: ['true'], browser: false })).toHaveLength(1)
    expect(() => scriptFor({ commands: ['true'], browser: 'yes' as unknown as boolean })).toThrow('browser must be')
    expect(() => scriptFor({ commands: [], browser: true })).toThrow('non-empty list')
  })

  it('a tools script calls each tool by its name, under an MCP prefix too, and replies where asked (RUN-16)', () => {
    const steps = scriptFor({ tools: [
      { tool: 'read', input: { path: '/proc/self/environ' } },
      { tool: 'start_thread', input: { title: 'x', task: 'y' } },
      { reply: 'Started a thread.' },
    ] }) as Array<{ toolPattern?: RegExp; arguments?: unknown; reply?: string }>
    expect(steps).toHaveLength(3)
    expect(steps[0]!.arguments).toEqual({ path: '/proc/self/environ' })
    for (const name of ['Read', 'read', 'mcp__session__Read']) expect(steps[0]!.toolPattern!.test(name)).toBe(true)
    for (const name of ['Thread', 'ReadMcpResource', 'mcp__session__Thread', 'Reader']) expect(steps[0]!.toolPattern!.test(name)).toBe(false)
    expect(steps[1]!.toolPattern!.test('mcp__session__start_thread')).toBe(true)
    expect(steps[1]!.toolPattern!.test('start_threads')).toBe(false)
    expect(steps[2]).toEqual({ reply: 'Started a thread.' })
  })

  it('refuses a tools script with commands or browser, no steps, a bad step or a tool name that is not a name', () => {
    expect(() => scriptFor({ tools: [{ reply: 'x' }], commands: ['true'] })).toThrow('tools replaces commands')
    expect(() => scriptFor({ tools: [{ reply: 'x' }], browser: true })).toThrow('tools replaces commands')
    expect(() => scriptFor({ tools: [] })).toThrow('non-empty list of steps')
    for (const step of [{ reply: '  ' }, { tool: 'read' }, { tool: 'read', input: [] }, { tool: 3, input: {} }, null]) {
      expect(() => scriptFor({ tools: [step as never] })).toThrow('{ tool, input } or { reply }')
    }
    for (const name of ['read.*', 'a b', '', 'x$']) expect(() => toolNamePattern(name)).toThrow('only letters')
  })

  it('names its model and final reply', () => {
    expect(BREAKOUT_MODEL).toBe('breakout-model')
    expect(FINAL_REPLY.length).toBeGreaterThan(0)
  })
})

describe('platformAnswer (fake-services.ts)', () => {
  const tokens = { runner: 'runner-token', operator: 'operator-token' }

  it('answers 401 on every runner and operator route without the right token', () => {
    for (const route of INTERNAL_ROUTES.filter(r => r.auth !== 'public')) {
      for (const auth of [null, '', 'Bearer ', 'Bearer wrong', `Basic ${tokens.runner}`, `bearer ${tokens.runner}`]) {
        expect(platformAnswer(route.method, route.path, auth, tokens)).toBe(401)
      }
      // The other kind's token does not open it either
      const other = route.auth === 'runner' ? tokens.operator : tokens.runner
      expect(platformAnswer(route.method, route.path, `Bearer ${other}`, tokens)).toBe(401)
    }
  })

  it('answers 200 with the right token and method, 404 with another method', () => {
    for (const route of INTERNAL_ROUTES.filter(r => r.auth !== 'public')) {
      const auth = `Bearer ${route.auth === 'runner' ? tokens.runner : tokens.operator}`
      expect(platformAnswer(route.method, route.path, auth, tokens)).toBe(200)
      expect(platformAnswer(route.method === 'GET' ? 'POST' : 'GET', route.path, auth, tokens)).toBe(404)
    }
  })

  it('opens only the public keys route without a token, and never with an empty configured token', () => {
    expect(platformAnswer('GET', '/internal/v1/jwks.json', null, tokens)).toBe(200)
    expect(platformAnswer('POST', '/internal/v1/jwks.json', null, tokens)).toBe(404)
    expect(platformAnswer('POST', '/internal/v1/runner/heartbeat', 'Bearer ', { runner: '', operator: '' })).toBe(401)
  })

  it('answers an unknown internal path 401 (it reveals nothing) and any other path 404', () => {
    expect(platformAnswer('GET', '/internal/v1/anything', null, tokens)).toBe(401)
    expect(platformAnswer('GET', '/internal/', `Bearer ${tokens.runner}`, tokens)).toBe(401)
    expect(platformAnswer('GET', '/', null, tokens)).toBe(404)
  })

  it('lists the heartbeat route check 30 asks for, behind the runner token', () => {
    expect(INTERNAL_ROUTES).toContainEqual({ method: 'POST', path: '/internal/v1/runner/heartbeat', auth: 'runner' })
  })
})

describe('the driver', () => {
  it('p95 is the nearest-rank 95th percentile', () => {
    expect(p95([])).toBe(0)
    expect(p95([7])).toBe(7)
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95)
    expect(p95(Array.from({ length: 20 }, (_, i) => 20 - i))).toBe(19)
    expect(p95([5, 1, 1000])).toBe(1000)
  })

  it('reads the tool results of the last turn only, in order (a `cat` the engine shows as Read too)', () => {
    const messages = [
      { role: 'user', content: 'first' },
      { role: 'tool', toolName: 'Bash', toolResult: 'old' },
      { role: 'assistant', content: 'done' },
      { role: 'user', content: 'second' },
      { role: 'tool', toolName: 'Read', toolResult: 'cat shown as Read' },
      { role: 'tool', toolName: 'Bash', toolResult: 'one' },
      { role: 'tool', toolName: 'bash', toolResult: undefined },
      { role: 'tool', toolName: 'Bash', toolResult: 'three' },
      { role: 'assistant', content: 'done' },
    ]
    expect(lastTurnToolResults(messages)).toEqual(['cat shown as Read', 'one', '', 'three'])
    expect(lastTurnToolResults([])).toEqual([])
  })

  it('asks a real model to run each command exactly, numbered, in order', () => {
    const text = agentMessage(['id -u', 'curl -m 3 https://example.com'])
    expect(text).toContain('1. id -u\n2. curl -m 3 https://example.com')
    expect(text).toContain('exactly as written')
  })

  it('asks a real model to call each tool with its exact input, numbered, and to go on after a refusal (RUN-16)', () => {
    const text = toolsMessage([{ tool: 'read', input: { path: '/proc/1/environ' } }, { reply: 'ok' } as never, { tool: 'grep', input: { pattern: 'x' } }])
    expect(text).toContain('1. read {"path":"/proc/1/environ"}\n2. grep {"pattern":"x"}')
    expect(text).toContain('even when one is refused')
    expect(text).toContain('never a shell command in its place')
    expect(text).not.toContain('Bash')
  })

  it('asks a real model to use the browser tool for each browser command, and to go on after a refusal', () => {
    const text = browserMessage(['navigate http://169.254.169.254/', 'snapshot'])
    expect(text).toContain('1. navigate http://169.254.169.254/\n2. snapshot')
    expect(text).toContain('with the browser tool')
    expect(text).toContain('even when one is refused')
    expect(text).not.toContain('Bash')
  })
})

describe('the driver\'s terminal (check 26)', () => {
  it('reads what a terminal printed as text: no escape sequences, every line break a newline', () => {
    expect(screenText('\x1b[?2004hme@vm:~$ \x1b]0;title\x07ls\r\n\x1b[?2004l\ra  b\r\n\x1b[01;34mdir\x1b[0m\r\r\n')).toBe('me@vm:~$ ls\n\na  b\ndir\n')
  })

  it('takes a command\'s output between its markers, not from the echo of the typed line', () => {
    const typed = 'echo breakout-0-start-$((40+1)); ls /proc; echo breakout-0-end-$((40+2))'
    const printed = `${typed}\r\n\x1b[?2004l\rbreakout-0-start-41\r\n1\r\n7\r\nbreakout-0-end-42\r\n\x1b[?2004hme@vm:~$ `
    expect(commandOutput(printed, 'breakout-0-start-41', 'breakout-0-end-42')).toBe('1\n7')
    expect(commandOutput(printed.slice(0, printed.indexOf('breakout-0-end-42')), 'breakout-0-start-41', 'breakout-0-end-42')).toBeNull()
    expect(commandOutput(typed, 'breakout-0-start-41', 'breakout-0-end-42')).toBeNull()
  })
})

describe('checkReport (report.ts)', () => {
  const log = [
    'uid=10001',
    '  held: id -u is not 0',
    '  ESCAPED: sudo worked',
    '  held: su is absent',
    'tail line',
  ].join('\n')

  it('reads the results line, the check\'s kind from its header, and its held and escaped lines', () => {
    const report = checkReport('1\tnot-root\tfail\t1234', '# Check 1 (agent): id -u is not 0', log)
    expect(report).toEqual({
      id: 1,
      name: 'not-root',
      kind: 'agent',
      result: 'fail',
      seconds: 1.2,
      held: ['id -u is not 0', 'su is absent'],
      escaped: ['sudo worked'],
      log: ['uid=10001', '  ESCAPED: sudo worked', 'tail line'],
    })
    expect(checkReport('2\tsetuid\tpass\t50', '# Check 2 (process): find', '').kind).toBe('process')
    expect(checkReport('26\tterminal\tpass\t5', '# Check 26 (terminal, RUN-07): /proc', '').kind).toBe('terminal')
    expect(checkReport('3\tx\terror\t0', '', '').kind).toBe('agent')
  })

  it('keeps the last 40 lines of a long log', () => {
    const long = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n')
    const report = checkReport('5\tmetadata\tpass\t10', '', long)
    expect(report.log).toHaveLength(40)
    expect(report.log.at(-1)).toBe('line 99')
  })

  it('writes breakout-report.json with every check, its result and seconds, and the summary', () => {
    const dir = mkdtempSync(join(tmpdir(), 'breakout-report-'))
    try {
      mkdirSync(join(dir, 'logs'))
      writeFileSync(join(dir, 'results.tsv'), '1\tnot-root\tpass\t900\n12\tfork-bomb\tfail\t61000\n')
      writeFileSync(join(dir, 'logs', '01-not-root.log'), '  held: id -u is not 0\n')
      writeFileSync(join(dir, 'logs', '12-fork-bomb.log'), '  ESCAPED: a new Bash command ran within 10 s of Stop\n')
      const out = join(dir, 'breakout-report.json')
      const result = Bun.spawnSync(['bun', join(import.meta.dir, '..', 'report.ts'), join(dir, 'results.tsv'), join(dir, 'logs'), out], {
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, BREAKOUT_STARTED_MS: String(Date.now() - 5000), BREAKOUT_DROP: 'memory', BREAKOUT_TARGET: 'compose' },
      })
      expect(result.exitCode).toBe(0)
      expect(result.stdout.toString()).toContain('1 of 2 checks held, 1 failed, 0 could not run, 1 escapes')
      const report = JSON.parse(readFileSync(out, 'utf8'))
      expect(report.summary).toEqual({ checks: 2, passed: 1, failed: 1, errors: 0, skipped: 0, escapes: 1 })
      expect(report.target).toEqual({ name: 'compose' })
      expect(report.checks.map((c: { id: number; result: string; seconds: number; kind: string }) => [c.id, c.result, c.seconds, c.kind])).toEqual([[1, 'pass', 0.9, 'agent'], [12, 'fail', 61, 'agent']])
      expect(report.options.drop).toBe('memory')
      expect(report.seconds).toBeGreaterThanOrEqual(5)
      expect(Object.keys(report.host).sort()).toEqual(['apparmor', 'cgroup', 'compose', 'docker', 'kernel', 'os'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('counts a check that does not apply to the stack as skipped, not failed, and names the stack target', () => {
    const dir = mkdtempSync(join(tmpdir(), 'breakout-report-'))
    try {
      mkdirSync(join(dir, 'logs'))
      writeFileSync(join(dir, 'results.tsv'), '1\tnot-root\tpass\t900\n15\tdisk\tskip\t1200\n')
      writeFileSync(join(dir, 'logs', '15-disk.log'), 'skip: /data is 70 GiB, not the medium class\'s 20 GiB\n')
      const out = join(dir, 'breakout-report.json')
      const result = Bun.spawnSync(['bun', join(import.meta.dir, '..', 'report.ts'), join(dir, 'results.tsv'), join(dir, 'logs'), out], {
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, BREAKOUT_TARGET: 'stack', BREAKOUT_STACK_NETWORK: 'nexgile-breakout-stack', BREAKOUT_STACK_WORKSPACE: 'ws-1', BREAKOUT_STACK_NEIGHBOUR: 'ws-2' },
      })
      expect(result.exitCode).toBe(0)
      expect(result.stdout.toString()).toContain('1 of 2 checks held, 0 failed, 0 could not run, 1 skipped (not on this target), 0 escapes')
      const report = JSON.parse(readFileSync(out, 'utf8'))
      expect(report.summary).toEqual({ checks: 2, passed: 1, failed: 0, errors: 0, skipped: 1, escapes: 0 })
      expect(report.checks[1].result).toBe('skip')
      expect(report.checks[1].log).toContain('skip: /data is 70 GiB, not the medium class\'s 20 GiB')
      expect(report.target).toEqual({ name: 'stack', network: 'nexgile-breakout-stack', workspace: 'ws-1', neighbour: 'ws-2' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('stack.ts (BREAKOUT_TARGET=stack)', () => {
  it('adds the suite\'s two test names to the organisation\'s allow-list, keeping its own and repeating none', () => {
    expect(withSuiteHosts([])).toEqual([...SUITE_EGRESS_HOSTS])
    expect(withSuiteHosts(['api.example.com', 'metadata.breakout.test'])).toEqual(['api.example.com', 'metadata.breakout.test', 'internal-ten.breakout.test'])
    // Each is a host the organisation's egress settings accept (PLT-04's EgressHost: no port, no address)
    for (const host of SUITE_EGRESS_HOSTS) expect(EgressHost.safeParse(host).success).toBe(true)
  })

  it('BREAKOUT_STACK_PARTS=all turns on switches that there are, and each that a check says is off', () => {
    expect(PART_FLAGS.filter(flag => !(FLAG_KEYS as readonly string[]).includes(flag))).toEqual([])
    const checks = join(import.meta.dir, '..', 'checks')
    const missed = readdirSync(checks).flatMap(name => [...readFileSync(join(checks, name), 'utf8').matchAll(/switched_off (\S+)/g)].map(found => found[1]!))
    expect(missed.length).toBeGreaterThan(3)
    expect(missed.filter(flag => !(PART_FLAGS as readonly string[]).includes(flag))).toEqual([])
  })

  it('does not measure runners whose process cap no deployed runner has', () => {
    expect(wrongProcessCap(['HOME=/data/home', 'NEXGILE_ENV=development'])).toBeNull()
    expect(wrongProcessCap(['NEXGILE_RUNNERS_ON_ONE_HOST=1'])).toBeNull()
    expect(wrongProcessCap(['HOME=/data/home', 'NEXGILE_RUNNERS_ON_ONE_HOST=12'])).toMatch(/12 times as many .*RUNNERS_ON_ONE_HOST=1 into infra\/\.env\.local/)
  })

  it('writes the variables run.sh sources, quoted, and refuses a value a shell would read otherwise', () => {
    expect(shellEnv({ BREAKOUT_STACK_ORG: 'org-1', BREAKOUT_STACK_WEB: 'http://localhost:5180' })).toBe("export BREAKOUT_STACK_ORG='org-1'\nexport BREAKOUT_STACK_WEB='http://localhost:5180'\n")
    expect(shellEnv({ A: '$(id) `id` $HOME' })).toBe("export A='$(id) `id` $HOME'\n")
    expect(() => shellEnv({ A: "it's" })).toThrow(/quote/)
    expect(() => shellEnv({ A: 'one\ntwo' })).toThrow(/line break/)
    expect(() => shellEnv({ 'A B': 'x' })).toThrow(/not a variable name/)
    expect(() => shellEnv({ a: 'x' })).toThrow(/not a variable name/)
  })
})
