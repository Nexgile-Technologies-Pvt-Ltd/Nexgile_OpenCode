import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Here, Input, Round } from '../round.ts'
import { filesRound, GUEST, MAILBOX, whom } from './files.ts'
import { always, has, POINT } from './help.ts'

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

/** The mails go to the account itself, and into its bin at the end. Nobody can make a spreadsheet with an action, so the round does so by itself. */
export const googleWorkspace: Round = {
  asks: { colleague: GUEST, mailbox: MAILBOX },
  mailboxIn: 'person',
  there: {
    'find-events': (_, { day }) => ({ from: day(-30), until: day(60) }),
    'find-free-times': ({ mailbox, colleague, mail }, { day }) => ({ people: whom(mailbox, colleague, mail) && [whom(mailbox, colleague, mail)], minutes: 30, from: day(1), until: day(3), zone: 'UTC' }),
    ...Object.fromEntries(['list-tabs', 'read-rows'].map((name) => [name, ({ file, type }: Readonly<Record<string, any>>) => (/spreadsheet/.test(type ?? '') ? { file } : null)])),
    'find-places': ({ file, type }) => (/\.(document|presentation)$/.test(type ?? '') ? { template: file } : null),
    ...Object.fromEntries(['read-document', 'save-as', 'document-changed'].map((name) => [name, ({ file, type }: Readonly<Record<string, any>>) => (/\.document$/.test(type ?? '') ? { document: file } : null)])),
    'find-in-document': ({ file, type }) => (/\.document$/.test(type ?? '') ? { document: file, find: 'a' } : null),
  },
  back: {
    'make-folder': ({ file }, { person }) => ['trash-file', { file, person }],
    'put-file': ({ file }, { person }) => ['trash-file', { file, person }],
    'fill-template': ({ file }, { person }) => ['trash-file', { file, person }],
    'draft-mail': ({ draft }, { person }) => ['delete-draft', { draft, person }],
    'send-mail': ({ mail }, { person }) => ['bin-mail', { mail, person }],
    'answer-mail': ({ mail }, { person }) => ['bin-mail', { mail, person }],
    'make-event': ({ event }, { person }) => ['cancel-event', { event, person }],
    'make-document': ({ file }, { person }) => ['trash-made-document', { file, person }],
    'copy-document': ({ file }, { person }) => ['trash-file', { file, person }],
    'make-task': ({ task }, { person }) => ['delete-task', { task, person }],
    'make-task-list': ({ list }, { person }) => ['delete-task-list', { list, person }],
  },
  tidies: {
    // https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/trash
    'bin-mail': { right: ['https://www.googleapis.com/auth/gmail.modify'], input: { type: 'object', properties: { mail: TEXT_FIELD, person: PERSON }, required: ['mail'] }, request: { method: 'POST', path: '/users/me/messages/{mail}/trash' } },
    // https://developers.google.com/workspace/drive/api/guides/create-file
    'make-sheet': made('application/vnd.google-apps.spreadsheet'),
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
      const { file: template } = await make('make-document', { name: name('a template'), text: `${name('a text')} for {{customer}}`, folder, ...who })
      await read('find-places', { template, ...who }, { has: has('place', 'customer') })
      const filled = await make('fill-template', { template, name: name('a filled template'), values: [{ place: 'customer', value: 'Kim' }], folder, ...who })
      await read('read-file-facts', { file: filled.file, ...who }, { has: { name: name('a filled template'), kind: 'document' } })
    })
    await part(() => documents(here, folder, who))
    await part(async () => {
      const { list } = await make('make-task-list', { title: name('a list'), ...who })
      await read('list-task-lists', { ...who }, { has: has('list', list) })
      const { task } = await make('make-task', { title: name('a task'), note: 'A check.', due: day(0), list, ...who })
      await start('task-due', { list, zone: 'UTC', ...who }, { task }, { within: '2m' })
      const { task: other } = await make('make-task', { title: name('another task'), list, behind: task, ...who })
      await read('find-tasks', { list, words: name('a task'), ...who }, { has: has('task', task) })
      const { before } = await change('change-task', { task, title: name('a changed task'), due: day(2), ...who }, { has: { title: name('a changed task'), due: day(2) } })
      await change('put-task-back', { task, before, ...who }, { has: { title: name('a task'), due: day(0) } })
      await change('finish-task', { task, ...who }, { has: { isDone: true } })
      await change('open-task-again', { task, ...who }, { has: { isDone: false } })
      const { before: place } = await change('move-task', { task, below: other, ...who }, { has: { below: other } })
      await change('move-task-back', { task, before: place, ...who }, { has: { below: null } })
      await change('delete-task', { task: other, ...who })
      await change('bring-task-back', { task: other, ...who }, { has: { title: name('another task') } })
    })
    await refused('read-event', { event: 'nexgilecheck4711nowhere', ...who }, 'not_found')
  },
}

/** A document with everything that an action can change, and what people write beside it. */
async function documents({ read, make, change, start, refused, part, pick, name, file }: Here, folder: any, who: Input): Promise<void> {
  const TABLE = '| Item | Price |\n| --- | --- |\n| Ink | 7 |'
  const { document } = await make('make-document', { name: name('a document'), text: `# ${name('a title')}\n\nThe price for 200 pieces is **9,400 EUR**.\n\n${TABLE}\n\nThe end.`, folder, ...who })
  const all = { document, ...who }
  const at = async (words: string): Promise<any> => pick((await read('find-in-document', { find: words, ...all })).places, always, 'a paragraph in a document').block
  await read('read-document', { marks: false, ...all }, { has: { text: (text: string) => text.includes('**9,400 EUR**') && text.includes('| Ink | 7 |') } })
  await start('document-changed', { document, own: true, quiet: 0, ...who }, { document }, { within: '2m' })

  await part(async () => {
    const { before } = await change('replace-text', { find: '9,400', text: '9,900', ...all }, { has: { count: 1 } })
    await read('read-document', { marks: false, ...all }, { has: { text: (text: string) => text.includes('**9,900 EUR**') } })
    await change('put-text-back', { before, ...all })
    await read('find-in-document', { find: '9,400 EUR', ...all }, { has: { count: 1 } })
  })
  await part(async () => {
    const { blocks } = await change('insert-text', { block: await at('The price for'), text: 'A new line.', ...all })
    await change('change-look', { block: pick(blocks, always, 'a paragraph in a document'), isItalic: true, ...all })
    await read('read-document', { marks: false, ...all }, { has: { text: (text: string) => text.includes('*A new line.*') } })
    await change('delete-block', { block: await at('A new line'), ...all })
    await read('find-in-document', { find: 'A new line', ...all }, { has: { count: 0 } })
    await change('add-page-break', { block: await at('The end'), where: 'before', ...all })
  })
  await part(async () => {
    await change('add-table', { head: ['Day', 'Hours'], rows: [['Monday', '8']], ...all })
    const { rows } = await change('add-table-row', { block: await at('Ink'), rows: [{ cells: [{ column: 'Item', text: 'Paper' }] }], ...all })
    await change('change-table-cell', { row: pick(rows, always, 'a row of a table'), column: 'Price', text: '9', ...all })
    const { table } = await change('add-table-column', { block: await at('Paper'), head: 'Tax', ...all })
    await read('read-document', { marks: false, ...all }, { has: { text: (text: string) => text.includes('| Item | Price | Tax |') && text.includes('| Paper | 9 |') } })
    await change('delete-table-column', { block: table, column: 'Tax', ...all })
    await change('delete-table-row', { row: await at('Paper'), ...all })
    await read('read-document', { marks: false, ...all }, { has: { text: (text: string) => text.includes(TABLE) } })
  })
  await part(async () => {
    await change('write-header', { text: 'A check', ...all })
    await change('write-footer', { text: 'Page', ...all })
    await change('add-footnote', { block: await at('The price for'), behind: '200 pieces', text: 'Of all kinds', ...all })
    await change('name-a-place', { block: await at('The price for'), words: '9,400 EUR', name: 'price', ...all })
    await change('fill-named-place', { name: 'price', text: '9,500 EUR', ...all }, { has: { count: 1 } })
    await read('read-document', { ...all }, { has: { places: (places: any[]) => places.some((one) => one.name === 'price'), text: (text: string) => text.includes('**9,500 EUR**') && text.includes('Of all kinds') } })
  })
  await part(async () => {
    const picture = file('Nexgile check.png', 'image/png', POINT)
    await change('insert-picture', { file: picture, width: 10, ...all })
    const { picture: its } = pick((await read('read-document', { ...all })).pictures, always, 'a picture in a document')
    await change('replace-picture', { picture: its, file: picture, ...all })
    await change('put-picture-back', { picture: its, file: picture, ...all })
  })
  await part(async () => {
    const { comment } = await change('write-comment', { block: await at('The end'), words: 'end', text: name('a comment'), ...all })
    const { answer } = await change('answer-comment', { comment, text: name('an answer'), ...all })
    await read('read-document', { comments: 'all', ...all }, { has: { comments: (comments: any[]) => comments.some((one) => one.comment === comment && one.answers.length === 1) } })
    await change('settle-comment', { comment, ...all })
    await change('open-comment-again', { comment, ...all })
    await change('take-answer-back', { comment, answer, ...all })
    await change('take-comment-back', { comment, ...all })
    const { proposals } = await change('propose-change', { find: 'The end.', text: 'The very end.', ...all })
    await read('find-in-document', { find: 'The end.', ...all }, { has: { count: 1 } })
    await change('take-proposal-back', { proposals, ...all })
  })
  await read('save-as', { format: 'text', ...all }, { holds: '200 pieces' })
  const { document: copy } = await make('copy-document', { document, name: name('a copy'), folder, ...who })
  await read('find-in-document', { document: copy, find: '200 pieces', ...who }, { has: { count: 1 } })
  await refused('read-document', { document: 'nexgilecheck4711nowhere', ...who }, 'not_found')
}
