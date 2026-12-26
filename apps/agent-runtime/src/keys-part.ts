/**
 * The first key of `encryptionKeys` in the program (RTM-8, #1643). A new one encrypts nothing as long as another program works without it, as in every
 * rollout: this part looks for that until it does. It starts right after the engine, which tells the other programs who works and with which keys.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { firstOf, takeFirstKey } from '@nexgile/agent-runtime/keys'
import type { Store } from '@nexgile/agent-runtime/store'
import { sayKeyProblem } from './keys-command.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import { type Settings, SettingsError } from './settings.ts'

const LOOK_EVERY_MS = 2_000

export function keysPart({ settings: { encryptionKeys: keys }, store, clock, log }: { settings: Pick<Settings, 'encryptionKeys'>; store: Store; clock: Clock; log: Log }): Part {
  const first = firstOf(keys)
  const over = new AbortController()
  let looking = Promise.resolve()
  let waitsFor = ''

  const look = async (): Promise<boolean> => {
    const found = await takeFirstKey({ store, keys })
    if (found.kind === 'lacks') throw new SettingsError(found.names.map((name) => ({ field: 'encryptionKeys', message: sayKeyProblem({ kind: 'missing', name, needs: {} }) })))
    if (found.kind === 'ready') {
      if (found.isNew) log.info('first_key_encrypts', { key: first })
      return true
    }
    const programs = found.programs.join(', ')
    if (programs !== waitsFor) log.info('first_key_waits', { key: first, encryptsNow: keys.current, programsWithoutIt: programs })
    waitsFor = programs
    return false
  }

  const again = async (): Promise<void> => {
    while (!over.signal.aborted) {
      await pause(clock, LOOK_EVERY_MS, over.signal).catch(() => {})
      if (over.signal.aborted) return
      try {
        if (await look()) return
      } catch (err) {
        log.error('first_key_failed', errorWords(err))
      }
    }
  }

  return {
    name: 'keys',
    async start() {
      if (!(await look())) looking = again()
    },
    async stop() {
      over.abort()
      await looking
    },
  }
}
