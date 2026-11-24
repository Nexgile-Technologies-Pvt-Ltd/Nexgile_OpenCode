/**
 * ART-71 (#313): an app artifact styled only with Tailwind classes, as a model writes one by habit
 * (shadcn-style names: `bg-primary`, `text-muted-foreground`, `border-border`, plus `dark:`, `sm:`/`lg:`,
 * opacity modifiers and arbitrary values). No `@nexgile/ui` component and no `ui-*` class.
 *
 * `packages/server-core/src/artifacts/__tests__/app-tailwind.test.ts` builds it with the app compiler in
 * three design styles (the `@style` line is replaced) and draws it at 390 and 1280 px, light and dark,
 * through the render check's own measure and lint; it is also the 400-line app the build-time budget is
 * measured on.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, Calendar, Check, ChevronDown, Filter, Plus, Search, TrendingUp, Users, X } from 'lucide-react'

type Status = 'todo' | 'doing' | 'done' | 'blocked'

interface Task {
  id: number
  title: string
  owner: string
  status: Status
  due: string
  points: number
}

const OWNERS = ['Asha', 'Ben', 'Chen', 'Dana', 'Eli', 'Fatima']
const STATUSES: Status[] = ['todo', 'doing', 'done', 'blocked']

const TASKS: Task[] = Array.from({ length: 18 }, (_, i) => ({
  id: i + 1,
  title: `Task number ${i + 1}`,
  owner: OWNERS[i % OWNERS.length]!,
  status: STATUSES[i % STATUSES.length]!,
  due: `2026-12-${String((i % 27) + 1).padStart(2, '0')}`,
  points: ((i * 7) % 13) + 1,
}))

const STATUS_STYLE: Record<Status, string> = {
  todo: 'bg-muted text-muted-foreground',
  doing: 'bg-accent text-accent-foreground',
  done: 'bg-good-soft text-ink',
  blocked: 'bg-bad-soft text-ink',
}

const BURNDOWN = [42, 39, 35, 33, 28, 24, 21, 17, 12, 9]

function Kpi({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Users }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm transition hover:shadow-md" data-kpi="">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span className="inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-foreground">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  )
}

function StatusBadge({ status }: { status: Status }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[status]}`}>
      {status === 'done' && <Check className="h-3 w-3" aria-hidden="true" />}
      {status === 'blocked' && <AlertTriangle className="h-3 w-3" aria-hidden="true" />}
      {status}
    </span>
  )
}

function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold leading-none tracking-tight">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function Toolbar({
  query,
  setQuery,
  status,
  setStatus,
  onNew,
}: {
  query: string
  setQuery: (value: string) => void
  status: Status | 'all'
  setStatus: (value: Status | 'all') => void
  onNew: () => void
}) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="relative w-full lg:max-w-xs">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          value={query}
          onChange={event => setQuery(event.currentTarget.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
          className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-border bg-muted p-1" role="group" aria-label="Status">
          {(['all', ...STATUSES] as const).map(value => (
            <button
              key={value}
              onClick={() => setStatus(value)}
              aria-pressed={status === value}
              className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize transition-colors ${
                status === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {value}
            </button>
          ))}
        </div>
        <button
          id="new-task"
          onClick={onNew}
          className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow hover:bg-primary/90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> New task
        </button>
      </div>
    </div>
  )
}

function TaskTable({ tasks, onToggle }: { tasks: Task[]; onToggle: (id: number) => void }) {
  if (tasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-16 text-center">
        <Filter className="mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium">No tasks match</p>
        <p className="mt-1 text-sm text-muted-foreground">Try another search or status.</p>
      </div>
    )
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-muted/50">
          <tr>
            <th className="h-11 px-4 text-left align-middle font-medium text-muted-foreground">Task</th>
            <th className="hidden h-11 px-4 text-left align-middle font-medium text-muted-foreground md:table-cell">Owner</th>
            <th className="h-11 px-4 text-left align-middle font-medium text-muted-foreground">Status</th>
            <th className="hidden h-11 px-4 text-left align-middle font-medium text-muted-foreground lg:table-cell">Due</th>
            <th className="h-11 px-4 text-right align-middle font-medium text-muted-foreground">Points</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {tasks.map(task => (
            <tr key={task.id} className="transition-colors hover:bg-muted/40">
              <td className="p-4 align-middle">
                <label className="flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={task.status === 'done'}
                    onChange={() => onToggle(task.id)}
                    className="size-4 rounded border-input accent-primary"
                  />
                  <span className={task.status === 'done' ? 'text-muted-foreground line-through' : 'font-medium'}>{task.title}</span>
                </label>
              </td>
              <td className="hidden p-4 align-middle md:table-cell">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
                    {task.owner[0]}
                  </span>
                  {task.owner}
                </div>
              </td>
              <td className="p-4 align-middle">
                <StatusBadge status={task.status} />
              </td>
              <td className="hidden p-4 align-middle tabular-nums text-muted-foreground lg:table-cell">{task.due}</td>
              <td className="p-4 text-right align-middle font-mono tabular-nums">{task.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Sidebar({ view, setView }: { view: string; setView: (value: string) => void }) {
  const items = ['Overview', 'Tasks', 'Team', 'Calendar', 'Reports', 'Settings']
  return (
    <aside className="hidden w-60 shrink-0 border-r border-border bg-card/60 p-4 lg:block">
      <div className="mb-6 flex items-center gap-2 px-2">
        <div className="size-8 rounded-lg bg-gradient-to-br from-primary to-accent-2" aria-hidden="true" />
        <span className="font-display text-lg font-semibold tracking-tight">Sprintboard</span>
      </div>
      <nav className="space-y-1" aria-label="Main">
        {items.map(item => (
          <button
            key={item}
            onClick={() => setView(item)}
            aria-current={view === item ? 'page' : undefined}
            className={`flex w-full items-center rounded-md px-3 py-2 text-sm transition-colors ${
              view === item ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            }`}
          >
            {item}
          </button>
        ))}
      </nav>
      <div className="mt-8 rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">Sprint 14</p>
        <p className="mt-1">Ends in 6 days</p>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full w-2/3 rounded-full bg-primary" />
        </div>
      </div>
    </aside>
  )
}

function ProgressByOwner({ tasks }: { tasks: Task[] }) {
  const rows = OWNERS.map(owner => {
    const mine = tasks.filter(task => task.owner === owner)
    return { owner, done: mine.filter(task => task.status === 'done').length, total: mine.length }
  })
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <header className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold">Progress by owner</h3>
        <button className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          This sprint <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      <ul className="space-y-3">
        {rows.map(row => (
          <li key={row.owner} className="grid grid-cols-[5rem_1fr_3rem] items-center gap-3 text-sm">
            <span className="truncate">{row.owner}</span>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
                style={{ width: `${row.total ? (row.done / row.total) * 100 : 0}%` }}
              />
            </div>
            <span className="text-right tabular-nums text-muted-foreground">
              {row.done}/{row.total}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Burndown() {
  const max = Math.max(...BURNDOWN)
  return (
    <section className="rounded-xl border border-border bg-card p-5" aria-label="Burndown">
      <header className="mb-4 flex items-baseline justify-between">
        <h3 className="text-base font-semibold">Burndown</h3>
        <span className="text-xs text-muted-foreground">points left by day</span>
      </header>
      <div className="flex h-32 items-end gap-1.5">
        {BURNDOWN.map((left, day) => (
          <div key={day} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <div className="w-full rounded-t-sm bg-chart-1" style={{ height: `${(left / max) * 100}%` }} title={`${left} points`} />
            <span className="text-[10px] tabular-nums text-muted-foreground">{day + 1}</span>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-chart-1" aria-hidden="true" />
          Points left
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-chart-2" aria-hidden="true" />
          Ideal line
        </span>
      </div>
    </section>
  )
}

function Activity() {
  const rows = [
    { who: 'Asha', what: 'moved Task 3 to done', when: '2m ago' },
    { who: 'Ben', what: 'commented on Task 8', when: '14m ago' },
    { who: 'Chen', what: 'created Task 17', when: '1h ago' },
    { who: 'Dana', what: 'flagged Task 12 as blocked', when: '3h ago' },
  ]
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h3 className="mb-4 text-base font-semibold">Recent activity</h3>
      <ol className="relative space-y-4 border-l border-border pl-5">
        {rows.map((row, i) => (
          <li key={i} className="relative">
            <span className="absolute -left-[1.6rem] top-1.5 size-2.5 rounded-full border-2 border-card bg-primary" aria-hidden="true" />
            <p className="text-sm">
              <span className="font-medium">{row.who}</span> <span className="text-muted-foreground">{row.what}</span>
            </p>
            <p className="text-xs text-muted-foreground">{row.when}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

export default function App() {
  const [tasks, setTasks] = useState(TASKS)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<Status | 'all'>('all')
  const [view, setView] = useState('Tasks')
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const shown = useMemo(
    () => tasks.filter(task => (status === 'all' || task.status === status) && task.title.toLowerCase().includes(query.toLowerCase())),
    [tasks, status, query],
  )
  const done = tasks.filter(task => task.status === 'done').length
  const points = tasks.reduce((sum, task) => sum + task.points, 0)
  const toggle = (id: number) =>
    setTasks(list => list.map(task => (task.id === id ? { ...task, status: task.status === 'done' ? 'todo' : 'done' } : task)))
  const add = () => {
    if (!title.trim()) return
    setTasks(list => [{ id: list.length + 1, title: title.trim(), owner: 'Asha', status: 'todo', due: '2026-12-31', points: 3 }, ...list])
    setTitle('')
    setOpen(false)
  }
  return (
    <div className="flex min-h-screen bg-background text-foreground antialiased">
      <Sidebar view={view} setView={setView} />
      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur dark:bg-card/80">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight sm:text-2xl">Sprint 14</h1>
              <p className="text-sm text-muted-foreground">Nov 18 to Dec 1 · 6 people</p>
            </div>
            <button className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-background px-3 text-sm hover:bg-accent hover:text-accent-foreground">
              <Calendar className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">Schedule</span>
            </button>
          </div>
        </header>
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Tasks" value={String(tasks.length)} note="4 more this week" icon={Users} />
            <Kpi label="Done" value={String(done)} note={`${Math.round((done / tasks.length) * 100)}% complete`} icon={Check} />
            <Kpi label="Points" value={String(points)} note="12 more than last sprint" icon={TrendingUp} />
            <Kpi label="Blocked" value={String(tasks.filter(task => task.status === 'blocked').length)} note="2 need a decision" icon={AlertTriangle} />
          </div>
          <Toolbar query={query} setQuery={setQuery} status={status} setStatus={setStatus} onNew={() => setOpen(true)} />
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2">
              <TaskTable tasks={shown} onToggle={toggle} />
            </div>
            <div className="space-y-6">
              <ProgressByOwner tasks={tasks} />
              <Burndown />
              <Activity />
            </div>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
            <span>
              Showing {shown.length} of {tasks.length}
            </span>
            <span className="font-mono">v1.4.0</span>
          </footer>
        </div>
      </main>
      <Modal open={open} onClose={() => setOpen(false)} title="New task">
        <form
          onSubmit={event => {
            event.preventDefault()
            add()
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <label htmlFor="title" className="text-sm font-medium leading-none">
              Title
            </label>
            <input
              id="title"
              value={title}
              onChange={event => setTitle(event.currentTarget.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="h-10 rounded-md border border-input px-4 text-sm hover:bg-accent">
              Cancel
            </button>
            <button type="submit" className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              Add task
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
