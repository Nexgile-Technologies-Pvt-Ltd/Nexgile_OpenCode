/**
 * The fields that a new ticket wants, read from the tracker when a person is about to make one, and what the person says of
 * them. A tracker that does not answer never keeps anybody from trying: it says itself what is missing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TicketField, TicketFields, TicketFieldValues } from '@nexgile/platform-client'
import { missingOf, say, valueOf, valuesOf, type Said } from './ticket-fields-model'

export interface TicketFieldsForm {
  state: 'none' | 'reading' | 'failed' | 'there'
  fields: readonly TicketField[]
  value(field: TicketField): readonly string[]
  say(field: TicketField, value: readonly string[]): void
  /** The person asked for the tickets and this one was still empty. */
  isMissing(field: TicketField): boolean
  /** How often it was refused for a missing field: the first of them gets the focus each time. */
  refused: number
  /** What goes with the request; null: something is missing, and the form says what. */
  check(): { fields?: TicketFieldValues } | null
  again(): void
}

/** `at`: the project and the types that the fields are for; null: nobody is about to make a ticket. `place`: the project alone. */
export function useTicketFields(at: string | null, place: string, read: () => Promise<TicketFields>): TicketFieldsForm {
  const [answer, setAnswer] = useState<{ at: string; fields: readonly TicketField[] | null } | null>(null)
  const [said, setSaid] = useState<{ place: string; all: readonly Said[] }>({ place, all: [] })
  const [asked, setAsked] = useState<{ at: string | null; times: number }>({ at: null, times: 0 })
  const [round, setRound] = useState(0)
  const latest = useRef(read)
  latest.current = read
  useEffect(() => {
    if (at === null) return
    let gone = false
    setAnswer(null)
    latest.current().then(
      ({ fields }) => void (gone || setAnswer({ at, fields })),
      () => void (gone || setAnswer({ at, fields: null })),
    )
    return () => {
      gone = true
    }
  }, [at, round])

  const mine = said.place === place ? said.all : []
  const now = answer !== null && answer.at === at ? answer : null
  const fields = now?.fields ?? []
  const missing = at !== null && asked.at === at ? missingOf(fields, mine) : []
  return {
    state: at === null ? 'none' : now === null ? 'reading' : now.fields === null ? 'failed' : 'there',
    fields,
    value: field => valueOf(field, mine),
    say: (field, value) => setSaid({ place, all: say(mine, field, value) }),
    isMissing: field => missing.includes(field),
    refused: asked.times,
    check: () => {
      if (missingOf(fields, mine).length > 0) {
        setAsked({ at, times: asked.times + 1 })
        return null
      }
      return fields.length > 0 ? { fields: valuesOf(fields, mine) } : {}
    },
    again: useCallback(() => setRound(n => n + 1), []),
  }
}
