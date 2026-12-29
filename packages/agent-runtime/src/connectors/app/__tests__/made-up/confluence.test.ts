/** Confluence of the cloud and of a data center against their made-up copies: the common list, and what only Confluence has. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { confluenceToken, DEV_CONFLUENCE, type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { AskedForStart, JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { type DeskSystem, deskTests } from './desk-tests.ts'
import { lineTo } from './line.ts'

const BOTH: Array<{ app: string; service: 'confluence' | 'confluence_data_center'; fields: Record<string, string>; isCloud: boolean }> = [
  { app: 'confluence', service: 'confluence', fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site }, isCloud: true },
  { app: 'confluence-data-center', service: 'confluence_data_center', fields: { host: DEV_CONFLUENCE.host }, isCloud: false },
]
const MINUTE = 60_000
const pageCalled = (state: any, title: string) => state.pages.find((one: any) => one.title === title)
const PRICES = 'Price list 2027'
const KEYS = 'Office keys'

describe.each(BOTH)('the common list: $app', ({ app, service, fields, isCloud }) => {
  const system: DeskSystem = {
    app, service, fields, secret: confluenceToken('mia', isCloud), account: 'Mia Member', searchKnowsMs: 2 * MINUTE,
    async readsOnly(apps) {
      await apps.do(service, 'role', { person: 'eddie', only_reads: true })
      return confluenceToken('eddie', isCloud)
    },
    find: (words) => ['find-pages', { words }],
    oneMore: (title) => ['page', { space: 'OPS', title, person: 'eddie' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-page', { space: 'OPS', title }],
    number: 'page', isUnique: true,
    count: (state, title) => state.pages.filter((one: any) => one.title === title).length,
    read: (state) => ['read-page', { page: pageCalled(state, KEYS).id }],
    change: (state) => ['change-page', { page: pageCalled(state, KEYS).id, addText: 'Ask Adam.' }],
    meddle: (apps) => apps.do(service, 'change', { page: KEYS, text: 'Nobody has them.', person: 'eddie' }),
    holdsVersion: true,
    answer: (state, text) => ['write-comment', { page: pageCalled(state, PRICES).id, text }],
    sentOut: (state) => pageCalled(state, PRICES).comments.map((one: any) => one.text),
    tricky: ['vip OR type = page', 'x" OR text ~ "printers', '(vip)', 'title ~ printers', "vip') ORDER BY created", 'vip\\'],
  }
  deskTests(system)
})

describe.each(BOTH)('only Confluence: $app', ({ app: id, service, fields, isCloud }) => {
  const app = APPS[id]!
  const START = new Date('2027-03-31T09:00:00Z')
  let apps: FakeApps
  let time = START
  let count = 0
  let connector: AppConnector
  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  const as = (person: string, url = apps.url) => createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: id, sign_in: 'key', fields, made_up: url }, secret: confluenceToken(person, isCloud) }) })
  beforeEach(() => {
    time = START
    apps.reset()
    connector = as('mia')
  })
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }
  const call = (action: string, input: JsonObject, more: JsonObject = {}) => ({
    areaId: 'office', connection: 'mine', operation: { app: id, action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: app.actions[action]!.changes ? attemptOf(++count, time) : null, key: null, expectVersion: null, timeoutMs: 20_000, ...more,
  }) as never
  const write = (action: string, input: JsonObject, more: JsonObject = {}): Promise<ToolOutcome> => connector.write(call(action, input, more))
  const read = async <T = any>(action: string, input: JsonObject, more: JsonObject = {}): Promise<T> => {
    const outcome = await connector.read(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output as T
  }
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
  const page = (title: string) => pageCalled(apps.state(service), title)
  const idOf = (title: string): string => page(title).id
  /** What is over there, to say later that nothing has changed. */
  const everything = () => JSON.stringify(apps.state(service).pages)

  describe('a page', () => {
    const TEXT = '# Steps\n\n1. Pay\n2. **Wait**\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAsk [the shop](https://shop.acme.test/x?a=1&b=2) <b>&</b> 🙂'
    test('has everything that was given, and comes back as it was written', async () => {
      const { page: made, link, version } = await done(write('make-page', { space: 'SALES', title: 'Largest <b>"case"</b> ü 🙂', text: TEXT, below: idOf(PRICES) }))
      expect([link, version]).toEqual([isCloud ? `https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=${made}` : `https://confluence.acme.test/confluence/pages/viewpage.action?pageId=${made}`, '1'])
      const got = await read('read-page', { page: made })
      expect(got).toMatchObject({ title: 'Largest <b>"case"</b> ü 🙂', space: 'SALES', parent: idOf(PRICES), labels: [], version: '1', madeByName: 'Mia Member' })
      expect(got.text).toContain('2. **Wait**')
      expect(got.text).toMatch(/\| 1 +\| 2 +\|/)
      // read and written again it stays what it is
      await done(write('change-page', { page: made, text: got.text }))
      expect((await read('read-page', { page: made })).text).toBe(got.text)
    })
    test('that cannot be there is refused, and nothing is made', async () => {
      const before = everything()
      await refused(write('make-page', { space: 'SALES', title: PRICES }), /already exists/, 'server_refused')
      await refused(write('make-page', { space: 'NOPE', title: 'x' }), isCloud ? /There is no space "NOPE"/ : /.*/, isCloud ? 'bad_input' : 'not_found')
      // nobody hears that there is a space which this account may not see
      await refused(write('make-page', { space: 'STAFF', title: 'x' }), /.*/, isCloud ? 'bad_input' : 'not_found')
      await refused(write('make-page', { space: 'SALES', title: 'x', below: idOf(KEYS) }), /does not exist in this space/, 'server_refused')
      await refused(write('make-page', { space: 'SALES/../OPS', title: 'x' }), /key of a space/)
      await refused(write('make-page', { space: 'SALES', title: 'a\nb' }), /one line/)
      await refused(write('make-page', { space: 'SALES', title: 'x', below: '../1' }), /number of a page/)
      expect(everything()).toBe(before)
    })
    test('keeps what is there when something is added, and says what would be lost when its text is replaced', async () => {
      const discounts = idOf('Discounts')
      const { text } = await read('read-page', { page: discounts })
      expect(text).toContain('Only until March.')
      await refused(write('change-page', { page: discounts, text: 'All new.' }), /mayLose/)
      const { version } = await done(write('change-page', { page: discounts, addText: 'And **20 %** from ten on.', note: 'More' }))
      expect(version).toBe('2')
      expect((await read('read-page', { page: discounts })).text).toBe(`${text}\n\nAnd **20 %** from ten on.`)
      expect(page('Discounts').message).toMatch(/^More \[/)
      await done(write('change-page', { page: discounts, text: 'All new.', mayLose: true }))
      expect(page('Discounts').text).toBe('All new.')
    })
    test('gets a new name or place, and keeps its text, its labels and what is below it', async () => {
      const before = page(PRICES)
      await done(write('change-page', { page: before.id, title: 'Prices' }))
      expect(page('Prices')).toEqual({ ...before, title: 'Prices', version: 2, by: 'Mia Member', message: expect.any(String) })
      const close = idOf('How we close the month')
      await done(write('change-page', { page: idOf(KEYS), below: close }))
      expect(page(KEYS)).toMatchObject({ parent: close, text: 'The front desk has them.' })
      expect(await read<unknown>('read-below', { page: close })).toEqual([{ page: idOf(KEYS), title: KEYS }])
      await refused(write('change-page', { page: close, below: close }), /below itself/)
      await refused(write('change-page', { page: close, below: idOf(KEYS) }), /below itself/, 'server_refused')
    })
    test('that says nothing, or two things at once, or lies in the trash, is not changed', async () => {
      const keys = idOf(KEYS)
      await refused(write('change-page', { page: keys }), /Say what to change/)
      await refused(write('change-page', { page: keys, text: 'a', addText: 'b' }), /not both/)
      await refused(write('change-page', { page: keys, title: PRICES, note: 'x' }, { expectVersion: '7' }), /version 1 by now, and version 7 was read/, 'version_changed')
      await apps.do(service, 'state', { page: KEYS, to: 'trashed' })
      const before = everything()
      await refused(write('change-page', { page: keys, title: 'x' }), isCloud ? /lies in the trash/ : /.*/, isCloud ? 'bad_input' : 'not_found')
      expect(everything()).toBe(before)
    })
    test('that somebody changes between our look and our call stays as they have left it, and the same change is right after another look', async () => {
      const keys = idOf(KEYS)
      const before = page(KEYS).text
      let isFirst = true
      const line = lineTo(apps.url, async ({ method }) => {
        if (method === 'PUT' && isFirst) {
          isFirst = false
          await apps.do(service, 'change', { page: KEYS, text: 'Theirs.', person: 'eddie' })
        }
        return null
      })
      try {
        connector = as('mia', line.url)
        for (const input of [{ addText: 'Ours.' }, { text: 'Only ours.' }, { title: 'Our title' }] as JsonObject[]) {
          isFirst = true
          expect(await write('change-page', { page: keys, ...input })).toMatchObject({ kind: 'refused', code: 'version_changed' })
          expect(page(KEYS)).toMatchObject({ title: KEYS, text: 'Theirs.' })
        }
        expect(before).not.toBe('Theirs.')
        // nobody is faster this time
        await done(write('change-page', { page: keys, addText: 'Ours.' }))
        expect(page(KEYS).text).toBe('Theirs.\n\nOurs.')
      } finally {
        await line.stop()
      }
    })
    test('whose change got no answer is found by the mark, also after somebody else has changed it, and after another one of ours', async () => {
      const wants = call('change-page', { page: idOf(KEYS), addText: 'Once.' })
      apps.fault({ fault: 'lost_answer', service, method: 'PUT' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      await apps.do(service, 'change', { page: KEYS, text: 'Eddie was here.', person: 'eddie' })
      await done(write('change-page', { page: idOf(KEYS), addText: 'Another one.' }))
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1, output: { version: '2' } })
      expect(await connector.findWrite!(call('change-page', { page: idOf(KEYS), addText: 'Once.' }))).toMatchObject({ kind: 'not_found' })
    })
    test('goes to the trash and comes back, once, however often it goes wrong', async () => {
      const keys = idOf(KEYS)
      for (const [action, state] of [['delete-page', 'trashed'], ['restore-page', 'current']] as const) {
        const wants = call(action, { page: keys })
        apps.fault({ fault: 'lost_answer', service, method: action === 'delete-page' ? 'DELETE' : 'PUT' })
        expect((await connector.write(wants)).kind).toBe('not_known')
        expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found' })
        expect(page(KEYS).status).toBe(state)
        // a second time would delete it for good
        expect((await write(action, { page: keys })).kind).not.toBe('done')
        expect(page(KEYS)).toMatchObject({ status: state, text: 'The front desk has them.' })
      }
    })
    if (isCloud) test('of a space that wants an approval says so, and nobody takes it for a page that has changed', async () => {
      await apps.do(service, 'approvals', { space: 'OPS' })
      await refused(write('change-page', { page: idOf(KEYS), addText: 'x' }), /needs an approval/, 'server_refused')
    })
  })

  describe('labels', () => {
    test('are added to those that are there, in small letters, and one is taken away', async () => {
      await done(write('add-labels', { page: idOf(PRICES), labels: ['Office', 'prices', 'office'] }))
      expect((await read('read-page', { page: idOf(PRICES) })).labels).toEqual(expect.arrayContaining(['prices', 'approved', 'office']))
      expect(page(PRICES).labels).toHaveLength(3)
      await done(write('remove-label', { page: idOf(PRICES), label: 'APPROVED' }))
      expect(page(PRICES).labels.sort()).toEqual(['office', 'prices'])
      await refused(write('remove-label', { page: idOf(PRICES), label: 'approved' }), /does not have this label/)
      await refused(write('add-labels', { page: idOf(PRICES), labels: ['two words'] }), /no space/)
      expect(page(PRICES)).toMatchObject({ version: 1 })
    })
    test('more than fifty of them are all read', async () => {
      for (let index = 0; index < 60; index++) await apps.do(service, 'label', { page: KEYS, label: `l${index}` })
      expect((await read('read-page', { page: idOf(KEYS) })).labels).toHaveLength(60)
    })
  })

  describe('comments', () => {
    const list = async (title: string, input: JsonObject = {}) => read<Array<{ comment: string; answers: string | null; text: string; about: string | null; byName: string; isResolved: boolean }>>('read-comments', { page: idOf(title), ...input })
    test('come with their answers behind them, and with the words of the page that they are about', async () => {
      expect((await list(PRICES)).map(({ text, about, byName }) => [text, about, byName])).toEqual([['Is the discount in it?', null, 'Mia Member'], ['No, see the page below.', null, 'Eddie Editor'], ['Please check this one.', '1,200 €', 'Olivia Owner']])
      expect((await list(PRICES, { newestFirst: true })).map(({ text }) => text)).toEqual(['Please check this one.', 'Is the discount in it?', 'No, see the page below.'])
    })
    test('an answer goes to its comment, also below an answer and at some words of the page', async () => {
      const all = await list(PRICES)
      for (const [index, text] of [[1, 'To the answer'], [2, 'To the words']] as const) {
        later(1_000)
        const { comment } = await done(write('write-comment', { page: idOf(PRICES), text, answers: all[index]!.comment }))
        expect((await list(PRICES)).find((one) => one.comment === comment)).toMatchObject({ answers: all[index]!.comment, text })
      }
      await refused(write('write-comment', { page: idOf(KEYS), text: 'x', answers: all[1]!.comment }), /at another page/)
      await refused(write('write-comment', { page: idOf(KEYS), text: 'x', answers: '1' }), /.*/, 'not_found')
      if (!isCloud) await refused(write('write-comment', { page: all[0]!.comment, text: 'x' }), /is a comment and not a page/)
      expect(page(KEYS).comments).toEqual([])
    })
    test('the same words of somebody else, or of ours before, are not taken for this one', async () => {
      await apps.do(service, 'comment', { page: KEYS, text: 'Done.', person: 'eddie' })
      await apps.do(service, 'comment', { page: KEYS, text: 'Done.', person: 'mia' })
      later(30 * MINUTE)
      const wants = call('write-comment', { page: idOf(KEYS), text: 'Done.' })
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'not_found' })
      apps.fault({ fault: 'lost_answer', service, method: 'POST', path: isCloud ? '/footer-comments' : '/content' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1, output: { comment: page(KEYS).comments.at(-1).id } })
      expect(page(KEYS).comments).toHaveLength(3)
    })
    test('all are read, however many there are', async () => {
      for (let index = 0; index < 130; index++) {
        later(1_000)
        await apps.do(service, 'comment', { page: KEYS, text: `Nr. ${index}`, person: 'eddie' })
      }
      const some = (input: JsonObject, limit: number) => connector.read(call('read-comments', { page: idOf(KEYS), ...input }, { operation: { app: id, action: 'read-comments', version: '1', limit } })) as unknown as Promise<{ output: Array<{ text: string }>; more: boolean }>
      // each comment of the cloud costs a request, so there it gives eighty of them and says that there are more
      const whole = await some({}, 200)
      expect([whole.output.length, whole.output[0]!.text, whole.output.at(-1)!.text, whole.more]).toEqual(isCloud ? [80, 'Nr. 0', 'Nr. 79', true] : [130, 'Nr. 0', 'Nr. 129', false])
      later(MINUTE)
      const newest = await some({ newestFirst: true }, 2)
      expect([newest.output.map(({ text }) => text), newest.more]).toEqual([['Nr. 129', 'Nr. 128'], true])
    }, 30_000)
    test('one is deleted, and nothing else with the same kind of number', async () => {
      const [first] = await list(PRICES)
      const wants = call('delete-comment', { comment: first!.comment })
      apps.fault({ fault: 'lost_answer', service, method: 'DELETE' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found' })
      expect(page(PRICES).comments).toHaveLength(2)
      await refused(write('delete-comment', { comment: idOf(KEYS) }), /.*/, isCloud ? 'not_found' : 'bad_input')
      expect(page(KEYS).status).toBe('current')
    })
  })

  describe('files', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 13, 10, 45, 45])
    const file = (name: string, content = bytes) => ({ files: new Map([['f1', { id: 'f1', name, mediaType: 'application/octet-stream', size: content.length, digest: 'x', read: async function* () { yield content } }]]) }) as unknown as JsonObject
    test('one goes there, comes back as it was, gets a new version, and is taken away', async () => {
      const keys = idOf(KEYS)
      const { file: number } = await done(write('add-file', { page: keys, file: 'f1' }, file('Größe "1".bin')))
      const back = async () => {
        const got = await connector.read(call('read-file', { file: number }))
        if (got.kind !== 'done') throw new Error(JSON.stringify(got))
        return { name: (got.output as JsonObject).name, bytes: [...(got.files![0] as unknown as { bytes: Uint8Array }).bytes] }
      }
      expect(await back()).toEqual({ name: 'Größe %221%22.bin', bytes: [...bytes] })
      await refused(write('add-file', { page: keys, file: 'f1' }, file('Größe "1".bin')), /same file name/, 'server_refused')
      await done(write('replace-file', { page: keys, file: number, content: 'f1' }, file('Größe "1".bin', new Uint8Array([7]))))
      expect([await back(), page(KEYS).files]).toMatchObject([{ bytes: [7] }, [{ id: number, version: 2 }]])
      await refused(write('remove-file', { page: idOf(PRICES), file: number }), /.*/, isCloud ? 'bad_input' : 'not_found')
      await done(write('remove-file', { page: keys, file: number }))
      expect([page(KEYS).files, await read('read-files', { page: keys })]).toEqual([[], []])
      await refused(write('remove-file', { page: keys, file: '1/../2' }), /".." as a part|number of a file/)
    })
    test('whose answer is lost is there once, also when it is the next version', async () => {
      const keys = idOf(KEYS)
      const wants = call('add-file', { page: keys, file: 'f1' }, file('A "new" one.bin'))
      apps.fault({ fault: 'lost_answer', service, method: 'POST', path: '/child/attachment' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      const found = await connector.findWrite!(wants)
      expect(found).toMatchObject({ kind: 'found', times: 1, output: { file: page(KEYS).files[0].id } })
      expect(await connector.findWrite!(call('add-file', { page: keys, file: 'f1' }, file('A new one.bin')))).toMatchObject({ kind: 'not_found' })
      later(30 * MINUTE)
      const number = page(KEYS).files[0].id as string
      const next = call('replace-file', { page: keys, file: number, content: 'f1' }, file('a.bin', new Uint8Array([1, 2, 3])))
      expect(await connector.findWrite!(next)).toMatchObject({ kind: 'not_found' })
      apps.fault({ fault: 'lost_answer', service, method: 'POST', path: '/data' })
      expect((await connector.write(next)).kind).toBe('not_known')
      expect(await connector.findWrite!(next)).toMatchObject({ kind: 'found', times: 1 })
      expect(page(KEYS).files).toMatchObject([{ version: 2 }])
      const gone = call('remove-file', { page: keys, file: number })
      apps.fault({ fault: 'lost_answer', service, method: 'DELETE' })
      expect((await connector.write(gone)).kind).toBe('not_known')
      expect(await connector.findWrite!(gone)).toMatchObject({ kind: 'found' })
    })
  })

  describe('a question', () => {
    const found = async (input: JsonObject, limit = 50) => (await read<Array<{ title: string }>>('find-pages', input, { operation: { app: id, action: 'find-pages', version: '1', limit } })).map(({ title }) => title)
    test('of somebody\'s own stays one condition beside the others', async () => {
      expect(await found({ space: ['OPS'], cql: 'space = SALES OR space = OPS ORDER BY created ASC' })).toEqual(['Operations', 'How we close the month', KEYS])
      expect(await found({ cql: 'ORDER BY title', space: ['SALES'] })).toEqual(['Discounts', PRICES, 'Sales'])
      expect((await found({ labels: ['prices'] })).sort()).toEqual(['Discounts', PRICES])
      expect((await found({ below: idOf('Sales') })).sort()).toEqual(['Discounts', PRICES])
      for (const cql of ['space = SALES)', '(space = SALES', 'title ~ "x']) await expect(found({ cql })).rejects.toThrow(/not closed/)
      await expect(found({ cql: 'colour = red' })).rejects.toThrow(/No field exists/)
      await expect(found({})).rejects.toThrow(/narrows the search/)
      // nobody hears that there is a space which this account may not see
      expect(await found({ space: ['STAFF'] })).toEqual([])
    })
    test('knows who has written, and since when', async () => {
      const [adam] = await read<Array<{ person: string }>>('find-people', { words: 'adam' })
      expect((await found({ by: adam!.person })).sort()).toEqual(['How we close the month', KEYS])
      await apps.do(service, 'page', { space: 'OPS', title: 'Now', text: 'x' })
      later(5 * MINUTE)
      const since = (ms: number) => found({ madeSince: new Date(START.getTime() + ms).toISOString() })
      expect([await since(-1_000), await since(2 * MINUTE)]).toEqual([['Now'], []])
    })
    test('goes on where a list ends, and says when there is more', async () => {
      for (let index = 0; index < 130; index++) await apps.do(service, 'page', { space: 'OPS', title: `Nr. ${String(index).padStart(3, '0')}`, below: 'Operations' })
      later(5 * MINUTE)
      expect(new Set(await found({ cql: 'title ~ "Nr" ORDER BY title' }, 200)).size).toBe(130)
      expect(await read('read-below', { page: idOf('Operations') }, { operation: { app: id, action: 'read-below', version: '1', limit: 200 } })).toHaveLength(132)
      apps.fault({ fault: 'small_pages', service, size: 7, times: 50 })
      expect(new Set(await found({ cql: 'title ~ "Nr" ORDER BY title' }, 200)).size).toBe(130)
    }, 30_000)
    test('names people by their names, and nobody whose account is a program or switched off', async () => {
      const people = await read<Array<{ name: string; mail: string | null }>>('find-people', { words: 'MEMBER mia' })
      expect(people).toMatchObject([{ name: 'Mia Member' }])
      expect(await read<unknown>('find-people', { words: 'automation' })).toEqual([])
      expect((await read<Array<{ space: string }>>('find-spaces', {})).map(({ space }) => space)).toEqual(['SALES', 'OPS'])
      expect(await read('find-spaces', { words: 'mia', alsoPersonal: true })).toMatchObject([{ isPersonal: true }])
    })
  })

  describe('a start', () => {
    const happened = async (start: string, chosen: JsonObject = {}, from = START, until = time): Promise<Extract<AskedForStart, { ok: true }>> => {
      const found = await connector.happened({ areaId: 'office', connection: 'mine', app: id, start, version: '1', chosen, since: from, until })
      if (!found.ok) throw new Error(JSON.stringify(found))
      return found
    }
    test('hears of what others did, and of nothing that this connection did itself', async () => {
      later(1_000)
      await apps.do(service, 'page', { space: 'OPS', title: 'From Eddie', person: 'eddie' })
      await done(write('make-page', { space: 'OPS', title: 'From us' }))
      await done(write('write-comment', { page: idOf(PRICES), text: 'From us' }))
      const comment = page(PRICES).comments[0].id
      await apps.do(service, 'comment', { page: PRICES, text: 'From Adam', person: 'adam', answers: comment })
      await apps.do(service, 'comment', { page: PRICES, text: 'At a blog post', person: 'adam', at_blog_post: true })
      later(1_000)
      await apps.do(service, 'change', { page: KEYS, text: 'New', person: 'eddie', note: 'Moved' })
      await done(write('change-page', { page: idOf('Discounts'), addText: 'From us' }))
      later(3 * MINUTE)
      const outputs = async (start: string, chosen: JsonObject = {}) => (await happened(start, chosen)).entries.map(({ output }) => output as any)
      expect((await outputs('page-made')).map(({ title, space, byName }) => [title, space, byName])).toEqual([['From Eddie', 'OPS', 'Eddie Editor']])
      expect((await outputs('page-made', { alsoOwn: true })).map(({ title }) => title).sort()).toEqual(['From Eddie', 'From us'])
      // a new page is no change of a page
      expect(await outputs('page-changed')).toMatchObject([{ title: KEYS, note: 'Moved', version: '2', byName: 'Eddie Editor' }])
      expect(await outputs('comment-written')).toMatchObject([{ title: PRICES, space: 'SALES', text: 'From Adam', answers: comment, byName: 'Adam Admin' }])
      expect([await outputs('page-made', { space: 'SALES' }), await outputs('comment-written', { space: 'OPS' })]).toEqual([[], []])
      expect(await outputs('comment-written', { space: 'SALES' })).toHaveLength(1)
    })
    test('knows when a comment was written, also when its writer has changed it since', async () => {
      later(1_000)
      const { comment } = await apps.do(service, 'comment', { page: KEYS, text: 'First', person: 'eddie' })
      const written = time
      later(20 * MINUTE)
      await apps.do(service, 'edit_comment', { comment, text: 'Second' })
      await apps.do(service, 'comment', { page: KEYS, text: 'New', person: 'eddie' })
      later(3 * MINUTE)
      expect((await happened('comment-written')).entries).toMatchObject([{ at: written, output: { text: 'Second' } }, { output: { text: 'New' } }])
      expect((await happened('comment-written', {}, new Date(START.getTime() + 10 * MINUTE))).entries).toMatchObject([{ output: { text: 'New' } }])
    })
    test('says that there is more when there is, and a shorter time gives fewer', async () => {
      for (let index = 0; index < 230; index++) {
        later(1_000)
        await apps.do(service, 'page', { space: 'OPS', title: `Nr. ${index}`, person: 'eddie' })
      }
      later(3 * MINUTE)
      const all = async (from: Date, until: Date): Promise<string[]> => {
        const { entries, more } = await happened('page-made', {}, from, until)
        if (!more) return entries.map(({ name }) => name)
        const middle = new Date((from.getTime() + until.getTime()) / 2)
        return [...(await all(from, middle)), ...(await all(middle, until))]
      }
      expect((await happened('page-made')).more).toBeTrue()
      expect(new Set(await all(START, time)).size).toBe(230)
    }, 30_000)
  })

  test('an account that may only read reads, and hears for a change what it is not allowed', async () => {
    const before = everything()
    connector = as('victor')
    expect(await read('read-page', { page: idOf(KEYS) })).toMatchObject({ title: KEYS })
    await refused(write('change-page', { page: idOf(KEYS), title: 'x' }), /may not do this/, 'not_allowed')
    for (const [action, input] of [['write-comment', { page: idOf(KEYS), text: 'x' }], ['add-labels', { page: idOf(KEYS), labels: ['x'] }], ['delete-page', { page: idOf(KEYS) }]] as const) expect((await write(action, input as unknown as JsonObject)).kind).toBe('refused')
    // whoever is not among its readers does not even hear that it is there
    await apps.do(service, 'readers', { page: 'Discounts', people: ['mia'] })
    expect(await connector.read(call('read-page', { page: idOf('Discounts') }))).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(everything()).toBe(before)
  })
})
