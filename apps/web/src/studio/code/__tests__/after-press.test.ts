import { expect, test } from 'bun:test'
import { watchPresses } from '../after-press'

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('news waits while a pointer is down, and comes after the click', async () => {
  const page = new EventTarget() as Window
  const presses = watchPresses(page)
  const said: string[] = []
  presses.after(() => said.push('at once'))
  expect(said).toEqual(['at once'])

  page.dispatchEvent(new Event('pointerdown'))
  presses.after(() => said.push('first'))
  presses.after(() => said.push('second'))
  // the field that the person leaves with this press; the window hears of it too
  page.dispatchEvent(Object.defineProperty(new Event('blur'), 'target', { value: { tagName: 'INPUT' } }))
  await later(80)
  expect(said).toEqual(['at once'])
  page.dispatchEvent(new Event('pointerup'))
  // the click of this press
  said.push('click')
  await later(80)
  expect(said).toEqual(['at once', 'click', 'first', 'second'])
  presses.after(() => said.push('at once again'))
  expect(said.at(-1)).toBe('at once again')
  presses.stop()
})

test('a second press right after the first one holds it as well, and a press that ends elsewhere holds nothing for good', async () => {
  const page = new EventTarget() as Window
  const presses = watchPresses(page)
  const said: string[] = []
  page.dispatchEvent(new Event('pointerdown'))
  presses.after(() => said.push('news'))
  page.dispatchEvent(new Event('pointerup'))
  page.dispatchEvent(new Event('pointerdown'))
  await later(80)
  expect(said).toEqual([])
  for (const end of ['pointercancel', 'dragend', 'blur']) {
    page.dispatchEvent(new Event('pointerdown'))
    presses.after(() => said.push(end))
    page.dispatchEvent(new Event(end))
    await later(80)
    expect(said.at(-1)).toBe(end)
  }
  expect(said).toEqual(['news', 'pointercancel', 'dragend', 'blur'])
})

test('after the page is gone nothing is said any more', async () => {
  const page = new EventTarget() as Window
  const presses = watchPresses(page)
  const said: string[] = []
  page.dispatchEvent(new Event('pointerdown'))
  presses.after(() => said.push('news'))
  page.dispatchEvent(new Event('pointerup'))
  presses.stop()
  await later(80)
  expect(said).toEqual([])
})
