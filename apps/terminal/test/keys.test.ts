import { describe, expect, it } from 'bun:test'
import { ESCAPE_WAITS_MS, KeyReader, type Key } from '../src/screen/keys'

function read(...chunks: Array<string | Uint8Array>): Key[] {
  const keys: Key[] = []
  const reader = new KeyReader((key) => keys.push(key))
  for (const chunk of chunks) reader.feed(chunk)
  reader.close()
  return keys
}
const names = (...chunks: string[]) => read(...chunks).map((key) => [key.ctrl && 'ctrl', key.alt && 'alt', key.shift && 'shift', key.name === 'text' ? key.text : key.name].filter(Boolean).join('+'))

describe('the keys of a terminal', () => {
  it('knows them in the forms that terminals send', () => {
    expect(names('\x1b[A', '\x1bOA', '\x1b[1;5C', '\x1b[H', '\x1b[1~', '\x1b[4~', '\x1b[3~', '\x1b[5~', '\x1b[6~')).toEqual(['up', 'up', 'ctrl+right', 'home', 'home', 'end', 'delete', 'pageup', 'pagedown'])
    expect(names('\r', '\n', '\t', '\x1b[Z', '\x7f', '\x08', '\x03', '\x1a')).toEqual(['enter', 'newline', 'tab', 'backtab', 'backspace', 'backspace', 'ctrl+c', 'ctrl+z'])
    // Shift+Enter and Alt+Enter write a new line, where a terminal can tell them from Enter
    expect(names('\x1b[13;2u', '\x1b\r', '\x1b[13;5u')).toEqual(['newline', 'newline', 'newline'])
    expect(names('\x1b[99;5u', '\x1b[27u', '\x1bb', '\x1b\x7f')).toEqual(['ctrl+c', 'escape', 'alt+b', 'alt+backspace'])
    // Ctrl+C on a Cyrillic keyboard: the terminal names the Latin key too
    expect(names('\x1b[1089::99;5u')).toEqual(['ctrl+c'])
  })

  it('puts a key and a sign together that came in pieces', () => {
    expect(names('\x1b', '[', 'A')).toEqual(['up'])
    expect(names('\x1b[1;', '5C')).toEqual(['ctrl+right'])
    const bytes = new TextEncoder().encode('ä漢👍')
    expect(read(...Array.from(bytes, (byte) => Uint8Array.of(byte))).map((key) => key.text).join('')).toBe('ä漢👍')
  })

  it('gives a pasted text whole, with the ends of lines as they are here, and takes no key out of it', () => {
    expect(read('\x1b[200~one\r\ntwo\x03', ' three\x1b[20', '1~x')).toEqual([{ name: 'paste', text: 'one\ntwo\x03 three' }, { name: 'text', text: 'x' }])
  })

  it('knows Escape alone when nothing follows it', async () => {
    const keys: string[] = []
    const reader = new KeyReader((key) => keys.push(key.name))
    reader.feed('\x1b')
    expect(keys).toEqual([])
    await Bun.sleep(ESCAPE_WAITS_MS + 30)
    expect(keys).toEqual(['escape'])
    reader.close()
  })

  it('tells the wheel from the arrow keys, and what the terminal answers from both', () => {
    expect(names('\x1b[A\x1b[A\x1b[A')).toEqual(['wheelup', 'wheelup', 'wheelup'])
    expect(names('\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B')).toEqual(Array(5).fill('wheeldown'))
    expect(names('\x1b[A\x1b[A')).toEqual(['up', 'up'])
    expect(read('\x1b]11;rgb:1414/1919/1c1c\x07')).toEqual([{ name: 'answer', text: '11;rgb:1414/1919/1c1c' }])
    expect(names('\x1b[?62;c', '\x1b[I', 'a')).toEqual(['a'])
  })
})
