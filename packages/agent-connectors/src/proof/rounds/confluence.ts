import type { Round } from '../round.ts'
import { always, has, TEXT } from './help.ts'

/** Confluence Cloud, and Confluence on a server of the company. */
export const confluence: Round = {
  back: { 'make-page': ({ page }) => ['delete-page', { page }] },
  async run({ read, make, change, start, choices, pick, part, name, file, mark }) {
    const { value: space } = pick(await choices('space'), always, 'a space')
    await read('find-spaces', {})
    await read('find-people', { words: 'a' })

    const { page } = await make('make-page', { space, title: name('a page'), text: '# A heading\n\nA **bold** word.' })
    await read('read-page', { page }, { has: { title: name('a page') } })
    await change('change-page', { page, title: name('a page, changed'), addText: 'One more line.', note: name('a note') })
    await read('read-page', { page }, { has: { title: name('a page, changed'), text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })
    await part(async () => {
      const label = mark.toLowerCase().replaceAll(' ', '-')
      await change('add-labels', { page, labels: [label] })
      await read('read-page', { page }, { has: { labels: (all: string[]) => all.includes(label) } })
      await change('remove-label', { page, label })
    })
    await part(async () => {
      const { comment } = await change('write-comment', { page, text: name('a comment') })
      await change('write-comment', { page, text: name('an answer'), answers: comment })
      await read('read-comments', { page }, { has: has('comment', comment) })
      await start('comment-written', { space, alsoOwn: true }, { comment }, { within: '2m' })
      await change('delete-comment', { comment })
    })
    await part(async () => {
      const added = await change('add-file', { page, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-files', { page }, { has: has('file', added.file) })
      await read('read-file', { file: added.file }, { holds: name('a file') })
      await change('replace-file', { page, file: added.file, content: file('Nexgile check.txt', TEXT, name('another file')) })
      await read('read-file', { file: added.file }, { holds: name('another file') })
      await change('remove-file', { page, file: added.file })
    })
    await part(async () => {
      const below = await make('make-page', { space, title: name('a page below it'), below: page })
      await read('read-below', { page }, { has: has('page', below.page) })
      await change('delete-page', { page: below.page })
      await change('restore-page', { page: below.page })
    })
    await start('page-made', { space, alsoOwn: true }, { page }, { within: '2m' })
    await start('page-changed', { space, alsoOwn: true }, { page }, { within: '2m' })
    await read('find-pages', { title: name('a page, changed') }, { within: '2m', has: has('page', page) })
  },
}
