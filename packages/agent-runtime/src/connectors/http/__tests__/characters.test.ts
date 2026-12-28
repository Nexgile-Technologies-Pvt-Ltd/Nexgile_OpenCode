/** Which character set an answer is read in, when its head, its first line and its bytes say different things (docs/agents/xml.md). */
import { describe, expect, test } from 'bun:test'
import { charactersIn } from '../characters.ts'

const NAME = 'Müller & Söhne'
const latin = (text: string) => Buffer.from(text, 'latin1')
const utf8 = (text: string) => Buffer.from(text, 'utf8')
const le = (text: string) => Buffer.from(text, 'utf16le')
const be = (text: string) => Buffer.from(text, 'utf16le').swap16()
const read = (bytes: Uint8Array, said?: string, isPart = false) => charactersIn(bytes, { said, system: 'the system "yard"', isPart })
const head = (name: string) => `<?xml version="1.0" encoding="${name}"?><N>${NAME}</N>`

describe('what the head and the bytes say together is taken, without a word', () => {
  const right: Array<[string, Uint8Array, string | undefined]> = [
    ['nothing is said, and it is UTF-8', utf8(NAME), undefined],
    ['the head says ISO-8859-1', latin(NAME), 'ISO-8859-1'],
    ['the first line says it', latin(head('ISO-8859-1')), undefined],
    ['the first line stands in small quotes', latin(head('iso-8859-1').replaceAll('"', "'")), undefined],
    ['both say it', latin(head('latin1')), 'iso-8859-1'],
    ['UTF-16 with its mark', Buffer.concat([Buffer.from([0xff, 0xfe]), le(head('UTF-16'))]), undefined],
    ['UTF-16 of the other order with its mark', Buffer.concat([Buffer.from([0xfe, 0xff]), be(head('UTF-16'))]), 'utf-16'],
    ['UTF-16 without a mark', le(head('UTF-16')), undefined],
    ['UTF-16 of the other order without a mark', be(head('UTF-16BE')), undefined],
    ['UTF-8 with its mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8(NAME)]), 'utf-8'],
  ]
  test.each(right)('%s', (_, bytes, said) => {
    const { text, notes } = read(bytes, said)
    expect(text).toContain(NAME)
    expect(text).not.toMatch(/^\ufeff/)
    expect(notes).toEqual([])
  })
  test('a text without any special sign is the same in all of them', () => {
    for (const said of ['utf-8', 'iso-8859-1', 'windows-1250', undefined]) expect(read(utf8('<a>7</a>'), said)).toEqual({ text: '<a>7</a>', notes: [] })
    expect(read(new Uint8Array())).toEqual({ text: '', notes: [] })
  })
  test('sets of other countries', () => {
    expect(read(Buffer.from([0xa3, 0xf3, 0xb3, 0xe6]), 'iso-8859-2')).toEqual({ text: 'Łółć', notes: [] })
    expect(read(Buffer.from([0x93, 0x8c, 0x8b, 0x9e]), 'shift_jis')).toEqual({ text: '東京', notes: [] })
    // these bytes are UTF-8 by chance, and the head says what they are
    expect(read(Buffer.from([0xc1, 0xaa, 0xcd, 0xa8]), 'gbk')).toEqual({ text: '联通', notes: [] })
  })
})

describe('a wrong head: the bytes say what it is, and a note says so', () => {
  const wrong: Array<[string, Uint8Array, string | undefined, string]> = [
    ['UTF-8 that is called ISO-8859-1', utf8(NAME), 'iso-8859-1', '"windows-1252", and it writes in "utf-8"'],
    ['ISO-8859-1 that is called UTF-8', latin(NAME), 'utf-8', '"utf-8", and it writes in "windows-1252"'],
    ['a first line that says UTF-16 in a text of UTF-8, as programs on .NET write it', utf8(head('utf-16')), undefined, '"utf-16le", and it writes in "utf-8"'],
    ['the head and the first line do not agree, and the head is right', utf8(head('ISO-8859-1')), 'utf-8', '"windows-1252", and it writes in "utf-8"'],
    ['the head and the first line do not agree, and the first line is right', latin(head('ISO-8859-1')), 'utf-8', '"utf-8", and it writes in "windows-1252"'],
  ]
  test.each(wrong)('%s', (_, bytes, said, note) => {
    const { text, notes } = read(bytes, said)
    expect(text).toContain(NAME)
    expect(notes).toEqual([`The system "yard" says that it writes in the character set ${note}. The answer was read as what it is.`])
  })
  test('nothing is said, and it is no UTF-8', () => {
    expect(read(latin(NAME))).toEqual({ text: NAME, notes: ['The system "yard" does not say in which character set it writes, and it is not UTF-8. The answer was read as "windows-1252".'] })
  })
  test('a name that nobody knows is no answer when it is the only one, and says nothing beside another one', () => {
    expect(() => read(utf8('a'), 'cp037')).toThrow('The answer of the system "yard" is written with signs that are not known here.')
    expect(read(latin(head('ISO-8859-1')), 'x-unknown').text).toContain(NAME)
  })
})

test('a part that ends within a sign is still what it is', () => {
  const bytes = utf8('aü')
  expect(read(bytes.subarray(0, 2), undefined, true)).toEqual({ text: 'a', notes: [] })
  expect(read(bytes.subarray(0, 2)).notes).toHaveLength(1)
})
