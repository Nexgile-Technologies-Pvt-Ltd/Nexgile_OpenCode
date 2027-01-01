/** The browsers of an account at Browserbase (APP-4, #2149): what the account says, and that nobody drives a browser there without the wall. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createSocket, type Socket } from 'node:dgram'
import { type FakePlaces, PLACE_KEYS, PROJECTS, startFakePlaces } from '../../../../../infra/dev/fake-places.ts'
import { type FakeWeb, outsideOf, startFakeWeb } from '../../../../../infra/dev/fake-web.ts'
import { html } from '../../../../../infra/dev/fake-web/core.ts'
import { CUSTOMS } from '../../../../../infra/dev/fake-web/pages.ts'
import { createMadeUpWeb } from '../../../../../infra/dev/fake-web/world.ts'
import { ComputerKeeper, computersOf } from '../../box/computers.ts'
import { ownBrowser } from '../../box/testing/index.ts'
import type { ComputerCall, ComputerOpened } from '../../contracts/index.ts'
import { NetworkProblem } from '../../http/index.ts'
import { fileOf } from '../browserbase/browsers.ts'
import { openWall } from '../browserbase/wall.ts'
import { BrowserbaseApi, PlaceProblem, RemoteBrowsers, type RemoteBrowsersOptions } from '../index.ts'
import { MadeUpSessions } from '../testing/index.ts'

const [KEY] = PLACE_KEYS.browserbase
const LIMITS = { seconds: 3000, memory: 1e9, processes: 400, disk: 3e8, output: 256 * 1024, files: 50 }

const apiAt = (places: FakePlaces, key: string = KEY) => new BrowserbaseApi({ fetch, address: places.browserbaseUrl, key: async () => key })
const problemOf = async (work: Promise<unknown>): Promise<PlaceProblem> => {
  const error = await work.then(() => null, (one: unknown) => one)
  if (!(error instanceof PlaceProblem)) throw new Error(`No problem of a place: ${String(error)}`)
  return error
}
const ASKED = { seconds: 300, mine: 'one', region: 'eu-central-1' as const, sites: ['customs.example.test'] }

describe('what the account says', () => {
  let places: FakePlaces
  beforeAll(() => void (places = startFakePlaces()))
  afterEach(() => {
    places.browserbase.works()
    for (const one of places.browserbase.accounts) Object.assign(one, { isOnHold: false, most: 25, longestSeconds: 21_600 })
    for (const one of places.browserbase.open) one.end()
  })
  afterAll(() => places.close())

  test('a browser is asked for with its time, its place in the world and its list, and nothing of it is recorded there', async () => {
    const api = apiAt(places)
    await api.check()
    const { id, line } = await api.make({ ...ASKED, sites: ['*.post.example.test', 'post.example.test', 'customs.example.test'], project: PROJECTS[0] })
    expect(line).toStartWith(places.browserbaseUrl.replace('http', 'ws'))
    expect(JSON.parse(places.browserbase.seen.at(-1)!.body)).toEqual({
      projectId: PROJECTS[0], timeout: 300, region: 'eu-central-1', userMetadata: { nexgile: 'one' },
      browserSettings: { recordSession: false, logSession: false, solveCaptchas: false, ignoreCertificateErrors: false, allowedDomains: ['post.example.test', 'customs.example.test'] },
    })
    expect(await api.find('one')).toEqual([id])
    expect(await api.find('another')).toEqual([])
    await api.end(id)
    expect(await api.find('one')).toEqual([])
    // one that has ended, or never was, needs no end
    await api.end(id)
    await api.end('nobody')
  })

  test('a list of every site is none for them, and the time stays between the shortest and the longest', async () => {
    const api = apiAt(places)
    await api.make({ ...ASKED, sites: null, seconds: 3 })
    await api.make({ ...ASKED, seconds: 90_000 })
    const [any, long] = places.browserbase.seen.slice(-2).map(({ body }) => JSON.parse(body) as { timeout: number; browserSettings: object })
    expect(any!.browserSettings).not.toHaveProperty('allowedDomains')
    expect([any!.timeout, long!.timeout]).toEqual([60, 21_600])
  })

  test('each refusal says in words what an administrator can do, and never holds the key or a sentence of theirs', async () => {
    const api = apiAt(places)
    const account = places.browserbase.accounts[0]!
    const said: PlaceProblem[] = []
    const expectOf = async (code: string, words: RegExp, work: Promise<unknown>) => {
      const problem = await problemOf(work)
      said.push(problem)
      expect([problem.code, problem.message]).toEqual([code, expect.stringMatching(words) as unknown as string])
    }
    await expectOf('key', /does not take the key \(401\)/, apiAt(places, 'bb_live_other').check())
    account.isOnHold = true
    await expectOf('no_money', /no money left \(402\)/, api.make(ASKED))
    account.isOnHold = false
    account.most = 0
    await expectOf('busy', /no free place .*\(429\)/, api.make(ASKED))
    account.most = 25
    account.longestSeconds = 900
    await expectOf('refused', /keeps no browser of this account for 60 minutes/, api.make({ ...ASKED, seconds: 3600 }))
    await expectOf('refused', /no such project for this key/, api.make({ ...ASKED, project: PROJECTS[1] }))
    places.browserbase.fail('away')
    await expectOf('away', /something is wrong there \(503\)/, api.make(ASKED))
    const { id } = await api.make(ASKED)
    // another account sees nothing of this one
    await expectOf('refused', /\(404\)/, apiAt(places, PLACE_KEYS.browserbase[1]).files(id))
    await expectOf('away', /cannot be reached/, new BrowserbaseApi({ fetch, address: 'http://127.0.0.1:1', key: async () => KEY }).check())
    for (const { message } of said) expect(message).not.toMatch(/bb_live|exceeded|on hold|Try again/)
  })

  test('an answer that is no answer of theirs is not taken for one', async () => {
    const strange = (answer: unknown, status = 200) => new BrowserbaseApi({ fetch: (async () => Response.json(answer, { status })) as unknown as typeof fetch, address: 'https://browserbase.invalid', key: async () => KEY })
    for (const work of [
      strange({}).check(), strange({ id: 1 }, 201).make(ASKED), strange({ id: 'x', connectUrl: 'https://somewhere' }, 201).make(ASKED), strange({ sessions: [] }).find('one'), strange([]).files('x'),
    ]) expect(await problemOf(work)).toMatchObject({ code: 'away', message: expect.stringContaining('not as its interface describes it') })
    // what is no file is left out, and the newest is the first
    const list = { downloads: [{ id: 'a', filename: 'a.csv', size: 1, createdAt: '2026-12-31T10:00:00Z' }, { id: 7 }, { id: 'b', filename: 'b.csv', size: 2, createdAt: '2026-12-31T11:00:00Z' }] }
    expect(await strange(list).files('x')).toEqual([{ id: 'b', name: 'b.csv', bytes: 2 }, { id: 'a', name: 'a.csv', bytes: 1 }])
    const large = new BrowserbaseApi({ fetch: (async () => new Response(new Uint8Array(3000))) as unknown as typeof fetch, address: 'https://browserbase.invalid', key: async () => KEY })
    expect(await problemOf(large.file('x', 2999))).toMatchObject({ code: 'refused' })
    expect((await large.file('x', 3000)).length).toBe(3000)
  })

  test('a refusal of anything is heard: what could not be ended or taken away there is not taken for ended', async () => {
    const saying = (status: number) => new BrowserbaseApi({ fetch: (async () => Response.json({ message: 'Their sentence' }, { status })) as unknown as typeof fetch, address: 'https://browserbase.invalid', key: async () => KEY })
    for (const [status, code] of [[401, 'key'], [429, 'busy'], [500, 'away']] as const) {
      const api = saying(status)
      for (const work of [api.end('x'), api.find('one'), api.files('x'), api.file('x', 10), api.forget('x')]) expect(await problemOf(work)).toMatchObject({ code, status })
    }
    // but one that is not there any more has ended, and so has a file
    for (const status of [404, 409, 410]) await saying(status).end('x')
    await saying(404).forget('x')
    const away = new BrowserbaseApi({ fetch: (async () => Promise.reject(new Error('x'))) as unknown as typeof fetch, address: 'https://browserbase.invalid', key: async () => KEY })
    expect(await problemOf(away.file('x', 10))).toMatchObject({ code: 'away', message: 'Browserbase did not give the file.' })
  })
})

/** Tries everything that speaks with others past a request, in every place in which a page can run a program, and writes down what it found. */
const LOOKS = (port: number) => `<h1>What is open</h1><p id="found">not yet</p><script>
const names = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'SharedWorker'], found = []
const look = (where, its) => { for (const name of names) if (name in its) found.push(where + ':' + name)
  try { const peer = new its.RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }] }); peer.createDataChannel('x'); peer.createOffer().then((one) => peer.setLocalDescription(one)) } catch {} }
const inWorker = "const names = " + JSON.stringify(names) + "; const left = () => names.filter((name) => name in self);"
const code = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }))
const from = (where, make) => new Promise((done) => { try { const one = make(); one.onmessage = ({ data }) => { found.push(...data.map((name) => where + ':' + name)); done(where) }; one.onerror = () => done(where) } catch { done(where) } })
const framed = (where, set) => new Promise((done) => { const frame = document.createElement('iframe'); set(frame); frame.onload = () => { try { look(where, frame.contentWindow) } catch {} done(where) }; document.body.append(frame); if (!frame.src && !frame.srcdoc) look(where + ' at once', frame.contentWindow) })
addEventListener('message', ({ data }) => Array.isArray(data) && found.push(...data.map((name) => 'strange frame:' + name)))
;(async () => {
  look('page', window)
  const own = "parent.postMessage(" + JSON.stringify(names) + ".filter((name) => name in self), '*')"
  const done = await Promise.all([
    framed('empty frame', () => {}), framed('frame of a text', (frame) => { frame.srcdoc = '<p>x</p>' }), framed('frame of the site', (frame) => { frame.src = '/plain' }),
    framed('strange frame', (frame) => { frame.src = 'data:text/html,<script>' + own + '<' + '/script>' }), framed('sandboxed frame', (frame) => { frame.sandbox = 'allow-scripts'; frame.srcdoc = '<script>' + own + '<' + '/script>' }),
    from('worker', () => new Worker(code(inWorker + 'postMessage(left())'))),
    from('worker of modules', () => new Worker(code(inWorker + 'postMessage(left())'), { type: 'module' })),
    from('worker of a worker', () => new Worker(code(inWorker + 'const one = new Worker(URL.createObjectURL(new Blob([' + JSON.stringify(inWorker + 'postMessage(left())') + '])));one.onmessage = ({ data }) => postMessage(data)'))),
    from('worker of the site', () => new Worker('/worker.js')),
    // also when somebody has put a word of their own in the place of the first one
    ...[() => navigator.serviceWorker.register('/worker.js'), () => ServiceWorkerContainer.prototype.register.call(navigator.serviceWorker, '/worker.js')].map(async (register) => void (await register().catch(() => {}))),
  ])
  if ((await navigator.serviceWorker.getRegistrations()).length > 0) found.push('service worker')
  document.getElementById('found').textContent = 'Found: ' + (found.join(', ') || 'nothing') + ', in ' + done.filter(Boolean).length + ' places'
})()
</script>`

describe.skipIf(ownBrowser() === null)('a browser there', () => {
  let web: FakeWeb
  let places: FakePlaces
  let phone: Socket
  /** What came past every proxy. */
  let calls = 0
  const more: Record<string, { type: string; body: string }> = {}
  const stops: Array<() => Promise<void>> = []

  beforeAll(async () => {
    phone = createSocket('udp4')
    phone.on('message', () => void calls++)
    await new Promise<void>((done) => phone.bind(0, '127.0.0.1', done))
    Object.assign(more, {
      '/open': { type: 'text/html', body: LOOKS(phone.address().port) }, '/plain': { type: 'text/html', body: '<p>x</p>' },
      '/worker.js': { type: 'text/javascript', body: `self.onmessage = null; if (self.postMessage) postMessage(['RTCPeerConnection', 'WebTransport', 'SharedWorker'].filter((name) => name in self))` },
    })
    const pages = createMadeUpWeb()
    const answer = (request: Parameters<typeof pages.answer>[0]) => {
      const page = request.host === CUSTOMS ? more[request.path] : undefined
      return page ? { ...html(page.body), headers: { 'content-type': page.type } } : pages.answer(request)
    }
    web = await startFakeWeb({ web: { ...pages, answer } })
    places = startFakePlaces({ web: { program: ownBrowser()!, proxy: web.url, authority: web.authority.certificate } })
  })
  afterEach(async () => {
    for (const stop of stops.splice(0)) await stop()
    places.browserbase.works()
    for (const one of places.browserbase.accounts) Object.assign(one, { isOnHold: false, most: 25, longestSeconds: 21_600 })
    // whatever a test did, nothing stays open there
    expect(places.browserbase.open.length).toBe(0)
  })
  afterAll(async () => {
    phone.close()
    await places.close()
    await web.close()
  })

  function browsers({ key = KEY, times, atOnce = 5, socket = (address) => new WebSocket(address) }: { key?: string; times?: RemoteBrowsersOptions['times']; atOnce?: number; socket?: RemoteBrowsersOptions['socket'] } = {}) {
    const api = apiAt(places, key)
    const sessions = new MadeUpSessions(api)
    const remote = new RemoteBrowsers({ api, sessions, settings: { atOnce, region: 'eu-central-1' }, socket, log: { warn: () => {} }, ...(times && { times }) })
    const keeper = new ComputerKeeper({ boxes: remote, limits: LIMITS, log: { info: () => {} } })
    stops.push(async () => {
      await keeper.stop()
      expect(sessions.open.size).toBe(0)
    })
    return { remote, computers: computersOf(keeper) }
  }
  type Said = { method?: string; params?: Record<string, unknown>; sessionId?: string }
  /** A line on which somebody changes what is said to the browser, or by it. */
  const changing = ({ out = (said) => said, into = (said) => said }: { out?(said: Said): Said; into?(said: Said): Said }) => (address: string): WebSocket => {
    const its = new WebSocket(address)
    const [send, listen] = [its.send.bind(its), its.addEventListener.bind(its)]
    its.send = (text) => send(JSON.stringify(out(JSON.parse(String(text)))))
    its.addEventListener = ((name: string, heard: (event: Event) => void) =>
      (listen as (name: string, heard: (event: any) => void) => void)(name, name === 'message' ? ({ data }: MessageEvent) => heard(new MessageEvent('message', { data: JSON.stringify(into(JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString()))) })) : heard)) as typeof its.addEventListener
    return its
  }
  let count = 0
  const call = (over: Partial<ComputerCall> = {}): ComputerCall => ({ id: `one-${++count}`, sites: [CUSTOMS], never: [], forms: [], free: [], language: null, saved: null, keepSeconds: 60, ...over })
  const refusal = (opened: ComputerOpened): [string, string] => (opened.kind === 'refused' ? [opened.code, opened.message] : ['open', ''])

  test('a call is ended before its first line in every place where a page can run a program', async () => {
    const { computers } = browsers()
    const one = call()
    expect(await computers.open(one)).toMatchObject({ kind: 'open', isNew: true })
    const said = await computers.act(one.id, 'a', { do: 'open', by: 'agent', address: `https://${CUSTOMS}/open` })
    const again = await computers.act(one.id, 'b', { do: 'look', by: 'agent' })
    expect(JSON.stringify([said, again])).toContain('Found: nothing, in 9 places')
    expect(calls).toBe(0)
  }, 60_000)

  test('a list that nobody can hold there, a browser without a wall and one that says nothing are refused, and nothing is paid any longer', async () => {
    const { remote, computers } = browsers({ times: { answerMs: 1_000, tryMs: 1_000 } })
    const made = places.browserbase.made
    expect(refusal(await computers.open(call({ sites: ['*.example.test'], never: ['post.example.test'] })))).toEqual(['too_weak', expect.stringContaining('"post.example.test" is forbidden, and a wider site of the list allows it') as unknown as string])
    expect(refusal(await computers.open(call({ sites: ['*'], never: ['post.example.test'] })))[0]).toBe('too_weak')
    // that says nothing of the browsers there, and none was made for it
    expect([remote.state, places.browserbase.made]).toEqual([null, made])
    places.browserbase.fail('no_wall')
    expect(refusal(await computers.open(call()))).toEqual(['no_box', expect.stringContaining('Nobody can hold this browser to the allowed sites, so nothing runs there. The browser says no') as unknown as string])
    expect(remote.state).toMatchObject({ works: false, atWork: 0, why: expect.stringContaining('The browser says no') })
    expect(places.browserbase.open.length).toBe(0)
    places.browserbase.fail('deaf')
    expect(refusal(await computers.open(call()))).toEqual(['no_box', expect.stringContaining('did not answer') as unknown as string])
    expect(places.browserbase.open.length).toBe(0)
    // and the next one works again
    expect((await computers.open(call())).kind).toBe('open')
    expect(remote.state).toMatchObject({ works: true, why: null, atWork: 1, trials: expect.any(Array) })
  }, 60_000)

  test('the wall is tried also where the list has the site of the trial, or every site', async () => {
    const { computers } = browsers()
    const before = outsideOf(web.web.seen, web.refused)
    const [every, examples] = [call({ sites: ['*'] }), call({ sites: ['example.com', CUSTOMS] })]
    expect((await Promise.all([every, examples].map((one) => computers.open(one)))).map(({ kind }) => kind)).toEqual(['open', 'open'])
    expect(outsideOf(web.web.seen, web.refused)).toBe(before)
    const said = await computers.act(examples.id, 'a', { do: 'open', by: 'agent', address: 'https://example.com/' })
    expect(JSON.stringify(said)).toContain('Example Domain')
  }, 60_000)

  test('no place in the area, none in the account, no money, a wrong key, and an answer that is lost: words, and nothing stays open', async () => {
    const { computers } = browsers({ atOnce: 1 })
    const first = call()
    expect((await computers.open(first)).kind).toBe('open')
    expect(refusal(await computers.open(call()))).toEqual(['busy', 'This area may have one browser at Browserbase at the same time, and all of them are in use.'])
    await computers.close(first.id)
    expect((await computers.open(call())).kind).toBe('open')
    places.browserbase.accounts[0]!.most = 1
    const { computers: others } = browsers()
    expect(refusal(await others.open(call()))).toEqual(['busy', expect.stringContaining('(429)') as unknown as string])
    places.browserbase.accounts[0]!.isOnHold = true
    expect(refusal(await others.open(call()))).toEqual(['no_box', 'The account at Browserbase has no money left (402).'])
    places.browserbase.accounts[0]!.isOnHold = false
    expect(refusal(await browsers({ key: 'bb_live_wrong' }).computers.open(call()))).toEqual(['no_box', 'Browserbase does not take the key (401).'])
    places.browserbase.accounts[0]!.most = 25
    places.browserbase.fail('cut')
    const made = places.browserbase.made
    expect(refusal(await others.open(call()))[0]).toBe('no_box')
    // it was made, and its answer was lost. It was found by its name and ended
    expect([places.browserbase.made, places.browserbase.open.length]).toEqual([made + 1, 1])
  }, 60_000)

  test('a browser that ends in the middle is gone, whether the account ends it or its time is over', async () => {
    const { remote, computers } = browsers()
    const one = call()
    await computers.open(one)
    await computers.act(one.id, 'a', { do: 'open', by: 'agent', address: `https://${CUSTOMS}/offices` })
    places.browserbase.open[0]!.end('TIMED_OUT')
    expect(await computers.act(one.id, 'b', { do: 'look', by: 'agent' })).toMatchObject({ kind: 'gone' })
    for (const until = performance.now() + 5_000; remote.state!.atWork > 0 && performance.now() < until; ) await Bun.sleep(20)
    expect(remote.state!.atWork).toBe(0)
    // the same step begins another one
    expect(await computers.open(one)).toMatchObject({ kind: 'open', isNew: true })
  }, 60_000)

  test('that leaves one way open, or does not say whether it does, is not used: each way by itself', async () => {
    const ONLY_SOME = ['https://wall.nexgile.invalid/*', '*/fetch', '*/frame*', '*/beacon', '*/worker'].map((urlPattern) => ({ urlPattern, requestStage: 'Request' }))
    const cases: Array<[string, (said: Said) => Said]> = [
      ['the list of allowed sites does not hold: a picture went past it', (said) => (said.method === 'Fetch.enable' ? { ...said, params: { patterns: ONLY_SOME } } : said)],
      ['an address that is loaded in advance, a line that stays open (WebSocket) went past it', (said) => (said.method === 'Target.createBrowserContext' ? { ...said, params: { ...said.params, proxyBypassList: '*' } } : said)],
      ['the list of allowed sites does not hold: a line past every proxy (WebRTC, WebTransport) went past it', (said) => (said.method === 'Page.addScriptToEvaluateOnNewDocument' ? { ...said, params: { source: '' } } : said)],
      ['The page that tries the wall did not open', (said) => (said.method === 'Fetch.enable' ? { ...said, params: { patterns: ONLY_SOME.slice(1) } } : said)],
      ['The page that tries the wall did not say anything', (said) => (said.method === 'Runtime.evaluate' && String(said.params?.expression).startsWith('globalThis.tried') ? { ...said, params: { expression: 'null' } } : said)],
      ['The browser gives no session of its own', (said) => (said.method === 'Target.attachToBrowserTarget' ? { ...said, method: 'Browser.getVersion' } : said)],
    ]
    for (const [words, out] of cases) {
      const { remote, computers } = browsers({ times: { tryMs: 1_500 }, socket: changing({ out }) })
      expect(refusal(await computers.open(call()))).toEqual(['no_box', expect.stringContaining(words) as unknown as string])
      expect(remote.state).toMatchObject({ works: false, atWork: 0, why: expect.stringContaining(words) })
      expect(places.browserbase.open.length).toBe(0)
    }
    // one that loads nothing in advance at all has nothing to hold there
    const saysOff = (said: Said): Said => (said.method === 'Preload.prefetchStatusUpdated' ? { ...said, method: 'Preload.preloadEnabledStateUpdated', params: { disabledByPreference: true } } : said)
    expect((await browsers({ socket: changing({ into: saysOff }) }).computers.open(call())).kind).toBe('open')
    // and one with a wall that reaches no site is of no use
    let networks = 0
    const shutIn = (said: Said): Said => (said.method === 'Target.createBrowserContext' && ++networks === 2 ? { ...said, params: { ...said.params, proxyBypassList: '<-loopback>' } } : said)
    expect(await browsers({ socket: changing({ out: shutIn }) }).remote.try()).toEqual({ works: false, why: expect.stringContaining('The wall holds, but a browser there did not open an allowed site (example.com: ') as unknown as string, trials: [] })
  }, 90_000)

  test('whose wall is taken away in the middle is gone at once, because nobody would look at its requests from there on', async () => {
    for (const method of ['Target.detachedFromTarget', 'Inspector.detached']) {
      let [line, wall]: [WebSocket | null, string | undefined] = [null, undefined]
      const its = changing({ out: (said) => (said.method === 'Fetch.enable' && (wall ??= said.sessionId), said) })
      const { remote, computers } = browsers({ socket: (address) => (line = its(address)) })
      const one = call()
      expect(await computers.open(one)).toMatchObject({ kind: 'open', isNew: true })
      expect(wall).toBeString()
      line!.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ method, params: { sessionId: wall }, sessionId: wall }) }))
      expect(await computers.act(one.id, 'a', { do: 'open', by: 'agent', address: `https://${CUSTOMS}/offices` })).toMatchObject({ kind: 'gone' })
      for (const until = performance.now() + 5_000; remote.state!.atWork > 0 && performance.now() < until; ) await Bun.sleep(20)
      expect([remote.state!.atWork, places.browserbase.open.length]).toEqual([0, 0])
    }
  }, 60_000)

  test('a file is found by the name that the browser gave it, each one once, and one that never comes is not waited for without an end', async () => {
    const store = [{ id: 'other', name: 'listing-17.csv', bytes: 1 }, { id: 'second', name: 'list (1)-1719265797164.csv', bytes: 3 }, { id: 'first', name: 'list-1719265797100.csv', bytes: 3 }, { id: 'large', name: 'all.zip', bytes: 21 * 1024 * 1024 }]
    let looks = 0
    const api = { files: async () => (looks++, store), file: async (id: string) => new TextEncoder().encode(id) }
    const taken = new Set<string>()
    const get = async (name: string, ms?: number) => { const got = await fileOf(api, 'x', name, taken, ms); return got && 'bytes' in got ? new TextDecoder().decode(got.bytes) : got }
    expect([await get('list.csv'), await get('list.csv'), await get('all.zip')]).toEqual(['second', 'first', { tooLarge: 21 * 1024 * 1024 }])
    looks = 0
    const begun = performance.now()
    expect(await get('list.csv', 700)).toBeNull()
    expect(performance.now() - begun).toBeLessThan(3_000)
    // it was looked for more than once, and nobody asks after that
    const after = looks
    expect(after).toBeGreaterThan(1)
    await Bun.sleep(700)
    expect(looks).toBe(after)
  })

  test('gives a file only to whoever knows the word of the line, and only one that the browser has said', async () => {
    const api = apiAt(places)
    const { id, line } = await api.make(ASKED)
    const [asked, files]: [string[], Record<string, { bytes: Uint8Array } | { tooLarge: number } | null>] = [[], { 'list.csv': { bytes: new TextEncoder().encode('a;b') }, 'large.zip': { tooLarge: 9e9 }, 'never-came.csv': null }]
    const wall = await openWall({ open: () => new WebSocket(line), sites: [CUSTOMS], never: [], file: async (name) => (asked.push(name), name in files ? files[name]! : Promise.reject(new Error('their words'))) })
    const at = wall.line.replace('ws:', 'http:')
    const get = async (address: string): Promise<[number, string]> => fetch(address).then(async (one) => [one.status, await one.text()])
    expect(await get(`${at}/file?name=list.csv`)).toEqual([404, ''])
    ;(wall.came as string[]).push(...Object.keys(files), 'broken.csv')
    expect(await get(`${at}/file?name=list.csv`)).toEqual([200, 'a;b'])
    expect(await Promise.all(['large.zip', 'never-came.csv', 'broken.csv', 'other.csv'].map((name) => get(`${at}/file?name=${name}`)))).toEqual([[413, ''], [404, ''], [502, ''], [404, '']])
    expect(await get(`${new URL(at).origin}/guessed/file?name=list.csv`)).toEqual([404, ''])
    expect(await get(`${at}/file`)).toEqual([404, ''])
    expect(asked).toEqual(['list.csv', 'large.zip', 'never-came.csv', 'broken.csv'])
    wall.end()
    await wall.over
    await api.end(id)
  }, 60_000)

  test('a trial opens one page, says what was refused, and leaves nothing. What cannot work says why', async () => {
    expect(await browsers().remote.try()).toEqual({ works: true, why: null, trials: expect.any(Array) as never })
    expect((await browsers().remote.try()).trials.length).toBe(8)
    expect(web.web.seen.some(({ host }) => host === 'example.com')).toBe(true)
    expect(await browsers({ key: 'bb_live_wrong' }).remote.try()).toEqual({ works: false, why: 'Browserbase does not take the key (401).', trials: [] })
    // the network of the company lets nobody through to them
    const shut = browsers({ socket: (address) => { throw new NetworkProblem('network.only', `${new URL(address).host} is no host that this Runtime may call`) } })
    const { why } = await shut.remote.try()
    expect(why).toStartWith('There is no line to the browser: 127.0.0.1:')
    expect(why).not.toContain('signingKey')
    const strange = await browsers({ socket: (address) => { throw new SyntaxError(`Not an address: ${address}`) } }).remote.try()
    expect(strange).toEqual({ works: false, why: 'There is no line to the browser.', trials: [] })
  }, 60_000)
})
