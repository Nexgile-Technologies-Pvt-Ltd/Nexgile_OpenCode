/**
 * A small catalogue of ready connections for the examples: what the real one says about a few actions of Todoist. This package knows no
 * system by itself. A test of `@nexgile/agent-connectors` holds these facts against the description they were taken from.
 */
import type { AppActionFacts, AppCatalogue } from '../../apps/index.ts'
import type { DataSchema, ObjectData } from '../../schema/index.ts'

const number = { type: 'string', title: 'Number of the task' } as const
const link = { type: 'string', title: 'Link to the task', format: 'uri' } as const
const priority = { type: 'string', title: 'Priority', enum: ['urgent', 'high', 'medium', 'normal'] } satisfies DataSchema
const TASK: ObjectData = {
  type: 'object',
  properties: {
    task: number, title: { type: 'string', title: 'Title' }, text: { type: 'string', title: 'Text' }, due: { type: 'string', title: 'Due', nullable: true }, priority,
    labels: { type: 'array', title: 'Labels', items: { type: 'string' } }, project: { type: 'string', title: 'Number of the project' }, link,
  },
  required: ['task', 'title', 'priority'],
}
const ONE: ObjectData = { type: 'object', properties: { task: number }, required: ['task'] }
const NOTHING: ObjectData = { type: 'object', properties: {} }

const READ = { version: '1', changes: false, isList: false, takesKey: false, undo: null, rights: [{ name: 'data:read', title: 'Read tasks and projects' }] } satisfies Partial<AppActionFacts>
const CHANGE = { version: '1', changes: true, isList: false, takesKey: true, undo: null, rights: [{ name: 'data:read_write', title: 'Read and change tasks and projects' }] } satisfies Partial<AppActionFacts>

export const EXAMPLE_APPS: AppCatalogue = {
  todoist: {
    name: 'Todoist',
    access: ['itself', 'person'],
    actions: {
      'find-tasks': [{
        ...READ, title: 'Find tasks', isList: true, output: { type: 'array', items: TASK },
        input: { type: 'object', properties: { filter: { type: 'string', title: 'Filter', maxLength: 1024 }, project: { type: 'string', title: 'Number of the project' } }, required: ['filter'] },
      }],
      'read-task': [{ ...READ, title: 'Read a task', input: ONE, output: TASK }],
      'make-task': [{
        ...CHANGE, title: 'Make a task', undo: 'delete-task',
        input: {
          type: 'object',
          properties: {
            title: { type: 'string', title: 'Title', maxLength: 500 }, text: { type: 'string', title: 'Text', maxLength: 16_383 },
            due: { type: 'string', title: 'Due, such as "2027-03-31" or "every friday"', maxLength: 150 }, priority,
            labels: { type: 'array', title: 'Labels', items: { type: 'string' }, maxItems: 100 }, project: { type: 'string', title: 'Number of the project' },
          },
          required: ['title'],
        },
        output: { type: 'object', properties: { task: number, link }, required: ['task'] },
      }],
      'delete-task': [{ ...CHANGE, title: 'Delete a task', input: ONE, output: NOTHING, rights: [{ name: 'data:delete', title: 'Delete tasks' }] }],
      'finish-task': [{ ...CHANGE, title: 'Finish a task', undo: 'reopen-task', input: ONE, output: NOTHING }],
      'reopen-task': [{ ...CHANGE, title: 'Open a finished task again', undo: 'finish-task', input: ONE, output: NOTHING }],
      'comment-on-task': [{
        ...CHANGE, title: 'Comment on a task', output: { type: 'object', properties: { comment: { type: 'string', title: 'Number of the comment' } }, required: ['comment'] },
        input: { type: 'object', properties: { task: number, text: { type: 'string', title: 'Text', maxLength: 15_000 } }, required: ['task', 'text'] },
      }],
    },
    starts: {
      'task-finished': [{
        version: '1', title: 'A task was finished', input: { type: 'object', properties: { project: { type: 'string', title: 'Only this project' } } }, rights: READ.rights,
        output: { type: 'object', properties: { ...TASK.properties, finishedAt: { type: 'string', title: 'Finished at', format: 'date-time' } }, required: ['task', 'title', 'finishedAt'] },
      }],
    },
  },
}
