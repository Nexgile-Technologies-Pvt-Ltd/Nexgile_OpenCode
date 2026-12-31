/** The line to a program in a machine of E2B, in pieces of every size, and as it can break. */
import { describe, expect, test } from 'bun:test'
import { E2bApi, type MachineSaid } from '../e2b/api.ts'

const frame = (message: object, flags = 0): Buffer => {
  const text = Buffer.from(JSON.stringify(message))
  const head = Buffer.alloc(5)
  head[0] = flags
  head.writeUInt32BE(text.byteLength, 1)
  return Buffer.concat([head, text])
}
const data = (text: string, of = 'stdout') => frame({ event: { data: { [of]: Buffer.from(text).toString('base64') } } })
const START = frame({ event: { start: { pid: 7 } } })
const END = Buffer.concat([frame({ event: { end: { exited: true, status: 'exit status 0' } } }), frame({}, 2)])

async function heard(bytes: Buffer, size: number, breaks = false): Promise<{ said: string[]; error: string | null }> {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.byteLength; at += size) controller.enqueue(new Uint8Array(bytes.subarray(at, at + size)))
      if (breaks) controller.error(new Error('ECONNRESET'))
      else controller.close()
    },
  })
  const api = new E2bApi({ address: 'https://api.e2b.app', key: async () => 'k', fetch: async () => new Response(body) })
  const said: string[] = []
  const word = (one: MachineSaid) => (one.is === 'ended' ? `ended ${one.code}` : `${one.is} ${Buffer.from(one.bytes).toString()}`)
  try {
    const { said: all } = await api.start({ id: 'i1', token: 't' }, { command: 'x', args: [] }, new AbortController().signal)
    for await (const one of all) said.push(word(one))
    return { said, error: null }
  } catch (error) {
    return { said, error: (error as Error).message }
  }
}

describe('the line to a program', () => {
  const whole = Buffer.concat([START, data('one'), frame({ event: { keepalive: {} } }), data('ü'.repeat(5000)), data('bad', 'stderr'), END])
  for (const size of [1, 3, 5, 6, 64, 4096, 1e6]) test(`in pieces of ${size} bytes is the same`, async () => {
    expect(await heard(whole, size)).toEqual({ said: ['out one', `out ${'ü'.repeat(5000)}`, 'err bad', 'ended 0'], error: null })
  })

  test('says with which number the program ended', async () => {
    expect((await heard(Buffer.concat([START, frame({ event: { end: { exitCode: 137, exited: false, status: 'signal: killed' } } }), frame({}, 2)]), 64)).said).toEqual(['ended 137'])
  })

  test('that breaks, ends without a last word or holds something else says so, and what came before was heard', async () => {
    expect(await heard(Buffer.concat([START, data('one')]), 64)).toEqual({ said: ['out one'], error: 'The line to the machine at E2B broke.' })
    expect((await heard(Buffer.concat([START, data('one'), data('two').subarray(0, 9)]), 64)).error).toBe('The line to the machine at E2B broke.')
    expect((await heard(START, 64, true)).error).not.toBeNull()
    expect((await heard(Buffer.concat([START, frame({ error: { code: 'unavailable', message: 'secret words' } }, 2)]), 64)).error).toBe('E2B broke off the program in the machine.')
    const large = Buffer.alloc(5)
    large.writeUInt32BE(100_000_000, 1)
    expect((await heard(Buffer.concat([START, large]), 64)).error).not.toBeNull()
  })

  test('of a program that did not begin is no line', async () => {
    expect((await heard(frame({ error: { code: 'invalid_argument', message: 'fork/exec' } }, 2), 64)).error).toBe('The program of the box does not begin in this machine of E2B. Make the template with "nexgile-agent-runtime boxes template".')
    expect((await heard(data('one'), 64)).error).toBe('The answer of E2B is not as its interface describes it.')
    expect((await heard(Buffer.alloc(0), 64)).error).toBe('The line to the machine at E2B broke.')
  })
})
