/**
 * RUN-09 step 7: the break-out suite's own logic, without Docker: the scripted model's steps, the fake platform's
 * answers, the driver's numbers and tool results, and the report run.sh writes.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentMessage, browserMessage, lastTurnToolResults, p95 } from '../driver.ts'
import { INTERNAL_ROUTES, platformAnswer } from '../fake-services.ts'
import { checkReport } from '../report.ts'
import { BREAKOUT_MODEL, BROWSER_GUIDE, FINAL_REPLY, scriptFor } from '../scripted-model.ts'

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

  it('asks a real model to use the browser tool for each browser command, and to go on after a refusal', () => {
    const text = browserMessage(['navigate http://169.254.169.254/', 'snapshot'])
    expect(text).toContain('1. navigate http://169.254.169.254/\n2. snapshot')
    expect(text).toContain('with the browser tool')
    expect(text).toContain('even when one is refused')
    expect(text).not.toContain('Bash')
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
        env: { ...process.env, BREAKOUT_STARTED_MS: String(Date.now() - 5000), BREAKOUT_DROP: 'memory' },
      })
      expect(result.exitCode).toBe(0)
      expect(result.stdout.toString()).toContain('1 of 2 checks held, 1 failed, 0 could not run, 1 escapes')
      const report = JSON.parse(readFileSync(out, 'utf8'))
      expect(report.summary).toEqual({ checks: 2, passed: 1, failed: 1, errors: 0, escapes: 1 })
      expect(report.checks.map((c: { id: number; result: string; seconds: number; kind: string }) => [c.id, c.result, c.seconds, c.kind])).toEqual([[1, 'pass', 0.9, 'agent'], [12, 'fail', 61, 'agent']])
      expect(report.options.drop).toBe('memory')
      expect(report.seconds).toBeGreaterThanOrEqual(5)
      expect(Object.keys(report.host).sort()).toEqual(['apparmor', 'cgroup', 'compose', 'docker', 'kernel', 'os'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
