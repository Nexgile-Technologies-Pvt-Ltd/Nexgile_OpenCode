/**
 * SharePoint and Outlook (ACT-3, #2137) with the real program as processes of its own, which are killed and stopped again and again, also in the moment in
 * which SharePoint has made a page or changed a right and the answer is still on its way. SharePoint knows no key of ours. What the actions write down
 * before, and what they find there, has to be enough: each page, list, entry, column, copy, folder and right is there once, no right is wider than what
 * a person has seen, and each new file starts one run. `KILLS=52` kills them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { graphOf } from '../../../../infra/dev/__tests__/fake-apps/graph-help.ts'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names, runsOf, untilSame } from './falling-programs.ts'
import { actionWorkflow, filesOfOffice, FREE } from './google-office.ts'
import { entry, MICROSOFT, OFFICE } from './microsoft-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)
const AFTER_FALLS_MS = 300_000
/** The number of the library Contracts is always the same one. */
const [SITE, LIBRARY, ADAM] = ['https://fabrikam.sharepoint.com/sites/finance', 'b!d8aaeff9-f248-486a-adb0-9654574d8bdf', 'admin@acme.test']
const ACTIONS = [
  'list-pages', 'read-page', 'make-page', 'change-page', 'put-page-back', 'publish-page', 'unpublish-page', 'delete-page', 'list-columns', 'make-list', 'delete-list', 'add-list-column', 'delete-list-column', 'find-list-items',
  'make-list-item', 'delete-list-item', 'find-files', 'read-file-facts', 'copy-file', 'delete-file', 'check-out-file', 'undo-check-out', 'check-in-file', 'rename-file', 'rename-file-back', 'read-who-may-open',
  'end-inherited-rights', 'give-right', 'put-rights-back', 'find-folders', 'make-mail-folder', 'delete-mail-folder', 'move-mail', 'return-mail',
]
const FOR_EVERYBODY = Object.entries(APPS[MICROSOFT]!.rights).filter(([, right]) => 'by_administrator' in right && right.by_administrator).map(([name]) => name)

const KILLS = Number(process.env.KILLS ?? 20)
const [PAGES, LISTS, FILES, RIGHTS, MAILS, CAME] = [names('P-', 9), names('L-', 7), names('F-', 10), names('R-', 9), names('M-', 8), names('C-', 10)]
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const TEXT = { type: 'string', maxLength: 1000 }
const FINAL = { effect: 'final', undo: null }
const FILE = { library: LIBRARY, file: '${input.file}' }
const check = (read: string, given: object, expect: string) => ({ check: { read, with: given, expect } })
/** How the program sees afterwards that it has happened, or that it is gone. */
const seen = (read: string, given: object, field: string, value: string) => check(read, given, `contains(pick(\${output}, "${field}"), ${value})`)
const gone = (read: string, given: object, field: string, value: string) => check(read, given, `not contains(pick(\${output}, "${field}"), ${value})`)
const once = (...key: string[]) => ({ key: ['${run.caseId}', ...key], ...FREE })
const IN_SITE = { site: '${input.site}' }

const step = (id: string, action: string, given: object) => ({ id, title: `Do ${id}`, kind: 'action', action, with: given, ...AGAIN, on_failure: 'stop' })
const workflow = (id: string, steps: object[], more: object = {}): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: { order: TEXT }, required: ['order'] }, steps, deadline: '1d', ...more,
})]
const files: Record<string, string> = filesOfOffice({ office: OFFICE },
  entry('pages', { action: 'list-pages', title: 'Pages', takes: ['site'], limit: 100 }),
  entry('page', { action: 'read-page', title: 'One page', takes: ['site', 'page'] }),
  entry('columns', { action: 'list-columns', title: 'Columns of a list', takes: ['list'], limit: 100 }),
  entry('entries', { action: 'find-list-items', title: 'Entries of a list', takes: ['list'], limit: 100 }),
  entry('files', { action: 'find-files', title: 'Files', takes: ['folder'], limit: 100, values: { library: LIBRARY } }),
  entry('one-file', { action: 'read-file-facts', title: 'One file', takes: ['library', 'file'] }),
  entry('who', { action: 'read-who-may-open', title: 'Who may open it', takes: ['library', 'file'] }),
  entry('mail-folders', { action: 'find-folders', title: 'Folders of mail', takes: [], limit: 100 }),
  entry('new-page', { action: 'make-page', title: 'Make a page', takes: ['site', 'title', 'blocks'], undo: 'drop-page', decides: { ...once('${input.title}'), ...seen('pages', IN_SITE, 'title', '${input.title}') } }),
  entry('add-words', { action: 'change-page', title: 'Write on', takes: ['site', 'page', 'blocks'], undo: 'page-back', decides: { ...once('${input.page}'), ...check('page', { ...IN_SITE, page: '${input.page}' }, 'len(${output.blocks}) > 1') } }),
  entry('page-back', { action: 'put-page-back', title: 'The page of before', takes: ['site', 'page', 'before', 'version'], decides: { ...FINAL, ...once('${input.version}'), ...check('page', { ...IN_SITE, page: '${input.page}' }, 'true') } }),
  entry('show-page', { action: 'publish-page', title: 'Show the page', takes: ['site', 'page'], undo: 'hide-page', decides: { ...once('${input.page}'), ...check('page', { ...IN_SITE, page: '${input.page}' }, '${output.isPublished}') } }),
  entry('hide-page', { action: 'unpublish-page', title: 'Take it back', takes: ['site', 'page'], decides: { ...FINAL, ...once('${input.page}'), ...check('page', { ...IN_SITE, page: '${input.page}' }, 'not ${output.isPublished}') } }),
  entry('drop-page', { action: 'delete-page', title: 'Throw it away', takes: ['site', 'page'], decides: { ...FINAL, ...once('${input.page}'), ...gone('pages', IN_SITE, 'page', '${input.page}') } }),
  entry('new-list', { action: 'make-list', title: 'Make a list', takes: ['site', 'name', 'columns'], undo: 'drop-list', decides: { ...once('${input.name}'), ...check('columns', { list: `${SITE}/Lists/\${input.name}` }, 'len(${output}) > 0') } }),
  entry('drop-list', { action: 'delete-list', title: 'Throw the list away', takes: ['list'], decides: { ...FINAL, ...once('${input.list}'), ...check('columns', { list: '${input.list}' }, 'len(${output}) == 0') } }),
  entry('new-column', { action: 'add-list-column', title: 'One more column', takes: ['list', 'name', 'kind'], undo: 'drop-column', decides: { ...once('${input.list}', '${input.name}'), ...seen('columns', { list: '${input.list}' }, 'name', '${input.name}') } }),
  entry('drop-column', { action: 'delete-list-column', title: 'Take the column out', takes: ['list', 'column'], decides: { ...FINAL, ...once('${input.column}'), ...gone('columns', { list: '${input.list}' }, 'column', '${input.column}') } }),
  entry('write', { action: 'make-list-item', title: 'Write an entry', takes: ['list'], own: { takes: [{ name: 'Title', title: 'Title', type: 'text' }], gives: [] }, undo: 'strike', decides: { ...once('${input.list}', '${input.more.Title}'), ...seen('entries', { list: '${input.list}' }, 'title', '${input.more.Title}') } }),
  entry('strike', { action: 'delete-list-item', title: 'Take the entry out', takes: ['list', 'item'], decides: { ...FINAL, ...once('${input.item}'), ...gone('entries', { list: '${input.list}' }, 'item', '${input.item}') } }),
  entry('copy', { action: 'copy-file', title: 'Copy it', takes: ['file', 'toFolder', 'name'], values: { library: LIBRARY }, undo: 'drop-file', decides: { ...once('${input.name}'), ...seen('files', { folder: '${input.toFolder}' }, 'name', '${input.name}') } }),
  entry('drop-file', { action: 'delete-file', title: 'Throw it away', takes: ['file'], values: { library: LIBRARY }, decides: { ...FINAL, ...once('${input.file}'), ...check('files', {}, 'true') } }),
  entry('take', { action: 'check-out-file', title: 'Check it out', takes: ['file'], values: { library: LIBRARY }, undo: 'leave', decides: { ...once('${input.file}'), ...check('one-file', FILE, 'true') } }),
  entry('leave', { action: 'undo-check-out', title: 'Leave it', takes: ['file'], values: { library: LIBRARY }, decides: { ...FINAL, ...once('${input.file}'), ...check('one-file', FILE, 'true') } }),
  entry('give', { action: 'check-in-file', title: 'Check it in', takes: ['file', 'comment'], values: { library: LIBRARY }, decides: { ...FINAL, ...once('${input.file}'), ...check('one-file', FILE, 'true') } }),
  entry('name', { action: 'rename-file', title: 'Another name', takes: ['file', 'name'], values: { library: LIBRARY }, undo: 'name-back', decides: { ...once('${input.file}'), ...check('one-file', FILE, '${output.name} == ${input.name}') } }),
  entry('name-back', { action: 'rename-file-back', title: 'The name of before', takes: ['file', 'before'], values: { library: LIBRARY }, decides: { ...FINAL, ...once('${input.file}'), ...check('one-file', FILE, 'true') } }),
  entry('own-rights', { action: 'end-inherited-rights', title: 'Rights of its own', takes: ['library', 'file'], undo: 'rights-back', decides: { ...once('${input.file}'), ...check('who', { library: '${input.library}', file: '${input.file}' }, 'not ${output.isInherited}') } }),
  entry('let-in', { action: 'give-right', title: 'Let somebody in', takes: ['library', 'file', 'who', 'may'], undo: 'rights-back', decides: { ...once('${input.file}', '${input.who}'), ...check('who', { library: '${input.library}', file: '${input.file}' }, 'len(where(${output.people}, "mail", "==", ${input.who})) == 1') } }),
  entry('rights-back', { action: 'put-rights-back', title: 'The rights of before', takes: ['library', 'file', 'before'], decides: { ...FINAL, ...once('${input.before}'), ...check('who', { library: '${input.library}', file: '${input.file}' }, 'true') } }),
  entry('new-folder', { action: 'make-mail-folder', title: 'Make a folder', takes: ['name'], undo: 'drop-folder', decides: { ...once('${input.name}'), ...seen('mail-folders', {}, 'name', '${input.name}') } }),
  entry('drop-folder', { action: 'delete-mail-folder', title: 'Throw the folder away', takes: ['folder'], decides: { ...FINAL, ...once('${input.folder}'), ...gone('mail-folders', {}, 'folder', '${input.folder}') } }),
  entry('put-away', { action: 'move-mail', title: 'Move a mail', takes: ['mail', 'folder'], undo: 'mail-back', decides: { ...once('${input.mail}', '${input.folder}'), ...check('mail-folders', {}, 'true') } }),
  entry('mail-back', { action: 'return-mail', title: 'Move it back', takes: ['mail', 'folder'], decides: { ...FINAL, ...once('${input.mail}'), ...check('mail-folders', {}, 'true') } }),
  workflow('page', [
    step('made', 'new-page', { site: SITE, title: 'Page ${input.order}', blocks: [{ kind: 'text', text: 'Begun for ${input.order}' }] }),
    step('more', 'add-words', { site: SITE, page: '${steps.made.output.page}', blocks: [{ kind: 'text', text: 'More for ${input.order}' }] }),
    step('shown', 'show-page', { site: SITE, page: '${steps.made.output.page}' }),
  ]),
  workflow('list', [
    step('made', 'new-list', { site: SITE, name: 'List ${input.order}', columns: [{ name: 'Sum', kind: 'number' }, { name: 'State', kind: 'choice', choices: ['Open', 'Paid'] }] }),
    step('column', 'new-column', { list: '${steps.made.output.list}', name: 'Extra', kind: 'text' }),
    step('entry', 'write', { list: '${steps.made.output.list}', more: { Title: 'First of ${input.order}' } }),
  ]),
  workflow('file', [
    step('copied', 'copy', { file: 'Template #1.txt', toFolder: 'Done', name: '${input.order}.txt' }),
    step('taken', 'take', { file: '${steps.copied.output.file}' }),
    step('named', 'name', { file: '${steps.copied.output.file}', name: '${input.order}, checked.txt' }),
    step('given', 'give', { file: '${steps.copied.output.file}', comment: 'Checked for ${input.order}' }),
  ]),
  workflow('rights', [
    step('own', 'own-rights', { library: LIBRARY, file: 'Rights/${input.order}.txt' }),
    step('in', 'let-in', { library: LIBRARY, file: 'Rights/${input.order}.txt', who: ADAM, may: 'read' }),
  ]),
  workflow('mail', [
    step('made', 'new-folder', { name: 'Case ${input.order}' }),
    step('moved', 'put-away', { mail: '${input.mail}', folder: '${steps.made.output.folder}' }),
  ], { input: { type: 'object', properties: { order: TEXT, mail: TEXT }, required: ['order', 'mail'] } }),
  actionWorkflow('write', { order: TEXT }, { list: `${SITE}/Lists/Approvals`, more: { Title: '${input.order}' } }, AGAIN),
  workflow('arrived', [step('seen', 'write', { list: `${SITE}/Lists/Approvals`, more: { Title: 'Seen ${input.order}' } })], {
    triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'file-came', version: '1', with: { library: LIBRARY, folder: 'In', quiet: 0 }, input: { order: '${output.name}' } }],
  }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'It is written', workflow: 'write', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'write', times: 1 }] } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
let mails: string[] = []
const graph = graphOf(() => apps)
const state = () => apps.state('microsoft') as any
const put = (path: string, text: string) => apps.do('microsoft', 'file', { in: 'Finance/Contracts', path, text, by: 'eddie' })
const order = (id: string, title: string, more: object = {}): Promise<unknown> => programs.post(`/workflows/${id}/runs`, { input: { order: title, ...more } })
/** The programs have worked for the same app in the same minute, so SharePoint can say "later" to a look of this test too, as it does to everybody. */
async function look(person: string, permissions: readonly string[], path: string) {
  const token = await graph.asPerson(person, ...permissions)
  for (;;) {
    const got = await graph.call(token, 'GET', path)
    if (got.status !== 429) return got
    await Bun.sleep(2_000)
  }
}
const asMia = async (path: string): Promise<any[]> => (await look('mia', ['Files.Read.All', 'Sites.Read.All', 'Mail.Read'], path)).body.value
/** Who may open a file, as SharePoint tells an owner of the site. */
const opens = async (person: string, path: string): Promise<boolean> => (await look(person, ['Files.Read.All'], `/drives/${LIBRARY}/root:/${path}`)).status === 200

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  // of SharePoint's own interface only what changes something
  line = slowLine(apps.url, (method, path) => method !== 'GET' && !/\/(token|\$batch|query|contextinfo|ensureuser|getwebparts)$/i.test(path))
  await apps.do('microsoft', 'app', { agreed_for_everybody: FOR_EVERYBODY })
  await apps.do('microsoft', 'site', { site: 'Finance', app: 'fullcontrol', owners: ['mia'], members: ['eddie'], visitors: ['victor'] })
  await put('Template #1.txt', 'A form')
  await put('Done/Read me.txt', 'Copies')
  await put('In/Read me.txt', 'What came')
  for (const title of RIGHTS) await put(`Rights/${title}.txt`, title)
  for (const title of MAILS) mails.push(((await apps.do('microsoft', 'mail', { to: 'mia', from: 'otto@northwind.test', subject: `About ${title}`, text: title })) as { immutable_id: string }).immutable_id)
  const office = {
    settings: { app: MICROSOFT, sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId, sharepoint: 'fabrikam' }, actions: ACTIONS, starts: ['file-came'] },
    key: DEV_ENTRA.connections.clientSecret, workflows: ['page', 'list', 'file', 'rights', 'mail', 'write', 'arrived'], agreesAs: 'mia',
  }
  programs = await ProgramsWithSystems.open(line, { office }, files, ['connections'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

const isThereOnce = async (all: { pages: readonly string[]; lists: readonly string[]; copies: readonly string[] }): Promise<void> => {
  const { pages, lists } = state()
  expect(pages.map(({ title, everybody_sees }: any) => [title, everybody_sees]).sort()).toEqual(all.pages.map((one) => [`Page ${one}`, `Page ${one}`]).sort())
  for (const title of all.pages) {
    const written = JSON.stringify(pages.find((one: any) => one.title === `Page ${title}`).layout)
    expect([title, written.split(`Begun for ${title}`).length, written.split(`More for ${title}`).length]).toEqual([title, 2, 2])
  }
  expect(Object.keys(lists).filter((name) => name !== 'Approvals').sort()).toEqual(all.lists.map((one) => `List ${one}`).sort())
  for (const title of all.lists) {
    const { columns, items } = lists[`List ${title}`]
    expect([title, columns.filter((name: string) => name.startsWith('Extra')), items.map(({ Title }: any) => Title)]).toEqual([title, ['Extra'], [`First of ${title}`]])
  }
  expect((await asMia(`/drives/${LIBRARY}/root:/Done:/children?$top=200`)).map(({ name }) => name).sort()).toEqual(['Read me.txt', ...all.copies.map((one) => `${one}, checked.txt`)].sort())
}

test(`two programs are killed ${KILLS} times while 53 runs work in SharePoint and Outlook with one account: every page, list, copy, right and folder is there once`, async () => {
  const soon = () => Bun.sleep(Math.random() * KILLS * 550)
  // the start has to know which files were there before new ones come
  await programs.start()
  await untilSame('the first look', () => programs.t.owner`select remembered is not null as "isKnown" from app_starts`, [{ isKnown: true }])
  await programs.stopAll()
  let yes: Promise<unknown> = Promise.resolve()
  const falls = await programs.fallWhile(KILLS, () => Promise.all([
    ...CAME.map(async (name) => { await soon(); await put(`In/${name}.txt`, name) }),
    ...PAGES.map(async (title) => { await soon(); await order('page', title) }),
    ...LISTS.map(async (title) => { await soon(); await order('list', title) }),
    ...FILES.map(async (title) => { await soon(); await order('file', title) }),
    ...RIGHTS.map(async (title) => { await soon(); await order('rights', title) }),
    ...MAILS.map(async (title, at) => { await soon(); await order('mail', title, { mail: mails[at] }) }),
    // somebody says yes while they fall too
    ...Array.from({ length: KILLS }, async (_, at) => { await Bun.sleep(at * 550); await (yes = yes.then(() => programs.approve())) }),
  ]), { patienceMs: 8_000, lifeMs: 3_000 })
  for (const [id, titles] of [['page', PAGES], ['list', LISTS], ['file', FILES], ['rights', RIGHTS], ['mail', MAILS]] as const) await untilSame(`the runs of ${id}`, async () => { await programs.approve(); return runsOf(programs.t, id, titles[0]!.slice(0, 2)) }, allDone(titles), AFTER_FALLS_MS)
  await programs.t.owner`update app_starts set next_at = now()`
  await untilSame('the runs of the new files', () => runsOf(programs.t, 'arrived', 'C-'), allDone(CAME.map((name) => `${name}.txt`)), AFTER_FALLS_MS)

  await isThereOnce({ pages: PAGES, lists: LISTS, copies: FILES })
  expect(state().lists.Approvals.items.map(({ Title }: any) => Title).sort()).toEqual(CAME.map((name) => `Seen ${name}.txt`))
  // whom the person has seen may open it, and nobody else has come or gone
  for (const title of RIGHTS) expect([title, ...(await Promise.all(['adam', 'victor', 'eddie', 'olivia'].map((person) => opens(person, `Rights/${title}.txt`))))]).toEqual([title, true, true, true, false])
  const folders = (await asMia('/me/mailFolders?$top=200')).filter(({ displayName }) => displayName.startsWith('Case '))
  expect(folders.map(({ displayName, totalItemCount }) => [displayName, totalItemCount]).sort()).toEqual(MAILS.map((title) => [`Case ${title}`, 1]))
  expect(await programs.unknown()).toEqual([])
  console.log(`${falls} falls, 53 runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while they work: each is there once', async () => {
  const titles = ['a', 'b', 'c'].map((at) => `away ${at}`)
  const program = await programs.withoutDatabase(30_000, () => titles.flatMap((title) => ['page', 'list', 'file'].map((id) => order(id, title))))
  for (const id of ['page', 'list', 'file']) await untilSame(`the runs of ${id}`, async () => { await programs.approve(); return runsOf(programs.t, id, 'away') }, allDone(titles), AFTER_FALLS_MS)
  await isThereOnce({ pages: [...PAGES, ...titles], lists: [...LISTS, ...titles], copies: [...FILES, ...titles] })
  expect(program.child.exitCode).toBeNull()
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
