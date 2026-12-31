import type { Round } from '../round.ts'
import { always, has } from './help.ts'

export const todoist: Round = {
  there: { 'find-tasks': { filter: 'all' } },
  back: { 'make-task': ({ task }) => ['delete-task', { task }] },
  async run({ read, make, change, start, refused, pick, name, day }) {
    const { project } = pick(await read('find-projects', {}), always, 'a project')
    const { task } = await make('make-task', { title: name('a task'), text: 'A **bold** word.', due: day(2), priority: 'high', project })
    await read('read-task', { task }, { has: { title: name('a task'), priority: 'high', due: day(2) } })
    await read('find-tasks', { filter: `search: ${name('a task')}` }, { within: '1m', has: has('task', task) })
    await change('change-task', { task, title: name('a task, changed'), priority: 'medium' })
    await read('read-task', { task }, { has: { title: name('a task, changed'), priority: 'medium' } })
    await change('comment-on-task', { task, text: name('a comment') })
    await change('finish-task', { task })
    await start('task-finished', { project }, { task })
    await change('reopen-task', { task })
    const gone = await make('make-task', { title: name('one that goes at once') })
    await change('delete-task', { task: gone.task })
    await refused('read-task', { task: gone.task }, 'not_found')
  },
}
