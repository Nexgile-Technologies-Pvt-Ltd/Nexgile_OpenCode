/** WEB-15 step 4: the Server-Sent Events reader (fields, multi-line data, comments, CR LF split across chunks, retry). */
import { describe, expect, test } from 'bun:test'
import { readSse, SseParser, type SseEvent } from '../sse'

function parse(chunks: string[]) {
  const events: SseEvent[] = []
  const retries: number[] = []
  const parser = new SseParser({ onEvent: e => events.push(e), onRetry: ms => retries.push(ms) })
  for (const chunk of chunks) parser.push(chunk)
  return { events, retries }
}

describe('SseParser', () => {
  test('event, data, id; a blank line ends an event; the default event name is message; the last id is kept', () => {
    const { events } = parse(['data: first\n\n', 'event: notification\nid: 7\ndata: {"a":1}\n\n', 'data: plain\n\n'])
    expect(events).toEqual([
      { event: 'message', data: 'first', id: null },
      { event: 'notification', data: '{"a":1}', id: '7' },
      { event: 'message', data: 'plain', id: '7' },
    ])
  })

  test('data lines join with \\n; a comment is skipped; one leading space is dropped', () => {
    const { events } = parse([': keep-alive\n', 'data: one\ndata:two\ndata:  three\n\n'])
    expect(events).toEqual([{ event: 'message', data: 'one\ntwo\n three', id: null }])
  })

  test('line ends CRLF, CR and LF, even when a CRLF is split across chunks', () => {
    const { events } = parse(['event: unread\r', '\ndata: {"count":2}\r\n\r', '\n', 'data: x\r\rdata: y\n\n'])
    expect(events.map(e => [e.event, e.data])).toEqual([
      ['unread', '{"count":2}'],
      ['message', 'x'],
      ['message', 'y'],
    ])
  })

  test('retry: a number is passed on; anything else is ignored; an event with no data is not sent', () => {
    const { events, retries } = parse(['retry: 5000\n\n', 'retry: soon\n\n', 'event: resync\n\n'])
    expect(retries).toEqual([5000])
    expect(events).toEqual([])
  })

  test('an unfinished event at the end is not sent', () => {
    const { events } = parse(['data: half'])
    expect(events).toEqual([])
  })
})

describe('readSse', () => {
  test('reads a body to its end, across multi-byte characters split between chunks', async () => {
    const bytes = new TextEncoder().encode('event: notification\ndata: {"title":"Café ✓"}\n\n')
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 40))
        controller.enqueue(bytes.slice(40))
        controller.close()
      },
    })
    const events: SseEvent[] = []
    await readSse(body, { onEvent: e => events.push(e) })
    expect(events).toEqual([{ event: 'notification', data: '{"title":"Café ✓"}', id: null }])
  })

  test('an abort ends the read', async () => {
    const body = new ReadableStream<Uint8Array>({ start() {} })
    const controller = new AbortController()
    const reading = readSse(body, { onEvent: () => undefined }, controller.signal)
    controller.abort()
    await reading
  })
})
