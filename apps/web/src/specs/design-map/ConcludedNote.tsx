/**
 * A box that only an agent saw (DGN-1): the lines of code from which it concluded that there is such a part, and **Confirm it** for whoever may
 * change the map. An editor's press is an edit of its block, that of somebody who may only suggest waits there.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { DesignMapBox, DesignMapChanged } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { documentHref } from './MapTree'

/** What the platform refuses with a reason: somebody was quicker, or it waits already. */
const REFUSED: Readonly<Record<string, string>> = { no_change: 'specs.designMap.box.confirmedAlready', being_changed: 'specs.designMap.box.confirmWaits', waiting: 'specs.designMap.box.confirmWaits' }

export interface ConcludedNoteProps {
  box: DesignMapBox
  at: { orgSlug: string; projectKey: string }
  orgId: string
  projectId: string
  client: Pick<SpecsClient, 'call'>
  /** Null for somebody who may not change the map. */
  onConfirmed: ((answer: DesignMapChanged) => void) | null
  /** Somebody was quicker: the map is read again. */
  onStale(): void
}

export function ConcludedNote({ box, at, orgId, projectId, client, onConfirmed, onStale }: ConcludedNoteProps) {
  const { t } = useTranslation()
  const [isSending, setSending] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => {
      isThere.current = false
    }
  }, [])
  const submitter = useMemo(() => new Submitter<string, DesignMapChanged>((id, idempotencyKey) => client.call('specs.designMap.change', { params: { orgId, projectId }, body: { what: 'confirm', box: id } }, { idempotencyKey })), [client, orgId, projectId])
  const places = box.concludedFrom ?? []
  if (places.length === 0) return null

  async function confirm() {
    if (submitter.busy) return
    setRefused(null)
    setProblem(null)
    setSending(true)
    const outcome = await submitter.submit(box.id)
    if (outcome.kind === 'done') onConfirmed?.(outcome.value)
    if (!isThere.current) return
    setSending(false)
    if (outcome.kind !== 'failed') return
    const reason = reasonOf(outcome.error) ?? ''
    const failed = specsProblem(outcome.error)
    if (REFUSED[reason]) {
      setRefused(REFUSED[reason])
      if (reason === 'no_change') onStale()
    } else setProblem(failed.gone ? { ...failed, key: 'specs.designMap.form.gone' } : failed)
  }

  const [document] = box.documents
  const href = document && documentHref(at, document)
  return (
    <section className="box-concluded" aria-label={t('specs.designMap.state.concluded')} data-box-concluded={places.length}>
      <p>{t('specs.designMap.box.concluded')}</p>
      <ul>
        {places.map((place) => {
          const words = place.line === null ? place.path : `${place.path}:${place.line}`
          return (
            <li key={`${place.repository} ${words}`}>
              {place.url ? <a href={place.url} target="_blank" rel="noopener noreferrer nofollow" dir="ltr" className="font-mono underline underline-offset-2 wrap-anywhere" data-box-concluded-from={words}>{words}</a> : <code dir="ltr" className="font-mono wrap-anywhere" data-box-concluded-from={words}>{words}</code>}
              {place.repository && <span className="block text-muted-foreground wrap-anywhere">{place.repository}</span>}
            </li>
          )
        })}
      </ul>
      {onConfirmed && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pointer-coarse:[&>button]:min-h-11" data-print-hide="">
          <PrimaryButton onClick={() => void confirm()} disabled={isSending} data-box-confirm=""><Check aria-hidden="true" className="me-1.5 inline size-3.5" />{t(isSending ? 'specs.designMap.form.sending' : 'specs.designMap.box.confirm')}</PrimaryButton>
          {document && href && <span className="text-muted-foreground">{t('specs.designMap.box.notSo')} <ShellLink href={href} className="underline underline-offset-2" data-box-not-so="">{t('specs.designMap.box.openDocument', { title: document.title })}</ShellLink></span>}
        </div>
      )}
      {refused && <p role="alert" data-box-confirm-refused="">{t(refused)}</p>}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void confirm() : undefined} retrying={isSending} />
    </section>
  )
}
