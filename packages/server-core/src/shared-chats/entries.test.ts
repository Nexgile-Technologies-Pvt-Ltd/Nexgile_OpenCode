/** SHW-4: the copy of a chat that its readers get: whole, masked, and without what is left out. */
import { withOutsideFiles } from '@nexgile/shared/threads/outside-files'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { NOTHING_HIDDEN, SHARED_CHAT_LIMITS, SharedChatEntry, type SharedChatHides, SharedChatLook } from '@nexgile/platform-client'
import type { LookedAt } from '@nexgile/shared/message-rules'
import { type ChatToShare, type CopierOptions, type DrawnCreation, NotLookedAt, SharedChatCopier } from './entries'
import { KNOWN_SECRET } from './looks'

const PNG = Uint8Array.from('\x89PNG\r\n\x1a\n', sign => sign.charCodeAt(0))
const CUSTOMERS = `name,email\n${['Anna Huber', 'Ben Alt', 'Cara Neu', 'Dora Jung'].map((name, i) => `${name},person${i}@gmail.com`).join('\n')}`
const ME = '0190a0a0-0000-7000-8000-000000000001'

let root: string
let folder: string
let ownFolder: string
let count = 0
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'shared-entries-')))
  ;[folder, ownFolder] = [join(root, 'shop'), join(root, 'sessions', 'one')]
  for (const one of [folder, join(ownFolder, 'attachments')]) mkdirSync(one, { recursive: true })
  count = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const message = (role: Message['role'], content: string, more: Partial<Message> = {}): Message => ({ id: `msg-${1_767_000_000_000 + count}-m${count}`, role, content, timestamp: 1_767_000_000_000 + count++, ...more })
const step = (toolName: string, toolInput: Record<string, unknown>, toolResult: string, more: Partial<Message> = {}) =>
  message('tool', '', { toolName, toolInput, toolResult, toolStatus: 'completed', toolUseId: `use-${count}`, turnId: 'turn', ...more })
const chat = (messages: Message[], more: Partial<ChatToShare> = {}): ChatToShare => ({
  id: 'one', workspaceRoot: root, title: 'Bills with a wrong tax', isWorking: false, doing: null, ask: null, askedBy: null, repository: 'acme/shop', branch: 'main', pullRequest: null,
  messages, folder, ownFolder, ...more,
})
const copier = (more: Partial<CopierOptions> = {}) =>
  new SharedChatCopier({ known: text => text.replaceAll('tulip-42', KNOWN_SECRET), knownNow: () => 1, creation: () => 'gone', ...more })
const hides = (more: Partial<SharedChatHides>): SharedChatHides => ({ ...NOTHING_HIDDEN, ...more })
const copy = async (messages: Message[], what: SharedChatHides = NOTHING_HIDDEN, more: Partial<ChatToShare> = {}, options: Partial<CopierOptions> = {}) => {
  const made = await copier(options).copy(chat(messages, more), what)
  for (const { entry } of made.entries) expect(SharedChatEntry.safeParse(entry).success).toBe(true)
  return made
}
const entriesOf = async (...args: Parameters<typeof copy>) => (await copy(...args)).entries.map(({ entry }) => entry)

describe('the copy of a chat', () => {
  it('has what its people wrote, its answers and its steps, with who wrote it', async () => {
    const entries = await entriesOf([
      message('user', 'The tax is wrong.', { author: { id: ME, name: 'Mia\u202E Member' } }),
      message('assistant', 'I look.', { isIntermediate: true, turnId: 'turn' }),
      step('Edit', { file_path: join(folder, 'src/tax.ts'), old_string: 'a', new_string: 'b' }, 'done', { toolDiffStats: { additions: 1, deletions: 1 }, toolIntent: 'Repair the tax', toolDuration: 12.5 }),
      message('assistant', 'It works.'),
      message('plan', '1. Do it'),
      message('error', 'No answer', { errorTitle: 'The model is away' }),
      message('user', 'New on the pull request.\n\nAll of it.', { sender: 'github' }),
      message('user', 'Thanks', { outside: { door: 'shared_chat', id: 'number' }, author: { id: ME, name: 'Victor' }, sentAs: 'shared:number' }),
    ])
    expect(entries.map(({ type, content }) => [type, content])).toEqual([
      ['user', 'The tax is wrong.'], ['assistant', 'I look.'], ['tool', ''], ['assistant', 'It works.'], ['plan', '1. Do it'], ['error', 'No answer'], ['user', 'New on the pull request.'], ['user', 'Thanks'],
    ])
    expect(entries[0]!.author).toEqual({ id: ME, name: 'Mia Member' })
    expect(entries[1]).toMatchObject({ isIntermediate: true, turnId: 'turn' })
    expect(entries[2]).toMatchObject({ toolName: 'Edit', wrote: ['src/tax.ts'], toolDiffStats: { additions: 1, deletions: 1 }, toolIntent: 'Repair the tax', toolDuration: 12.5, toolInput: { old_string: 'a', new_string: 'b' }, toolResult: 'done' })
    expect(entries[5]).toMatchObject({ errorTitle: 'The model is away' })
    expect(entries[6]!.author).toEqual({ id: null, name: 'GitHub' })
    expect(entries[7]).toMatchObject({ sentAs: 'number', author: { name: 'Victor' } })
  })

  it('says nothing of what the app or another agent tells this one, and shows what the chat shows instead', async () => {
    const entries = await entriesOf([
      message('user', 'The brief of the thread', { hidden: true, shownAs: 'Repair the bills' }), message('user', 'A program is done', { hidden: true }), message('user', 'From the coordinator', { sender: 'coordinator' }),
      message('user', 'Go on', { sender: 'app' }), message('user', 'Thread', { sender: 'thread' }), message('info', 'Compacted'), message('status', 'x'), message('warning', 'y'), message('auth-request', 'Sign in'), message('assistant', '  '),
    ])
    expect(entries.map(({ content }) => content)).toEqual(['Repair the bills'])
  })

  it('says that a budget is at its end, without the amount: a reader whose words wait knows why', async () => {
    const budgetEnd = { scope: 'person', work: 'all', period: 'month', resetsAt: '2027-02-01T00:00:00.000Z', timeZone: 'Europe/Berlin', amountUsd: 25, person: ME } as const
    const entries = await entriesOf([message('user', 'Repair the bills'), message('info', "This month's budget of the person whom this work is for is used.", { infoLevel: 'warning', budgetEnd })])
    expect(entries.map(({ type, content }) => [type, content])).toEqual([['user', 'Repair the bills'], ['error', "This month's budget of the person whom this work is for is used."]])
    expect(JSON.stringify(entries)).not.toMatch(/25|amount|budgetEnd/)
  })

  it('masks secrets everywhere, and counts them', async () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`
    const messages = [
      message('user', `Use tulip-42 and ${token}`, { author: { id: 'local', name: 'Mia' } }),
      step('Bash', { command: 'echo tulip-42', env: { password: 'hidden-one' } }, 'tulip-42\nPASSWORD=hidden-two', { toolIntent: 'Print tulip-42', toolDisplayName: 'tulip-42' }),
      message('error', 'tulip-42', { errorTitle: 'tulip-42' }),
    ]
    const made = await copy(messages, NOTHING_HIDDEN, { title: 'About tulip-42', doing: 'echo tulip-42', branch: 'tulip-42', ask: { kind: 'question', id: 'q', questions: [{ header: 'tulip-42', text: 'Is tulip-42 right?', isMultiple: false, choices: [] }] } })
    const all = JSON.stringify(made)
    for (const secret of ['tulip', token, 'hidden-one', 'hidden-two']) expect([secret, all.includes(secret)]).toEqual([secret, false])
    expect(all).toContain(KNOWN_SECRET)
    expect(made.entries[0]!.entry.author!.id).toBeNull()
    const look = await copier().preview(chat(messages, { title: 'About tulip-42' }), NOTHING_HIDDEN)
    expect(JSON.stringify(look)).not.toContain('tulip')
    expect(look.items.every(({ secrets }) => secrets > 0)).toBe(true)
    expect(look.secrets).toBe(look.items.reduce((sum, { secrets }) => sum + secrets, 0))
    // What is left out holds none that a reader could miss
    expect((await copier().preview(chat(messages), hides({ steps: messages.map(({ id }) => id) }))).secrets).toBe(0)
  })

  it('names a step for whoever shares it: the command, the file, or what it looked for', async () => {
    const look = await copier().preview(chat([
      step('Bash', { command: 'ls -la\necho done' }, 'x'), step('Edit', { file_path: join(folder, 'src/tax.ts'), old_string: 'a', new_string: 'b' }, 'ok'),
      step('Read', { file_path: join(folder, 'customers.csv') }, 'x', { toolDisplayName: 'Read File' }), step('Read', { file_path: '/etc/hosts' }, 'x'), step('Grep', { pattern: 'tulip-42', path: ' ' }, 'x'),
      step('WebFetch', { url: 'https://example.org/tax' }, 'x', { toolIntent: 'Read about the tax' }), step('browser_tool', {}, 'x', { toolDisplayName: 'Browser' }), step('list', { path: folder }, 'x'),
    ]), NOTHING_HIDDEN)
    expect(look.items.map(({ label }) => label)).toEqual(['ls -la', 'src/tax.ts', 'Read File customers.csv', `Read ${resolve('/etc/hosts').replaceAll('\\', '/')}`, expect.stringMatching(/^Grep (?!.*tulip)/), 'Read about the tax', 'Browser', `list ${folder}`])
  })

  it('leaves out what may hold personal data until somebody lets it through', async () => {
    const messages = [message('user', 'Who are they?'), step('Bash', { command: 'cat customers.csv' }, CUSTOMERS), message('assistant', 'Four people.')]
    const [, hidden] = await entriesOf(messages)
    expect(hidden).toEqual({ id: messages[1]!.id, type: 'left_out', at: 0, content: '', why: 'personal_data' })
    const look = await copier().preview(chat(messages), NOTHING_HIDDEN)
    expect(SharedChatLook.safeParse(look).success).toBe(true)
    expect(look.items.map(({ kind, label, isShown }) => [kind, label, isShown])).toEqual([['message', 'Who are they?', true], ['step', 'cat customers.csv', false], ['answer', 'Four people.', true]])
    expect(look.items[1]!.found).toEqual({ why: 'personal_data', kinds: expect.arrayContaining(['email']), isLocked: false })
    const through = hides({ shown: [messages[1]!.id] })
    expect((await entriesOf(messages, through))[1]).toMatchObject({ type: 'tool', toolResult: CUSTOMERS })
    expect((await copier().preview(chat(messages), through)).items[1]).toMatchObject({ isShown: true, found: { isLocked: false } })
  })

  it('keeps back for good what a rule of the organisation holds back, and says nothing while nobody can look', async () => {
    const messages = [message('user', 'Project Falcon starts'), step('Bash', { command: 'ls falcon' }, 'a b'), message('assistant', 'Fine')]
    const asked: Array<{ text: string; from: object }> = []
    let answer: (text: string) => Partial<LookedAt> = text => ({ then: /falcon/i.test(text) ? 'hide' : 'pass' })
    const rules = () => ({
      look: async (_chat: string, texts: readonly string[], from: object) => texts.map((text): LookedAt => { asked.push({ text, from }); return { then: 'pass', text, rules: [], asked: [], ...answer(text) } }),
      stamp: () => 'one',
    })
    const through = hides({ shown: messages.map(({ id }) => id) })
    expect((await entriesOf(messages, through, {}, { rules })).map(({ type, why }) => [type, why])).toEqual([['left_out', 'personal_data'], ['left_out', 'personal_data'], ['assistant', undefined]])
    expect(asked.map(({ from }) => from)).toContainEqual({ place: 'command', of: `shared:${messages[1]!.id}`, isGiven: true, isNoted: false })
    expect((await copier({ rules }).preview(chat(messages), through)).items[0]!.found).toEqual({ why: 'personal_data', kinds: [], isLocked: true })
    for (const then of ['ask', 'refuse'] as const) {
      answer = () => ({ then })
      expect((await entriesOf(messages, through, {}, { rules })).every(({ type }) => type === 'left_out')).toBe(true)
    }
    answer = () => ({ then: 'pass', problem: 'Not known yet' })
    await expect(copier({ rules }).copy(chat(messages), NOTHING_HIDDEN)).rejects.toBeInstanceOf(NotLookedAt)
  })

  it('has no name when that says what is left out, holds personal data or is kept back by a rule', async () => {
    const [first, second] = [message('user', 'Pay Anna  Huber\n4,000 a month, please. Or more?'), message('assistant', 'I look')]
    const titleOf = async (title: string, what = NOTHING_HIDDEN, options: Partial<CopierOptions> = {}) => {
      const one = copier(options)
      const made = await one.copy(chat([first, second], { title }), what)
      expect((await one.preview(chat([first, second], { title }), what)).title).toBe(made.title)
      return made.title
    }
    expect(await titleOf('Pay Anna Huber 4,000 a month…')).toBe('Pay Anna Huber 4,000 a month…')
    for (const what of [hides({ steps: [first.id] }), hides({ until: first.id })]) {
      expect(await titleOf('Pay Anna Huber 4,000 a month…', what)).toBe('')
      expect(await titleOf('pay anna huber 4,000 a month...', what)).toBe('')
      // Somebody gave it another name
      expect(await titleOf('Bills', what)).toBe('Bills')
    }
    expect(await titleOf('Write to anna.huber@gmail.com')).toBe('')
    const asked: string[] = []
    const rules = () => ({ look: async (_chat: string, texts: readonly string[]) => texts.map((text): LookedAt => { asked.push(text); return { then: /falcon/i.test(text) ? 'hide' : 'pass', text, rules: [], asked: [] } }), stamp: () => 'one' })
    expect(await titleOf('Falcon', NOTHING_HIDDEN, { rules })).toBe('')
    // The same name is looked at once
    expect(asked.filter(text => text === 'Falcon')).toHaveLength(1)
  })

  it('does not say what it does now when that step is left out', async () => {
    const running = step('Bash', { command: 'cat salaries.csv' }, '', { toolStatus: 'executing' })
    const messages = [message('user', 'Look'), running]
    expect((await copy(messages, NOTHING_HIDDEN, { isWorking: true, doing: 'cat salaries.csv' })).now.doing).toBe('cat salaries.csv')
    expect((await copy(messages, hides({ steps: [running.id] }), { isWorking: true, doing: 'cat salaries.csv' })).now).toMatchObject({ isWorking: true, doing: null })
  })

  it('leaves out single steps, what was done inside of them, and everything before a message', async () => {
    const messages = [
      message('user', 'First'), step('Task', { prompt: 'x' }, 'done', { toolUseId: 'task' }), step('Bash', { command: 'inside' }, 'in', { parentToolUseId: 'task', toolUseId: 'child' }),
      step('Bash', { command: 'deeper' }, 'in', { parentToolUseId: 'child' }), message('assistant', 'Last'),
    ]
    const why = async (what: SharedChatHides, of = messages) => (await entriesOf(of, what)).map(({ type, why }) => (type === 'left_out' ? why : type))
    expect(await why(hides({ steps: [messages[1]!.id] }))).toEqual(['user', 'author', 'author', 'author', 'assistant'])
    expect(await why(hides({ steps: ['gone'] }))).toEqual(['user', 'tool', 'tool', 'tool', 'assistant'])
    expect(await why(hides({ until: messages[1]!.id }))).toEqual(['author', 'author', 'author', 'author', 'assistant'])
    // The chat was rewound: the message is gone, and what was before it stays out
    const rewound = [...messages.slice(0, 1), message('user', 'Again')]
    expect(await why(hides({ until: messages[1]!.id }), rewound)).toEqual(['author', 'user'])
    expect(await why(hides({ until: 'of-another-kind' }), rewound)).toEqual(['author', 'author'])
  })

  it('can say which files changed and not how', async () => {
    const write = (more: Partial<Message> = {}) => step('Write', { file_path: join(folder, 'list.csv'), content: CUSTOMERS }, 'File written: tulip-42', more)
    const messages = [write(), write({ isError: true }), write({ toolStatus: 'executing', toolResult: undefined })]
    const what = hides({ files: true })
    const [done, failed, going] = await entriesOf(messages, what)
    expect(done).toMatchObject({ type: 'tool', wrote: ['list.csv'], isWroteHidden: true, toolInput: { file_path: join(folder, 'list.csv') } })
    for (const entry of [done, failed, going]) expect(JSON.stringify(entry)).not.toMatch(/gmail|content":"[^"]|File written/)
    const look = await copier().preview(chat(messages), what)
    expect(look).toMatchObject({ files: ['list.csv'], secrets: 0 })
    expect(look.items.map(({ isShown, found }) => [isShown, found])).toEqual([[true, null], [true, null], [true, null]])
    // Without it the content is looked at; what a step that failed wanted to write is in no file, and is not said
    const [shown, other] = await entriesOf(messages)
    expect(shown!.type).toBe('left_out')
    expect(other!.toolInput).toEqual({ file_path: join(folder, 'list.csv') })
  })

  it('cuts what is long, and the beginning of a very long chat in one piece', async () => {
    const [long] = await entriesOf([step('Bash', { command: 'x'.repeat(30_000), more: 'y'.repeat(50_000), rest: 'z'.repeat(30_000) }, 'r'.repeat(90_000))])
    expect(long!.isCut).toBe(true)
    expect(long!.toolResult!.length).toBeLessThanOrEqual(SHARED_CHAT_LIMITS.text)
    expect(JSON.stringify(long!.toolInput).length).toBeLessThan(SHARED_CHAT_LIMITS.input + 200)
    const many = Array.from({ length: SHARED_CHAT_LIMITS.entries + 5 }, (_, i) => message('user', `m${i}`))
    const made = await copy(many)
    expect(made.now.isCutAtStart).toBe(true)
    expect(made.entries).toHaveLength(SHARED_CHAT_LIMITS.entries - 995)
    expect(made.entries[0]!.entry.content).toBe('m1000')
    // The place where the chat begins for its readers may be among those that are not sent
    expect((await copy(many, hides({ until: many[10]!.id }))).entries[0]!.entry.type).toBe('user')
  }, 30_000)

  it('looks at nothing twice, and again when there is another secret or another rule', async () => {
    const messages = Array.from({ length: 20 }, (_, i) => message('assistant', `Answer ${i} with tulip-42`))
    let [looks, secrets, rule] = [0, 1, 'one']
    const one = copier({ known: text => { looks++; return text }, knownNow: () => secrets, rules: () => ({ look: async (_c, texts) => texts.map(text => ({ then: 'pass', text, rules: [], asked: [] })), stamp: () => rule }) })
    const first = await one.copy(chat(messages), NOTHING_HIDDEN)
    const after = async () => { looks = 0; await one.copy(chat(messages), NOTHING_HIDDEN); return looks }
    const rest = await after()
    expect(rest).toBeLessThan(5)
    messages[3] = { ...messages[3]!, content: 'Another answer' }
    // its words and its label
    expect(await after()).toBe(rest + 2)
    secrets++
    expect(await after()).toBeGreaterThanOrEqual(20)
    rule = 'two'
    expect(await after()).toBeGreaterThanOrEqual(20)
    const second = await one.copy(chat(messages), NOTHING_HIDDEN)
    expect(second.entries.map(({ digest }, i) => digest === first.entries[i]!.digest)).toEqual(messages.map((_, i) => i !== 3))
  })

  it('never fails for a strange message', async () => {
    const entries = await entriesOf([
      message('assistant', 'x', { id: 'x'.repeat(300) }), message('user', 'same', { id: 'twice' }), message('user', 'again', { id: 'twice' }), message('tool', '', { toolName: 'n'.repeat(900), toolStatus: 'pending' }),
      step('Bash', { command: 7, nested: { deep: { deeper: { deepest: {} } } } }, '\u0000\uD800'), message('user', 'time', { timestamp: Number.NaN }),
      message('tool', 'x', { toolName: 'Odd', toolStatus: 'sleeping' as never }),
    ])
    expect(entries.map(({ type }) => type)).toEqual(['user', 'tool', 'tool', 'user', 'left_out'])
  })
})

describe('what the chat does and asks now', () => {
  const question = { header: 'Tax', text: 'Which one?', isMultiple: false, choices: [{ label: 'Nine', description: '9 %' }, { label: 'Ten', description: '' }] }
  const ask = (more: object = {}): ChatToShare['ask'] => ({ kind: 'question', id: 'q1', questions: [{ ...question, ...more }] })
  const nowOf = async (more: Partial<ChatToShare>, messages: Message[] = [], what = NOTHING_HIDDEN) => (await copy(messages, what, more)).now

  it('is a question that a reader sees whole, else one for whoever works there', async () => {
    expect((await nowOf({ ask: ask() })).ask).toEqual(ask() as never)
    for (const more of [
      { choices: [{ label: 'tulip-42', description: '' }] }, { choices: [{ label: 'Ni\u202Ene', description: '' }] }, { text: 'x'.repeat(4_001) }, { choices: Array.from({ length: 13 }, (_, i) => ({ label: `${i}`, description: '' })) },
      { text: 'Is anna.huber@gmail.com right?' }, { choices: [{ label: 'anna.huber@gmail.com', description: '' }] },
    ]) expect([more, (await nowOf({ ask: ask(more) })).ask]).toEqual([more, { kind: 'member' }])
    expect((await nowOf({ ask: { kind: 'member' } })).ask).toEqual({ kind: 'member' })
    expect((await nowOf({})).ask).toBeNull()
  })

  it('is not said when the step that asks is left out', async () => {
    const asks = step('ask_followup_question', { question: 'Which one?' }, '', { toolStatus: 'executing' })
    expect((await nowOf({ ask: ask(), askedBy: asks.id }, [asks])).ask?.kind).toBe('question')
    expect((await nowOf({ ask: ask(), askedBy: asks.id }, [asks], hides({ steps: [asks.id] }))).ask).toEqual({ kind: 'member' })
  })

  it('names what it does, its repository and its pull request', async () => {
    const pullRequest = { number: 7, url: 'https://github.com/acme/shop/pull/7', state: 'open' as const }
    expect(await nowOf({ isWorking: true, doing: 'Run\nthe tests', pullRequest })).toEqual({ isWorking: true, doing: 'Run the tests', ask: null, repository: 'acme/shop', branch: 'main', pullRequest, isCutAtStart: false })
    expect((await nowOf({ doing: 'Mail to anna.huber@gmail.com' })).doing).toBeNull()
    expect((await nowOf({ pullRequest: { ...pullRequest, url: 'javascript:alert(1)' } })).pullRequest).toBeNull()
  })
})

describe('files', () => {
  const attached = (name: string, bytes: string | Uint8Array, more: object = {}) => {
    const storedPath = join(ownFolder, 'attachments', name)
    writeFileSync(storedPath, bytes)
    return { id: name, type: 'text' as const, name, mimeType: 'text/plain', size: 1, storedPath, ...more }
  }

  it('go with the message that shows them, by what is in them', async () => {
    writeFileSync(join(ownFolder, 'shot.png'), PNG)
    writeFileSync(join(folder, 'page.png'), Buffer.concat([PNG, Buffer.from('page')]))
    writeFileSync(join(folder, 'fake.png'), '<svg onload="alert(1)">')
    writeFileSync(join(ownFolder, 'film.webm'), Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1]))
    const shot = join(ownFolder, 'shot.png')
    const messages = [
      message('user', 'See', { attachments: [attached('note.txt', 'Hello'), attached('photo.png', Buffer.concat([PNG, Buffer.from('photo')]), { type: 'image', mimeType: 'image/png' })] }),
      step('browser_tool', {}, `Saved\n\`\`\`image-preview\n${JSON.stringify({ src: shot })}\n\`\`\``),
      step('computer_use', {}, `\`\`\`screen-film\n${JSON.stringify({ video: join(ownFolder, 'film.webm'), steps: [{ did: 'click', picture: shot }] })}\n\`\`\``),
      message('assistant', '![page](page.png) ![fake](fake.png) ![gone](gone.png) ![other](../sessions/two/x.png)'),
    ]
    const made = await copy(messages)
    const files = made.entries.map(({ entry }) => entry.files!.map(({ kind, name, type, key, why }) => [kind, name, type, key ? 'there' : why]))
    expect(files).toEqual([
      [['file', 'note.txt', 'text/plain', 'there'], ['picture', 'photo.png', 'image/png', 'there']],
      [['picture', 'shot.png', 'image/png', 'there']],
      [['film', 'film.webm', 'video/webm', 'there'], ['picture', 'shot.png', 'image/png', 'there']],
      [['picture', 'page.png', 'image/png', 'there'], ['picture', 'fake.png', 'image/png', 'gone'], ['picture', 'gone.png', 'image/png', 'gone'], ['picture', 'x.png', 'image/png', 'gone']],
    ])
    expect(made.entries[1]!.entry.files![0]!.path).toBe(shot)
    expect(made.entries.flatMap(({ files }) => files.map(({ path }) => path))).toEqual([join(ownFolder, 'attachments', 'note.txt'), join(ownFolder, 'attachments', 'photo.png'), shot, join(ownFolder, 'film.webm'), shot, join(folder, 'page.png')])
    expect(await copier().preview(chat(messages), NOTHING_HIDDEN)).toMatchObject({ pictures: 3, films: 1, creations: 0 })
  })

  it('has what came along with words from outside as its files, without the path, and only from where such files are kept', async () => {
    const kept = join(root, 'projects', 'shop', 'threads', 'pasted')
    for (const one of [kept, join(ownFolder, 'pasted')]) mkdirSync(one, { recursive: true })
    const at = (from: string) => join(from, '2027-01-01T02-38-50-736Z-2224a7-preview-comment.png')
    for (const one of [at(kept), at(join(ownFolder, 'pasted')), join(folder, 'secret.png')]) writeFileSync(one, Buffer.concat([PNG, Buffer.from(one)]))
    const outside = { door: 'preview', id: 'number' }
    const said = async (content: string, more: Partial<Message> = {}, how: Partial<ChatToShare> = { outsideFolder: kept }) => {
      const [made] = (await copy([message('user', content, { outside, ...more })], NOTHING_HIDDEN, how)).entries
      return [made!.entry.content, (made!.entry.files ?? []).map(({ name, kind, key, why }) => [name, kind, key ? 'there' : why]), made!.files.length]
    }
    const there = ['Too small.', [['preview-comment.png', 'picture', 'there']], 1]
    expect(await said(withOutsideFiles('Too small.', [at(kept)]))).toEqual(there)
    expect(await said(withOutsideFiles('Too small.', [at(join(ownFolder, 'pasted'))]), {}, {})).toEqual(there)
    expect(await said('The brief.', { hidden: true, shownAs: withOutsideFiles('Too small.', [at(kept)]) })).toEqual(there)
    // A picture of the project, a chat that is no thread's, and the same line in somebody's own message
    expect(await said(withOutsideFiles('Too small.', [join(folder, 'secret.png')]))).toEqual(['Too small.', [['secret.png', 'picture', 'gone']], 0])
    expect(await said(withOutsideFiles('Too small.', [at(kept)]), {}, {})).toEqual(['Too small.', [['preview-comment.png', 'picture', 'gone']], 0])
    const own = withOutsideFiles('Too small.', [at(kept)])
    expect(await said(own, { outside: undefined })).toEqual([own, [], 0])
    expect(await said(withOutsideFiles(own, []))).toEqual([own.replace('[Attached:', '[Attached :'), [], 0])
  })

  it('stay here with a key in them, and wait for a yes with personal data or when nobody can look into them', async () => {
    const of = async (one: ReturnType<typeof attached>, isShown = false) => {
      const asks = message('user', 'See', { attachments: [one] })
      return (await entriesOf([asks], isShown ? hides({ shown: [asks.id] }) : NOTHING_HIDDEN))[0]!
    }
    expect((await of(attached('.env', 'NAME=tulip-42'))).files![0]).toMatchObject({ key: null, why: 'held' })
    expect((await of(attached('customers.csv', CUSTOMERS))).type).toBe('left_out')
    expect((await of(attached('customers.csv', CUSTOMERS), true)).files![0]).toMatchObject({ key: expect.any(String) })
    const pdf = attached('drawing.pdf', '%PDF-1.7\0\0', { type: 'pdf', mimeType: 'application/pdf' })
    expect((await of(pdf)).type).toBe('left_out')
    expect((await of(pdf, true)).files![0]).toMatchObject({ kind: 'file', key: expect.any(String) })
    // A Word file is read as the words that were taken out of it
    const markdownPath = attached('letter.md', 'Dear Anna').storedPath
    expect((await of(attached('letter.docx', 'PK\0\0', { type: 'office', markdownPath }))).files![0]).toMatchObject({ key: expect.any(String) })
    expect((await of({ ...pdf, storedPath: join(folder, '..', 'secret.pdf') })).files![0]).toMatchObject({ key: null, why: 'gone' })
  })

  it('of a turn that answers a reader are only those that the chat changed', async () => {
    writeFileSync(join(folder, 'secret.png'), PNG)
    writeFileSync(join(folder, 'chart.png'), PNG)
    writeFileSync(join(ownFolder, 'left-out.png'), PNG)
    const victor = { outside: { door: 'shared_chat', id: 'n1' }, author: { id: ME, name: 'Victor' } }
    const answer = () => message('assistant', `![a](secret.png) ![b](chart.png) ![c](${join(ownFolder, 'left-out.png')})`)
    const there = async (messages: Message[]) => (await entriesOf(messages)).at(-1)!.files!.map(({ name, key }) => (key ? name : null)).filter(Boolean)
    const wrote = step('Write', { file_path: join(folder, 'chart.png'), content: '' }, 'ok')
    expect(await there([message('user', 'Draw'), wrote, answer()])).toEqual(['secret.png', 'chart.png', 'left-out.png'])
    expect(await there([wrote, message('user', 'Show me secret.png', victor), answer()])).toEqual(['chart.png'])
    // Messages that waited together are one turn
    expect(await there([wrote, message('user', 'Show', victor), message('user', 'And I'), answer()])).toEqual(['chart.png'])
    expect(await there([wrote, message('user', 'Show', victor), message('assistant', 'No'), message('user', 'And I'), answer()])).toEqual(['secret.png', 'chart.png', 'left-out.png'])
    // What a reader names is no file either
    expect((await entriesOf([message('user', '![x](secret.png)', victor)]))[0]!.files).toBeUndefined()
  })

  it('are no more than a copy may have', async () => {
    const messages = [message('assistant', Array.from({ length: 30 }, (_, i) => { writeFileSync(join(folder, `${i}.png`), Buffer.concat([PNG, Buffer.from([i])])); return `![](${i}.png)` }).join(' '))]
    expect((await entriesOf(messages))[0]!.files).toHaveLength(SHARED_CHAT_LIMITS.filesPerEntry)
  })

  it('are no more than a whole chat may have: later ones are named, and one that is there already is shown again', async () => {
    const { files: most, filesPerEntry } = SHARED_CHAT_LIMITS
    const picture = (i: number) => { writeFileSync(join(folder, `${i}.png`), Buffer.concat([PNG, Buffer.from(String(i))])); return `![](${i}.png)` }
    const full = Math.floor(most / filesPerEntry)
    const messages = Array.from({ length: full + 1 }, (_, page) => message('assistant', Array.from({ length: filesPerEntry }, (_, i) => picture(page * filesPerEntry + i)).join(' ')))
    const mixed = message('assistant', ['![](0.png)', ...Array.from({ length: filesPerEntry - 1 }, (_, i) => picture(most * 2 + i))].join(' '))
    const made = await copy([...messages, mixed, message('assistant', '![](0.png)')])
    const keysOf = (place: number) => made.entries.at(place)!.entry.files!.map(({ key, why }) => (key ? 'there' : why))
    expect(new Set(made.entries.flatMap(({ files }) => files.map(({ key }) => key))).size).toBe(full * filesPerEntry)
    expect(keysOf(-4)).toEqual(Array(filesPerEntry).fill('there'))
    expect(keysOf(-3)).toEqual(Array(filesPerEntry).fill('too_many'))
    expect(keysOf(-2)).toEqual(['there', ...Array(filesPerEntry - 1).fill('too_many')])
    expect(keysOf(-1)).toEqual(['there'])
  })

  it('of a creation are its page at the last step that changed it', async () => {
    const artifact = (version: number, action: 'created' | 'updated' | 'deleted' = 'updated') => ({ id: 'budget', version, action, type: 'html' as const, name: 'Budget' })
    const messages = [step('create_artifact', {}, 'ok', { artifact: artifact(1, 'created') }), step('update_artifact', {}, 'ok', { artifact: artifact(2) }), message('assistant', 'There')]
    let drawn: DrawnCreation = 'coming'
    const asked: unknown[] = []
    const one = copier({ creation: (_chat, id, version) => { asked.push([id, version]); return drawn } })
    const files = async () => (await one.copy(chat(messages), NOTHING_HIDDEN)).entries.map(({ entry }) => entry.type === 'left_out' ? entry.why : entry.files?.map(({ key, why }) => key ?? why))
    expect(await files()).toEqual([undefined, ['coming'], undefined])
    drawn = { key: 'a'.repeat(64), path: '/pages/1.html', size: 10, found: [] }
    expect(await files()).toEqual([undefined, ['a'.repeat(64)], undefined])
    drawn = { ...drawn, key: 'b'.repeat(64), found: ['email'] }
    expect(await files()).toEqual([undefined, 'personal_data', undefined])
    for (drawn of ['held', 'too_large', 'gone'] as const) expect(await files()).toEqual([undefined, [drawn], undefined])
    expect(asked).toContainEqual(['budget', 2])
    expect(asked).not.toContainEqual(['budget', 1])
  })
})
