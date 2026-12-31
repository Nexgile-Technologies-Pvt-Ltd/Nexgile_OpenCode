import { about, type Here, type Round } from '../round.ts'
import { always, has, ownField, TEXT } from './help.ts'

/** Everything about a board of our own: it is made, filled, changed, closed, and deleted at the end. */
async function ofBoard({ account, read, make, change, start, choices, given, pick, part, name, at }: Here): Promise<void> {
  const { value: workspace } = pick(await choices('workspace'), always, 'a workspace')
  await read('list-workspaces', {})
  await read('find-people', { workspace })
  const { board, lists } = await make('make-board', { name: name('a board'), workspace, about: 'A **check**.', lists: ['First', 'Second'] })
  await read('read-board', { board }, { has: { name: name('a board'), lists: (all: any[]) => all.map((one) => one.name).join() === 'First,Second' } })
  await start('board-made', { alsoOwn: true }, { board })
  const [{ list: first }, { list: second }] = lists as any

  await part(async () => {
    const { list } = await change('make-list', { board, name: name('a list'), after: 'First' })
    await change('rename-list', { board, list, name: name('a list, changed'), position: 'last' })
    await read('read-board', { board }, { has: { lists: (all: any[]) => all.at(-1)?.name === name('a list, changed') } })
    await change('archive-list', { board, list })
    await change('open-list-again', { board, list })
  })
  const { card } = await make('make-card', { board, list: first, title: name('a card of the board') })
  await part(async () => {
    await change('move-all-cards', { board, list: first, toList: second })
    await read('read-card', { card }, { has: { list: second } })
    const copy = await make('copy-card', { card, title: name('a copy of the card') })
    await read('read-card', { card: copy.card }, { has: { title: name('a copy of the card') } })
  })
  await part(async () => {
    await change('change-board', { board, name: name('a board, changed'), color: 'green', votedBy: 'people' })
    await change('vote-for-card', { card })
    await read('read-votes', { card }, { has: { votes: 1, people: (all: any[]) => all[0]?.person === account.id } })
    await change('take-vote-back', { card })
  })
  await part(async () => {
    const { checklist } = await change('add-checklist', { card, title: name('steps') })
    const { item } = await change('add-checklist-item', { card, checklist, title: name('a step'), due: at(1_440) })
    await change('change-checklist-item', { card, item, isDone: true })
    await start('item-done', { board, alsoOwn: true }, { item })
    const made = await make('item-becomes-card', { card, item, list: first })
    await read('read-card', { card: made.card }, { has: { title: name('a step'), isDone: true } })
  })
  await part(async () => {
    const { label } = await change('make-label', { board, name: name('a label'), color: 'purple' })
    await change('change-label', { board, label, name: name('a label, changed'), color: 'pink' })
    await change('delete-label', { board, label })
  })
  await part(async () => {
    const people = [given('colleague')]
    await change('add-people-to-board', { board, people, may: 'change' })
    await change('remove-people-from-board', { board, people })
  })
  await part(async () => {
    const { field } = await change('make-own-field', { board, name: name('a field'), kind: 'choice', choices: ['One', 'Two'] })
    await choices('field', { board }, { has: about(field, (all: any[]) => all.some((one) => one.title === name('a field'))) })
    const { choice } = await change('add-choice-to-own-field', { board, field, name: 'Three' })
    await change('remove-choice-of-own-field', { board, field, choice })
    await change('delete-own-field', { board, field })
  })
  await part(async () => {
    await read('read-history-of-board', { board }, { has: about(card, (all: any[]) => all.some((one) => one.card === card && one.deed === 'made')) })
    await read('find-anything', { words: name('a card of the board'), kinds: ['card'] }, { within: '2m', has: has('number', card) })
    const copy = await make('copy-board', { board, name: name('a copy of the board'), workspace, withCards: false })
    await read('read-board', { board: copy.board }, { has: { name: name('a copy of the board') } })
  })
  await change('close-board', { board })
  await change('open-board-again', { board })
}

export const trello: Round = {
  asks: { colleague: { title: { en: 'The account of somebody who may see a board of the check for a moment, such as @mia. Trello tells them', de: 'Das Konto von jemandem, der ein Board der Prüfung kurz sehen darf, etwa @mia. Trello sagt es der Person' }, example: '@mia' } },
  back: {
    'make-card': ({ card }) => ['delete-card', { card }], 'copy-card': ({ card }) => ['delete-card', { card }], 'item-becomes-card': ({ card }) => ['delete-card', { card }],
    'make-board': ({ board }) => ['remove-board', { board }], 'copy-board': ({ board }) => ['remove-board', { board }],
  },
  tidies: {
    // Trello takes a board away for good, so no agent gets this. https://developer.atlassian.com/cloud/trello/rest/api-group-boards/#api-boards-id-delete
    'remove-board': { right: ['write:board:trello'], input: { type: 'object', properties: { board: { type: 'string', maxLength: 30 } }, required: ['board'] }, request: { method: 'DELETE', path: '/boards/{board}' } },
  },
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
    await ofBoard(here)
  },
}
