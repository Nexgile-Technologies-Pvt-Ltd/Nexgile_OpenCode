import { describe, expect, it } from 'bun:test'
import { Readable } from 'node:stream'
import { readLines } from '../json-lines.ts'

const linesOf = (pieces: Array<string | Buffer>) =>
  new Promise<string[]>((resolve) => {
    const lines: string[] = []
    readLines(Readable.from(pieces, { objectMode: true }), (line) => lines.push(line), () => resolve(lines))
  })

describe('readLines', () => {
  it('keeps a message with U+2028, U+2029 and other ends of a line in one piece, as JSON.stringify writes it', async () => {
    const message = JSON.stringify({ text: 'a\u2028b\u2029c\u0085d\u000be\nf\rg' })
    expect(await linesOf([`${message}\n${message}\r\n{}`])).toEqual([message, message, '{}'])
  })

  it('joins a line and a letter that come in pieces; an empty line is one, and nothing follows the last line end', async () => {
    const bytes = Buffer.from('été 🎉\n\nzwei\n')
    expect(await linesOf([...bytes].map((byte) => Buffer.from([byte])))).toEqual(['été 🎉', '', 'zwei'])
  })

  it('gives no line after it was closed, also not of what it has read', async () => {
    const lines: string[] = []
    const input = new Readable({ read() {} })
    const reader = readLines(input, (line) => {
      lines.push(line)
      reader.close()
    }, () => lines.push('end'))
    input.push('one\ntwo\n')
    input.push('three\n')
    input.push(null)
    await Bun.sleep(20)
    expect(lines).toEqual(['one'])
  })
})
