/**
 * The proposal that is open beside the graph (GRF-3): what it says, what it rests on, and the decision. It is made of the parts of the page of an entry, with what decides about a proposal
 * and no more: there is room for a column. Everything else stands on the page of the entry. Loaded with the first proposal that is opened.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { LoadingStatus } from '../../../shell/LoadingState'
import { tellElsewhere, useShown } from '../../../studio/meanwhile'
import { Decisions, type DecisionsHandle } from '../../../studio/ontology/Decisions'
import { EntryStore } from '../../../studio/ontology/entry-store'
import { News, WhyNot } from '../../../studio/ontology/EntryView'
import type { MapDecide } from '../../../studio/ontology/map-entry'
import { useMapText } from '../../../studio/ontology/map-text'
import { mapProblem } from '../../../studio/ontology/map-words'
import { Problem } from '../../../studio/ontology/parts'
import { sameKey } from '../../../studio/ontology/place'
import type { ValuesSeen } from '../../versions/Values'
import { problemWords } from '../../problem-words'
import { WhatItChanges } from '../../versions/WhatItChanges'
import type { GraphEditing } from '../edit/editing'
import { WhatItSays } from '../EntryMore'
import { nameOf } from '../words'
import { WholeEntry } from '../WholeEntry'
import { Evidence } from './Evidence'
import { type Belonging, waits } from './proposals'
import type { ReadAhead } from './use-reads'
import { useSecondHalf } from './use-second-half'

export interface ProposalProps {
  entry: GraphEntry
  /** What was read for its line in the list. */
  ahead: ReadAhead
  editing: Pick<GraphEditing, 'calls' | 'client' | 'orgId'>
  /** They may ask the sources, so they can see what a change does to a number. */
  mayAsk: boolean
  mayApprove: boolean
  sourceOf(key: string): string
  belonging: Belonging
  /** Somebody pressed in the list that they reject it: the form with the reason opens. */
  isRejecting: boolean
  onRejecting(): void
  /** Opens it in the form in which the graph is changed. */
  onChange?: () => void
  onDecided(entry: CompanyMapEntry, decision: MapDecide['decision']): void
  onLater(): void
  /** All that belongs to it is looked at, and approved with it. */
  onTogether(): void
  /** The address of the tab Entries with this query, and of an entry in the graph. */
  hrefOf(search: string): string
  hrefOfEntry(key: string): string
}

export default function Proposal({ entry, ahead, editing, mayAsk, mayApprove, sourceOf, belonging, isRejecting, onRejecting, onChange, onDecided, onLater, onTogether, hrefOf, hrefOfEntry }: ProposalProps) {
  const t = useMapText()
  const { calls, client, orgId } = editing
  const key = graphKey(entry)
  const now = useRef(entry)
  now.current = entry
  const one = useMemo(() => new EntryStore<CompanyMapEntry>({ name: calls.name, decide: calls.decide, get: (of) => (sameKey(of, now.current) ? ahead.open(now.current) : calls.get(of)) }), [calls, ahead])
  const { entry: shown, was, error, reading, sending, refused, key: at } = useSyncExternalStore(one.subscribe, one.getSnapshot, one.getSnapshot)
  // when the person leaves, what fails from then on is told elsewhere
  useShown(() => { void one.open({ kind: entry.kind, id: entry.id }); return () => void one.open(null) }, [one, key])
  // the graph brings a new object when anything about the entry changed
  const seen = useRef(entry)
  useEffect(() => {
    const before = seen.current
    seen.current = entry
    if (before !== entry && graphKey(before) === key) void one.read()
  }, [one, entry, key])
  const decisions = useRef<DecisionsHandle>(null)
  const [values, setValues] = useState<ValuesSeen | null>(null)
  const isShown = shown !== null && sameKey(shown, at) && shown.kind === entry.kind && shown.id === entry.id
  // it rests on others, and one of them is not as it was when this was read
  useEffect(() => { if (isShown && ahead.isOld(entry)) void one.read() })
  const isSecondHalf = useSecondHalf(isShown ? key : null)
  // since when somebody can read it: a key that comes sooner was pressed before they saw it
  const card = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (isShown && card.current) card.current.dataset.since = String(performance.now()) }, [isShown, key])
  useEffect(() => {
    if (!isRejecting || !isShown) return
    decisions.current?.reject()
    onRejecting()
  }, [isRejecting, isShown, onRejecting])
  if (!isShown) {
    return error === null ? <LoadingStatus>{t('companyMap.loading')}</LoadingStatus> : <Problem error={error} onRetry={() => void one.read()} reading={reading} />
  }
  const decide = async (body: MapDecide): Promise<void> => {
    const decided = await one.decide(entry, body, (why) => tellElsewhere(t, why, { what: nameOf(entry), to: hrefOfEntry(key), problemOf: mapProblem }))
    if (decided) onDecided(decided.entry, body.decision)
  }
  const sure = values === null || values === 'known' ? null : { says: t(`companyMap.values.anyway.${values}`), yes: t('companyMap.values.anyway.do'), no: t('companyMap.values.anyway.wait') }
  const { along, apart } = belonging
  const mayTogether = mayApprove && along.length > 0 && shown.blocks.length === 0 && waits(entry)
  return (
    <div ref={card} className="flex min-w-0 flex-col gap-3 text-label-sm" data-proposal={key} data-proposal-revision={shown.revision} onClickCapture={isSecondHalf}>
      <News entry={shown} was={was} refused={refused} onSeen={() => one.seen()} />
      <WhatItSays entry={shown} calls={calls} isShort />
      <Evidence entry={shown} calls={calls} sourceOf={sourceOf} />
      {shown.kind === 'number' && mayAsk && <WhatItChanges key={`changes ${key} ${shown.revision}`} entry={shown} client={client} orgId={orgId} isOpen onSeen={setValues} />}
      <WhyNot entry={shown} mayDecide={mayApprove}>
        {shown.problems.length > 0 && <ul className="mt-1 flex min-w-0 list-disc flex-col gap-1 ps-5" data-proposal-problems={shown.problems.length}>{shown.problems.map((problem, at) => <li key={at} className="wrap-anywhere">{problemWords(t, shown.kind, shown.content, problem)}</li>)}</ul>}
      </WhyNot>
      {mayTogether && (
        <div className="flex min-w-0 flex-col items-start gap-2 rounded-lg bg-sunken p-3" data-belongs={along.length}>
          <p className="wrap-anywhere">{t('companyMap.graph.decide.belongTo', { count: along.length, number: formatNumber(along.length), titles: formatList(titlesOf(along, t('companyMap.graph.decide.others', { count: along.length - FIRST, number: formatNumber(along.length - FIRST) }))) })}</p>
          <SecondaryButton onClick={onTogether} disabled={sending !== null} data-approve-with="">{t('companyMap.graph.decide.withThem', { count: along.length, number: formatNumber(along.length) })}</SecondaryButton>
          {apart.length > 0 && <p className="text-secondary" data-belongs-apart={apart.length}>{t('companyMap.graph.decide.apart', { count: apart.length, number: formatNumber(apart.length) })}</p>}
        </div>
      )}
      {mayApprove && (
        <Decisions
          ref={decisions} key={`decide ${key} ${shown.revision}`} entry={shown} sending={sending} calls={calls} client={client} orgId={orgId} roles={[]} formOf={null} may={{ write: false, approve: true }} sure={sure} small={{ ...(onChange && { change: { says: t('companyMap.graph.decide.changeFirst'), open: onChange } }) }}
          onDecide={(body) => void decide(body)} onChange={() => undefined} onLater={onLater}
        />
      )}
      <WholeEntry entry={entry} mayDecide={false} hrefOf={hrefOf} />
    </div>
  )
}
const FIRST = 3
const titlesOf = (entries: readonly GraphEntry[], others: string): string[] => {
  const all = entries.map((one) => `“${nameOf(one)}”`)
  return all.length <= FIRST ? all : [...all.slice(0, FIRST), others]
}
