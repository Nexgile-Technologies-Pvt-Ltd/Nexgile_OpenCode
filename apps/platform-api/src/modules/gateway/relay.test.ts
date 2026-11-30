import { describe, expect, test } from 'bun:test'
import { USER_DIALOG_TIMEOUT_MS } from '@nexgile/shared/protocol'
import type { ChannelTable } from './channel-policy.ts'
import { LATE_ANSWER_MS, MAX_PENDING, REFUSALS_PER_MINUTE, Relay } from './relay.ts'

const TABLE: ChannelTable = {
  'sessions:list': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: '' },
  'sessions:sendMessage': { host: 'runner', status: 'available', minRole: 'editor', kind: 'invoke', note: '' },
  'update:check': { host: 'none', status: 'available', kind: 'invoke', note: '' },
  'svc:export': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: '' },
}
const CAPS = ['client:openExternal', 'client:openPath', 'client:confirmDialog']

function relay(role: 'viewer' | 'editor' | 'owner' = 'editor') {
  let t = 1_000_000
  const r = new Relay({ role, capabilities: CAPS, table: TABLE, now: () => t })
  return { r, advance: (ms: number) => (t += ms) }
}
const req = (id: string, channel: string, args: unknown[] = []) => JSON.stringify({ id, type: 'request', channel, args })
const fromRunnerRequest = (id: string, channel: string) => JSON.stringify({ id, type: 'request', channel, args: ['x'], serverId: 's' })

describe('browser to runner', () => {
  test('a request the policy allows is forwarded', () => {
    expect(relay().r.fromBrowser(req('1', 'sessions:list'))).toEqual({ act: 'forward', type: 'request' })
  })

  test("refused channels are answered to the browser as a response with error, with the policy's code", () => {
    const { r } = relay('viewer')
    const cases = [
      ['sessions:sendMessage', 'FORBIDDEN_ROLE'],
      ['update:check', 'NOT_OFFERED_IN_CLOUD'],
      ['svc:export', 'NOT_OFFERED_IN_CLOUD'],
      ['made:up', 'CHANNEL_NOT_FOUND'],
    ] as const
    for (const [channel, code] of cases) {
      const v = r.fromBrowser(req(`id-${channel}`, channel))
      expect(v).toMatchObject({ act: 'refuse', code })
      if (v.act !== 'refuse') throw new Error('expected a refusal')
      expect(JSON.parse(v.reply)).toEqual({ id: `id-${channel}`, type: 'response', channel, error: { code, message: expect.any(String) } })
    }
  })

  test('the 20th refusal within a minute closes 4104; refusals older than a minute do not count', () => {
    const { r, advance } = relay()
    for (let i = 1; i < REFUSALS_PER_MINUTE; i++) expect(r.fromBrowser(req(`a${i}`, 'update:check')).act).toBe('refuse')
    advance(60_001)
    for (let i = 1; i < REFUSALS_PER_MINUTE; i++) expect(r.fromBrowser(req(`b${i}`, 'update:check')).act).toBe('refuse')
    expect(r.fromBrowser(req('b20', 'update:check'))).toEqual({ act: 'close', code: 4104, reason: 'too_many_refusals' })
  })

  test('a request without a string id or channel closes 4104', () => {
    expect(relay().r.fromBrowser(JSON.stringify({ type: 'request', channel: 'sessions:list' }))).toMatchObject({ act: 'close', code: 4104, reason: 'bad_request' })
    expect(relay().r.fromBrowser(JSON.stringify({ id: '1', type: 'request', channel: 5 }))).toMatchObject({ act: 'close', reason: 'bad_request' })
  })

  test('a response with an id the runner never asked for closes 4104 (forged response id)', () => {
    expect(relay().r.fromBrowser(JSON.stringify({ id: 'forged', type: 'response', result: 1 }))).toEqual({ act: 'close', code: 4104, reason: 'unknown_response_id' })
    expect(relay().r.fromBrowser(JSON.stringify({ id: 'forged', type: 'error', error: { code: 'HANDLER_ERROR', message: 'x' } }))).toMatchObject({ act: 'close', code: 4104 })
    expect(relay().r.fromBrowser(JSON.stringify({ type: 'response' }))).toMatchObject({ act: 'close', code: 4104 })
  })

  test('the answer to a pending server-to-client request is forwarded once; a second answer closes 4104', () => {
    const { r } = relay()
    expect(r.fromRunner(fromRunnerRequest('s1', 'client:openExternal'))).toEqual({ act: 'forward', type: 'request' })
    expect(r.pendingCount).toBe(1)
    expect(r.fromBrowser(JSON.stringify({ id: 's1', type: 'response', channel: 'client:openExternal', result: null }))).toEqual({ act: 'forward', type: 'response' })
    expect(r.pendingCount).toBe(0)
    expect(r.fromBrowser(JSON.stringify({ id: 's1', type: 'response', result: null }))).toMatchObject({ act: 'close', code: 4104 })
  })

  test('an error envelope can answer a pending request too', () => {
    const { r } = relay()
    r.fromRunner(fromRunnerRequest('s2', 'client:openPath'))
    expect(r.fromBrowser(JSON.stringify({ id: 's2', type: 'error', error: { code: 'HANDLER_ERROR', message: 'no' } }))).toEqual({ act: 'forward', type: 'error' })
  })

  test("after the runner's 30 s timeout an answer is dropped for a minute, then it is forged", () => {
    const { r, advance } = relay()
    r.fromRunner(fromRunnerRequest('late', 'client:openExternal'))
    r.fromRunner(fromRunnerRequest('later', 'client:openExternal'))
    advance(30_001)
    expect(r.fromBrowser(JSON.stringify({ id: 'late', type: 'response', result: null }))).toEqual({ act: 'drop', reason: 'late_answer' })
    advance(LATE_ANSWER_MS)
    expect(r.fromBrowser(JSON.stringify({ id: 'later', type: 'response', result: null }))).toMatchObject({ act: 'close', code: 4104 })
  })

  test('a dialog waits for the person (USER_DIALOG_TIMEOUT_MS), not 30 s', () => {
    const { r, advance } = relay()
    r.fromRunner(fromRunnerRequest('d1', 'client:confirmDialog'))
    advance(10 * 60_000)
    expect(r.fromBrowser(JSON.stringify({ id: 'd1', type: 'response', result: { response: 0 } }))).toEqual({ act: 'forward', type: 'response' })
    r.fromRunner(fromRunnerRequest('d2', 'client:confirmDialog'))
    advance(USER_DIALOG_TIMEOUT_MS + 1)
    expect(r.fromBrowser(JSON.stringify({ id: 'd2', type: 'response', result: {} }))).toEqual({ act: 'drop', reason: 'late_answer' })
  })

  test('sequence_ack is forwarded', () => {
    expect(relay().r.fromBrowser(JSON.stringify({ id: 'a', type: 'sequence_ack', lastSeq: 9 }))).toEqual({ act: 'forward', type: 'sequence_ack' })
  })

  test('a second handshake, an unknown type, a type the browser never sends and non-JSON close 4104', () => {
    const { r } = relay()
    expect(r.fromBrowser(JSON.stringify({ type: 'handshake', protocolVersion: '1.0' }))).toEqual({ act: 'close', code: 4104, reason: 'handshake_twice' })
    for (const type of ['handshake_ack', 'event', 'subscribe', undefined, 7]) expect(r.fromBrowser(JSON.stringify({ id: 'x', type }))).toEqual({ act: 'close', code: 4104, reason: 'unknown_type' })
    expect(r.fromBrowser('{not json')).toEqual({ act: 'close', code: 4104, reason: 'not_json' })
    expect(r.fromBrowser('[]')).toEqual({ act: 'close', code: 4104, reason: 'not_json' })
  })
})

describe('runner to browser', () => {
  test('response, event and error are forwarded', () => {
    const { r } = relay()
    for (const type of ['response', 'event', 'error'] as const) expect(r.fromRunner(JSON.stringify({ id: 'x', type, channel: 'c' }))).toEqual({ act: 'forward', type })
  })

  test('a later handshake_ack and unexpected types are dropped; non-JSON closes 4103', () => {
    const { r } = relay()
    expect(r.fromRunner(JSON.stringify({ type: 'handshake_ack' }))).toEqual({ act: 'drop', reason: 'handshake_ack_again' })
    expect(r.fromRunner(JSON.stringify({ type: 'sequence_ack' }))).toEqual({ act: 'drop', reason: 'unexpected_type' })
    expect(r.fromRunner('garbage')).toEqual({ act: 'close', code: 4103, reason: 'runner_not_json' })
  })

  test('client:browser:invoke (not a web capability) is answered to the runner with CAPABILITY_UNAVAILABLE', () => {
    const { r } = relay()
    const v = r.fromRunner(fromRunnerRequest('b1', 'client:browser:invoke'))
    expect(v.act).toBe('answer_runner')
    if (v.act !== 'answer_runner') throw new Error('expected an answer')
    expect(JSON.parse(v.reply)).toEqual({ id: 'b1', type: 'response', channel: 'client:browser:invoke', error: { code: 'CAPABILITY_UNAVAILABLE', message: expect.any(String) } })
    expect(r.pendingCount).toBe(0)
    // and the browser cannot answer it
    expect(r.fromBrowser(JSON.stringify({ id: 'b1', type: 'response', result: 1 }))).toMatchObject({ act: 'close', code: 4104 })
  })

  test('a capability the tab did not advertise is refused the same way; a request without id or channel too', () => {
    const { r } = relay()
    expect(r.fromRunner(fromRunnerRequest('n1', 'client:showItemInFolder')).act).toBe('answer_runner')
    expect(r.fromRunner(JSON.stringify({ type: 'request', channel: 'client:openPath' })).act).toBe('answer_runner')
    expect(r.fromRunner(JSON.stringify({ id: 'n2', type: 'request' })).act).toBe('answer_runner')
  })

  test('client:openExternal and client:openPath reach the browser', () => {
    const { r } = relay()
    expect(r.fromRunner(fromRunnerRequest('o1', 'client:openExternal'))).toEqual({ act: 'forward', type: 'request' })
    expect(r.fromRunner(fromRunnerRequest('o2', 'client:openPath'))).toEqual({ act: 'forward', type: 'request' })
  })

  test(`at most ${MAX_PENDING} pending requests: the oldest gives way and its answer is dropped as late`, () => {
    const { r } = relay()
    for (let i = 0; i <= MAX_PENDING; i++) r.fromRunner(fromRunnerRequest(`p${i}`, 'client:openExternal'))
    expect(r.pendingCount).toBe(MAX_PENDING)
    expect(r.fromBrowser(JSON.stringify({ id: 'p0', type: 'response', result: null }))).toEqual({ act: 'drop', reason: 'late_answer' })
    expect(r.fromBrowser(JSON.stringify({ id: `p${MAX_PENDING}`, type: 'response', result: null }))).toEqual({ act: 'forward', type: 'response' })
  })
})
