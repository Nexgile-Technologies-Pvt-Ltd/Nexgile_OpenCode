import { describe, expect, it } from 'bun:test'
import { PassThrough } from 'node:stream'
import { DapMessageReader, StreamDapTransport, encodeDapMessage, type DapMessage } from '../dap-protocol'

const event = (seq: number, body?: unknown): DapMessage => ({ seq, type: 'event', event: 'output', body })

describe('DAP framing', () => {
  it('encodes a message with its byte length', () => {
    const bytes = encodeDapMessage(event(1, { output: 'héllo' }))
    const text = bytes.toString('utf8')
    const [header, json] = text.split('\r\n\r\n')
    expect(header).toBe(`Content-Length: ${Buffer.byteLength(json!, 'utf8')}`)
    expect(JSON.parse(json!)).toEqual({ seq: 1, type: 'event', event: 'output', body: { output: 'héllo' } })
  })

  it('reads several messages from one chunk', () => {
    const reader = new DapMessageReader()
    const chunk = Buffer.concat([encodeDapMessage(event(1)), encodeDapMessage(event(2)), encodeDapMessage(event(3))])
    expect(reader.push(chunk).map(m => m.seq)).toEqual([1, 2, 3])
  })

  it('reassembles a message split byte by byte, including multi-byte characters', () => {
    const reader = new DapMessageReader()
    const bytes = encodeDapMessage(event(7, { output: '日本語 ✓ emoji 🎉' }))
    const received: DapMessage[] = []
    for (let i = 0; i < bytes.length; i++) received.push(...reader.push(bytes.subarray(i, i + 1)))
    expect(received).toHaveLength(1)
    expect((received[0] as { body: { output: string } }).body.output).toBe('日本語 ✓ emoji 🎉')
  })

  it('keeps a partial message until the rest arrives', () => {
    const reader = new DapMessageReader()
    const bytes = encodeDapMessage(event(1, { output: 'x'.repeat(100) }))
    expect(reader.push(bytes.subarray(0, 30))).toEqual([])
    expect(reader.push(bytes.subarray(30, 80))).toEqual([])
    expect(reader.push(bytes.subarray(80))).toHaveLength(1)
  })

  it('accepts extra headers and any header case', () => {
    const reader = new DapMessageReader()
    const json = JSON.stringify(event(4))
    const raw = `content-type: application/vscode-jsonrpc\r\ncontent-length: ${json.length}\r\n\r\n${json}`
    expect(reader.push(raw).map(m => m.seq)).toEqual([4])
  })

  it('skips a header without a length and a malformed body, staying in sync', () => {
    const reader = new DapMessageReader()
    const bad = 'Content-Length: 5\r\n\r\n{oops'
    const raw = `garbage\r\n\r\n${bad}`
    const messages = reader.push(Buffer.concat([Buffer.from(raw), encodeDapMessage(event(9))]))
    expect(messages.map(m => m.seq)).toEqual([9])
  })
})

describe('StreamDapTransport', () => {
  it('sends framed messages and receives parsed ones', () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const transport = new StreamDapTransport(input, output)
    const received: DapMessage[] = []
    transport.onMessage(m => received.push(m))
    transport.send({ seq: 1, type: 'request', command: 'initialize' })
    const written = output.read() as Buffer
    expect(written.toString()).toContain('"command":"initialize"')
    input.write(encodeDapMessage(event(2)))
    expect(received.map(m => m.seq)).toEqual([2])
  })

  it('reports close once, when the input ends or on close()', () => {
    const input = new PassThrough()
    const output = new PassThrough()
    let disposed = 0
    const transport = new StreamDapTransport(input, output, () => { disposed++ })
    let closes = 0
    transport.onClose(() => { closes++ })
    transport.close()
    transport.close()
    input.emit('end')
    expect(closes).toBe(1)
    expect(disposed).toBe(1)
  })
})
