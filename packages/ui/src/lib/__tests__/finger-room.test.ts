import { expect, test } from 'bun:test'
import { holdFingerRoom } from '../finger-room'

test('the room stays until the last one that asked for it is gone', () => {
  const on = new Set<string>()
  const root = { toggleAttribute: (name: string, isOn: boolean) => { if (isOn) on.add(name); else on.delete(name); return isOn } } as unknown as HTMLElement
  const app = holdFingerRoom(root), shell = holdFingerRoom(root)
  expect([...on]).toEqual(['data-finger-room'])
  app()
  // Twice, as an effect that is cleaned up again
  app()
  expect(on.size).toBe(1)
  shell()
  expect(on.size).toBe(0)
  holdFingerRoom(root)()
  expect(on.size).toBe(0)
})
