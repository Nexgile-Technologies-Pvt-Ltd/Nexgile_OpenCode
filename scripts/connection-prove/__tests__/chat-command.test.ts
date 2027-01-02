/** `bun run connection:prove slack-bot`, `teams-bot` and `telegram-bot`: the real program at a terminal, and a made-up person who does what it asks for (RDY-3). */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_TELEGRAM_BOT, type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { CHAT_PROGRAMS } from '../chat/bots.ts'
import { type Someone, SOMEONE } from './chat-person.ts'
import { programs, type Running } from './program.ts'

const apps: FakeApps = await startFakeApps({ port: 0 })
afterAll(() => apps.stop())
let its: ReturnType<typeof programs>
beforeEach(() => {
  apps.reset()
  apps.clearFaults()
  apps.limits(false)
  its = programs()
})
afterEach(() => its.remove())

/** Below those that the system gives to whoever asks for any: nothing else on this machine takes it between this look and the start of the program. */
const free = (): number => {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000)
    try {
      void Bun.serve({ port, hostname: '127.0.0.1', fetch: () => new Response() }).stop(true)
      return port
    } catch {
      // somebody has it
    }
  }
}
/** Everything that lies in its folder, also below. */
const written = (): string => readdirSync(its.folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => readFileSync(join(one.parentPath, one.name), 'latin1')).join('\n')

/** With these words the program begins to ask for something. */
const BEGINS = /^(?:Open the|The bot (?:asks|offers)|Send this|Write this|Go to a|Look at the|Change your|Delete your|Does the page|A bot cannot|Have you done|Has an admin)/gm
interface Answers {
  /** In place of what is right. */
  given?: Record<string, string>
  name?: string
  /** Before the person does what stands there. False: they do nothing and go away, and it stays at this question. */
  before?(words: string): Promise<boolean | void> | boolean | void
}
async function sitsThere(one: Running, id: string, who: Someone, { given = {}, name = who.bot, before }: Answers = {}): Promise<number> {
  const titles = [null, 'https://…'].flatMap((address) => CHAT_PROGRAMS[id]!.fields({ address }))
  let isOver = false
  void one.ended.then(() => { isOver = true })
  for (let from = 0; !isOver; await Bun.sleep(5)) {
    const all = one.read().slice(from)
    if (!/(?:\(Enter alone leaves it out\)|\[y\/N\]|:) $/.test(all)) continue
    from += all.length
    const words = all.slice([...all.matchAll(BEGINS)].at(-1)?.index ?? 0)
    if (all.endsWith('type its name: ')) one.type(name)
    else if (words.startsWith('Has an admin')) one.type('y')
    else if (words.endsWith('[y/N] ')) one.type(who.yes(words) ? 'y' : 'n')
    else if (words.endsWith('leaves it out) ')) {
      if ((await before?.(words)) === false) return -1
      await who.does(words)
    } else {
      const field = titles.find(({ title }) => words.includes(title))
      if (!field) throw new Error(`Nobody knows the answer to this: ${words}`)
      one.type(given[field.name] ?? who.given[field.name]!)
    }
  }
  return one.ended
}
/** What everybody on this computer sees of a program that runs: its arguments and its variables. Windows shows them to nobody but administrators. */
const seenOf = (pid: number): string =>
  process.platform === 'linux' ? ['cmdline', 'environ'].map((name) => readFileSync(`/proc/${pid}/${name}`, 'utf8')).join('')
    : process.platform === 'darwin' ? spawnSync('ps', ['-E', '-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout : ''

interface Begun { one: Running; who: Someone }
async function begins(id: string, { isAtAddress = id === 'teams-bot', args = [] as string[] } = {}): Promise<Begun> {
  const port = free()
  const address = isAtAddress ? `http://127.0.0.1:${port}/events` : null
  const who = SOMEONE[id]!(apps)
  await who.isSetUp(address)
  return { who, one: its.start([id, '--made-up', apps.url, '--port', String(port), ...(address === null ? [] : ['--address', address]), ...args]) }
}

describe.each(Object.keys(CHAT_PROGRAMS))('%s', (id) => {
  test('somebody does what it asks for: everything works, and what is secret stands nowhere', async () => {
    const { one, who } = await begins(id)
    let during = ''
    const ended = await sitsThere(one, id, who, { before: (words) => { if (words.includes('asks for an approval')) during = `${written()}${seenOf(one.pid)}` } })
    expect([ended, one.read()]).toEqual([0, expect.stringContaining(' 0 refused and right so, 0 differ from our copy, 0 not tried.')])
    expect(during).toContain('Nexgile check')
    for (const field of CHAT_PROGRAMS[id]!.fields({ address: null }).filter(({ isSecret }) => isSecret)) {
      for (const place of [one.read(), during, written()]) expect(place.includes(who.given[field.name]!)).toBe(false)
    }
    expect([who.stands(), its.journals(), its.files('.md').length, its.files('.txt'), its.files('.zip')]).toEqual([[], [], 1, [], []])
    expect(its.files('.md')[0]).toContain(', checked with a made-up copy\n')
  }, 30_000)

  test('another name than that of the bot: it does not begin', async () => {
    const { one, who } = await begins(id)
    expect(await sitsThere(one, id, who, { name: 'Somebody else' })).toBe(2)
    expect(one.read()).toContain('That is not its name, so the check does not begin. Nothing was changed.')
    expect([who.stands(), its.journals()]).toEqual([[], []])
  }, 15_000)

  test('Ctrl+C while it waits for somebody: what the bot has written is gone', async () => {
    const { one, who } = await begins(id)
    await sitsThere(one, id, who, { before: (words) => { if (!words.includes('asks for an approval')) return true; one.stop(); return false } })
    // in Slack and Teams the person takes their own away
    if (!CHAT_PROGRAMS[id]!.removesTheirs) {
      await one.says('A bot cannot delete')
      one.type('n')
    }
    expect(await one.ended).toBe(130)
    expect(who.stands().filter(({ by }) => by === 'bot')).toEqual([])
    if (CHAT_PROGRAMS[id]!.removesTheirs) expect(who.stands()).toEqual([])
    else expect(one.read()).toMatch(/Left over there, 1 thing:\n {2}Nexgile check \d+, your own message \(message-in\): /)
  }, 30_000)

  test('killed: the next one says what is left, and takes it away', async () => {
    const { one, who } = await begins(id)
    await sitsThere(one, id, who, { before: (words) => { if (!words.includes('asks for an approval')) return true; one.kill(); return false } })
    expect(who.stands().filter(({ by }) => by === 'bot').length).toBeGreaterThanOrEqual(3)
    const next = await begins(id, { args: ['--clean-up'] })
    expect(await sitsThere(next.one, id, next.who)).toBe(0)
    expect(next.one.read()).toMatch(/An earlier check has left \d+ things here\. That goes first\./)
    expect([who.stands(), its.journals()]).toEqual([[], []])
  }, 30_000)
})

const askTelegram = (method: string, values: object = {}): Promise<unknown> =>
  fetch(`${apps.url}/api.telegram.org/bot${DEV_TELEGRAM_BOT.token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values) }).then((answer) => answer.json())

describe('what goes otherwise than hoped', () => {
  test.each([
    ['slack-bot', { botToken: 'xoxb-000000000000-nobody' }, 'Slack does not take this login'],
    ['slack-bot', { appToken: 'xapp-1-000000000000-nobody' }, 'Slack does not take this login'],
    ['teams-bot', { secret: 'not-the-secret-of-this-bot' }, 'Microsoft Teams does not take this login'],
    ['telegram-bot', { token: '1234567:nobody-has-made-this-bot' }, 'Telegram does not take this login'],
  ])('%s, %o: it says so', async (id, given, words) => {
    const { one, who } = await begins(id)
    expect(await sitsThere(one, id, who, { given })).toBe(2)
    expect(one.read()).toContain(words)
    for (const value of Object.values(given)) expect(one.read()).not.toContain(value)
    expect([who.stands(), its.journals()]).toEqual([[], []])
  }, 30_000)

  test('what cannot be a token is asked for again, and is not sent anywhere', async () => {
    const { one } = await begins('telegram-bot')
    await one.says('is not shown')
    one.type('my password')
    await one.says('It is a number, a colon and many letters.')
    one.stop()
    expect([await one.ended, apps.log.length]).toEqual([130, 0])
  })

  test('a bot that sends its messages to another address is in use: it keeps that address', async () => {
    const url = `http://127.0.0.1:${free()}/in-use`
    expect(await askTelegram('setWebhook', { url })).toMatchObject({ ok: true })
    const { one, who } = await begins('telegram-bot')
    expect(await sitsThere(one, 'telegram-bot', who)).toBe(2)
    expect(one.read()).toContain('This bot sends its messages to another address already')
    expect(await askTelegram('getWebhookInfo')).toMatchObject({ result: { url } })
  })
  test('killed with an address of its own: the next one takes that away too, wherever it listens', async () => {
    const id = 'telegram-bot'
    const { one, who } = await begins(id, { isAtAddress: true })
    await sitsThere(one, id, who, { before: (words) => { if (!words.includes('asks for an approval')) return true; one.kill(); return false } })
    const next = await begins(id)
    expect(await sitsThere(next.one, id, next.who)).toBe(0)
    const { result } = (await askTelegram('getWebhookInfo')) as { result: { url: string } }
    expect([result.url, who.stands(), its.journals()]).toEqual(['', [], []])
  }, 30_000)

  test.each([
    [['slack-bot', '--with', 'key'], 'A bot signs in with its own login'], [['telegram-bot', '--reads-only'], 'A bot signs in with its own login'], [['teams-bot', '--port', '0'], 'The port is a number from 1 to 65535.'], [['teams-bot', '--address', 'nowhere'], 'The address begins with "https://".'],
  ])('%p: it does not begin, and says why', async (args, words) => {
    const one = its.start([...args, '--made-up', apps.url])
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain(words)
  })
  test('a port on which something else listens', async () => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
    const one = its.start(['teams-bot', '--made-up', apps.url, '--port', String(server.port)])
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain('Name another one with --port.')
    await server.stop(true)
  })
  test('without a made-up copy, the address has to be one of https', async () => {
    const one = its.start(['teams-bot', '--address', 'http://127.0.0.1/events'])
    expect([await one.ended, one.read()]).toEqual([2, expect.stringContaining('The address begins with "https://".')])
  })
})
