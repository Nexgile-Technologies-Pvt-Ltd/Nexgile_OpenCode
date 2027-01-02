/**
 * **We have agreed** (IMP-6): how the two specs were settled, in a person's words, for the wordings they see here. When
 * a wording changes while it is open, the dialog says so, shows the new ones and keeps what was typed. An agreement that
 * is there can be changed or taken back.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OVERLAP_LIMITS, type SpecOverlap } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useOpened } from '../../shell/opened'
import { Labelled, TEXT_AREA } from '../urgent/parts'
import { isAgreed, overlapProblem, type OverlapProblem } from './model'
import { SharedParts } from './SharedParts'

export function AgreeDialog({ client, orgId, specId, overlap, onStale, onClose, onDone }: { client: SpecsClient; orgId: string; specId: string; overlap: SpecOverlap; onStale(): Promise<void>; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const opened = useOpened({ how: overlap.agreement?.how ?? null })
  const [how, setHow] = useState(overlap.agreement?.how ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<OverlapProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const words = how.trim()
  const tooLong = words.length > OVERLAP_LIMITS.howChars
  const params = { orgId, specId, overlapId: overlap.id }

  async function send(action: () => Promise<unknown>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
      if (open.current) onDone()
    } catch (error) {
      const next = overlapProblem(error)
      if (next.stale) await onStale()
      if (open.current) setProblem(next)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="overlap-agree"
      wide
      scrollBody
      busy={busy}
      title={t('specs.overlaps.agree.title')}
      description={<p>{t('specs.overlaps.agree.description', { spec: overlap.other?.title ?? '' })}</p>}
      onClose={onClose}
      onSubmit={() => words && !tooLong && void send(() => opened.send((was) => client.call('specs.overlaps.agree', { params, body: { how: words, key: overlap.key, was } })))}
      actions={
        <>
          {isAgreed(overlap) && <SecondaryButton onClick={() => void send(() => client.call('specs.overlaps.withdraw', { params }))} disabled={busy} data-overlap-withdraw="">{t('specs.overlaps.agree.withdraw')}</SecondaryButton>}
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !words || tooLong} aria-disabled={busy || !words || tooLong} data-overlap-agree-confirm="">{t(busy ? 'specs.overlaps.agree.saving' : 'specs.overlaps.agree.confirm')}</PrimaryButton>
        </>
      }
    >
      <SharedParts overlap={overlap} />
      <Labelled id={`${id}-how`} label={t('specs.overlaps.agree.how')} hint={<span className={tooLong ? 'text-destructive' : ''}>{t('specs.overlaps.agree.howHint', { used: words.length, max: OVERLAP_LIMITS.howChars })}</span>}>
        <textarea id={`${id}-how`} rows={4} className={TEXT_AREA} value={how} disabled={busy} maxLength={OVERLAP_LIMITS.howChars + 100} aria-invalid={tooLong ? true : undefined} aria-describedby={`${id}-how-hint`} onChange={event => setHow(event.target.value)} data-overlap-how="" />
      </Labelled>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
