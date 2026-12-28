/** The columns of a table as the map says them now, for the forms that let a person choose one (DAT-4). */
import { useEffect, useState } from 'react'
import type { StudioClient } from '../../home-store'

/** Null: they are on their way, or no table is chosen. A table that cannot be read has none: then the form takes a formula as a text, and the check says what is wrong with it. */
export function useTableFields(client: StudioClient | undefined, params: { orgId: string; projectId: string }, object: string | null): unknown {
  const [read, setRead] = useState<{ object: string; fields: unknown } | null>(null)
  const { orgId, projectId } = params
  useEffect(() => {
    if (object === null || !client) return
    const stop = new AbortController()
    client.call('studio.map.get', { params: { orgId, projectId, kind: 'object', entryId: object } }, { signal: stop.signal })
      .then((entry) => setRead({ object, fields: entry.content.fields }), () => { if (!stop.signal.aborted) setRead({ object, fields: {} }) })
    return () => stop.abort()
  }, [client, orgId, projectId, object])
  return read !== null && read.object === object ? read.fields : null
}
