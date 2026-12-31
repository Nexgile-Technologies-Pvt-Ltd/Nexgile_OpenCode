import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Round } from '../round.ts'
import { filesRound, GUEST, MAILBOX, whom } from './files.ts'
import { always, has } from './help.ts'

const PERSON: DataSchema = { type: 'string', format: 'email' }
const DRIVE = ['https://www.googleapis.com/auth/drive']
const TEXT_FIELD: DataSchema = { type: 'string', maxLength: 200 }
const made = (mimeType: string) => ({
  right: DRIVE, repeat: 'never' as const,
  input: { type: 'object' as const, properties: { name: TEXT_FIELD, folder: TEXT_FIELD, person: PERSON }, required: ['name', 'folder'] },
  output: { type: 'object' as const, properties: { file: TEXT_FIELD }, required: ['file'] },
  request: { method: 'POST' as const, at: 'drive', path: '/files', body: { name: '${input.name}', mimeType, parents: ['${input.folder}'] } },
  answer: { fields: { file: 'id' } },
})

/** The mails go to the account itself, and into its bin at the end. Nobody can make a spreadsheet or a template with an action, so the round does so by itself. */
export const googleWorkspace: Round = {
  asks: { colleague: GUEST, mailbox: MAILBOX },
  mailboxIn: 'person',
  there: {
    'find-events': (_, { day }) => ({ from: day(-30), until: day(60) }),
    'find-free-times': ({ mailbox, colleague, mail }, { day }) => ({ people: whom(mailbox, colleague, mail) && [whom(mailbox, colleague, mail)], minutes: 30, from: day(1), until: day(3), zone: 'UTC' }),
    ...Object.fromEntries(['list-tabs', 'read-rows'].map((name) => [name, ({ file, type }: Readonly<Record<string, any>>) => (/spreadsheet/.test(type ?? '') ? { file } : null)])),
    'find-places': ({ file, type }) => (/\.(document|presentation)$/.test(type ?? '') ? { template: file } : null),
  },
  back: {
    'make-folder': ({ file }, { person }) => ['trash-file', { file, person }],
    'put-file': ({ file }, { person }) => ['trash-file', { file, person }],
    'fill-template': ({ file }, { person }) => ['trash-file', { file, person }],
    'draft-mail': ({ draft }, { person }) => ['delete-draft', { draft, person }],
    'send-mail': ({ mail }, { person }) => ['bin-mail', { mail, person }],
    'answer-mail': ({ mail }, { person }) => ['bin-mail', { mail, person }],
    'make-event': ({ event }, { person }) => ['cancel-event', { event, person }],
  },
  tidies: {
    // https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/trash
    'bin-mail': { right: ['https://www.googleapis.com/auth/gmail.modify'], input: { type: 'object', properties: { mail: TEXT_FIELD, person: PERSON }, required: ['mail'] }, request: { method: 'POST', path: '/users/me/messages/{mail}/trash' } },
    // https://developers.google.com/workspace/drive/api/guides/create-file
    'make-sheet': made('application/vnd.google-apps.spreadsheet'),
    'make-document': made('application/vnd.google-apps.document'),
    // https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate
    'write-into-document': {
      right: DRIVE, input: { type: 'object', properties: { file: TEXT_FIELD, text: TEXT_FIELD, person: PERSON }, required: ['file', 'text'] },
      request: { method: 'POST', at: 'docs', path: '/documents/{file}:batchUpdate', body: { requests: [{ insertText: { location: { index: 1 }, text: '${input.text}' } }] } },
    },
  },
  async run(here) {
    const { read, make, change, start, refused, part, pick, given, isProgram, account, name, mark, at, day } = here
    const who = isProgram ? { person: given('mailbox') } : {}
    const me = isProgram ? given('mailbox') : account.name

    await read('find-people', { words: given('colleague'), ...who })
    await read('find-drives', { ...who })
    const { draft } = await make('draft-mail', { to: [me], subject: name('a draft'), text: 'A check.', ...who })
    await change('delete-draft', { draft, ...who })
    const { mail, conversation } = await make('send-mail', { to: [me], subject: name('a mail'), text: name('a mail & more <b>'), files: [here.file(`${mark}.txt`, 'text/plain', name('a file'))], ...who })
    await read('read-mail', { mail, withFiles: true, ...who }, { has: { subject: name('a mail'), text: (text: string) => text.trim() === name('a mail & more <b>'), files: (all: any[]) => all.length === 1 } })
    await read('find-mails', { subject: name('a mail'), ...who }, { within: '1m', has: has('mail', mail) })
    await start('mail-came', { ...who }, { mail }, { within: '2m' })
    const answer = await make('answer-mail', { mail, to: [me], text: name('an answer'), ...who })
    await read('read-conversation', { conversation, ...who }, { has: has('mail', answer.mail) })
    await part(async () => {
      const { label } = pick(await read('find-labels', { ...who }), (one: any) => one.label === 'STARRED', 'the label of a star')
      await change('add-labels', { mail, labels: [label], ...who })
      await read('read-mail', { mail, ...who }, { has: { labels: (all: string[]) => all.includes(label) } })
      await change('take-labels-off', { mail, labels: [label], ...who })
    })

    const { event } = await make('make-event', { title: name('an event'), from: at(1_440), until: at(1_500), where: 'Room 1', text: 'A check.', isMeeting: true, ...who })
    await read('read-event', { event, ...who }, { has: { title: name('an event'), where: 'Room 1' } })
    await read('find-events', { from: at(1_380), until: at(1_560), ...who }, { has: has('event', event) })
    await part(async () => {
      await change('change-event', { event, title: name('a changed event'), addGuests: [given('colleague')], ...who }, { has: { title: name('a changed event'), guests: (all: any[]) => all.length > 0 } })
      await change('change-event', { event, removeGuests: [given('colleague')], ...who })
    })
    await read('find-free-times', { people: [me], minutes: 30, from: at(1_440), until: at(3 * 1_440), zone: 'UTC', ...who }, { has: (all: any[]) => all.every((one) => one.minutes >= 30) })
    const { event: whole } = await make('make-event', { title: name('a whole day'), from: `${day(3)}T00:00:00Z`, until: `${day(4)}T00:00:00Z`, isAllDay: true, zone: 'UTC', ...who }, { has: { isAllDay: true } })
    await change('cancel-event', { event: whole, ...who })

    const folder = await filesRound(here, { who, found: '2m', isKept: true, company: { domain: String(me).slice(String(me).lastIndexOf('@') + 1), may: 'read' }, restore: (file) => ({ file }) })
    await part(async () => {
      const { file } = await change('make-sheet', { name: name('a sheet'), folder, ...who })
      const { tab } = pick(await read('list-tabs', { file, ...who }), always, 'a tab')
      await change('change-cells', { file, tab, cells: [{ row: 1, column: 'A', text: 'Name' }, { row: 1, column: 'B', text: 'Amount' }], ...who })
      await change('add-rows', { file, tab, rows: [{ cells: [{ column: 'Name', text: name('a row') }, { column: 'Amount', text: '3' }] }], ...who })
      await read('read-rows', { file, tab, ...who }, { has: (all: any[]) => all.some((one) => one.values[0] === name('a row')) })
      const { cells } = await change('change-cells', { file, tab, cells: [{ row: 2, column: 'Name', text: name('a changed row') }], ...who })
      await change('put-cells-back', { file, tab, cells, ...who })
      await read('read-rows', { file, tab, ...who }, { has: (all: any[]) => all.some((one) => one.values[0] === name('a row')) })
    })
    await part(async () => {
      const { file: template } = await change('make-document', { name: name('a template'), folder, ...who })
      await change('write-into-document', { file: template, text: `${name('a text')} for {{customer}}`, ...who })
      await read('find-places', { template, ...who }, { has: has('place', 'customer') })
      const filled = await make('fill-template', { template, name: name('a filled template'), values: [{ place: 'customer', value: 'Kim' }], folder, ...who })
      await read('read-file-facts', { file: filled.file, ...who }, { has: { name: name('a filled template'), kind: 'document' } })
    })
    await refused('read-event', { event: 'nexgilecheck4711nowhere', ...who }, 'not_found')
  },
}
