/** CTL-13 (#2393): the thread that looks at texts, seen from the runner: what it asks for, what it gives back, and that nothing goes on when it cannot look. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MessageRulesHere } from '../../rules/index.ts'
import { MessageBook } from '../book.ts'
import { type CheckerOptions, CheckFailed, MessageChecker } from '../checker.ts'
import { type HitHere, MessageGate } from '../gate.ts'
import type { RuleHere, TextsToCheck } from '../protocol.ts'

const MAIL = 'anna.berger@example.com'
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a80${String(n).padStart(2, '0')}`
const EMAILS: RuleHere = { id: id(1), name: 'Mailboxes', what: { kind: 'personal', kinds: ['email'] }, then: 'hide' }
const list = (...rules: RuleHere[]): MessageRulesHere => ({ key: Bun.hash(JSON.stringify(rules)).toString(36), rules, exceptions: [], contact: '', excerpts: false })
const given = (...texts: string[]): TextsToCheck => ({ texts, isGiven: true, excerpt: 0, through: [] })

const open: Array<() => void> = []
afterEach(() => { for (const close of open.splice(0)) close() })
const checker = (over: Partial<CheckerOptions> = {}) => {
  const one = new MessageChecker({ secret: 'x'.repeat(43), ...over })
  open.push(() => one.close())
  return one
}

describe('the thread', () => {
  test('gives back only what changed, with names of the finds that nobody can turn back into a value', async () => {
    const [one, two] = await checker().check(list(EMAILS), given('hello', `to ${MAIL}`))
    const ids = [...two!.found[0]!.ids]
    expect(one).toMatchObject({ then: 'pass', text: null, found: [], gaps: [] })
    expect(two).toMatchObject({ then: 'hide', text: expect.stringMatching(/^to \[email 1 [a-z]+\]$/), found: [{ rule: EMAILS.id, name: 'Mailboxes', kind: 'email', did: 'hide', count: 1, ids: [expect.stringMatching(/^[\w-]{22}$/)] }] })
    expect(JSON.stringify([one, two])).not.toContain('anna')
    // with another secret, so in another workspace, they are other ones
    const [, other] = await checker({ secret: 'y'.repeat(43) }).check(list(EMAILS), given('hello', `to ${MAIL}`))
    expect(other!.found[0]!.ids).not.toEqual(ids)
  })

  test('puts a value back only where it stands already, and knows the signs that it gave', async () => {
    const it = checker()
    const text = (await it.check(list(EMAILS), given(MAIL)))[0]!.text!
    expect(await it.putBack(`to: ${text}`, `from: ${MAIL}`)).toBe(`to: ${MAIL}`)
    expect(await it.putBack(`to: ${text}`, 'a file about something else')).toBe(`to: ${text}`)
    expect(await it.signsIn(`${text} and [email 9 abcde] and [x]`)).toEqual([text])
    expect(await checker().signsIn(text)).toEqual([])
  })

  test('finds the rule for a file by its path', async () => {
    const it = checker()
    const files = list({ id: id(2), name: 'Certificates', what: { kind: 'files', names: ['*.pem', 'secrets/**'] }, then: 'refuse' })
    expect([await it.file(files, '/w/app/KEY.PEM'), await it.file(files, 'secrets/a/b.txt'), await it.file(files, 'pem.txt')]).toEqual([{ id: id(2), name: 'Certificates', then: 'refuse' }, { id: id(2), name: 'Certificates', then: 'refuse' }, null])
  })

  test('asks the runner about a subject and a service, with what is hidden left out, and nobody where only a program may look', async () => {
    const asked: string[][] = []
    let isAbout = false
    const it = checker({
      askSubjects: async (instructions, text) => { asked.push(['subject', text]); expect([instructions.includes('by their subject'), text.includes('mergers')]).toEqual([true, true]); return isAbout ? '{"subjects":[1]}' : '{"subjects":[]}' },
      askService: async (rule, text) => { asked.push([rule, text]); return { said: 'no' } },
    })
    const rules = list(EMAILS, { id: id(3), name: 'Mergers', what: { kind: 'subject', about: 'mergers', everywhere: false }, then: 'refuse' }, { id: id(4), name: 'Ours', what: { kind: 'service', url: 'https://platform.invalid', seconds: 5, away: 'stop', everywhere: false }, then: null })
    const [one] = await it.check(rules, given(`Shall we tell ${MAIL} about the picnic?`))
    expect(asked.map(([who]) => who)).toEqual(['subject', id(4)])
    expect(JSON.stringify(asked)).not.toContain('anna')
    // `no` of the service
    expect([one!.then, one!.found.at(-1)]).toEqual(['refuse', expect.objectContaining({ rule: id(4), kind: 'service' })])
    isAbout = true
    asked.length = 0
    expect((await it.check(rules, given('We buy them in May')))[0]!.found).toEqual([expect.objectContaining({ rule: id(3), kind: 'subject', did: 'refuse' })])
    expect(asked).toHaveLength(1)
    asked.length = 0
    expect((await it.check(rules, { ...given(`Shall we tell ${MAIL}?`), isByProgram: true }))[0]!.then).toBe('hide')
    expect(asked).toEqual([])
    // nobody can be asked: the rule holds
    expect((await checker().check(rules, given('hello there, how are you?')))[0]!).toMatchObject({ then: 'refuse' })
  })

  test('that ends or hangs lets nothing through: whoever waits hears it, and the next text gets a new one', async () => {
    const logged: string[] = []
    const it = checker({ mostMs: 2_000, askService: () => new Promise(() => {}), log: (fields) => logged.push(JSON.stringify(fields)) })
    const hangs = list({ id: id(4), name: 'Ours', what: { kind: 'service', url: 'https://platform.invalid', seconds: 5, away: 'go_on', everywhere: false }, then: null })
    const error = await it.check(hangs, given('one')).catch((one: unknown) => one)
    expect([error instanceof CheckFailed, (error as CheckFailed).why]).toEqual([true, 'too_long'])
    expect((await it.check(list(EMAILS), given(MAIL)))[0]!.text).toMatch(/^\[email/)
    const waits = it.check(hangs, given('two')).catch((one: unknown) => one)
    it.close()
    expect(((await waits) as CheckFailed).why).toBe('ended')
  })

  test('stops for whoever does not wait any more', async () => {
    const stop = new AbortController()
    let isStopped = false
    const it = checker({ askService: (_, __, signal) => new Promise((resolve) => { setTimeout(() => stop.abort(), 20); signal.addEventListener('abort', () => { isStopped = true; resolve({ said: 'no' }) }) }) })
    const waits = it.check(list({ id: id(4), name: 'Ours', what: { kind: 'service', url: 'https://platform.invalid', seconds: 5, away: 'go_on', everywhere: false }, then: null }), given('one'), stop.signal).catch((one: unknown) => one)
    expect((await waits as Error).name).toBe('AbortError')
    await Bun.sleep(20)
    expect(isStopped).toBe(true)
    expect((await it.check(list(EMAILS), given(MAIL)))[0]!.then).toBe('hide')
  })
})

describe('what a person let through', () => {
  test('goes to the model in their chat alone, also after a restart, and not a word more', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx-book-'))
    open.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'message-rules.json')
    const rules = list(EMAILS, { id: id(5), name: 'Project names', what: { kind: 'words', words: ['Blue Heron'] }, then: 'ask' })
    const gateOf = (book: MessageBook, hits: HitHere[] = []) => new MessageGate({ sessionOf: (chat) => chat, rulesOf: () => rules, checker: checker({ secret: book.secret }), book, hits: (more) => { hits.push(...more) }, excerpt: 0 })
    const ask = async (gate: MessageGate, chat: string, text: string) => {
      const pass = await gate.look({ sessionId: chat, method: 'POST', body: new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: text }] })).buffer, encoding: null }, new AbortController().signal)
      return pass?.state === 'other' ? (JSON.parse(new TextDecoder().decode(pass.body)) as { messages: [{ content: string }] }).messages[0].content : pass
    }
    const book = new MessageBook(file)
    const hits: HitHere[] = []
    const gate = gateOf(book, hits)
    const text = `Tell ${MAIL} about Blue Heron`
    expect(await ask(gate, 'one', text)).toMatch(/^Tell \[email 1 [a-z]+\] about \[own/)
    expect(hits.map(({ outcome }) => outcome).sort()).toEqual(['hidden', 'hidden_asked'])

    const [checked] = await checker({ secret: book.secret }).check(rules, given(text))
    book.letThrough('one', checked!.asked)
    expect(await ask(gate, 'one', text)).toMatch(/^Tell \[email 1 [a-z]+\] about Blue Heron$/)
    // again, now that both answers are known, and in a text that is new
    expect(await ask(gate, 'one', text)).toMatch(/about Blue Heron$/)
    expect(await ask(gate, 'one', 'Blue Heron again')).toBeNull()
    expect(await ask(gate, 'two', text)).toMatch(/about \[own/)

    const again = gateOf(new MessageBook(file))
    expect(await ask(again, 'one', text)).toMatch(/about Blue Heron$/)
    expect(await ask(again, 'two', text)).toMatch(/about \[own/)
    const forgets = new MessageBook(file)
    forgets.forget('one')
    expect(await ask(gateOf(new MessageBook(file)), 'one', text)).toMatch(/about \[own/)
  })
})

describe('names, while the program that knows them cannot work', () => {
  const NAMES = { ...EMAILS, name: 'Names', what: { kind: 'personal', kinds: ['name', 'email'] } } as RuleHere
  /** Without memory for the first `times` texts. */
  const gateWith = (rule: RuleHere, times: number, patienceMs: number) => {
    const dir = mkdtempSync(join(tmpdir(), 'nx-book-'))
    open.push(() => rmSync(dir, { recursive: true, force: true }))
    const real = checker()
    let asked = 0
    const short = { check: async (...of: Parameters<MessageChecker['check']>) => (await real.check(...of)).map((one) => (++asked <= times ? { ...one, gaps: [{ gap: 'names', rule: null }] } : one)) } as unknown as MessageChecker
    const gate = new MessageGate({ sessionOf: (chat) => chat, rulesOf: () => list(rule), checker: short, book: new MessageBook(join(dir, 'b.json')), hits: () => {}, excerpt: 0, againMs: 5, patienceMs })
    const look = () => gate.look({ sessionId: 'one', method: 'POST', body: new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: `to ${MAIL}` }] })).buffer, encoding: null }, new AbortController().signal)
    return { look, asked: () => asked }
  }

  test('a request waits a while for it, and is refused with what to do when it takes longer', async () => {
    const { look, asked } = gateWith(NAMES, 3, 5_000)
    expect(await look()).toMatchObject({ state: 'other' })
    expect(asked()).toBe(4)
    expect(await gateWith(NAMES, 1_000_000, 50).look()).toEqual({ state: 'refused', status: 403, message: expect.stringContaining('too little memory') })
  })

  test('nobody waits where names are only written down, or not looked for; and the text is looked at again next time', async () => {
    for (const rule of [{ ...NAMES, then: 'note' } as RuleHere, EMAILS]) {
      const { look, asked } = gateWith(rule, 2, 0)
      for (let n = 0; n < 4; n++) expect(await look()).toEqual(rule === EMAILS ? expect.objectContaining({ state: 'other' }) : null)
      expect(asked()).toBe(3)
    }
  })
})
