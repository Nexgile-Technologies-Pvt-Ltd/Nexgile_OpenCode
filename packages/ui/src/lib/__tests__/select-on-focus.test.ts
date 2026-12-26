import { describe, expect, it } from 'bun:test'
import { selectSoon } from '../select-on-focus'

function field(value: string) {
  return { value, selected: 0, select() { this.selected++ } }
}

describe('selecting the address when its box gets the focus', () => {
  it('selects the text that was there', () => {
    const box = field('http://localhost:3000/')
    selectSoon(box, () => true)()
    expect(box.selected).toBe(1)
  })

  it('leaves what was typed before the page got to it', () => {
    const box = field('')
    const later = selectSoon(box, () => true)
    box.value = 'http://localhos'
    later()
    expect(box.selected).toBe(0)
  })

  it('does not take the focus back once the address was sent', () => {
    const box = field('http://localhost:3000/')
    selectSoon(box, () => false)()
    expect(box.selected).toBe(0)
  })
})
