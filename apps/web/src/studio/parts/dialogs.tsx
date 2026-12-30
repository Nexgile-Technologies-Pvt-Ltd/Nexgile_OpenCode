/** What an Owner or an Admin is asked before a new part of Studio goes on or off, and when they ask Nexgile for one (RDY-1). */
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PART_LIMITS as L, type StudioPart, type StudioPartStops } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { FIELD, LABEL, useStep } from '../release/parts'
import { useUnsentText } from '../unsent'
import { partProblem, refusalOf, WHAT, type PartHere } from './part-words'

interface DialogProps {
  client: StudioClient
  orgId: string
  part: PartHere
  onClose(): void
  /** The part is another one now: after the press, or because somebody else was faster. */
  onPart(part: StudioPart): void
  /** What was asked for is so. */
  onDone(part: StudioPart): void
}

function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = partProblem(t, error)
  if ('text' in problem) return <Notice>{problem.text}</Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** What the person writes. Without it nothing is sent. */
function Words({ label, hint, missing, value, max, rows, onChange, isMissing, disabled }: { label: string; hint: string; missing: string; value: string; max: number; rows: number; onChange(text: string): void; isMissing: boolean; disabled: boolean }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      <textarea
        id={id} rows={rows} dir="auto" value={value} maxLength={max} disabled={disabled} aria-required="true" aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`}
        onChange={(event) => onChange(event.target.value)} className={`${FIELD} w-full py-1.5`} data-part-text=""
      />
      {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive" data-part-text-missing="">{missing}</p>}
    </div>
  )
}

function Counted({ name, title, list }: { name: string; title: string; list: ReadonlyArray<{ what: keyof typeof WHAT; count: number }> }) {
  const { t } = useTranslation()
  const id = useId()
  if (list.length === 0) return null
  return (
    <div data-part-counted={name}>
      <p id={id} className="font-medium">{title}</p>
      <ul aria-labelledby={id} className="list-disc ps-5">{list.map(({ what, count }) => <li key={what} data-what={what}>{t(WHAT[what], { count, number: formatNumber(count) })}</li>)}</ul>
    </div>
  )
}

function Stops({ stops: { stops, holds } }: { stops: StudioPartStops }) {
  const { t } = useTranslation()
  return (
    <>
      <Counted name="stops" title={t('studio.parts.turnOff.stops')} list={stops} />
      <Counted name="holds" title={t('studio.parts.turnOff.holds')} list={holds} />
    </>
  )
}

/** The part goes from what it was when the dialog opened to the other. That does not change while the dialog is open. */
export function TurnDialog({ client, orgId, part: { name, about, now }, hasRuntime, onClose, onPart, onDone }: DialogProps & { hasRuntime: boolean }) {
  const { t } = useTranslation()
  const [isOn] = useState(!now.isOn)
  const place = `studio.parts.${orgId}.${name}.${isOn ? 'on' : 'off'}`
  const [reason, setReason] = useUnsentText(place)
  const [isMissing, setIsMissing] = useState(false)
  const { busy, error, run } = useStep(undefined, partProblem)
  const look = useCallback((signal: AbortSignal) => client.call('studio.parts.stops', { params: { orgId, part: name } }, { signal }), [client, orgId, name])
  const { value: stops, error: unread, reading } = useRead(isOn ? null : look)
  const send = () => {
    setIsMissing(reason.trim() === '')
    if (reason.trim() === '') return
    void run('turn', async () => {
      let part: StudioPart
      try {
        part = await client.call('studio.parts.turn', { params: { orgId, part: name }, body: { isOn, reason: reason.trim(), number: now.number } })
      } catch (caught) {
        const refusal = refusalOf(caught)
        // The answer to an earlier press got lost, or somebody else did the same: it is as the person wants it
        if (refusal === null || refusal.reason !== 'turned' || refusal.part.isOn !== isOn) {
          if (refusal !== null) onPart(refusal.part)
          throw caught
        }
        part = refusal.part
      }
      setReason('')
      onDone(part)
    })
  }
  const Send = isOn ? PrimaryButton : DangerButton
  const texts: ReactNode = isOn ? (
    <>
      <p>{about.does}</p>
      <p>{t('studio.parts.turnOn.what')}</p>
      {about.needs && !hasRuntime && <p data-part-no-runtime="">{t('studio.parts.turnOn.noRuntime')}</p>}
      {about.leaves && <p><span className="font-medium">{t('studio.parts.leaves')}</span> {about.leaves}</p>}
    </>
  ) : (
    <>
      <p>{about.off}</p>
      <p>{t('studio.parts.turnOff.kept')}</p>
      {about.parts && <p>{t('studio.parts.turnOff.runtime')}</p>}
    </>
  )
  return (
    <SettingsDialog
      name="studio-part-turn" title={t(isOn ? 'studio.parts.turnOn.title' : 'studio.parts.turnOff.title', { name: about.title })} description={texts} wide busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><Send type="submit" disabled={busy !== null}>{t(isOn ? 'studio.parts.turnOn.do' : 'studio.parts.turnOff.do')}</Send></>}
    >
      {!isOn && (
        <div className="flex min-w-0 flex-col gap-2 text-label-sm empty:sr-only" aria-busy={reading || undefined} aria-live="polite">
          {reading && <LoadingRows label={t('studio.parts.turnOff.counting')} />}
          {unread !== null && <p data-part-not-counted="">{t('studio.parts.turnOff.notCounted')}</p>}
          {stops !== null && <Stops stops={stops} />}
        </div>
      )}
      <Words
        label={t('studio.parts.reason')} hint={t('studio.parts.reasonHint')} missing={t('studio.parts.reasonMissing')} value={reason} max={L.reason} rows={2}
        onChange={(text) => { setReason(text); setIsMissing(false) }} isMissing={isMissing} disabled={busy !== null}
      />
      <Refused error={error} />
    </SettingsDialog>
  )
}

export function AskDialog({ client, orgId, part: { name, about, now }, onClose, onPart, onDone }: DialogProps) {
  const { t } = useTranslation()
  const [text, setText] = useUnsentText(`studio.parts.${orgId}.${name}.ask`, now.asked?.for ?? '')
  const [isMissing, setIsMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, partProblem)
  const send = () => {
    const body = { for: text.trim() }
    setIsMissing(body.for === '')
    if (body.for === '') return
    void run('ask', async () => {
      try {
        const part = await once(body, (idempotencyKey) => client.call('studio.parts.ask', { params: { orgId, part: name }, body }, { idempotencyKey }))
        setText(now.asked?.for ?? '')
        onDone(part)
      } catch (caught) {
        const refusal = refusalOf(caught)
        if (refusal !== null) onPart(refusal.part)
        throw caught
      }
    })
  }
  return (
    <SettingsDialog
      name="studio-part-ask" title={t('studio.parts.askFor.title', { name: about.title })} description={<p>{about.does}</p>} wide busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t('studio.parts.askFor.do')}</PrimaryButton></>}
    >
      <Words
        label={t('studio.parts.askFor.what')} hint={t('studio.parts.askFor.hint')} missing={t('studio.parts.askFor.missing')} value={text} max={L.askedFor} rows={4}
        onChange={(next) => { setText(next); setIsMissing(false) }} isMissing={isMissing} disabled={busy !== null}
      />
      <Refused error={error} />
    </SettingsDialog>
  )
}
