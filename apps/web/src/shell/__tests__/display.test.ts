/** WEB-03 step 9.5: names on the shell's pages are cut to 80 characters with the full value in `title`. */
import { describe, expect, test } from 'bun:test'
import { apart, NAME_MAX_CHARS, nameProps, shortName } from '../display'

describe('names', () => {
  test('a name of 80 characters or fewer is shown whole, with no title', () => {
    expect(nameProps('Acme Dev')).toEqual({ children: 'Acme Dev', dir: 'auto' })
    expect(nameProps('a'.repeat(NAME_MAX_CHARS))).toEqual({ children: 'a'.repeat(NAME_MAX_CHARS), dir: 'auto' })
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

describe('names in a sentence', () => {
  test('a text of names that are set apart keeps the direction of the page', () => {
    expect(nameProps(`${apart('سلة')} › Design`)).toEqual({ children: '\u2068سلة\u2069 › Design' })
    expect(nameProps('سلة')).toEqual({ children: 'سلة', dir: 'auto' })
  })

  test('a name written from right to left is set apart from the words around it', () => {
    expect(apart('سلة (14)')).toBe('\u2068سلة (14)\u2069')
    expect(apart('Shop קניות')).toBe('\u2068Shop קניות\u2069')
  })

  test('every other name stays as it is', () => {
    for (const name of ['Cart (14)', 'Größe 50 %', 'カート', '购物车', '🧺', '\ufeffCart', '']) expect(apart(name)).toBe(name)
  })
})
