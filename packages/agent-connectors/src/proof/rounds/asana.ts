import { about, type Round } from '../round.ts'
import { has } from './help.ts'

export const asana: Round = {
  back: { 'make-task': ({ task }) => ['delete-task', { task }] },
  async run({ account, read, make, change, start, choices, fields, refused, pick, part, name, day, file }) {
    const projects = await choices('project')
    const { value: project } = pick(projects, () => true, 'a project')
    const sections = await choices('section', { project })
    const { value: tag } = pick(await choices('tag'), () => true, 'a tag')
    await fields('task')
    await read('find-projects', {})
    await read('read-project', { project })
    await read('find-people', {})

    const { task } = await make('make-task', { project, title: name('a task'), text: 'Line one\n\n- **bold**', start: day(1), due: day(3) })
    await read('read-task', { task }, { has: { title: name('a task'), due: day(3), isDone: false } })
    await change('change-task', { task, title: name('a task, changed'), addText: 'One more line.', assignee: account.id })
    await read('read-task', { task }, { has: { title: name('a task, changed'), assignee: account.id, text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })

    await part(async () => {
      const { comment } = await change('write-comment', { task, text: name('a comment') })
      await read('read-comments', { task }, { has: about(comment, (all: any[]) => all.some((one) => one.comment === comment && one.text === name('a comment'))) })
      await start('comment-written', { project, alsoOwn: true }, { comment })
      await change('delete-comment', { comment })
    })
    await part(async () => {
      const added = await change('add-file', { task, file: file('Nexgile check.txt', 'text/plain', name('a file')) })
      await read('read-file', { file: added.file }, { holds: name('a file') })
      await change('remove-file', { file: added.file })
    })
    await part(async () => {
      await change('tag-task', { task, tag })
      await read('read-task', { task }, { has: { tags: (all: unknown[]) => all.length === 1 } })
      await change('untag-task', { task, tag })
    })
    await part(async () => {
      const part = await make('make-task', { parent: task, title: name('a part of it') })
      await change('move-task', { task: part.task, project, section: pick(sections, () => true, 'a section').value })
      await start('task-moved', { project, alsoOwn: true }, { task: part.task })
      await change('take-out-of-project', { task: part.task, project })
    })
    await read('find-tasks', { words: name('a task'), project }, { within: '2m', has: has('task', task) })
    await start('task-made', { project, alsoOwn: true }, { task })
    await start('task-changed', { project, alsoOwn: true }, { task })

    const gone = await make('make-task', { project, title: name('one that goes at once') })
    await change('delete-task', { task: gone.task })
    await refused('read-task', { task: gone.task }, 'not_found')
  },
}
