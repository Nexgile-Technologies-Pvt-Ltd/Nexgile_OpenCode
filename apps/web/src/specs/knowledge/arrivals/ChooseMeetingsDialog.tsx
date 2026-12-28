/**
 * KNW-6: which of the reader's meetings at one place come to the project: a series, those with certain words in their name, or the ones
 * they are asked about. For a series and for words the reader says once that everybody in them knows; without it nothing is chosen.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ARRIVING_MEETING_LIMITS as L, type ArrivingMeetingPlace, type MeetingChoice, type MeetingSeriesList } from '@nexgile/platform-client'
import { formatDate } from '../../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { Choice } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { nameProps } from '../../../shell/display'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import type { SpecsProblem } from '../../specs-errors'
import { arrivalsProblem, choiceBody, type ChoiceField, type ChoiceForm, type Words } from './model'
import type { ArrivalsClient } from './use-arrivals'

/** With more series than this there is a field to find one. */
const FIND_FROM = 8

export function KnowsBox({ id, checked, busy, label, hint, error, onChange, ...data }: { id: string; checked: boolean; busy: boolean; label: string; hint?: string; error?: string | null; onChange(checked: boolean): void; [data: `data-${string}`]: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex min-w-0 items-start gap-3 rounded-md border border-border p-3 text-label-sm pointer-coarse:min-h-11">
        <input
          type="checkbox"
          id={id}
          className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
          checked={checked}
          disabled={busy}
          onChange={(event) => onChange(event.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined}
          {...data}
        />
        <span className="min-w-0 wrap-anywhere">{label}</span>
      </label>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
    </div>
  )
}

/** For the project, or for the reader alone; without the right to add files to the project it is the second. */
export function ForWhom({ isPrivate, mayAdd, busy, onPick }: { isPrivate: boolean; mayAdd: boolean; busy: boolean; onPick(isPrivate: boolean): void }) {
  const { t } = useTranslation()
  if (!mayAdd) return <p className="text-label-sm" data-arrivals-only-you="">{t('specs.knowledge.arrivals.whom.onlyYou')}</p>
  return (
    <Choice
      legend={t('specs.knowledge.arrivals.whom.legend')}
      name="for"
      value={isPrivate ? 'me' : 'project'}
      busy={busy}
      onPick={(value: 'project' | 'me') => onPick(value === 'me')}
      options={[
        { value: 'project', label: t('specs.knowledge.arrivals.whom.project') },
        { value: 'me', label: t('specs.knowledge.arrivals.whom.me'), hint: t('specs.knowledge.arrivals.whom.meHint') },
      ]}
    />
  )
}

type Series = { state: 'loading' } | { state: 'ready'; list: MeetingSeriesList } | { state: 'failed'; problem: SpecsProblem }

export function ChooseMeetingsDialog({ place, orgId, projectId, mayAdd, client, onChosen, onClose }: {
  place: Pick<ArrivingMeetingPlace, 'id' | 'name'>
  orgId: string
  projectId: string
  mayAdd: boolean
  client: ArrivalsClient
  onChosen(choice: MeetingChoice): Promise<void> | void
  onClose(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<ChoiceForm>({ connectionId: place.id, kind: null, series: null, words: '', isPrivate: !mayAdd, everyoneKnows: false, outsideKnow: false })
  const [missing, setMissing] = useState<Partial<Record<ChoiceField, Words>>>({})
  const [series, setSeries] = useState<Series>({ state: 'loading' })
  const [find, setFind] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const turn = useRef(0)
  /** The same key for the same form, so that a request that was lost on its way back is not a second choice. */
  const key = useRef<{ of: string; value: string } | null>(null)

  const readSeries = useCallback(async () => {
    const mine = ++turn.current
    setSeries({ state: 'loading' })
    try {
      const list = await client.call('specs.arrivals.series', { params: { orgId, projectId, connectionId: place.id } })
      if (mine === turn.current) setSeries({ state: 'ready', list })
    } catch (error) {
      if (mine === turn.current) setSeries({ state: 'failed', problem: arrivalsProblem(error) })
    }
  }, [client, orgId, projectId, place.id])
  // the place is asked only once the reader wants a series
  const wantsSeries = form.kind === 'series'
  useEffect(() => {
    if (wantsSeries) void readSeries()
  }, [wantsSeries, readSeries])
  useEffect(() => () => void turn.current++, [])

  const change = (patch: Partial<ChoiceForm>) => {
    setForm((now) => ({ ...now, ...patch }))
    setMissing((now) => Object.fromEntries(Object.entries(now).filter(([field]) => !(field in patch))))
    setProblem(null)
  }
  const said = (field: ChoiceField): string | null => {
    const words = missing[field]
    return words ? t(words.key, words.values) : null
  }

  async function choose() {
    if (running.current) return
    const checked = choiceBody(form)
    if (checked.missing) {
      setMissing(checked.missing)
      // the first field that is wrong takes the focus
      const first = (['kind', 'series', 'words', 'everyoneKnows'] as const).find((field) => checked.missing[field])
      document.querySelector<HTMLElement>(`[data-arrivals-choose] ${first === 'words' ? `#${CSS.escape(`${id}-words`)}` : first === 'everyoneKnows' ? `#${CSS.escape(`${id}-knows`)}` : `[data-arrivals-field="${first}"] input`}`)?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    const of = JSON.stringify(checked.body)
    if (key.current?.of !== of) key.current = { of, value: crypto.randomUUID() }
    try {
      await onChosen(await client.call('specs.arrivals.choose', { params: { orgId, projectId }, body: checked.body }, { idempotencyKey: key.current.value }))
      onClose()
    } catch (error) {
      const refused = arrivalsProblem(error)
      setProblem(refused)
      if (refused.key === 'specs.knowledge.arrivals.errors.noSuchSeries') {
        setForm((now) => ({ ...now, series: null }))
        void readSeries()
      }
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const all = series.state === 'ready' ? series.list.series : []
  const wanted = find.trim().toLowerCase()
  const shown = all.filter((one) => one.key === form.series || one.name.toLowerCase().includes(wanted))
  return (
    <SettingsDialog
      name="choose-meetings"
      wide
      scrollBody
      busy={busy}
      title={t('specs.knowledge.arrivals.choose.title', { place: place.name })}
      onClose={onClose}
      onSubmit={() => void choose()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-arrivals-choose-yes="">
            {t(busy ? 'specs.knowledge.arrivals.choose.busy' : form.kind === 'ask' ? 'specs.knowledge.arrivals.choose.askMe' : 'specs.knowledge.arrivals.choose.yes')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-5 text-label-sm" data-arrivals-choose="">
        <div data-arrivals-field="kind" className="flex flex-col gap-1">
          <Choice
            legend={t('specs.knowledge.arrivals.choose.which')}
            name="which"
            value={form.kind}
            busy={busy}
            onPick={(kind) => change({ kind })}
            options={[
              { value: 'series', label: t('specs.knowledge.arrivals.choose.series'), hint: t('specs.knowledge.arrivals.choose.seriesHint') },
              { value: 'words', label: t('specs.knowledge.arrivals.choose.words'), hint: t('specs.knowledge.arrivals.choose.wordsHint') },
              { value: 'ask', label: t('specs.knowledge.arrivals.choose.ask'), hint: t('specs.knowledge.arrivals.choose.askHint') },
            ]}
          />
          {said('kind') && <p role="alert" className="text-destructive">{said('kind')}</p>}
        </div>
        {form.kind === 'series' && (
          <div data-arrivals-field="series" data-arrivals-series={series.state} className="flex min-w-0 flex-col gap-2" aria-busy={series.state === 'loading'}>
            {series.state === 'loading' && <SkeletonRows rows={3} label={t('specs.knowledge.arrivals.choose.seriesLoading', { place: place.name })} />}
            {series.state === 'failed' && <SpecsProblemNotice problem={series.problem} onRetry={() => void readSeries()} />}
            {series.state === 'ready' && all.length === 0 && <p role="status">{t('specs.knowledge.arrivals.choose.seriesNone')}</p>}
            {all.length > FIND_FROM && <TextField id={`${id}-find`} label={t('specs.knowledge.arrivals.choose.find')} value={find} disabled={busy} onChange={(event) => setFind(event.target.value)} autoComplete="off" data-arrivals-find="" />}
            {all.length > 0 && (
              <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy}>
                <legend className="mb-1.5 font-medium">{t('specs.knowledge.arrivals.choose.whichSeries')}</legend>
                <div className="flex max-h-60 min-w-0 flex-col overflow-y-auto rounded-md border border-border">
                  {shown.map((one) => (
                    <label key={one.key} className="flex min-w-0 cursor-pointer items-start gap-3 border-b border-border px-3 py-2 last:border-b-0 hover:bg-hover pointer-coarse:min-h-11">
                      <input type="radio" name={`${id}-series`} value={one.key} checked={form.series === one.key} onChange={() => change({ series: one.key })} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
                      <span className="flex min-w-0 flex-col">
                        <span className="min-w-0 wrap-anywhere" {...nameProps(one.name)} />
                        {(one.nextAt ?? one.lastAt) && <span className="text-foreground/70">{t(one.nextAt ? 'specs.knowledge.arrivals.choose.next' : 'specs.knowledge.arrivals.choose.last', { day: formatDate(one.nextAt ?? one.lastAt!) })}</span>}
                      </span>
                    </label>
                  ))}
                  {shown.length === 0 && <p role="status" className="px-3 py-2">{t('specs.knowledge.arrivals.choose.findNone')}</p>}
                </div>
              </fieldset>
            )}
            {series.state === 'ready' && series.list.more && <p className="text-foreground/70">{t('specs.knowledge.arrivals.choose.more', { max: L.seriesShown })}</p>}
            {said('series') && <p role="alert" className="text-destructive">{said('series')}</p>}
          </div>
        )}
        {form.kind === 'words' && (
          <TextField
            id={`${id}-words`}
            label={t('specs.knowledge.arrivals.choose.wordsLabel')}
            hint={t('specs.knowledge.arrivals.choose.wordsHelp')}
            error={said('words')}
            value={form.words}
            maxLength={L.wordsChars}
            disabled={busy}
            onChange={(event) => change({ words: event.target.value })}
            autoComplete="off"
            data-arrivals-words=""
          />
        )}
        {form.kind !== null && <ForWhom isPrivate={form.isPrivate} mayAdd={mayAdd} busy={busy} onPick={(isPrivate) => change({ isPrivate })} />}
        {(form.kind === 'series' || form.kind === 'words') && (
          <div className="flex min-w-0 flex-col gap-3">
            <KnowsBox id={`${id}-knows`} checked={form.everyoneKnows} busy={busy} label={t(form.isPrivate ? 'specs.knowledge.arrivals.choose.knowsMe' : 'specs.knowledge.arrivals.choose.knows')} hint={t('specs.knowledge.arrivals.choose.record')} error={said('everyoneKnows')} onChange={(everyoneKnows) => change({ everyoneKnows })} data-arrivals-knows="" />
            <KnowsBox id={`${id}-outside`} checked={form.outsideKnow} busy={busy} label={t('specs.knowledge.arrivals.choose.outside')} hint={t('specs.knowledge.arrivals.choose.outsideHint')} onChange={(outsideKnow) => change({ outsideKnow })} data-arrivals-outside="" />
          </div>
        )}
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
