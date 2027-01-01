/** What happened and when, each entry with the place that shows it, and the draft of the report afterwards that is made from it. */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { INCIDENT_LIMITS, type Incident, type IncidentTime } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { keepUnsent, useUnsentText } from '../../studio/unsent'
import { useStep } from '../use-step'
import { CARD, FIELD, FOCUS, HEADING, Refused, SMALL_BUTTON, Source } from './parts'
import { incidentProblem } from './problems'
import type { IncidentsClient } from './use-incidents'
import { eventWords, minutesAfter, timeWord } from './words'

/** So many stand there at first: the beginning and the end say the most. */
const FIRST = 14

export function TimeLine({ incident, action }: { incident: Incident; action?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [isAll, setAll] = useState(false)
  const now = serverNow()
  const { timeLine } = incident
  const alarmAt = timeLine.find(({ kind }) => kind === 'alarm')?.at ?? incident.beganAt
  const hidden = isAll ? 0 : Math.max(0, timeLine.length - FIRST - 1)
  const shown = hidden > 0 ? [...timeLine.slice(0, FIRST / 2), ...timeLine.slice(-FIRST / 2)] : timeLine
  const says = ({ kind, source, at }: IncidentTime) => {
    if (source) return <Source source={source} />
    const after = kind === 'report' ? minutesAfter(t, at, alarmAt) : null
    return after && <span className="text-secondary">{after}</span>
  }
  return (
    <section className={`${CARD} flex flex-col gap-3 p-4 sm:p-6`} aria-labelledby={id} data-time-line={timeLine.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className={HEADING}>{t('web.incidents.time.title')}</h2>
        {action}
      </div>
      <ol className="flex min-w-0 flex-col text-label-sm sm:text-label">
        {shown.map((entry, n) => (
          <li key={n} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border py-2" data-time={entry.kind}>
            <time dateTime={entry.at} title={formatDateTime(entry.at)} className="shrink-0 font-mono text-label-sm tabular-nums">{timeWord(entry.at, now)}</time>
            <span className="min-w-0 flex-1 basis-48 wrap-anywhere" dir="auto">{eventWords(t, entry)}</span>
            <span className="min-w-0 text-label-sm wrap-anywhere">{says(entry)}</span>
            {hidden > 0 && n === FIRST / 2 - 1 && <SecondaryButton className={`${SMALL_BUTTON} basis-full`} onClick={() => setAll(true)} data-all-times="">{t('web.incidents.time.more', { count: hidden })}</SecondaryButton>}
          </li>
        ))}
      </ol>
    </section>
  )
}

type DraftNow = NonNullable<Incident['draft']>

function DraftForm({ client, orgId, incident, title, draft, isOld, said, onTyped, onSaved, onOther }: {
  client: IncidentsClient; orgId: string; incident: Incident; title: RefObject<HTMLHeadingElement>; draft: DraftNow; /** Somebody else has changed it since. */ isOld: boolean; said: string
  onTyped(isChanged: boolean): void; onSaved(incident: Incident): void; onOther(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const place = `incident.${incident.id}.draft.${draft.version}`
  const [text, setText] = useUnsentText(place, draft.text)
  const [copied, setCopied] = useState('')
  const { busy, error, run, clear } = useStep()
  const isChanged = text !== draft.text
  useEffect(() => onTyped(isChanged), [onTyped, isChanged])
  const at = timeWord(draft.at, serverNow())
  const save = () => run(async () => {
    const after = await client.call('incidents.draft.save', { params: { orgId, incidentId: incident.id }, body: { text, version: draft.version } })
    // what was sent goes on standing here as the new draft, and is unsent no more
    keepUnsent(place, null)
    onSaved(after)
  })
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(t('web.incidents.draft.copied')), () => setCopied(t('web.incidents.draft.notCopied')))
  const isBehind = isOld || (error !== null && incidentProblem(error).isOld === true)
  return (
    <section className={`${CARD} flex flex-col gap-3 p-4 sm:p-6`} aria-labelledby={id} data-draft={draft.version}>
      <h2 id={id} ref={title} tabIndex={-1} className={`${HEADING} rounded-sm ${FOCUS}`}>{t('web.incidents.draft.title')}</h2>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{draft.by ? t('web.incidents.draft.changedBy', { name: draft.by.displayName ?? t('web.incidents.somebody'), at }) : t('web.incidents.draft.made', { at })}</p>
      <textarea aria-labelledby={id} aria-describedby={`${id}-hint`} value={text} readOnly={!incident.mayWrite || busy} maxLength={INCIDENT_LIMITS.draft} rows={Math.min(30, Math.max(12, text.split('\n').length + 1))} dir="auto" spellCheck
        onChange={({ target }) => { setText(target.value); setCopied(''); clear() }} className={`${FIELD} w-full resize-y px-3 py-2 font-mono text-label-sm`} data-draft-text="" />
      {isBehind ? (
        <Notice>
          <span className="flex flex-wrap items-center justify-between gap-2" data-draft-other="">
            <span className="min-w-0">{t('web.incidents.draft.other')}</span>
            <SecondaryButton className="min-h-9" onClick={() => { setText(draft.text); onOther() }} data-read-draft="">{t('web.incidents.draft.readOther')}</SecondaryButton>
          </span>
        </Notice>
      ) : <Refused error={error} />}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {incident.mayWrite && <PrimaryButton className="min-h-9 pointer-coarse:min-h-11" onClick={save} disabled={busy || !isChanged || isBehind} data-save-draft="">{t(busy ? 'web.incidents.draft.saving' : 'web.incidents.draft.save')}</PrimaryButton>}
        <SecondaryButton className="min-h-9 pointer-coarse:min-h-11" onClick={() => void copy()} data-copy-draft="">{t('web.incidents.draft.copy')}</SecondaryButton>
        <span role="status" className="text-label-sm text-secondary" data-draft-said="">{copied || (isChanged ? '' : said)}</span>
      </div>
    </section>
  )
}

/**
 * The draft: a person writes on in it, and copies it to where such reports are kept. What they type stays when somebody else saves meanwhile. What
 * they saved themselves is the same form with the same button: a new one would take the focus, and "Saved" would not be read out.
 */
export function Draft({ client, orgId, incident, title, onChanged }: { client: IncidentsClient; orgId: string; incident: Incident; title: RefObject<HTMLHeadingElement>; onChanged(incident?: Incident): void }) {
  const { t } = useTranslation()
  const newest = incident.draft!
  const [held, setHeld] = useState<DraftNow | null>(null)
  const [said, setSaid] = useState('')
  const draft = held ?? newest
  const now = useRef(draft)
  now.current = draft
  const typed = useCallback((isChanged: boolean) => setHeld(isChanged ? now.current : null), [])
  const [own, setOwn] = useState({ began: draft.version, saved: draft.version })
  const form = draft.version === own.saved ? own.began : draft.version
  return (
    <DraftForm key={form} client={client} orgId={orgId} incident={incident} title={title} draft={draft} isOld={draft.version !== newest.version} said={said} onTyped={typed}
      onSaved={(after) => { setOwn({ began: form, saved: after.draft!.version }); setHeld(null); setSaid(t('web.incidents.draft.saved')); onChanged(after) }} onOther={() => { setHeld(null); setSaid(''); onChanged() }} />
  )
}
