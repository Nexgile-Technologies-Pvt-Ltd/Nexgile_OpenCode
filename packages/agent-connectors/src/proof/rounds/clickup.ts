import type { Round } from '../round.ts'
import { always, has, ownField, TEXT } from './help.ts'

export const clickup: Round = {
  back: { 'make-task': ({ task }) => ['delete-task', { task }] },
  async run(here) {
    const { account, read, make, change, start, choices, fields, refused, pick, part, name, at, file, wait } = here
    const lists = await choices('list')
    const { value: list } = pick(lists, always, 'a list')
    const states = await choices('state', { list })
    const { value: tag } = pick(await choices('tag', { list }), always, 'a tag')
    const kind = await fields('task')
    await read('find-lists', {})
    await read('read-list', { list })

    const { task } = await make('make-task', { list, title: name('a task'), text: 'A **bold** word.', priority: 'high', due: at(3 * 1_440) })
    await read('read-task', { task }, { has: { title: name('a task'), priority: 'high' } })
    await start('task-made', { list, alsoOwn: true }, { task })
    // what is changed in the first two seconds belongs to the new task, and nothing tells it
    await wait(3)
    await change('change-task', { task, title: name('a task, changed'), addText: 'One more line.', state: pick(states, always, 'a state').value, addPeople: [account.id], priority: 'low' })
    await read('read-task', { task }, { has: { title: name('a task, changed'), priority: 'low', people: (all: unknown[]) => all.length === 1 } })
    await start('task-changed', { list }, { task })
    await change('fill-in-field', { task, more: ownField(kind, here) })
    await part(async () => {
      await change('add-tag', { task, tag })
      await change('remove-tag', { task, tag })
    })
    await part(async () => {
      const { comment } = await change('write-comment', { task, text: name('a comment') })
      await change('write-comment', { task, text: name('an answer'), answerTo: comment })
      await read('read-comments', { task }, { has: has('comment', comment) })
      await start('comment-written', { list, alsoOwn: true }, { comment })
      await change('delete-comment', { task, comment })
    })
    await part(async () => {
      const added = await change('add-file', { task, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-file', { task, file: added.file }, { holds: name('a file') })
      await change('remove-file', { task, file: added.file })
    })
    const { value: other } = pick(lists, (one: any) => one.value !== list, 'a second list')
    await change('move-task', { task, list: other, state: pick(await choices('state', { list: other }), always, 'a state').value })
    await start('task-moved', {}, { task })
    await read('find-tasks', { words: name('a task') }, { within: '2m', has: has('task', task) })

    const gone = await make('make-task', { list, title: name('one that goes at once') })
    await change('delete-task', { task: gone.task })
    await refused('read-task', { task: gone.task }, 'not_found')
  },
}
