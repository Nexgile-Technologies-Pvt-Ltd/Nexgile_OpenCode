/**
 * Several proposals that one press approves (GRF-3): the list first, with each of them as it is now, and then the press. It is the page with which the list of entries does the same, in a dialog
 * over the picture. Loaded with the first press.
 */
import { useMemo, useState } from 'react'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import type { MapApproved } from '../../../studio/ontology/map-entry'
import { useMapText } from '../../../studio/ontology/map-text'
import { TogetherPage } from '../../../studio/ontology/TogetherPage'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { CompanyMapCalls } from '../../map'
import { problemWords } from '../../problem-words'
import { keyText } from '../edit/editing'
import { WhatItSays } from '../EntryMore'
import { Counted } from './Evidence'

export interface TogetherDialogProps {
  entries: readonly GraphEntry[]
  /** The one that the person has open, when the others belong to it. */
  lead: string | null
  calls: CompanyMapCalls
  hrefOf(key: string): string
  /** "Contract is signed by Customer": the word of a link alone says too little. */
  called(key: string): string | null
  onClose(): void
  /** The person does not want these to go with others. What only could not go yet is not among them. */
  onTakeOut(keys: readonly string[]): void
  onApproved(answer: MapApproved): void
}

export default function TogetherDialog({ entries, lead, calls, hrefOf, called, onClose, onTakeOut, onApproved }: TogetherDialogProps) {
  const t = useMapText()
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [isBusy, setIsBusy] = useState(false)
  // the list stays as it was shown, whatever the graph hears meanwhile. What changed is said at each of them
  const [all] = useState(() => entries.map((entry) => ({ kind: entry.kind, id: entry.id, title: entry.title })))
  const items = useMemo(() => all.filter((one) => !out.has(graphKey(one))), [all, out])
  const asked = useMemo(() => ({
    get: calls.get,
    approve: ((body, idempotencyKey) => calls.approve({ ...body, ...(lead !== null && body.entries.some((one) => `${one.kind}/${one.id}` === lead) && { lead: keyText(lead) }) }, idempotencyKey)) satisfies CompanyMapCalls['approve'],
  }), [calls, lead])
  return (
    <SettingsDialog title={t('studio.map.together.title', { count: items.length })} onClose={onClose} busy={isBusy} wide="lg" scrollBody name="map-together">
      <TogetherPage
        items={items} calls={asked} hrefOf={({ kind, id }) => hrefOf(`${kind}/${id}`)} called={({ kind, id }) => called(`${kind}/${id}`)} isInDialog allOfIt={t('companyMap.graph.decide.allOfIt')} onBusy={setIsBusy} onApproved={onApproved}
        said={(entry) => <><WhatItSays entry={entry as CompanyMapEntry} calls={calls} isShort /><Counted entry={entry as CompanyMapEntry} /></>} isLead={({ kind, id }) => `${kind}/${id}` === lead} sayProblem={({ kind, content }, problem) => problemWords(t, kind, content, problem)}
        onTakeOut={(some, isBlocked) => {
          const keys = some.map(({ kind, id }) => `${kind}/${id}`)
          setOut((before) => new Set([...before, ...keys]))
          if (!isBlocked) onTakeOut(keys)
        }}
      />
    </SettingsDialog>
  )
}
