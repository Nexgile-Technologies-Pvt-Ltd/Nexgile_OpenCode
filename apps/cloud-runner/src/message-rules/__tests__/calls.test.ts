/** CTL-13 (#2393): a call of a tool before it runs, with the real thread: files by their names, and signs that a model gives back. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signOf } from '@nexgile/agent-runtime/content-checks/messages'
import { MESSAGE_FOUND_KINDS } from '@nexgile/platform-client'
import { type AskAboutText, callUnderRules, callWithValues, resultUnderRules, setAskAboutTexts, setMessageRules } from '@nexgile/shared/message-rules'
import { signPieces, signsOf } from '@nexgile/shared/message-rules/signs'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import type { MessageRulesHere } from '../../rules/index.ts'
import { createMessageRules, type MessageRules } from '../index.ts'
import type { RuleHere } from '../protocol.ts'

const MAIL = 'anna.berger@example.com'
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a80${String(n).padStart(2, '0')}`
const files = (n: number, then: RuleHere['then'], ...names: string[]): RuleHere => ({ id: id(n), name: `Files ${names[0]}`, what: { kind: 'files', names }, then })

let root: string
let events: RunnerEventEntry[]
let asked: AskAboutText[]
let says: boolean
let here: MessageRules
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nx-calls-'))
  events = []; asked = []; says = false
  const rules: MessageRulesHere = {
    key: 'k', exceptions: [], contact: 'security@acme.test', excerpts: false,
    rules: [{ id: id(1), name: 'Mailboxes', what: { kind: 'personal', kinds: ['email'] }, then: 'hide' }, files(2, 'refuse', '*.pem'), files(3, 'hide', 'secrets/**'), files(4, 'ask', '*.plan'), files(5, 'note', '*.sql')],
  }
  here = createMessageRules({ configDir: join(root, 'config'), rulesOf: (chat) => (chat === 'free' ? null : rules), sessionOf: (agent) => agent, isBusy: () => false, personOf: () => null, emit: (more) => { events.push(...more) }, log: () => {}, restMs: 5 })
  mkdirSync(join(root, 'config'))
  setMessageRules(here.ofChat)
  setAskAboutTexts(async (_, ask) => { asked.push(ask); return says })
  mkdirSync(join(root, 'work/secrets'), { recursive: true })
  mkdirSync(join(root, 'work/mail'))
  writeFileSync(join(root, 'work/people.csv'), `name,mail\nAnna,${MAIL}\n`)
  writeFileSync(join(root, 'work/a.pem'), 'x')
  symlinkSync('a.pem', join(root, 'work/harmless.txt'))
})
afterEach(() => {
  here.stop()
  setMessageRules(null); setAskAboutTexts(null)
  rmSync(root, { recursive: true, force: true })
})
let n = 0
const call = (tool: string, input: Record<string, unknown>, chat = 'chat') => callUnderRules(chat, { tool, id: `c${n++}`, input }, { cwd: join(root, 'work') })
const values = (tool: string, input: Record<string, unknown>) => callWithValues('chat', tool, input, join(root, 'work'))
/** The sign that this workspace has for the address, as an agent learns it. */
const learn = async () => /\[email 1 [a-z]{5}\]/.exec(await resultUnderRules('chat', { tool: 'Read', id: 'r' }, `Anna,${MAIL}`))![0]

describe('a file that a rule names', () => {
  test('is not opened, by whatever tool and under whatever name', async () => {
    const no = 'The rule “Files *.pem” of this organisation does not let this file go to a model, so the call did not run: a.pem. Whom to ask: security@acme.test. Go on without it, or ask the person for what you need of it.'
    expect(await call('Read', { file_path: 'a.pem' })).toBe(no)
    expect(await call('Read', { file_path: join(root, 'work/a.pem') })).toBe(no)
    for (const [tool, input] of [
      ['Read', { file_path: 'harmless.txt' }], ['Edit', { file_path: 'a.pem', old_string: 'x', new_string: 'y' }], ['Bash', { command: 'cat a.pem' }], ['Bash', { command: 'cd /tmp && base64 < ../a.pem | rev' }],
      ['Grep', { pattern: 'x', path: 'a.pem' }], ['mcp__session__call_llm', { prompt: 'say it', attachments: [{ path: 'a.pem' }] }], ['mcp__github__get_file', { repo: 'x', path: 'deploy/A.PEM' }], ['mcp__session__read_document', { file_path: 'a.pem' }],
      ['mcp__drive__read_many', { limit: null, paths: ['people.csv', 'a.pem'] }], ['Read', { file_path: 'secrets/deep/x.txt' }], ['Bash', { command: 'cp secrets/x.txt open.txt' }],
    ] as const) expect([tool, await call(tool, input)]).toEqual([tool, expect.stringContaining('does not let this file go to a model')])
    expect(await call('Read', { file_path: 'a.pem' }, 'free')).toBeNull()
    expect(asked).toEqual([])
    expect(new Set(events.map(({ data }) => (data as { outcome: string }).outcome))).toEqual(new Set(['refused', 'hidden']))
  })

  test('any other goes, one that is only noted too, and what an agent writes is its own', async () => {
    for (const [tool, input] of [
      ['Read', { file_path: 'people.csv' }], ['Bash', { command: 'ls -la && echo pem' }], ['Write', { file_path: 'new.pem', content: 'x' }], ['Grep', { pattern: 'a.pem' }], ['Read', { file_path: 'gone.txt' }], ['Bash', {}], ['Read', { file_path: 7 }], ['Read', { file_path: 'x'.repeat(9_000) }],
      ['mcp__session__ask_followup_question', { question: 'May I read a.pem?' }],
    ] as const) expect([tool, await call(tool, input)]).toEqual([tool, null])
    expect(events).toEqual([])
    expect(await call('Read', { file_path: 'db/dump.sql' })).toBeNull()
    expect(events.map(({ data }) => data)).toEqual([expect.objectContaining({ outcome: 'noted', kind: 'file', place: 'file' })])
  })

  test('somebody is asked once about all of a call: no is no, and after a yes it goes in this chat alone', async () => {
    expect(await call('Bash', { command: 'cat q1.plan q2.plan' })).toBe('The rule “Files *.plan” of this organisation asks a person before this file goes to a model, and nobody said yes, so the call did not run: q1.plan, q2.plan. Go on without it.')
    expect(asked).toEqual([{ rules: ['Files *.plan'], place: 'file', about: 'q1.plan, q2.plan' }])
    says = true
    expect(await call('Bash', { command: 'cat q1.plan q2.plan' })).toBeNull()
    says = false
    expect(await call('Read', { file_path: 'q2.plan' })).toBeNull()
    expect(asked).toHaveLength(2)
    expect(await call('Read', { file_path: 'q2.plan' }, 'other chat')).toContain('nobody said yes')
    // where another rule says no, nobody is asked
    expect(await call('Bash', { command: 'cat q3.plan a.pem' })).toContain('“Files *.pem”')
    expect(asked).toHaveLength(3)
    expect(events.map(({ data }) => (data as { outcome: string }).outcome)).toContain('let_through')
  })
})

describe('a sign that a model gives back', () => {
  test('becomes its value again only in the file that has it', async () => {
    const sign = await learn()
    const edit = { file_path: 'people.csv', old_string: `Anna,${sign}`, new_string: `Anna B,${sign}` }
    expect(await call('Edit', edit)).toBeNull()
    expect(await values('Edit', edit)).toEqual({ input: { file_path: 'people.csv', old_string: `Anna,${MAIL}`, new_string: `Anna B,${MAIL}` } })
    const many = { file_path: join(root, 'work/people.csv'), edits: [{ oldText: sign, newText: 'nobody' }, { oldText: 'name', newText: 'who' }] }
    expect(await values('Edit', many)).toEqual({ input: { ...many, edits: [{ oldText: MAIL, newText: 'nobody' }, { oldText: 'name', newText: 'who' }] } })
    expect(await values('MultiEdit', { edits: [{ file_path: 'people.csv', new_string: sign }] })).toEqual({ input: { edits: [{ file_path: 'people.csv', new_string: MAIL }] } })
    expect(await values('Edit', { ...edit, replace_all: null, count: 2 })).toMatchObject({ input: { old_string: `Anna,${MAIL}`, replace_all: null, count: 2 } })
    expect(await values('Write', { file_path: 'people.csv', content: `all: ${sign}` })).toEqual({ input: { file_path: 'people.csv', content: `all: ${MAIL}` } })
    const other = { file_path: 'other.csv', content: `Anna,${sign}` }
    const no = `${sign} stands for a value that a rule of this organisation keeps from models, and this file does not have it, so nothing was written: the file would get the sign, not the value. Leave that part as it is, copy it with a command that does not name the value, or ask the person to write it.`
    expect(await call('Write', other)).toBe(no)
    expect(await values('Write', other)).toEqual({ refusal: no })
    // one of before a restart, that nobody knows any more
    expect(await call('Edit', { ...edit, new_string: '[key 3 bcdfg] and [iban 1 bcdfg]' })).toStartWith('[key 3 bcdfg], [iban 1 bcdfg] stand for values that')
    // a file that has such words itself keeps them
    writeFileSync(join(root, 'work/doc.md'), 'as in [email 9 bcdfg]')
    expect(await call('Edit', { file_path: 'doc.md', old_string: 'as in [email 9 bcdfg]', new_string: 'like [email 9 bcdfg]' })).toBeNull()
    expect(await values('Edit', { file_path: 'doc.md', old_string: 'a', new_string: 'b' })).toBeNull()
  })

  test('in the name of a file finds that file', async () => {
    const sign = await learn()
    writeFileSync(join(root, `work/mail/${MAIL}.eml`), 'hello')
    expect(await values('Read', { file_path: `mail/${sign}.eml` })).toEqual({ input: { file_path: join('mail', `${MAIL}.eml`) } })
    expect(await values('Read', { file_path: join(root, `work/mail/${sign}.eml`) })).toEqual({ input: { file_path: join(root, `work/mail/${MAIL}.eml`) } })
    expect(await values('Read', { file_path: `gone/${sign}.eml` })).toBeNull()
    expect(await call('Read', { file_path: `gone/${sign}.eml` })).toBeNull()
    expect(await call('Write', { file_path: `gone/${sign}.eml`, content: 'x' })).toContain('nothing was written')
  })

  test('goes into no command, no search and nothing outside; what the app shows a person may have it', async () => {
    const sign = await learn()
    for (const [tool, input] of [
      ['Bash', { command: `grep ${sign} people.csv` }], ['Grep', { pattern: sign }], ['WebSearch', { query: `who is ${sign}` }], ['WebFetch', { url: `https://example.test/?q=${sign}` }], ['mcp__mail__send', { to: [sign], body: 'x' }],
      ['mcp__session__browser_tool', { command: `fill @e1 ${sign}` }], ['api_crm', { path: '/x', params: { mail: sign } }], ['mcp__tool_script__run_tool_script', { code: `f('${sign}')` }],
    ] as const) expect([tool, await call(tool, input)]).toEqual([tool, expect.stringContaining('would get the sign, not the value')])
    for (const [tool, input] of [
      ['Bash', { command: 'wc -l people.csv', description: `count ${sign}` }], ['mcp__session__ask_followup_question', { question: `Is ${sign} right?` }], ['mcp__session__update_todo_list', { todos: `[ ] write to ${sign}` }], ['Bash', { command: 'echo [email 1] [x]' }],
    ] as const) expect([tool, await call(tool, input)]).toEqual([tool, null])
  })
})

test('the signs that the app knows are those that the check writes', () => {
  for (const kind of MESSAGE_FOUND_KINDS) {
    if (kind === 'subject' || kind === 'file' || kind === 'service') continue
    const sign = signOf(kind, 3, 'kfzqt')
    expect(signPieces(`a ${sign}, b`)).toEqual(['a ', { sign, kind, number: expect.any(String) }, ', b'])
  }
  expect(signsOf('[email 1 kfzqt][email 1 kfzqt] [email 2 aeiou] [mail 1 kfzqt]')).toEqual(['[email 1 kfzqt]'])
  expect(signPieces('')).toEqual([])
})
