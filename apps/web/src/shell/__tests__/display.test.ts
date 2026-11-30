/** WEB-03 step 9.5: names on the shell's pages are cut to 80 characters with the full value in `title`. */
import { describe, expect, test } from 'bun:test'
import { NAME_MAX_CHARS, nameProps, shortName } from '../display'

describe('names', () => {
  test('a name of 80 characters or fewer is shown whole, with no title', () => {
    expect(nameProps('Acme Dev')).toEqual({ children: 'Acme Dev' })
    expect(nameProps('a'.repeat(NAME_MAX_CHARS))).toEqual({ children: 'a'.repeat(NAME_MAX_CHARS) })
  })

  test('a longer one is cut with an ellipsis, the whole value in title', () => {
    const long = 'b'.repeat(NAME_MAX_CHARS + 5)
    const props = nameProps(long)
    expect(props.children).toBe(`${'b'.repeat(NAME_MAX_CHARS - 1)}…`)
    expect([...props.children].length).toBe(NAME_MAX_CHARS)
    expect(props.title).toBe(long)
  })

  test('cut by characters, not UTF-16 units: an emoji is never split', () => {
    const name = '😀'.repeat(NAME_MAX_CHARS + 1)
    const cut = shortName(name)
    expect([...cut].length).toBe(NAME_MAX_CHARS)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut).not.toContain('�')
    expect(shortName('Acme Dev', 4)).toBe('Acm…')
  })

  test('markup stays text: the value is handed to React as a string child', () => {
    expect(nameProps('<img src=x onerror=alert(1)>').children).toBe('<img src=x onerror=alert(1)>')
  })
})
