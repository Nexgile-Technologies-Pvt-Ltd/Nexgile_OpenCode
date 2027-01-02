/** Who else looks at the graph (GRF-5): what this page says of itself, and when it believes what it hears. */
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { LooksToo, type Lookers, type LookersLine, NOBODY } from '../lookers'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())
const settle = async (): Promise<void> => { for (let at = 0; at < 20; at++) await Promise.resolve() }
const wait = async (ms: number): Promise<void> => { jest.advanceTimersByTime(ms); await settle() }

function made(answer: () => Promise<unknown> = () => Promise.resolve()) {
  const said: string[] = []
  const shown: Lookers[] = []
  let listener!: Parameters<LookersLine['hear']>[0]
  let isDeaf = false
  const looks = new LooksToo({ say: ({ window, entry, gone }) => { said.push(`${window} ${gone ? 'gone' : entry}`); return answer() }, hear: (one) => { listener = one; return () => { isDeaf = true } } }, (people) => shown.push(people))
  return { said, shown, looks, line: (window: string | null) => listener.onLine(window), people: (people: Lookers) => listener.onPeople(people), isDeaf: () => isDeaf }
}
const MIA: Lookers = { people: [{ id: 'mia', name: 'Mia', open: ['object/order'] }], more: 0 }

test('it says what is open when the line is there, when something else is opened, and each half minute', async () => {
  const { said, looks, line } = made()
  looks.has('object/order')
  await wait(1_000)
  // there is no line yet
  expect(said).toEqual([])
  line('w1')
  await wait(0)
  expect(said).toEqual(['w1 object/order'])
  looks.has('number/turnover')
  looks.has('word/customer')
  await wait(200)
  looks.has('thing/customer')
  await wait(250)
  expect(said.slice(1)).toEqual(['w1 thing/customer'])
  looks.has('thing/customer')
  await wait(29_000)
  await wait(1_000)
  expect(said.slice(2)).toEqual(['w1 thing/customer'])
})

test('with a line that is gone nobody is shown, and the next one is told under its own name', async () => {
  const { said, shown, looks, line, people } = made()
  line('w1')
  looks.has(null)
  await wait(0)
  people(MIA)
  line(null)
  expect(shown).toEqual([MIA, NOBODY])
  looks.has('object/order')
  await wait(40_000)
  expect(said).toEqual(['w1 null'])
  line('w2')
  await wait(0)
  expect(said.at(-1)).toBe('w2 object/order')
})

test('one after the other, and only the newest; what could not be said is said again, and the last word is that it is over', async () => {
  const waits: Array<{ done(): void; fail(): void }> = []
  const { said, looks, line, isDeaf } = made(() => new Promise<void>((done, fail) => waits.push({ done, fail: () => fail(new Error('made up')) })))
  line('w1')
  await wait(0)
  for (const key of ['object/a', 'object/b', 'object/c']) { looks.has(key); await wait(250) }
  expect(said).toEqual(['w1 null'])
  waits[0]!.fail()
  await settle()
  expect(said).toEqual(['w1 null', 'w1 object/c'])
  looks.close()
  await settle()
  expect([said.length, isDeaf()]).toEqual([2, true])
  waits[1]!.done()
  await settle()
  expect(said.at(-1)).toBe('w1 gone')
  await wait(120_000)
  expect(said.length).toBe(3)
})
