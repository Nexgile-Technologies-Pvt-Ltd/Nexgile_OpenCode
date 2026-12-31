/**
 * One case that goes through five systems: a customer complains by mail, the complaint gets a row in Excel, an issue in Jira and a page in Confluence, and
 * the talk about it in Teams gets an answer. Each step can be taken back. For `five-systems.integration.ts`, and for a walk by hand in the Console.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { confluenceToken, DEV_CONFLUENCE, DEV_JIRA, jiraToken } from '../../../../infra/dev/fake-apps.ts'
import { graphOf } from '../../../../infra/dev/__tests__/fake-apps/graph-help.ts'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { columnName, readWorkbook } from '../../../../infra/dev/fake-apps/microsoft/xlsx.ts'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { entry as entryAt, filesOfOffice, FREE } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { entry, MICROSOFT, OFFICE } from './microsoft-office.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 4_000 }
const FINAL = { effect: 'final', undo: null }
export const [BOOK, TABLE, SPACE, SUBJECT] = ['Service/Complaints.xlsx', 'Complaints', 'OPS', 'Complaint'] as const
/** The steps of the case, in the order of the run, and what takes each back. */
export const STEPS = ['note', 'ticket', 'page', 'tell'] as const
export const BACK = { note: 'take-out', ticket: 'drop-ticket', page: 'drop-page', tell: 'unsay' } as const
const ACTIONS = { office: ['read-rows', 'read-channel-messages', 'add-rows', 'take-rows-away', 'answer-in-thread', 'take-message-back'], jira: ['find-issues', 'make-issue', 'delete-issue'], confluence: ['list-pages-of-space', 'make-page', 'delete-page', 'restore-page'] }

/** `4,1` is the cell B5. */
const cellAt = (key: string): string => { const [row, column] = key.split(',').map(Number) as [number, number]; return `${columnName(column)}${row + 1}` }
const seen = (read: string, given: JsonObject, expect: string) => ({ check: { read, with: given, expect } })
const jira = (id: string, decided: Parameters<typeof entryAt>[1]) => entryAt(id, { values: {}, ...decided, app: 'jira' })
const wiki = (id: string, decided: Parameters<typeof entryAt>[1]) => entryAt(id, { values: {}, ...decided, app: 'confluence' })
const once = (...key: string[]) => ({ key: ['${run.caseId}', ...key], ...FREE })

/** `talk`: the message in Teams under which the answer goes. */
export const filesOfFive = (channel: string, talk: string): Record<string, string> => filesOfOffice(
  { office: OFFICE, jira: { kind: 'app', app: 'jira', title: 'Jira of the company', access: 'itself' }, confluence: { kind: 'app', app: 'confluence', title: 'Confluence of the company', access: 'itself' } },
  entry('rows', { action: 'read-rows', title: 'Rows of the list', takes: ['file', 'table'], limit: 200 }),
  entry('talks', { action: 'read-channel-messages', title: 'Messages of a channel', takes: ['channel'], limit: 200 }),
  jira('tickets', { action: 'find-issues', title: 'Issues', takes: ['project'], values: { project: ['PAY'] }, limit: 200 }),
  wiki('pages', { action: 'list-pages-of-space', title: 'Pages of the space', takes: ['space'], limit: 200 }),
  entry('note', { action: 'add-rows', title: 'Note the complaint in the list', takes: ['file', 'table', 'rows'], undo: 'take-out', decides: { ...once('${input.rows}'), ...seen('rows', { file: '${input.file}', table: '${input.table}' }, 'len(${output}) > 0') } }),
  entry('take-out', { action: 'take-rows-away', title: 'Take the row out of the list', takes: ['file', 'table', 'added'], decides: { ...FINAL, ...once('${input.added}'), ...seen('rows', { file: '${input.file}', table: '${input.table}' }, 'len(${output}) >= 0') } }),
  jira('ticket', { action: 'make-issue', title: 'Open an issue', takes: ['project', 'kind', 'title', 'text'], undo: 'drop-ticket', decides: { ...once('${input.title}'), ...seen('tickets', {}, 'contains(pick(${output}, "title"), ${input.title})') } }),
  jira('drop-ticket', { action: 'delete-issue', title: 'Delete the issue', takes: ['issue'], decides: { ...FINAL, ...once('${input.issue}'), ...seen('tickets', {}, 'not contains(pick(${output}, "issue"), ${input.issue})') } }),
  wiki('page', { action: 'make-page', title: 'Write a page', takes: ['space', 'title', 'text'], undo: 'drop-page', decides: { ...once('${input.title}'), ...seen('pages', { space: '${input.space}' }, 'contains(pick(${output}, "title"), ${input.title})') } }),
  wiki('drop-page', { action: 'delete-page', title: 'Delete the page', takes: ['page'], undo: 'fetch-page', decides: { ...once('${input.page}'), ...seen('pages', { space: SPACE }, 'not contains(pick(${output}, "page"), ${input.page})') } }),
  wiki('fetch-page', { action: 'restore-page', title: 'Fetch the page out of the bin', takes: ['page'], undo: 'drop-page', decides: { ...once('${input.page}'), ...seen('pages', { space: SPACE }, 'contains(pick(${output}, "page"), ${input.page})') } }),
  entry('tell', { action: 'answer-in-thread', title: 'Tell the team', takes: ['channel', 'message', 'text'], undo: 'unsay', decides: { ...once('${input.text}'), ...seen('talks', { channel: '${input.channel}' }, 'contains(pick(${output}, "text"), ${input.text})') } }),
  entry('unsay', { action: 'take-message-back', title: 'Take the answer back', takes: ['channel', 'message', 'answerTo'], decides: { ...FINAL, ...once('${input.message}'), ...seen('talks', { channel: '${input.channel}' }, 'len(${output}) > 0') } }),
  ['workflows/complaint.yaml', JSON.stringify({
    id: 'complaint', title: 'A complaint came', time_zone: 'Europe/Berlin', case: { key: '${input.subject}' },
    triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'mail-came', version: '1', with: { subject: SUBJECT }, input: { mail: '${output.mail}', from: '${output.from}', subject: '${output.subject}', text: '${output.text}' } }],
    input: { type: 'object', properties: { mail: TEXT, from: TEXT, subject: TEXT, text: TEXT }, required: ['mail', 'from', 'subject', 'text'] },
    steps: [
      { id: 'note', title: 'A row in Excel', kind: 'action', action: 'note', with: { file: BOOK, table: TABLE, rows: [{ cells: [{ column: 'Customer', text: '${input.from}' }, { column: 'What', text: '${input.subject}' }] }] }, on_failure: 'stop' },
      { id: 'ticket', title: 'An issue in Jira', kind: 'action', action: 'ticket', with: { project: 'PAY', kind: 'Task', title: '${input.subject}', text: '${input.text}' }, on_failure: 'stop' },
      { id: 'page', title: 'A page in Confluence', kind: 'action', action: 'page', with: { space: SPACE, title: '${input.subject}', text: '${input.text}' }, on_failure: 'stop' },
      { id: 'tell', title: 'An answer in Teams', kind: 'action', action: 'tell', with: { channel, message: talk, text: '${steps.ticket.output.issue} is open for: ${input.subject}' }, on_failure: 'stop' },
    ],
    deadline: '1d',
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'It is written down', workflow: 'complaint', input: { mail: 'one', from: 'eddie@acme.test', subject: 'Complaint one', text: 'It is late.' }, must: true, expect: { actions: STEPS.map((action) => ({ action, times: 1 })) } })],
)

export interface FiveSystems {
  world: AccountsWorld
  /** The administrator, and the operator. */
  olivia: TestBrowser
  otto: TestBrowser
  /** A customer writes to Mia. */
  mail(subject: string, text: string): Promise<void>
  /** Somebody writes other words into the cell of the list that has these. */
  changes(from: string, to: string): Promise<void>
  /** What stands in each of the four systems by now, without what a system writes down only for itself. */
  looks(): Promise<Record<'excel' | 'jira' | 'confluence' | 'teams', string[]>>
}

/** `parts`: the parts of the product that are on in the area. */
export async function openFiveSystems(parts: readonly string[] = ['connections']): Promise<FiveSystems> {
  const KEYS = { GRAPH_SECRET: DEV_ENTRA.connections.clientSecret, JIRA_KEY: jiraToken('mia', true), WIKI_KEY: confluenceToken('mia', true) }
  const world = await AccountsWorld.open((_, { url }) => Object.entries({
    office: { settings: { app: MICROSOFT, sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId }, actions: ACTIONS.office, starts: ['mail-came'] }, secret: 'GRAPH_SECRET' },
    jira: { settings: { app: 'jira', sign_in: 'key', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, actions: ACTIONS.jira }, secret: 'JIRA_KEY' },
    confluence: { settings: { app: 'confluence', sign_in: 'key', fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site }, actions: ACTIONS.confluence }, secret: 'WIKI_KEY' },
  }).map(([name, { settings, secret }]) => `      ${name}: ${JSON.stringify({ kind: 'app', settings: { ...settings, made_up: url }, secret: { env: secret }, test: true })}`).join('\n'), KEYS, '', `features: [${parts.join(', ')}]`)
  const microsoft = (command: string, fields: JsonObject): Promise<any> => world.apps.do('microsoft', command, fields)
  const graph = graphOf(() => world.apps)
  const at = (service: 'microsoft' | 'teams' | 'jira' | 'confluence'): any => world.apps.state(service)
  await microsoft('app', { agreed_for_everybody: Object.entries(APPS[MICROSOFT]!.rights).filter(([, right]) => 'by_administrator' in right && right.by_administrator).map(([name]) => name) })
  await microsoft('workbook', { in: 'mia', path: BOOK, tables: { [TABLE]: [['Customer', 'What'], ['old@acme.test', 'An old one']] } })
  const talk = (await microsoft('talks', { in: 'Finance/Invoices', messages: [{ person: 'eddie', text: 'All complaints of today go here.' }] })).ids[0] as string
  const { teams, conversations } = at('teams')
  const channel = `${teams.find((one: any) => one.name === 'Finance').group_id}/${conversations.find((one: any) => one.name === 'Finance/Invoices').id}`

  const [olivia, otto] = await Promise.all(['olivia', 'otto'].map(async (name) => (await world.openAs(name, '/sign-in')).browser)) as [TestBrowser, TestBrowser]
  const { to } = await world.press(olivia, await olivia.open(`${world.address}${pageOf('office')}`))
  const back = await olivia.open(`${to}&as=mia`)
  if (back.status !== 200) throw new Error(`Mia does not agree: ${back.status} ${back.text.slice(-400)}`)
  const release = await installedRelease(world.program, { files: packageOf(filesOfFive(channel, talk)) })
  const isOn = await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })
  if (isOn.status !== 200) throw new Error(`The release: ${isOn.status} ${JSON.stringify(isOn.body)}`)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const may = await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/complaint`, { sponsor, until, connections: { office: 'office', jira: 'jira', confluence: 'confluence' } })
  if (may.status !== 200) throw new Error(`The identity: ${may.status} ${JSON.stringify(may.body)}`)

  const sheets = async () => {
    const answer = await graph.call(await graph.asPerson('mia', 'Files.ReadWrite'), 'GET', `/me/drive/root:/${BOOK}:/content`)
    return readWorkbook(new Uint8Array(await (await fetch(answer.headers.get('location')!)).arrayBuffer()))!.sheets
  }
  return {
    world, olivia, otto,
    mail: async (subject, text) => void (await microsoft('mail', { to: 'mia', from: 'eddie', subject, text })),
    async changes(from, to) {
      const [sheet] = await sheets()
      const [key] = [...sheet!.cells].find(([, { value }]) => value === from)!
      const { status } = await graph.call(await graph.asPerson('mia', 'Files.ReadWrite'), 'PATCH', `/me/drive/root:/${BOOK}:/workbook/worksheets/${sheet!.name}/range(address='${cellAt(key)}')`, { values: [[to]] })
      if (status !== 200) throw new Error(`The cell stays: ${status}`)
    },
    async looks() {
      const cells = [...(await sheets())[0]!.cells].map(([, { value }]) => value).filter((value) => value !== null && value !== '')
      return {
        excel: cells.map(String),
        jira: at('jira').issues.map(({ key, title }: any) => `${key} ${title}`).sort(),
        confluence: at('confluence').pages.filter(({ status }: any) => status === 'current').map(({ title, space }: any) => `${space} ${title}`).sort(),
        teams: at('teams').conversations.find((one: any) => one.name === 'Finance/Invoices').messages.filter(({ deleted }: any) => !deleted).map(({ text }: any) => text.replaceAll(/<[^>]*>/g, '').trim()),
      }
    },
  }
}
