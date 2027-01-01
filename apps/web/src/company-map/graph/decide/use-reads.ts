/** What the entries of a list say, read as they come into sight (GRF-3): who approves one from its line has to have seen what they approve, and who opens one finds it there. */
import { useEffect, useRef, useState } from 'react'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import type { CompanyMapCalls } from '../../map'

/** So many are read at the same time. */
const AT_ONCE = 3

/** The graph brings a new object when anything about an entry changed, so what was read for an older one is read again. */
export class ReadAhead {
  private readonly known = new Map<string, { of: GraphEntry; is: Promise<CompanyMapEntry>; isGiven: boolean }>()
  private readonly heard = new Set<(of: GraphEntry, is: CompanyMapEntry) => void>()
  constructor(private readonly calls: Pick<CompanyMapCalls, 'get'>) {}

  /** Whoever asks is told of each entry that could be read, whoever read it: a line that could not be read hears that the open entry tried again. */
  hear(tell: (of: GraphEntry, is: CompanyMapEntry) => void): () => void {
    this.heard.add(tell)
    return () => void this.heard.delete(tell)
  }

  read(entry: GraphEntry): Promise<CompanyMapEntry> {
    const known = this.known.get(graphKey(entry))
    if (known?.of === entry) return known.is
    const is = this.calls.get({ kind: entry.kind, id: entry.id })
    const now = { of: entry, is, isGiven: false }
    this.known.set(graphKey(entry), now)
    // the next one who asks tries again
    is.then((read) => { for (const tell of this.heard) tell(entry, read) }, () => { if (this.known.get(graphKey(entry)) === now) this.known.delete(graphKey(entry)) })
    return is
  }
  /** For whoever opens it: what was read for its line, and with the next look what it says by then. */
  open(entry: GraphEntry): Promise<CompanyMapEntry> {
    const known = this.known.get(graphKey(entry))
    if (known?.of === entry && known.isGiven) this.known.delete(graphKey(entry))
    const is = this.read(entry)
    const now = this.known.get(graphKey(entry))
    if (now) now.isGiven = true
    return is
  }
}

export type Reads = ReadonlyMap<string, CompanyMapEntry | 'failed'>

export function useReads(ahead: ReadAhead, entries: readonly GraphEntry[]): Reads {
  const [reads, setReads] = useState<ReadonlyMap<string, { of: GraphEntry; is: CompanyMapEntry | 'failed' }>>(new Map())
  const has = useRef(reads)
  has.current = reads
  useEffect(() => ahead.hear((of, is) => {
    const known = has.current.get(graphKey(of))
    if (known?.of === of && known.is === 'failed') setReads((before) => new Map([...before, [graphKey(of), { of, is }]]))
  }), [ahead])
  useEffect(() => {
    let isThere = true
    const left = entries.filter((entry) => has.current.get(graphKey(entry))?.of !== entry)
    const work = async (): Promise<void> => {
      for (let entry = left.shift(); entry && isThere; entry = left.shift()) {
        const of = entry
        const is = await ahead.read(of).catch(() => 'failed' as const)
        if (isThere) setReads((before) => new Map([...before, [graphKey(of), { of, is }]]))
      }
    }
    for (let at = 0; at < AT_ONCE; at++) void work()
    return () => { isThere = false }
  }, [ahead, entries])
  // what was read for an older one says nothing about it
  return new Map(entries.flatMap((entry) => { const known = reads.get(graphKey(entry)); return known?.of === entry ? [[graphKey(entry), known.is] as const] : [] }))
}
