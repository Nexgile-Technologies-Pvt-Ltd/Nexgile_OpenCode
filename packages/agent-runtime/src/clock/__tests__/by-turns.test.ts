/** Those who wait for something of which there is little take turns, so that one with a thousand things to do does not hold up the others. */
import { expect, test } from 'bun:test'
import { AtOnce, ByTurns, forWhom, workFor } from '../index.ts'

test('each has one turn after the other, and its own things stay in their order', () => {
  const line = new ByTurns<string>()
  for (const thing of ['many 1', 'many 2', 'many 3', 'many 4', 'few 1', 'one 1', 'few 2']) line.push(thing.split(' ')[0]!, thing)
  expect([line.length, line.lengthOf('many'), line.lengthOf('nobody')]).toEqual([7, 4, 0])
  const came = [line.shift(), line.shift()]
  // who comes back goes behind those who wait
  line.push('few', 'few 3')
  while (line.length > 0) came.push(line.shift())
  expect(came).toEqual(['many 1', 'few 1', 'one 1', 'many 2', 'few 2', 'many 3', 'few 3', 'many 4'])
  expect([line.shift(), line.length, line.lengthOf('many')]).toEqual([undefined, 0, 0])
})

test('a thing can stand before others, and never before those of somebody else', () => {
  const line = new ByTurns<number>()
  for (const n of [1, 5, 9]) line.push('a', n)
  line.push('b', 7)
  line.push('a', 4, (other) => other > 4)
  line.push('a', 0, (other) => other > 0)
  line.push('a', 10, (other) => other > 10)
  expect(Array.from({ length: line.length }, () => line.shift())).toEqual([0, 7, 1, 4, 5, 9, 10])
})

test('work knows for whom it is done, as deep as it goes, and work beside it does not', async () => {
  const deep = async (): Promise<string> => (await Bun.sleep(1), forWhom())
  expect(await Promise.all([deep(), workFor('finance/refund', deep), workFor('support/answer', () => Promise.all([deep(), workFor('support/inner', deep)]))])).toEqual(['', 'finance/refund', ['support/answer', 'support/inner']] as never)
})

test('a place that is free goes to whoever has waited behind a thousand of somebody else', async () => {
  const few = new AtOnce(2)
  const order: string[] = []
  const take = (whom: string, count: number) => Array.from({ length: count }, (_, n) => workFor(whom, async () => {
    const end = await few.turn()
    order.push(`${whom} ${n}`)
    await Bun.sleep(0)
    end()
  }))
  await Promise.all([...take('many', 1_000), ...take('one', 1), ...take('few', 2)])
  // two were inside already, and the next turn is that of `many`, which stood in the line first
  expect(order.slice(0, 7)).toEqual(['many 0', 'many 1', 'many 2', 'one 0', 'few 0', 'many 3', 'few 1'])
  expect(order).toHaveLength(1_003)
  expect(order.filter((one) => one.startsWith('many'))).toEqual(Array.from({ length: 1_000 }, (_, n) => `many ${n}`))
})

test('whoever has hardly anything inside finds room beside those who fill it, and nobody else does', async () => {
  const places = new AtOnce(3, { most: 2, each: 1 })
  const enter = (whom: string) => workFor(whom, () => places.now())
  const many = [1, 2, 3].map(() => enter('invoices')!)
  expect(enter('invoices')).toBeNull()
  const letters = enter('letters')!
  expect(letters).not.toBeNull()
  // one of them each
  expect(enter('letters')).toBeNull()
  const answers = enter('answers')!
  expect(answers).not.toBeNull()
  // the room beside is full too
  expect(enter('reminders')).toBeNull()
  const begun: string[] = []
  const waits = ['invoices', 'reminders'].map((whom) => workFor(whom, async () => {
    const end = await places.turn()
    begun.push(whom)
    return end
  }))
  // with more than three inside, whoever goes makes no room for the line
  letters()
  answers()
  await Bun.sleep(1)
  expect(begun).toEqual([])
  many[0]!()
  many[1]!()
  await Promise.all(waits)
  expect(begun).toEqual(['invoices', 'reminders'])
  for (const end of [many[2]!, ...(await Promise.all(waits))]) end()
  // everybody is gone, and all three places and the room beside are free
  const again = [1, 2, 3].map(() => enter('invoices'))
  expect(again).not.toContain(null)
  expect(enter('invoices')).toBeNull()
  expect(enter('letters')).not.toBeNull()
})
