/**
 * A caller of an API that no log knows, such as a partner or a team whose code is not here, or the contact of one that a log
 * knows by the same name (IMP-4). Without a route it is not known which routes it calls.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { API_CALLER_LIMITS, type ApiCallerByHand, type ApiCallerRoute } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameOf } from '../approvals/model'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { callersProblem, currentOf, routesToChoose, type CallersProblem } from './model'
import { MeanwhileNotice } from './MeanwhileNotice'
import { AREA, FAULT, FIELD, HINT, LABEL } from './parts'

const L = API_CALLER_LIMITS
/** Routes to choose from, drawn at once: a large API has more, and the search finds them. */
const CHOICES = 100

/** Who calls, whom to tell, which routes, and who wrote it. `isInLog`: a log has the name too; left out where that is not known. */
export function CallerFacts({ caller, isInLog }: { caller: ApiCallerByHand; isInLog?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="min-w-0 wrap-anywhere"><bdi className="font-medium">{caller.name}</bdi> · {t('specs.apiCallers.contact', { contact: caller.contact })}</p>
      {caller.routes.length > 0 ? (
        <p className="min-w-0 text-foreground/70 wrap-anywhere"><span className="font-mono">{caller.routes.slice(0, 5).join(', ')}</span>{caller.routes.length > 5 && ` ${t('specs.contracts.compare.andRoutes', { count: caller.routes.length - 5 })}`}</p>
      ) : isInLog !== undefined && <p className="min-w-0 text-foreground/70 wrap-anywhere">{t(isInLog ? 'specs.apiCallers.byHand.ofLog' : 'specs.apiCallers.byHand.unknownRoutes')}</p>}
      {caller.note && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir="auto">{caller.note}</p>}
      <p className={HINT}>{t('specs.apiCallers.byHand.changed', { person: nameOf(caller.updatedByName, t('specs.approvals.someone')), when: formatDateTime(caller.updatedAt) })}</p>
    </div>
  )
}

export interface HandCallerDialogProps {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  documentId: string
  /** The one that is changed; null adds one. */
  caller: ApiCallerByHand | null
  routes: readonly ApiCallerRoute[]
  /** What a new one begins with: the name of a caller in a log. */
  start?: { name?: string | undefined; routes?: string[] | undefined }
  onSaved(): void
  /** It was changed or taken out meanwhile: the page behind the dialog is old. */
  onStale(): void
  onClose(): void
}

export function HandCallerDialog({ client, orgId, documentId, caller, routes, start, onSaved, onStale, onClose }: HandCallerDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(caller?.name ?? start?.name ?? '')
  const [contact, setContact] = useState(caller?.contact ?? '')
  const [note, setNote] = useState(caller?.note ?? '')
  const [chosen, setChosen] = useState<readonly string[]>(caller?.routes ?? start?.routes ?? [])
  const [find, setFind] = useState('')
  const [pressed, setPressed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CallersProblem | null>(null)
  /** What somebody else wrote since the dialog was opened. */
  const [theirs, setTheirs] = useState<ApiCallerByHand | null>(null)
  /** The state that this one takes the place of, as far as the person has seen it. */
  const seenAt = useRef(caller?.updatedAt)
  const running = useRef(false)
  // a field takes the focus only once it is no longer disabled
  useEffect(() => {
    if (problem?.field === 'name') document.getElementById(`${id}-name`)?.focus()
  }, [problem, id])

  const missing = { name: name.trim() === '', contact: contact.trim() === '' }
  const tooMany = chosen.length > L.routesPerCaller
  const known = routesToChoose(caller?.routes ?? [], routes)
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const matching = known.filter((route) => words.every((word) => route.toLowerCase().includes(word)))
  const shown = matching.slice(0, CHOICES)

  async function save() {
    if (running.current) return
    setPressed(true)
    const first = missing.name ? 'name' : missing.contact ? 'contact' : null
    if (first) return document.getElementById(`${id}-${first}`)?.focus()
    if (tooMany) return
    running.current = true
    setBusy(true)
    setProblem(null)
    const body = { name: name.trim(), contact: contact.trim(), note: note.trim() || null, routes: [...chosen] }
    try {
      if (caller) await client.call('specs.apiCallers.change', { params: { orgId, documentId, callerId: caller.id }, body: { ...body, seenAt: seenAt.current } })
      else await client.call('specs.apiCallers.add', { params: { orgId, documentId }, body })
      onSaved()
    } catch (error) {
      const now = currentOf<ApiCallerByHand>(error)
      const next = now ? null : callersProblem(error)
      running.current = false
      setBusy(false)
      setProblem(next)
      if (now) {
        setTheirs(now)
        seenAt.current = now.updatedAt
      }
      if (now || next?.stale) onStale()
    }
  }

  return (
    <SettingsDialog
      name="api-caller"
      wide="lg"
      scrollBody
      title={t(caller ? 'specs.apiCallers.byHand.changeTitle' : 'specs.apiCallers.byHand.addTitle')}
      description={<p>{t('specs.apiCallers.byHand.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-api-caller-save="">{t(busy ? 'specs.apiCallers.saving' : 'specs.apiCallers.save')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-name`} label={t('specs.apiCallers.byHand.name')} hint={t('specs.apiCallers.byHand.nameHint')} error={pressed && missing.name ? t('specs.apiCallers.byHand.nameMissing') : problem?.field === 'name' ? t(problem.key, problem.values) : null} value={name} maxLength={L.nameChars} disabled={busy} autoComplete="off" onChange={(event) => { setName(event.target.value); setProblem(null) }} data-api-caller-name="" />
      <TextField id={`${id}-contact`} label={t('specs.apiCallers.byHand.contact')} hint={t('specs.apiCallers.byHand.contactHint')} error={pressed && missing.contact ? t('specs.apiCallers.byHand.contactMissing') : null} value={contact} maxLength={L.contactChars} disabled={busy} autoComplete="off" onChange={(event) => setContact(event.target.value)} data-api-caller-contact="" />
      <fieldset className="flex min-w-0 flex-col gap-2" data-api-caller-routes={chosen.length}>
        <legend className={LABEL}>{t('specs.apiCallers.byHand.routes')}</legend>
        <p className={HINT}>{t('specs.apiCallers.byHand.routesHint')}</p>
        {known.length === 0 ? <p className="text-label-sm">{t('specs.apiCallers.byHand.noRoutes')}</p> : (
          <>
            {known.length > 10 && <input type="search" aria-label={t('specs.apiCallers.find')} placeholder={t('specs.apiCallers.find')} className={FIELD} value={find} maxLength={200} disabled={busy} autoComplete="off" spellCheck={false} onChange={(event) => setFind(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} data-api-caller-find="" />}
            <ul className="max-h-56 min-w-0 overflow-y-auto rounded-md border border-border">
              {shown.map((route) => (
                <li key={route} className="min-w-0 px-3 py-1.5">
                  <label className="flex min-w-0 items-start gap-2 text-label-sm">
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.includes(route)} disabled={busy} onChange={(event) => setChosen((now) => (event.target.checked ? [...now, route] : now.filter((r) => r !== route)))} data-api-caller-route={route} />
                    <span className="min-w-0 font-mono wrap-anywhere">{route}</span>
                  </label>
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-2 text-label-sm">{t('specs.apiCallers.noneFound')}</li>}
            </ul>
            {matching.length > shown.length && <p className={HINT}>{t('specs.apiCallers.byHand.moreRoutes', { count: matching.length - shown.length, routes: formatNumber(matching.length - shown.length) })}</p>}
            <p role="status" className={tooMany ? FAULT : HINT}>{t(tooMany ? 'specs.apiCallers.byHand.tooManyRoutes' : 'specs.apiCallers.byHand.chosen', { count: tooMany ? L.routesPerCaller : chosen.length, routes: formatNumber(tooMany ? L.routesPerCaller : chosen.length) })}</p>
          </>
        )}
      </fieldset>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('specs.apiCallers.byHand.note')}</label>
        <textarea id={`${id}-note`} className={AREA} dir="auto" value={note} maxLength={L.noteChars} disabled={busy} onChange={(event) => setNote(event.target.value)} data-api-caller-note="" />
      </div>
      {theirs && !busy && <MeanwhileNotice words={t('specs.apiCallers.byHand.theirs')}><CallerFacts caller={theirs} /></MeanwhileNotice>}
      {problem?.field !== 'name' && <SpecsProblemNotice problem={problem && { ...problem, field: undefined }} />}
    </SettingsDialog>
  )
}
