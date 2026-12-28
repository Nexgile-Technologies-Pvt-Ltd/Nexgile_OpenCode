/** Forms with files, read piece by piece: what other programs write, cut at every place, and what is no form. */
import { describe, expect, test } from 'bun:test'
import { HttpError } from '../http/errors.ts'
import { boundaryOf, partsOfForm } from '../http/multipart.ts'

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)
async function* cut(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
}
type Read = [name: string, fileName: string | null, type: string | null, content: string]
async function read(source: AsyncIterable<Uint8Array>, boundary = 'x'): Promise<Read[]> {
  const all: Read[] = []
  for await (const { name, fileName, type, bytes } of partsOfForm(source, boundary)) {
    const pieces: Uint8Array[] = []
    for await (const piece of bytes) pieces.push(Uint8Array.from(piece))
    all.push([name, fileName, type, Buffer.concat(pieces).toString('latin1')])
  }
  return all
}
const part = (head: string, content = ''): string => `--x\r\n${head}\r\n\r\n${content}\r\n`
const field = (name: string, content: string, more = ''): string => part(`Content-Disposition: form-data; name="${name}"${more}`, content)
const problemOf = async (text: string | Uint8Array, boundary = 'x'): Promise<string> => {
  try {
    await read(cut(typeof text === 'string' ? bytesOf(text) : text, 1000), boundary)
  } catch (err) {
    if (err instanceof HttpError) return `${err.code} ${err.message}`
    throw err
  }
  return ''
}

describe('a form', () => {
  test('gives its parts in their order, wherever it is cut on its way', async () => {
    const binary = '\r\n--\r\n--y\r\n-\x00\xff\r\r\n\n--\r\n-x'
    const form = Buffer.concat([
      Buffer.from('a word before\r\n'), Buffer.from(field('input', '{"order":"A-1"}')),
      Buffer.from('--x\r\ncontent-type: application/pdf\r\nContent-Disposition: form-data; filename="Größe \\"1\\".pdf"; name="invoice"\r\n\r\n'), Buffer.from(binary, 'latin1'), Buffer.from('\r\n'),
      Buffer.from('--x \t\r\nContent-Disposition: form-data; name=papers; filename=b.pdf\r\n\r\n\r\n'), Buffer.from('--x--\r\nand one behind'),
    ])
    const expected: Read[] = [['input', null, null, '{"order":"A-1"}'], ['invoice', 'Größe "1".pdf', 'application/pdf', binary], ['papers', 'b.pdf', null, '']]
    for (let size = 1; size <= form.length; size++) expect(await read(cut(form, size))).toEqual(expected)
  })

  test('of a browser and of curl, with names that hold a quote', async () => {
    const body = new FormData()
    body.append('input', '{}')
    body.append('customer.letter', new File(['Dear all'], 'a "b"\r\n.txt', { type: 'text/plain' }))
    const response = new Response(body)
    const boundary = boundaryOf(response.headers.get('content-type'))
    expect(await read(cut(new Uint8Array(await response.arrayBuffer()), 7), boundary)).toEqual([['input', null, null, '{}'], ['customer.letter', 'a "b"\r\n.txt', 'text/plain;charset=utf-8', 'Dear all']])
    expect(await read(cut(bytesOf(`${field('papers', 'x', '; filename="a \\"b\\" 100%.txt"')}--x--`), 9))).toEqual([['papers', 'a "b" 100%.txt', null, 'x']])
  })

  test('without parts, and with parts that nobody reads', async () => {
    expect(await read(cut(bytesOf('--x--\r\n'), 3))).toEqual([])
    const form = bytesOf(`${field('a', 'first '.repeat(1000))}${field('b', 'second')}--x--`)
    const names: string[] = []
    for await (const { name, bytes } of partsOfForm(cut(form, 100), 'x')) {
      names.push(name)
      // one of them stops in the middle
      if (name === 'a') for await (const _ of bytes) break
    }
    expect(names).toEqual(['a', 'b'])
  })

  test('a large part is never whole in the memory: each piece goes on as it came', async () => {
    const head = bytesOf('--x\r\nContent-Disposition: form-data; name="a"; filename="a"\r\n\r\n')
    let taken = 0
    async function* source() {
      yield head
      for (let n = 0; n < 200; n++) yield new Uint8Array(100_000)
      yield bytesOf('\r\n--x--')
    }
    let [most, before] = [0, 0]
    for await (const { bytes } of partsOfForm(source(), 'x')) {
      for await (const piece of bytes) {
        taken += piece.length
        most = Math.max(most, piece.buffer.byteLength)
        before++
      }
    }
    expect(taken).toBe(20_000_000)
    expect(before).toBeGreaterThanOrEqual(200)
    expect(most).toBeLessThan(200_000)
  })
})

describe('what is no form', () => {
  test('says so', async () => {
    const end = 'bad_request The form cannot be read: it ends in the middle.'
    for (const text of ['', 'nothing', '--x', '--x\r\n', field('a', 'x'), field('a', 'x').slice(0, -3)]) expect([text, await problemOf(text)]).toEqual([text, end])
    expect(await problemOf('--x\r\n\r\nwithout a head\r\n--x--')).toBe('bad_request The form cannot be read: a part has no name.')
    expect(await problemOf(`${part('Content-Type: text/plain', 'x')}--x--`)).toBe('bad_request The form cannot be read: a part has no name.')
    expect(await problemOf(`${part('Content-Disposition: attachment; name="a"', 'x')}--x--`)).toBe('bad_request The form cannot be read: a part has no name.')
    expect(await problemOf(part(`Content-Disposition: form-data; name="${'a'.repeat(17_000)}"`))).toBe('bad_request The form cannot be read: the beginning of a part is too long.')
    // what begins like the boundary and goes on: whoever wrote it did not look whether the boundary stands in a file
    expect(await problemOf(`${field('a', 'one\r\n--xy two')}--x--`)).toBe('bad_request The form cannot be read: the line between two parts has something behind it.')
    expect(await problemOf(`--x${' '.repeat(1000)}`)).toBe('bad_request The form cannot be read: the line between two parts is too long.')
    expect(await problemOf(Buffer.concat([Buffer.from('--x\r\nContent-Disposition: form-data; name="'), Buffer.from([0xff, 0xfe]), Buffer.from('"\r\n\r\nx\r\n--x--')]))).toContain('not in UTF-8')
    expect(await problemOf(`${part('Content-Disposition: form-data; name="a"; filename="a"\r\nContent-Transfer-Encoding: base64', 'eA==')}--x--`)).toContain('Content-Transfer-Encoding')
    expect(await read(cut(bytesOf(`${part('Content-Disposition: form-data; name="a"\r\nContent-Transfer-Encoding: binary', 'x')}--x--`), 9))).toEqual([['a', null, null, 'x']])
  })

  test('its Content-Type names the boundary', () => {
    expect(boundaryOf('multipart/form-data; boundary=abc')).toBe('abc')
    expect(boundaryOf('multipart/form-data; charset=utf-8; Boundary="a b;c"')).toBe('a b;c')
    for (const bad of [null, '', 'multipart/form-data', 'multipart/form-data; boundary=', `multipart/form-data; boundary=${'a'.repeat(71)}`, 'multipart/form-data; boundary="ä"']) expect(() => boundaryOf(bad)).toThrow('names no boundary')
  })

  test('the error of a line that breaks goes on to whoever reads', async () => {
    async function* breaks() {
      yield bytesOf('--x\r\nContent-Disposition: form-data; name="a"; filename="a"\r\n\r\nhalf of')
      throw new Error('The line broke')
    }
    await expect(read(breaks())).rejects.toThrow('The line broke')
  })
})
