/** The columns of a table as the map says them now, for the forms that let a person choose one (DAT-4). */
import { useEffect, useState } from 'react'
import type { MapCalls } from '../map-calls'

/** Null: they are on their way, or no table is chosen. A table that cannot be read has none: then the form takes a formula as a text, and the check says what is wrong with it. */
export function useTableFields(calls: Pick<MapCalls, 'get'> | undefined, object: string | null): unknown {
  const [read, setRead] = useState<{ object: string; fields: unknown } | null>(null)
  useEffect(() => {
    if (object === null || !calls) return
    const stop = new AbortController()
    calls.get({ kind: 'object', id: object }, stop.signal)
      .then((entry) => setRead({ object, fields: entry.content.fields }), () => { if (!stop.signal.aborted) setRead({ object, fields: {} }) })
    return () => stop.abort()
  }, [calls, object])
  return read !== null && read.object === object ? read.fields : null
}
