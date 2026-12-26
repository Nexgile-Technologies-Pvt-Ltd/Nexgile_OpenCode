import { expect, test } from 'bun:test'
import { newestRead } from '../useQuietRead'

/** Reads whose answers come when the test says so. */
function reads() {
  const shown: unknown[] = []
  const newest = newestRead<string>()
  const begin = (name: string) => {
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    let isOver = false
    const call = newest(() => promise, (answer) => shown.push(answer)).then(() => void (isOver = true))
    return { call, answers: () => resolve(name), fails: (error: Error) => reject(error), isOver: () => isOver }
  }
  return { shown, begin }
}

test('a read ends when its answer is shown', async () => {
  const { shown, begin } = reads()
  const read = begin('one')
  await Bun.sleep(1)
  expect([read.isOver(), shown]).toEqual([false, []])
  read.answers()
  await read.call
  expect(shown).toEqual([{ value: 'one' }])
})

test('the answer of an older read is not shown, and its call ends with the newest one', async () => {
  const { shown, begin } = reads()
  const [press, event, last] = [begin('press'), begin('event'), begin('last')]
  press.answers()
  event.answers()
  await Bun.sleep(1)
  expect([press.isOver(), event.isOver(), shown]).toEqual([false, false, []])
  last.answers()
  await Promise.all([press.call, event.call, last.call])
  expect(shown).toEqual([{ value: 'last' }])
})

test('an older read that comes after the newest ends too, and changes nothing', async () => {
  const { shown, begin } = reads()
  const [older, newer] = [begin('older'), begin('newer')]
  newer.answers()
  await newer.call
  older.answers()
  await older.call
  expect(shown).toEqual([{ value: 'newer' }])
})

test('a failure is shown only when it is the newest answer, and no call fails', async () => {
  const { shown, begin } = reads()
  const [older, newer] = [begin('older'), begin('newer')]
  older.fails(new Error('late'))
  newer.fails(new Error('now'))
  await Promise.all([older.call, newer.call])
  expect(shown).toEqual([{ error: new Error('now') }])
  await newestRead()(() => { throw new Error('at once') }, (answer) => shown.push(answer))
  expect(shown.at(-1)).toEqual({ error: new Error('at once') })
})
