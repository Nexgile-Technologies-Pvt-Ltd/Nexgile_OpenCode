// @style studio
import { useMemo, useState } from 'react'
import { CircleCheck, Plus, Search, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, Kpi, Kpis, Row, Section, Select, Stack, Table, Toaster, toast } from '@nexgile/ui'

type Status = 'todo' | 'doing' | 'done'

interface Item {
  id: number
  title: string
  owner: string
  status: Status
  due: string
}

const STATUS: Record<Status, { label: string; tone: 'neutral' | 'accent' | 'good' }> = {
  todo: { label: 'To do', tone: 'neutral' },
  doing: { label: 'In progress', tone: 'accent' },
  done: { label: 'Done', tone: 'good' },
}
const STATUS_OPTIONS = (Object.keys(STATUS) as Status[]).map(value => ({ value, label: STATUS[value].label }))

// Example items, so the page shows what it holds: the person clears them or replaces them with their own
const EXAMPLES: Item[] = [
  { id: 1, title: 'Draft the launch email', owner: 'Ana', status: 'doing', due: '2026-12-02' },
  { id: 2, title: 'Book the venue', owner: 'Kenji', status: 'done', due: '2026-11-28' },
  { id: 3, title: 'Order the name badges', owner: 'Priya', status: 'todo', due: '2026-12-05' },
  { id: 4, title: 'Confirm the speakers', owner: 'Ana', status: 'doing', due: '2026-12-01' },
  { id: 5, title: 'Send the agenda', owner: 'Tom', status: 'todo', due: '2026-12-08' },
]

const dateText = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

function AddItem({ onAdd }: { onAdd: (item: Omit<Item, 'id'>) => void }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState('')
  const [due, setDue] = useState('')
  const [tried, setTried] = useState(false)
  const titleError = tried && !title.trim() ? 'Give the item a title.' : undefined

  const reset = () => {
    setTitle('')
    setOwner('')
    setDue('')
    setTried(false)
  }
  const add = () => {
    setTried(true)
    if (!title.trim()) return
    onAdd({ title: title.trim(), owner: owner.trim() || 'Unassigned', status: 'todo', due })
    toast(`Added "${title.trim()}".`, { tone: 'good' })
    reset()
    setOpen(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        setOpen(next)
        if (!next) reset()
      }}
      trigger={
        <Button variant="primary" icon={<Plus size={18} aria-hidden="true" />}>
          Add item
        </Button>
      }
      title="Add item"
      description="It starts as To do."
      footer={close => (
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={add}>
            Add item
          </Button>
        </>
      )}
    >
      <form
        className="ui-form"
        onSubmit={event => {
          event.preventDefault()
          add()
        }}
      >
        <Field label="Title" error={titleError} required>
          <Input value={title} onChange={event => setTitle(event.currentTarget.value)} placeholder="What needs doing" />
        </Field>
        <Field label="Owner" hint="Left empty, it is Unassigned.">
          <Input value={owner} onChange={event => setOwner(event.currentTarget.value)} />
        </Field>
        <Field label="Due">
          <Input type="date" value={due} onChange={event => setDue(event.currentTarget.value)} />
        </Field>
      </form>
    </Dialog>
  )
}

export default function App() {
  const [items, setItems] = useState<Item[]>(EXAMPLES)
  const [examples, setExamples] = useState(true)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'all' | Status>('all')

  const counts = useMemo(() => {
    const by = { todo: 0, doing: 0, done: 0 }
    for (const item of items) by[item.status]++
    return by
  }, [items])

  const shown = items.filter(
    item =>
      (status === 'all' || item.status === status) &&
      `${item.title} ${item.owner}`.toLowerCase().includes(query.trim().toLowerCase()),
  )

  const add = (item: Omit<Item, 'id'>) => setItems(current => [...current, { ...item, id: Math.max(0, ...current.map(each => each.id)) + 1 }])
  const setItemStatus = (id: number, next: Status) => setItems(current => current.map(item => (item.id === id ? { ...item, status: next } : item)))
  const remove = (item: Item) => {
    setItems(current => current.filter(each => each.id !== item.id))
    toast(`Removed "${item.title}".`)
  }

  return (
    <>
      <Section eyebrow="Tracker" title="Event launch" description="What is left before the doors open, who has it and when it is due.">
        <Stack gap={6}>
          <Kpis min={96}>
            <Kpi label="To do" value={counts.todo} />
            <Kpi label="In progress" value={counts.doing} variant="tinted" />
            <Kpi label="Done" value={counts.done} foot={items.length ? `${Math.round((counts.done / items.length) * 100)}% of ${items.length}` : 'nothing yet'} />
          </Kpis>

          {examples && (
            <Row justify="between">
              <Badge tone="warn" dot>
                Example items
              </Badge>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setItems([])
                  setExamples(false)
                }}
              >
                Clear the examples
              </Button>
            </Row>
          )}

          <Card
            title="Items"
            actions={<AddItem onAdd={add} />}
          >
            <Stack gap={4}>
              <Row>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <Input
                    type="search"
                    aria-label="Search"
                    placeholder="Search titles and owners"
                    prefix={<Search size={16} aria-hidden="true" />}
                    value={query}
                    onChange={event => setQuery(event.currentTarget.value)}
                  />
                </div>
                <div style={{ flex: '0 1 200px', minWidth: 0 }}>
                  <Select
                    aria-label="Status"
                    value={status}
                    onValueChange={value => setStatus(value as 'all' | Status)}
                    options={[{ value: 'all', label: 'Every status' }, ...STATUS_OPTIONS]}
                  />
                </div>
              </Row>

              {shown.length === 0 ? (
                <EmptyState
                  icon={<CircleCheck size={22} aria-hidden="true" />}
                  title={items.length === 0 ? 'No items yet' : 'Nothing matches'}
                  description={items.length === 0 ? 'Add the first thing that needs doing.' : 'Try other words, or show every status.'}
                  action={
                    items.length === 0 ? undefined : (
                      <Button
                        onClick={() => {
                          setQuery('')
                          setStatus('all')
                        }}
                      >
                        Show everything
                      </Button>
                    )
                  }
                />
              ) : (
                <Table<Item>
                  caption="Items, by due date"
                  captionHidden
                  rowKey={item => item.id}
                  defaultSort={{ key: 'due', direction: 'ascending' }}
                  columns={[
                    { key: 'title', header: 'Item', sortable: true, render: item => <strong>{item.title}</strong> },
                    { key: 'owner', header: 'Owner', sortable: true },
                    { key: 'due', header: 'Due', sortable: true, render: item => (item.due ? dateText(item.due) : 'No date'), sortValue: item => item.due || '9999' },
                    {
                      key: 'status',
                      header: 'Status',
                      sortable: true,
                      render: item => <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>,
                    },
                    {
                      key: 'actions',
                      header: 'Change',
                      align: 'right',
                      render: item => (
                        <Row gap={2} style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                          <Select
                            aria-label={`Status of ${item.title}`}
                            value={item.status}
                            onValueChange={value => setItemStatus(item.id, value as Status)}
                            options={STATUS_OPTIONS}
                          />
                          <Button size="sm" variant="ghost" aria-label={`Remove ${item.title}`} icon={<Trash2 size={16} aria-hidden="true" />} onClick={() => remove(item)} />
                        </Row>
                      ),
                    },
                  ]}
                  rows={shown}
                />
              )}
            </Stack>
          </Card>
          <p className="ui-small ui-muted">What you add stays while this page is open.</p>
        </Stack>
      </Section>
      <Toaster />
    </>
  )
}
