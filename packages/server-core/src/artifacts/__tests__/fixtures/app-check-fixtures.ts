/**
 * Fixture apps for the render check of app artifacts (ART-73, #315): one clean app, and the same app
 * with one fault each (it throws on load, it renders nothing, a button throws on a click, a list has
 * no keys). Each faulty fixture should give its own finding and no other; the clean one none.
 */

interface Variant {
  /** The list of tasks as the app's first render reads it. */
  tasks?: string
  /** The list's items. */
  item?: string
  /** The Archive button's handler. */
  archive?: string
  /** What App returns, in place of the whole app. */
  body?: string
}

/** A task list as the model would write one: a heading, a summary, a form, the list and its actions. */
export function taskApp(variant: Variant = {}): string {
  const tasks = variant.tasks ?? 'TASKS'
  const item = variant.item ?? `<li key={task.id} className="ui-row" style={{ justifyContent: 'space-between' }}>
              <span>{task.title}</span>
              <Badge tone={task.done ? 'good' : 'accent'}>{task.done ? 'Done' : 'Open'}</Badge>
            </li>`
  const archive = variant.archive ?? '() => setTasks(tasks.filter(task => !task.done))'
  return `import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Badge, Button, Card, Container, Input, Kpi, Kpis, Stack } from '@nexgile/ui'

type Task = { id: number; title: string; done: boolean }

const TASKS: Task[] = [
  { id: 1, title: 'Draft the launch plan', done: true },
  { id: 2, title: 'Book the venue for the team day', done: false },
  { id: 3, title: 'Send the survey to every customer', done: false },
]

export default function App() {
  const source = ${tasks}
  const [tasks, setTasks] = useState<Task[]>(source)
  const [title, setTitle] = useState('')
  const open = tasks.filter(task => !task.done).length
  ${variant.body ? `return ${variant.body}` : ''}
  return (
    <Container>
      <Stack gap={5}>
        <header>
          <h1 className="ui-display">Team tasks</h1>
          <p className="ui-lead">What the team is doing this week, and what is still open before the launch on Friday.</p>
        </header>
        <Kpis>
          <Kpi label="Open" value={String(open)} />
          <Kpi label="Done" value={String(tasks.length - open)} />
        </Kpis>
        <Card title="Add a task" description="Each task gets its own line in the list below.">
          <Stack gap={3}>
            <Input aria-label="New task" placeholder="What needs doing?" value={title} onChange={event => setTitle(event.target.value)} />
            <Button
              variant="primary"
              onClick={() => {
                if (!title.trim()) return
                setTasks([...tasks, { id: Date.now(), title: title.trim(), done: false }])
                setTitle('')
              }}
            >
              <Plus size={16} aria-hidden="true" /> Add task
            </Button>
          </Stack>
        </Card>
        <Card title="This week" actions={<Button onClick={${archive}}>Archive done</Button>}>
          <ul className="ui-stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {tasks.map(task => (
            ${item}
            ))}
          </ul>
        </Card>
      </Stack>
    </Container>
  )
}
`
}

export const CLEAN_APP = taskApp()

/** The data it reads on its first render is not there. */
export const THROWS_ON_LOAD_APP = taskApp({ tasks: `(undefined as unknown as { list: Task[] }).list` })

/** App returns nothing. */
export const EMPTY_APP = taskApp({ body: 'null' })

/** Archive done throws. */
export const THROWS_ON_CLICK_APP = taskApp({ archive: `() => { throw new Error('No archive is set up for this list') }` })

/** The list's items have no key. */
export const KEY_WARNING_APP = taskApp({
  item: `<li className="ui-row" style={{ justifyContent: 'space-between' }}>
              <span>{task.title}</span>
              <Badge tone={task.done ? 'good' : 'accent'}>{task.done ? 'Done' : 'Open'}</Badge>
            </li>`,
})

/** A 400-line app: the clean app's list made long, with 64 helpers and a button per row. */
export function longApp(): string {
  const helpers: string[] = []
  for (let i = 0; i < 64; i++) {
    helpers.push(`function label${i}(task: Task): string {`, `  const words = task.title.split(' ')`, `  return words.slice(0, ${(i % 5) + 1}).join(' ') + ' (${i})'`, `}`, ``)
  }
  const many = Array.from({ length: 30 }, (_, i) => `  { id: ${i + 10}, title: 'Follow up with account ${i + 1}', done: ${i % 3 === 0} },`)
  return taskApp({
    item: `<li key={task.id} className="ui-row" style={{ justifyContent: 'space-between' }}>
              <span>{label${0}(task)}</span>
              <Button size="sm" onClick={() => setTasks(tasks.map(each => each.id === task.id ? { ...each, done: !each.done } : each))}>{task.done ? 'Reopen' : 'Done'}</Button>
            </li>`,
  })
    .replace(`const TASKS: Task[] = [`, `const TASKS: Task[] = [\n${many.join('\n')}`)
    .replace(`export default function App() {`, `${helpers.join('\n')}\nexport default function App() {`)
}
