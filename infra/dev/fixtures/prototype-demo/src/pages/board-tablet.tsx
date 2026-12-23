import { useEffect, useState } from 'preact/hooks'
import { STATUSES, type Status } from '../repairs/statuses.ts'
import type { Repair } from '../repairs/store.ts'
import { Card } from '../ui/card.tsx'

/** The board for the tablet at the bench: the same with larger cards. */
export function BoardTablet() {
  const [repairs, setRepairs] = useState<Repair[]>([])
  const [message, setMessage] = useState('')
  const failed = () => setMessage('The board cannot be reached now. Try again in a minute.')
  const load = () => fetch('/api/repairs').then((r) => r.json()).then((r) => setRepairs(r.repairs)).catch(failed)
  useEffect(() => void load(), [])

  const drop = async (event: DragEvent, to: Status) => {
    const id = event.dataTransfer!.getData('repair')
    const answer = await fetch(`/api/repairs/${id}/move`, { method: 'POST', body: JSON.stringify({ to }) }).catch(failed)
    if (!answer) return
    setMessage(answer.ok ? '' : (await answer.json()).error)
    await load()
  }

  return (
    <main class="board tablet">
      <p role="status">{message}</p>
      {STATUSES.map((status) => (
        <section key={status} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, status)}>
          <h2>{status} ({repairs.filter((r) => r.status === status).length})</h2>
          {repairs.filter((r) => r.status === status).map((r) => (
            <div key={r.id} draggable onDragStart={(e) => e.dataTransfer!.setData('repair', String(r.id))}>
              <Card title={r.bike} line={r.what} />
            </div>
          ))}
        </section>
      ))}
    </main>
  )
}
