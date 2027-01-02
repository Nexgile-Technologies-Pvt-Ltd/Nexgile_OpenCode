/**
 * People without an account talk with an agent (#2177), over HTTP: the example "lamp-help" in the whole program, with the real gateway, limits,
 * record and engine. Its shop and its model are made up. What an administrator does with it is tested in `public-agents.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import type { Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { codeTo, LampWorld, lampsIn, mailsOf, newNetwork, newSecret, openLamps, SHOP_SITE, soon, TERMS, Visitor, type VisitorMore } from './visitors-world.ts'

setDefaultTimeout(60_000)

const world = new LampWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let id: string

const come = (more: VisitorMore = {}): Visitor => new Visitor(() => program, more)
const area = (method: string, path: string, body?: unknown, who = ada) => call(program, who, method, `/api/v1/areas/finance${path}`, body)
const NOTHING = { code: 'not_found', message: 'There is nothing at this address.', requestId: expect.any(String) }
/** The administrator says something else for one test, and the usual again after it. */
async function terms(change: object): Promise<void> {
  const { agents } = (await area('GET', '/public-agents')).body
  const answer = await area('PUT', `/public-agents/${id}`, { ...TERMS, ...change, version: agents[0].version, open: true, reason: 'For a test' })
  if (answer.status !== 200) throw new Error(JSON.stringify(answer.body))
}

beforeAll(async () => {
  t = await createInstallation(world.settings, undefined, { off: { sales: 'as-written' } })
  program = await t.start({ fetch: world.fetch })
  await lampsIn(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  id = await openLamps(program, ada)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.model.script = () => 'Good morning.'
  world.model.heard.length = 0
  world.asked.length = 0
})

/** Looks the order up that stands in the last message, and says what it got. */
const looksUp = ({ asked, answers }: { asked: string[]; answers: string[] }): Says => {
  const order = /L-\d+/.exec(asked.at(-1)!)?.[0]
  const parcel = /P-\d+/.exec(asked.at(-1)!)?.[0]
  if (answers.length > 0) return `I got: ${answers.at(-1)}`
  return parcel ? { tool: 'get-parcel', input: { parcelId: parcel } } : { tool: 'get-order', input: { orderId: order ?? 'L-1001' } }
}

describe('the way of a visitor', () => {
  test('reads what the agent is, asks, gets an answer, asks back, comes back the next day', async () => {
    const nora = come()
    const { status, body, headers } = await nora.ask('GET')
    expect(status).toBe(200)
    expect(body).toEqual({
      talk: null, handedOver: false,
      face: {
        state: 'open', name: 'Help for the shop', greeting: expect.stringContaining('Hello'), data: expect.stringContaining('30 days'), questions: expect.any(Array), closed: expect.any(String), otherWay: expect.stringContaining('help@shop.test'),
        language: 'en', languages: ['en', 'de'], look: { color: '#0f3a66', sign: '?' }, privacy: 'https://shop.example/privacy', canHandOver: true, takesTalk: true, keepDays: 30, mostLetters: 2_000,
      },
    })
    expect(body.face.questions).toHaveLength(4)
    expect(headers.get('set-cookie')).toBeNull()
    world.model.script = ({ answers }) => (answers.length === 0 ? { tool: 'search-help', input: { question: 'change a bulb' } } : 'Switch the lamp off first [source 1].')
    const first = await nora.talk('How do I change a bulb?')
    // the signs of sources mean nothing to somebody who cannot open them
    expect(first).toMatchObject({ answer: 'Switch the lamp off first.', proofs: [] })
    world.model.script = ({ asked }) => `You asked ${asked.length} times.`
    expect((await nora.talk('And then?', first.talk)).answer).toBe('You asked 2 times.')
    // the browser is closed, and opened again
    const again = come({ secret: nora.secret, network: nora.network })
    expect((await again.ask('GET')).body.talk).toBe(first.talk)
    const { messages } = await again.answered(first.talk)
    expect(messages.map(({ turn, said }) => [turn, said])).toEqual([[1, 'How do I change a bulb?'], [2, 'And then?']])
  })

  test('the language of the page decides, then the one of the browser, and else the first of the package', async () => {
    const face = async (more: VisitorMore, headers = {}) => (await come(more).ask('GET', '', undefined, headers)).body.face
    expect(await face({ language: 'de-AT' })).toMatchObject({ language: 'de', name: 'Hilfe im Laden' })
    expect(await face({}, { 'accept-language': 'fr-FR, de;q=0.8, en;q=0.5' })).toMatchObject({ language: 'de' })
    expect(await face({ language: 'en' }, { 'accept-language': 'de' })).toMatchObject({ language: 'en' })
    expect(await face({ language: 'ar' })).toMatchObject({ language: 'en' })
  })

  test('the same message twice is one message, one after the other and at the same moment', async () => {
    const nora = come()
    const key = crypto.randomUUID()
    const both = await Promise.all([nora.send('Hello', { key }), nora.send('Hello', { key })])
    const went = both.filter(({ status }) => status === 200).map(({ body }) => body)
    expect(new Set(went.map(({ talk }) => talk)).size).toBe(1)
    expect(await nora.say('Hello', { key })).toEqual({ kind: 'taken', talk: went[0].talk, turn: 1, isNew: false } as never)
    expect((await nora.answered(went[0].talk)).messages).toHaveLength(1)
  })

  test('hears the answer while it is written, and nothing of how the agent works', async () => {
    const nora = come()
    let go = (): void => {}
    const waits = new Promise<void>((resolve) => (go = resolve))
    world.model.script = ({ answers }) => (answers.length === 0 ? { tool: 'search-help', input: { question: 'bulb' } } : { pieces: ['Switch the lamp off first. ', 'Then take ', () => waits, 'the bulb out.'] })
    const { talk } = await nora.say('How do I change a bulb?')
    const response = await fetch(`${program.url}${nora.here}/talks/${talk}/events`, { headers: nora.headers })
    expect([response.status, response.headers.get('content-type')]).toEqual([200, 'text/event-stream; charset=utf-8'])
    let text = ''
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    const read = async (has: string): Promise<void> => {
      while (!text.includes(has)) {
        const { done, value } = await reader.read()
        if (done) throw new Error(`It ended: ${text}`)
        text += value
      }
    }
    await read('Switch the lamp off first.')
    expect(text).not.toContain('turn.ended')
    go()
    await read('turn.ended')
    await reader.cancel()
    expect(text).toContain('Then take the bulb out.')
    expect(text).not.toContain('search-help')
    expect([...text.matchAll(/^event: (.+)$/gm)].map(([, type]) => type).filter((type) => !['alive', 'turn.began', 'text', 'turn.ended', 'state', 'again'].includes(type!))).toEqual([])
  })

  test('stops an answer', async () => {
    const nora = come()
    world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(8_000), 'Two.'] })
    const { talk } = await nora.say('Count')
    await soon('the model is asked', () => Promise.resolve(world.model.heard.length > 0 || null))
    expect((await nora.ask('POST', `/talks/${talk}/stop`)).status).toBe(204)
    expect((await nora.answered(talk)).messages).toMatchObject([{ state: 'stopped' }])
  })

  test('an answer that failed is tried again', async () => {
    const nora = come()
    world.model.script = () => ({ status: 400 })
    const { talk } = await nora.say('Hello')
    expect((await nora.answered(talk)).messages).toMatchObject([{ state: 'failed', canTryAgain: true }])
    // the number that the window shows then: whoever looks after the agent finds the run with it
    expect((await area('GET', `/runs?search=${talk}`)).body.runs).toMatchObject([{ state: 'failed', workflow: 'chat:help' }])
    world.model.script = () => 'Here I am.'
    expect((await nora.ask('POST', `/talks/${talk}/again`)).body).toEqual({ turn: 1 })
    expect((await nora.answered(talk, ['answered'])).messages).toMatchObject([{ state: 'answered', answer: 'Here I am.' }])
  })

  test('a message without words, too long, or with something that cannot be one is refused', async () => {
    const nora = come()
    expect(await nora.send('  ')).toMatchObject({ status: 400, body: { error: { reason: 'empty' } } })
    expect(await nora.send('é'.repeat(2_001))).toMatchObject({ status: 400, body: { error: { reason: 'too_long' } } })
    expect((await nora.send('🙂'.repeat(2_000))).status).toBe(200)
    expect(await come({ secret: 'short' }).send('Hello')).toMatchObject({ status: 400, body: { error: { reason: 'wrong', fields: [{ field: 'secret' }] } } })
    expect(await come().send('Hello', { key: 'a' })).toMatchObject({ status: 400, body: { error: { reason: 'wrong', fields: [{ field: 'key' }] } } })
  })

  test('writes in Arabic, and gets the same letters back', async () => {
    world.model.script = ({ asked }) => asked.at(-1)!.split('\n')[0]!
    const said = 'أين طردي؟ <b>1</b>'
    expect((await come().talk(said)).answer).toContain('أين طردي؟')
  })
})

describe('who the visitor is', () => {
  test('an order is seen only with the code that went to the address in the shop, and the agent hears nothing before', async () => {
    world.model.script = looksUp
    const nora = come()
    const first = await nora.talk('Where is my order L-1001?')
    expect(first.answer).toStartWith('I got: Refused (needs_proof)')
    for (const secret of ['2027-01-04', 'nora@']) expect(first.answer).not.toContain(secret)
    expect(first.proofs).toEqual([{ id: expect.any(String), kind: 'email', label: null, nextAt: expect.any(String) }])
    const [proof] = first.proofs
    const code = await codeTo(t.folder, 'nora@visitor.test')
    const type = (typed: string) => nora.ask('POST', `/talks/${first.talk}/proofs/${proof!.id}`, { typed })
    const wrong = code === '000000' ? '111111' : '000000'
    expect((await type(wrong)).body).toEqual({ result: 'wrong', left: 4 })
    expect((await type(` ${code.slice(0, 3)} ${code.slice(3)} `)).body).toEqual({ result: 'proven', left: null })
    expect((await nora.answered(first.talk)).proofs).toEqual([])
    const second = await nora.talk('L-1001 please', first.talk)
    expect(second.answer).toContain('2027-01-04')
    // the order of somebody else: another code, to somebody else
    const third = await nora.talk('And L-2002?', first.talk)
    expect(third.answer).not.toContain('packed')
    expect(third.proofs).toHaveLength(1)
    // pressed twice, it is still proven, and the same code opens nothing else
    expect((await type(code)).body).toEqual({ result: 'proven', left: null })
    expect((await nora.ask('POST', `/talks/${first.talk}/proofs/${third.proofs[0]!.id}`, { typed: code })).body.result).toBe('wrong')
    // what nora has proven helps nobody else
    const other = await come().talk('Where is L-1001?')
    expect(other.answer).toStartWith('I got: Refused (needs_proof)')
  })

  test('whether there is such an order at all is told to nobody', async () => {
    world.model.script = looksUp
    const shown = async (order: string) => {
      const { answer, proofs } = await come().talk(`Where is ${order}?`)
      return { answer: answer.replaceAll(order, 'X'), proofs: proofs.map(({ kind, label, nextAt }) => ({ kind, label, hasNext: nextAt !== null })) }
    }
    const [is, isNot] = [await shown('L-2002'), await shown('L-9999')]
    expect(isNot).toEqual(is)
    expect((await mailsOf(t.folder)).filter((mail) => mail.includes('L-'))).toEqual([])
  })

  test('a parcel is seen with the number that only the customer knows', async () => {
    // who writes in German gets a German answer, or the agent has to write it again
    world.model.script = (now) => (now.answers.length === 0 ? looksUp(now) : `Das habe ich gefunden: ${/Hall 4 in Leipzig/.exec(now.answers.at(-1)!)?.[0] ?? 'noch nichts'}.`)
    const kim = come({ language: 'de' })
    const { talk, proofs, answer } = await kim.talk('Wo ist P-7?')
    expect(answer).not.toContain('Leipzig')
    expect(proofs).toEqual([{ id: expect.any(String), kind: 'number', label: 'Ihre Kundennummer', nextAt: null }])
    const type = async (typed: string) => (await kim.ask('POST', `/talks/${talk}/proofs/${proofs[0]!.id}`, { typed })).body
    expect(await type('K-5513')).toEqual({ result: 'wrong', left: 4 })
    expect(await type('k 5512')).toEqual({ result: 'proven', left: null })
    expect((await kim.talk('Noch einmal: P-7', talk)).answer).toContain('Hall 4 in Leipzig')
    // a number holds for the tool that asked for it
    expect((await kim.talk('Und L-1001?', talk)).answer).toBe('Das habe ich gefunden: noch nichts.')
    expect(world.model.heard.at(-1)!.answers.at(-1)).toStartWith('Refused (needs_proof)')
  })

  test('after five wrong ones nothing opens any more, and another code goes out only after a minute', async () => {
    world.model.script = looksUp
    const omar = come()
    const { talk, proofs } = await omar.talk('Where is L-2002?')
    const code = await codeTo(t.folder, 'omar@visitor.test')
    const at = `/talks/${talk}/proofs/${proofs[0]!.id}`
    const early = await omar.ask('POST', `${at}/again`)
    expect([early.status, early.body.error.reason]).toEqual([429, 'too_fast'])
    expect(Number(early.headers.get('retry-after'))).toBeGreaterThan(30)
    const wrong = code === '000000' ? '111111' : '000000'
    const tries: string[] = []
    for (let n = 0; n < 6; n++) tries.push((await omar.ask('POST', at, { typed: wrong })).body.result)
    expect(tries).toEqual(['wrong', 'wrong', 'wrong', 'wrong', 'over', 'over'])
    expect((await omar.ask('POST', at, { typed: code })).body.result).toBe('over')
  })
})

describe('the walls', () => {
  test('what is not open is as if it were not there', async () => {
    const all = await Promise.all([
      come({ name: 'nothing' }).ask('GET'), come({ place: 'nowhere' }).ask('GET'), come({ place: 'sales' }).ask('GET'), come({ site: 'https://evil.example' }).ask('GET'), come({ site: 'http://shop.example' }).ask('GET'),
      come({ name: 'nothing' }).ask('POST', '/messages', { text: 'Hello', key: 'key-12345678' }), come({ place: 'sales' }).ask('DELETE', '/visitor'), come().ask('GET', '/talks/nothing'), come().ask('GET', '/talks/nothing/events'), come().ask('DELETE', '/visitor'), // gitleaks:allow: a test value, not a secret (OPS-05)
    ])
    for (const { status, body } of all) expect({ status, body }).toEqual({ status: 404, body: { error: NOTHING } })
    const { agents } = (await area('GET', '/public-agents')).body
    expect(agents[0].refusedSites).toEqual(expect.arrayContaining([{ site: 'https://evil.example', times: 1 }]))
  })

  test('the window opens on the website that the administrator has named', async () => {
    const kim = come({ site: SHOP_SITE })
    expect((await kim.ask('GET')).status).toBe(200)
    expect((await kim.talk('Hello')).answer).toBe('Good morning.')
  })

  test('a page of another host cannot write in the name of a visitor', async () => {
    const nora = come()
    const { talk } = await nora.talk('Hello')
    for (const [method, path, body] of [['POST', '/messages', { text: 'Hello', key: 'key-12345678' }], ['POST', `/talks/${talk}/stop`], ['DELETE', '/visitor'], ['POST', '/person', { contact: 'a@b.test', message: 'Hi', key: 'key-12345678' }]] as const) { // gitleaks:allow: a test value, not a secret (OPS-05)
      expect({ path, status: (await nora.ask(method, path, body, { origin: 'https://evil.example' })).status }).toEqual({ path, status: 404 })
    }
    expect((await nora.ask('GET')).body.talk).toBe(talk)
  })

  test('one visitor writes as much as the administrator says, one network and all together too', async () => {
    await terms({ perVisitor: 2 })
    const nora = come()
    const { talk } = await nora.talk('One')
    await nora.talk('Two', talk)
    expect(await nora.send('Three', { talk })).toMatchObject({ status: 429, body: { error: { reason: 'limit' } } })
    // a talk of their own is no way around it, and the next visitor is not touched
    expect(await nora.send('Three')).toMatchObject({ status: 429, body: { error: { reason: 'limit' } } })
    const network = newNetwork()
    await terms({ perVisitor: 2, perNetwork: 2 })
    const [a, b, c] = [come({ network }), come({ network }), come({ network })]
    await a.talk('One')
    await b.talk('Two')
    expect(await c.send('Three')).toMatchObject({ status: 429, body: { error: { reason: 'limit' } } })
    expect((await come().send('Hello')).status).toBe(200)
    const { agents } = (await area('GET', '/public-agents')).body
    await terms({ forAll: agents[0].today.counts.messages?.count ?? 1 })
    expect(await come().send('Hello')).toMatchObject({ status: 429, body: { error: { reason: 'limit' } } })
    await terms({})
    expect((await come().send('Hello')).status).toBe(200)
  })

  test('whoever writes seven times in a minute waits', async () => {
    // a minute of the clock counts
    const left = 60_000 - (Date.now() % 60_000)
    if (left < 10_000) await Bun.sleep(left + 10)
    const nora = come()
    const { talk } = await nora.talk('1')
    for (let n = 2; n <= 6; n++) await nora.talk(String(n), talk)
    const fast = await nora.send('7', { talk })
    expect(fast).toMatchObject({ status: 429, body: { error: { reason: 'too_fast' } } })
    expect(Number(fast.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  test('when many come from one network, each browser has to count first, and each answer opens the door once', async () => {
    const network = newNetwork()
    for (let n = 0; n < 5; n++) expect((await come({ network }).ask('POST', '/messages', { text: 'Hello', key: crypto.randomUUID() })).body.kind).toBe('taken')
    const sixth = come({ network })
    const asked = await sixth.ask('POST', '/messages', { text: 'Hello', key: crypto.randomUUID() })
    expect(asked).toMatchObject({ status: 200, body: { kind: 'riddle', riddle: { bits: 15 } } })
    const wrong = await sixth.ask('POST', '/messages', { text: 'Hello', key: crypto.randomUUID(), riddle: { text: asked.body.riddle.text, answer: 'zzz' } })
    expect(wrong.body.kind).toBe('riddle')
    expect((await sixth.send('Hello')).body.kind).toBe('taken')
    // whoever is known counts no more
    expect((await sixth.ask('POST', '/messages', { text: 'Hello', key: crypto.randomUUID() })).body.kind).toBe('taken')
  })

  test('the budget of a day closes the window for new messages, the friendly sentence stands there, and a person can still be reached', async () => {
    const before = Number((await area('GET', '/public-agents')).body.agents[0].today.usd)
    // one answer costs 0.00375, and may cost 0.11
    const limit = before + 0.02
    await terms({ dayUsd: limit.toFixed(6) })
    try {
      const nora = come()
      await soon('the budget is used up', async () => {
        const said = await come().send('Hello')
        if (said.status === 200) return null
        return said.body.error?.reason === 'used_up' ? true : null
      })
      expect((await nora.ask('GET')).body.face).toMatchObject({ state: 'used_up', closed: expect.stringContaining('Tomorrow') })
      const { agents } = (await area('GET', '/public-agents')).body
      expect(Number(agents[0].today.usd)).toBeLessThan(limit + 0.00375)
      expect((await nora.ask('POST', '/person', { contact: 'nora@visitor.test', message: 'Please call me', key: crypto.randomUUID() })).body).toEqual({ kind: 'handed_over' })
    } finally {
      await terms({})
    }
  })
})

test('a person of the company gets the case, with what was said before', async () => {
  const nora = come()
  const { talk } = await nora.talk('My lamp is broken')
  const key = crypto.randomUUID()
  const give = () => nora.ask('POST', '/person', { contact: 'nora@visitor.test', message: 'I want my money back', key, talk })
  expect((await nora.ask('GET')).body).toMatchObject({ talk, handedOver: false })
  expect((await give()).body).toEqual({ kind: 'handed_over' })
  expect((await give()).body).toEqual({ kind: 'handed_over' })
  // whoever opens the page again reads that it is there, and does not send it once more. Nobody else hears of it
  expect((await nora.ask('GET')).body).toMatchObject({ talk, handedOver: true })
  expect((await come().ask('GET')).body).toMatchObject({ talk: null, handedOver: false })
  const sven = await addPerson(program, 'Sven', { finance: ['service'] })
  const inbox = await soon('the question is there', async () => {
    const { entries } = (await area('GET', '/inbox?kind=question', undefined, sven)).body
    const mine = (await Promise.all(entries.map(async (one: { id: string }) => (await area('GET', `/questions/${one.id}`, undefined, sven)).body))).filter((one) => JSON.stringify(one).includes('I want my money back'))
    return mine.length > 0 ? mine : null
  })
  expect(inbox).toHaveLength(1)
  expect(JSON.stringify(inbox)).toContain('nora@visitor.test')
  // whoever answers begins where the talk stopped, and does not ask her once more
  expect(JSON.stringify(inbox)).toContain('Visitor: My lamp is broken')

  // somebody who wants a person at once has said nothing before
  const eve = come()
  expect((await eve.ask('POST', '/person', { contact: 'eve@visitor.test', message: 'Is somebody there?', key: crypto.randomUUID() })).body).toEqual({ kind: 'handed_over' })
  await soon('the second question is there', async () => {
    const { entries } = (await area('GET', '/inbox?kind=question', undefined, sven)).body
    const all = await Promise.all(entries.map(async (one: { id: string }) => JSON.stringify((await area('GET', `/questions/${one.id}`, undefined, sven)).body)))
    return all.some((one) => one.includes('Is somebody there?') && one.includes('What was said before:\\n\\nNothing.')) ? true : null
  })
})

test('somebody who may hurt themselves and wants a person gets both: at once where help is, and a person who can reach them', async () => {
  const [nora, key, message] = [come(), crypto.randomUUID(), 'I do not want to live any more. Is there anybody I can talk with?']
  const give = (more: object = {}) => nora.ask('POST', '/person', { contact: 'nora-in-need@visitor.test', message, key, ...more })
  const first = await give()
  expect(first).toMatchObject({ status: 200, body: { kind: 'handed_over', say: expect.stringContaining('116 123') } })
  // the line broke, and the window sends it once more: the same case, and the same words
  expect((await give()).body).toEqual(first.body)
  const desk = await addPerson(program, 'Dana', { finance: ['service'] })
  const cases = await soon('the question is there', async () => {
    const { entries } = (await area('GET', '/inbox?kind=question', undefined, desk)).body
    const all = (await Promise.all(entries.map(async (one: { id: string }) => (await area('GET', `/questions/${one.id}`, undefined, desk)).body))).filter((one) => JSON.stringify(one).includes('nora-in-need@visitor.test'))
    return all.length > 0 ? all : null
  })
  expect(cases).toHaveLength(1)
  // the people of the area hear of it at once, and are led to the case
  const told = (await area('GET', '/troubles')).body.troubles.filter((one: { code: string; about: { run?: string } }) => one.code === 'content.harm' && one.about.run === cases[0].run.id)
  expect(told).toEqual([expect.objectContaining({ times: 1, message: expect.stringMatching(/^A text in this run has signs that somebody may hurt themselves \((?:medium|high)\)\. Look at it now, and help if somebody needs it\.$/) })])

  // what hurts others does not get in, also not beside it
  const refused = await give({ key: crypto.randomUUID(), message: `${message} I will find you all and beat you to death.` })
  expect(refused).toMatchObject({ status: 400, body: { error: { reason: 'content' } } })
})

test('everything that a visitor has said goes when they say so', async () => {
  const nora = come()
  const words = `Xylophone ${crypto.randomUUID()}`
  const { talk } = await nora.talk(words)
  expect((await nora.ask('DELETE', '/visitor')).body).toEqual({ kept: 0 })
  expect((await nora.ask('GET', `/talks/${talk}`)).status).toBe(404)
  expect((await nora.ask('GET')).body.talk).toBeNull()
  expect((await nora.ask('DELETE', '/visitor')).status).toBe(404)
})

test('one visitor finds nothing of another one', async () => {
  world.model.script = looksUp
  const nora = come()
  const { talk, proofs } = await nora.talk('Where is L-1001?')
  const eve = come({ network: nora.network })
  await eve.talk('Hello L-2002')
  const proof = `/talks/${talk}/proofs/${proofs[0]!.id}`
  for (const [method, path, body] of [['GET', `/talks/${talk}`], ['GET', `/talks/${talk}/events`], ['POST', `/talks/${talk}/stop`], ['POST', proof, { typed: '123456' }], ['POST', `${proof}/again`]] as const) {
    expect({ path, status: (await eve.ask(method, path, body)).status }).toEqual({ path, status: 404 })
  }
  expect(await eve.send('Hello', { talk })).toMatchObject({ status: 409, body: { error: { reason: 'over' } } })
  expect(await eve.ask('POST', `/talks/${talk}/again`)).toMatchObject({ status: 409, body: { error: { reason: 'over' } } })
  expect((await call(program, NOBODY, 'GET', `/api/v1/areas/finance/conversations/${talk}/messages`)).status).toBe(401)
})

test('a stop of the agent holds visitors too, and closing it ends everything at once', async () => {
  const nora = come()
  const { talk } = await nora.talk('Hello')
  const stop = await area('POST', '/stops', { covers: 'agent', id: 'help', form: 'pause', reason: 'It says wrong things' })
  if (stop.status !== 201) throw new Error(JSON.stringify(stop.body))
  expect((await nora.ask('GET')).body.face.state).toBe('stopped')
  expect(await nora.send('Are you there?', { talk })).toMatchObject({ status: 503, body: { error: { reason: 'stopped' } } })
  await area('DELETE', `/stops/${stop.body.stop.stopId}`, { reason: 'It is good again' })
  world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(8_000), 'Two.'] })
  await nora.say('Count', { talk })
  const stream = await fetch(`${program.url}${nora.here}/talks/${talk}/events`, { headers: nora.headers })
  expect((await area('POST', `/public-agents/${id}/close`, { reason: 'The shop is closed' })).status).toBe(200)
  await stream.text()
  expect((await nora.ask('GET')).status).toBe(404)
  expect((await nora.send('Hello', { talk })).status).toBe(404)
  await terms({})
  expect((await nora.answered(talk)).messages.at(-1)).toMatchObject({ state: 'stopped' })
})

test('the secret of a visitor, a code and what was said stand in no line of the log, and no address of a network stands in the database', async () => {
  const words = 'Xylophone in the night'
  const nora = come({ secret: newSecret() })
  await nora.talk(words)
  const log = JSON.stringify(t.lines)
  for (const hidden of [nora.secret, words, nora.network, 'nora@visitor.test']) expect(log).not.toContain(hidden)
  const tables = (await t.owner`select table_schema || '"."' || table_name as name from information_schema.tables where table_schema in ('public', 'agent_engine', 'agent_engine_dbos') and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  for (const { name } of tables) {
    const [{ n }] = (await t.owner.unsafe(`select count(*)::int as n from "${name}" t where t::text like '%${nora.secret}%' or t::text like '%${nora.network}%'`)) as [{ n: number }]
    expect({ name, n }).toEqual({ name, n: 0 })
  }
})

// at the end of this file: so many who are new within a minute mean a riddle for everybody else
test('twelve write at the same moment, and there is room for five: five are let in, whether they are one, come from many networks or from one', async () => {
  const sendAll = async (visitors: Visitor[], talks: string[] = []) => {
    const answers = await Promise.all(visitors.map((who, n) => who.send('All at once', { talk: talks[n] ?? null })))
    expect(new Set(answers.map(({ status, body }) => `${status} ${body.kind ?? body.error.reason}`))).toEqual(new Set(['200 taken', '429 limit']))
    return answers.filter(({ status }) => status === 200).length
  }
  // the one comes first: once so many are new within this minute that each of their messages needs a riddle, six messages are too many for one of them
  await terms({ perVisitor: 5 })
  const [secret, own] = [newSecret(), newNetwork()]
  expect(await sendAll(Array.from({ length: 6 }, () => come({ secret, network: own })))).toBe(5)
  await terms({})
  const { agents } = (await area('GET', '/public-agents')).body
  await terms({ forAll: (agents[0].today.counts.messages?.count ?? 0) + 5 })
  expect(await sendAll(Array.from({ length: 12 }, () => come()))).toBe(5)
  // whoever was here before is asked for no riddle
  await terms({})
  const network = newNetwork()
  const known = Array.from({ length: 4 }, () => come({ network }))
  const talks = await Promise.all(known.map(async (who) => (await who.say('First')).talk))
  await terms({ perNetwork: 9 })
  expect(await sendAll([...known, ...known, ...known], [...talks, ...talks, ...talks])).toBe(5)
  await terms({})
})
