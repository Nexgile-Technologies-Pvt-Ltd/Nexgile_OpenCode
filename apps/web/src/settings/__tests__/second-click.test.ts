import { expect, test } from 'bun:test'
import { dropSecondClick } from '../components/second-click'

/** What the page behind a closed dialog hears of these events. */
function page() {
  const target = new EventTarget()
  const heard: string[] = []
  const press = (type: string, detail: number) => {
    const event = new CustomEvent(type, { detail, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  const listen = () => {
    for (const type of ['mousedown', 'click', 'dblclick']) target.addEventListener(type, (event) => heard.push(`${type} ${(event as CustomEvent).detail}`))
  }
  return { target, heard, press, listen }
}

test('the second click of a double click that closed a dialog does nothing on the page behind it', () => {
  const { target, heard, press, listen } = page()
  dropSecondClick(target)
  listen()
  expect(['mousedown', 'mouseup', 'click', 'dblclick'].map((type) => press(type, 2))).toEqual([true, true, true, true])
  expect(heard).toEqual([])
})

test('a click of its own counts, also as the first of a double click, and so does the keyboard', () => {
  const { target, heard, press, listen } = page()
  dropSecondClick(target)
  listen()
  expect(press('click', 0)).toBe(false)
  for (const detail of [1, 2]) for (const type of ['mousedown', 'click']) expect(press(type, detail)).toBe(false)
  expect(heard).toEqual(['click 0', 'mousedown 1', 'click 1', 'mousedown 2', 'click 2'])
})

test('it ends after the time that a double click takes', async () => {
  const { target, heard, press, listen } = page()
  dropSecondClick(target, 5)
  listen()
  await Bun.sleep(30)
  expect(press('click', 2)).toBe(false)
  expect(heard).toEqual(['click 2'])
})
