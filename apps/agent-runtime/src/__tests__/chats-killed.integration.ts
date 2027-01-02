/**
 * Notion, Discord and Telegram in depth (ACT-11, #2145) with the real program as processes of its own: two of them make databases, columns, channels and threads, write and put right what they have written, and are
 * killed and stopped again and again, also in the moment in which the system has done its work and the answer is still on its way. None of the three knows a key of ours, but for a message in Discord. In Notion and
 * Discord everything is there once afterwards, and each run is done. In Telegram a bot cannot look what it has sent: nothing is there twice, and where nobody knows it, a person is asked.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_TELEGRAM_BOT, type FakeApps, notionToken, PEOPLE, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { DEV_DISCORD_BOT, DISCORD_CATEGORY, DISCORD_CHANNELS, DISCORD_ROLES, DISCORD_SERVER, discordUser } from '../../../../infra/dev/fake-apps/discord.ts'
import { GROUP } from '../../../../infra/dev/fake-apps/telegram.ts'
import { allDone, names } from './falling-programs.ts'
import { entry, FREE, filesOfOffice } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)

/** For each of the three. */
const KILLS = Number(process.env.KILLS ?? 6)
/** So many cases for each kind of work. */
const EACH = Number(process.env.EACH ?? 3)

const file = (value: unknown): string => JSON.stringify(value)
const text = { type: 'string', maxLength: 5_000 }
const CHAT = String(GROUP.id)
/** Longer than one message in Discord, with the name of the case at its beginning and at its end. */
const LONG = `\${input.title} begins here. ${'The road to the north is closed until Friday. '.repeat(50)}\${input.title} ends here.`

interface Step { action: string; takes: Record<string, unknown>; values: Record<string, unknown>; check: readonly [read: string, given: Record<string, unknown>, expects: string]; undo?: string }
interface Kind {
  app: 'discord' | 'notion' | 'telegram'
  key: string
  only: Record<string, object>
  reads: Record<string, [action: string, takes: string[], values: Record<string, unknown>]>
  /** What takes a first step back when the second one fails. */
  undone?: Record<string, Omit<Step, 'action' | 'undo'>>
  /** The work of each workflow, one action after the other. */
  work: Record<string, Step[]>
  /** What a case needs there before. */
  before?(apps: FakeApps, title: string, index: number): Promise<Record<string, string>>
  /** How often it is there, or how it is when it is not as it should be. */
  there(state: any, work: string, title: string, input: Record<string, string>): unknown
}
const HERE = { channel: [DISCORD_CATEGORY, ...Object.values(DISCORD_CHANNELS)] }
const inGeneral = { channel: DISCORD_CHANNELS.general }
const members = PEOPLE.map(discordUser)
const SAID = ['messages', inGeneral, 'contains(join(pick(${output}, "text"), " | "), ${input.text})'] as const
const NAMED = 'len(where(${output}, "name", "==", ${input.name})) == 1'
const has = (one: any, words: string): boolean => JSON.stringify(one).includes(words)

const COLUMN = ['database', { database: '${input.database}' }, 'len(where(${output.fields}, "name", "==", ${input.name})) == 1'] as const

const KINDS: Kind[] = [
  {
    app: 'discord', key: DEV_DISCORD_BOT.token,
    only: {
      'make-channel': { server: [DISCORD_SERVER], under: [DISCORD_CATEGORY] }, 'give-role': { server: [DISCORD_SERVER], role: [DISCORD_ROLES.tester, DISCORD_ROLES.guest] },
      ...Object.fromEntries(['send-message', 'answer-message', 'change-message', 'delete-message', 'make-thread'].map((action) => [action, HERE])),
    },
    reads: { messages: ['read-messages', ['channel'], {}], channels: ['list-channels', [], { server: DISCORD_SERVER }], member: ['read-member', ['person'], { server: DISCORD_SERVER }] },
    undone: { 'delete-message': { takes: { message: '' }, values: inGeneral, check: ['messages', inGeneral, 'len(where(${output}, "message", "==", ${input.message})) == 0'] } },
    work: {
      'open-channel': [{ action: 'make-channel', takes: { name: '${input.title}' }, values: { server: DISCORD_SERVER, under: DISCORD_CATEGORY }, check: ['channels', {}, NAMED] }],
      'open-thread': [{ action: 'make-thread', takes: { name: '${input.title}' }, values: inGeneral, check: ['channels', {}, NAMED] }],
      tell: [{ action: 'send-message', takes: { text: LONG }, values: inGeneral, check: SAID }],
      correct: [
        { action: 'answer-message', takes: { message: '${input.of}', text: 'First words of ${input.title}.' }, values: inGeneral, check: SAID, undo: 'delete-message' },
        { action: 'change-message', takes: { message: '${steps.work-0.output.message}', text: 'Better words of ${input.title}.' }, values: inGeneral, check: SAID },
      ],
      promote: [{ action: 'give-role', takes: { person: '${input.of}' }, values: { server: DISCORD_SERVER, role: DISCORD_ROLES.tester }, check: ['member', { person: '${input.person}' }, `len(where(\${output.roles}, "role", "==", "${DISCORD_ROLES.tester}")) == 1`] }],
    },
    async before(apps, title, index) {
      const { id } = await apps.do('discord', 'say', { person: 'mia', text: `Question of ${title}`, channel: 'general' }) as { id: string }
      return { of: title.includes('promote') ? members[index % members.length]! : id }
    },
    there(state, work, title, { of }) {
      const said = state.channels.general.filter(({ by }: any) => by === DEV_DISCORD_BOT.name).map((one: any) => one.text)
      switch (work) {
        case 'open-channel': case 'open-thread': return state.made.filter(({ name }: any) => name === title).length
        // in two messages, one with its beginning and one with its end
        case 'tell': return [...said.filter((one: string) => one.startsWith(`${title} begins`)), ...said.filter((one: string) => one.endsWith(`${title} ends here.`))].length / 2
        case 'correct': return said.some((one: string) => one === `First words of ${title}.`) ? said : said.filter((one: string) => one === `Better words of ${title}.`).length
        default: return state.members[PEOPLE.find((one) => discordUser(one) === of)!.key].filter((role: string) => role === 'Tester').length
      }
    },
  },
  {
    app: 'notion', key: notionToken('eddie'), only: {},
    reads: {
      page: ['read-page', ['page'], {}], databases: ['find-databases', [], {}], database: ['read-database', ['database'], {}], notes: ['read-comments', ['page'], {}], blocks: ['read-blocks', ['page'], {}], pages: ['find-pages', ['words'], {}],
    },
    undone: {
      'delete-column': { takes: { database: '', column: '' }, values: {}, check: ['database', { database: '${input.database}' }, 'len(where(${output.fields}, "field", "==", ${input.column})) == 0'] },
      'delete-block': { takes: { page: '', blocks: '' }, values: {}, check: ['blocks', { page: '${input.page}' }, 'len(where(${output}, "text", "==", "Beside it.")) == 0'] },
    },
    work: {
      'new-database': [{ action: 'make-database', takes: { parent: '${input.of}', name: '${input.title}' }, values: { columns: [{ name: 'Country', kind: 'choice', choices: ['France'] }, { name: 'Checked on', kind: 'day' }] }, check: ['databases', {}, NAMED] }],
      'new-column': [
        { action: 'add-column', takes: { database: '${input.database}', name: '${input.title}' }, values: { kind: 'number' }, check: COLUMN, undo: 'delete-column' },
        { action: 'change-column', takes: { database: '${input.database}', column: '${steps.work-0.output.column}', name: '${input.title} as a text' }, values: { kind: 'text' }, check: COLUMN },
      ],
      'write-below': [{ action: 'add-blocks', takes: { page: '${input.of}', text: 'Beside it.\n\n- [ ] First words of ${input.title}' }, values: {}, check: ['blocks', { page: '${input.page}' }, 'contains(join(pick(${output}, "text"), " | "), "Beside it.")'], undo: 'delete-block' }],
      tick: [{ action: 'change-block', takes: { page: '${input.of}', block: '${input.block}', text: 'Better words of ${input.title}' }, values: { isDone: true }, check: ['blocks', { page: '${input.page}' }, 'contains(join(pick(${output}, "text"), " | "), ${input.text})'] }],
      copy: [{ action: 'copy-page', takes: { page: '${input.of}', title: '${input.title}' }, values: {}, check: ['pages', { words: '${input.title}' }, 'len(where(${output}, "title", "==", ${input.title})) == 1'] }],
      reply: [{ action: 'answer-comment', takes: { page: '${input.of}', comment: '${input.comment}', text: 'Answer of ${input.title}' }, values: {}, check: ['notes', { page: '${input.page}' }, 'len(where(${output}, "text", "==", ${input.text})) == 1'] }],
    },
    async before(apps, title) {
      const { page } = await apps.do('notion', 'page', { title: `Page of ${title}`, person: 'eddie', below: 'Handbook', text: `The text of ${title}.\n\n- [ ] To be done` }) as { page: string }
      const { comment } = await apps.do('notion', 'comment', { page, text: 'Is this right?', person: 'eddie' }) as { comment: string }
      const headers = { authorization: `Bearer ${notionToken('eddie')}`, 'notion-version': '2026-12-01' }
      const { results } = await (await fetch(`${apps.at('api.notion.com')}/v1/blocks/${page}/children`, { headers })).json() as { results: Array<{ id: string; type: string }> }
      return { of: page, comment, block: results.find(({ type }) => type === 'to_do')!.id, database: (apps.state('notion') as any).databases.find((one: any) => one.title === 'Tasks: Tasks').id }
    },
    there(state, work, title, { of }) {
      const one = state.pages.find(({ id }: any) => id === of)
      const fields: string[] = state.databases.find((each: any) => each.title === 'Tasks: Tasks').fields.map(({ name, type }: any) => `${name}: ${type}`)
      switch (work) {
        case 'new-database': return state.databases.filter((each: any) => each.title.startsWith(`${title}:`) || each.title === title).length
        case 'new-column': return fields.filter((name) => name.startsWith(title)).join() === `${title} as a text: rich_text` ? 1 : fields
        case 'write-below': return one.text.split('Beside it.').length === 2 && one.text.split(`- [ ] First words of ${title}`).length === 2 ? 1 : one.text
        case 'tick': return one.text.split(`- [x] Better words of ${title}`).length === 2 && !one.text.includes('To be done') ? 1 : one.text
        case 'copy': return state.pages.filter((each: any) => each.title === title && each.text.includes(`The text of ${title}.`)).length
        default: return one.comments.filter((each: any) => has(each, `Answer of ${title}`)).length
      }
    },
  },
  {
    app: 'telegram', key: DEV_TELEGRAM_BOT.token,
    only: Object.fromEntries(['send-message', 'send-poll', 'send-choices', 'make-invitation'].map((action) => [action, { chat: [CHAT] }])),
    reads: { facts: ['read-chat-facts', [], { chat: CHAT }] },
    work: {
      write: [{ action: 'send-message', takes: { text: 'Words of ${input.title}' }, values: { chat: CHAT }, check: ['facts', {}, `\${output.chat} == "${CHAT}"`] }],
      poll: [{ action: 'send-poll', takes: { question: 'Words of ${input.title}' }, values: { chat: CHAT, choices: ['Yes', 'No'] }, check: ['facts', {}, `\${output.chat} == "${CHAT}"`] }],
      choose: [{ action: 'send-choices', takes: { text: 'Words of ${input.title}' }, values: { chat: CHAT, choices: [{ choice: 'yes', title: 'Yes' }] }, check: ['facts', {}, `\${output.chat} == "${CHAT}"`] }],
      invite: [{ action: 'make-invitation', takes: { name: '${input.title}' }, values: { chat: CHAT, most: 1 }, check: ['facts', {}, `\${output.chat} == "${CHAT}"`] }],
    },
    there: (state, work, title) => (work === 'invite' ? state.invitations.filter((one: any) => one.name === title) : state.messages.filter((one: any) => has(one, `Words of ${title}`))).length,
  },
]

describe.each(KINDS)('$app', ({ app, key, only, reads, work, undone = {}, before, there }) => {
  const FIELDS = ['title', 'of', 'comment', 'block', 'database']
  let apps: FakeApps
  let line: SlowLine
  let programs: ProgramsWithSystems
  const idOf = (workflow: string, index: number): string => `${workflow}-${index}`
  const workflow = (id: string): [string, string] => [`workflows/${id}.yaml`, file({
    id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: Object.fromEntries(FIELDS.map((name) => [name, text])), required: FIELDS },
    steps: work[id]!.map(({ takes }, index) => ({ id: `work-${index}`, title: 'Do it', kind: 'action', action: idOf(id, index), with: takes, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' })), deadline: '1d',
  })]
  const one = (id: string, action: string, takes: string[], values: Record<string, unknown>, more: object = {}): [string, string] => entry(id, { app, connection: 'there', action, title: id, takes: [...takes, ...Object.keys(values)], values, limit: 500, ...more })
  const change = (id: string, action: string, { takes, values, check: [read, given, expects], undo }: Omit<Step, 'action'>): [string, string] =>
    one(id, action, Object.keys(takes), values, { ...(undo && { undo }), decides: { ...(!undo && { effect: 'final', undo: null }), key: ['${run.caseId}'], ...FREE, check: { read, with: given, expect: expects, late: '3s' } } })
  const changes = [...Object.entries(undone).map(([action, more]) => change(action, action, more)), ...Object.entries(work).flatMap(([id, steps]) => steps.map(({ action, ...more }, index) => change(idOf(id, index), action, more)))]

  beforeAll(async () => {
    apps = await startFakeApps({ port: 0 })
    if (app === 'telegram') {
      await apps.do('telegram', 'group', { person: 'adam', add: true })
      await apps.do('telegram', 'admin', {})
    }
    // a question that goes with POST changes nothing
    line = slowLine(apps.url, (method, path) => method !== 'GET' && !/\/(query|search|getChat|getMe)$/.test(path))
    programs = await ProgramsWithSystems.open(line, { there: { settings: { app, sign_in: 'key', only, asks_nobody: [...Object.values(work).flat().map(({ action }) => action), ...Object.keys(undone)].filter((action) => APPS[app]!.actions[action]!.asks_first) }, key, workflows: Object.keys(work) } }, {
      ...filesOfOffice({ there: { kind: 'app', app, title: app, access: 'itself' } }), ...Object.fromEntries([
        ...Object.entries(reads).map(([id, [action, takes, values]]) => one(id, action, takes, values)), ...changes, ...Object.keys(work).map(workflow),
      ]),
      'tests/comes-back.yaml': file({ id: 'comes-back', title: 'It is done', workflow: Object.keys(work)[0], input: Object.fromEntries(FIELDS.map((name) => [name, 'one'])), must: true, expect: { actions: [{ action: idOf(Object.keys(work)[0]!, 0), times: 1 }] } }),
    })
  }, 60_000)
  afterAll(async () => {
    await programs?.drop()
    await line?.close()
    await apps?.stop()
  })

  interface Work { id: string; title: string; input: Record<string, string> }
  async function workOf(word: string, each: number): Promise<Work[]> {
    const all: Work[] = []
    for (const id of Object.keys(work)) for (const [index, title] of names(`${word}-${id}-`, each).entries()) all.push({ id, title, input: { of: 'none', comment: 'none', block: 'none', database: 'none', ...(await before?.(apps, title, index)) } })
    return all
  }
  const order = ({ id, title, input }: Work) => programs.order(id, { title, ...input })
  const found = (all: Work[]) => all.map(({ id, title, input }) => [title, there(apps.state(app), id, title, input)])
  async function expectDone(all: Work[]): Promise<void> {
    const titles = all.map(({ title }) => title)
    // an answer that was cut is looked for until the service must know it, and a slow computer takes longer for it
    const states = await programs.whenOver(titles, 260_000)
    if (app !== 'telegram') {
      expect(titles.map((title) => [title, states[title]])).toEqual(allDone(titles))
      expect(found(all)).toEqual(titles.map((title) => [title, 1]))
      return expect(await programs.unknown()).toEqual([])
    }
    // whoever says that it is done is right, nothing is there twice, and a person is asked about everything else
    const unsure = titles.filter((title) => states[title] !== 'done')
    expect(found(all).filter(([title, times]) => times !== 1 && !(times === 0 && unsure.includes(title as string)))).toEqual([])
    expect(await programs.unknown()).toHaveLength(unsure.length)
  }

  test(`two programs are killed ${KILLS} times while they work: nothing is there twice, and nothing is lost`, async () => {
    const all: Work[] = []
    let falls = 0
    // of a few kills none may meet a call that is on its way: then once more, with other cases
    for (let round = 1; round <= 6 && (round === 1 || line.cut.before + line.cut.after === 0); round++) {
      if (round > 1) await programs.stopAll()
      const cases = await workOf(`killed${round}`, EACH)
      all.push(...cases)
      falls += await programs.fallWhile(KILLS, () => Promise.all(cases.map(async (one) => { await programs.amongTheFalls(KILLS); await order(one) })), { patienceMs: 6_000 })
    }
    await expectDone(all)
    // else nothing was tried
    console.log(`${app}: ${falls} falls, ${all.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
    expect(falls).toBeGreaterThanOrEqual(KILLS)
    expect(line.cut.before + line.cut.after).toBeGreaterThan(0)
    expect(await programs.keysSeen()).toEqual([])
  })
})
