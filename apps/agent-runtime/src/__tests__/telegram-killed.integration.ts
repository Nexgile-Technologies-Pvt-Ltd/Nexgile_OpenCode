/**
 * Telegram (CHN-4, #1992) with the real program, as processes of their own: they are killed again and again while people write to the bot, behind a door
 * that passes the events to a program that answers. No question is lost, none is worked on twice, and no answer stays half written. Nobody can ask Telegram
 * what a bot has sent, so an answer whose program was killed in the moment of sending can stand there twice: at most once for each kill. `KILLS=50` kills
 * them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { DEV_TELEGRAM_BOT, type FakeApps, PEOPLE as ALL, startFakeApps, telegramUser, type World } from '../../../../infra/dev/fake-apps.ts'
import { addPerson } from './callers.ts'
import { helpdeskIn, HelpdeskWorld } from './helpdesk.ts'
import { TELEGRAM } from './made-up-channels.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(900_000)

const KILLS = Number(process.env.KILLS ?? 5)
const PEOPLE = ['mia', 'victor', 'adam', 'eddie', 'olivia']
const world = new HelpdeskWorld()
const running = new Set<Pick<OwnProcess, 'url'>>()
let settings = ''
let apps: FakeApps
let telegram: World
let t: TestInstallation

/** The address of the Runtime. Telegram sends again what nobody has taken. */
const door = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(request) {
    const body = await request.arrayBuffer()
    for (const last = Date.now() + 2_800; Date.now() < last; await Bun.sleep(30)) {
      const one = [...running][Math.floor(Math.random() * running.size)]
      const answer = one && (await fetch(one.url + new URL(request.url).pathname, { method: 'POST', headers: request.headers, body }).catch(() => null))
      if (answer && answer.status < 500) return new Response(await answer.arrayBuffer(), { status: answer.status, headers: answer.headers })
    }
    return new Response(null, { status: 503 })
  },
})

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  telegram = apps.openWorld()
  telegram.limits(false)
  const channels = `    channels:\n      telegram: { agents: [${TELEGRAM.agents.join(', ')}], botToken: { file: ./bot-token }, madeUp: '${telegram.url}' }\n`
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replace('    features: [chat]\n', `    features: [chat, channels]\n    forTests: true\n${channels}`).replace('https://tools.example.com/agents', `http://127.0.0.1:${door.port}`)))
  await writeFile(join(t.folder, 'bot-token'), DEV_TELEGRAM_BOT.token)
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program)
  running.add(program)
  const { id: ada } = await addPerson(program, 'Ada', { finance: ['administrator'] })
  expect(await program.runtime.savedChannels.agree('finance', 'telegram', { agrees: true, reason: 'For a test', by: ada })).toBeTruthy()
  await until('the bot has told Telegram its address', () => telegram.state('telegram').webhook.url !== '')
  for (const person of PEOPLE) {
    const { id } = await addPerson(program, person, { finance: ['employee'] })
    await telegram.do('telegram', 'say', { person, text: 'Hello' })
    let link: { id: string } | undefined
    await until(`${person} is known`, async () => (link = (await t.owner`select id from channel_people where person_id is null` as Array<{ id: string }>)[0]) !== undefined)
    await until(`the bot has answered ${person}`, () => said(person).length === 1)
    await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, link!.id, id, new Date()))
  }
  await program.stop()
  running.delete(program)
}, 90_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await door.stop(true)
  await apps?.stop()
  await world.stop()
})

interface Shown { chat: number; bot: boolean; text: string; deleted: boolean }
/** Everything that the bot says in the chat with this person, as it stands there now. */
const said = (person: string): string[] => {
  const id = telegramUser(ALL.find(({ key }) => key === person)!)
  return (telegram.state('telegram').messages as Shown[]).filter(({ chat, bot, deleted }) => bot && !deleted && chat === id).map(({ text }) => text)
}

test('programs are killed at random places while people write to the bot: each question is worked on once and has its whole answer', async () => {
  const [turns] = await t.owner`select count(*)::int as n from conversation_turns` as [{ n: number }]
  const before = new Map(PEOPLE.map((person) => [person, said(person).length]))
  let falls = 0
  let asked = 0
  world.script = ({ asked: all, isSummary }) => (isSummary ? 'They ask questions.' : { pieces: [`About ${/question \w+-\d+/.exec(all.at(-1)!)![0]}. `, ...Array.from({ length: 12 }, (_, n) => `word${n} `), 'That is all.'], everyMs: 60 })
  const loops = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 400)
    for (;;) {
      const program = await startProcess(t, settings)
      running.add(program)
      // a program looks every two seconds for the work of one that is gone
      await Bun.sleep(300 + Math.random() * 6_000)
      if (falls >= KILLS) return program
      falls += 1
      running.delete(program)
      await killProcess(program)
    }
  })
  const questions = await Promise.all(PEOPLE.map(async (person) => {
    const mine: string[] = []
    const answered = (question: string) => until(`${question} has its answer`, () => said(person).some((text) => text.includes(`About ${question}.`) && text.includes('That is all.')), 400_000)
    // some wait for their answer, and most write on
    while (falls < KILLS || mine.length < 3) {
      const question = `question ${person}-${mine.length}`
      expect(await telegram.do('telegram', 'say', { person, text: `Please, ${question}` })).toMatchObject({ sent: true })
      mine.push(question)
      asked += 1
      if (Math.random() < 0.3) await answered(question)
      else await Bun.sleep(2_000 + Math.random() * 6_000)
    }
    for (const question of mine) await answered(question)
    return { person, mine }
  }))
  const last = await Promise.all(loops)
  // a killed program held what it had begun for a minute at most
  await until('nothing waits to be said', async () => (await t.owner`select 1 from channel_messages where state in ('waits', 'sending') limit 1` as unknown[]).length === 0, 90_000)

  const twice: string[] = []
  const halves: string[] = []
  for (const { person, mine } of questions) {
    const answers = said(person).slice(before.get(person)).filter((text) => !text.includes('stands further down')).map((text) => ({ about: /About (question \w+-\d+)\./.exec(text)?.[1], text }))
    halves.push(...answers.filter(({ text }) => !text.includes('That is all.')).map(({ text }) => text))
    const order = answers.filter(({ text }) => text.includes('That is all.')).map(({ about }) => about!)
    twice.push(...order.filter((one, at) => order.indexOf(one) !== at))
    // what nobody has taken comes again later, so that a later question can come first
    expect(new Set(order)).toEqual(new Set(mine))
  }
  console.log(`${falls} programs killed, ${asked} questions, ${twice.length} answers that stand there twice, ${halves.length} beginnings of one that stand there beside it`)
  expect(twice.length + halves.length).toBeLessThanOrEqual(falls)
  expect((await t.owner`select count(*)::int as n from conversation_turns`)[0]).toEqual({ n: turns.n + asked })
  for (const program of last) await killProcess(program)
  running.clear()
})
