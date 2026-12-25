import { describe, expect, test } from 'bun:test'
import { type ActionRequest, approvalSignal, type Json, type StepOptions } from '../../contracts/index.ts'
import { failedCases, gate, gatewayCases, gatewayTests, MemoryEngine, MemoryGateway, memoryGatewayRig, SystemSays } from '../index.ts'

describe('MemoryGateway', () => gatewayTests(memoryGatewayRig()))

describe('the tests of the gateways find a gateway that', () => {
  test('forgets what it did', async () => {
    let count = 0
    class Forgets extends MemoryGateway {
      override act(request: ActionRequest, signal?: AbortSignal) {
        // Each request is another case to it, and with it another key
        return super.act({ ...request, input: { ...request.input, ...('number' in request.input ? { number: `${String(request.input.number)}#${++count}` } : {}) } }, signal)
      }
    }
    const failed = await failedCases(gatewayCases, memoryGatewayRig(Forgets))
    expect(failed).toContain('the same request again gives the first result and does nothing, also after a restart and from another run')
    expect(failed).toContain('the same request ten times at the same moment happens once, and nobody gets another result')
    expect(failed).toContain('without a clear answer it is unknown, stays so, and is never sent again')
  })

  test('does not ask anybody', async () => {
    class Alone extends MemoryGateway {
      override async act(request: ActionRequest, signal?: AbortSignal) {
        const result = await super.act(request, signal)
        if (result.kind !== 'waiting') return result
        this.decide(result.approvalId, 'given')
        return super.act({ ...request, approvalId: result.approvalId }, signal)
      }
    }
    const failed = await failedCases(gatewayCases, memoryGatewayRig(Alone))
    expect(failed).toContain('an action that needs a person waits; asked again it is the same approval; after the yes it happens once')
    expect(failed).toContain('after a no it is refused, and nothing happens')
  })

  test('gives up at a cancel although the call has left', async () => {
    class Impatient extends MemoryGateway {
      override act(request: ActionRequest, signal?: AbortSignal) {
        const canceled = new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
        return Promise.race([super.act(request, signal), canceled])
      }
    }
    expect(await failedCases(gatewayCases, memoryGatewayRig(Impatient))).toEqual(['a cancel after the call: the call is not cut off, its result is kept, and then it rejects'])
  })
})

const once: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 0, retryOn: 'never' }
const request = (input: Record<string, Json>, more: Partial<ActionRequest> = {}): ActionRequest => ({
  scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'd' },
  requestKey: 'book/1',
  tool: { kind: 'action', id: 'book' },
  input,
  agentId: null,
  forPerson: null,
  observationIds: [],
  ...more,
})

test('a run that is stopped while the system books goes on, waits for a person, and books once', async () => {
  const slow = gate()
  const gateway = new MemoryGateway({
    actions: {
      book: { run: async () => (await slow.opened, { ok: true }) },
      pay: { run: () => 'paid', needsApproval: () => true },
    },
  })
  const engine = new MemoryEngine()
  engine.register('main', async ctx => {
    const booked = await ctx.step('book', async () => (await gateway.act(request({ number: 1 }))) as unknown as Json, once)
    const pay = request({ number: 1 }, { requestKey: 'pay/1', tool: { kind: 'action', id: 'pay' } })
    const asked = (await ctx.step('ask', async () => (await gateway.act(pay)) as unknown as Json, once)) as { approvalId: string }
    await ctx.waitFor(approvalSignal(asked.approvalId), {})
    const paid = await ctx.step('pay', async () => (await gateway.act({ ...pay, approvalId: asked.approvalId })) as unknown as Json, once)
    return [booked, paid]
  })
  await engine.start({ runId: 'run-1', program: 'main', input: null })
  while (gateway.calls.length === 0) await new Promise(resolve => setImmediate(resolve))
  const next = engine.restart()
  slow.open()
  await next.quiet()
  expect(await next.status('run-1')).toBe('waiting')
  const { approvalId } = gateway.approvals[0]!
  gateway.decide(approvalId, 'given')
  await next.signal({ runId: 'run-1', name: approvalSignal(approvalId), signalId: approvalId, value: 'given' })
  expect((await next.over('run-1')).output).toEqual([
    { kind: 'done', output: { ok: true }, receipt: 'attempt-1' },
    { kind: 'done', output: 'paid', receipt: 'attempt-2' },
  ])
  expect(gateway.calls.map(({ id }) => id)).toEqual(['book', 'pay'])
})

test('a made-up system that breaks, or gives no JSON, leaves an unknown attempt that says why', async () => {
  const gateway = new MemoryGateway({
    actions: { book: { run: input => (input.odd ? (new Date(0) as unknown as Json) : Promise.reject(new Error('a mistake in the test'))) } },
    reads: { look: { run: () => Promise.reject(new SystemSays('refused', 'not_there', 'There is no such invoice.')) } },
  })
  for (const [at, [input, message]] of ([[{ odd: true }, 'no JSON'], [{ odd: false }, 'a mistake in the test']] as const).entries()) {
    const result = await gateway.act(request(input))
    expect(result.kind).toBe('unknown')
    expect((await gateway.ledger.get('finance', `attempt-${at + 1}`))!.problem!.message).toContain(message)
  }
  expect(await gateway.act(request({}, { tool: { kind: 'read', id: 'look' } }))).toEqual({ kind: 'refused', code: 'not_there', message: 'There is no such invoice.' })
  expect(await gateway.act(request({}, { tool: { kind: 'read', id: 'toString' } }))).toMatchObject({ kind: 'refused', code: 'not_named' })
  // Without a key, the whole input is the key; without an input, the case is
  expect((await gateway.act(request({}))).kind).toBe('unknown')
})
