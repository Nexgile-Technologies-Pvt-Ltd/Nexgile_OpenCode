/**
 * One program that stays, and answers one line of JSON with another (apps/platform-api/scripts/flags-program.ts), instead
 * of a start for each question. It starts with the first question and ends with the process that asked it, because its
 * input ends then. When it falls or is silent, everybody who waits hears it, and the next question starts another one.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Socket } from 'node:net'

interface Answer {
  id: number
  code: number
  out: string
  err: string
}

interface Waiting {
  args: string[]
  timer: ReturnType<typeof setTimeout>
  done(out: string): void
  failed(error: Error): void
}

export function oneProgram(command: string, commandArgs: string[], options: Pick<SpawnOptions, 'cwd' | 'env'>, waitsMs = 60_000): (args: string[]) => Promise<string> {
  let running: { child: ChildProcess; waiting: Map<number, Waiting>; over(why: string): void } | undefined
  let last = 0

  const start = (): NonNullable<typeof running> => {
    const child = spawn(command, commandArgs, { ...options, stdio: ['pipe', 'pipe', 'pipe'] })
    const waiting = new Map<number, Waiting>()
    let said = ''
    const over = (why: string): void => {
      if (running === mine) running = undefined
      for (const one of waiting.values()) {
        clearTimeout(one.timer)
        one.failed(new Error(`${one.args.join(' ')}: ${why}\n${said}`))
      }
      waiting.clear()
    }
    const mine = { child, waiting, over }
    child.on('error', (error) => over(String(error)))
    child.on('close', (code, signal) => over(`the program ended (${signal ?? code})`))
    child.stdin!.on('error', () => {}) // its end says why
    child.stderr!.on('data', (chunk: Buffer) => { said = `${said}${chunk}`.slice(-2_000) })
    createInterface({ input: child.stdout! }).on('line', (line) => {
      if (!line.startsWith('{"id":')) return
      const answer = JSON.parse(line) as Answer
      const one = waiting.get(answer.id)
      if (!one) return
      waiting.delete(answer.id)
      clearTimeout(one.timer)
      if (answer.code === 0) one.done(answer.out)
      else one.failed(new Error(`${one.args.join(' ')}: exit code ${answer.code}\n${answer.err}`))
    })
    // Nothing of it keeps a test process alive that has nothing else to do
    child.unref()
    for (const stream of [child.stdin, child.stdout, child.stderr]) (stream as unknown as Socket).unref?.()
    return mine
  }

  return (args) => new Promise((done, failed) => {
    const mine = (running ??= start())
    const id = (last += 1)
    const timer = setTimeout(() => {
      // Nobody asks it again, also not while it is on its way out
      mine.over(`no answer within ${waitsMs} ms`)
      mine.child.kill()
    }, waitsMs)
    mine.waiting.set(id, { args, timer, done, failed })
    mine.child.stdin!.write(`${JSON.stringify({ id, args })}\n`)
  })
}
