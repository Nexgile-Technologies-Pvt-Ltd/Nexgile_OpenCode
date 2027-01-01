import type { Round } from '../round.ts'
import { always, has, ownField, TEXT } from './help.ts'

export const notion: Round = {
  back: {
    ...Object.fromEntries(['make-page', 'make-row', 'copy-page', 'make-row-from-template'].map((name) => [name, ({ page }: any) => ['trash-page', { page }] as const])),
    'make-database': ({ database }) => ['trash-database', { database }],
  },
  ownNames: ['properties'],
  async run(here) {
    const { read, make, change, start, choices, fields, pick, part, name, file, wait } = here
    const { value: database } = pick(await choices('database'), always, 'a database')
    const { value: field } = pick(await choices('field', { database }), always, 'a field with choices')
    await choices('value', { database, field })
    const kind = await fields(database)
    await read('find-databases', {})
    await read('read-database', { database })
    await read('find-rows', { database })

    const { page: parent } = pick(await read('find-pages', { withoutRows: true }), (one: any) => one.database === null, 'a page')
    const { page } = await make('make-page', { parent, title: name('a page'), text: '# A heading\n\nA **bold** word.' })
    await read('read-page', { page }, { has: { title: name('a page'), isInTrash: false } })
    await change('rename-page', { page, title: name('a page, changed') })
    await change('change-text', { page, addText: 'One more line.' })
    await read('read-page', { page }, { has: { title: name('a page, changed'), text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })
    await part(async () => {
      const { comment } = await change('write-comment', { page, text: name('a comment') })
      await read('read-comments', { page }, { has: has('comment', comment) })
      await start('comment-written', { page, alsoOwn: true }, { comment })
      const answer = await change('answer-comment', { page, comment, text: name('an answer') })
      await change('delete-comment', { page, comment: answer.comment })
      await change('delete-comment', { page, comment })
    })
    await part(async () => {
      const added = await change('add-file', { page, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-file', { page, file: added.file }, { holds: name('a file') })
      await change('remove-file', { page, file: added.file })
    })
    await part(async () => {
      const { blocks } = await change('add-blocks', { page, text: `- [ ] ${name('a thing to do')}\n\nOne more **block**.` })
      await read('read-blocks', { page }, { has: has('block', blocks[0]) })
      await change('change-block', { page, block: blocks[0], isDone: true })
      await change('delete-block', { page, blocks: [blocks[1]] })
      await change('restore-block', { page, blocks: [blocks[1]] })
      await make('copy-page', { page, title: name('a copy') })
    })
    await part(async () => {
      const { database: made } = await make('make-database', { parent: page, name: name('a database'), columns: [{ name: 'Country', kind: 'choice', choices: ['Germany', 'France'] }, { name: 'Days', kind: 'text' }] })
      await change('change-database', { database: made, name: name('a database, changed'), about: name('what it is for') })
      await change('add-column', { database: made, name: 'Budget', kind: 'number', format: 'euro' })
      await change('change-column', { database: made, column: 'Days', kind: 'number', name: 'Number of days' }, { has: { kind: 'number', lost: 0 } })
      await change('delete-column', { database: made, column: 'Budget' })
      await change('trash-database', { database: made })
      await change('restore-database', { database: made })
    })
    await part(async () => void (await read('list-people', {})))
    await part(async () => {
      const inside = await make('make-page', { parent: page, title: name('a page below it') })
      await change('move-page', { page: inside.page, toPage: parent })
      await change('trash-page', { page: inside.page })
      await change('restore-page', { page: inside.page })
    })
    await part(async () => {
      const row = await make('make-row', { database, title: name('a row'), text: 'Some words.' })
      await read('read-row', { database, page: row.page }, { has: { title: name('a row') } })
      // it tells a time to the minute, so a change in the minute of the first one is none
      await wait(70)
      await change('change-row', { database, page: row.page, title: name('a row, changed'), more: ownField(kind, here) })
      await start('row-made', { database, alsoOwn: true }, { page: row.page })
      await start('row-changed', { database, alsoOwn: true }, { page: row.page })
    })
    await part(async () => {
      const { template } = pick(await read('list-templates', { database }), always, 'a template')
      const row = await make('make-row-from-template', { database, title: name('a row from a template'), template })
      await read('read-row', { database, page: row.page }, { has: { title: name('a row from a template') } })
      // Notion puts the text of the template there some moments later
      await wait(5)
      await read('read-row', { database, page: row.page }, { has: { isInTrash: false } })
    })
    await read('find-pages', { words: name('a page') }, { within: '2m', has: has('page', page) })
  },
}
