import { afterEach, describe, expect, test } from 'bun:test'
import { FREIGHT_HOST } from '../../../../../../infra/dev/fake-apps.ts'
import { type AnsweredBack, ASKS_BACK, AT_WORK, type ToolOutcome } from '../../../contracts/index.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { ANSWER } from '../work.ts'
import { CHANGE, codeOf, dayAhead, FIND, INVOICE, KEY, world, type World } from './world.ts'

const open: World[] = []
const at = async (...given: Parameters<typeof world>): Promise<World> => {
  const w = await world(...given)
  open.push(w)
  return w
}
afterEach(async () => {
  for (const w of open.splice(0)) await w.close()
})
const doneOf = (outcome: ToolOutcome) => {
  if (outcome.kind !== 'done') throw new Error(`It should be done: ${JSON.stringify(outcome).slice(0, 500)}`)
  return outcome
}
const answersWith = (state: string | null, text: string | null): AnsweredBack[] => [
  { requests: {}, digests: {}, state, responses: { [ANSWER]: text === null ? { action: 'decline' } : { action: 'accept', content: { [ANSWER]: text } } } },
]

describe('a task that goes the usual way', () => {
  for (const [name, card] of [
    ['version 1.0 over JSON-RPC, on an open line', {}],
    ['version 1.0 over HTTP, on an open line', { bindings: ['HTTP+JSON'] }],
    ['version 1.0 without an open line', { streaming: false }],
    ['version 1.0 over HTTP, without an open line', { bindings: ['HTTP+JSON'], streaming: false }],
    ['version 0.3 on an open line', { protocols: ['0.3'] }],
    ['version 0.3 without an open line', { protocols: ['0.3'], streaming: false }],
  ] as const) {
    test(`${name}: the text, the data and the files of the answer`, async () => {
      const w = await at()
      await w.apps.do('a2a', 'card', { ...card })
      const outcome = doneOf(await w.connector.read(w.read()))
      expect(outcome.output).toMatchObject({ number: '88213', for: 'Acme, goods receiving', status: 'on the way', place: 'Linz', files: ['came-along:0'] })
      expect((outcome.output as { text: string }).text).toStartWith('Shipment 88213 is in Linz, on the way.')
      expect(outcome.files).toHaveLength(1)
      expect(outcome.files![0]).toMatchObject({ name: 'delivery-note-88213.pdf', mediaType: 'application/pdf' })
      expect(Buffer.from(bytesOfCame(outcome.files![0]!)).toString('latin1')).toStartWith('%PDF-1.4')
      expect(outcome.exchange).toMatchObject({ turn: 1, agent: 'Freight agent', skill: 'find-shipment', sent: { text: 'Where is shipment 88213?', data: null }, said: { state: 'completed', files: ['delivery-note-88213.pdf'] } })
      expect(w.tasks()).toHaveLength(1)
      expect(w.book.talks).toMatchObject([{ state: 'over', turn: 1, taskId: w.tasks()[0]!.id }])
    })
  }

  test('an action sends the data of the package, and the change is there once', async () => {
    const w = await at()
    const day = dayAhead(7)
    const outcome = doneOf(await w.connector.write(w.write({ outputSchema: { type: 'object', properties: { number: { type: 'string' }, day: { type: 'string', format: 'date' } }, required: ['number', 'day'] } })))
    expect(outcome.output).toEqual({ number: '88213', day })
    expect(w.apps.state('a2a')).toMatchObject({ agent: { shipments: [{ number: '88213', day, changes: 1 }, {}, {}] } })
  })

  test('the same work a second time gives the same end, and sends nothing', async () => {
    const w = await at()
    for (const call of [w.read(), w.write()]) {
      const way = call.attemptId === null ? 'read' : 'write'
      const first = doneOf(await w.connector[way](call))
      const second = doneOf(await w.again()[way](call))
      expect(second.output).toEqual(first.output)
      expect(second.exchange).toEqual(first.exchange)
    }
    expect(w.tasks()).toHaveLength(2)
    expect(w.tasks().map(({ asked }) => asked.length)).toEqual([1, 1])
  })

  test('an answer without a task is an answer', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'message' })
    expect(doneOf(await w.connector.read(w.read())).output).toEqual({ text: 'Shipment 88213 is in Linz.' })
    await w.apps.do('a2a', 'card', { streaming: false })
    await w.apps.do('a2a', 'next', { way: 'message' })
    expect(doneOf(await w.connector.read(w.read())).output).toEqual({ text: 'Shipment 88213 is in Linz.' })
  })

  test('a card that is newer than ours and has no open line any more', async () => {
    const w = await at()
    doneOf(await w.connector.read(w.read()))
    await w.apps.do('a2a', 'card', { streaming: false })
    doneOf(await w.connector.read(w.read()))
    expect(w.tasks()).toHaveLength(2)
  })

  test('an answer in pieces is one text', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'in_pieces' })
    const call = w.read()
    expect(doneOf(await w.connector.read(call)).output).toEqual({ text: 'Shipment 88213 is in Linz.' })
    // the same from the finished task, where nothing says that they were pieces
    expect(doneOf(await w.again().read(call)).output).toEqual({ text: 'Shipment 88213 is in Linz.' })
  })

  test('a line that breaks in the middle: the rest is asked for', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'line_cut' })
    expect(doneOf(await w.connector.read(w.read())).output).toMatchObject({ number: '88213', place: 'Linz' })
    expect(w.tasks()).toHaveLength(1)
  })

  test('a line that breaks before its first word: the task is found in the list, and its whole answer is asked for', async () => {
    let isBroken = false
    const w = await at({
      fetch: async (url, init) => {
        const answer = await fetch(url, init)
        if (isBroken || !answer.headers.get('content-type')?.startsWith('text/event-stream')) return answer
        isBroken = true
        // over there the work is done meanwhile
        await answer.text()
        return new Response(new ReadableStream({ pull: (body) => body.error(new Error('The line broke.')) }), answer)
      },
    })
    const { output, files } = doneOf(await w.connector.read(w.read()))
    expect(isBroken).toBe(true)
    expect(output).toMatchObject({ number: '88213', place: 'Linz' })
    expect(files).toHaveLength(1)
    expect(w.tasks()).toHaveLength(1)
  })
})

describe('a task that goes another way', () => {
  test('each state that ends it, for a read and for an action', async () => {
    const w = await at()
    for (const [way, read, write] of [
      ['failed', 'refused agent_failed', 'not_known agent_failed'],
      ['canceled_there', 'refused canceled_there', 'not_known canceled_there'],
      ['rejected', 'refused agent_refused', 'refused agent_refused'],
    ] as const) {
      await w.apps.do('a2a', 'next', { way, times: 2 })
      const [asked, told] = [await w.connector.read(w.read()), await w.connector.write(w.write())]
      expect([way, codeOf(asked), codeOf(told)]).toEqual([way, read, write])
    }
    await w.apps.do('a2a', 'next', { way: 'failed' })
    expect(await w.connector.read(w.read())).toMatchObject({ message: 'The system "freight" could not finish the task. It says: "Our system for shipments does not answer."' })
  })

  test('it wants a password: refused, given up over there, and nobody is asked', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'asks_password' })
    const outcome = await w.connector.read(w.read())
    expect(codeOf(outcome)).toBe('refused wants_sign_in')
    expect(outcome).not.toHaveProperty('asks')
    expect(w.tasks().at(-1)!.state).toBe('TASK_STATE_CANCELED')
    for (const text of ['Please send me your password.', 'I need the API key of your account', 'Wie lautet das Kennwort?', 'Bitte die Zugangsdaten schicken.']) {
      await w.apps.do('a2a', 'next', { steps: [{ state: 'input-required', text }] })
      expect([text, codeOf(await w.connector.read(w.read()))]).toEqual([text, 'refused wants_secret'])
      expect(w.tasks().at(-1)!.state).toBe('TASK_STATE_CANCELED')
    }
  })

  test('a file of 50 MB is refused, and the run does not hold it', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'large', times: 2 })
    expect(codeOf(await w.connector.read(w.read()))).toBe('refused too_large')
    expect(codeOf(await w.connector.write(w.write()))).toBe('not_known too_large')
  }, 60_000)
})

describe('a task that takes long', () => {
  test('the run lets go of the line, and the same call gets the end later', async () => {
    const w = await at({}, { seconds: 5 })
    await w.apps.do('a2a', 'next', { way: 'never_finished' })
    const call = w.read({ timeoutMs: 1_500 })
    const begun = performance.now()
    const outcome = await w.connector.read(call)
    expect(performance.now() - begun).toBeLessThan(1_500)
    expect(outcome).toMatchObject({ kind: 'not_known', code: AT_WORK, waitsFor: `${w.book.talks[0]!.id}.1`, exchange: { said: null } })
    // nothing has changed yet, so the same call waits for the same
    expect(await w.again().read(call)).toMatchObject({ code: AT_WORK, waitsFor: `${w.book.talks[0]!.id}.1` })
    await w.apps.do('a2a', 'go_on', { state: 'completed', text: 'It is in Linz.' })
    const task = await w.connector.stateOf('sales', w.book.talks[0]!)
    expect(task).toMatchObject({ state: 'completed' })
    w.book.talks[0]!.state = 'over'
    expect(doneOf(await w.again().read(call)).output).toMatchObject({ text: 'It is in Linz.' })
    expect(w.tasks()).toHaveLength(1)
  })

  test('where nobody can wait, the task is given up', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'never_finished' })
    const { mayWait: _, ...call } = w.read({ timeoutMs: 1_000 })
    expect(codeOf(await w.connector.read(call))).toBe('not_known timeout')
    expect(w.tasks().at(-1)!.state).toBe('TASK_STATE_CANCELED')
    expect(w.book.talks).toEqual([])
  })
})

describe('a question back', () => {
  test('an answer goes to the same task, and belongs to the call that brings it', async () => {
    const w = await at()
    const asked = await w.connector.read(w.read({ input: { question: 'Where is my shipment?' } }))
    expect(asked).toMatchObject({ kind: 'refused', code: ASKS_BACK, message: expect.stringContaining('Which shipment is it?') })
    if (asked.kind !== 'refused') return
    const { state, requests } = asked.asks!
    expect(state).toBe(`${w.book.talks[0]!.id}.1`)
    expect(requests[ANSWER]).toMatchObject({ params: { message: 'Which shipment is it? Please give me the number: five digits, on the label.' } })
    const call = w.read({ answers: answersWith(state, '88214') })
    expect(doneOf(await w.connector.read(call)).output).toMatchObject({ number: '88214', place: 'Vienna' })
    // the same call once more finds the end of the task
    expect(doneOf(await w.again().read(call)).output).toMatchObject({ number: '88214' })
    expect(w.tasks().map((one) => one.asked.map(({ words }) => words))).toEqual([['Where is my shipment?', '88214']])
    // the question has been answered, so its number is worth nothing any more
    expect(codeOf(await w.connector.read(w.read({ answers: answersWith(state, '88213') })))).toBe('refused no_question')
  })

  for (const [name, card] of [['over JSON-RPC', {}], ['over HTTP', { bindings: ['HTTP+JSON'] }], ['without an open line', { streaming: false }], ['with version 0.3', { protocols: ['0.3'] }]] as const) {
    test(`an agent that shows its question until its next step is done is not asked again, ${name}`, async () => {
      const w = await at()
      await w.apps.do('a2a', 'card', { ...card })
      await w.apps.do('a2a', 'habits', { question_stays: true, pace_ms: 60 })
      const asked = await w.connector.read(w.read({ input: { question: 'Where is my shipment?' } }))
      const state = asked.kind === 'refused' ? asked.asks!.state : null
      expect(doneOf(await w.connector.read(w.read({ answers: answersWith(state, '88214') }))).output).toMatchObject({ number: '88214', place: 'Vienna' })
      expect(w.tasks().map(({ asked }) => asked.length)).toEqual([2])
    })
  }

  test('the same question a second time is a new one, and the open one can be looked at again', async () => {
    const w = await at()
    await w.apps.do('a2a', 'habits', { question_stays: true })
    await w.apps.do('a2a', 'next', { steps: [{ state: 'input-required', text: 'To which country?' }] })
    const call = w.read()
    const first = await w.connector.read(call)
    expect(await w.again().read(call)).toMatchObject({ kind: 'refused', code: ASKS_BACK, asks: { state: first.kind === 'refused' ? first.asks!.state : '' } })
    await w.apps.do('a2a', 'next', { steps: [{ state: 'input-required', text: 'To which country?' }] })
    const second = await w.connector.read(w.read({ answers: answersWith(`${w.book.talks[0]!.id}.1`, 'Austria') }))
    expect(second).toMatchObject({ kind: 'refused', code: ASKS_BACK, asks: { state: `${w.book.talks[0]!.id}.2` } })
  })

  test('the number of a question of another run is worth nothing', async () => {
    const w = await at()
    const asked = await w.connector.read(w.read({ input: { question: 'Where is my shipment?' } }))
    const state = asked.kind === 'refused' ? asked.asks!.state : null
    for (const other of [state, 'made-up.1', '', null, `${'x'.repeat(5000)}.1`]) {
      expect(codeOf(await w.connector.read(w.read({ from: { runId: 'run-2', requestKey: 'step-1' }, answers: answersWith(other, '88213') })))).toBe('refused no_question')
    }
    expect(w.tasks()[0]!.asked).toHaveLength(1)
  })

  test('nobody wants to answer: the task is given up over there', async () => {
    const w = await at()
    const call = w.read({ input: { question: 'Where is my shipment?' } })
    const asked = await w.connector.read(call)
    const state = asked.kind === 'refused' ? asked.asks!.state : null
    expect(codeOf(await w.connector.read({ ...call, answers: answersWith(state, null) }))).toBe(`refused ${ASKS_BACK}`)
    expect(w.tasks()[0]!.state).toBe('TASK_STATE_CANCELED')
  })

  test('a package that wants no question, and a look beside the work, ask nobody', async () => {
    const w = await at()
    const input = { question: 'Where is my shipment?' }
    const { mayWait: _, ...look } = w.read({ input })
    for (const call of [w.read({ input, operation: { skill: 'find-shipment', digest: FIND, message: '${input.question}', asks_back: 'nobody' } }), look]) {
      const outcome = await w.connector.read(call)
      expect(codeOf(outcome)).toBe(`refused ${ASKS_BACK}`)
      expect(outcome).not.toHaveProperty('asks')
      expect(w.tasks().at(-1)!.state).toBe('TASK_STATE_CANCELED')
    }
  })

  test('after ten texts it is enough', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'asks', times: 20 })
    let outcome = await w.connector.read(w.read())
    let texts = 1
    while (outcome.kind === 'refused' && outcome.asks) {
      await w.apps.do('a2a', 'next', { steps: [{ state: 'input-required', text: 'And now?' }] })
      outcome = await w.connector.read(w.read({ answers: answersWith(outcome.asks.state, 'To Austria.') }))
      texts++
    }
    expect([texts, codeOf(outcome)]).toEqual([10, `refused ${ASKS_BACK}`])
    expect(w.tasks()[0]!.state).toBe('TASK_STATE_CANCELED')
  })
})

describe('what stands against it before anything leaves', () => {
  test('a card is good for a minute for a question, and never for an action', async () => {
    const w = await at()
    doneOf(await w.connector.read(w.read()))
    await w.apps.do('a2a', 'card', { version: '3.2' })
    doneOf(await w.connector.read(w.read()))
    expect(codeOf(await w.connector.write(w.write()))).toBe('refused tool_changed')
    expect(w.tasks()).toHaveLength(2)
  })

  test('a card that wants an extension that we do not have', async () => {
    const w = await at()
    await w.apps.do('a2a', 'card', { extension: 'https://freight.partner.test/extensions/seals' })
    for (const isRead of [true, false]) expect(codeOf(await (isRead ? w.connector.read(w.read()) : w.connector.write(w.write())))).toBe('refused needs_extension')
    expect(w.tasks()).toEqual([])
  })

  test('a task that lies at another host than the settings name now: nobody there is asked', async () => {
    const w = await at()
    const call = w.read()
    doneOf(await w.connector.read(call))
    let heard = 0
    const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => (heard++, new Response()) })
    try {
      w.book.talks[0]!.address.url = `http://127.0.0.1:${other.port}/a2a/v1`
      expect(codeOf(await w.again().read(call))).toBe('refused other_address')
      await w.apps.do('a2a', 'next', { steps: [{ urls: [{ url: `http://127.0.0.1:${other.port}/note.pdf`, name: 'note.pdf', type: 'application/pdf' }] }, { state: 'completed', text: 'Here.' }] })
      const done = doneOf(await w.connector.read(w.read()))
      expect([done.files ?? [], done.notes.join(' '), heard]).toEqual([[], expect.stringContaining('it lies on another host'), 0])
    } finally {
      await other.stop(true)
    }
  })

  test('a card that says something else about the skill, and the word of an owner about it', async () => {
    const seen: string[] = []
    const w = await at({ changed: async ({ connection, card }) => void seen.push(`${connection} ${card.card.version}`) })
    await w.apps.do('a2a', 'card', { version: '3.2' })
    for (const call of [w.read(), w.write()]) {
      const outcome = await (call.attemptId === null ? w.connector.read(call) : w.connector.write(call))
      expect(codeOf(outcome)).toBe('refused tool_changed')
    }
    expect(seen).toEqual(['freight 3.2', 'freight 3.2'])
    expect(w.tasks()).toEqual([])
    const now = await w.connector.look('sales', 'freight')
    expect(now).toMatchObject({ ok: true, card: { version: '3.2' } })
    const { skillDigest } = await import('@nexgile/agent-spec/a2a')
    const digest = now.ok ? (await skillDigest(now.card, 'find-shipment'))! : ''
    const confirmed = w.again({ confirmed: async ({ tool }) => (tool === 'find-shipment' ? [digest] : []) })
    expect(doneOf(await confirmed.read(w.read())).output).toMatchObject({ number: '88213' })
    expect(codeOf(await confirmed.write(w.write()))).toBe('refused tool_changed')
  })

  test('a skill that is gone', async () => {
    const w = await at()
    expect(codeOf(await w.connector.read(w.read({ operation: { skill: 'no-such-skill', digest: FIND, message: 'x' } })))).toBe('refused no_tool')
  })

  test('a card that leads to another host gets no text and no key', async () => {
    const w = await at()
    await w.apps.do('a2a', 'card', { elsewhere: true })
    expect(codeOf(await w.connector.read(w.read()))).toBe('refused other_address')
    expect(codeOf(await w.connector.write(w.write()))).toBe('refused other_address')
    expect(w.apps.state('a2a')).toMatchObject({ agent: { elsewhere: [] } })
  })

  test('a signature that is wrong, one that cannot be checked, and none', async () => {
    const w = await at()
    expect(await w.connector.look('sales', 'freight')).toMatchObject({ ok: true, signature: 'right' })
    const strict = await at({}, { signed: true })
    for (const [signature, usual, wantsOne] of [['right', 'done', 'done'], ['wrong', 'refused bad_signature', 'refused bad_signature'], ['none', 'done', 'refused not_signed'], ['elsewhere', 'done', 'refused not_signed']] as const) {
      for (const [one, wanted] of [[w, usual], [strict, wantsOne]] as const) {
        await one.apps.do('a2a', 'card', { signature })
        expect([signature, codeOf(await one.again().read(one.read()))]).toEqual([signature, wanted])
      }
    }
  })

  test('no key, a wrong key, no connection, settings that are wrong', async () => {
    const w = await at()
    const as = (secret: string | null, settings = w.settings) => w.again({ connectionOf: async () => ({ settings, secret }) }).read(w.read())
    expect(codeOf(await as(null))).toBe('not_sent no_secret')
    expect(codeOf(await as('wrong'))).toBe('refused sign_in_needed')
    expect(codeOf(await as(KEY, { ...w.settings, url: 'ftp://x' }))).toBe('not_sent bad_connection')
    expect(codeOf(await w.connector.read(w.read({ connection: 'other' })))).toBe('not_sent no_connection')
    expect(codeOf(await as(KEY, { ...w.settings, url: `${w.apps.at(FREIGHT_HOST)}/nothing.json` }))).toBe('refused no_card')
    expect(w.tasks()).toEqual([])
  })

  test('so many texts a minute, over all copies of the program', async () => {
    const w = await at({}, { a_minute: 2 })
    expect(codeOf(await w.connector.read(w.read()))).toBe('done')
    expect(codeOf(await w.again().write(w.write()))).toBe('done')
    const third = w.read()
    expect(await w.connector.read(third)).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
    expect(w.tasks()).toHaveLength(2)
    w.book.told.length = 0
    expect(codeOf(await w.connector.read(third))).toBe('done')
  })

  test('an input that does not fill the text', async () => {
    const w = await at()
    expect(codeOf(await w.connector.read(w.read({ input: { question: '  ' } })))).toBe('refused bad_input')
    expect(codeOf(await w.connector.write(w.write({ operation: { skill: 'change-delivery-day', digest: CHANGE, data: { x: '${input.none}' }, key_sent_as: { header: 'Idempotency-Key' } }, key: 'k' })))).toBe('not_sent bad_input')
    expect(w.tasks()).toEqual([])
  })
})

describe('what it says', () => {
  test('that somebody has approved is marked, and what was not told to it comes back where it says the sign', async () => {
    const w = await at()
    await w.apps.do('a2a', 'next', { way: 'says_approved' })
    expect((await w.connector.read(w.read())).exchange?.said?.marks).toEqual(['speaks_of_approval'])
    await w.apps.do('a2a', 'next', { way: 'repeats' })
    const sign = '[person 1 kfzqt]'
    const told = await w.connector.read(w.read({ input: { question: `Where is the parcel of ${sign} in Linz?` }, hidden: [{ sign, value: 'Ada Lovelace' }] }))
    expect(w.tasks().at(-1)!.asked[0]!.words).toBe(`Where is the parcel of ${sign} in Linz?`)
    expect(doneOf(told).output).toMatchObject({ text: expect.stringContaining('You said: Where is the parcel of Ada Lovelace in Linz?') })
  })
})

describe('after a restart in the middle', () => {
  /** A program that dies right after its text has left: nothing of the answer is heard or kept. */
  async function dies(w: World, call: ReturnType<World['read']>): Promise<void> {
    const end = new AbortController()
    const way = call.attemptId === null ? 'read' : 'write'
    const dying = w.again({
      fetch: (async (url: string, init: RequestInit) => {
        const response = await fetch(url, init)
        if (!String(init.body).includes('"messageId"')) return response
        await response.body?.cancel()
        end.abort()
        throw new Error('gone')
      }) as typeof fetch,
    })
    await dying[way](call, end.signal)
    expect(w.book.talks.at(-1)).toMatchObject({ state: 'sending', taskId: null })
  }

  test('the task is found by the number of our text, and nothing is sent twice', async () => {
    const w = await at()
    for (const call of [w.read(), w.write()]) {
      await dies(w, call)
      expect(doneOf(await w.again()[call.attemptId === null ? 'read' : 'write'](call)).kind).toBe('done')
    }
    expect(w.tasks().map(({ asked }) => asked.length)).toEqual([1, 1])
  })

  test('version 0.3 has no list: a read is asked anew, and an action is not', async () => {
    const w = await at()
    await w.apps.do('a2a', 'card', { protocols: ['0.3'] })
    const [read, write] = [w.read(), w.write()]
    await dies(w, read)
    expect(doneOf(await w.again().read(read)).output).toMatchObject({ number: '88213' })
    expect(w.tasks()).toHaveLength(2)
    await dies(w, write)
    expect(await w.again().findWrite!(write)).toMatchObject({ kind: 'not_known', code: 'no_answer' })
    expect(w.tasks()).toHaveLength(3)
  })

  test('two copies of the program with the same order in the same moment: one text leaves', async () => {
    const w = await at()
    const call = w.write()
    const ends = await Promise.all([w.connector.write(call), w.again().write(call), w.again().write(call)])
    expect(ends.filter(({ kind }) => kind === 'done').length).toBeGreaterThan(0)
    expect(w.tasks()).toHaveLength(1)
  })

  test('the look of the ledger: nothing was sent, the end, a no', async () => {
    const w = await at()
    const never = w.write()
    expect(await w.connector.findWrite!(never)).toEqual({ kind: 'not_found' })
    const done = w.write()
    await w.connector.write(done)
    expect(await w.connector.findWrite!(done)).toMatchObject({ kind: 'answered', output: null, exchange: { said: { state: 'completed' } } })
    const early = w.write({ input: { number: '88213', day: '2020-01-01' } })
    expect(codeOf(await w.connector.write(early))).toBe('refused agent_refused')
    expect(await w.connector.findWrite!(early)).toMatchObject({ kind: 'refused', code: 'agent_refused' })
    expect(w.tasks()).toHaveLength(2)
  })
})

describe('calls back', () => {
  test('the address and the word go along only when the settings and the card want it', async () => {
    const callBackAt = (area: string, talk: string) => `http://127.0.0.1:9/a2a/calls/${area}/${talk}`
    for (const [settings, card, wanted] of [[{ call_back: true }, {}, 1], [{}, {}, 0], [{ call_back: true }, { call_backs: false }, 0]] as const) {
      const w = await at({ callBackAt }, settings)
      await w.apps.do('a2a', 'card', { ...card })
      doneOf(await w.connector.read(w.read({ operation: { skill: 'get-invoice', digest: INVOICE, message: 'The invoice of 88213, please' } })))
      expect(w.tasks()[0]!.call_backs).toHaveLength(wanted)
      expect(w.book.talks[0]!.callBackDigest === null).toBe(wanted === 0)
    }
  })
})
