/**
 * Slack (CHN-3, #1991) with the real program, as processes of their own: they are killed again and again while people write to the bot, first with
 * events over HTTP behind a door that passes them to a program that answers, then over the lines that the programs open. No question is lost, none is
 * worked on twice, and no answer stays half written. `KILLS=50` kills them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { DEV_SLACK_APP, type FakeApps, PEOPLE as ALL, slackUser, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { addPerson } from './callers.ts'
import { helpdeskIn, HelpdeskWorld } from './helpdesk.ts'
import { SLACK } from './made-up-channels.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(900_000)

const KILLS = Number(process.env.KILLS ?? 5)
const PEOPLE = ['mia', 'victor', 'adam', 'eddie', 'olivia']
const world = new HelpdeskWorld()
const running = new Set<OwnProcess>()
let settings = ''
let apps: FakeApps
let slack: World
let door: ReturnType<typeof Bun.serve>
let t: TestInstallation

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  slack = apps.openWorld()
  slack.limits(false)
  const channels = `    channels:\n      slack: { name: ${SLACK.name}, agents: [${SLACK.agents.join(', ')}], botToken: { file: ./bot-token }, signingSecret: { file: ./signing-secret }, appToken: { file: ./app-token }, madeUp: '${slack.url}' }\n`
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replace('    features: [chat]\n', `    features: [chat, channels]\n    forTests: true\n${channels}`)))
  for (const [file, value] of [['bot-token', DEV_SLACK_APP.botToken], ['signing-secret', DEV_SLACK_APP.signingSecret], ['app-token', DEV_SLACK_APP.appToken]] as const) await writeFile(join(t.folder, file), value)
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program)
  door = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const body = await request.arrayBuffer()
      // Slack waits for three seconds
      for (const last = Date.now() + 2_800; Date.now() < last; await Bun.sleep(30)) {
        const one = [...running][Math.floor(Math.random() * running.size)]
        const answer = one && (await fetch(one.url + new URL(request.url).pathname, { method: 'POST', headers: request.headers, body }).catch(() => null))
        if (answer && answer.status < 500) return new Response(await answer.arrayBuffer(), { status: answer.status, headers: answer.headers })
      }
      return new Response(null, { status: 503 })
    },
  })
  const first = { url: program.url } as OwnProcess
  running.add(first)
  const url = `http://127.0.0.1:${door.port}/api/v1/channels/slack/finance`
  await slack.do('slack', 'app', { request_url: url, interactivity_url: url, commands_url: url })
  for (const person of PEOPLE) {
    const { id } = await addPerson(program, person, { finance: ['employee'] })
    await slack.do('slack', 'say', { person, text: 'Hello' })
    let link: { id: string } | undefined
    await until(`${person} is known`, async () => (link = (await t.owner`select id from channel_people where person_id is null` as Array<{ id: string }>)[0]) !== undefined)
    await until(`the bot has answered ${person}`, () => said(person).length === 1)
    await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, link!.id, id, new Date()))
  }
  await program.stop()
  running.delete(first)
}, 90_000)
afterAll(async () => {
  killAll()
  await door?.stop(true)
  await t?.drop()
  await apps?.stop()
  await world.stop()
})

interface Shown { ts: string; bot: boolean; text: string; deleted: boolean; blocks: unknown[] | null }
/** Everything that the bot says in the chat with this person, as it stands there now. */
const said = (person: string): string[] => {
  const id = slackUser(ALL.find(({ key }) => key === person)!)
  const chat = (slack.state('slack').channels as Array<{ type: string; members: string[]; messages: Shown[] }>).find(({ type, members }) => type === 'im' && members.includes(id))
  return (chat?.messages ?? []).filter(({ bot, deleted }) => bot && !deleted).map(({ text, blocks }) => `${text} ${JSON.stringify(blocks)}`)
}

test.each([['over HTTP', false], ['over the lines of the programs', true]])('programs are killed at random places while people write to the bot, %s: each question is worked on once and has its whole answer', async (way, overSocket) => {
  const [turns] = await t.owner`select count(*)::int as n from conversation_turns` as [{ n: number }]
  const before = new Map(PEOPLE.map((person) => [person, said(person).length]))
  let falls = 0
  let asked = 0
  world.script = ({ asked: all, isSummary }) => (isSummary ? 'They ask questions.' : { pieces: [`About ${/question \w+-\w+-\d+/.exec(all.at(-1)!)![0]}. `, ...Array.from({ length: 12 }, (_, n) => `word${n} `), 'That is all.'], everyMs: 60 })
  await slack.do('slack', 'app', { socket_mode: overSocket })
  const loops = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 400)
    for (;;) {
      const program = await startProcess(t, overSocket ? settings.replace('slack: { ', 'slack: { overSocket: true, ') : settings)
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
      const question = `question ${overSocket ? 'line' : 'http'}-${person}-${mine.length}`
      expect(await slack.do('slack', 'say', { person, text: `Please, ${question}` })).toMatchObject({ sent: true })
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
  for (const { person, mine } of questions) {
    // when it took long, the answer is a new message, and the one that grew leads to it
    const answers = said(person).slice(before.get(person)).filter((text) => !text.includes('stands further down')).map((text) => ({ about: /About (question \w+-\w+-\d+)\./.exec(text)?.[1], text }))
    expect(answers.filter(({ text }) => !text.includes('That is all.'))).toEqual([])
    const order = answers.map(({ about }) => about!)
    twice.push(...order.filter((one, at) => order.indexOf(one) !== at))
    // Slack sends what nobody has taken again after a minute, so that a later question can come first
    expect(new Set(order)).toEqual(new Set(mine))
  }
  expect((await t.owner`select count(*)::int as n from conversation_turns`)[0]).toEqual({ n: turns.n + asked })
  console.log(`${way}: ${falls} programs killed, ${asked} questions, ${twice.length} answers that stand there twice`)
  for (const program of last) await killProcess(program)
  running.clear()
})
