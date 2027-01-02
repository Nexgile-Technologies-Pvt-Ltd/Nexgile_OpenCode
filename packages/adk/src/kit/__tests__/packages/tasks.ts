/** packages/agent-spec/fixtures/v1/tasks in TypeScript: a system of the catalogue of ready connections, with reads, actions and a start. */
import { action, agentPackage, boolean, list, not, object, optional, policy, read, role, testCase, text, workflow, type ActionEntry } from '@nexgile/adk'

const LEAD = role('purchasing-lead')
const LIVE = { state: 'approved', source: { kind: 'service', ref: 'todoist' }, owner: LEAD, valid: { from: '2027-01-01', until: null } } as const

const task = object('task', {
  title: 'Task',
  description: 'Something that a person of purchasing has to do.',
  key: ['task'],
  fields: { task: text({ title: 'Number of the task' }), title: 'text', due: 'text' },
  ...LIVE,
})

const ORDER = { order: text({ minLength: 1, maxLength: 40 }) } as const
const ONE = { ...ORDER, task: text({ minLength: 1, maxLength: 100 }) } as const

const openTasks = read('open-tasks', {
  title: 'Open tasks about an order',
  object: task,
  connection: 'to-do',
  call: ({ input }) => ({ action: 'find-tasks', version: '1', values: { filter: `search: ${input.order}` }, limit: 50 }),
  input: ORDER,
  output: list({ task: 'text', title: 'text', due: optional(text({ nullable: true })) }, { maxItems: 50 }),
  ...LIVE,
})
const oneTask = read('one-task', {
  title: 'Read a task',
  object: task,
  connection: 'to-do',
  call: { action: 'read-task', version: '1' },
  input: { task: ONE.task },
  output: { task: 'text', title: 'text' },
  ...LIVE,
})

const CHANGE = {
  object: task,
  connection: 'to-do',
  keySentAs: 'connection',
  limit: { countOf: 'actions', max: 200, per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'A task on a list costs nothing and is taken away again.' },
  ...LIVE,
} as const

const addTask = action('add-task', {
  ...CHANGE,
  title: 'Add a task',
  // the order and the title go in by their names
  call: { action: 'make-task', version: '1', values: { priority: 'high' } },
  input: { order: text({ title: 'Number of the order', minLength: 1, maxLength: 40 }), title: text({ maxLength: 200 }), due: optional(text({ title: 'Until when', maxLength: 40 })) },
  output: { task: 'text' },
  effect: 'reversible',
  undo: () => removeTask,
  key: ({ input }) => [input.order],
  check: { read: openTasks, expect: ({ output }) => output.length().above(0), times: ({ output }) => output.length() },
  unansweredLetter: 'send',
})
const removeTask = action('remove-task', {
  ...CHANGE,
  title: 'Take a task away',
  call: { action: 'delete-task', version: '1' },
  input: ONE,
  effect: 'final',
  key: ({ input }) => [input.task],
  check: { read: openTasks, expect: ({ output }) => output.length().is(0) },
})
const tickOff = action('tick-off', {
  ...CHANGE,
  title: 'Tick a task off',
  call: { action: 'finish-task', version: '1' },
  input: ONE,
  effect: 'reversible',
  undo: () => openAgain,
  key: ({ run, input }) => [run.caseId, input.task],
  check: { read: openTasks, expect: ({ output }) => output.length().is(0) },
})
const openAgain: ActionEntry<typeof ONE> = action('open-again', {
  ...CHANGE,
  title: 'Open a task again',
  call: { action: 'reopen-task', version: '1' },
  input: ONE,
  effect: 'reversible',
  undo: tickOff,
  key: ({ run, input }) => [run.caseId, input.task],
  check: { read: openTasks, expect: ({ output }) => output.length().above(0) },
})

const rights = policy('follow-up', ['open-tasks', 'one-task', 'add-task', 'tick-off'].map((id) => `permit (principal == Workflow::"follow-up", action == Action::"${id}", resource);\n`).join('\n'))

const followUp = workflow(
  'follow-up',
  {
    title: 'Follow up a late order',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.order, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-shop', kind: 'api' }],
    input: { order: text({ title: 'Number of the order', minLength: 1, maxLength: 40 }), arrived: boolean({ title: 'Has it arrived?' }) },
    deadline: '1d',
  },
  (w) => {
    const look = w.read('look', openTasks, { order: w.input.order }, { title: 'Look for a task' })
    w.choose('what-to-do', {
      title: 'Is there something to do?',
      branches: {
        ask: {
          title: 'It is late, and nobody asks',
          when: not(w.input.arrived).and(look.output.length().is(0)),
          steps: (late) => {
            const add = late.action('add', addTask, { order: w.input.order, title: `Ask the supplier about order ${w.input.order}`, due: 'tomorrow' }, { title: 'Add a task', onFailure: 'stop' })
            late.end('added', { title: 'Somebody asks', message: `Task ${add.output.task} is on the list.` })
          },
        },
        done: {
          title: 'It has arrived, and somebody still has the task',
          when: w.input.arrived.and(look.output.length().above(0)),
          steps: (arrived) => {
            arrived.each('each-task', look.output, { title: 'Each task about the order', atOnce: 1, max: 50 }, (one, item) => {
              one.action('tick', tickOff, { order: w.input.order, task: item.task }, { title: 'Tick it off', onFailure: 'stop' })
            })
            arrived.end('ticked-off', { id: 'finished', title: 'Done', message: 'Nobody has to ask any more.' })
          },
        },
      },
      otherwise: { steps: (rest) => rest.end('nothing', { title: 'Nothing to do', message: 'The list is right as it is.' }) },
    })
  },
)

const afterATask = workflow(
  'after-a-task',
  {
    title: 'After a task is finished',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.task, keep: '30d' },
    triggers: [
      {
        id: 'task-done',
        title: 'Somebody has finished a task',
        kind: 'app',
        connection: 'to-do',
        start: 'task-finished',
        version: '1',
        with: { project: '6X2AZS7YUDKENV63' },
        input: ({ output }) => ({ name: output.title }),
        // a task that is opened again and finished again is a case of its own
        caseKey: '${run.id}',
        about: '${input.name}',
        // the same task finished again and again, as a program does it that goes wrong
        from: '${input.task}',
        limit: { atOnce: 5, perHour: 200, inARow: 10, perSender: 20 },
        thanks: 'begin',
        sameLetter: 'join',
        tryAgain: { times: 3 },
      },
      { id: 'by-hand', kind: 'manual' },
    ],
    input: { task: text({ title: 'Number of the task', minLength: 1, maxLength: 100 }), name: text({ title: 'What it was about', maxLength: 500 }), finishedAt: optional('date-time') },
    deadline: '1d',
  },
  (w) => w.end('noted', { title: 'Somebody has done it', message: `"${w.input.name}" is done.` }),
)

const lateOrder = testCase('late-order', {
  title: 'A late order gives one task',
  workflow: followUp,
  input: { order: 'LO-4711', arrived: false },
  expect: { result: 'added', actions: [{ action: addTask, times: 1, with: { order: 'LO-4711' } }] },
})

export default agentPackage({
  name: 'tasks',
  version: '1.0.0',
  title: 'Follow up late orders',
  description: 'When an order is late, somebody has a task to ask the supplier. One order has one task, however often it is reported.',
  owner: LEAD,
  connections: { 'to-do': { kind: 'app', app: 'todoist', title: 'The task list of purchasing', access: 'itself' } },
  // nothing in a workflow names the read of one task: it is there for an agent
  contents: [followUp, afterATask, oneTask, rights, lateOrder],
})
