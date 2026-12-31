/**
 * CTL-13 (#2393): what the chats of a workspace ask before they keep a text: the real thread, book and gate, and the agent's own files on the disk.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AskAboutText, keptUnderRules, resultUnderRules, setAskAboutTexts, setMessageRules } from '@nexgile/shared/message-rules'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { type MessageRulesHere, NOT_KNOWN_YET } from '../../rules/index.ts'
import { MessageBook } from '../book.ts'
import { CheckFailed, type MessageChecker } from '../checker.ts'
import type { MessageGate } from '../gate.ts'
import { MessageRulesInChats } from '../in-chats.ts'
import { createMessageRules, MESSAGE_BOOK_FILE, type MessageRules } from '../index.ts'
import type { RuleHere } from '../protocol.ts'

const MAIL = 'anna.berger@example.com'
const OTHER = 'carl.dietz@example.com'
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a80${String(n).padStart(2, '0')}`
const emails = (then: RuleHere['then'], name = 'Mailboxes'): RuleHere => ({ id: id(1), name, what: { kind: 'personal', kinds: ['email'] }, then })
const files = (then: RuleHere['then']): RuleHere => ({ id: id(2), name: 'Certificates', what: { kind: 'files', names: ['*.pem'] }, then })
const list = (...rules: RuleHere[]): MessageRulesHere => ({ key: Bun.hash(JSON.stringify(rules)).toString(36), rules, exceptions: [], contact: 'security@acme.test', excerpts: false })
const SIGN = /\[email 1 [a-z]+\]/

let dir: string
let rules: MessageRulesHere | typeof NOT_KNOWN_YET | null
let events: RunnerEventEntry[]
let logged: string[]
let busy: Set<string>
let asked: AskAboutText[]
let says: boolean
let here: MessageRules
const start = () => {
  const made = createMessageRules({
    configDir: dir, rulesOf: () => rules, sessionOf: (agent) => agent, isBusy: (chat) => busy.has(chat), personOf: () => id(50), emit: (more) => { events.push(...more) }, log: (fields) => { logged.push(JSON.stringify(fields)) }, restMs: 5,
  })
  setMessageRules(made.ofChat)
  return made
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nx-in-chats-'))
  rules = list(emails('hide'))
  events = []; logged = []; asked = []; says = false; busy = new Set()
  here = start()
  setAskAboutTexts(async (_, ask) => { asked.push(ask); return says })
})
afterEach(() => {
  here.stop()
  setMessageRules(null); setAskAboutTexts(null)
  rmSync(dir, { recursive: true, force: true })
})
const bash = (n = 1) => ({ tool: 'Bash', id: `call-${n}`, input: { command: 'cat people.csv' } })
const hits = () => events.map(({ data }) => data as Record<string, unknown>)
const until = async (isSo: () => boolean) => { for (const end = Date.now() + 10_000; !isSo() && Date.now() < end;) await Bun.sleep(10); expect(isSo()).toBe(true) }

describe('the answer of a tool', () => {
  test('goes on with signs, in every text of it, and stands in the record once however often it is looked at', async () => {
    const answer = { stdout: `one ${MAIL}\ntwo ${MAIL}`, stderr: `and ${OTHER}`, interrupted: false, backgroundTaskId: 'x' }
    const next = await resultUnderRules('chat-1', bash(), answer, { asks: true })
    expect(next).toEqual({ stdout: expect.stringMatching(/^one (\[email 1 [a-z]+\])\ntwo \1$/), stderr: expect.stringMatching(/^and \[email 2 [a-z]+\]$/), interrupted: false, backgroundTaskId: 'x' })
    expect(await keptUnderRules('chat-1', bash(), `${answer.stdout}\n${answer.stderr}`)).toBe(`${next.stdout}\n${next.stderr}`)
    expect(hits()).toEqual([{ ruleId: id(1), ruleName: 'Mailboxes', kind: 'email', count: 3, outcome: 'hidden', place: 'command' }])
    expect(asked).toEqual([])
    // the same words in another call are another line
    await resultUnderRules('chat-1', bash(2), answer)
    expect(events.map((one) => one.id)).toEqual([...new Set(events.map((one) => one.id))])
    expect(events).toHaveLength(2)
    expect(readFileSync(join(dir, MESSAGE_BOOK_FILE), 'utf8') + JSON.stringify([events, logged])).not.toMatch(/anna|carl/)
  })

  test('is the same object where nothing was found, and where there is no rule nothing starts at all', async () => {
    const answer = { stdout: 'nothing here' }
    expect(await resultUnderRules('chat-1', bash(), answer)).toBe(answer)
    rules = null
    const mail = { stdout: MAIL }
    expect(await resultUnderRules('chat-1', bash(), mail)).toBe(mail)
    expect(await resultUnderRules(undefined, bash(), mail)).toBe(mail)
    expect(await keptUnderRules('chat-1', bash(), MAIL)).toBe(MAIL)
  })

  test('says which rules held something back, for whoever reads the chat', async () => {
    rules = list(emails('hide'), { id: id(3), name: 'Birds', what: { kind: 'words', words: ['heron'] }, then: 'note' }, { id: id(4), name: 'Fish', what: { kind: 'words', words: ['trout'] }, then: 'refuse' })
    const said = async (n: number, text: string) => {
      await resultUnderRules('chat-1', bash(n), text)
      return here.ofChat('chat-1')!.said('chat-1', `call-${n}`)
    }
    expect(await said(1, `heron ${MAIL}`)).toEqual({ did: 'hid', rules: ['Mailboxes'], contact: 'security@acme.test' })
    expect(await said(2, 'a heron')).toBeNull()
    expect(await said(3, 'nothing')).toBeNull()
    expect(await said(4, `trout ${MAIL}`)).toEqual({ did: 'refused', rules: ['Fish'], contact: 'security@acme.test' })
  })

  test('a person is asked once for all of it: yes lets it through as it is, in this chat alone, and the record says so', async () => {
    rules = list(emails('ask'))
    says = true
    expect(await resultUnderRules('chat-1', bash(), [`to ${MAIL}`, `cc ${OTHER}`], { asks: true })).toEqual([`to ${MAIL}`, `cc ${OTHER}`])
    expect(asked).toEqual([{ rules: ['Mailboxes'], place: 'command', about: 'cat people.csv' }])
    expect(hits().map(({ outcome, count }) => [outcome, count])).toEqual([['hidden_asked', 2], ['let_through', 2]])
    expect(events[1]!.id).not.toBe(events[0]!.id)
    expect(hits().map(({ of }) => of)).toEqual([undefined, events[0]!.id])
    expect(here.ofChat('chat-1')!.said('chat-1', 'call-1')).toEqual({ did: 'let_through', rules: ['Mailboxes'], contact: 'security@acme.test' })
    expect(await resultUnderRules('chat-1', bash(2), `again ${MAIL}`, { asks: true })).toBe(`again ${MAIL}`)
    expect(asked).toHaveLength(1)
    // what goes to the model says the same
    expect(await here.look({ sessionId: 'chat-1', method: 'POST', encoding: null, body: new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: `to ${MAIL}` }] })).buffer }, new AbortController().signal)).toBeNull()
    says = false
    expect(await resultUnderRules('chat-2', bash(), `to ${MAIL}`, { asks: true })).toMatch(SIGN)
    // and after a restart
    here.stop()
    here = start()
    expect(await resultUnderRules('chat-1', bash(3), `once more ${MAIL}`, { asks: true })).toBe(`once more ${MAIL}`)
    expect(asked).toHaveLength(2)
  })

  test('a no hides it, and so does a place where nobody is asked', async () => {
    rules = list(emails('ask'))
    expect(await resultUnderRules('chat-1', bash(), `to ${MAIL}`, { asks: true })).toMatch(SIGN)
    expect(await resultUnderRules('chat-1', bash(2), `to ${MAIL}`)).toMatch(SIGN)
    expect(asked).toHaveLength(1)
    expect(hits().map(({ outcome }) => outcome)).toEqual(['hidden_asked', 'hidden_asked'])
  })

  test('a refusal leaves one sentence with the rule and whom to ask, and nobody is asked about the rest', async () => {
    rules = list(emails('refuse', 'No mail'), { id: id(3), name: 'Birds', what: { kind: 'words', words: ['heron'] }, then: 'ask' })
    expect(await resultUnderRules('chat-1', bash(), { stdout: `a heron, ${MAIL}`, stderr: `x ${MAIL}`, note: 'a heron' }, { asks: true })).toEqual({
      stdout: '[left out: the rule “No mail” of this organisation did not let this go to a model. Whom to ask: security@acme.test.]', stderr: '', note: expect.stringMatching(/^a \[own/),
    })
    expect(asked).toEqual([])
  })

  test('what nobody could look at is left out with why; a rule that only writes down holds nothing back', async () => {
    rules = NOT_KNOWN_YET
    expect(await resultUnderRules('chat-1', bash(), MAIL)).toContain('has not got the rules')
    rules = list(emails('note'))
    expect(await resultUnderRules('chat-1', bash(), MAIL)).toBe(MAIL)
    expect(hits().at(-1)).toMatchObject({ outcome: 'noted' })
  })

  test('a thread that ended, names that cannot be looked for and a pattern that takes too long hold back what a rule would', async () => {
    const own: RuleHere = { id: id(3), name: 'Birds', what: { kind: 'words', words: ['heron'] }, then: 'hide' }
    const gap = (name: 'names' | 'pattern') => async () => [{ then: 'pass', text: null, found: [], gaps: [{ gap: name, rule: null }], asked: [], services: [] }]
    const cases = [
      [async () => { throw new CheckFailed('ended') }, own, 'did not work just now'],
      [async () => null, own, 'too little memory'],
      [gap('pattern'), own, 'within the time allowed'],
      [gap('pattern'), emails('hide'), 'some words'],
      [async () => { throw new CheckFailed('ended') }, emails('note'), 'some words'],
    ] as const
    for (const [checkPatiently, rule, says] of cases) {
      const chats = new MessageRulesInChats({
        rulesOf: () => list(rule), checker: { checkPatiently } as unknown as MessageChecker, book: new MessageBook(join(dir, 'b.json')), gate: { standing: () => undefined } as unknown as MessageGate, records: null as never, hits: () => {},
      })
      setMessageRules(() => chats)
      expect(await resultUnderRules('chat-1', bash(), 'some words')).toContain(says)
    }
  })

  test('of an answer that nobody can replace, what came out goes to the model and into the chat', async () => {
    rules = list(emails('ask'))
    const error = `Exit code 3\nto ${MAIL}`
    const next = await resultUnderRules('chat-1', bash(), error, { asks: true })
    here.ofChat('chat-1')!.standsFor('chat-1', error, `${next} (looked at)`)
    const passed = await here.look({ sessionId: 'chat-1', method: 'POST', encoding: null, body: new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: error }] }] })).buffer }, new AbortController().signal)
    expect(new TextDecoder().decode((passed as { body: Uint8Array }).body)).toContain(`${JSON.stringify(next).slice(1, -1)} (looked at)`)
    expect(await keptUnderRules('chat-1', bash(), error)).toBe(`${next} (looked at)`)
    expect(events).toHaveLength(1)
  })
})

describe('a file by its name', () => {
  test('has the rule that holds, and none once somebody let it through', async () => {
    rules = list(files('ask'))
    const chat = here.ofChat('chat-1')!
    const rule = await chat.file('chat-1', '/w/keys/A.PEM', 'call-1')
    expect(rule).toEqual({ name: 'Certificates', then: 'ask', asked: expect.any(String) })
    expect(await chat.file('chat-1', '/w/keys/a.txt', 'call-1')).toBeNull()
    chat.letThrough('chat-1', 'call-1', [rule!.asked])
    expect(await chat.file('chat-1', '/w/keys/A.PEM', 'call-2')).toBeNull()
    expect(await chat.file('chat-1', '/w/keys/B.PEM', 'call-3')).not.toBeNull()
    expect(await chat.file('chat-2', '/w/keys/A.PEM', 'call-1')).not.toBeNull()
    expect(hits().map(({ outcome, kind, place }) => [outcome, kind, place])).toEqual([['hidden_asked', 'file', 'file'], ['let_through', 'file', 'file'], ['hidden_asked', 'file', 'file'], ['hidden_asked', 'file', 'file']])
  })
})

describe('what an agent writes down for itself', () => {
  const line = (value: unknown) => `${JSON.stringify(value)}\n`
  const FAILED = { type: 'user', uuid: '0e4dfbc3-1d1e-4c7b-9b1c-0123456789ab', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: `Exit code 3\n${MAIL}` }] }, toolUseResult: `Error: Exit code 3\n${MAIL}` }

  test('is cleaned when it rests: the failed command, the long output beside it and the sub-agent; the rest stays byte for byte', async () => {
    const place = join(dir, 'engine', 'talk.jsonl')
    mkdirSync(join(dir, 'engine', 'talk', 'subagents'), { recursive: true })
    const thought = line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: `they wrote ${MAIL}`, signature: 'abc' }] } })
    const before = '{"type":"mode",  "mode":"normal"}\n'
    writeFileSync(place, before + line(FAILED) + thought, { mode: 0o600 })
    writeFileSync(join(dir, 'engine', 'talk', 'long.txt'), `line\n${OTHER}\n`)
    writeFileSync(join(dir, 'engine', 'talk', 'subagents', 'agent-1.jsonl'), line({ type: 'user', message: { role: 'user', content: MAIL } }))
    const chat = here.ofChat('chat-1')!
    chat.writesTo('chat-1', place)
    chat.rests('chat-1')
    await until(() => !readFileSync(place, 'utf8').includes('Exit code 3\\nanna'))
    const text = readFileSync(place, 'utf8')
    expect(text.startsWith(before)).toBe(true)
    expect(text.endsWith(thought)).toBe(true)
    expect(JSON.parse(text.split('\n')[1]!)).toEqual({ ...FAILED, message: { role: 'user', content: [{ ...FAILED.message.content[0]!, content: expect.stringMatching(SIGN) }] }, toolUseResult: expect.stringMatching(/^Error: Exit code 3\n\[email/) })
    expect(statSync(place).mode & 0o777).toBe(0o600)
    await until(() => !readFileSync(join(dir, 'engine', 'talk', 'long.txt'), 'utf8').includes('carl') && !readFileSync(join(dir, 'engine', 'talk', 'subagents', 'agent-1.jsonl'), 'utf8').includes('anna'))

    // more of it, after the next turn
    appendFileSync(place, line({ ...FAILED, uuid: 'x' }))
    chat.writesTo('chat-1', place)
    chat.rests('chat-1')
    await until(() => (readFileSync(place, 'utf8').match(/anna/g) ?? []).length === 1)
    expect(readFileSync(place, 'utf8').startsWith(text)).toBe(true)
  })

  test('waits while the agent works, and is done after a restart when the runner ended before', async () => {
    const place = join(dir, 'talk.jsonl')
    writeFileSync(place, line(FAILED))
    busy.add('chat-1')
    here.ofChat('chat-1')!.writesTo('chat-1', place)
    here.ofChat('chat-1')!.rests('chat-1')
    await Bun.sleep(100)
    expect(readFileSync(place, 'utf8')).toBe(line(FAILED))
    here.stop()
    busy.clear()
    here = start()
    here.start()
    await until(() => !readFileSync(place, 'utf8').includes('anna'))
  })

  test('a file of another engine is a folder of them, and one that is written anew is looked at from its beginning', async () => {
    const place = join(dir, '.pi-sessions')
    const file = join(place, 'a.jsonl')
    mkdirSync(place)
    const entry = (text: string) => line({ type: 'message', id: 'a1', message: { role: 'toolResult', toolName: 'bash', content: [{ type: 'text', text }], details: { diff: text } } })
    writeFileSync(file, entry(MAIL))
    const chat = here.ofChat('chat-1')!
    const rests = async () => { chat.writesTo('chat-1', place); chat.rests('chat-1'); await until(() => !readFileSync(file, 'utf8').includes('anna')) }
    await rests()
    writeFileSync(file, entry(MAIL) + entry('and more of it'))
    await rests()
    expect(readFileSync(file, 'utf8').split('\n')).toHaveLength(3)
  })
})
