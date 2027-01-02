import { expect, test } from 'bun:test'
import { keepStrayFiles } from '../stray-files'

const drag = (type: 'dragover' | 'drop', types: string[] | null, more: { target?: unknown; isTaken?: boolean } = {}) => {
  const event = { type, target: more.target ?? null, defaultPrevented: more.isTaken ?? false, dataTransfer: types && { types, dropEffect: 'copy' }, preventDefault() { event.defaultPrevented = true } }
  return event
}

test('a file that is dropped beside a box does not open in place of the page', () => {
  const listeners = new Map<string, (event: unknown) => void>()
  const page = { addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener), removeEventListener: (name: string) => listeners.delete(name) }
  const stop = keepStrayFiles(page as unknown as Window)
  const sent = (event: ReturnType<typeof drag>) => {
    listeners.get(event.type)!(event)
    return [event.defaultPrevented, event.dataTransfer?.dropEffect]
  }
  expect(sent(drag('dragover', ['Files']))).toEqual([true, 'none'])
  expect(sent(drag('drop', ['Files']))).toEqual([true, 'none'])
  // text, a place that takes files, and a field that chooses them stay as they are
  expect(sent(drag('dragover', ['text/plain']))).toEqual([false, 'copy'])
  expect(sent(drag('dragover', null))).toEqual([false, undefined])
  expect(sent(drag('drop', ['Files'], { isTaken: true }))).toEqual([true, 'copy'])
  expect(sent(drag('drop', ['Files'], { target: { type: 'file' } }))).toEqual([false, 'copy'])
  stop()
  expect(listeners.size).toBe(0)
})
