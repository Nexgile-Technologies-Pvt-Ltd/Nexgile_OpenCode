import type { Round } from '../round.ts'
import { always, has, ownField, TEXT } from './help.ts'

export const notion: Round = {
  back: { 'make-page': ({ page }) => ['trash-page', { page }], 'make-row': ({ page }) => ['trash-page', { page }] },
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
      await change('delete-comment', { page, comment })
    })
    await part(async () => {
      const added = await change('add-file', { page, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-file', { page, file: added.file }, { holds: name('a file') })
      await change('remove-file', { page, file: added.file })
    })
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
    await read('find-pages', { words: name('a page') }, { within: '2m', has: has('page', page) })
  },
}
