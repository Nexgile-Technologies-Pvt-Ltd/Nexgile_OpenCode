import { describe, expect, test } from 'bun:test'
import { doesNotOpen } from '../damaged-file'

const file = (type: string) => new File(['x'], 'whiteboard', { type })
const fails = (name: string) => () => Promise.reject(new DOMException('no', name))

describe('a picture that was chosen', () => {
  test('one that the browser cannot draw is damaged; one that it draws is not, and it is let go', async () => {
    let closed = 0
    expect(await doesNotOpen(file('image/jpeg'), fails('InvalidStateError'))).toBe(true)
    expect(await doesNotOpen(file('image/png'), fails('EncodingError'))).toBe(true)
    expect(await doesNotOpen(file('image/png'), async () => ({ close: () => void closed++ }))).toBe(false)
    expect(closed).toBe(1)
  })
  test('nothing is said of what cannot be judged: too little memory, another kind of file, a browser without the function', async () => {
    expect(await doesNotOpen(file('image/png'), fails('QuotaExceededError'))).toBe(false)
    expect(await doesNotOpen(file('image/png'), () => Promise.reject(new Error('no')))).toBe(false)
    expect(await doesNotOpen(file('application/pdf'), fails('InvalidStateError'))).toBe(false)
    expect(await doesNotOpen(file('image/tiff'), fails('InvalidStateError'))).toBe(false)
    expect(await doesNotOpen(file('image/png'), undefined)).toBe(false)
  })
})

describe('a document that was chosen', () => {
  const START = 'PK\u0003\u0004'
  const END = `PK\u0005\u0006${'\0'.repeat(18)}`
  const named = (name: string, ...parts: string[]) => new File(parts, name)

  test('one that came only in part has no list of its parts at the end', async () => {
    for (const name of ['note.docx', 'NOTE.DOCX', 'prices.xlsx', 'talk.pptx', 'note.odt', 'prices.ods', 'talk.odp']) {
      expect([name, await doesNotOpen(named(name, START, 'Z'.repeat(3_000)))]).toEqual([name, true])
      expect([name, await doesNotOpen(named(name, START, 'Z'.repeat(3_000), END))]).toEqual([name, false])
    }
  })
  test('the end is found before a long comment and in a large file', async () => {
    expect(await doesNotOpen(named('note.docx', START, 'Z'.repeat(200_000), END, 'c'.repeat(65_535)))).toBe(false)
    expect(await doesNotOpen(named('note.docx', START, END, 'Z'.repeat(200_000)))).toBe(true)
  })
  test('what the server may still read is not judged: a locked file, another kind under this name, an empty one, one that is gone', async () => {
    expect(await doesNotOpen(named('note.docx', '\u00d0\u00cf\u0011\u00e0'))).toBe(false)
    expect(await doesNotOpen(named('note.docx', '<html>'))).toBe(false)
    expect(await doesNotOpen(named('note.docx'))).toBe(false)
    expect(await doesNotOpen(named('note.zip', START))).toBe(false)
    const gone = Object.assign(named('note.docx', START), { slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }) })
    expect(await doesNotOpen(gone)).toBe(false)
  })
})
