/** Jira of the cloud and Jira of a data center against their made-up copies: the common list for customers and tickets, and what only Jira has. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { attemptOf } from '@nexgile/agent-connectors/testing'
import { withOwn } from '@nexgile/agent-spec/apps'
import { APPS } from '@nexgile/agent-connectors/all'
import { DEV_JIRA, type FakeApps, JIRA_FIELDS as FIELD, jiraToken, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import type { AskedForStart, Json, JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'
import { type DeskSystem, deskTests } from './desk-tests.ts'

const BOTH: Array<{ app: string; service: 'jira' | 'jira_data_center'; fields: Record<string, string>; isCloud: boolean }> = [
  { app: 'jira', service: 'jira', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, isCloud: true },
  { app: 'jira-data-center', service: 'jira_data_center', fields: { host: DEV_JIRA.host }, isCloud: false },
]
const MINUTE = 60_000

describe.each(BOTH)('the common list: $app', ({ app, service, fields, isCloud }) => {
  const system: DeskSystem = {
    app, service, fields, secret: jiraToken('mia', isCloud), account: 'Mia Member', searchKnowsMs: 2 * MINUTE,
    // the marks of the cloud are read behind the last key that the search knows, and a data center has one search for all of its machines
    ...(!isCloud && { missingKnownMs: 2 * MINUTE, isFoundAtOnce: true as const }),
    async readsOnly(apps) {
      await apps.do(service, 'role', { person: 'eddie', only_reads: true })
      return jiraToken('eddie', isCloud)
    },
    find: (words) => ['find-issues', { words }],
    oneMore: (title) => ['issue', { project: 'PAY', title, person: 'eddie' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-issue', { project: 'PAY', kind: 'Task', title }],
    number: 'issue',
    count: (state, title) => state.issues.filter((one: any) => one.title === title).length,
    read: () => ['read-issue', { issue: 'PAY-2' }],
    change: () => ['change-issue', { issue: 'PAY-2', priority: 'Low', more: { [FIELD.severity]: 'Critical' } }],
    meddle: (apps) => apps.do(service, 'change', { issue: 'PAY-2', priority: 'Highest', person: 'eddie' }),
    holdsVersion: true,
    answer: (_, text) => ['write-comment', { issue: 'HELP-1', text }],
    note: { write: (_, text) => ['write-note', { issue: 'HELP-1', text }], all: (state) => state.issues.flatMap((one: any) => one.comments.filter((comment: any) => comment.is_internal).map((comment: any) => comment.text)) },
    sentOut: (state) => state.mails.map((one: any) => one.text),
    own: {
      group: 'more',
      fields: { [FIELD.severity]: { type: 'string', nullable: true }, [FIELD.customer]: { type: 'string', nullable: true }, [FIELD.machine]: { type: 'string', nullable: true }, [FIELD.points]: { type: 'integer', nullable: true }, [FIELD.regions]: { type: 'array', items: { type: 'string' } } },
      values: { [FIELD.severity]: 'High', [FIELD.customer]: 'Kunde GmbH', [FIELD.machine]: 'Printer / Laser', [FIELD.points]: null, [FIELD.regions]: ['Nord', 'West'] },
    },
    tricky: ['vip OR project = PAY', 'x" OR text ~ "payment', '(vip)', 'summary ~ payment', "vip') ORDER BY key", 'vip\\'],
  }
  deskTests(system)
})

describe.each(BOTH)('only Jira: $app', ({ app: id, service, fields, isCloud }) => {
  const app = APPS[id]!
  const START = new Date('2027-03-31T09:00:00Z')
  let apps: FakeApps
  let time = START
  let count = 0
  let connector: AppConnector
  const at = (made_up: string, person = 'mia', settings: JsonObject = {}) => createAppConnector({ now: () => time, connectionOf: async () => ({ settings: { app: id, sign_in: 'key', fields, made_up, ...settings }, secret: jiraToken(person, isCloud) }) })
  beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
  afterAll(() => apps.stop())
  beforeEach(() => {
    time = START
    apps.reset()
    connector = at(apps.url)
  })
  const later = (ms: number) => { time = new Date(time.getTime() + ms) }
  const call = (action: string, input: JsonObject, more: JsonObject = {}) => ({ areaId: 'office', connection: 'mine', operation: { app: id, action, version: '1' }, input, outputSchema: null, forPerson: null, attemptId: app.actions[action]!.changes ? attemptOf(++count, time) : null, key: null, expectVersion: null, timeoutMs: 20_000, ...more })
  const write = (action: string, input: JsonObject, more: JsonObject = {}): Promise<ToolOutcome> => connector.write(call(action, input, more))
  const read = async <T = any>(action: string, input: JsonObject, more: JsonObject = {}): Promise<T> => {
    const outcome = await connector.read(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output as T
  }
  const done = async (outcome: Promise<ToolOutcome>): Promise<JsonObject> => {
    const found = await outcome
    if (found.kind !== 'done') throw new Error(JSON.stringify(found))
    return found.output as JsonObject
  }
  const issue = (key: string) => apps.state(service).issues.find((one: any) => one.key === key)
  const changes = () => apps.state(service).changes as Array<{ key: string; what: string }>
  const refused = async (outcome: Promise<ToolOutcome>, words: string | RegExp, code = 'bad_input') => {
    const found = await outcome
    expect(found).toMatchObject({ code })
    expect((found as { message: string }).message).toMatch(words)
    expect(found.kind).toMatch(/^(refused|not_sent)$/)
  }
  const mia = async () => (await read<Array<{ person: string }>>('find-people', { words: 'member@acme.test' }))[0]!.person

  describe('a new issue', () => {
    test('has everything that was given, in the words that people see there', async () => {
      const more = { [FIELD.severity]: 'Critical', [FIELD.customer]: 'Kunde "GmbH"', [FIELD.machine]: 'Printer / Ink', [FIELD.notes]: 'Read **this**\n\n- one\n- two', [FIELD.reviewer]: 'editor@acme.test', [FIELD.regions]: ['Süd', 'West'] }
      const { issue: key, link } = await done(write('make-issue', { project: 'PAY', kind: 'Bug', title: 'Largest <b>"case"</b> ü 🙂', text: '# Steps\n\n1. Pay\n2. **Wait**\n\n| a | b |\n| --- | --- |\n| 1 | 2 |', priority: 'High', labels: ['shop', 'EU'], components: ['Invoices', 'Checkout'], assignee: 'member@acme.test', parent: 'PAY-1', due: '2027-04-15', more }))
      expect(link).toBe(isCloud ? `https://acme.atlassian.net/browse/${String(key)}` : `https://jira.acme.test/jira/browse/${String(key)}`)
      const own = withOwn(app.actions['read-issue']!.output, 'more', { [FIELD.severity]: { type: 'string', nullable: true }, [FIELD.customer]: { type: 'string', nullable: true }, [FIELD.machine]: { type: 'string', nullable: true }, [FIELD.notes]: { type: 'string', nullable: true }, [FIELD.reviewer]: { type: 'string', nullable: true }, [FIELD.regions]: { type: 'array', items: { type: 'string' } } } as never)
      const got = await read('read-issue', { issue: key! }, { outputSchema: own as unknown as JsonObject })
      expect(got.text).toMatch(/\| 1 +\| 2 +\|/)
      expect(got).toMatchObject({
        title: 'Largest <b>"case"</b> ü 🙂', kind: 'Bug', state: 'To Do', stage: 'open', priority: 'High', labels: ['shop', 'EU'], components: ['Invoices', 'Checkout'], assignee: await mia(), assigneeName: 'Mia Member', reporterName: 'Mia Member', parent: 'PAY-1', due: '2027-04-15',
        text: expect.stringContaining('**Wait**') as unknown as string, more: { ...more, [FIELD.reviewer]: expect.any(String) as unknown as string },
      })
    })
    test('that misses something is told what, and with which choices, before anything is made', async () => {
      const made = (input: JsonObject) => write('make-issue', { project: 'PAY', kind: 'Bug', title: 'x', ...input })
      await refused(write('make-issue', { project: 'HELP', kind: 'Incident', title: 'x' }), /needs "customfield_10057" \(Urgency\), one of "Today", "This week"/)
      await refused(made({ kind: 'Feature' }), /has no type "Feature"\. It has: "Epic", "Story", "Bug"/)
      await refused(made({ more: { [FIELD.severity]: 'Terrible' } }), new RegExp(`"${FIELD.severity}"`))
      await refused(made({ more: { severity: 'High' } }), new RegExp(`no field "severity".*Did you mean "${FIELD.severity}"`))
      await refused(made({ more: { [FIELD.points]: 3 } }), /no field/)
      await refused(made({ more: { priority: 'High' } }), /stands in "priority"/)
      await refused(made({ priority: 'Terrible' }), /"priority"/)
      await refused(made({ components: ['Nothing'] }), /"components"/)
      await refused(made({ labels: ['two words'] }), /no space/)
      await refused(made({ title: 'a\nb' }), /one line/)
      await refused(made({ assignee: 'nobody@acme.test' }), /knows nobody/)
      await refused(made({ parent: 'PAY' }), /key of an issue/)
      await refused(write('make-issue', { project: 'PAY', kind: 'Epic', title: 'x', parent: 'PAY-1' }), /stands below no other one/)
      await refused(made({ project: '../2/issue' }), /key of a project/)
      expect(changes()).toEqual([])
    })
    test('an epic of a data center has its name twice, and one of the cloud has it once', async () => {
      const { issue: key } = await done(write('make-issue', { project: 'PAY', kind: 'epic', title: 'All of it' }))
      expect(issue(String(key))).toMatchObject({ title: 'All of it', type: 'Epic' })
    })
    test('what a rule of the company refuses comes back in the words of the company', async () => {
      await apps.do(service, 'refuse', { field: 'summary', words: 'No issue without the number of the customer.' })
      await refused(write('make-issue', { project: 'PAY', kind: 'Task', title: 'x' }), 'No issue without the number of the customer.', 'server_refused')
    })
    test('one of many that were made at the same time is found again, although the search knows none of them', async () => {
      const wants = call('make-issue', { project: 'PAY', kind: 'Task', title: 'The same title' })
      for (let index = 0; index < 5; index++) await apps.do(service, 'issue', { project: 'PAY', title: 'The same title', person: 'mia' })
      apps.fault({ fault: 'lost_answer', service, method: 'POST', path: '/issue' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      for (let index = 0; index < 3; index++) await apps.do(service, 'issue', { project: 'PAY', title: 'The same title', person: 'mia' })
      later(isCloud ? 1_000 : 2 * MINUTE)
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1, output: { issue: 'PAY-10' } })
      expect(await connector.findWrite!(call('make-issue', { project: 'PAY', kind: 'Task', title: 'The same title' }))).toMatchObject({ kind: isCloud ? 'not_found' : 'not_known' })
    })
  })

  describe('a change', () => {
    test('touches only what is named', async () => {
      const before = issue('PAY-2')
      await done(write('change-issue', { issue: 'PAY-2', addLabels: ['known'], removeLabels: ['urgent', 'not-there'], assignee: null, due: null }))
      expect(issue('PAY-2')).toEqual({ ...before, labels: ['shop', 'known'], assignee: null, due: null })
      await done(write('change-issue', { issue: 'PAY-2', parent: null }))
      expect(issue('PAY-2').parent).toBeNull()
      await done(write('change-issue', { issue: 'PAY-2', parent: 'PAY-1', more: { [FIELD.regions]: null, [FIELD.machine]: 'Scanner' } }))
      expect(issue('PAY-2')).toMatchObject({ parent: 'PAY-1', fields: { [FIELD.machine]: { value: 'Scanner' } } })
      expect((await read('find-issues', { parent: 'PAY-1' }, {})).map((one: any) => one.issue).sort()).toEqual(['PAY-2', 'PAY-3'])
    })
    test('of a text keeps what is there, or says what would be lost', async () => {
      await done(write('change-issue', { issue: 'PAY-2', addText: '**Also** on the phone.' }))
      const { text } = await read('read-issue', { issue: 'PAY-2' })
      expect(text).toContain('The customer sees')
      expect(text).toEndWith('**Also** on the phone.')
      // the whole text, read and written again with one word more
      await done(write('change-issue', { issue: 'PAY-2', text: `${text}\n\nThe end.` }))
      expect((await read('read-issue', { issue: 'PAY-2' })).text).toBe(`${text}\n\nThe end.`)
      await done(write('change-issue', { issue: 'PAY-2', text: null }))
      expect((await read('read-issue', { issue: 'PAY-2' })).text).toBeNull()
      await done(write('change-issue', { issue: 'PAY-2', addText: 'From nothing.' }))
      expect((await read('read-issue', { issue: 'PAY-2' })).text).toBe('From nothing.')
    })
    test('that says nothing, or two things at once, is not sent', async () => {
      await refused(write('change-issue', { issue: 'PAY-2' }), /Say what to change/)
      await refused(write('change-issue', { issue: 'PAY-2', text: 'a', addText: 'b' }), /not both/)
      await refused(write('change-issue', { issue: 'PAY-2', labels: ['a'], addLabels: ['b'] }), /Not both/)
      await refused(write('change-issue', { issue: 'STAFF-1', title: 'x' }), /.*/, 'not_found')
      expect(changes()).toEqual([])
    })
    test('whose answer is lost is found by the mark, also after somebody else has changed it, and after another one of ours', async () => {
      const wants = call('change-issue', { issue: 'PAY-2', priority: 'Low' })
      apps.fault({ fault: 'lost_answer', service, method: 'PUT' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      await apps.do(service, 'change', { issue: 'PAY-2', priority: 'High', person: 'eddie' })
      await done(write('change-issue', { issue: 'PAY-2', title: 'Another one' }))
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1 })
      expect(await connector.findWrite!(call('change-issue', { issue: 'PAY-2', priority: 'Low' }))).toMatchObject({ kind: 'not_found' })
    })
  })

  describe('the ways between the states', () => {
    beforeEach(() => apps.do(service, 'workflow', { ways: [{ from: 'To Do', to: 'In Progress' }, { from: 'In Progress', to: 'Done', resolution: 'must' }, { from: 'In Progress', to: 'To Do', refuses: 'Only the head of the team brings it back.' }, { from: 'Done', to: 'To Do', needs: [{ id: FIELD.customer, name: 'Customer' }] }] }))
    test('are shown with what they need, and nothing else can be done', async () => {
      expect(await read('read-moves', { issue: 'PAY-2' })).toMatchObject([{ to: 'In Progress', stage: 'doing', needs: [] }])
      await refused(write('move-issue', { issue: 'PAY-2', to: 'Done' }), 'From the state "To Do", nobody can move this issue to "Done". It can go to: "In Progress".')
      await done(write('move-issue', { issue: 'PAY-2', to: 'in progress' }))
      await refused(write('move-issue', { issue: 'PAY-2', to: 'In Progress' }), 'is in the state "In Progress" already')
      await refused(write('move-issue', { issue: 'PAY-2', to: 'Done' }), /needs "resolution".*"Done", "Won't Do"/)
      await refused(write('move-issue', { issue: 'PAY-2', to: 'To Do' }), 'Only the head of the team brings it back.', 'server_refused')
      await done(write('move-issue', { issue: 'PAY-2', to: 'Done', resolution: 'Duplicate' }))
      expect(issue('PAY-2')).toMatchObject({ status: 'Done', resolution: 'Duplicate' })
      expect(await read('read-moves', { issue: 'PAY-2' })).toMatchObject([{ to: 'To Do', needs: [{ field: FIELD.customer, title: 'Customer' }] }])
      await refused(write('move-issue', { issue: 'PAY-2', to: 'To Do' }), new RegExp(`needs "${FIELD.customer}" \\(Customer\\)`))
      await done(write('move-issue', { issue: 'PAY-2', to: 'To Do', more: { [FIELD.customer]: 'Kunde GmbH' } }))
      expect(issue('PAY-2').status).toBe('To Do')
    })
    test('a move with an old version is refused, and one whose answer is lost is not made twice', async () => {
      const outcome = await connector.read(call('read-issue', { issue: 'PAY-2' }))
      later(1_000)
      await apps.do(service, 'change', { issue: 'PAY-2', title: 'Changed', person: 'eddie' })
      await refused(write('move-issue', { issue: 'PAY-2', to: 'In Progress' }, { expectVersion: (outcome as { version: string }).version }), /has changed since/, 'version_changed')
      expect(changes()).toEqual([])
      const wants = call('move-issue', { issue: 'PAY-2', to: 'In Progress' })
      apps.fault({ fault: 'lost_answer', service, method: 'POST', path: '/transitions' })
      expect((await connector.write(wants)).kind).toBe('not_known')
      expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found', times: 1 })
      expect(changes().filter(({ what }) => what === 'move')).toHaveLength(1)
    })
  })

  describe('comments and files', () => {
    test('a note is refused where everybody would read it', async () => {
      await refused(write('write-note', { issue: 'PAY-2', text: 'She is annoyed.' }), /Only an issue of a service project/)
      expect(changes()).toEqual([])
    })
    test('all comments are read, however many there are, the oldest or the newest first', async () => {
      for (let index = 0; index < 130; index++) {
        later(1_000)
        await apps.do(service, 'comment', { issue: 'PAY-3', text: `Nr. ${index}`, person: 'eddie' })
      }
      const list = (input: JsonObject, limit: number) => connector.read({ ...call('read-comments', { issue: 'PAY-3', ...input }), operation: { app: id, action: 'read-comments', version: '1', limit } }) as unknown as Promise<{ output: Array<{ text: string }>; more: boolean }>
      const whole = await list({}, 200)
      expect([whole.output.length, whole.output[0]!.text, whole.output.at(-1)!.text, whole.more]).toEqual([130, 'Nr. 0', 'Nr. 129', false])
      const newest = await list({ newestFirst: true }, 2)
      expect([newest.output.map(({ text }) => text), newest.more]).toEqual([['Nr. 129', 'Nr. 128'], true])
    })
    test('a file goes there and comes back as it was, and what is taken away is gone', async () => {
      const bytes = new Uint8Array([0, 1, 2, 250, 13, 10, 45, 45])
      const file = { id: 'f1', name: 'Größe "1".bin', mediaType: 'application/octet-stream', size: bytes.length, digest: 'x', read: async function* () { yield bytes } }
      const { file: number } = await done(write('add-file', { issue: 'PAY-3', file: 'f1' }, { files: new Map([['f1', file]]) } as never))
      const got = await connector.read(call('read-file', { file: number! }))
      expect(got).toMatchObject({ kind: 'done', output: { name: 'Größe "1".bin' } })
      expect([...(got as { files: Array<{ bytes: Uint8Array }> }).files[0]!.bytes]).toEqual([...bytes])
      await done(write('remove-file', { file: number! }))
      expect(await connector.read(call('read-file', { file: number! }))).toMatchObject({ kind: 'refused', code: 'not_found' })
      await refused(write('remove-file', { file: '1/../2' }), /".." as a part/)
      await refused(write('remove-file', { file: '1/2' }), /.*/, 'not_found')
    })
    test('a deletion whose answer is lost is known by what is gone', async () => {
      const { comment } = await done(write('write-comment', { issue: 'PAY-2', text: 'Mine' }))
      for (const [action, input] of [['remove-comment', { issue: 'PAY-2', comment: comment! }], ['delete-issue', { issue: 'PAY-4' }]] as const) {
        const wants = call(action, input)
        apps.fault({ fault: 'lost_answer', service, method: 'DELETE' })
        expect((await connector.write(wants)).kind).toBe('not_known')
        expect(await connector.findWrite!(wants)).toMatchObject({ kind: 'found' })
      }
      expect(await connector.findWrite!(call('delete-issue', { issue: 'PAY-3' }))).toMatchObject({ kind: 'not_found' })
    })
  })

  describe('a question', () => {
    test('of somebody\'s own stays one condition beside the others', async () => {
      const found = async (input: JsonObject) => (await read('find-issues', input)).map((one: any) => one.issue)
      expect(await found({ project: ['HELP'], jql: 'project = PAY OR project = HELP ORDER BY created ASC' })).toEqual(['HELP-1', 'HELP-2'])
      expect(await found({ jql: 'ORDER BY created', project: ['PAY'] })).toHaveLength(4)
      expect(await found({ stage: 'done' })).toEqual(['PAY-4'])
      expect(await found({ project: ['PAY', 'HELP'], assignee: 'member@acme.test', stage: 'open' })).toEqual(expect.arrayContaining(['PAY-2', 'HELP-1']))
      for (const jql of ['project = PAY)', '(project = PAY', 'summary ~ "x']) await expect(found({ jql })).rejects.toThrow(/not closed/)
      await expect(found({})).rejects.toThrow(/narrows the search/)
      // nobody hears that there is a project which this account may not see
      await expect(found({ project: ['STAFF'] })).rejects.toThrow(/does not exist for the field 'project'/)
    })
    test('knows the time to the minute, whatever the time zone of the account is', async () => {
      // the account of Mia is in Berlin
      const { issue: key } = await apps.do(service, 'issue', { project: 'PAY', title: 'Now' })
      later(5 * MINUTE)
      const since = async (ms: number) => (await read('find-issues', { madeSince: new Date(START.getTime() + ms).toISOString() })).map((one: any) => one.issue as string)
      expect(await since(-1_000)).toEqual([String(key)])
      expect((await since(1_000)).length).toBe(0)
    })
  })

  describe('a start', () => {
    const happened = async (start: string, chosen: JsonObject = {}, from = START, more: JsonObject = {}): Promise<Extract<AskedForStart, { ok: true }>> => {
      const found = await connector.happened({ areaId: 'office', connection: 'mine', app: id, start, version: '1', chosen, since: from, until: time, limit: 100, only: null, forPerson: null, ...more } as never)
      if (!found.ok) throw new Error(JSON.stringify(found))
      return found
    }
    const wait = () => later(3 * MINUTE)
    test('hears of what others did, and of nothing that this connection did itself', async () => {
      await apps.do(service, 'issue', { project: 'PAY', kind: 'Bug', title: 'From Eddie', person: 'eddie' })
      await done(write('make-issue', { project: 'PAY', kind: 'Bug', title: 'From us' }))
      await done(write('write-comment', { issue: 'PAY-2', text: 'From us' }))
      await apps.do(service, 'comment', { issue: 'PAY-2', text: 'From Kim', person: 'kim' })
      later(2_000)
      await apps.do(service, 'change', { issue: 'PAY-2', state: 'Done', person: 'eddie' })
      await done(write('change-issue', { issue: 'PAY-3', title: 'From us' }))
      wait()
      const outputs = async (start: string, chosen: JsonObject = {}) => (await happened(start, chosen)).entries.map(({ output }) => output as any)
      expect((await outputs('issue-made')).map(({ title }) => title)).toEqual(['From Eddie'])
      expect((await outputs('issue-made', { alsoOwn: true })).map(({ title }) => title).sort()).toEqual(['From Eddie', 'From us'])
      expect(await outputs('comment-written')).toMatchObject([{ text: 'From Kim', byName: 'Kim Kunde', issue: 'PAY-2' }])
      expect(await outputs('issue-moved')).toMatchObject([{ issue: 'PAY-2', from: 'To Do', state: 'Done', byName: 'Eddie Editor' }])
      expect(await outputs('issue-moved', { state: 'In Progress' })).toEqual([])
      expect((await outputs('issue-changed')).map(({ issue: key }) => key)).toEqual(['PAY-2'])
      expect(await outputs('issue-made', { project: 'HELP' })).toEqual([])
    })
    test('misses no change of an issue that was changed many times, and gives each one its own number', async () => {
      const names = ['High', 'Low']
      for (let index = 0; index < 60; index++) {
        later(1_000)
        await apps.do(service, 'change', { issue: 'PAY-2', priority: names[index % 2]!, person: 'eddie' })
      }
      wait()
      const { entries, more } = await happened('issue-changed')
      expect([entries.length, new Set(entries.map(({ name }) => name)).size, more]).toEqual([60 - 1, 60 - 1, false])
    })
    test('says that there is more when there is, and a shorter time gives fewer', async () => {
      for (let index = 0; index < 230; index++) {
        later(1_000)
        await apps.do(service, 'issue', { project: 'PAY', title: `Nr. ${index}`, person: 'eddie' })
      }
      wait()
      const { more } = await happened('issue-made')
      expect(more).toBeTrue()
      const all = async (from: Date, until: Date): Promise<string[]> => {
        const { entries, more: tooMany } = await happened('issue-made', {}, from, { until: until as never })
        if (!tooMany) return entries.map(({ name }) => name)
        const middle = new Date((from.getTime() + until.getTime()) / 2)
        return [...(await all(from, middle)), ...(await all(middle, until))]
      }
      expect(new Set(await all(START, time)).size).toBe(230)
    })
  })

  test('an account that may only read reads, and hears for a change what it is not allowed', async () => {
    await apps.do(service, 'role', { person: 'mia', only_reads: true })
    expect(await read('read-issue', { issue: 'PAY-2' })).toMatchObject({ issue: 'PAY-2' })
    await refused(write('change-issue', { issue: 'PAY-2', title: 'x' }), /may not change this issue/, 'not_allowed')
    expect((await write('write-comment', { issue: 'PAY-2', text: 'x' })).kind).toBe('refused')
    expect(changes()).toEqual([])
  })
  test('the fields of a type in a project have their choices, and say which one is needed', async () => {
    const kinds = await connector.kinds('office', 'mine', null)
    expect(kinds).toMatchObject({ ok: true, found: expect.arrayContaining([{ kind: 'issue', title: 'Issue' }, { kind: 'HELP/Incident', title: 'Incident (Help desk)' }]) as unknown as Json })
    const fieldsOf = async (kind: string) => ((await connector.fields('office', 'mine', null, kind)) as unknown as { found: { fields: JsonObject[] } }).found.fields
    expect(await fieldsOf('HELP/Incident')).toContainEqual({ name: FIELD.urgency, title: 'Urgency', type: 'choice', choices: [{ value: 'Today', title: 'Today' }, { value: 'This week', title: 'This week' }], isNeeded: true })
    expect((await fieldsOf('PAY/Bug')).find(({ name }) => name === FIELD.machine)).toMatchObject({ choices: [{ value: 'Printer' }, { value: 'Printer / Laser' }, { value: 'Printer / Ink' }, { value: 'Scanner' }] })
    expect(await connector.fields('office', 'mine', null, 'STAFF/Task')).toMatchObject({ ok: false })
    expect(await connector.fields('office', 'mine', null, 'Nonsense')).toMatchObject({ ok: false })
  })
})
