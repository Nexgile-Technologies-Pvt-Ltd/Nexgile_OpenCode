/**
 * The process of its own that the service is: a promise that nobody waited for is told and counted, and everything goes on, the timers too;
 * an error that nobody caught is one `fatal` line, then exit 1.
 */
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'

const HERE = join(import.meta.dir, '..')

async function run(body: string, ...flags: string[]): Promise<{ code: number; lines: Array<Record<string, unknown>>; said: string[] }> {
  const script = `
    const { createLogger } = await import(${JSON.stringify(join(HERE, 'logger.ts'))})
    const { handleTheUnhandled } = await import(${JSON.stringify(join(HERE, 'unhandled.ts'))})
    let counted = 0, ticks = 0
    setInterval(() => ticks++, 10)
    handleTheUnhandled(createLogger({ env: 'development', version: 'test', level: 'info', format: 'json' }), () => counted++)
    ${body}`
  const p = Bun.spawn([process.execPath, ...flags, '-e', script], { cwd: join(HERE, '../..'), stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  const all = `${out}\n${err}`.split('\n').filter((line) => line.trim() !== '')
  return { code, lines: all.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, unknown>), said: all.filter((line) => !line.startsWith('{')) }
}

describe('what nobody waited for', () => {
  it('a promise that fails is one error line with its stack, is counted, and the timers go on', async () => {
    const { code, lines, said } = await run(`
      void Promise.reject(new TypeError('the runner went away'))
      setTimeout(() => void Promise.reject(undefined), 50)
      setTimeout(() => { const before = ticks; setTimeout(() => { console.log('counted ' + counted + ', the timers ' + (ticks > before ? 'go on' : 'stand')); process.exit(0) }, 100) }, 150)`)
    expect(said).toEqual(['counted 2, the timers go on'])
    expect(code).toBe(0)
    expect(lines.map((l) => [l.level, l.event])).toEqual([['error', 'unhandled_rejection'], ['error', 'unhandled_rejection']])
    expect(JSON.stringify(lines[0])).toContain('the runner went away')
    expect(JSON.stringify(lines[1])).toContain('undefined')
  })

  it('an error that nobody caught ends the process with one fatal line and code 1', async () => {
    const { code, lines } = await run(`
      setTimeout(() => { throw new Error('nobody catches this') }, 20)
      setTimeout(() => { console.log('still here'); process.exit(0) }, 2_000)`)
    expect(code).toBe(1)
    expect(lines.map((l) => [l.level, l.event])).toEqual([['fatal', 'uncaught_exception']])
    expect(JSON.stringify(lines[0])).toContain('nobody catches this')
  })
})
