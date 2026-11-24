/**
 * ART-70 (#312), ART-76 (#318): an app that uses every hook of `@nexgile/artifact`, for hooks.test.ts. It shows each
 * hook's state as JSON in `#state` and logs what each button's call answered in `#log`.
 */
import { useState } from 'react'
import { useAi, useCapabilityError, useDownload, useProjectFiles, useRow, useRows } from '@nexgile/artifact'

type Todo = { title: string }

export default function Probe() {
  const rows = useRows<Todo>('todos')
  const one = useRow<Todo>('todos', 't1')
  const download = useDownload()
  const files = useProjectFiles()
  const ai = useAi()
  const refusal = useCapabilityError()
  const [log, setLog] = useState<string[]>([])
  const note = (line: string) => setLog(previous => [...previous, line])
  const state = {
    rows: rows.rows.map(row => `${row.id}:${row.data.title}:${row.by}`),
    loading: rows.loading,
    readOnly: rows.readOnly,
    rowsError: rows.error?.code ?? null,
    one: one.data?.title ?? null,
    oneReadOnly: one.readOnly,
    oneError: one.error?.code ?? null,
    downloadBusy: download.busy,
    downloadError: download.error?.code ?? null,
    filesAvailable: files.available,
    filesError: files.error?.code ?? null,
    aiBusy: ai.busy,
    aiAvailable: ai.available,
    aiError: ai.error?.code ?? null,
    refusal: refusal.code,
    refusalCapability: refusal.capability,
  }
  return (
    <main>
      <pre id="state">{JSON.stringify(state)}</pre>
      <button id="add" onClick={async () => note(`add ${await rows.add({ title: 'Milk' })}`)}>Add</button>
      <button id="set" onClick={async () => note(`set ${await one.set({ title: 'Eggs' })}`)}>Set</button>
      <button id="update" onClick={async () => note(`update ${await one.update({ title: 'Bread' })}`)}>Update</button>
      <button id="remove" onClick={async () => note(`remove ${await one.remove()}`)}>Remove</button>
      <button id="offer" onClick={async () => note(`offer ${await download.offer({ name: 'todos.csv', mime: 'text/csv', bytes: 'title\nMilk' })}`)}>Offer</button>
      <button id="list" onClick={async () => {
        const listing = await files.list({ recursive: true })
        note(`list ${listing ? listing.entries.map(entry => entry.path).join(',') : 'null'}`)
      }}>List</button>
      <button id="read" onClick={async () => note(`read ${await files.readText('notes.txt')}`)}>Read</button>
      <button id="ask" onClick={async () => note(`ask ${await ai.complete({ prompt: 'Summarise: tea, milk', system: 'One line.', maxTokens: 50 })}`)}>Ask</button>
      <button id="ask-text" onClick={async () => note(`ask ${await ai.complete('Just this')}`)}>Ask text</button>
      <button id="clear" onClick={() => refusal.clear()}>Clear</button>
      <ul id="log">{log.map((line, at) => <li key={at}>{line}</li>)}</ul>
    </main>
  )
}
