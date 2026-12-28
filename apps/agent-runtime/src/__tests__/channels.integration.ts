/**
 * People of a chat program and the agents of an area (CHN-1), over HTTP: a made-up chat program sends its events to the program, and a browser
 * goes the whole way from the link of the bot through the sign-in of the company to the first answer.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Turn } from '@nexgile/agent-runtime/channels'
import { saying } from '@nexgile/agent-runtime/channels/testing'
import { listAreaEvents, linkChannelPerson, listTroubles, setGroupRoles, takeEveryRole } from '@nexgile/agent-runtime/store'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import type { Program } from '../program.ts'
import { TestBrowser, type Visit } from './browser.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { madeUpChannels, type MadeUpChannels, seenThere, sendEvent, withChannels } from './made-up-channels.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const PEOPLE = { mia: { email: 'mia@acme.test', name: 'Mia Member' }, eddie: { email: 'eddie@acme.test', name: 'Eddie Editor' }, nora: { email: 'nora@acme.test', name: 'Nora New' } }

let service: FakeSignIn
let t: TestInstallation
let program: Program
let made: MadeUpChannels
let address: string
let admin: TestCaller
let keys = 0

beforeAll(async () => {
  service = await startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: Object.values(PEOPLE) })
  let behind = ''
  // the program learns its port when it listens, and its address stands in the settings before
  const front = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => fetch(new URL(new URL(request.url).pathname + new URL(request.url).search, behind), { method: request.method, headers: request.headers, body: request.body, redirect: 'manual', decompress: false }) })
  address = `${front.url.origin}/agents`
  t = await createInstallation((text) =>
    withChannels(text).replace('https://tools.example.com/agents', address).replace('https://sign-in.example.com', service.issuer).replace('administrator: { people: [owner@acme.test] }\n', `administrator: { people: [owner@acme.test] }\n      operator: { people: [${PEOPLE.mia.email}, ${PEOPLE.eddie.email}] }\n`))
  made = madeUpChannels()
  program = await t.start({ fetch: (url, init) => fetch(url, init), channels: made })
  behind = program.url
  admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await service?.close()
})
beforeEach(() => {
  made.chat.sent.length = 0
  made.talks.offered = [{ id: 'help.desk', title: 'Help desk' }]
})

/** A person of the chat program who nobody has seen before, in a chat with the bot. */
const somebody = (name: string) => {
  const id = `T1/${crypto.randomUUID()}`
  const [dm, group] = [`dm:${id}`, `group:${id}`]
  const writes = async (text: string, more: { place?: string; key?: string; language?: 'en' | 'de' } = {}) => {
    const place = more.place ?? dm
    const response = await sendEvent(program, made.chat.event({ key: more.key ?? `e${(keys += 1)}`, person: { id, name }, place: { id: place, isPrivate: place === dm }, text, language: more.language ?? 'en' }))
    expect([response.status, await response.text()]).toEqual([200, ''])
  }
  const hears = async (count: number, place = dm) => {
    await until(`${count} messages in ${place}`, async () => made.chat.in(place).length >= count)
    return made.chat.in(place)
  }
  /** The newest link that the bot has given. */
  const link = async (count = 1): Promise<string> => {
    await hears(count)
    const [button] = made.chat.sent.filter(({ place }) => place === dm).at(-1)!.message.buttons!
    return (button as { link: string }).link
  }
  return { id, dm, group, writes, hears, link }
}

const atService = (url: string) => url.startsWith(`${service.issuer}/authorize`)
/** Opens the address and signs in as this person when the service asks. */
async function openAs(browser: TestBrowser, url: string, email: string): Promise<Visit> {
  const visit = await browser.open(url, atService)
  return atService(visit.url) ? browser.open(`${visit.url}&login_hint=${encodeURIComponent(email)}`) : visit
}
const unescaped = (text: string): string => text.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
/** What a person reads on a small page. */
const words = ({ text }: Pick<Visit, 'text'>): string => unescaped(text.replace(/^[^]*<main>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim()
const formOf = ({ text }: Visit): string => new URL(unescaped(/<form method="post" action="([^"]+)">/.exec(text)![1]!), address).href
const otherOf = ({ text }: Visit): string => new URL(unescaped(/<a href="([^"]+)">/.exec(text)![1]!), address).href
async function press(browser: TestBrowser, visit: Visit, origin = new URL(address).origin): Promise<{ status: number; text: string; to: string }> {
  const response = await browser.send(formOf(visit), { method: 'POST', headers: { origin } })
  return { status: response.status, text: await response.text(), to: response.headers.get('location') ?? '' }
}
const codeOn = ({ text }: { text: string }): string => /<p class="code">([^<]+)<\/p>/.exec(text)![1]!

describe('from the first message to the first answer', () => {
  test('Mia writes, gets the link, signs in, writes the number, and her question is answered', async () => {
    const mia = somebody('Mia M.')
    await mia.writes('What is open for ACME?')
    const link = await mia.link()
    expect(link).toStartWith(`${address}/channel-link?area=finance&link=`)
    expect(await mia.hears(1)).toEqual(['First we have to know who you are. Sign in once with your company account, within the next 10 minutes. Until then you get no answers here.'])

    const browser = new TestBrowser()
    const { way } = await browser.open(link, atService)
    // the service asks who it is, also when somebody is signed in there
    expect(new URL(way.at(-1)!).searchParams.get('prompt')).toBe('login')
    const page = await openAs(browser, link, PEOPLE.mia.email)
    expect([page.status, words(page)]).toEqual([200, 'Is this you? In Made-up chat Mia M. acme-dev Signed in here Mia Member mia@acme.test If both are you, link them. From then on, the agents answer you there, with the rights that you have here. Yes, link both This is not me: sign in as somebody else Did somebody else send you this link? Then close this page. It belongs to the person to whom the bot gave it.'])
    expect(page.headers.get('content-security-policy')).toContain("form-action 'self'")

    const claimed = await press(browser, page)
    expect([claimed.status, words(claimed)]).toEqual([200, expect.stringMatching(/^Now write this number to the bot .* \d{3} \d{3} It holds until \d\d:\d\d and works once\./)])
    // the page alone links nobody, and the number has to be the right one
    const code = codeOn(claimed)
    await mia.writes(`${(Number(code[0]) + 1) % 10}${code.slice(1)}`)
    expect((await mia.hears(2)).at(-1)).toBe('This is not the number that the page shows. Look at it again.')
    // with two agents in the channel, the bot asks once who should answer
    made.talks.offered = [{ id: 'help.desk', title: 'Help desk' }, { id: 'refunds.agent', title: 'Refunds' }]
    await mia.writes(code)
    expect((await mia.hears(4)).slice(2)).toEqual(['You are linked with the account of Mia Member. I am looking at your question now.', expect.stringMatching(/^Who should answer\? Choose one, or write the number\./)])
    await mia.writes('1')
    expect((await mia.hears(5)).at(-1)).toBe('About "What is open for ACME?"')
    await mia.writes('And for Globex?')
    expect((await mia.hears(6)).at(-1)).toBe('About "And for Globex?"')
    const { said } = made.talks
    expect(said.at(-1)).toMatchObject({ areaId: 'finance', agent: 'help.desk', channel: 'chat', seenBy: 'asker', person: { roles: ['operator'] } })
    const [event] = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, {}))).filter(({ type }) => type === 'channel.linked').slice(-1)
    expect(event).toMatchObject({ actor: { kind: 'person', id: said.at(-1)!.person.id }, details: { channel: 'chat', person: said.at(-1)!.person.id } })
    // the link has done its work
    expect(words(await browser.open(link))).toStartWith('This link does not work any more')
  })

  test('in German, for a browser and a chat program in German', async () => {
    const mia = somebody('Mia M.')
    await mia.writes('Hallo', { language: 'de' })
    const browser = new TestBrowser({ 'accept-language': 'de-DE,de;q=0.9,en;q=0.5' })
    const page = await openAs(browser, await mia.link(), PEOPLE.mia.email)
    expect([page.text.includes('<html lang="de">'), words(page)]).toEqual([true, expect.stringContaining('Sind Sie das? In Made-up chat Mia M. acme-dev Hier angemeldet Mia Member mia@acme.test')])
    expect(words(await press(browser, page))).toMatch(/^Schreiben Sie dem Bot jetzt diese Zahl .* \d{3} \d{3} Sie gilt bis \d\d:\d\d und nur einmal\./)
  })
})

describe('whose account is linked', () => {
  test('two people share a computer: whoever is signed in there is asked again, and the page shows who it is before anything is linked', async () => {
    const browser = new TestBrowser()
    await openAs(browser, `${address}/sign-in`, PEOPLE.eddie.email)
    const mia = somebody('Mia M.')
    await mia.writes('Hello')
    // Eddie is signed in here, and Mia opens her link
    const { url } = await browser.open(await mia.link(), atService)
    expect(atService(url)).toBe(true)
    const page = await openAs(browser, await mia.link(), PEOPLE.eddie.email)
    expect(words(page)).toContain('Signed in here Eddie Editor eddie@acme.test')
    // "This is not me"
    const right = await openAs(browser, otherOf(page), PEOPLE.mia.email)
    expect(words(right)).toContain('In Made-up chat Mia M. acme-dev Signed in here Mia Member mia@acme.test')
    // with this session the page does not ask a second time
    expect((await browser.open(await mia.link(), atService)).status).toBe(200)
  })

  test('a session from before the link is not enough, also when somebody sends the form by hand', async () => {
    const before = await addPerson(program, 'Eddie', { finance: ['operator'] })
    await Bun.sleep(5)
    const mia = somebody('Mia M.')
    await mia.writes('Hello')
    const link = new URL(await mia.link()).searchParams.get('link')!
    const answer = await call(program, before, 'POST', `${AREA}/my-channel-links?${new URLSearchParams({ link })}`)
    expect([answer.status, answer.headers.get('location')]).toEqual([303, `/agents/sign-in?again=1&to=${encodeURIComponent(`/channel-link?area=finance&link=${link}`)}`])
  })

  test('somebody without a role in the area is told so, and not who has got the link', async () => {
    const mia = somebody('Mia M.')
    await mia.writes('Hello')
    const browser = new TestBrowser()
    const page = await openAs(browser, await mia.link(), PEOPLE.nora.email)
    expect([page.status, words(page)]).toEqual([403, expect.stringMatching(/^You cannot be linked with this account The account of Nora New has no role in the area to which this bot belongs\./)])
    expect(page.text).not.toContain('Mia')
    // the form by hand says no more than for an area that is not there
    const { status } = await browser.send(`${address}${AREA}/my-channel-links?${new URLSearchParams({ link: new URL(await mia.link()).searchParams.get('link')! })}`, { method: 'POST', headers: { origin: new URL(address).origin } })
    expect(status).toBe(404)
  })

  test('a page of another site cannot press the button', async () => {
    const mia = somebody('Mia M.')
    await mia.writes('Hello')
    const browser = new TestBrowser()
    const page = await openAs(browser, await mia.link(), PEOPLE.mia.email)
    expect((await press(browser, page, 'https://elsewhere.example.com')).status).toBe(403)
  })

  test('a link that was used, is too old, was changed or is of another area leads nowhere, and asks for no sign-in', async () => {
    const mia = somebody('Mia M.')
    await mia.writes('Hello')
    const url = new URL(await mia.link())
    const with_ = (name: string, value: string) => Object.assign(new URL(url), { search: new URLSearchParams({ ...Object.fromEntries(url.searchParams), [name]: value }).toString() }).href
    const browser = new TestBrowser()
    for (const other of [with_('area', 'sales'), with_('area', 'nowhere'), with_('link', `${url.searchParams.get('link')}x`), with_('link', '')]) {
      const { status, text, way } = await browser.open(other)
      expect([status, way.length, words({ text })]).toEqual([400, 1, expect.stringMatching(/^This link does not work any more It was used already, is older than ten minutes, or you have a newer one\./)])
    }
    await t.owner`update channel_offers set ends_at = now() - interval '1 second' where ended_at is null`
    expect((await browser.open(url.href)).status).toBe(400)
  })

  test('a name with signs of HTML, of another direction and of 200 letters stays a name', async () => {
    const odd = `<b>"Zoë"</b> مرحبا 🎈 ${'n'.repeat(170)}`
    const one = somebody(odd)
    await one.writes('Hello')
    const page = await openAs(new TestBrowser(), await one.link(), PEOPLE.mia.email)
    expect(page.text).not.toContain('<b>')
    expect(unescaped(/In Made-up chat<\/dt><dd><strong><bdi>([^]*?)<\/bdi>/.exec(page.text)![1]!)).toBe(odd)
  })
})

describe('the address for events', () => {
  test('says the same to everybody who proves nothing: a wrong secret, an old event, another area and a channel that is not there', async () => {
    const event = (more?: Parameters<MadeUpChannels['chat']['event']>[1]) => made.chat.event({ key: `e${(keys += 1)}`, text: 'Hello' }, more)
    const answers = [
      await sendEvent(program, event({ secret: 'another one' })), await sendEvent(program, event({ at: new Date(Date.now() - 6 * 60_000) })), await sendEvent(program, event(), { place: 'sales' }), await sendEvent(program, event(), { place: 'nowhere' }),
      await sendEvent(program, event(), { place: '%00' }), await sendEvent(program, event(), { channel: 'other' }), await sendEvent(program, { ...event(), body: new Uint8Array() }),
    ]
    const said = await Promise.all(answers.map(async (one) => [one.status, ((await one.json()) as { error: { message: string } }).error.message]))
    expect(new Set(said.map(String)).size).toBe(1)
    expect(said[0]![0]).toBe(401)
    expect(await program.runtime.store.inArea('finance', (tx) => listTroubles(tx, {}))).toContainEqual(expect.objectContaining({ code: 'channel.refused', message: expect.stringContaining('An event for the channel "Made-up chat" was refused.') }))
    const { body } = await call(program, admin, 'GET', `${AREA}/channels`)
    expect(body.channels[0].refused).toBeGreaterThan(0)
  })

  test('refuses another type and a large body before it looks at it', async () => {
    const event = made.chat.event({ key: 'large', text: 'x' })
    expect((await sendEvent(program, event, { type: 'text/plain' })).status).toBe(415)
    expect((await sendEvent(program, { ...event, body: new Uint8Array(1024 * 1024 + 1) })).status).toBe(413)
  })

  test('the same event five times makes one answer', async () => {
    const mia = somebody('Mia M.')
    await Promise.all(Array.from({ length: 5 }, () => mia.writes('Hello', { key: 'five times' })))
    await mia.hears(1)
    await mia.writes('Hello', { key: 'five times' })
    await Bun.sleep(300)
    expect(await mia.hears(1)).toHaveLength(1)
  })

  test('50 events a second are answered in less than 500 ms, after they were written down', async () => {
    const ms: number[] = []
    const people = Array.from({ length: 25 }, (_, n) => somebody(`Person ${n}`))
    const all: Array<Promise<void>> = []
    for (let n = 0; n < 250; n++) {
      all.push((async () => {
        const began = performance.now()
        await people[n % 25]!.writes(`Question ${n}`)
        ms.push(performance.now() - began)
      })())
      await Bun.sleep(20)
    }
    await Promise.all(all)
    ms.sort((a, b) => a - b)
    const p95 = ms[Math.floor(ms.length * 0.95)]!
    console.log(`[CHN-1] 250 events, 50 a second: p50 ${Math.round(ms[125]!)} ms, p95 ${Math.round(p95)} ms, longest ${Math.round(ms.at(-1)!)} ms`)
    expect(p95).toBeLessThan(500)
  }, 30_000)
})

describe('the page Channels', () => {
  test('says how each channel is, who answers there and how many people are linked', async () => {
    await until('the bot has said who it is', async () => (await call(program, admin, 'GET', `${AREA}/channels`)).body.channels[0].state === 'works')
    const { status, body } = await call(program, admin, 'GET', `${AREA}/channels`)
    expect([status, body.channels]).toEqual([200, [expect.objectContaining({
      channel: 'chat', title: 'Made-up chat', state: 'works', bot: 'Finance agents', place: 'acme-dev', address: `${address}/api/v1/channels/chat/finance`,
      agents: [{ id: 'help.desk', title: 'Help desk' }, { id: 'refunds.agent', title: null }], lastAt: expect.any(String),
    })]])
    expect(body.channels[0].linked).toBeLessThanOrEqual(body.channels[0].people)
  })

  test('lists who is who, page by page, and finds somebody by both names', async () => {
    const [zoe, ben] = [await addPerson(program, 'Zoe Zimmer', { finance: ['approver'] }), await addPerson(program, 'Ben Berg', { finance: ['approver'] })]
    const at = (seconds: number) => new Date(Date.now() + 60_000 + seconds * 1000)
    await seenThere(program, { name: 'zz.top', person: zoe.id, at: at(3) })
    await seenThere(program, { name: 'zz.berg', person: ben.id, at: at(2) })
    await seenThere(program, { name: 'zz.nobody', at: at(1) })
    const list = async (query: Record<string, string>) => (await call(program, admin, 'GET', `${AREA}/channel-links?${new URLSearchParams(query)}`)).body as { links: Array<{ name: string; person: { name: string } | null }>; next: string | null }
    const names = ({ links }: { links: Array<{ name: string; person: { name: string } | null }> }) => links.map(({ name, person }) => [name, person?.name ?? null])
    const first = await list({ search: 'zz.', limit: '2' })
    expect(names(first)).toEqual([['zz.top', 'Zoe Zimmer'], ['zz.berg', 'Ben Berg']])
    const second = await list({ search: 'zz.', limit: '2', after: first.next! })
    expect([names(second), second.next]).toEqual([[['zz.nobody', null]], null])
    expect(names(await list({ search: 'ZIMMER' }))).toEqual([['zz.top', 'Zoe Zimmer']])
    expect(names(await list({ search: 'zz.', state: 'not_linked' }))).toEqual([['zz.nobody', null]])
    expect(names(await list({ search: 'zz.', channel: 'other' }))).toEqual([])
    expect(names(await list({ search: 'zz%' }))).toEqual([])
  })

  test('an administrator undoes a link at once, and a new one asks for a new sign-in; nobody undoes that of somebody else as their own', async () => {
    const mia = somebody('Mia M.')
    await mia.writes('Hello')
    const browser = new TestBrowser()
    await mia.writes(codeOn(await press(browser, await openAs(browser, await mia.link(), PEOPLE.mia.email))))
    // the question from before the link is answered too
    await mia.hears(3)
    const { body } = await call(program, admin, 'GET', `${AREA}/channel-links?search=mia&limit=1`)
    const { id } = body.links[0]
    expect((await call(program, admin, 'DELETE', `${AREA}/my-channel-links/${id}`)).status).toBe(404)
    expect((await call(program, await addPerson(program, 'Sal', { sales: ['administrator'] }), 'DELETE', `/api/v1/areas/sales/channel-links/${id}`)).status).toBe(404)
    // both press at the same moment
    const pressed = await Promise.all([1, 2].map(() => call(program, admin, 'DELETE', `${AREA}/channel-links/${id}`)))
    expect(pressed.map(({ status }) => status).sort()).toEqual([204, 404])
    await Bun.sleep(5)
    await mia.writes('And now?')
    expect((await mia.hears(4)).at(-1)).toStartWith('First we have to know who you are.')
    expect(atService((await browser.open(await mia.link(4), atService)).url)).toBe(true)
    expect(made.talks.said.map(({ text }) => text)).not.toContain('And now?')
  })

  test('a person sees and undoes their own link, and no other one', async () => {
    const ada = await addPerson(program, 'Ada', { finance: ['finance-lead'] })
    const own = await seenThere(program, { name: 'ada.a', person: ada.id })
    await seenThere(program, { name: 'Somebody' })
    const mine = await call(program, ada, 'GET', `${AREA}/my-channel-links`)
    expect([mine.status, mine.body]).toEqual([200, { timeZone: 'Europe/Berlin', channels: [{ channel: 'chat', title: 'Made-up chat' }], links: [{ id: own, channel: 'chat', channelTitle: 'Made-up chat', name: 'ada.a', linkedAt: expect.any(String), lastAt: expect.any(String) }] }])
    expect((await call(program, ada, 'DELETE', `${AREA}/my-channel-links/${own}`)).status).toBe(204)
    expect((await call(program, ada, 'GET', `${AREA}/my-channel-links`)).body.links).toEqual([])
  })

  test('a test message comes to whoever asks for it, when the bot knows them', async () => {
    const send = async (language = 'en') => (await call(program, admin, 'POST', `${AREA}/channels/chat/test`, { language })).body
    expect(await send()).toEqual({ outcome: 'not_linked' })
    const link = await seenThere(program, { name: 'olivia', person: admin.id })
    expect(await send('de')).toEqual({ outcome: 'sent' })
    await until('it is there', async () => made.chat.in(`dm:T1/${link}`).length === 1)
    expect(made.chat.in(`dm:T1/${link}`)).toEqual(['Das ist eine Testnachricht des Bereichs Finance. Olivia hat sie aus der Console geschickt.'])
    expect((await call(program, admin, 'POST', `${AREA}/channels/other/test`, { language: 'en' })).status).toBe(404)
  })

  test('whoever has left hears nothing from the next message on', async () => {
    const lee = await addPerson(program, 'Lee', { finance: ['operator', 'approver'] })
    const one = somebody('lee')
    await one.writes('Hello')
    await one.hears(1)
    const [{ id }] = (await t.owner`select id from channel_people where outside_id = ${one.id}`) as [{ id: string }]
    await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, id, lee.id, new Date()))
    await one.writes('Hello again')
    expect((await one.hears(2)).at(-1)).toBe('About "Hello again"')
    await program.runtime.store.asAdministrator((tx) => setGroupRoles(tx, lee.id, [], new Date()))
    await program.runtime.store.inArea('finance', (tx) => takeEveryRole(tx, lee.id))
    await one.writes('What is open?')
    expect((await one.hears(3)).at(-1)).toBe('You have no role in this area any more, so nobody answers you here.')
  })
})

test('in an area without channels, everything says that there are none, and in one with them each role sees what it may', async () => {
  const everything = await addPerson(program, 'Sue', { sales: ['administrator', 'operator', 'auditor'] })
  const paths = [['GET', '/channels'], ['GET', '/channel-links'], ['GET', '/my-channel-links'], ['DELETE', '/channel-links/x'], ['DELETE', '/my-channel-links/x'], ['POST', '/my-channel-links?link=x']] as const
  for (const [method, path] of paths) {
    const { status, body } = await call(program, everything, method, `/api/v1/areas/sales${path}`)
    expect([path, status, body.error.message]).toEqual([path, 404, 'Channels are switched off in this area.'])
    // for somebody of another area, this one is not there
    expect((await call(program, everything, method, `${AREA}${path}`)).body.error.message).toBe('There is no such area, or you have no role in it.')
  }
  const operator = await addPerson(program, 'Otto', { finance: ['operator'] })
  expect((await call(program, operator, 'GET', `${AREA}/channel-links`)).status).toBe(403)
  expect((await call(program, await addKey(program, 'finance', 'auditor'), 'GET', `${AREA}/channel-links`)).status).toBe(200)
})

test('nothing that somebody wrote, and no secret of a link, stands in the log or in clear words in the database', async () => {
  const one = somebody('Mia M.')
  await one.writes('The unusual word is Donaudampfschifffahrt')
  const link = new URL(await one.link()).searchParams.get('link')!
  await new TestBrowser().open(await one.link(), atService)
  const lines = JSON.stringify(t.lines)
  for (const secret of ['Donaudampfschifffahrt', link, 'made-up secret']) expect(lines).not.toContain(secret)
  const tables = (await t.owner`select tablename as name from pg_tables where schemaname = 'public' and tablename like 'channel%'`) as Array<{ name: string }>
  expect(tables).toHaveLength(8)
  for (const { name } of tables) expect(JSON.stringify(await t.owner.unsafe(`select to_jsonb(x)::text as row from ${name} x`))).not.toMatch(new RegExp(`Donaudampfschifffahrt|${link}`))
})

/** So long the database is away in the next test. 30 seconds were tried by hand. */
const AWAY_MS = Number(process.env.NEXGILE_TEST_AWAY_MS ?? 2000)
// the last two start the program anew
test('the database is away in the middle: what was taken is answered once, and what was not taken the chat program sends again', async () => {
  const before = program.runtime.settings
  await program.stop()
  const target = new URL(t.env.DB_URL!)
  const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = Object.assign(new URL(t.env.DB_URL!), { host: `127.0.0.1:${proxy.port}` }).toString()
  program = await t.start({ fetch: (url, init) => fetch(url, init), channels: { ...made, leaseMs: 3000 } }, { ...before, database: { url, ownerUrl: null, connections: 5 } })
  const mia = somebody('Mia M.')
  await mia.writes('Hello')
  await mia.hears(1)
  const { id: person } = await addPerson(program, 'Mia', { finance: ['operator'] })
  const [{ id }] = (await t.owner`select id from channel_people where outside_id = ${mia.id}`) as [{ id: string }]
  await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, id, person, new Date()))
  // an agent that is at work when the line goes. What a program was at when it lost the database, it takes up again when the time for one piece of work is over, a minute without this setting
  made.talks.answer = null
  await mia.writes('One', { key: 'away-1' })
  await until('the agent has it', () => made.talks.said.at(-1)?.text === 'One')
  proxy.stop()
  const second = made.chat.event({ key: 'away-2', person: { id: mia.id, name: 'Mia M.' }, place: { id: mia.dm, isPrivate: true }, text: 'Two' })
  const send = async () => (await sendEvent(program, second)).status
  expect(await send()).toBeGreaterThanOrEqual(500)
  const done = (text: string): Turn => ({ kind: 'done', answer: saying(`About "${text}"`) })
  for (const turn of made.talks.turns.values()) turn.turn = done(turn.said.text)
  made.talks.answer = ({ text }) => done(text)
  await Bun.sleep(AWAY_MS)
  const again = startTcpProxy({ host: target.hostname, port: Number(target.port) }, proxy.port)
  try {
    await until('the event is taken', async () => (await send()) === 200)
    expect(await mia.hears(3)).toEqual([expect.stringContaining('First we have to know'), 'About "One"', 'About "Two"'])
    expect(await send()).toBe(200)
    await Bun.sleep(300)
    expect(made.chat.in(mia.dm)).toHaveLength(3)
    await program.stop()
  } finally {
    again.stop()
  }
  program = await t.start({ fetch: (url, init) => fetch(url, init), channels: made }, before)
}, 90_000)

test('without the switch, an area has nothing of it: no route, no event, no message, and nobody at the chat program is asked', async () => {
  const link = (await call(program, admin, 'GET', `${AREA}/channel-links?limit=1`)).body.links[0].id as string
  const { areas, ...settings } = program.runtime.settings
  await program.stop()
  const other = madeUpChannels()
  other.chat.about = () => Promise.reject(new Error('Nobody asks'))
  program = await t.start({ fetch: (url, init) => fetch(url, init), channels: other }, { ...settings, areas: areas.map((area) => ({ ...area, features: [] })) })
  for (const [method, path] of [['GET', '/channels'], ['GET', '/channel-links'], ['DELETE', `/channel-links/${link}`], ['GET', '/my-channel-links']] as const) expect((await call(program, admin, method, `${AREA}${path}`)).status).toBe(404)
  expect((await sendEvent(program, other.chat.event({ key: 'off', text: 'Hello' }))).status).toBe(401)
  expect((await call(program, admin, 'GET', '/api/v1/me')).body.areas[0]).not.toHaveProperty('features')
  expect(other.chat.sent).toEqual([])
})
