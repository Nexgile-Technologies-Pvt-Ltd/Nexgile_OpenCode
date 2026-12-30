/**
 * Whether a service does what the memory of an area needs, asked before anybody connects it (#2083): it takes the key, keeps a text as it is, changes
 * it, and deletes it so that it is gone. What is written for that is made up, and none of it stays.
 */
import { pause } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem } from './service.ts'

/** So long the service has time to show what it was told. One that needs longer until something is found says so (`foundAfter` of its kind). */
const SHOWS_WITHIN_MS = 15_000
const LOOK_EVERY_MS = 500

/** `changes`: it makes another text out of ours. `late`: it does not show an entry, or its new text, in time. `keeps`: it shows what it has deleted. `other_account`: the key is of another one. */
export type TrialProblem = 'key' | 'away' | 'busy' | 'refused' | 'changes' | 'late' | 'keeps' | 'other_account'
/** `foundAfterMs`: so long it took until the trial entry was found by a question. Null: it was not in the time of the trial, and the kind says that it needs longer. */
export type Trial = { ok: true; foundAfterMs?: number | null } | { ok: false; problem: TrialProblem; message: string }

const FIRST = 'A trial of the Nexgile Runtime: a made-up customer wants letters in German.'
const SECOND = 'A trial of the Nexgile Runtime: a made-up customer wants letters in English, not before 5 May 2031.'

/** Whether another key opens the same place: with the one of another account, everything would be missing. `known`: an entry that stands there. */
export async function hasOurEntries(service: MemoryService, space: string, known: string | null, signal: AbortSignal): Promise<Trial> {
  try {
    await service.check(signal)
    if (known === null || (await service.read(space, known, signal)) !== null) return { ok: true }
    return { ok: false, problem: 'other_account', message: 'It opens another account of the service: the entries of this area are not there.' }
  } catch (error) {
    if (!(error instanceof ServiceProblem)) throw error
    return { ok: false, problem: error.code, message: error.message }
  }
}

export async function tryService(service: MemoryService, clock: Clock, signal: AbortSignal, { foundAfter = null }: { foundAfter?: number | null } = {}): Promise<Trial> {
  const space = `nexgile-trial-${Bun.randomUUIDv7()}`
  const now = clock.now()
  const memory = `memory-${Bun.randomUUIDv7()}`
  const entry: OutsideEntry = { key: `${memory}/1`, version: 1, text: FIRST, about: 'customer:made-up', memory, package: 'trial', agent: 'trial', at: now, until: new Date(now.getTime() + 86_400_000) }
  let id: string | null = null

  /** Waits until it holds. False: it did not in time. */
  const holds = async (is: () => Promise<boolean>): Promise<boolean> => {
    for (const until = clock.now().getTime() + SHOWS_WITHIN_MS; ; await pause(clock, LOOK_EVERY_MS, signal)) {
      if (await is()) return true
      if (clock.now().getTime() >= until) return false
    }
  }
  const within = { space, about: entry.about, memory }
  const bad = (problem: TrialProblem, message: string): Trial => ({ ok: false, problem, message })
  const isListed = async (): Promise<boolean> => (await service.list(within, null, signal)).entries.some((one) => one.id === id && one.key === entry.key)
  const isFound = async (): Promise<boolean> => (await service.find(within, 'In which language does the customer want letters?', 5, signal)).some((one) => one.id === id)
  const late = (what: string): Trial => bad('late', `It does not show ${what} within ${SHOWS_WITHIN_MS / 1000} seconds.`)
  try {
    await service.check(signal)
    const began = clock.now().getTime()
    id = await service.write(space, entry, signal)
    const written = id
    if (!(await holds(async () => (await service.read(space, written, signal)) !== null))) return late('a new entry')
    if ((await service.read(space, id, signal))?.text !== FIRST) return bad('changes', 'It makes another text out of what it is given.')
    if (!(await service.correct(space, id, { ...entry, version: 2, text: SECOND }, signal))) return bad('refused', 'It does not know its own entry when it is to be corrected.')
    if (!(await holds(async () => (await service.read(space, written, signal))?.text !== FIRST))) return late('a corrected text')
    if ((await service.read(space, id, signal))?.text !== SECOND) return bad('changes', 'It makes another text out of what it is given.')
    const isSlow = foundAfter !== null
    if (!isSlow && !(await holds(isListed))) return late('a new entry in its list')
    const wasFound = isSlow ? await holds(async () => (await isListed()) && (await isFound())) : await isFound()
    if (!wasFound && !isSlow) return bad('refused', 'It does not find an entry by a question about it.')
    const foundAfterMs = wasFound ? clock.now().getTime() - began : null
    await service.delete(space, [id], signal)
    if (!(await holds(async () => (await service.read(space, written, signal)) === null && !(await isListed())))) return bad('keeps', `It still shows an entry ${SHOWS_WITHIN_MS / 1000} seconds after it was told to delete it.`)
    id = null
    return { ok: true, foundAfterMs }
  } catch (error) {
    if (signal.aborted) return bad('away', 'It did not answer in time.')
    if (!(error instanceof ServiceProblem)) throw error
    return bad(error.code, error.message)
  } finally {
    if (id !== null) await service.delete(space, [id], signal).catch(() => {})
    await service.close?.(space, signal).catch(() => {})
  }
}
