import { describe, expect, it } from 'bun:test'
import { DapClient, DapRequestError } from '../dap-client'
import type { DapMessage, DapRequest, DapTransport } from '../dap-protocol'

/** An in-memory adapter end: records what the client sends, lets the test answer. */
class FakeTransport implements DapTransport {
  sent: DapMessage[] = []
  private messageListeners: Array<(m: DapMessage) => void> = []
  private closeListeners: Array<(e?: Error) => void> = []
  closed = false
  send(message: DapMessage) { this.sent.push(message) }
  onMessage(listener: (m: DapMessage) => void) { this.messageListeners.push(listener) }
  onClose(listener: (e?: Error) => void) { this.closeListeners.push(listener) }
  close() { this.closed = true; this.closeListeners.forEach(l => l()) }
  deliver(message: DapMessage) { this.messageListeners.forEach(l => l(message)) }
  requests(): DapRequest[] { return this.sent.filter((m): m is DapRequest => m.type === 'request') }
}

describe('DapClient', () => {
  it('numbers requests and resolves each with its own response, in any order', async () => {
    const transport = new FakeTransport()
    const client = new DapClient(transport)
    const a = client.request('threads')
    const b = client.request('stackTrace', { threadId: 1 })
    const [ra, rb] = transport.requests()
    expect(ra!.seq).toBeLessThan(rb!.seq)
    expect(rb!.arguments).toEqual({ threadId: 1 })
    transport.deliver({ seq: 10, type: 'response', request_seq: rb!.seq, command: 'stackTrace', success: true, body: { stackFrames: [] } })
    transport.deliver({ seq: 11, type: 'response', request_seq: ra!.seq, command: 'threads', success: true, body: { threads: [{ id: 1 }] } })
    expect(await a).toEqual({ threads: [{ id: 1 }] })
    expect(await b).toEqual({ stackFrames: [] })
  })

  it('rejects with the adapter message when a request fails', async () => {
    const transport = new FakeTransport()
    const client = new DapClient(transport)
    const p = client.request('evaluate', { expression: 'nope' })
    transport.deliver({ seq: 2, type: 'response', request_seq: transport.requests()[0]!.seq, command: 'evaluate', success: false, message: 'nope is not defined' })
    const error = await p.catch((e: unknown) => e) as DapRequestError
    expect(error).toBeInstanceOf(DapRequestError)
    expect(error.message).toBe('nope is not defined')
  })

  it('uses the formatted error body when there is no message', async () => {
    const transport = new FakeTransport()
    const client = new DapClient(transport)
    const p = client.request('launch')
    transport.deliver({ seq: 2, type: 'response', request_seq: 1, command: 'launch', success: false, body: { error: { format: 'No such file' } } })
    await expect(p).rejects.toThrow('No such file')
  })

  it('times out requests that get no answer', async () => {
    const client = new DapClient(new FakeTransport())
    await expect(client.request('threads', undefined, 20)).rejects.toThrow('did not answer "threads"')
  })

  it('delivers events and waits for a named one', async () => {
    const transport = new FakeTransport()
    const client = new DapClient(transport)
    const seen: string[] = []
    client.onEvent(e => seen.push(e.event))
    const initialized = client.waitForEvent('initialized', 1000)
    transport.deliver({ seq: 1, type: 'event', event: 'output', body: { output: 'hi' } })
    transport.deliver({ seq: 2, type: 'event', event: 'initialized' })
    expect((await initialized).event).toBe('initialized')
    expect(seen).toEqual(['output', 'initialized'])
  })

  it('answers reverse requests (unsupported by default)', async () => {
    const transport = new FakeTransport()
    const client = new DapClient(transport)
    transport.deliver({ seq: 5, type: 'request', command: 'runInTerminal', arguments: {} })
    await Promise.resolve()
    const reply = transport.sent.find(m => m.type === 'response')
    expect(reply).toMatchObject({ type: 'response', request_seq: 5, success: false, command: 'runInTerminal' })

    client.setReverseRequestHandler(() => ({ processId: 42 }))
    transport.deliver({ seq: 6, type: 'request', command: 'runInTerminal', arguments: {} })
    await new Promise(r => setTimeout(r, 0))
    expect(transport.sent.filter(m => m.type === 'response').pop()).toMatchObject({ request_seq: 6, success: true, body: { processId: 42 } })
  })

  it('fails pending requests when the adapter goes away, and refuses new ones', async () => {
    const transport = new FakeTransport()
    const client = new DapClient(transport)
    let closed = 0
    client.onClose(() => { closed++ })
    const pending = client.request('continue')
    const waiting = client.waitForEvent('stopped', 0)
    transport.close()
    await expect(pending).rejects.toThrow('stopped')
    await expect(waiting).rejects.toThrow('stopped')
    await expect(client.request('threads')).rejects.toThrow('has stopped')
    expect(client.isClosed).toBe(true)
    expect(closed).toBe(1)
  })
})
