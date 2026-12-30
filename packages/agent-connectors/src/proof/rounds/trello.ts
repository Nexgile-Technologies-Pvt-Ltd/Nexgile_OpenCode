import type { Round } from '../round.ts'
import { always, has, ownField, TEXT } from './help.ts'

export const trello: Round = {
  back: { 'make-card': ({ card }) => ['delete-card', { card }] },
  async run(here) {
    const { account, read, make, change, start, choices, fields, refused, pick, part, name, at, file } = here
    const { value: board } = pick(await choices('board'), always, 'a board')
    const lists = await choices('list', { board })
    const { value: list } = pick(lists, always, 'a list')
    const { value: label } = pick(await choices('label', { board }), always, 'a label')
    const kind = await fields('card')
    await read('find-boards', {})
    const { fields: there } = await read('read-board', { board })

    const { card } = await make('make-card', { board, list, title: name('a card'), text: 'A **bold** word.', due: at(3 * 1_440), position: 'bottom' })
    await read('read-card', { card }, { has: { title: name('a card'), isDone: false, isArchived: false } })
    await change('change-card', { card, title: name('a card, changed'), addText: 'One more line.', isDone: true, addPeople: [account.id], addLabels: [label] })
    await read('read-card', { card }, { has: { title: name('a card, changed'), isDone: true, people: (all: unknown[]) => all.length === 1, labels: (all: unknown[]) => all.length === 1 } })
    await change('fill-in-fields', { card, more: ownField(kind, here, ({ name }) => there.some((one: any) => one.name === name || one.field === name)) })
    await part(async () => {
      const { comment } = await change('write-comment', { card, text: name('a comment') })
      await read('read-comments', { card }, { has: has('comment', comment) })
      await start('comment-written', { board, alsoOwn: true }, { comment })
      await change('delete-comment', { comment })
    })
    await part(async () => {
      const { checklist } = await change('add-checklist', { card, title: name('a list') })
      const { item } = await change('add-checklist-item', { card, checklist, title: name('a point') })
      await change('change-checklist-item', { card, item, isDone: true })
      await change('remove-checklist-item', { card, item })
      await change('remove-checklist', { card, checklist })
    })
    await part(async () => {
      const added = await change('add-file', { card, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-file', { card, file: added.file }, { holds: name('a file') })
      await change('remove-file', { card, file: added.file })
      await change('add-link', { card, link: 'https://example.com/', title: name('a link') })
    })
    await change('move-card', { card, list: pick(lists, (one: any) => one.value !== list, 'a second list').value, position: 'bottom' })
    await start('card-made', { board, alsoOwn: true }, { card })
    await start('card-changed', { board, alsoOwn: true }, { card })
    await start('card-moved', { board, alsoOwn: true }, { card })
    await read('find-cards', { words: name('a card'), board }, { within: '2m', has: has('card', card) })

    const gone = await make('make-card', { board, list, title: name('one that goes at once') })
    await change('delete-card', { card: gone.card })
    await refused('read-card', { card: gone.card }, 'not_found')
  },
}
