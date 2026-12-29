/** Where the files of a run went, out of its record: into a folder, beside a record, or to a system that only says that it took them. */
import type { RunEventView } from './types.ts'

export interface Placed {
  key: string
  at: string
  /** As the package calls it. */
  connection: string
  /** `sharepoint`. Null: the system said nothing about where the file is. */
  kind: string | null
  /** Its name there. Empty: it is not for whoever looks. */
  name: string
  folder: string | null
  table: string | null
  record: string | null
  address: string | null
  isNew: boolean
  /** An action has taken it away again. */
  goneAt: string | null
}

/** The first one first. A file that has taken the place of an earlier one of the same run stands there alone. */
export function placedFiles(events: readonly RunEventView[]): Placed[] {
  const actions = new Set<string>()
  const placed = new Map<string, Placed>()
  const sent = new Map<string, Placed[]>()
  const told = new Set<string>()
  for (const { number, at, event } of events) {
    switch (event.type) {
      case 'action.asked':
        if (event.tool.kind === 'action') actions.add(event.requestKey)
        break
      case 'file.placed': {
        const { requestKey, connection, kind, there, name, folder, table, record, address, isNew } = event
        told.add(requestKey)
        const key = there === '' ? String(number) : JSON.stringify([connection, there])
        // an answer that was lost, or a second round of the same step: it is the same file over there
        placed.delete(key)
        placed.set(key, { key, at, connection, kind, name, folder, table, record, address, isNew, goneAt: null })
        break
      }
      case 'file.taken_away': {
        const one = placed.get(JSON.stringify([event.connection, event.there]))
        if (one) one.goneAt = at
        break
      }
      case 'file.sent':
        if (actions.has(event.requestKey)) sent.set(event.requestKey, [...(sent.get(event.requestKey) ?? []), { key: String(number), at, connection: event.connection, kind: null, name: event.name, folder: null, table: null, record: null, address: null, isNew: true, goneAt: null }])
        break
      case 'action.done':
        // it left, and now it is known that it has arrived
        if (!told.has(event.requestKey)) for (const one of sent.get(event.requestKey) ?? []) placed.set(one.key, { ...one, at })
        sent.delete(event.requestKey)
        break
    }
  }
  return [...placed.values()]
}
