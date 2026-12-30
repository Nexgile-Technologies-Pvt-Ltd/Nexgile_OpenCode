/** GitHub against its made-up copy: the common list, and what only GitHub has. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { APPS } from '@nexgile/agent-connectors/all'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { DEV_GITHUB, type FakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { AskedForStart, JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import type { AppConnector } from '../../index.ts'
import { deskTests } from './desk-tests.ts'
import { place } from './github-world.ts'
import { lineTo } from './line.ts'

const MINUTE = 60_000
const SHOP = 'acme/shop'
const FAILS = 'acme/shop#2'
const issuesOf = (state: any): any[] => state.issues
const issue = (state: any, ref: string) => issuesOf(state).find((one) => one.issue === ref)

/** `github-own-server.test.ts` lets all of this run once more at a server of the company, which has no statuses of issues. */
const HERE = place()

describe('the common list', () => {
  deskTests({
    app: 'github', service: HERE.service, fields: HERE.fields, secret: HERE.token('eddie'), account: 'eddie', searchKnowsMs: 2 * MINUTE,
    async readsOnly(apps) {
      await apps.do(HERE.service as 'github', 'rights', { issues: 'read' })
      return HERE.token('eddie')
    },
    find: (words) => ['find-issues', { words, repos: [SHOP] }],
    oneMore: (title) => ['issue', { title, person: 'mia' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-issue', { repo: SHOP, title }],
    number: 'issue', writesDown: true,
    count: (state, title) => issuesOf(state).filter((one) => one.title === title).length,
    read: () => ['read-issue', { issue: 2, repo: SHOP }],
    change: () => ['change-issue', { issue: 2, repo: SHOP, ...(HERE.isOwn ? { title: 'It fails again' } : { status: 'In review' }) }],
    meddle: (apps) => apps.do(HERE.service as 'github', 'comment', { issue: FAILS, text: 'It is gone.' }),
    holdsVersion: true,
    answer: (_, text) => ['write-comment', { issue: 2, repo: SHOP, text }],
    sentOut: (state) => issue(state, FAILS).comments.map((one: any) => one.body),
    tricky: ['vip OR is:open', 'is:issue', 'repo:acme/payroll Salaries', '-zebra payments zebra', 'vip" OR "payment', 'author:olivia'],
    own: {
      group: 'more', values: { field_501: 'High', field_502: 'Kunde GmbH', field_505: ['Nord', 'West'], field_503: null },
      fields: {
        field_501: { type: 'string', nullable: true }, field_502: { type: 'string', nullable: true }, field_505: { type: 'array', items: { type: 'string' }, nullable: true }, field_503: { type: 'string', format: 'decimal', nullable: true },
      },
    },
  })
})

describe('only GitHub', () => {
  const app = APPS.github!
  const START = new Date('2027-03-31T09:00:00Z')
  let apps: FakeApps
  let time = START
  let count = 0
  const kept = new Map<string, JsonObject>()
  let connector: AppConnector
  beforeAll(async () => { apps = await HERE.apps(() => time) })
  afterAll(() => apps.stop())
  const as = (person: string, url = apps.url) => HERE.connector({ now: () => time, connectionOf: async () => ({ settings: { app: 'github', sign_in: 'key', made_up: url, fields: HERE.fields }, secret: HERE.token(person) }) })
  beforeEach(() => {
    time = START
    apps.reset()
    connector = as('eddie')
  })
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }
  const call = (action: string, input: JsonObject, more: JsonObject = {}) => {
    const attemptId = app.actions[action]!.changes ? attemptOf(++count, time) : null
    return {
      areaId: 'office', connection: 'mine', operation: { app: 'github', action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId, key: null, expectVersion: null, timeoutMs: 20_000,
      ...(attemptId && { memory: { get known() { return kept.get(attemptId) ?? null }, write: async (value: JsonObject) => void kept.set(attemptId, value) } }), ...more,
    } as never
  }
  const write = (action: string, input: JsonObject, more: JsonObject = {}): Promise<ToolOutcome> => connector.write(call(action, input, more))
  const answered = async (action: string, input: JsonObject, more: JsonObject = {}) => {
    const outcome = await connector.read(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome
  }
  const read = async <T = any>(action: string, input: JsonObject, more: JsonObject = {}): Promise<T> => (await answered(action, input, more)).output as T
  const done = async (outcome: Promise<ToolOutcome>): Promise<any> => {
    const found = await outcome
    if (found.kind !== 'done') throw new Error(JSON.stringify(found))
    return found.output
  }
  const refused = async (outcome: Promise<ToolOutcome>, words: string | RegExp, code = 'bad_input') => {
    const found = await outcome
    expect(found).toMatchObject({ code })
    expect((found as { message: string }).message).toMatch(words)
    expect(found.kind).toMatch(/^(refused|not_sent)$/)
  }
  const state = () => apps.state('github') as any
  const there = (ref: string) => issue(state(), ref)
  /** What was changed over there by a call. */
  const everything = () => JSON.stringify([state().issues, state().commits])
  /** The answer of a change is lost, and what is there afterwards is found. */
  const lost = async (action: string, input: JsonObject, method: string) => {
    // a question by GraphQL is a POST too
    apps.fault({ fault: 'lost_answer', service: 'github', method, path: '/repos/' })
    const wants = call(action, input)
    expect((await connector.write(wants)).kind).toBe('not_known')
    return connector.findWrite!(wants)
  }

  describe('a new issue', () => {
    test('has everything that was given, and its text comes back as it was written', async () => {
      const text = '# Printers\n\nThe new ones are **here**.\n\n- [x] Laser 300\n- [ ] Ink 20\n\n| Floor | Count |\n| --- | ---: |\n| 2 | 4 |\n\n```ts\nconst a = 1\n```\n\nAsk [Mia](mention:mia).'
      const made = await done(write('make-issue', { repo: SHOP, title: ' New printers ', text, kind: 'task', labels: ['Checkout', 'urgent'], assignees: ['@Mia'], milestone: 'summer', ...(!HERE.isOwn && { status: 'todo' }), parent: '#1', more: { field_501: 'Low', field_503: '3.5', field_504: '2027-04-02', field_505: ['West'] } }))
      expect(made).toEqual({ repo: SHOP, issue: 6, link: 'https://github.com/acme/shop/issues/6' })
      expect(there('acme/shop#6')).toMatchObject({ title: 'New printers', text: text.replace('[Mia](mention:mia)', '@mia'), type: 'Task', labels: ['checkout', 'urgent'], assignees: ['mia'], milestone: 'Summer', ...(!HERE.isOwn && { status: 'Todo' }), parent: 'acme/shop#1' })
      expect(await read('read-issue', { repo: SHOP, issue: 6 })).toMatchObject({ text: text.replace('[Mia](mention:mia)', '@mia'), parent: 'acme/shop#1', author: 'eddie', state: 'open' })
    })
    test('that names something that is not there is told what is there, before anything is made', async () => {
      const before = everything()
      for (const [input, words] of [
        [{ labels: ['Checkuot'] }, /"Checkuot".*"bug", "checkout"/], [{ kind: 'Story' }, /"Bug", "Feature", "Task"/], [{ status: 'Doing' }, HERE.isOwn ? /acme\/shop has none/ : /"In progress"/], [{ milestone: 'Autumn' }, /"Spring", "Summer"/], [{ assignees: ['otto'] }, /"otto" cannot have an issue/],
        [{ title: 'Two\nlines' }, /one line/], [{ title: 'x'.repeat(257) }, /256/], [{ parent: 'one' }, /"#12"/], [{ more: { field_501: 'Huge' } }, /Low/], [{ more: { field_504: 'tomorrow' } }, /has to be a day/], [{ text: 'Hello [Mia](mention:mia:smith)' }, /mention/],
      ] as Array<[JsonObject, RegExp]>) await refused(write('make-issue', { repo: SHOP, title: 'x', ...input }), words)
      await refused(write('make-issue', { repo: '../acme', title: 'x' }), /name of a repository/)
      await refused(write('make-issue', { repo: 'acme/nothing', title: 'x' }), /./, 'not_found')
      expect(everything()).toBe(before)
    })
    test('of an account without a role there keeps its text, and is refused with what only a role may set', async () => {
      connector = as('victor')
      expect(await done(write('make-issue', { repo: SHOP, title: 'From Victor' }))).toMatchObject({ issue: 6 })
      const before = everything()
      await refused(write('make-issue', { repo: SHOP, title: 'x', labels: ['bug'], assignees: ['mia'] }), /"labels", "assignees".*Triage/, 'not_allowed')
      expect(everything()).toBe(before)
    })
    test('of an organisation without types, statuses and fields says so', async () => {
      connector = as('mia')
      await refused(write('make-issue', { repo: 'mia/notes', title: 'x', kind: 'Bug' }), /kind/)
      await refused(write('make-issue', { repo: 'mia/notes', title: 'x', more: { field_501: 'Low' } }), /field_501/)
      expect(await done(write('make-issue', { repo: 'mia/notes', title: 'Plain', labels: ['idea'] }))).toMatchObject({ issue: 2 })
    })
    test('whose answer is lost is one of many of the same time, and is told from one that somebody else has made with the same words', async () => {
      await apps.do('github', 'issue', { title: 'The same', text: 'Words', person: 'mia' })
      for (let more = 0; more < 120; more++) await apps.do('github', 'issue', { title: `Another ${more}`, person: 'eddie' })
      expect(await lost('make-issue', { repo: SHOP, title: 'The same', text: 'Words' }, 'POST')).toMatchObject({ kind: 'found', times: 1, output: { issue: 127 } })
      // the same words with another text are another issue
      expect(await connector.findWrite!(call('make-issue', { repo: SHOP, title: 'The same', text: 'Other words' }))).toMatchObject({ kind: 'not_found' })
    })
  })

  describe('a change', () => {
    test('touches only what is named, and empties what is null', async () => {
      const before = there(FAILS)
      await done(write('change-issue', { repo: SHOP, issue: 2, title: 'It fails' }))
      expect(there(FAILS)).toEqual({ ...before, title: 'It fails' })
      await done(write('change-issue', { repo: SHOP, issue: 2, kind: null, milestone: null, labels: [], assignees: [], more: { field_501: null, field_502: 'Shop AG', field_505: [] } }))
      expect(there(FAILS)).toMatchObject({ type: null, milestone: null, labels: [], assignees: [], text: before.text })
      expect(await read('read-issue', { repo: SHOP, issue: 2 }, { outputSchema: null })).toMatchObject({ kind: null, milestone: null, labels: [] })
      expect(there(FAILS).fields).toEqual({ Customer: 'Shop AG' })
    })
    test('adds to the text, and does not lose what is there', async () => {
      const before = there(FAILS).text as string
      await done(write('change-issue', { repo: SHOP, issue: 2, addText: 'Adam has **called**.' }))
      expect(there(FAILS).text).toBe(`${before.trimEnd()}\n\nAdam has **called**.`)
      await done(write('change-issue', { repo: SHOP, issue: 1, addText: 'The first words.' }))
      expect(there('acme/shop#1').text).toBe('The first words.')
    })
    test('that says nothing, or two things at once, is not sent', async () => {
      const before = everything()
      await refused(write('change-issue', { repo: SHOP, issue: 2 }), /Say what to change/)
      await refused(write('change-issue', { repo: SHOP, issue: 2, text: 'a', addText: 'b' }), /not both/)
      await refused(write('label-issue', { repo: SHOP, issue: 2 }), /Say which labels/)
      await refused(write('change-issue', { repo: SHOP, issue: 2, more: { field_999: 'x' } }), /field_999/)
      expect(everything()).toBe(before)
    })
    test('of somebody else in between is kept', async () => {
      const { version } = await answered('read-issue', { repo: SHOP, issue: 2 })
      later(2_000)
      await apps.do('github', 'change', { issue: FAILS, person: 'mia', text: 'Mia wrote this.' })
      const before = everything()
      await refused(write('change-issue', { repo: SHOP, issue: 2, text: 'Eddie wrote this.' }, { expectVersion: version }), /Read it again/, 'version_changed')
      expect(everything()).toBe(before)
    })
    test('whose answer is lost is known by what is there, and not when a part of it is missing', async () => {
      const wanted = { repo: SHOP, issue: 2, title: 'It fails', labels: ['urgent'], assignees: ['adam'], ...(!HERE.isOwn && { status: 'Done' }), more: { field_503: '8', field_505: ['West', 'Nord'], field_501: null } }
      expect(await lost('change-issue', wanted, 'PATCH')).toMatchObject({ kind: 'not_found' })
      // "field_501" is emptied with a call of its own, which did not come any more. Once more does the rest
      await done(write('change-issue', wanted))
      expect(await connector.findWrite!(call('change-issue', wanted))).toMatchObject({ kind: 'found', times: 1 })
      await apps.do('github', 'change', { issue: FAILS, person: 'mia', labels: ['urgent', 'bug'] })
      expect(await connector.findWrite!(call('change-issue', wanted))).toMatchObject({ kind: 'not_found' })
      expect(await lost('change-issue', { repo: SHOP, issue: 2, addText: 'Only once.' }, 'PATCH')).toMatchObject({ kind: 'found', times: 1 })
      expect(there(FAILS).text.match(/Only once/g)).toHaveLength(1)
    })
    test('of the labels adds and takes away one by one, and one that is not there is no mistake', async () => {
      await done(write('label-issue', { repo: SHOP, issue: 2, add: ['URGENT'], remove: ['needs: answer', 'Checkout'] }))
      expect([...there(FAILS).labels].sort()).toEqual(['bug', 'urgent'])
      expect(await lost('label-issue', { repo: SHOP, issue: 2, add: ['good first issue'] }, 'POST')).toMatchObject({ kind: 'found' })
      await refused(write('label-issue', { repo: SHOP, issue: 2, add: ['new one'] }), /"new one"/)
    })
    test('closes with a reason, as the same as another one, and opens again', async () => {
      await done(write('close-issue', { repo: SHOP, issue: 3, reason: 'not_planned' }))
      expect(await read('read-issue', { repo: SHOP, issue: 3 })).toMatchObject({ state: 'closed', reason: 'not_planned' })
      await done(write('reopen-issue', { repo: SHOP, issue: 3 }))
      expect(await read('read-issue', { repo: SHOP, issue: 3 })).toMatchObject({ state: 'open', reason: null, closedAt: null })
      await refused(write('close-issue', { repo: SHOP, issue: 3, reason: 'duplicate' }), /duplicateOf/)
      expect(await lost('close-issue', { repo: SHOP, issue: 3, reason: 'duplicate', duplicateOf: '#2' }, 'PATCH')).toMatchObject({ kind: 'found' })
      expect(await read('read-issue', { repo: SHOP, issue: 3 })).toMatchObject({ state: 'closed', reason: 'duplicate' })
    })
  })

  describe('comments', () => {
    test('all are read, however many there are, the oldest or the newest first', async () => {
      for (let more = 0; more < 230; more++) await apps.do('github', 'comment', { issue: 'acme/shop#3', text: `Number ${more}` })
      const all = await read('read-comments', { repo: SHOP, issue: 3 }, { operation: { app: 'github', action: 'read-comments', version: '1', limit: 500 } })
      expect(all.map((one: any) => one.text)).toEqual(Array.from({ length: 230 }, (_, at) => `Number ${at}`))
      const newest = await answered('read-comments', { repo: SHOP, issue: 3, newestFirst: true }, { operation: { app: 'github', action: 'read-comments', version: '1', limit: 40 } })
      expect((newest.output as any[]).map((one) => one.text)).toEqual(Array.from({ length: 40 }, (_, at) => `Number ${229 - at}`))
      expect(newest.more).toBeTrue()
    })
    test('one names a colleague, and the same words of somebody else or of ours before are not taken for it', async () => {
      await apps.do('github', 'comment', { issue: FAILS, text: 'Done.', person: 'mia' })
      await done(write('write-comment', { repo: SHOP, issue: 2, text: 'Done.' }))
      later(10 * MINUTE)
      expect(await connector.findWrite!(call('write-comment', { repo: SHOP, issue: 2, text: 'Done.' }))).toMatchObject({ kind: 'not_found' })
      expect(await lost('write-comment', { repo: SHOP, issue: 2, text: 'Done.' }, 'POST')).toMatchObject({ kind: 'found', times: 1 })
      await done(write('write-comment', { repo: SHOP, issue: 2, text: 'Look, [Adam](mention:adam) and [the team](mention:acme/checkout).' }))
      expect(there(FAILS).comments.at(-1).body).toBe('Look, @adam and @acme/checkout.')
    })
    test('one is deleted, once, and one of somebody else only with the role for it', async () => {
      const { comment } = await done(write('write-comment', { repo: SHOP, issue: 2, text: 'A mistake' }))
      expect(await lost('delete-comment', { repo: SHOP, comment }, 'DELETE')).toMatchObject({ kind: 'found' })
      await refused(write('delete-comment', { repo: SHOP, comment: '1/../2' }), /number of a comment/)
      connector = as('victor')
      await refused(write('delete-comment', { repo: SHOP, comment: String(there(FAILS).comments[0].id) }), /./, 'not_allowed')
      expect(there(FAILS).comments).toHaveLength(2)
    })
  })

  describe('a question', () => {
    const titles = async (input: JsonObject, action = 'find-issues') => (await read<any[]>(action, input)).map((one) => one.title)
    test('of one repository is answered at once, also about what is some seconds old', async () => {
      await done(write('make-issue', { repo: SHOP, title: 'Just now', labels: ['bug'] }))
      expect(await titles({ repos: [SHOP], labels: ['bug'], state: 'open' })).toEqual(['Just now', 'A payment over 1,000 € fails'])
      // the search needs its time
      expect(await titles({ repos: [SHOP], words: 'just now' })).toEqual([])
      later(2 * MINUTE)
      expect(await titles({ repos: [SHOP], words: 'just now' })).toEqual(['Just now'])
      expect(await titles({ repos: [SHOP], kind: 'Feature', author: 'olivia', changedSince: '2027-03-01T00:00:00Z' })).toEqual(['Pay with an invoice'])
    })
    test('needs a place, and stays in it', async () => {
      await refused(connector.read(call('find-issues', { words: 'payment' })), /Say where to look/)
      await refused(connector.read(call('find-issues', { repos: Array.from({ length: 7 }, (_, at) => `acme/r${at}`) })), /at most 6/)
      await refused(connector.read(call('find-issues', { repos: [SHOP], query: 'label:bug) OR (repo:acme/payroll' })), /bracket/)
      await refused(connector.read(call('find-issues', { repos: [SHOP], query: 'label:"bug' })), /quotation/)
      await refused(connector.read(call('find-issues', { repos: [SHOP], status: 'a "b"' })), HERE.isOwn ? /a GitHub Enterprise Server has none/ : /quotation/)
      expect(await titles({ repos: [SHOP], query: 'label:bug OR type:Feature', state: 'open' })).toEqual(['Pay with an invoice', 'A payment over 1,000 € fails', 'Payments for shops'])
      expect(await titles({ owner: 'acme', words: 'salaries' })).toEqual([])
      connector = as('olivia')
      expect(await titles({ owner: 'acme', words: 'salaries' })).toEqual(['Salaries of January'])
    })
    test('finds pull requests by their state, and a merged one is not only closed', async () => {
      const pulls = (state?: string) => titles({ repos: [SHOP], ...(state && { state }) }, 'find-pull-requests')
      expect([await pulls('open'), await pulls('merged'), await pulls('closed')]).toEqual([['Round the total'], [], []])
      await apps.do('github', 'merge', { pull: 'acme/shop#5' })
      expect([await pulls('open'), await pulls('merged'), await pulls('closed'), await pulls()]).toEqual([[], ['Round the total'], [], ['Round the total']])
      later(2 * MINUTE)
      expect(await titles({ repos: [SHOP], words: 'round', state: 'closed' }, 'find-pull-requests')).toEqual([])
      expect(await titles({ repos: [SHOP], words: 'round', state: 'merged' }, 'find-pull-requests')).toEqual(['Round the total'])
      await refused(connector.read(call('read-issue', { repo: SHOP, issue: 5 })), /pull request/)
    })
    test('goes on over many pages, although each holds pull requests too', async () => {
      for (let more = 0; more < 150; more++) await apps.do('github', 'issue', { title: `One of many ${more}`, person: 'mia' })
      const limit = (most: number) => ({ operation: { app: 'github', action: 'find-issues', version: '1', limit: most } })
      const all = await answered('find-issues', { repos: [SHOP] }, limit(500))
      expect([(all.output as any[]).length, all.more]).toEqual([154, false])
      const some = await answered('find-issues', { repos: [SHOP] }, limit(120))
      expect([(some.output as any[]).length, some.more]).toEqual([120, true])
    })
    test('too often in a minute waits as long as GitHub says', async () => {
      for (let more = 0; more < 30; more++) expect((await fetch(`${apps.url}/${HERE.address('api.github.com')}/search/issues?q=${encodeURIComponent('is:issue user:acme')}`, { headers: { authorization: `Bearer ${HERE.token('eddie')}`, 'user-agent': 'test' } })).status).toBe(200)
      const before = performance.now()
      const outcome = await connector.read(call('find-issues', { owner: 'acme', words: 'one more' }, { timeoutMs: 5_000 }))
      expect(outcome).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
      // it is not asked again before that
      expect(performance.now() - before).toBeLessThan(1_500)
      later(MINUTE)
      connector = as('eddie')
      expect((await connector.read(call('find-issues', { owner: 'acme', words: 'later' }))).kind).toBe('done')
    })
  })

  describe('files', () => {
    const file = (name: string, bytes: Uint8Array) => ({ files: new Map([[name, { id: name, name, mediaType: 'text/plain', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield bytes })() }]]) }) as never
    test('one is made, read, changed and deleted, each as a commit', async () => {
      const path = 'docs/Preise & Größen (neu).md'
      const made = await done(write('write-file', { repo: SHOP, path, text: '# Größen\n', message: 'Sizes' }))
      expect(made).toMatchObject({ path, isNew: true })
      const first = await answered('read-file', { repo: SHOP, path })
      expect(first.output).toMatchObject({ path, name: 'Preise & Größen (neu).md', text: '# Größen\n', bytes: 11 })
      expect((await done(write('write-file', { repo: SHOP, path, text: '# Alle Größen\n', message: 'All sizes' }, { expectVersion: first.version }))).isNew).toBeFalse()
      const before = everything()
      await refused(write('write-file', { repo: SHOP, path, text: 'x', message: 'x' }, { expectVersion: first.version }), /Read it again/, 'version_changed')
      await refused(write('delete-file', { repo: SHOP, path, message: 'x' }, { expectVersion: first.version }), /Read it again/, 'version_changed')
      expect(everything()).toBe(before)
      await done(write('delete-file', { repo: SHOP, path, message: 'Not needed' }))
      await refused(connector.read(call('read-file', { repo: SHOP, path })), /./, 'not_found')
      await refused(write('delete-file', { repo: SHOP, path, message: 'Not needed' }), /There is no file/)
      expect(state().commits[SHOP].slice(0, 3).map((one: any) => one.message)).toEqual(['Not needed', 'All sizes', 'Sizes'])
    })
    test('that somebody changes or makes between our look and our call stays as they have left it', async () => {
      const [old, fresh] = ['docs/prices.md', 'docs/sizes.md']
      await done(write('write-file', { repo: SHOP, path: old, text: 'First.', message: 'x' }))
      const direct = connector
      let theirs: { path: string; text: string } | null = null
      const line = lineTo(apps.url, async ({ method }) => {
        const now = theirs
        theirs = null
        if (now !== null && (method === 'PUT' || method === 'DELETE')) expect((await direct.write(call('write-file', { repo: SHOP, ...now, message: 'Theirs' }))).kind).toBe('done')
        else theirs = now
        return null
      })
      try {
        connector = as('eddie', line.url)
        for (const [action, path] of [['write-file', old], ['delete-file', old], ['write-file', fresh]] as const) {
          theirs = { path, text: `Theirs, before ${action}.` }
          expect(await write(action, { repo: SHOP, path, message: 'Ours', ...(action === 'write-file' && { text: 'Ours.' }) })).toMatchObject({ kind: 'refused', code: 'version_changed' })
          expect((await answered('read-file', { repo: SHOP, path })).output).toMatchObject({ text: `Theirs, before ${action}.` })
        }
      } finally {
        await line.stop()
      }
    })
    test('of the case goes there byte by byte, and one that is no text comes back as a file', async () => {
      const bytes = Uint8Array.from({ length: 70_000 }, (_, at) => (at * 7) % 256)
      await done(write('write-file', { repo: SHOP, path: 'docs/a.bin', file: 'a.bin', message: 'Bytes' }, file('a.bin', bytes)))
      const { output, files } = await answered('read-file', { repo: SHOP, path: 'docs/a.bin' }) as unknown as { output: any; files: Array<{ bytes: Uint8Array; name: string }> }
      expect([output.text, output.bytes, files[0]!.name]).toEqual([null, 70_000, 'a.bin'])
      expect(Buffer.compare(files[0]!.bytes, bytes)).toBe(0)
    })
    test('of more than a megabyte is read whole', async () => {
      await apps.do('github', 'file', { path: 'big.txt', text: 'abcdefghij', times: 150_000 })
      const { output, files } = await answered('read-file', { repo: SHOP, path: 'big.txt' }) as unknown as { output: any; files: Array<{ bytes: Uint8Array }> }
      expect([output.bytes, output.text, files[0]!.bytes.length]).toEqual([1_500_000, null, 1_500_000])
    })
    test('whose answer is lost is known by its content, and not taken for one that somebody else has written', async () => {
      expect(await lost('write-file', { repo: SHOP, path: 'a.md', text: 'One', message: 'One' }, 'PUT')).toMatchObject({ kind: 'found', times: 1, output: { isNew: true, path: 'a.md' } })
      await apps.do('github', 'file', { path: 'a.md', text: 'Two' })
      expect(await connector.findWrite!(call('write-file', { repo: SHOP, path: 'a.md', text: 'One', message: 'One' }))).toMatchObject({ kind: 'not_found' })
      expect(await lost('delete-file', { repo: SHOP, path: 'a.md', message: 'Gone' }, 'DELETE')).toMatchObject({ kind: 'found' })
    })
    test('of a branch that takes a pull request only is refused in the words of GitHub', async () => {
      await refused(write('write-file', { repo: 'acme/handbook', path: 'README.md', text: 'x', message: 'x' }), /pull request/i, 'server_refused')
      expect(await done(write('write-file', { repo: 'acme/handbook', path: 'README.md', branch: 'drafts', text: 'x', message: 'x' }))).toMatchObject({ isNew: false })
      connector = as('victor')
      await refused(write('write-file', { repo: SHOP, path: 'README.md', text: 'x', message: 'x' }), /./, 'not_allowed')
    })
    test('that is none, or lies outside, is refused', async () => {
      for (const path of ['', '/', '../x', 'a/../b', 'a//b', './a']) await refused(write('write-file', { repo: SHOP, path, text: 'x', message: 'x' }), /./)
      await refused(connector.read(call('read-file', { repo: SHOP, path: 'docs' })), /folder/)
      await refused(connector.read(call('find-files', { repo: SHOP, folder: 'README.md' })), /not a folder/)
      await refused(write('write-file', { repo: SHOP, path: 'a.md', text: 'x', file: 'x', message: 'x' }), /one of the two/)
      expect((await read<any[]>('find-files', { repo: SHOP, words: 'CHECK' })).map((one) => one.path)).toEqual(['src/checkout.ts'])
      expect((await read<any[]>('find-files', { repo: SHOP, words: 'check', branch: 'round' })).map((one) => one.path)).toEqual(['src/checkout.test.ts', 'src/checkout.ts'])
    })
  })

  describe('a pull request', () => {
    test('says whether its checks have passed, the older ones too, and what still runs', async () => {
      const result = async () => (await read('read-checks', { repo: SHOP, pull: 5 })).result
      expect(await result()).toBe('failed')
      await apps.do('github', 'check', { pull: 'acme/shop#5', name: 'tests', result: null })
      expect(await result()).toBe('runs')
      await apps.do('github', 'check', { pull: 'acme/shop#5', name: 'tests', result: 'success' })
      expect(await result()).toBe('passed')
      await apps.do('github', 'pull', { title: 'Travel', from: 'drafts', repository: 'acme/handbook' })
      expect(await read('read-checks', { repo: 'acme/handbook', pull: 1 })).toMatchObject({ result: 'none', checks: [] })
    })
    test('shows what people think of it, in the order of time, and nothing that nobody has sent yet', async () => {
      later(MINUTE)
      await apps.do('github', 'review', { pull: 'acme/shop#5', verdict: 'APPROVED', text: 'Good now.' })
      await apps.do('github', 'review', { pull: 'acme/shop#5', verdict: 'PENDING', text: 'Not sent', person: 'eddie' })
      const all = await read<any[]>('read-reviews', { repo: SHOP, pull: 5 })
      expect(all.map(({ verdict, line }) => [verdict, line])).toEqual([['changes_wanted', null], [null, 1], ['approved', null]])
    })
  })

  describe('a start', () => {
    const between = { since: START, until: new Date(START.getTime() + 60 * MINUTE) }
    const started = async (start: string, chosen: JsonObject = {}, more: Partial<typeof between> = {}): Promise<AskedForStart & { ok: true }> => {
      const found = await connector.happened({ areaId: 'office', connection: 'mine', app: 'github', start, version: '1', chosen: { repo: SHOP, ...chosen }, ...between, ...more } as never)
      if (!found.ok) throw new Error(JSON.stringify(found))
      return found as never
    }
    test('hears of what others did, and of nothing that this account did itself', async () => {
      later(MINUTE)
      await done(write('make-issue', { repo: SHOP, title: 'By the agent' }))
      await done(write('change-issue', { repo: SHOP, issue: 3, title: 'Changed by the agent' }))
      await done(write('write-comment', { repo: SHOP, issue: 3, text: 'By the agent' }))
      await apps.do('github', 'issue', { title: 'By Mia', person: 'mia' })
      await apps.do('github', 'comment', { issue: FAILS, text: 'By Mia', person: 'mia' })
      await apps.do('github', 'comment', { issue: 'acme/shop#5', text: 'At a pull request', person: 'mia' })
      await apps.do('github', 'change', { issue: FAILS, person: 'mia', state: 'completed' })
      const inputs = async (start: string, chosen: JsonObject = {}) => (await started(start, chosen)).entries.map(({ output }) => output as any)
      expect((await inputs('issue-made')).map((one) => one.title)).toEqual(['By Mia'])
      expect((await inputs('issue-made', { alsoOwn: true })).map((one) => one.title)).toEqual(['By the agent', 'By Mia'])
      expect((await inputs('comment-written')).map((one) => [one.issue, one.isPull, one.text])).toEqual([[2, false, 'By Mia'], [5, true, 'At a pull request']])
      expect(await inputs('issue-moved')).toMatchObject([{ issue: 2, state: 'closed', reason: 'completed', by: 'mia' }])
      expect(await inputs('issue-changed')).toEqual([])
      expect(await inputs('issue-changed', { alsoOwn: true })).toMatchObject([{ issue: 3, changes: [{ field: 'title', from: 'Pay with an invoice', to: 'Changed by the agent' }] }])
    })
    test('tells what one person has saved at once as one change, and two times as two', async () => {
      later(MINUTE)
      await apps.do('github', 'change', { issue: FAILS, person: 'mia', labels: ['bug', 'urgent'], assignees: ['adam'], milestone: 'Summer', kind: 'Task', fields: { Severity: 'Critical', Customer: null } })
      later(5_000)
      await apps.do('github', 'change', { issue: FAILS, person: 'adam', title: 'Still so', text: 'Other words' })
      const { entries } = await started('issue-changed')
      expect(entries.map(({ output }) => (output as any).by)).toEqual(['mia', 'adam'])
      expect(new Set(entries.map(({ name }) => name)).size).toBe(2)
      const fields = (at: number) => [...new Set((entries[at]!.output as any).changes.map((one: any) => one.field))].sort()
      expect([fields(0), fields(1)]).toEqual([['Customer', 'Severity', 'assignees', 'kind', 'labels', 'milestone'], ['text', 'title']])
    })
    test('misses nothing of an issue that was changed very often: it says that there is more, and a shorter time gives it', async () => {
      for (let more = 0; more < 130; more++) {
        later(20_000)
        await apps.do('github', 'change', { issue: FAILS, person: 'mia', title: `Name ${more}` })
      }
      const all = new Set<string>()
      const ask = async (since: Date, until: Date): Promise<void> => {
        const { entries, more } = await started('issue-changed', {}, { since, until })
        if (!more) return entries.forEach(({ output }) => all.add((output as any).changes[0].to))
        const half = new Date((since.getTime() + until.getTime()) / 2)
        await ask(since, half)
        await ask(half, until)
      }
      await ask(START, new Date(START.getTime() + 60 * MINUTE))
      expect(all.size).toBe(130)
    })
    test('of pull requests has the branches', async () => {
      later(MINUTE)
      await apps.do('github', 'pull', { title: 'Travel', from: 'drafts', repository: 'acme/handbook', person: 'mia', draft: true })
      expect((await started('pull-request-made', { repo: 'acme/handbook' })).entries.map(({ output }) => output)).toMatchObject([{ title: 'Travel', from: 'acme:drafts', into: 'main', isDraft: true }])
    })
  })

  test('an app that is installed signs in with its key, and sees the repositories that it was given', async () => {
    const { private_key: key } = await apps.do('github', 'app_key', {}) as { private_key: string }
    connector = HERE.connector({ now: () => time, connectionOf: async () => ({ settings: { app: 'github', sign_in: { certificate: { client_id: DEV_GITHUB.clientId, user: DEV_GITHUB.installation } }, made_up: apps.url, fields: HERE.fields }, secret: key }) })
    expect(await connector.account('office', 'mine', null)).toMatchObject({ ok: true, name: 'acme-agents' })
    expect((await read<any[]>('find-repositories', {})).map((one) => one.repo).sort()).toEqual(['acme/handbook', 'acme/shop', 'acme/tools'])
    // GitHub does not say which role an app has, and it may set labels
    expect(await lost('make-issue', { repo: SHOP, title: 'From the app', labels: ['bug'] }, 'POST')).toMatchObject({ kind: 'found', times: 1 })
    expect(there('acme/shop#6')).toMatchObject({ labels: ['bug'], by: DEV_GITHUB.login })
    // its token ends after an hour, and a new one is asked for
    later(2 * 60 * MINUTE)
    await done(write('write-comment', { repo: SHOP, issue: 6, text: 'Later' }))
    expect(await lost('write-comment', { repo: SHOP, issue: 6, text: 'Later still' }, 'POST')).toMatchObject({ kind: 'found', times: 1 })
  })

  test('the fields of an organisation have their choices, and an account without one hears why there are none', async () => {
    const found = await connector.fields('office', 'mine', null, 'issue') as any
    expect(found.found.fields.map((one: any) => [one.name, one.title, one.type])).toEqual([['field_501', 'Severity', 'choice'], ['field_502', 'Customer', 'text'], ['field_503', 'Points', 'decimal'], ['field_504', 'Due', 'date'], ['field_505', 'Regions', 'choices']])
    expect(found.found.fields[0].choices.map((one: any) => one.value)).toEqual(['Low', 'High', 'Critical'])
  })
})
