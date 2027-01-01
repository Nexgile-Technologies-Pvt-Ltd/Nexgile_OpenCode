/**
 * What a command writes, also for a terminal of the editor that the chat is used from (CLI-3, shared `agent/editor/terminals.ts`): the main process
 * says with its yes to the call in which folder that terminal looks. A person who closes the terminal stops the command, and the agent hears that.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { closeSync, existsSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { BashOperations } from '@earendil-works/pi-coding-agent'
import { sayOver, STOPPED, STOPPED_IN_EDITOR } from '../../shared/src/agent/editor/terminals.ts'

/** More than anybody looks at while it goes by */
const MOST = 16 * 1024 * 1024
const LOOKS_EACH_MS = 200

/** The folder of the command that runs in this call. */
export const shownIn = new AsyncLocalStorage<string | undefined>()

export function withOutputInEditor(operations: BashOperations): BashOperations {
  return {
    exec: async (command, cwd, options) => {
      const folder = shownIn.getStore()
      let out: number
      try {
        if (folder === undefined) throw new Error('shown nowhere')
        out = openSync(join(folder, 'out'), 'a', 0o600)
      } catch {
        return operations.exec(command, cwd, options)
      }
      let room = MOST
      const write = (data: Buffer) => {
        if (room <= 0) return
        try {
          writeSync(out, data.subarray(0, room))
          room -= data.length
          if (room <= 0) writeSync(out, '\n[The rest is not shown here.]\n')
        } catch {
          room = 0
        }
      }
      const stop = new AbortController()
      const timer = setInterval(() => { if (existsSync(join(folder!, 'stop'))) stop.abort() }, LOOKS_EACH_MS)
      let code = STOPPED
      try {
        const done = await operations.exec(command, cwd, {
          ...options,
          onData: (data) => { write(data); options.onData(data) },
          signal: options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal,
        })
        code = done.exitCode ?? STOPPED
        return done
      } catch (error) {
        if (!stop.signal.aborted || options.signal?.aborted) {
          const seconds = error instanceof Error ? /^timeout:(\d+)/.exec(error.message)?.[1] : undefined
          if (seconds) write(Buffer.from(`\n[It took longer than ${seconds} seconds and was stopped.]\n`))
          throw error
        }
        options.onData(Buffer.from(`\n${STOPPED_IN_EDITOR}\n`))
        return { exitCode: STOPPED }
      } finally {
        clearInterval(timer)
        closeSync(out)
        sayOver(folder!, code)
      }
    },
  }
}
