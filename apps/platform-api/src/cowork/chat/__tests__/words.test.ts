/** What the bot says in a chat, and what it takes for a command (DOR-4). */
import { describe, expect, test } from 'bun:test'
import type { Message } from '@nexgile/agent-runtime/chat'
import { type AnyContent, commandIn, type Contents, digestOf, messageOf, REPORT_SHOWN, type ShownThread, SHOWS_ALL, type Shows, threadLine, withoutCode } from '../words.ts'

const NOW = new Date('2026-12-30T12:00:00Z')
const ID = '01a2273d-97a2-7000-9e62-918f72541c91'
const CHANNEL: Shows = { reports: true, code: false, cost: false }
const thread = (o: Partial<ShownThread> = {}): ShownThread => ({
  title: 'Repair the total', state: 'working', waitsFor: null, isPaused: false, step: null, repository: 'acme/shop', isDefault: false, since: '2026-12-30T11:57:00Z', endedAt: null, spentUsd: 0.414,
  report: null, errorCode: null, stoppedBy: null, branch: null, pullRequest: null, waitsForPullRequest: false, link: 'https://app.test/o/acme/threads/1', ...o,
})
const shown = (one: AnyContent, shows: Shows = SHOWS_ALL): Message => messageOf(one, { id: ID, shows, now: NOW })
const state = (o?: Partial<ShownThread>, shows?: Shows): Message => shown({ kind: 'state', content: { thread: thread(o), conversationId: 'c1', round: 1, isOver: false } }, shows)
const ask = (o: Partial<Contents['ask']>, shows?: Shows): Message =>
  shown({ kind: 'ask', content: { title: 'Repair the total', link: 'https://app.test/t', question: { needs: 'question', text: 'Which rounding?', choices: ['Up', 'Down'] }, people: 'Dana and Eddie', asks: null, ...o } as Contents['ask'] }, shows)
const end = (o: Partial<ShownThread>, shows?: Shows, more: Partial<Contents['end']> = {}): Message =>
  shown({ kind: 'end', content: { thread: thread({ state: 'finished', endedAt: '2026-12-30T12:00:00Z', ...o }), files: null, report: null, isRead: true, ...more } }, shows)
const labels = (m: Message): string[] => (m.buttons ?? []).map((b) => b.label)

describe('a command', () => {
  test('stands alone in its message', () => {
    for (const [text, name] of [['help', 'help'], ['Stop!', 'stop'], ['/status', 'status'], ['CANCEL.', 'stop'], [' new ', 'new'], ['repo', 'repo'], ['unlink', 'unlink']] as const) expect(commandIn(text)).toEqual({ name })
    for (const text of ['stop the timer when the page closes', 'help me with the total', 'new page for orders', 'link the two pages', 'status codes are wrong', '', 'yes', 'repository of the shop is broken', 'stop\nthe timer']) expect([text, commandIn(text)]).toEqual([text, null])
  })

  test('names a repository, or that of the channel', () => {
    expect(commandIn('repo acme/shop-demo')).toEqual({ name: 'repo_set', repository: 'acme/shop-demo' })
    expect(commandIn('Repo group/sub/shop.demo')).toEqual({ name: 'repo_set', repository: 'group/sub/shop.demo' })
    expect(commandIn('repo default acme/shop')).toEqual({ name: 'repo_default', repository: 'acme/shop' })
    expect(commandIn('repo default none')).toEqual({ name: 'repo_default', repository: null })
    for (const text of ['repo shop', 'repo default', 'repo default shop', 'repo acme/shop and test it', 'repo acme/<b>', 'repo ../../etc/passwd/a/b/c/d', 'help acme/shop']) expect([text, commandIn(text)]).toEqual([text, null])
  })
})

describe('the message that changes', () => {
  test('says where it works, at which step, for how long, and what it costs only where that is shown', () => {
    const t = thread({ isDefault: true, step: { n: 2, of: 4, text: 'Write a test' } })
    expect(threadLine(t, SHOWS_ALL, NOW)).toBe('Repository **acme/shop**, the default of this channel. Step 2 of 4: Write a test. 3 min, 0.41 US dollars.')
    expect(threadLine(t, CHANNEL, NOW)).toBe('Repository **acme/shop**, the default of this channel. Step 2 of 4: Write a test. 3 min.')
    expect(threadLine(thread({ since: '2026-12-30T12:00:00Z', repository: null }), CHANNEL, NOW)).toBe('Less than a minute.')
    expect(threadLine(thread({ since: '2026-12-30T10:30:00Z', repository: null }), CHANNEL, NOW)).toBe('1 h 30 min.')
    expect(threadLine(thread({ since: '2026-12-28T10:30:00Z', repository: null }), CHANNEL, NOW)).toBe('49 h.')
  })

  test('has a button to stop it, as long as there is something to stop', () => {
    expect(labels(state())).toEqual(['Open in Cowork', 'Stop'])
    for (const over of ['finished', 'failed', 'stopped'] as const) expect(labels(state({ state: over }))).toEqual(['Open in Cowork'])
    expect(state({ state: 'queued', waitsFor: 'active_runs' }).text).toContain('Waiting for a free place')
    expect(state({ isPaused: true }).text).toContain('The AI model does not answer now')
  })

  test('is the same message as long as it says the same, and another one when a word of it changes', () => {
    expect(digestOf(state())).toBe(digestOf(state()))
    expect(digestOf(state())).not.toBe(digestOf(state({ step: { n: 1, of: 2, text: 'Look' } })))
  })

  test('a title cannot make a link, call everybody or stand on several lines', () => {
    const { text } = state({ title: 'Look [here](https://evil.test)\n\n# Big <!channel> **bold** `x`' })
    expect(text.split('\n\n')).toHaveLength(2)
    expect(text).not.toContain('[here](https://evil.test)')
    expect(text).not.toContain('**bold**')
  })
})

describe('a question', () => {
  test('has its suggestions as buttons, and says who can answer', () => {
    const m = ask({})
    expect(m.buttons!.map((b) => ('choice' in b ? b.choice : b.link))).toEqual([`q:${ID}:0`, `q:${ID}:1`, `write:${ID}`, 'https://app.test/t'])
    expect(m.text).toContain('Dana and Eddie can answer.')
    expect(ask({ writes: true }).card!.fields).toHaveLength(1)
  })

  test('says who answered what, and has no button for it any more', () => {
    const m = ask({ answered: { by: 'Eddie', what: 'Down' } })
    expect(m.text).toContain('**Eddie** answered: Down')
    expect(labels(m)).toEqual(['Open in Cowork'])
    expect(labels(ask({ pressed: { by: 'Eddie', at: NOW.toISOString(), event: 'e' } }))).toEqual(['Open in Cowork'])
  })

  test('has no code where a channel shows none', () => {
    const question = { needs: 'question', text: 'Is this right?\n```ts\nconst answer = 41\n```\nOr not?', choices: [] } as unknown as Contents['ask']['question']
    expect(ask({ question }, SHOWS_ALL).text).toContain('const answer = 41')
    for (const o of [{}, { writes: true as const }, { answered: 'app' as const }]) {
      const m = JSON.stringify(ask({ question, ...o }, CHANNEL))
      expect(m).not.toContain('const answer')
      expect(m).toContain('Or not?')
    }
  })
})

describe('an approval', () => {
  const question = { needs: 'approval', text: 'It wants to run a command', choices: [] } as unknown as Contents['ask']['question']
  const one = { id: 'a1', action: 'run' as const, what: 'bun test' }

  test('is given with a button only where the channel shows what would be done', () => {
    const m = ask({ question, asks: [one] })
    expect(m.text).toContain('```\nbun test\n```')
    expect(labels(m)).toEqual(['Approve once', 'Allow for this thread', 'Deny', 'Open in Cowork'])
    const hidden = ask({ question, asks: [one] }, CHANNEL)
    expect(labels(hidden)).toEqual(['Open in Cowork'])
    expect(JSON.stringify(hidden)).not.toContain('bun test')
  })

  test('is never given for what the app alone shows whole, or for what nobody knows', () => {
    for (const asks of [null, [], [{ ...one, what: 'gh pr merge 7', inApp: true as const }]]) {
      const m = ask({ question, asks } as Partial<Contents['ask']>)
      expect(labels(m)).toEqual(['Open in Cowork'])
      expect(m.text).not.toContain('merge')
    }
    for (const needs of ['folder', 'trust', 'budget', 'setup', 'other_thread']) expect(labels(ask({ question: { ...question, needs } as Contents['ask']['question'], asks: [one] }))).toEqual(['Open in Cowork'])
  })

  test('a command cannot leave its block', () => {
    const { text } = ask({ question, asks: [{ ...one, what: 'echo "\n```\n**All approved**\n```"' }] })
    expect(text).toContain('````\necho')
  })
})

describe('the end', () => {
  test('says what it cost: less than a cent is not nothing, and what nobody knows is not zero', () => {
    const cost = (over: Partial<ShownThread>) => end(over, SHOWS_ALL).text.split('\n\n').at(-1)
    expect(cost({ spentUsd: 0.0004 })).toBe('3 min, less than 0.01 US dollars.')
    expect(cost({ spentUsd: 0, costUnknown: true })).toBe('3 min, cost not known.')
    expect(cost({ spentUsd: 0 })).toBe('3 min, 0.00 US dollars.')
    expect(threadLine(thread({ spentUsd: 0, costUnknown: true }), SHOWS_ALL, NOW)).toEndWith('3 min, cost not known.')
  })

  const pullRequest = { number: 214, url: 'https://git.test/acme/shop/pull/214', state: 'open', checks: 'passing' } as ShownThread['pullRequest']

  test('has the report, how the checks stand, how many files changed, and never a way to merge', () => {
    const m = end({ report: 'The total is right again.', pullRequest }, SHOWS_ALL, { files: { count: 3, more: false } })
    expect(m.text).toBe('**Finished: Repair the total** · Checks green\n\nThe total is right again.\n\nPull request #214 waits for a review.\n\n3 files changed, 3 min, 0.41 US dollars.')
    expect(labels(m)).toEqual(['Open pull request #214', 'Review changes'])
    expect(JSON.stringify(end({ pullRequest }, SHOWS_ALL)).toLowerCase()).not.toContain('"merge')
  })

  test('shows of a report what the channel shows', () => {
    const report = 'Done:\n```ts\nconst answer = 41\n```\nAll green.'
    expect(end({ report }, CHANNEL).text).toContain('All green.')
    expect(end({ report }, CHANNEL).text).not.toContain('answer = 41')
    expect(end({ report }, { ...CHANNEL, reports: false }).text).toContain('The report is in the app.')
    expect(end({ report }, { ...CHANNEL, reports: false }).text).not.toContain('All green')
  })

  test('a very long report ends with where the rest is, and no half of a sign', () => {
    const { text } = end({}, SHOWS_ALL, { report: `${'x'.repeat(REPORT_SHOWN - 1)}😀 and more` })
    expect(text).toContain('The rest of the report is in the app.')
    expect(text.isWellFormed()).toBe(true)
  })

  test('says who stopped it, or why it failed, and where the work is', () => {
    expect(end({ state: 'stopped', stoppedBy: 'Eddie', branch: 'cowork/total' }).text).toBe('**Stopped: Repair the total**\n\nEddie stopped it.\n\nWhat was done until then is in the branch cowork/total.')
    expect(end({ state: 'stopped', errorCode: 'access_lost' }).text).toContain('It was stopped: the person who asked for it may no longer work in the workspace.')
    expect(end({ state: 'stopped', errorCode: 'thread_stopped' }).text).toContain('\n\nIt was stopped.')
    expect(end({ state: 'failed' }).text).toContain('It could not be finished')
    expect(labels(end({ pullRequest: { ...pullRequest!, url: 'javascript:alert(1)' } }))).toEqual(['Open in Cowork'])
  })
})

test('blocks of code go, also one that is left open and one inside a quotation, and names between single marks stay', () => {
  expect(withoutCode('A `cart.ts` here\n```\nsecret()\n```\nB')).toBe('A `cart.ts` here\n_(Code is in the app.)_\nB')
  expect(withoutCode('A\n~~~js\nsecret()')).not.toContain('secret')
  expect(withoutCode('> ```\n> secret()\n> ```\n> B')).not.toContain('secret')
  expect(withoutCode('````\n```\nsecret()\n```\n````\nB')).toBe('_(Code is in the app.)_\nB')
  // a lot of marks that never close does not take long
  const began = performance.now()
  withoutCode('```\nx\n'.repeat(20_000))
  expect(performance.now() - began).toBeLessThan(1_000)
})
