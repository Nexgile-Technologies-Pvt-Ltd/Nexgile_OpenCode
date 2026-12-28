/**
 * Microsoft Teams (CHN-2, #1990) with the real program, as processes of their own: they are killed again and again while people write to the bot. Behind
 * a door that passes each message to a program that answers, as the gateway of a company does, no question is lost, none is worked on twice, and no
 * answer stays half written. `KILLS=50` kills them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { DEV_ENTRA, type FakeApps, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { addPerson } from './callers.ts'
import { helpdeskIn, HelpdeskWorld } from './helpdesk.ts'
import { TEAMS } from './made-up-channels.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(600_000)

const KILLS = Number(process.env.KILLS ?? 8)
const PEOPLE = ['mia', 'victor', 'adam', 'eddie', 'olivia']
const world = new HelpdeskWorld()
const running = new Set<OwnProcess>()
let settings = ''
let apps: FakeApps
let teams: World
let door: ReturnType<typeof Bun.serve>
let t: TestInstallation

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  teams = apps.openWorld()
  teams.limits(false)
  const { appId, tenant, name, agents } = TEAMS
  const channels = `    channels:\n      teams: { appId: ${appId}, tenant: ${tenant}, name: ${name}, agents: [${agents.join(', ')}], secret: { file: ./bot-secret }, madeUp: '${teams.url}' }\n`
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replace('    features: [chat]\n', `    features: [chat, channels]\n    forTests: true\n${channels}`)))
  await writeFile(join(t.folder, 'bot-secret'), DEV_ENTRA.bot.clientSecret)
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program)
  world.script = () => 'Good morning.'
  await teams.do('teams', 'bot', { messaging_endpoint: `${program.url}/api/v1/channels/teams/finance` })
  for (const person of PEOPLE) {
    const { id } = await addPerson(program, person, { finance: ['employee'] })
    await teams.do('teams', 'say', { person, text: 'Hello' })
    let link: { id: string } | undefined
    await until(`${person} is known`, async () => (link = (await t.owner`select id from channel_people where person_id is null` as Array<{ id: string }>)[0]) !== undefined)
    await until(`the bot has answered ${person}`, () => said(person).length === 1)
    await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, link!.id, id, new Date()))
  }
  await program.stop()
  door = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const body = await request.arrayBuffer()
      // Teams waits for 15 seconds
      for (const last = Date.now() + 14_000; Date.now() < last; await Bun.sleep(30)) {
        const program = [...running][Math.floor(Math.random() * running.size)]
        const answer = program && (await fetch(program.url + new URL(request.url).pathname, { method: 'POST', headers: request.headers, body }).catch(() => null))
        if (answer && answer.status < 500) return new Response(await answer.arrayBuffer(), { status: answer.status, headers: answer.headers })
      }
      return new Response(null, { status: 503 })
    },
  })
  await teams.do('teams', 'bot', { messaging_endpoint: `http://127.0.0.1:${door.port}/api/v1/channels/teams/finance` })
}, 90_000)
afterAll(async () => {
  killAll()
  await door?.stop(true)
  await t?.drop()
  await apps?.stop()
  await world.stop()
})

interface Shown { from: string; text: string; deleted?: boolean; attachments?: unknown[] }
/** Everything that the bot says in the chat with this person, as it stands there now. */
const said = (person: string): string[] =>
  ((teams.state('teams').conversations as Array<{ person: string | null; messages: Shown[] }>).find((one) => one.person === person)?.messages ?? []).filter(({ from, deleted }) => from === 'bot' && !deleted).map(({ text, attachments }) => `${text} ${JSON.stringify(attachments)}`)

test('programs are killed at random places while people write to the bot: each question is worked on once and has its whole answer', async () => {
  let falls = 0
  let asked = 0
  world.script = ({ asked: all }) => ({ pieces: [`About ${/question \w+-\d+/.exec(all.at(-1)!)![0]}. `, ...Array.from({ length: 12 }, (_, n) => `word${n} `), 'That is all.'], everyMs: 60 })
  const loops = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 400)
    for (;;) {
      const program = await startProcess(t, settings)
      running.add(program)
      // a program looks every two seconds for the work of one that is gone
      await Bun.sleep(300 + Math.random() * 6_000)
      if (falls >= KILLS) return
      falls += 1
      running.delete(program)
      await killProcess(program)
    }
  })
  const questions = await Promise.all(PEOPLE.map(async (person) => {
    const mine: string[] = []
    // the next one comes when this one is answered, and some come before that
    while (falls < KILLS || mine.length < 3) {
      const question = `question ${person}-${mine.length}`
      expect(await teams.do('teams', 'say', { person, text: `Please, ${question}` })).toMatchObject({ sent: true, answer: { status: 200 } })
      mine.push(question)
      asked += 1
      if (Math.random() < 0.7) await until(`${question} has its answer`, () => said(person).some((text) => text.includes(`About ${question}.`) && text.includes('That is all.')), 240_000)
    }
    for (const question of mine) await until(`${question} has its answer`, () => said(person).some((text) => text.includes(`About ${question}.`) && text.includes('That is all.')), 240_000)
    return { person, mine }
  }))
  await Promise.all(loops)
  // a killed program held what it had begun for a minute at most
  await until('nothing waits to be said', async () => (await t.owner`select 1 from channel_messages where state in ('waits', 'sending') limit 1` as unknown[]).length === 0, 90_000)

  const twice: string[] = []
  for (const { person, mine } of questions) {
    // when it took long, the answer is a new message, and the one that grew leads to it
    const answers = said(person).slice(1).filter((text) => !text.includes('stands further down')).map((text) => ({ about: /About (question \w+-\d+)\./.exec(text)?.[1], isWhole: text.includes('That is all.') }))
    expect(answers.filter(({ isWhole }) => !isWhole)).toEqual([])
    const order = answers.map(({ about }) => about!)
    twice.push(...order.filter((one, at) => order.indexOf(one) !== at))
    expect(order.filter((one, at) => order.indexOf(one) === at)).toEqual(mine)
  }
  expect((await t.owner`select count(*)::int as n from conversation_turns`)[0]).toEqual({ n: asked })
  console.log(`${falls} programs killed, ${asked} questions, ${twice.length} answers that stand there twice`)
})
