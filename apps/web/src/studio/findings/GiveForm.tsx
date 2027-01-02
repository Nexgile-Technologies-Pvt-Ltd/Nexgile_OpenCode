/**
 * Who looks after a finding, until when, and a note for them (EVA-8). It stands on the page of the finding, and for the worst one on the page of all agents. What was
 * changed waits for "Save": with a press the person hears of it. Whoever may not change the project reads it only.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_FINDING_LIMITS as L, type StudioAgentFinding } from '@nexgile/platform-client'
import { browserTimeZone, formatDay } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { statusOf } from '../../shell/errors'
import { Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { findingsProblem, Refused } from './problems'
import { FIELD, Labelled } from '../judges/parts'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useHolds, useSeen } from '../seen'
import { useKept } from '../tests/use-kept'
import { useUnsentText } from '../unsent'
import { useSettled } from './use-settled'
import { localDay } from './words'

/** The service names so many at once. With as many, some are missing, and a field finds the others. */
const MANY = 50

interface GiveFormProps {
  client: StudioClient
  orgId: string
  finding: StudioAgentFinding
  mayEdit: boolean
  /** It is saved: read it again. */
  onChanged(): void
}

export function GiveForm({ client, orgId, finding, mayEdit, onChanged }: GiveFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId, projectId: finding.project.id }
  const [find, setFind] = useState('')
  const q = useSettled(find.trim())
  const projectId = finding.project.id
  const people = useKept(useCallback((signal: AbortSignal) => client.call('studio.findings.people', { params: { orgId, projectId }, query: { q } }, { signal }), [client, orgId, projectId, q]))
  const [to, setTo] = useState<string | null | undefined>(undefined)
  const [until, setUntil] = useState<string | undefined>(undefined)
  const [note, setNote] = useUnsentText(`finding.note.${finding.id}`)
  const [isSaved, setSaved] = useState(false)
  const { busy, error, run } = useStep(onChanged, findingsProblem)
  const [seen, orTold] = useSeen(finding, (one) => `${one.givenTo?.id} ${one.until}`, to !== undefined || until !== undefined || note !== '')
  const once = useOnce()
  const untilHolds = useHolds(finding)
  const form = useRef<HTMLFormElement>(null)
  // the button that was pressed goes with what was changed
  useEffect(() => {
    if (isSaved && isFocusLost()) form.current?.querySelector<HTMLElement>('[data-give-to]')?.focus()
  }, [isSaved])
  const today = localDay(serverNow())
  const givenTo = finding.givenTo?.id ?? null
  const isLate = finding.until !== null && finding.until < today && finding.state !== 'repaired' && finding.state !== 'dismissed'
  // an organisation says who may change anything at all, and a project can say it anew: then nobody is told whom it could be given to
  if (!mayEdit || statusOf(people.error) === 403) {
    return (
      <p dir="auto" className="text-label-sm wrap-anywhere" data-given={givenTo ?? 'nobody'}>
        {finding.givenTo ? t(finding.until ? 'studio.findings.give.isUntil' : 'studio.findings.give.is', { name: nameOr(t, finding.givenTo), day: finding.until && formatDay(finding.until) }) : t('studio.findings.give.nobodyYet')}
      </p>
    )
  }
  const chosen = to === undefined ? givenTo : to
  const day = until ?? finding.until ?? ''
  const isOther = chosen !== givenTo
  const isOtherDay = day !== (finding.until ?? '')
  const isChanged = isOther || isOtherDay || note.trim() !== ''
  const isBusy = busy !== null
  const wrongDay = isOtherDay && day !== '' && day < today ? t('studio.findings.give.dayOver') : undefined
  const found = people.value?.people ?? []
  // whoever has it now can be chosen also when the words of the field leave them out
  const options = [...(finding.givenTo && !found.some((one) => one.id === givenTo) ? [{ id: givenTo!, name: nameOr(t, finding.givenTo) }] : []), ...found.map((one) => ({ id: one.id, name: written(one.name) }))]
  const hasMore = find !== '' || found.length >= MANY
  const change = (set: () => void) => {
    setSaved(false)
    set()
  }
  const reset = () => {
    setTo(undefined)
    setUntil(undefined)
    setNote('')
  }
  const save = () => {
    if (wrongDay) return
    void run('give', async () => {
      await orTold(once({ finding: finding.id, to, until, note: note.trim() }, (idempotencyKey, body) => client.call('studio.findings.give', { params: { ...params, findingId: finding.id }, body }, { idempotencyKey }), {
        ...(isOther && { to: chosen }), ...(isOtherDay && { until: day || null }), ...(note.trim() !== '' && { note: note.trim() }), timeZone: browserTimeZone() ?? 'UTC', version: seen.version,
      }))
      await untilHolds(onChanged)
      reset()
      setFind('')
      setSaved(true)
    })
  }
  return (
    <form ref={form} noValidate className="flex min-w-0 flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (isChanged && !isBusy) save() }} data-give={givenTo ?? 'nobody'}>
      {hasMore && (
        <Labelled id={`${id}-find`} label={t('studio.findings.give.find')}>
          <input id={`${id}-find`} type="search" dir="auto" autoComplete="off" value={find} maxLength={200} disabled={isBusy} onChange={({ target }) => setFind(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className={`${FIELD} h-10 w-full`} data-give-find="" />
        </Labelled>
      )}
      <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
        <Labelled id={`${id}-to`} label={t('studio.findings.give.who')}>
          <select id={`${id}-to`} value={chosen ?? ''} disabled={isBusy} aria-busy={people.reading || undefined} onChange={({ target }) => change(() => setTo(target.value || null))} className={`${FIELD} h-10 w-full truncate`} data-give-to="">
            <option value="">{t('studio.findings.give.nobody')}</option>
            {options.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-until`} label={t('studio.findings.give.until')} problem={wrongDay}>
          <input id={`${id}-until`} type="date" min={today} value={day} disabled={isBusy} aria-invalid={wrongDay ? true : undefined} aria-describedby={wrongDay ? `${id}-until-problem` : undefined} onChange={({ target }) => change(() => setUntil(target.value))} className={`${FIELD} h-10 w-full`} data-give-until="" />
        </Labelled>
      </div>
      {isLate && !isOtherDay && <p className="text-label-sm text-destructive" data-late="">{t('studio.findings.give.late')}</p>}
      <Labelled id={`${id}-note`} label={t('studio.findings.give.note')}>
        <textarea id={`${id}-note`} rows={1} dir="auto" maxLength={L.why} value={note} disabled={isBusy} onChange={({ target }) => change(() => setNote(target.value))} className={`${FIELD} field-sizing-content max-h-40 min-h-10 w-full py-2`} data-give-note="" />
      </Labelled>
      {isChanged && (
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-give-unsaved="">
          <PrimaryButton type="submit" disabled={isBusy} data-give-save="">{t(isBusy ? 'studio.findings.give.saving' : 'studio.findings.give.save')}</PrimaryButton>
          <SecondaryButton onClick={reset} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
        </div>
      )}
      {people.error !== null && <Problem error={people.error} reading={people.reading} onRetry={people.again} />}
      <Refused error={error} />
      <SaidHere isResult>{isSaved && <p className="text-label-sm" data-give-saved="">{t('studio.findings.give.saved')}</p>}</SaidHere>
    </form>
  )
}
