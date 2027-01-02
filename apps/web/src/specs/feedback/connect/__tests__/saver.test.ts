/**
 * The senders of the page Connect and the changes on their way (BTN-3): nothing that a person did is lost or sent twice, also with slow
 * answers, a second tab, and a press on the same button before the first one was answered.
 */
import { describe, expect, jest, test } from 'bun:test'
import type { FeedbackSender, FeedbackTest } from '@nexgile/platform-client'
import { PLAIN_LOOK } from '@nexgile/platform-client'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { ORG_ID, PROJECT_ID } from '../../../__tests__/fixtures'
import { uuid } from '../../__tests__/fixtures'
import type { Draft } from '../model'
import { SendersStore } from '../saver'
import { refused, sender, SENDER_ID, sentTest } from './fixtures'

interface Call {
  id: string
  input: { params: Record<string, string>; body?: unknown }
  options: { idempotencyKey?: string } | undefined
  answer(value: unknown): Promise<void>
  refuse(error: unknown): Promise<void>
}
const settled = () => new Promise<void>((done) => setTimeout(done, 0))

/** A server that answers when the test says so. `onUnheard`: for what is refused when the page is not open any more. */
function server(onUnheard?: ConstructorParameters<typeof SendersStore>[2]) {
  const calls: Call[] = []
  const client = {
    call: (id: string, input: Call['input'], options?: Call['options']) =>
      new Promise((resolve, reject) => {
        calls.push({ id, input, options, answer: (value) => (resolve(value), settled()), refuse: (error) => (reject(error), settled()) })
      }),
  } as unknown as Pick<SpecsClient, 'call'>
  const store = new SendersStore(client, { orgId: ORG_ID, projectId: PROJECT_ID }, onUnheard)
  const of = (id: string) => calls.filter((call) => call.id === id)
  const updates = () => of('specs.feedbackSenders.update')
  const creates = () => of('specs.feedbackSenders.create')
  const read = async (senders: FeedbackSender[], tests: FeedbackTest[] = []) => {
    void store.refresh()
    await of('specs.feedbackSenders.list').at(-1)!.answer({ senders })
    await of('specs.feedbackSenders.tests').at(-1)!.answer({ tests })
  }
  return { store, of, updates, creates, read, state: () => store.snapshot(), now: () => store.snapshot().senders![0]! }
}
const look = (o: Partial<FeedbackSender['look']>) => ({ ...PLAIN_LOOK, ...o })
/** The server's answer to a change: the sender with it. */
const saved = (call: Call, o: Partial<FeedbackSender> = {}) => {
  const { look: changed, was: _was, ...rest } = call.input.body as Draft & { was?: unknown }
  return call.answer({ sender: sender({ ...rest, ...o, look: { ...look(changed ?? {}), ...o.look } }) })
}

describe('a change', () => {
  test('shows at once and is saved behind it', async () => {
    const s = server()
    await s.read([sender()])
    s.store.change(SENDER_ID, { look: { color: '#0f62fe' } })
    expect([s.now().look.color, s.state().saving]).toEqual(['#0f62fe', 'saving'])
    expect(s.updates()[0]!.input).toMatchObject({ params: { orgId: ORG_ID, senderId: SENDER_ID }, body: { look: { color: '#0f62fe' } } })
    await saved(s.updates()[0]!)
    expect([s.now().look.color, s.state().saving, s.updates().length]).toEqual(['#0f62fe', 'saved', 1])
  })

  test('during a slow answer waits for it, and what was changed meanwhile goes in one request after it', async () => {
    const s = server()
    await s.read([sender()])
    s.store.change(SENDER_ID, { look: { color: '#111111' } })
    s.store.change(SENDER_ID, { look: { color: '#222222' } })
    s.store.change(SENDER_ID, { look: { label: 'Tell us' }, enabled: false })
    expect(s.updates()).toHaveLength(1)
    await saved(s.updates()[0]!)
    // the answer of the first one does not put the old colour back
    expect(s.now()).toMatchObject({ enabled: false, look: { color: '#222222', label: 'Tell us' } })
    expect(s.updates().map(({ input }) => input.body)).toEqual([{ look: { color: '#111111' } }, { look: { color: '#222222', label: 'Tell us' }, enabled: false }])
    await saved(s.updates()[1]!)
    expect([s.updates().length, s.state().saving]).toEqual([2, 'saved'])
  })

  test('back to what is saved is no request; back while the first one is under way is one', async () => {
    const s = server()
    await s.read([sender({ look: look({ color: '#111111' }) })])
    s.store.change(SENDER_ID, { look: { color: '#111111' }, name: 'Storefront checkout', addresses: ['https://shop.example'] })
    expect(s.updates()).toHaveLength(0)
    s.store.change(SENDER_ID, { look: { color: '#222222' } })
    s.store.change(SENDER_ID, { look: { color: '#111111' } })
    await saved(s.updates()[0]!)
    expect(s.updates()[1]!.input.body).toEqual({ look: { color: '#111111' } })
  })

  test('that is refused when nobody looks at the page any more is told elsewhere, and is sent again from there', async () => {
    const unheard: string[] = []
    const s = server(({ name }, { key }) => unheard.push(`${name}: ${key}`))
    await s.read([sender()])
    const leave = s.store.subscribe(() => {})
    s.store.change(SENDER_ID, { look: { label: 'Tell us' } })
    await s.updates()[0]!.refuse(refused('unavailable'))
    expect([unheard, s.state().problem?.key]).toEqual([[], 'specs.project.errors.unavailable'])
    void s.store.save()
    leave()
    await s.updates()[1]!.refuse(refused('unavailable'))
    expect(unheard).toEqual(['Storefront checkout: specs.project.errors.unavailable'])
    void s.store.save()
    expect(s.updates()[2]!.input.body).toEqual({ look: { label: 'Tell us' } })
    await saved(s.updates()[2]!)
    // and a name that somebody else took meanwhile, with what goes on behind it
    s.store.change(SENDER_ID, { name: 'Shop' })
    await s.updates()[3]!.refuse(refused('name_taken'))
    expect(unheard.slice(1)).toEqual(['Storefront checkout: specs.feedback.connect.problem.nameTaken'])
  })

  test('that is typed goes when the field is left, or after a pause, and once', async () => {
    jest.useFakeTimers()
    try {
      const s = server()
      s.store.put(sender())
      for (const label of ['T', 'Te', 'Tell us']) {
        s.store.change(SENDER_ID, { look: { label } }, false)
        jest.advanceTimersByTime(1_000)
      }
      expect([s.now().look.label, s.updates().length]).toEqual(['Tell us', 0])
      jest.advanceTimersByTime(500)
      expect(s.updates().map(({ input }) => input.body)).toEqual([{ look: { label: 'Tell us' } }])
      // the field is left afterwards with the same words
      s.store.change(SENDER_ID, { look: { label: 'Tell us' } })
      expect(s.updates()).toHaveLength(1)
    } finally {
      jest.useRealTimers()
    }
  })

  test('that was refused stays on the page, and goes again or is taken back', async () => {
    const s = server()
    await s.read([sender()])
    s.store.change(SENDER_ID, { look: { color: '#0f62fe' } })
    await s.updates()[0]!.refuse(new TypeError('Failed to fetch'))
    expect([s.now().look.color, s.state().saving, s.state().problem?.senderId]).toEqual(['#0f62fe', null, SENDER_ID])
    void s.store.save()
    expect(s.updates()[1]!.input.body).toEqual({ look: { color: '#0f62fe' } })
    await s.updates()[1]!.refuse(refused('internal'))
    s.store.forget(SENDER_ID)
    expect([s.now().look.color, s.state().problem]).toEqual([null, null])
    void s.store.save()
    expect(s.updates()).toHaveLength(2)
  })

  test('of a name that another application has: the name is not saved, everything else is', async () => {
    const s = server()
    await s.read([sender()])
    s.store.change(SENDER_ID, { name: 'Shop', enabled: false })
    await s.updates()[0]!.refuse(refused('name_taken'))
    expect(s.state().takenName).toEqual({ senderId: SENDER_ID, name: 'Shop' })
    expect(s.now()).toMatchObject({ name: 'Storefront checkout', enabled: false })
    expect(s.updates()[1]!.input.body).toEqual({ enabled: false })
    await saved(s.updates()[1]!)
    expect([s.state().takenName?.name, s.state().problem]).toEqual(['Shop', null])
    s.store.change(SENDER_ID, { name: 'Shop 2' })
    expect(s.state().takenName).toBeNull()
  })

  test('of an application that somebody removed is forgotten, and the page reads what there is', async () => {
    const s = server()
    await s.read([sender()])
    s.store.change(SENDER_ID, { enabled: false })
    await s.updates()[0]!.refuse(refused('not_found'))
    await s.of('specs.feedbackSenders.list')[1]!.answer({ senders: [] })
    await s.of('specs.feedbackSenders.tests')[1]!.answer({ tests: [] })
    expect([s.state().senders, s.state().problem?.gone]).toEqual([[], true])
    void s.store.save()
    expect(s.updates()).toHaveLength(1)
  })
})

describe('two people change the same application', () => {
  const changedMeanwhile = (name: string) => refused('conflict', { reason: 'changed_meanwhile', now: { name } })
  const body = (call: Call) => call.input.body as { name?: string; addresses?: string[]; was?: { name?: string; addresses?: string[] } }

  test('a change says what this person saw of the name and the addresses, and of nothing else', async () => {
    const s = server()
    await s.read([sender({ name: 'Shop', addresses: ['https://a.test'] })])
    s.store.change(SENDER_ID, { look: { color: '#0f62fe' } })
    expect(body(s.updates()[0]!).was).toBeUndefined()
    await saved(s.updates()[0]!, { name: 'Shop', addresses: ['https://a.test'] })
    s.store.change(SENDER_ID, { name: 'Shop 2' })
    expect(body(s.updates()[1]!).was).toEqual({ name: 'Shop' })
    await saved(s.updates()[1]!, { addresses: ['https://a.test'] })
    s.store.change(SENDER_ID, { addresses: ['https://a.test', 'https://b.test'] })
    expect(body(s.updates()[2]!).was).toEqual({ addresses: ['https://a.test'] })
  })
  test('what the page reads while a name is typed is not what the person saw', async () => {
    const s = server()
    await s.read([sender({ name: 'Shop' })])
    s.store.change(SENDER_ID, { name: 'My shop' }, false)
    await s.read([sender({ name: 'Their shop' })])
    s.store.change(SENDER_ID, { name: 'My shops' }, false)
    void s.store.save()
    expect(body(s.updates()[0]!)).toMatchObject({ name: 'My shops', was: { name: 'Shop' } })
  })
  test('a name that is sent when its field is left says what stood there when the person began to type', async () => {
    const s = server()
    await s.read([sender({ name: 'Their shop' })])
    s.store.change(SENDER_ID, { name: 'My shop' }, true, 'Shop')
    expect(body(s.updates()[0]!)).toMatchObject({ name: 'My shop', was: { name: 'Shop' } })
    await s.updates()[0]!.refuse(changedMeanwhile('Their shop'))
    // the page has said it: whoever types on and leaves the field knows
    s.store.change(SENDER_ID, { name: 'My shops' }, true, 'My shop')
    expect(body(s.updates()[1]!)).toMatchObject({ name: 'My shops', was: { name: 'Their shop' } })
  })
  test('the name that somebody else gave it is said, what was typed stays, and sent again it is replaced', async () => {
    const s = server()
    await s.read([sender({ name: 'Shop' })])
    s.store.change(SENDER_ID, { name: 'My shop' })
    await s.updates()[0]!.refuse(changedMeanwhile('Their shop'))
    expect(s.state().problem).toMatchObject({ senderId: SENDER_ID, key: 'specs.meanwhile.changedTo', values: { now: 'Their shop' } })
    expect(s.now().name).toBe('My shop')
    // the page reads what there is, for whoever takes their own back
    expect(s.of('specs.feedbackSenders.list')).toHaveLength(2)
    void s.store.save()
    expect(body(s.updates()[1]!)).toMatchObject({ name: 'My shop', was: { name: 'Their shop' } })
  })
  test('an address that was added during a slow answer goes on from the list that was just sent', async () => {
    const s = server()
    await s.read([sender({ addresses: ['https://a.test'] })])
    s.store.change(SENDER_ID, { addresses: ['https://a.test', 'https://b.test'] })
    s.store.change(SENDER_ID, { addresses: ['https://a.test', 'https://b.test', 'https://c.test'] })
    // somebody else has added one too, and the answer has it
    await saved(s.updates()[0]!, { addresses: ['https://a.test', 'https://theirs.test', 'https://b.test'] })
    expect(body(s.updates()[1]!).was).toEqual({ addresses: ['https://a.test', 'https://b.test'] })
    await saved(s.updates()[1]!, { addresses: ['https://a.test', 'https://theirs.test', 'https://b.test', 'https://c.test'] })
    // and the next one from what the page shows
    s.store.change(SENDER_ID, { addresses: ['https://a.test'] })
    expect(body(s.updates()[2]!).was).toEqual({ addresses: ['https://a.test', 'https://theirs.test', 'https://b.test', 'https://c.test'] })
  })
  test('taken back and changed once more: it is what the page shows by then', async () => {
    const s = server()
    await s.read([sender({ name: 'Shop' })])
    s.store.change(SENDER_ID, { name: 'My shop' })
    await s.updates()[0]!.refuse(changedMeanwhile('Their shop'))
    s.store.forget(SENDER_ID)
    await s.read([sender({ name: 'Their new shop' })])
    s.store.change(SENDER_ID, { name: 'My shop' })
    expect(body(s.updates()[1]!).was).toEqual({ name: 'Their new shop' })
  })
})

describe('news', () => {
  test('that were asked for before a change do not put the older state over it', async () => {
    const s = server()
    await s.read([sender()])
    void s.store.refresh()
    s.store.change(SENDER_ID, { enabled: false })
    await saved(s.updates()[0]!)
    await s.of('specs.feedbackSenders.list')[1]!.answer({ senders: [sender()] })
    await s.of('specs.feedbackSenders.tests')[1]!.answer({ tests: [sentTest()] })
    expect([s.now().enabled, s.state().tests.length]).toEqual([false, 1])
    // the next one is taken again
    await s.read([sender({ enabled: false, lastHeardAt: '2027-01-14T12:00:00.000Z' })])
    expect(s.now().lastHeardAt).toBe('2027-01-14T12:00:00.000Z')
  })
  test('what is typed and not saved stays over them', async () => {
    const s = server()
    await s.read([sender()])
    s.store.change(SENDER_ID, { name: 'New na' }, false)
    await s.read([sender({ name: 'Of somebody else', lastHeardAt: '2027-01-14T12:00:00.000Z' })])
    expect(s.now()).toMatchObject({ name: 'New na', lastHeardAt: '2027-01-14T12:00:00.000Z' })
    s.store.forget(SENDER_ID)
  })
  test('a slow answer is waited for, and one that fails says that this may be old', async () => {
    const s = server()
    void s.store.refresh()
    void s.store.refresh()
    expect(s.of('specs.feedbackSenders.list')).toHaveLength(1)
    await s.of('specs.feedbackSenders.list')[0]!.refuse(new TypeError('Failed to fetch'))
    expect([s.state().senders, s.state().loadProblem !== null, s.state().isOld]).toEqual([null, true, false])
    await s.read([sender()])
    expect([s.state().loadProblem, s.state().isOld]).toEqual([null, false])
    void s.store.refresh()
    await s.of('specs.feedbackSenders.list').at(-1)!.refuse(new TypeError('Failed to fetch'))
    expect([s.state().isOld, s.state().senders?.length]).toEqual([true, 1])
  })
})

describe('the first press that needs a key', () => {
  test('makes one application, however often and wherever it is pressed', async () => {
    const s = server()
    await s.read([])
    const presses = [s.store.ensure('Shop', []), s.store.ensure('Shop', []), s.store.ensure('Shop', ['https://shop.example'])]
    expect(s.creates()).toHaveLength(1)
    await s.creates()[0]!.answer({ sender: sender() })
    expect((await Promise.all(presses)).map(({ id }) => id)).toEqual([SENDER_ID, SENDER_ID, SENDER_ID])
    expect((await s.store.ensure('Shop', [])).id).toBe(SENDER_ID)
    expect(s.creates()).toHaveLength(1)
  })
  test('after a lost answer it is the same request, and for other words another one', async () => {
    const s = server()
    await s.read([])
    const first = s.store.ensure('Shop', []).catch(() => 'lost')
    await s.creates()[0]!.refuse(new TypeError('Failed to fetch'))
    expect(await first).toBe('lost')
    void s.store.ensure('Shop', []).catch(() => {})
    await s.creates()[1]!.refuse(new TypeError('Failed to fetch'))
    void s.store.ensure('Shop', ['https://shop.example']).catch(() => {})
    const keys = s.creates().map(({ options }) => options?.idempotencyKey)
    expect(keys[0]).toBeTruthy()
    expect([keys[1] === keys[0], keys[2] === keys[0]]).toEqual([true, false])
  })
  test('in two tabs: the application of the faster one is taken, with the address that was typed here', async () => {
    const s = server()
    await s.read([])
    const mine = s.store.ensure('Shop', ['https://staging.shop.example'])
    await s.creates()[0]!.refuse(refused('name_taken'))
    await s.of('specs.feedbackSenders.list').at(-1)!.answer({ senders: [sender()] })
    expect(await mine).toMatchObject({ id: SENDER_ID, addresses: ['https://shop.example', 'https://staging.shop.example'] })
    expect(s.updates()[0]!.input.body).toEqual({ addresses: ['https://shop.example', 'https://staging.shop.example'], was: { addresses: ['https://shop.example'] } })
  })
  test('that is refused for another reason says so', async () => {
    const s = server()
    await s.read([])
    const press = s.store.ensure('Shop', []).catch((error: { code: string }) => error.code)
    await s.creates()[0]!.refuse(refused('feature_disabled'))
    expect(await press).toBe('feature_disabled')
    expect(s.of('specs.feedbackSenders.list')).toHaveLength(1)
  })
})

test('an application that is removed is gone with what was not saved of it', async () => {
  const s = server()
  const other = sender({ id: uuid('a5e4', 2), name: 'Staging' })
  await s.read([sender(), other])
  s.store.change(SENDER_ID, { name: 'Shop' }, false)
  s.store.drop(SENDER_ID)
  expect(s.state().senders).toEqual([other])
  void s.store.save()
  expect(s.updates()).toHaveLength(0)
})
