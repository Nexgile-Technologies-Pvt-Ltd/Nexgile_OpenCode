import { expect, test } from 'bun:test'
import { HeldIn } from '../held-in.ts'

const letGo = async (held: HeldIn): Promise<string[]> => {
  const asked: string[] = []
  await held.letGo(async (area) => {
    asked.push(area)
    if (area === 'sales') throw new Error('the database is away')
  })
  return asked
}

test('a program gives back what it has held, and asks nowhere else', async () => {
  const held = new HeldIn()
  expect(await held.take('sales', Promise.resolve({ id: 1 }))).toEqual({ id: 1 })
  expect(await held.take('empty', Promise.resolve(null))).toBeNull()
  await held.take('finance', Promise.resolve({ id: 2 }))
  // nothing more is there, and what it took before is still to be given back
  await held.take('finance', Promise.resolve(null))
  // what goes wrong in "sales" does not stop the others
  expect(await letGo(held)).toEqual(['sales', 'finance'])
})

test('whoever heard no answer may hold something', async () => {
  const held = new HeldIn()
  await expect(held.take('sales', Promise.reject(new Error('the line is gone')))).rejects.toThrow('the line is gone')
  await Bun.sleep(0)
  expect(await letGo(held)).toEqual(['sales'])
})
