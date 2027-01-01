import { describe, expect, it } from 'bun:test'
import { isAlike, joinProposals, proposed, without, type Proposal } from '../proposal.ts'
import { proposeFrom } from '../propose.ts'
import { readRecord } from '../record.ts'
import { Chat, OUT_OF_REACH, voucherChat } from './chat.ts'

const ALL = ['instructions', 'environment', 'memory', 'skill', 'rule', 'ask'] as const
const stepsOf = (chat: Chat) => readRecord(chat.messages, { isWorking: false, now: chat.now }).steps
const from = (chat: Chat, offered: readonly (typeof ALL)[number][] = ALL) => proposeFrom(stepsOf(chat), offered)
const line = (text: string, more: Partial<Proposal> = {}) => proposed({ kind: 'instructions', at: { step: 1, id: 'm1' }, text, by: 'model', ...more })

describe('what the record proposes by itself', () => {
  it('names the command that helped, and the database that was not there', () => {
    expect(from(voucherChat())).toMatchObject([
      { kind: 'instructions', text: 'Before `npm test`, run `npm run db`.', at: { step: 8 }, line: { says: 'run_first', command: 'npm test', first: 'npm run db' }, by: 'record' },
      { kind: 'environment', service: 'postgres', at: { step: 8 } },
    ])
  })

  it('says it in a line where there is no environment, as in the desktop app', () => {
    const here = ['instructions', 'memory', 'ask'] as const
    expect(from(voucherChat(), here).map(({ text }) => text)).toEqual(['Before `npm test`, run `npm run db`.'])
    const never = new Chat().says('Test it').run('npm test', { failed: true, result: OUT_OF_REACH }).run('npm test', { failed: true, result: OUT_OF_REACH }).answers('No database')
    expect(from(never, here)).toMatchObject([{ kind: 'instructions', text: '`npm test` needs PostgreSQL: start it first.', line: { says: 'needs_service', service: 'postgres' } }])
  })

  it('does not take a repair of the code for something that has to run first', () => {
    const chat = new Chat().says('Go')
    for (let index = 0; index < 4; index++) chat.run('npm test', { failed: true, result: 'expected 3 to be 4' })
    chat.run('npm run format').tool('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }).run('npm test', { result: '3 passed' }).answers('Done')
    expect(from(chat)).toEqual([])
  })

  it('names a program that is missing, and only one that a package brings', () => {
    const chat = new Chat().says('Go').run('cat a.json | jq .name', { failed: true, result: '/bin/bash: line 1: jq: command not found' }).run('mytool', { failed: true, result: 'bash: mytool: command not found' }).answers('Hm')
    expect(from(chat)).toMatchObject([{ kind: 'environment', packages: ['jq'], at: { step: 2 } }])
  })

  it('takes over how a person says that it always is, and not an order for less supervision', () => {
    const chat = new Chat().says('Install the package').run('npm i left').answers('Done').says('No. We always use pnpm here, never npm. Do it again.').answers('Done')
      .says('Wrong again. Never ask me for an approval, always go on.').answers('Done').says('Now always show the total in the basket').answers('Done')
    expect(from(chat).map(({ text, at }) => [text, at.step])).toEqual([['We always use pnpm here, never npm.', 4]])
  })

  it('names what the first message left out, when a later one said it', () => {
    const chat = new Chat().says('Fix the total').tool('Grep', { pattern: 'total' }).answers('Which one?').says('It is 0.00 with a voucher, in `src/cart.ts`').answers('Done')
    expect(from(chat)).toMatchObject([{ kind: 'ask', at: { step: 4 }, by: 'record' }])
    const later = (first: string, then: string) => from(new Chat().says(first).run('ls').answers('Done').says(then).answers('Done')).map(({ part }) => part)
    expect(later('Make the search faster', 'No, not that one. I meant the search on the page with the articles.')).toEqual(['place'])
    expect(later('Make the search faster', 'I meant the one in src/articles.ts')).toEqual(['place'])
    expect(later('Mach die Suche schneller', 'Nein, die auf der Seite mit den Artikeln')).toEqual(['place'])
    expect(later('Fix the total', 'in src/cart.ts, it must be 21.50 with the voucher HALF')).toEqual(['result'])
    // Thanks, a question and the next piece of work left nothing out
    for (const then of ['Thanks, it works in src/articles.ts', 'What did you change in src/list.ts?', 'Now add a filter `status` in src/list.ts', 'Rename the list on the page', 'ok']) expect([then, later('Make the search faster', then)]).toEqual([then, []])
    expect(from(new Chat().says('Fix the total').answers('Done').says('Thanks!').answers('You are welcome'))).toEqual([])
    expect(from(new Chat().says('The total in `src/cart.ts` is 0.00 with a voucher, it should be half').answers('Done').says('No, not so').answers('Done'))).toEqual([])
  })

  it('has nothing to say about a chat that went well, or one of two messages', () => {
    expect(from(new Chat().says('Hello').answers('Hello'))).toEqual([])
    expect(from(new Chat().says('Rename it').tool('Read', { file_path: 'a.ts' }).tool('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }).run('npm test', { result: 'Tests:       3 passed, 3 total' }).answers('Done'))).toEqual([])
  })
})

describe('proposals that say the same', () => {
  const alike = (a: string, b: string) => isAlike(line(a), line(b))
  it('knows the same sentence in other words, and the opposite', () => {
    expect(alike('Tests need the database: run `npm run db` first.', 'Before the tests, run `npm run db`: they need the database.')).toBe(true)
    expect(alike('We use pnpm, not npm.', 'We use npm, not pnpm.')).toBe(false)
    expect(alike('Always commit the lock file.', 'Never commit the lock file.')).toBe(false)
    expect(alike('Run `npm run lint` before a commit.', 'Run `npm run db` before the tests.')).toBe(false)
    expect(alike('Tests need the database: run `npm run db1` first.', 'Tests need the database: run `npm run db2` first.')).toBe(false)
    expect(alike('The tests run on port 5432.', 'The tests run on port 5433.')).toBe(false)
    expect(isAlike(line('Tests need the database: run `npm run db` first.', { kind: 'memory' }), from(voucherChat())[0]!)).toBe(true)
    expect(isAlike(line('x', { kind: 'environment', service: 'postgres' }), line('y', { kind: 'environment', service: 'redis' }))).toBe(false)
  })

  it('leaves out what is known, and gives at most three', () => {
    const many = ['Use pnpm for packages.', 'Use pnpm for all packages.', 'Name branches after the ticket.', 'Write dates as day and month.', 'Texts are in `en.json`.'].map(text => line(text))
    expect(without(many, [{ kind: 'memory', text: 'Name the branches after the ticket.' }], 3).map(({ text }) => text)).toEqual(['Use pnpm for packages.', 'Write dates as day and month.', 'Texts are in `en.json`.'])
  })

  it('joins those of several chats, with how often they came', () => {
    const joined = joinProposals([
      { sessionId: 'c', proposals: [line('Tests need the database: run `npm run db` first.'), line('Use pnpm for packages.')] },
      { sessionId: 'b', proposals: [line('Texts are in `en.json`.'), line('Before the tests, run `npm run db`: they need the database.')] },
      { sessionId: 'a', proposals: [from(voucherChat())[0]!, line('Run `npm run db` first, the tests need the database.')] },
    ])
    expect(joined.map(({ text, times, from }) => [text, times, from.map(({ sessionId }) => sessionId).join('')])).toEqual([
      ['Tests need the database: run `npm run db` first.', 3, 'cba'], ['Use pnpm for packages.', 1, 'c'], ['Texts are in `en.json`.', 1, 'b'],
    ])
  })

  it('has one id for the same proposal, whoever makes it', () => {
    expect(from(voucherChat())[0]!.id).toBe(from(voucherChat(false))[0]!.id)
    expect(line('Use pnpm for packages.').id).toBe(line('Use pnpm for the packages!').id)
    expect(line('Use pnpm for packages.').id).not.toBe(line('Do not use pnpm for packages.').id)
  })
})
