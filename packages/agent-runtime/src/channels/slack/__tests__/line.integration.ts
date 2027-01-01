/** Socket mode (CHN-3): Slack cannot reach the Runtime, so the bot opens the line itself. The made-up Slack cuts it, ends it and refuses it as the real one does. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_SLACK_APP } from '../../../../../../infra/dev/fake-apps.ts'
import { listChannels, type Store } from '../../../store/index.ts'
import type { ChannelOfArea } from '../../desk.ts'
import { saying } from '../../testing/index.ts'
import { SlackLine } from '../index.ts'
import { buttonsIn, type SlackWorld, slackWorld, userOf } from './world.ts'

setDefaultTimeout(40_000)

const MIA = 'dm/mia'
let w: SlackWorld
let ends: AbortController
let work: Promise<void>
let ticks: Timer

beforeAll(async () => {
  w = await slackWorld()
  await w.give('ada', 'finance-lead')
})
afterAll(() => w.drop())
beforeEach(async () => {
  for (const table of ['channel_people', 'channel_events', 'channel_messages', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
  w.slack.reset()
  w.slack.clearFaults()
  w.slack.limits(false)
  // no address at all is entered there, as our file has none
  await w.setUp({ request_url: null, interactivity_url: null, commands_url: null, socket_mode: true })
  w.talks.said.length = w.heard.length = 0
  w.talks.turns.clear()
  w.talks.answer = ({ text, seenBy }) => ({ kind: 'done', answer: saying(`About ${text}`, { seenBy }) })
  w.clock.forward(60_000)
  // the clock of the test goes ten times as fast as that of the machine
  ticks = setInterval(() => w.clock.forward(100), 10)
})
afterEach(async () => {
  ends.abort()
  await work
  clearInterval(ticks)
  w.instead = null
})

/** The bot at work, as in the program. */
function begin(more: Parameters<SlackWorld['another']>[0] = {}, deps: Parameters<SlackWorld['another']>[2] = {}): void {
  w.another({ isOverSocket: true, signingSecret: () => Promise.resolve(null), ...more }, {}, deps)
  ends = new AbortController()
  work = w.desk.run(ends.signal)
}
const until = async (what: string, isTrue: () => boolean | Promise<boolean>, ms = 5000): Promise<void> => {
  for (const began = Date.now(); !(await isTrue()); await Bun.sleep(5)) if (Date.now() - began > ms) throw new Error(`${what}: not within ${ms} ms. ${JSON.stringify(w.said(MIA))}`)
}
const lines = (): number => (w.slack.state('slack') as { sockets: number }).sockets
const stands = (count = 1) => until(`${count} lines stand`, () => lines() === count)
const say = (text: string, more: object = {}) => w.slack.do('slack', 'say', { person: 'mia', text, ...more })
const state = async () => (await w.t.store.inArea('finance', listChannels)).find(({ kind }) => kind === 'slack')!.state
async function link(): Promise<void> {
  await say('Hello')
  await until('the link', () => buttonsIn(w.last(MIA)?.blocks).length === 1)
  const claimed = await w.desk.links.claim('finance', new URL(buttonsIn(w.last(MIA).blocks)[0]!.url!).searchParams.get('link')!, 'ada')
  await say(claimed.kind === 'claimed' ? claimed.code : '')
  await until('the answer to the first word', () => w.said(MIA).at(-1) === 'About Hello | Help desk')
}

describe('over a line that the Runtime has opened', () => {
  test('a question, a mention, a button, a command and the page of the bot come over it, and nothing over HTTP', async () => {
    begin()
    await stands()
    await link()
    await say('was it paid?', { channel: 'finance' })
    await until('the answer in the thread', () => w.said('finance').length === 1)
    w.talks.answer = null
    await w.slack.do('slack', 'command', { person: 'mia', channel: 'finance', command: '/agents', text: 'a long one' })
    await until('Stop', () => buttonsIn(w.last(MIA).blocks).length === 1)
    const { ts } = w.last(MIA)
    const channel = (w.slack.state('slack').channels as Array<{ id: string; type: string; members: string[] }>).find(({ type, members }) => type === 'im' && members.includes(userOf('mia')))!.id
    await w.slack.do('slack', 'press', { person: 'mia', channel, ts, action_id: 'choose:0' })
    await until('the end', () => w.said(MIA).at(-1)!.includes('This answer was stopped.'))
    await w.slack.do('slack', 'open_home', { person: 'mia' })
    await until('the page', () => w.home('mia') !== null)
    expect(w.heard).toEqual([])
    expect(await state()).toBe('works')
  })

  test('it is cut without a word again and again while people ask: every question is answered once', async () => {
    begin()
    await stands()
    await link()
    const asked = Array.from({ length: 40 }, (_, i) => `question ${i}`)
    const said: Array<Promise<unknown>> = []
    for (const [i, text] of asked.entries()) {
      said.push(say(text))
      await Bun.sleep(i % 7)
      if (i % 2 === 0) await w.slack.do('slack', 'refresh_sockets', { cut: true })
      if (i % 5 === 0) await stands()
    }
    await Promise.all(said)
    // what came over no line, or was not confirmed, comes again: at once, after a minute and after five
    await until('all answers', async () => {
      await w.slack.settle()
      return w.said(MIA).filter((one) => one.startsWith('About question')).length >= asked.length
    }, 20_000)
    expect(w.said(MIA).filter((one) => one.startsWith('About question')).sort()).toEqual(asked.map((text) => `About ${text} | Help desk`).sort())
    expect(w.talks.said.filter(({ text }) => text.startsWith('question'))).toHaveLength(asked.length)
  })

  test('Slack asks for a new line, as it does every few hours: the next one stands, and nothing is lost', async () => {
    begin()
    await stands()
    await link()
    for (let i = 0; i < 5; i++) {
      await w.slack.do('slack', 'refresh_sockets', { warn_ms: 100 })
      // the new one stands before the old one goes
      await stands(2)
      const began = performance.now()
      await Promise.all(['a', 'b', 'c'].map((one) => say(`question ${i}${one}`)))
      // nothing went over a line that was not there any more: that would come again after 3 seconds
      expect(performance.now() - began).toBeLessThan(1000)
      await stands()
    }
    await until('all answers', () => w.said(MIA).filter((one) => one.startsWith('About question')).length === 15)
    expect(await state()).toBe('works')
  })

  test('an event that could not be written down is not confirmed, and comes again', async () => {
    let fails = 1
    const { store } = w.t
    const inArea: Store['inArea'] = (area, does, name) => (name === 'channels.keep' && fails-- > 0 ? Promise.reject(new Error('the database is away')) : store.inArea(area, does, name))
    begin({}, { store: new Proxy(store, { get: (all, name) => (name === 'inArea' ? inArea : Reflect.get(all, name) as unknown) }) })
    await stands()
    await say('Hello')
    await w.slack.settle()
    await until('the link', () => w.said(MIA).length === 1)
    expect(fails).toBeLessThan(0)
    expect((await w.sql<Array<{ n: number }>>`select count(*)::int as n from channel_events`)[0]!.n).toBe(1)
  })
})

describe('Slack does not open one', () => {
  test('the token of the app is missing or wrong: the page says so, and with the right one it works at once', async () => {
    let token: string | null = null
    begin({ appToken: () => Promise.resolve(token) })
    await until('no login', async () => (await state()) === 'login')
    token = 'xapp-another'
    await w.desk.lookAtBot('finance', 'slack')
    expect(await state()).toBe('login')
    token = DEV_SLACK_APP.appToken
    const began = performance.now()
    await w.desk.lookAtBot('finance', 'slack')
    expect(performance.now() - began).toBeLessThan(2000)
    expect(await state()).toBe('works')
    await stands()
  })

  test('an administrator switches socket mode off in Slack: the page says so, and it works again when it is on', async () => {
    begin()
    await stands()
    await w.slack.do('slack', 'app', { socket_mode: false })
    await until('the page says so', async () => (await state()) === 'login')
    expect(lines()).toBe(0)
    await w.slack.do('slack', 'app', { socket_mode: true })
    await w.desk.lookAtBot('finance', 'slack')
    await stands()
    expect(await state()).toBe('works')
  })

  test('Slack is away: it is tried again, less and less often, and the line stands when Slack is back', async () => {
    let isAway = true
    let tries = 0
    w.instead = (address) => {
      if (!isAway || !address.endsWith('apps.connections.open')) return null
      tries += 1
      return Promise.reject(new TypeError('fetch failed'))
    }
    begin()
    await until('two tries, and the page says so', async () => tries >= 2 && (await state()) === 'away')
    expect(tries).toBeLessThan(5)
    isAway = false
    await stands()
    await until('the page says so', async () => (await state()) === 'works')
  })
})

describe('the settings change', () => {
  test('another bot stands in its place, or none: the old line goes, and with the program all of them', async () => {
    const channels = new Map<string, ChannelOfArea[]>()
    begin({}, { channels })
    const first = w.channel
    channels.set('finance', [{ channel: first, agents: ['help.desk'] }])
    await stands()
    channels.set('finance', [])
    await stands(0)
    channels.set('finance', [{ channel: first, agents: ['help.desk'] }])
    await stands()
    ends.abort()
    await work
    await stands(0)
  })
})

describe('a line that broke in the middle', () => {
  test('says nothing, so it is asked, and another one is opened when it does not answer', async () => {
    class Silent extends EventTarget {
      readyState: number = WebSocket.OPEN
      asked = 0
      ping(): void {
        this.asked += 1
      }
      close(): void {
        this.terminate()
      }
      terminate(): void {
        this.readyState = WebSocket.CLOSED
        this.dispatchEvent(new Event('close'))
      }
      say(what: object): void {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(what) }))
      }
    }
    const opened: Silent[] = []
    const line = new SlackLine(() => {
      const socket = new Silent()
      opened.push(socket)
      queueMicrotask(() => socket.say({ type: 'hello' }))
      return Promise.resolve(socket as unknown as WebSocket)
    }, () => ({ kind: 'nothing' }), 20)
    ends = new AbortController()
    work = line.listen({ take: () => Promise.resolve(null), changed: () => {} }, ends.signal)
    await until('a second line', () => opened.length >= 2)
    expect(opened[0]).toMatchObject({ readyState: WebSocket.CLOSED, asked: 1 })
  })
})
