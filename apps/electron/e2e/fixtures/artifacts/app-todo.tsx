// A to-do app that keeps its rows, offers a CSV and lists the project's files (ART-70, #312).
// It writes rows only when the person acts, never as it loads.
import { useState } from 'react'
import { useCapabilityError, useDownload, useProjectFiles, useRows } from '@nexgile/artifact'

type Todo = { title: string; done: boolean }

const REFUSALS: Record<string, string> = {
  not_granted: 'Saving is off for this app. Allow it in the Permissions tab to keep your to-dos.',
  read_only: 'This copy is read-only: open the app in Nexgile Code to change it.',
  rate_limited: 'Too many changes at once. Wait a moment and try again.',
  stale: 'A newer version of this app was saved. Reload it.',
}

export default function App() {
  const todos = useRows<Todo>('todos')
  const download = useDownload()
  const files = useProjectFiles()
  const refusal = useCapabilityError()
  const [title, setTitle] = useState('')
  const [listing, setListing] = useState<string[] | null>(null)

  const add = async () => {
    const text = title.trim()
    if (!text) return
    if (await todos.add({ title: text, done: false })) setTitle('')
  }
  const csv = () =>
    download.offer({
      name: 'todos.csv',
      mime: 'text/csv',
      bytes: ['title,done', ...todos.rows.map(row => `${row.data.title},${row.data.done}`)].join('\n'),
    })
  const list = async () => {
    const found = await files.list({ recursive: true })
    setListing(found ? found.entries.map(entry => entry.path) : null)
  }
  const open = todos.rows.filter(row => !row.data.done).length

  return (
    <main className="ui-container ui-container--narrow ui-stack">
      <h1 className="ui-h2">To-do</h1>
      {refusal.code ? (
        <p id="refusal" className="ui-callout" data-tone="warn" role="status" data-code={refusal.code}>
          {REFUSALS[refusal.code] ?? refusal.message}
        </p>
      ) : null}
      <form
        className="ui-row"
        onSubmit={event => {
          event.preventDefault()
          void add()
        }}
      >
        <label htmlFor="title" className="ui-label">New to-do</label>
        <input id="title" className="ui-input" value={title} onChange={event => setTitle(event.currentTarget.value)} />
        <button id="add" type="submit" className="ui-btn ui-btn--primary">Add</button>
      </form>
      <p id="count" className="ui-muted">{todos.loading ? 'Loading' : `${open} open`}</p>
      <ul id="todos" className="ui-stack" style={{ listStyle: 'none', padding: 0 }}>
        {todos.rows.map(row => (
          <li key={row.id} data-by={row.by}>
            <label className="ui-checkbox">
              <input type="checkbox" checked={!!row.data.done} onChange={event => void todos.update(row.id, { done: event.currentTarget.checked })} />
              {row.data.title}
            </label>
          </li>
        ))}
      </ul>
      <div className="ui-row">
        <button id="csv" type="button" className="ui-btn" onClick={() => void csv()}>Download CSV</button>
        <button id="files" type="button" className="ui-btn ui-btn--ghost" onClick={() => void list()}>List project files</button>
      </div>
      {listing ? <pre id="listing" className="ui-mono">{listing.join(',')}</pre> : null}
    </main>
  )
}
