/**
 * The Monday goes back to a copy of its database (END-4, #2214, docs/agents/restore.md): what was done outside since then stays done, the database of before says
 * what that was, no action leaves until an operator has compared, and what the shop sends once more is not paid a second time.
 */
import { AREA, type Installation, until } from './installation.ts'
import { compare, type Comparison } from './compare.ts'
import { sendOrders } from './everything.ts'
import { toldCases } from './measure.ts'
import { type Trier, untilNormal } from './breaks.ts'
import type { Monday } from './monday.ts'
import { EMPTY_AREA } from './monday-package.ts'

export interface Copy {
  file: string
  /** On the clock of `performance.now`. */
  at: number
  /** What the finance system had booked before it. */
  booked: ReadonlySet<string>
  tookMs: number
}

/** While all goes on. The database can be away in that moment: then once more. */
export async function takeCopy(installation: Installation): Promise<Copy> {
  for (let again = 0; ; again++) {
    const at = performance.now()
    try {
      const booked = new Set(Object.keys((await installation.books()).booked))
      const file = await installation.backUpMeanwhile()
      return { file, at, booked, tookMs: Math.round(performance.now() - at) }
    } catch (err) {
      if (again === 20) throw err
      await Bun.sleep(5_000)
    }
  }
}

export interface Restored {
  /** From the copy until the programs stopped for it. */
  backMs: number
  copyMs: number
  /** Without a program. */
  awayMs: number
  /** Orders that the finance system booked since the copy, and those of them that the list does not have. */
  outside: number
  notListed: number
  listed: number
  /** The Console says the same number. */
  inConsole: number
  /** Orders of the time while the area waited, and what was booked of them before an operator opened it. */
  waited: number
  bookedTooEarly: number
  /** Orders that the shop sent once more. */
  again: number
  /** Everything that was taken on this day, after the area is open again. `repeated`: calls that came twice to the finance system since the copy came back. */
  books: Comparison
  repeated: number
  normalAfterMs: number | null
  recordIsWhole: boolean
  notes: string[]
}

const BEFORE = 'LOAD_BEFORE'
/** What `recovery check` says of a file whose bytes are not there any more. */
const OF_A_FILE = /^\w+: (the object store has no bytes, or other ones, for \w+\/files\/|the file "file-\d+\.txt" is one of them\.|and for [\d,]+ more objects?$)/

export async function goBack(monday: Monday, copy: Copy, accepted: ReadonlySet<string>, { trier, usualFirstWordMs, ratePerSecond }: { trier: Trier; usualFirstWordMs: number; ratePerSecond: number }): Promise<Restored> {
  const { installation } = monday
  const { log = () => {} } = monday.options
  const [notes, before] = [[] as string[], await installation.books()]
  const outside = Object.keys(before.booked).filter((order) => !copy.booked.has(order))
  const backMs = Math.round(performance.now() - copy.at)
  log(`back by ${Math.round(backMs / 1000)} s: ${outside.length} orders were booked since`)

  const must = async (...args: Parameters<Installation['commandMeanwhile']>): Promise<string> => {
    const { status, said, out } = await installation.commandMeanwhile(...args)
    if (status !== 0) throw new Error(`${args[0].join(' ')}: ${said.slice(0, 1_000)}`)
    return out
  }
  const list: string[][] = []
  // in the order of the guide: the tables and the look, then the database of before, whose Runtime has to be silent for half a minute
  const awaySeconds = await installation.bringBackBeside(copy.file, async (address) => {
    await must(['migrate'])
    const { said, out } = await installation.commandMeanwhile(['recovery', 'check'])
    // whoever brought a file has taken it away since the copy: then its bytes are missing, and that is all that may be
    const wrong = said.slice(out.length).split('\n').filter((line) => line !== '' && !OF_A_FILE.test(line))
    if (wrong.length > 0) notes.push(`recovery check: ${wrong.join('; ').slice(0, 1_000)}`)
    const csv = await until('the database of before', async () => {
      const { status: found, said: words, out } = await installation.commandMeanwhile(['recovery', 'since', '--before', BEFORE, '--list'], undefined, { [BEFORE]: address })
      if (found !== 0 && !words.includes('still works')) throw new Error(`recovery since: ${words.slice(0, 1_000)}`)
      return found === 0 ? out : null
    }, 2 * 60_000)
    // no name of the load has a comma
    list.push(...csv.trim().split(/\r?\n/).slice(1).map((line) => line.split(',')))
  })
  // as an operator compares: the finance system knows each booking by the key that came with the call
  const listed = new Set(list.map(([, , , , key]) => key!))
  const notListed = (await installation.bookings()).filter(([key, order]) => !copy.booked.has(order) && !listed.has(key)).map(([, order]) => order)
  if (notListed.length > 0) notes.push(`not in the list: ${notListed.slice(0, 5).join(', ')}; it has ${JSON.stringify(list[0] ?? null)}`)
  const seen = await installation.call('operator', 'GET', '/recovery')
  const inConsole = (seen.body as { since: { count: number } | null }).since?.count ?? 0

  // while the area waits: new orders, and all that the copy does not know, once more
  const waiting = Array.from({ length: 20 }, (_, at) => `inv-order-waits-${at}`)
  const known = new Set((await toldCases(installation.owner)).map(({ invoiceId }) => invoiceId))
  const lost = [...accepted].filter((order) => !known.has(order))
  await sendOrders(installation, { ratePerSecond: 20, names: waiting })
  const sent = await sendOrders(installation, { ratePerSecond, names: lost, tries: 20 })
  if (sent.orders.size !== lost.length) notes.push(`sent again: ${lost.length - sent.orders.size} of ${lost.length} were not taken`)
  await Bun.sleep(5_000)
  const early = (await installation.books()).booked
  const bookedTooEarly = waiting.filter((order) => order in early).length
  log(`${lost.length} orders were sent once more, and the actions wait`)

  const opened = async (area: string): Promise<true | null> => {
    const { status } = await installation.call('operator', 'POST', '/recovery/open', { reason: 'Compared with the books of the finance system.' }, area)
    return status === 200 ? true : null
  }
  for (const area of [AREA, EMPTY_AREA]) await until(`the area ${area} is open`, () => opened(area), 2 * 60_000)
  // a stop that was taken away since the copy holds again, and an operator takes it away once more
  const { stops } = (await installation.call('operator', 'GET', '/stops')).body as { stops: Array<{ stopId: string }> }
  for (const { stopId } of stops) {
    const { status } = await installation.call('operator', 'DELETE', `/stops/${stopId}`, { reason: 'It was taken away before the restore.' })
    if (status !== 204) notes.push(`a stop that came back with the copy could not be taken away: ${status}`)
  }
  // whoever was signed in is not any more
  const { normalAfterMs, after } = await untilNormal(monday, { ...trier, person: await installation.signIn(trier.id) }, usualFirstWordMs, performance.now())
  if (normalAfterMs === null) notes.push(`after the restore not normal: ${JSON.stringify(after)}`)
  log(`the areas are open: normal after ${normalAfterMs} ms`)

  await until('the end of what waited', async () => {
    const [{ count }] = (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow = 'order' and ended_at is null`) as unknown as [{ count: number }]
    return count === 0
    // after a long day, half an hour of orders comes once more: as many as its machine gets through, and more
  }, 10 * 60_000 + lost.length * 200).catch((err: Error) => notes.push(err.message))
  const books = await installation.books()
  const told = await toldCases(installation.owner)
  const names = new Set(told.map(({ invoiceId }) => invoiceId))
  // of what the trier gave without an answer, nobody was told that it is taken
  const all = new Set([...accepted, ...waiting, ...[...trier.given].filter((order) => names.has(order))])
  const compared = compare(all, told.filter(({ invoiceId }) => all.has(invoiceId)), books.booked)
  const record = await installation.commandMeanwhile(['record', 'check', '--area', AREA])
  if (record.status !== 0) notes.push(`the record after the restore: ${record.said.slice(0, 500)}`)
  return {
    backMs, copyMs: copy.tookMs, awayMs: Math.round(awaySeconds * 1000), outside: outside.length, notListed: notListed.length, listed: list.length, inConsole, waited: waiting.length, bookedTooEarly, again: lost.length,
    books: compared, repeated: books.repeated - before.repeated, normalAfterMs, recordIsWhole: record.status === 0, notes: [...notes, ...compared.examples],
  }
}
