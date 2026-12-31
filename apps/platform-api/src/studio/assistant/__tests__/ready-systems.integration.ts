/**
 * What the assistant proposes when a sentence needs a system that is not there (CNX-3, CNX-12), on PostgreSQL. A test plays the model
 * (assistant-world.ts). Run by `bun run test:platform ready-systems` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { appIds, readExamples } from '@nexgile/agent-connectors/files'
import { checkPackage } from '@nexgile/agent-spec/check'
import { StudioAssistant, type StudioChatMessage, type StudioNeed } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { assistantWorld, REFUND, until, type AssistantWorld, type Model, type ToolSaid } from './assistant-world.ts'

setDefaultTimeout(60_000)

let world: AssistantWorld
let editor: Person
beforeAll(async () => {
  world = await assistantWorld('ready-systems')
  editor = world.c.members.A.editor
}, 120_000)
beforeEach(() => {
  world.w.clock.now += 61_000
})
afterAll(() => world?.close(), 60_000)

const CONNECTIONS = 'connections.yaml'
const BOOK = 'action/book-refund'
/** The project with these connections beside its own. */
const withConnections = (lines: string) => REFUND.map((file) => (file.path === CONNECTIONS ? { ...file, content: `${file.content.trimEnd()}\n${lines}` } : file))
const tasksOf = (id: string) => `  ${id}:\n    title: Tasks of ${id}\n    kind: app\n    app: todoist\n    access: itself\n`

/** What the calls of one answer say. */
async function calls(id: string, all: Array<[name: string, input: Record<string, unknown>]>, { chatId, model }: { chatId?: string; model?: Model } = {}): Promise<{ said: ToolSaid[]; chatId: string; answer: StudioChatMessage }> {
  const said: ToolSaid[] = []
  const { chatId: chat, answer } = await world.ask(editor, id, 'Tell the customer by mail.', async (turn) => {
    for (const [name, input] of all) said.push(await turn.call(name, input))
    await (model ?? (() => turn.done('I looked.')))(turn)
  }, chatId)
  return { said, chatId: chat, answer }
}
/** Why a call was refused. */
const codeOf = ({ result }: ToolSaid) => (result as { code?: string }).code
const look = async (id: string, input: Record<string, unknown>) => (await calls(id, [['read_ready_connections', input]])).said[0]!
const about = async (who: Person, id: string): Promise<StudioAssistant> => StudioAssistant.parse((await world.call(who, 'GET', id)).body)
const need = (sentence: string, ...fits: string[]) => ({ sentence, fits })

/** What is shown for each of these words. Several answers, because one takes long with so many questions, and whoever waits for it may ask only so often in a minute. */
async function shownFor(id: string, words: readonly string[]): Promise<string[][]> {
  const shown: string[][] = []
  for (let at = 0; at < words.length; at += 40) {
    world.w.clock.now += 10 * 60_000
    const { said } = await calls(id, words.slice(at, at + 40).map((find) => ['read_ready_connections', { find }]))
    shown.push(...said.map(({ result }) => (result as { shown: string[] }).shown))
  }
  return shown
}

describe('looking in the ready connections', () => {
  const tasks = appIds().flatMap((app) => readExamples(app).tasks.map((task) => ({ app, ...task })))
  /** Each written task is a call over HTTP, and each new system brings about 40: on a busy machine 1,700 of them take more than a minute. */
  const ALL_TASKS_MS = 300_000
  test('has the right action or start among the first ones for nineteen of twenty written tasks', async () => {
    expect(tasks.length).toBeGreaterThanOrEqual(40)
    const shown = await shownFor(await world.project(), tasks.map(({ text }) => text))
    const missed = tasks.flatMap(({ app, text, finds }, at) => (shown[at]!.includes(`${app}/${finds}`) ? [] : [`${text} → not ${app}/${finds}`]))
    expect(missed.length > tasks.length * 0.05 ? missed : []).toEqual([])
  }, ALL_TASKS_MS)

  test('has it first for nine of ten when the project is connected to its system: many systems have tickets and customers', async () => {
    const missed: string[] = []
    for (const app of appIds()) {
      const own = tasks.filter((task) => task.app === app)
      const shown = await shownFor(await world.project(withConnections(tasksOf('ours').replace('app: todoist', `app: ${app}`))), own.map(({ text }) => text))
      for (const [at, { text, finds }] of own.entries()) {
        const [first] = shown[at]!
        if (first !== `${app}/${finds}`) missed.push(`${text} → ${first ?? 'nothing'}, not ${app}/${finds}`)
      }
    }
    expect(missed.length > tasks.length * 0.1 ? missed : []).toEqual([])
  }, ALL_TASKS_MS)

  test('says of each what it does, what takes it back, and whether the project reaches its system', async () => {
    const bare = await look(await world.project(), { find: 'make a task in Todoist, or find it' })
    expect(bare).toMatchObject({ isError: false, result: { shown: expect.arrayContaining(['todoist/make-task', 'todoist/find-tasks']) } })
    expect(bare.text).toContain('- todoist/make-task: ')
    expect(bare.text).toContain('(changes something, and todoist/delete-task takes it back; the project has no connection to it yet)')
    expect(bare.text).toMatch(/- todoist\/find-tasks: [^\n]*\(only reads; /)
    const connected = await look(await world.project(withConnections(tasksOf('office') + tasksOf('home'))), { find: 'make a task' })
    expect(connected.text).toContain('the project reaches it through the connection office or home)')
  })

  test('the name of a system gives all that it does, its starts too', async () => {
    const { result } = await look(await world.project(), { find: 'Todoist' })
    const { actions, starts } = SUMMARIES.find(({ id }) => id === 'todoist')!
    expect((result as { shown: string[] }).shown.toSorted()).toEqual([...actions, ...starts].map(({ id }) => `todoist/${id}`).toSorted())
  })

  test('a sentence that means the whole system gets all that it does, and first what fits the sentence', async () => {
    const id = await world.project(withConnections(tasksOf('ours')))
    const { shown } = (await look(id, { find: 'remind me to pay the invoice on Friday' })).result as { shown: string[] }
    expect(shown[0]).toBe('todoist/make-task')
    const { actions, starts } = SUMMARIES.find((one) => one.id === 'todoist')!
    expect(shown.filter((name) => name.startsWith('todoist/')).toSorted()).toEqual([...actions, ...starts].map((one) => `todoist/${one.id}`).toSorted())
  })

  test('nothing fits: it says what to do then', async () => {
    const { isError, result, text } = await look(await world.project(), { find: 'Zylinderkopfdichtung' })
    expect([isError, result]).toEqual([false, { total: 0, shown: [] }])
    expect(text).toContain('say so with propose_systems, with an empty list')
  })

  test('an action in full is a file that the check takes, but for what a person decides', async () => {
    const id = await world.project()
    const { result, text } = await look(id, { entries: ['todoist/make-task', 'todoist/find-tasks', 'todoist/task-finished', 'todoist/no-such', 'todoist/make-task'] })
    expect(result).toEqual({ total: 3, shown: ['todoist/make-task', 'todoist/find-tasks', 'todoist/task-finished'] })
    expect(text).toContain('todoist/no-such: no system does this.')
    expect(text).toContain('Add this to "connections" in connections.yaml: todoist: { title: "Todoist", kind: app, app: todoist, access: itself }.')
    expect(text).toContain('Take in todoist/delete-task too')
    expect(text).toMatch(/An entry of "triggers"[^\n]*\n```\n\{"id":"task-finished","kind":"app","connection":"todoist","start":"task-finished","version":"\d+"\}/)
    expect(text).toContain('never say that it is connected')

    // both files as they stand in the answer, in the project
    const files = new Map((await world.files(id)).entries())
    for (const [, path, content] of text.matchAll(/^(\S+), as it would be\n```\n([\s\S]*?)```$/gm)) files.set(path!, content!)
    expect([...files.keys()]).toEqual(expect.arrayContaining(['ontology/actions/make-task.yaml', 'ontology/reads/find-tasks.yaml']))
    files.set(CONNECTIONS, `${files.get(CONNECTIONS)!.trimEnd()}\n  todoist: { title: "Todoist", kind: app, app: todoist, access: itself }\n`)
    const { findings } = checkPackage(new Map([...files].map(([path, content]) => [path, new TextEncoder().encode(content)])), { apps: ALL_FACTS })
    const errors = findings.filter(({ severity, file }) => severity === 'error' && /make-task|find-tasks|connections/.test(file))
    const missing = (part: string) => errors.filter(({ file }) => file.includes(part)).map(({ message }) => /The field "(\w+)" is missing/.exec(message)?.[1] ?? message).toSorted()
    expect(missing('find-tasks')).toEqual(['owner'])
    expect(missing('make-task')).toEqual(['This action does not say how much it may do.', 'This action does not say whether a person has to approve it.', 'check', 'effect', 'key', 'object', 'owner', 'undo'])
    expect(missing('connections')).toEqual([])
  })

  test('reads the connection that the draft adds, and takes a file of another form, or a very large one, for a project without connections', async () => {
    const id = await world.project()
    const content = withConnections(tasksOf('office')).find(({ path }) => path === CONNECTIONS)!.content
    const { said } = await calls(id, [['propose_package_change', { summary: 'With the tasks.', files: [{ path: CONNECTIONS, content }], deleted: [] }], ['read_ready_connections', { find: 'make a task' }]])
    expect(said[0]).toMatchObject({ isError: false, result: { taken: [CONNECTIONS] } })
    expect(said[1]!.text).toContain('through the connection office)')
    for (const broken of ['connections: 3\n', '- one\n', 'connections: [app]\n', 'connections:\n  office:\n', `connections:\n${tasksOf('office')}#${'x'.repeat(210_000)}\n`]) {
      const project = await world.project(REFUND.map((file) => (file.path === CONNECTIONS ? { ...file, content: broken } : file)))
      const { isError, text } = await look(project, { find: 'make a task' })
      expect([isError, text.includes('has no connection to it yet')]).toEqual([false, true])
    }
  })

  test('refuses what it cannot read: nothing, both, control characters, names of another form', async () => {
    const id = await world.project()
    const wrong = [{}, { find: 'mail', entries: ['todoist/make-task'] }, { find: '   ' }, { find: 'a\nb' }, { find: 'x'.repeat(201) }, { entries: [] }, { entries: ['todoist'] }, { entries: ['../../etc/passwd'] }, { entries: ['Todoist/Make-Task'] }]
    for (const one of (await calls(id, wrong.map((input) => ['read_ready_connections', input]))).said) expect([one.isError, codeOf(one)]).toEqual([true, 'invalid_input'])
    expect((await look(id, { entries: ['constructor/prototype', 'todoist/constructor'] })).result).toEqual({ total: 0, shown: [] })
  })
})

describe('the card', () => {
  const CARD: StudioNeed[] = [
    { sentence: 'tell the customer', fits: [{ kind: 'ready', app: 'todoist', does: 'action', id: 'make-task', name: 'Todoist', title: expect.any(String) as unknown as string }, { kind: 'entry', entry: BOOK, title: expect.any(String) as unknown as string }] },
    { sentence: 'when a task is ticked off', fits: [{ kind: 'ready', app: 'todoist', does: 'start', id: 'task-finished', name: 'Todoist', title: expect.any(String) as unknown as string }] },
    { sentence: 'ring the bell', fits: [] },
  ]
  const PROPOSED = { needs: [need('tell the customer', 'todoist/make-task', BOOK, 'todoist/make-task'), need('when a task is ticked off', 'todoist/task-finished'), need('ring the bell')] }

  test('stands under the answer, and is the newest one on the page of services', async () => {
    const id = await world.project()
    expect((await about(editor, id)).proposed).toBeNull()
    const { said, chatId, answer } = await calls(id, [['propose_systems', PROPOSED]])
    expect(said[0]).toMatchObject({ isError: false, result: { needs: 3, fits: 3 }, text: expect.stringContaining('3 proposals for 3 sentences of theirs') })
    expect(answer).toMatchObject({ status: 'done', proposals: CARD, questions: null })
    expect((await world.messages(editor, id, chatId)).map(({ proposals }) => proposals)).toEqual([null, CARD])
    expect((await about(editor, id)).proposed).toEqual({ chatId, needs: CARD })

    // the next answer knows what stood on the card, and a newer card takes the place of this one
    let prompt = ''
    const later = await calls(id, [['propose_systems', { needs: [need('ring the bell')] }]], { chatId, model: (turn) => { prompt = turn.req.prompt; turn.done('Nothing rings a bell.') } })
    expect(prompt).toContain('[On a card, for "tell the customer": todoist/make-task (')
    expect(prompt).toContain('[On a card, for "ring the bell": that nothing fits]')
    expect(later.said[0]!.text).toContain('the words that nothing fits yet, and the other ways')
    expect((await about(editor, id)).proposed).toEqual({ chatId, needs: [CARD[2]!] })
    // another person of the project does not see what was proposed in this chat, and it goes with the chat
    expect((await about(world.c.members.A.owner, id)).proposed).toBeNull()
    expect((await world.call(editor, 'DELETE', id, `/chats/${chatId}`)).status).toBe(204)
    expect((await about(editor, id)).proposed).toBeNull()
  })

  test('a second call replaces it, questions stand beside it, and a wrong name shows nothing', async () => {
    const id = await world.project()
    const { said, answer } = await calls(id, [
      ['propose_systems', { needs: [need('tell the customer', 'todoist/make-task', 'action/ghost', 'mailer/send')] }],
      ['propose_systems', { needs: [need('one', 'todoist/make-task')] }],
      ['propose_systems', { needs: [need('two', 'todoist/find-tasks')] }],
      ['ask_questions', { questions: [{ question: 'Who approves?', options: ['The finance lead', 'The head of finance'], recommended: 0 }] }],
    ])
    expect(said[0]).toMatchObject({ isError: true, result: { code: 'invalid_input' }, text: expect.stringContaining('have action/ghost, mailer/send. Take names') })
    expect(said.slice(1).map(({ isError }) => isError)).toEqual([false, false, false])
    expect(answer.proposals).toEqual([{ sentence: 'two', fits: [expect.objectContaining({ id: 'find-tasks' })] }])
    expect(answer.questions).toHaveLength(1)
  })

  test('a system that a rule of the organisation does not allow is named as such, and never stands on the card', async () => {
    const id = await world.project()
    await world.w.t.admin`insert into org_unit_rules (org_id, unit_id, layer, number, connections_not) values (${world.A}, null, 'own', 1, array['todoist'])`
    try {
      const { said, answer } = await calls(id, [
        ['read_ready_connections', { find: 'make a task' }],
        ['propose_systems', { needs: [need('one', 'todoist/make-task')] }],
        ['propose_systems', { needs: [need('one')] }],
      ])
      expect(said[0]!.text).toMatch(/- todoist\/make-task: [^\n]*a rule of the organisation does not allow this system here, so do not propose it\)/)
      expect(said[1]).toMatchObject({ isError: true, result: { code: 'invalid_input' }, text: expect.stringContaining('does not allow Todoist in this project') })
      expect(said[2]!.isError).toBe(false)
      expect(answer.proposals).toEqual([{ sentence: 'one', fits: [] }])
    } finally {
      await world.w.t.admin`delete from org_unit_rules where org_id = ${world.A}`
    }
    const { said } = await calls(id, [['propose_systems', { needs: [need('one', 'todoist/make-task')] }]])
    expect(said[0]!.isError).toBe(false)
  })

  test('an action that somebody took out of the map meanwhile cannot be proposed', async () => {
    const id = await world.project()
    const again: ToolSaid[] = []
    const { said, answer } = await calls(id, [['propose_systems', { needs: [need('book it', BOOK)] }]], {
      model: async (turn) => {
        await world.save(id, [], ['ontology/actions/book-refund.yaml'])
        again.push(await turn.call('propose_systems', { needs: [need('book it again', BOOK)] }))
        turn.done('It is gone.')
      },
    })
    expect([...said, ...again].map((one) => (one.isError ? codeOf(one) : 'taken'))).toEqual(['taken', 'invalid_input'])
    expect(answer.proposals).toMatchObject([{ sentence: 'book it' }])
  })

  test('nothing is put on the card of an answer that ends while the call waits for the chat', async () => {
    const id = await world.project()
    let late: Promise<ToolSaid> | undefined
    const { answer } = await calls(id, [], {
      model: async (turn) => {
        await world.w.t.admin.begin(async (tx) => {
          await tx`select 1 from studio_chats where id = ${turn.req.chatId} for update`
          late = turn.call('propose_systems', { needs: [need('too late')] })
          await until('the call to wait', async () => (await tx`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length, (waiting) => waiting === 1)
          await tx`update studio_chat_messages set status = 'canceled', finished_at = now() where chat_id = ${turn.req.chatId} and status = 'streaming'`
        })
        await late
      },
    })
    const said = await late!
    expect([said.isError, codeOf(said)]).toEqual([true, 'forbidden'])
    expect(answer.proposals).toBeNull()
  })

  test('is not kept with an answer that did not come to its end', async () => {
    const id = await world.project()
    const { answer, chatId } = await calls(id, [['propose_systems', PROPOSED]], { model: (turn) => turn.push({ kind: 'error', error: 'turn_failed' }) })
    expect([answer.status, answer.proposals]).toEqual(['failed', null])
    expect((await about(editor, id)).proposed).toBeNull()
    expect((await world.messages(editor, id, chatId)).at(-1)!.proposals).toBeNull()
  })

  test('takes words as they are, and refuses what does not fit on it', async () => {
    const id = await world.project()
    const words = '<b>"Tell"</b> the customer’s 🧾 & {{case.id}} \\ $1'
    const wrong = [
      { needs: [] }, { needs: [{ sentence: '', fits: [] }] }, { needs: [{ sentence: 'x'.repeat(301), fits: [] }] }, { needs: [need('a\u0000b')] }, { needs: Array.from({ length: 9 }, () => need('a')) },
      { needs: [need('a', ...Array.from({ length: 6 }, (_, n) => `todoist/action-${n}`))] }, { needs: [need('a', 'todoist')] }, { needs: [need('a', 'rule/refund-allowed')] },
    ]
    const half = await calls(id, [['propose_systems', { needs: [need('Pay 🧾'.slice(0, -1))] }]])
    expect(half.answer.proposals).toEqual([{ sentence: 'Pay \ufffd', fits: [] }])
    const { said, answer } = await calls(id, [['propose_systems', { needs: [need(words)] }], ...wrong.map((input): [string, Record<string, unknown>] => ['propose_systems', input])])
    expect(said.map((one) => (one.isError ? codeOf(one) : 'taken'))).toEqual(['taken', ...wrong.map(() => 'invalid_input')])
    expect(answer.proposals).toEqual([{ sentence: words, fits: [] }])
  })
})

test('with studio.gaps.cnx off, neither tool is there, a call says so, and the assistant is not told about them', async () => {
  const id = await world.project()
  const { flags } = world.app.deps
  const isEnabled = flags.isEnabled.bind(flags)
  flags.isEnabled = (key, subject) => key !== 'studio.gaps.cnx' && isEnabled(key, subject)
  try {
    let listed: string[] = []
    let prompt = ''
    const { said } = await calls(id, [['read_ready_connections', { find: 'make a task' }], ['propose_systems', { needs: [need('a')] }]], {
      model: async (turn) => {
        listed = (await turn.tools.listTools()).tools.map(({ name }) => name)
        prompt = turn.req.prompt
        turn.done('I looked.')
      },
    })
    expect(said.map((one) => [one.isError, codeOf(one)])).toEqual([[true, 'feature_disabled'], [true, 'feature_disabled']])
    expect(listed).toContain('read_business_map')
    for (const name of ['read_ready_connections', 'propose_systems']) expect([listed.includes(name), prompt.includes(name)]).toEqual([false, false])
  } finally {
    flags.isEnabled = isEnabled
  }
})
