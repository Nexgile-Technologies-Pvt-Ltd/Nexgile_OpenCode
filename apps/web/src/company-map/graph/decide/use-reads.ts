/** What the entries of a list say, read as they come into sight (GRF-3): who approves one from its line has to have seen what they approve, and who opens one finds it there. */
import { useEffect, useRef, useState } from 'react'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import type { CompanyMapCalls } from '../../map'

/** So many are read at the same time. */
const AT_ONCE = 3

/** It cannot be approved as it was read, or something speaks against it. Both often lie in another entry. Who wrote it, and who reads it, no other entry changes. */
const isHeld = ({ blocks, keeps }: CompanyMapEntry): boolean => keeps === 'against' || blocks.some((why) => why !== 'you_wrote' && why !== 'no_right')

/**
 * The graph brings a new object when anything about an entry changed, so what was read for an older one is read again. What an entry says also rests on others: with a link that was turned
 * down goes the reason why a number cannot be worked out, and with a thing that counts now the word for it can count. So after each change (`changed`) nobody is shown a reason that was read before it.
 */
export class ReadAhead {
  private readonly known = new Map<string, { of: GraphEntry; is: Promise<CompanyMapEntry>; isGiven: boolean; since: number }>()
  private changes = 0
  private readonly heard = new Set<(of: GraphEntry, is: CompanyMapEntry) => void>()
  constructor(private readonly calls: Pick<CompanyMapCalls, 'get'>) {}

  /** Whoever asks is told of each entry that could be read, whoever read it: a line hears what the open entry says by now. */
  hear(tell: (of: GraphEntry, is: CompanyMapEntry) => void): () => void {
    this.heard.add(tell)
    return () => void this.heard.delete(tell)
  }

  read(entry: GraphEntry): Promise<CompanyMapEntry> {
    const known = this.known.get(graphKey(entry))
    if (known?.of === entry) return known.is
    const is = this.calls.get({ kind: entry.kind, id: entry.id })
    const now = { of: entry, is, isGiven: false, since: this.changes }
    this.known.set(graphKey(entry), now)
    // the next one who asks tries again
    is.then((read) => { for (const tell of this.heard) tell(entry, read) }, () => { if (this.known.get(graphKey(entry)) === now) this.known.delete(graphKey(entry)) })
    return is
  }
  /** Something in the map is not as it was. */
  changed(): void { this.changes++ }
  /** What is known of it was read before the last change. */
  isOld(entry: GraphEntry): boolean {
    const known = this.known.get(graphKey(entry))
    return known?.of === entry && known.since !== this.changes
  }
  /** The same as `read`, but what held it back before the last change is read again. What could be approved stays as it is for now: whoever opens it or approves it hears more. */
  async look(entry: GraphEntry): Promise<CompanyMapEntry> {
    const known = this.known.get(graphKey(entry))
    if (known && this.isOld(entry)) {
      const was = await known.is.catch(() => null)
      if (was !== null && isHeld(was) && this.known.get(graphKey(entry)) === known) this.known.delete(graphKey(entry))
    }
    return this.read(entry)
  }
  /** For whoever opens it: what was read for its line, and with the next look what it says by then. */
  async open(entry: GraphEntry): Promise<CompanyMapEntry> {
    const known = this.known.get(graphKey(entry))
    if (known?.of === entry && known.isGiven) this.known.delete(graphKey(entry))
    else if (known) await this.look(entry)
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
    if (known?.of === of && known.is !== is) setReads((before) => new Map([...before, [graphKey(of), { of, is }]]))
  }), [ahead])
  useEffect(() => {
    let isThere = true
    const left = entries.filter((entry) => { const known = has.current.get(graphKey(entry)); return known?.of !== entry || (known.is !== 'failed' && isHeld(known.is) && ahead.isOld(entry)) })
    const work = async (): Promise<void> => {
      for (let entry = left.shift(); entry && isThere; entry = left.shift()) {
        const of = entry
        const is = await ahead.look(of).catch(() => 'failed' as const)
        if (isThere) setReads((before) => new Map([...before, [graphKey(of), { of, is }]]))
      }
    }
    for (let at = 0; at < AT_ONCE; at++) void work()
    return () => { isThere = false }
  }, [ahead, entries])
  // what was read for an older one says nothing about it
  return new Map(entries.flatMap((entry) => { const known = reads.get(graphKey(entry)); return known?.of === entry ? [[graphKey(entry), known.is] as const] : [] }))
}
