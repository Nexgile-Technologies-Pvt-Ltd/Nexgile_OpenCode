/** The entries on which one answer rests as a small picture (USE-1): how the number hangs together with its things. Loaded with `Counted.tsx`, when there is more than one box to draw. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { type GraphEntry, graphEntryOf, graphKey, type GraphLine, placed } from '@nexgile/agent-ontology/graph'
import { NOTHING_WANTED } from '../graph/address'
import { MapPicture } from '../graph/MapPicture'
import { underOf, useShown } from '../graph/picture'
import type { MapAnswer } from '../graph/source'
import { kindWord, nameOf, stateWord } from '../graph/words'
import { useSourceName } from '../sources'

export interface CountedPictureProps {
  entries: readonly CompanyMapEntry[]
  /** The key of the entry that is open below. */
  chosen: string | null
  onChoose(key: string): void
}

const NO_PLACES: MapAnswer['places'] = { none: new Map(), source: new Map(), area: new Map(), owner: new Map() }
const INSET = { top: 12, right: 12, bottom: 12, left: 12 }
/** About as wide as it is high: it stands in a narrow column. */
const WIDE = 1.3

/** A link goes to the thing when the table at its end was not asked: the number of the customer stood in the invoice already. */
function atThings(drawn: readonly GraphEntry[]): GraphEntry[] {
  const there = new Set(drawn.map(graphKey))
  const end = (key: string | undefined): string | undefined => {
    const thing = key === undefined || there.has(key) ? undefined : drawn.find(({ kind, parts }) => kind === 'thing' && parts?.includes(key))
    return thing ? graphKey(thing) : key
  }
  return drawn.map((entry) => (entry.kind === 'link' ? { ...entry, from: end(entry.from), to: end(entry.to) } : entry))
}

export default function CountedPicture({ entries, chosen, onChoose }: CountedPictureProps) {
  const { t } = useTranslation()
  const sourceName = useSourceName()
  const answer = useMemo((): MapAnswer => {
    // as it counted for this answer: what somebody has changed since then is no draft in it
    const drawn = placed(atThings(entries.flatMap(({ kind, id, title, content }) => graphEntryOf({ kind, content: { ...content, id, title }, state: 'approved' }) ?? [])))
    return { entries: drawn, places: NO_PLACES, names: Object.fromEntries([...new Set(drawn.flatMap(({ sources }) => sources))].map((source) => [`source:${source}`, sourceName(source)])), mayWrite: false }
  }, [entries, sourceName])
  const wanted = useMemo(() => ({ ...NOTHING_WANTED, kinds: [...new Set(answer.entries.map(({ kind }) => kind))] as GraphEntry['kind'][] }), [answer])
  const { graph, scene } = useShown(t, answer, wanted, WIDE)
  const box = (key: string) => graph.boxes.find((one) => one.key === key)
  /** "Complaint is about Customer". Null: a line without a name. */
  const sentenceOf = ({ from, to, entry }: GraphLine): string | null => {
    const [one, other] = [box(from), box(to)]
    return entry && one && other ? `${nameOf(one.entry)} ${nameOf(entry)} ${nameOf(other.entry)}` : null
  }
  const said = graph.lines.flatMap((line) => sentenceOf(line) ?? [])
  return (
    <div className="flex h-56 min-w-0 flex-col" data-counted-picture={graph.boxes.length}>
      <MapPicture
        scene={scene} chosen={chosen} inset={INSET} lid={0} isInScrollingPage canMove={false} onGroup={() => {}} onMoved={() => {}}
        onChoose={(key) => { if (key !== null) onChoose(graph.lines.find((line) => line.key === key)?.entry ? key : (box(key)?.key ?? key)) }}
        labelOf={(key) => { const one = box(key); return one ? t('companyMap.graph.boxLabel', { title: nameOf(one.entry), kind: kindWord(t, one.kind), state: stateWord(t, one.state, one.entry) }) : key }}
        tipOf={(mark) => {
          const one = box(mark.key)
          if (one) return [nameOf(one.entry), underOf(t, one, answer.names)]
          const line = graph.lines.find(({ key }) => key === mark.key)
          return (line && sentenceOf(line)) ? [sentenceOf(line)!] : []
        }}
      />
      {/* a screen reader has the boxes as buttons, and nothing of the lines between them */}
      {said.length > 0 && <ul role="list" className="sr-only" data-counted-links={said.length}>{said.map((one) => <li key={one}>{one}</li>)}</ul>}
    </div>
  )
}
