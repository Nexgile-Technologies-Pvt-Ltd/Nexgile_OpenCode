import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../json.ts'
import { about, type Look, type Round } from '../round.ts'
import { excelRound } from './excel.ts'
import { filesRound, GUEST, MAILBOX, whom } from './files.ts'
import { always, has } from './help.ts'
import { SITES_BACK, sitesRound } from './sites.ts'
import { TEAMS_ACTIONS, TEAMS_ASKS, TEAMS_BACK, TEAMS_LAST, teamsRound } from './teams.ts'

const TEXT_FIELD: DataSchema = { type: 'string', maxLength: 500 }
const MAIL: ObjectData = { type: 'object', properties: { mail: TEXT_FIELD, mailbox: { type: 'string', format: 'email' } }, required: ['mail'] }
/** A mail to itself lies in two places: where it was sent from, and where it came in. The answer to it quotes it, so it is told by how it begins. */
const bothOf = ({ mail }: { mail: string }, { mailbox, text }: { mailbox?: string; text: string }): Look => {
  const bin = (one: string) => [mailbox ? 'bin-mail-of' : 'bin-mail', { mail: one, mailbox }] as const
  return {
    look: ['find-mails', { subject: /Nexgile check \d+/.exec(text)![0], mailbox }], within: '2m', and: [bin(mail)],
    picks(all: any[], isLast) {
      const others = all.filter((one) => one.mail !== mail && !one.isDraft && one.about.startsWith(text))
      return others.length > 0 || isLast ? others.map((one) => bin(one.mail)) : []
    },
  }
}
const LINE = '^[^\\n]{1,200}$'

/** A program has no files of its own, so it waits for a library of the site. */
const library = ({ library, mailbox }: Readonly<Record<string, any>>): JsonObject | null => (library !== undefined ? { library } : mailbox === undefined ? {} : null)
const workbook = ({ name, file, library }: Readonly<Record<string, any>>): JsonObject | null => (typeof file === 'string' && /\.xlsx$/i.test(name ?? '') ? { file, ...(library !== undefined && { library }) } : null)

/** What somebody has named for the check is the name of a list, and these want its number. */
const listOf = ({ list }: Readonly<Record<string, any>>): JsonObject | null => (typeof list === 'string' && list.includes('/') ? { list } : null)

/** The mails go to the account itself, and into its bin at the end. */
export const microsoft365: Round = {
  asks: {
    colleague: GUEST, mailbox: MAILBOX,
    site: { title: { en: 'The address of a site in SharePoint in which the check may make files and an entry of a list', de: 'Die Adresse einer Website in SharePoint, in der die Prüfung Dateien und einen Listeneintrag anlegen darf' }, example: 'https://example.sharepoint.com/sites/test', pattern: '^https://\\S+$' },
    list: { title: { en: 'The name of a list on this site', de: 'Der Name einer Liste auf dieser Website' }, example: 'Test', pattern: LINE },
    plan: { title: { en: 'The name of a plan in Planner in which the check may make a task', de: 'Der Name eines Plans in Planner, in dem die Prüfung eine Aufgabe anlegen darf' }, example: 'Test', pattern: LINE },
    team: { title: { en: 'The number of the team to which the plan belongs', de: 'Die Nummer des Teams, zu dem der Plan gehört' }, example: '02bd9fd6-8f93-4758-87c3-1fb73740a315', pattern: '^[0-9a-f-]{36}$', isForProgram: true },
    ...TEAMS_ASKS,
  },
  lasts: TEAMS_LAST,
  mailboxIn: 'mailbox',
  there: {
    'find-events': (_, { day }) => ({ from: day(-30), until: day(60) }),
    'find-free-times': ({ mailbox, colleague, mail }, { day }) => ({ people: whom(mailbox, colleague, mail) && [whom(mailbox, colleague, mail)], minutes: 30, from: day(1), until: day(3), zone: 'UTC' }),
    'save-attachments': [({ mail, hasFiles }) => (hasFiles === true ? { mails: [mail] } : null), ({ mail, conversation }) => (conversation === undefined ? null : { mails: [mail] })],
    'file-came': library,
    'list-folders-in-list': (one) => listOf(one),
    // what has a folder is one, and no file at an entry
    'read-item-file': (one) => (one.folder === undefined && one.item !== undefined ? { ...listOf(one), item: one.item, name: one.name } : null),
    'find-files': [(one) => library(one) && { ...library(one), words: 'xlsx', kind: 'file' }, (one) => library(one) && { ...library(one), kind: 'file' }, library],
    ...Object.fromEntries(['list-tables', 'read-rows', 'list-sheets', 'list-named-ranges', 'list-notes-in-workbook', 'read-cells', 'list-charts', 'read-chart-as-picture', 'row-added', 'workbook-changed'].map((name) => [name, workbook])),
    calculate: (one) => workbook(one) && { ...workbook(one)!, function: 'count_filled', range: 'A1:B5' },
    'read-message': [({ picture }) => ({ message: picture }), ({ message, channel, chat }) => ({ message, ...(channel ? { channel } : { chat }) })],
    'read-message-picture': ({ message, channel, chat, answerTo, pictures }) => ({ message, ...(channel ? { channel } : { chat }), ...(answerTo && { answerTo }), picture: pictures?.[0] }),
    'find-row': (one) => workbook(one) && { ...workbook(one)!, column: 'A', value: 'Nexgile check' },
  },
  back: {
    ...TEAMS_BACK, ...SITES_BACK,
    'make-folder': ({ file, library }) => ['delete-file', { file, library }],
    'put-file': ({ file, library }) => ['delete-file', { file, library }],
    'make-workbook': ({ file, library }) => ['delete-file', { file, library }],
    'copy-workbook': ({ file, library }) => ['delete-file', { file, library }],
    'draft-mail': ({ draft }, { mailbox }) => ['delete-draft', { draft, mailbox }],
    'send-mail': bothOf,
    'answer-mail': bothOf,
    'answer-all': bothOf,
    'forward-mail': bothOf,
    'make-mail-folder': ({ folder }, { mailbox }) => ['delete-mail-folder', { folder, mailbox }],
    'make-event': ({ event }, { mailbox }) => ['cancel-event', { event, mailbox }],
    'make-list-item': ({ item }, { list }) => ['delete-list-item', { list, item }],
    'make-plan-task': ({ task }) => ['delete-plan-task', { task }],
    'make-to-do': ({ todo }) => ['delete-to-do', { todo }],
  },
  tidies: {
    // https://learn.microsoft.com/en-us/graph/api/message-delete
    'bin-mail': { right: ['Mail.ReadWrite'], input: MAIL, request: { method: 'DELETE', path: '/me/messages/{mail}' } },
    'bin-mail-of': { right: ['Mail.ReadWrite.Shared'], input: { ...MAIL, required: ['mail', 'mailbox'] }, request: { method: 'DELETE', path: '/users/{mailbox}/messages/{mail}' } },
  },
  async run(here) {
    const { read, make, change, start, refused, part, pick, ours, skip, given, isProgram, account, name, mark, at, day } = here
    const who = isProgram ? { mailbox: given('mailbox') } : {}
    const me = isProgram ? given('mailbox') : account.name

    await read('find-people', { words: String(given('colleague')).split('@')[0]! })
    const { draft } = await make('draft-mail', { to: [me], subject: name('a draft'), text: 'A check.', ...who })
    await change('delete-draft', { draft, ...who })
    const { mail, conversation } = await make('send-mail', { to: [me], subject: name('a mail'), text: name('a mail & more <b>'), files: [here.file(`${mark}.txt`, 'text/plain', name('a file'))], ...who })
    await read('read-mail', { mail, withFiles: true, ...who }, { within: '1m', has: { subject: name('a mail'), text: (text: string) => text.trim() === name('a mail & more <b>'), files: (all: any[]) => all.length === 1 } })
    await read('find-folders', { ...who })
    await part(async () => {
      const inbox = await read('find-mails', { subject: name('a mail'), folder: 'inbox', ...who }, { within: '2m', has: about(mail, (all: any[]) => all.length === 1) })
      const came = ours(pick(inbox, always, 'the mail to itself'), 'mail')
      await start('mail-came', { subject: mark, ...who }, { mail: came }, { within: '2m' })
      const marks = await change('mark-mail', { mail: came, isRead: true, isFlagged: true, ...who })
      await read('read-mail', { mail: came, ...who }, { has: { isUnread: false } })
      await change('put-marks-back', { mail: came, ...marks, ...who })
      const { folder } = await change('move-mail', { mail: came, folder: 'archive', ...who })
      await change('return-mail', { mail: came, folder, ...who })
      const answer = await make('answer-mail', { mail: came, to: [me], text: name('an answer'), ...who })
      await read('read-conversation', { conversation, ...who }, { within: '1m', has: has('mail', answer.mail) })
      await read('find-mails', { subject: mark, folder: 'inbox', ...who }, { within: '1m', has: about([mail, came, answer], (all: any[]) => all.length === 2) })

      const { mark: until } = await read('list-mail-changes', { folder: 'inbox', since: at(-60), ...who })
      await make('answer-all', { mail: came, to: [me], text: name('an answer to all'), ...who })
      const passed = await make('forward-mail', { mail: came, to: [me], text: name('a mail passed on'), ...who })
      await read('list-mail-changes', { folder: 'inbox', mark: until, ...who }, { within: '2m', has: { mails: about(passed.mail, (all: any[]) => all.length > 0) } })
      await read('save-attachments', { mails: [came], ...who }, { has: (all: any[]) => all.length === 1 && all[0].name === `${mark}.txt` })
      const made = await make('make-mail-folder', { name: name('a folder'), ...who })
      const named = await change('rename-mail-folder', { folder: made.folder, name: name('another folder'), ...who })
      await change('rename-mail-folder-back', { folder: made.folder, before: named.before, ...who }, { has: { name: name('a folder') } })
      const copy = await change('copy-mail', { mail: came, folder: made.folder, ...who })
      const thrown = await change('delete-mail', { mail: copy.mail, ...who })
      await change('return-mail', { mail: copy.mail, folder: thrown.folder, ...who })
      const away = await change('delete-mail-folder', { folder: made.folder, ...who })
      await change('bring-back-mail-folder', { folder: made.folder, from: away.from, ...who })
    })

    const { event } = await make('make-event', { title: name('an event'), from: at(1_440), until: at(1_500), where: 'Room 1', text: 'A check.', isMeeting: true, ...who })
    await read('read-event', { event, ...who }, { has: { title: name('an event'), where: 'Room 1' } })
    await read('find-events', { from: at(1_380), until: at(1_560), ...who }, { has: has('event', event) })
    await part(async () => {
      await change('change-event', { event, title: name('a changed event'), addGuests: [given('colleague')], ...who }, { has: { title: name('a changed event'), guests: (all: any[]) => all.length > 0 } })
      await change('change-event', { event, removeGuests: [given('colleague')], ...who })
    })
    await read('find-free-times', { people: [me], minutes: 30, from: at(1_440), until: at(3 * 1_440), zone: 'UTC', ...who }, { has: (all: any[]) => all.every((one) => one.minutes >= 30) })
    await read('find-rooms', {})
    const { event: whole } = await make('make-event', { title: name('a whole day'), from: `${day(3)}T00:00:00Z`, until: `${day(4)}T00:00:00Z`, isAllDay: true, zone: 'UTC', ...who }, { has: { isAllDay: true } })
    await change('cancel-event', { event: whole, ...who })

    const libraries = await read('find-libraries', { site: given('site') })
    const at1 = isProgram ? { library: pick(libraries, always, 'a library on this site').library } : {}
    const folder = await filesRound(here, { who: at1, found: '10m', company: { may: 'read' } })
    await excelRound(here, folder, at1)
    const put = await make('put-file', { content: here.file(`${mark}, 2.txt`, 'text/plain', name('one that goes at once')), folder, ...at1 })
    await change('delete-file', { file: put.file, ...at1 })
    await refused('read-file-facts', { file: put.file, ...at1 }, 'bad_input')

    await sitesRound(here, libraries)
    await part(async () => {
      const { list } = pick(await read('find-lists', { site: given('site') }), (one: any) => one.name === given('list'), 'this list')
      const { item } = await make('make-list-item', { list, more: { Title: name('an entry') } })
      await read('read-list-item', { list, item }, { has: { title: name('an entry') } })
      await change('change-list-item', { list, item, more: { Title: name('a changed entry') } })
      await read('find-list-items', { list, changedSince: at(-60) }, { has: has('item', item) })
    })
    await part(async () => {
      const { plan } = pick(await read('find-plans', isProgram ? { team: given('team') } : {}), (one: any) => one.title === given('plan'), 'this plan')
      const { task } = await make('make-plan-task', { plan, title: name('a task'), text: 'A check.', dueOn: day(5), points: ['First'] })
      const { points } = await read('read-plan-task', { task }, { within: '1m', has: { title: name('a task'), text: 'A check.', points: (all: any[]) => all.length === 1 } })
      await change('change-plan-task', { task, state: 'in_progress', tickPoints: [pick(points, always, 'a point of the task').point] })
      await read('find-plan-tasks', { plan, words: name('a task') }, { within: '1m', has: has('task', task) })
    })
    if (isProgram) return skip(['find-to-dos', 'make-to-do', 'change-to-do', 'delete-to-do', ...TEAMS_ACTIONS], 'person_needed')
    const { todo } = await make('make-to-do', { title: name('a to-do'), dueOn: day(5) })
    await change('change-to-do', { todo, isDone: true })
    await read('find-to-dos', { isDone: true }, { has: has('todo', todo) })

    await teamsRound(here)
  },
}
