/**
 * App artifacts (ART-65 to ART-68) for end-to-end tests: TSX modules the server builds into a page
 * on save. `APP_COUNTER` has a field to type into (by id, so its value is kept across versions), a
 * counter, and a button whose click throws (an uncaught error in an event handler, which the page
 * reports to the viewer with `nexgile-app-error/v1`).
 */

export const APP_ERROR_TEXT = 'The counter broke'

function counter(title: string): string {
  return `import { useState } from 'react'

export default function App() {
  const [count, setCount] = useState(0)
  return (
    <main className="ui-container ui-container--narrow" style={{ paddingBlock: '32px' }}>
      <h1>${title}</h1>
      <div className="ui-field">
        <label htmlFor="name">Name</label>
        <input id="name" className="ui-input" />
      </div>
      <div className="ui-row" style={{ marginTop: '16px', gap: '8px' }}>
        <button type="button" className="ui-btn ui-btn--primary" onClick={() => setCount(count + 1)}>Clicked {count} times</button>
        <button type="button" className="ui-btn ui-btn--ghost" onClick={() => { throw new Error('${APP_ERROR_TEXT}') }}>Break it</button>
      </div>
    </main>
  )
}
`
}

/** The first version: "Counter". */
export const APP_COUNTER = counter('Counter')
/** The second version: the same fields, titled "Counter v2". */
export const APP_COUNTER_V2 = counter('Counter v2')

/**
 * #550: a task list that keeps its tasks as rows (`useRows`), so its built page declares `db`. It
 * draws each row, or "Nothing left to do"; Add tries a write, and a refusal is said in the page.
 */
export function appTasks(title: string): string {
  return `import { useRows } from '@nexgile/artifact'

export default function App() {
  const tasks = useRows<{ title: string }>('tasks')
  return (
    <main className="ui-container ui-container--narrow" style={{ paddingBlock: '32px' }}>
      <h1>${title}</h1>
      {tasks.rows.length === 0 ? <p>Nothing left to do</p> : (
        <ul>{tasks.rows.map(row => <li key={row.id}>{row.data.title}</li>)}</ul>
      )}
      <button type="button" className="ui-btn ui-btn--primary" onClick={() => void tasks.add({ title: 'Buy milk' })}>Add a task</button>
      {tasks.error && <p role="alert">{tasks.error.code}: {tasks.error.message}</p>}
    </main>
  )
}
`
}
