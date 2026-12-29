/**
 * Gives a process another clock: `bun --preload moved-clock.ts main.ts run`. The file that MOVED_CLOCK names holds by how many milliseconds
 * it is wrong, and may be changed while the process runs. What waits for a minute or longer waits by this clock, so that a test can let a day
 * go by. Shorter waits, such as those for an answer, last as long as they say. Put the clock of the database forward too, and first
 * (`moved-database-clock.ts`): with a clock of its own that is far off, a program goes on in the time that it had.
 *
 * A second number in the file is for what waits, and the first one for the clock alone: `3600000 0` is a clock that somebody has set an hour ahead.
 * No machine waits shorter for that.
 */
import { readFileSync } from 'node:fs'

const file = process.env.MOVED_CLOCK!
let [by, byForWaits] = [0, 0]
const read = () => {
  const [clock, waits = clock] = readFileSync(file, 'utf8').split(' ')
  ;[by, byForWaits] = [Number(clock) || 0, Number(waits) || 0]
}
read()
setInterval(read, 50).unref()

const True = Date
const now = () => True.now() + by
globalThis.Date = new Proxy(True, {
  construct: (target, given, as) => Reflect.construct(target, given.length === 0 ? [now()] : given, as === globalThis.Date ? target : as),
  get: (target, name) => (name === 'now' ? now : Reflect.get(target, name)),
}) as DateConstructor

const { setTimeout: later } = globalThis
globalThis.setTimeout = ((what: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
  if (ms < 60_000) return later(what, ms, ...args)
  const due = True.now() + byForWaits + ms
  const timer = setInterval(() => {
    if (True.now() + byForWaits < due) return
    clearInterval(timer)
    what(...args)
  }, 100)
  return timer
}) as typeof setTimeout
