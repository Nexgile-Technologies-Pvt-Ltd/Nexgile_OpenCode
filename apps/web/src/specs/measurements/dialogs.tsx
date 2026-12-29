/**
 * The dialogs of the page Measurements (IMP-8). **Import a file** reads and compares the file first and keeps nothing until the
 * person has seen what it comes to. **Suggest targets** asks for the margin on each measured value and shows the requirement
 * it becomes as it is typed; the margins are a person's, so none is filled in.
 */
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { createIdempotencyKey, MEASUREMENT_LIMITS as L, type ImportedMeasurements, type Measurement, type Spec, type SuggestedMeasuredTargets } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { formatBytes, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { loadStandard } from '../checks/id-style'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { describedBy, Field } from '../parity/parts'
import { spreadsheetSeparator } from '../spreadsheet'
import { calledIn, canHaveTarget, EMPTY_ROW, marginIn, marginOf, marginRange, measurementsProblem, periodWords, previewOf, specsWithRequirements, targetProblems, targetsThere, valueWords, type MeasurementsProblem, type TargetRow, type TargetThere, type Words } from './model'
import { ChangeBadge, NoMonthEnd, SeriesFacts } from './parts'

export interface MeasurementsParams {
  orgId: string
  projectId: string
}
interface DialogProps {
  client: SpecsClient
  params: MeasurementsParams
  onClose(): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}

class FileGone extends Error {}

/** One request at a time; its problem stays until the next. */
function useSend(onStale: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MeasurementsProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function send(action: () => Promise<void>, onError?: (error: unknown) => MeasurementsProblem | null) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      const found = onError?.(error) ?? measurementsProblem(error)
      if (open.current) setProblem(found)
      if (found.stale) onStale()
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, send, clear: () => setProblem(null) }
}

const EXAMPLE = ['name,value,unit,period,source', 'Nightly run: end,05:25,time,2026-11-30,Control-M', 'Search: answer time,640,ms,2026-11-30,Web server'].join('\n')

/** What a file came to: each name with its values, and what they are beside the last ones. */
export function FilePreview({ answer }: { answer: ImportedMeasurements }) {
  const { t } = useTranslation()
  const short = answer.items.some((i) => !i.series.hasMonthEnd)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-measured-preview={answer.items.length}>
      <p className="text-label-sm" role="status">
        {t('specs.measurements.import.read', { rows: t('specs.measurements.rows', { count: answer.rows, formatted: formatNumber(answer.rows) }), names: t('specs.measurements.names', { count: answer.items.length, formatted: formatNumber(answer.items.length) }), period: periodWords(answer) })}{' '}
        {t(answer.already ? 'specs.measurements.import.already' : 'specs.measurements.import.nothingKept')}
      </p>
      {short && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-measured-warning="">{t('specs.measurements.noMonthEndText')}</p>}
      <ul className={SPECS_LIST}>
        {answer.items.map(({ series, change, before }) => (
          <li key={series.key} className="flex min-w-0 flex-col gap-2 px-3 py-3" data-measured-name={series.name}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="min-w-0 text-label-sm font-semibold wrap-anywhere" dir="auto">{series.name}</h3>
              {change && <ChangeBadge change={change} series={series} />}
              {!series.hasMonthEnd && <NoMonthEnd />}
            </div>
            <SeriesFacts series={series} />
            {before && <p className="text-label-sm text-foreground/70">{t('specs.measurements.before', { value: valueWords(before.average, before), period: periodWords(before) })}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ImportDialog({ client, params, onClose, onStale, onImported }: DialogProps & { onImported(answer: ImportedMeasurements): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send, clear } = useSend(onStale)
  const [decimal, setDecimal] = useState<'point' | 'comma'>(() => (spreadsheetSeparator() === 'semicolon' ? 'comma' : 'point'))
  const [file, setFile] = useState<File | null>(null)
  const [touched, setTouched] = useState(false)
  const [seen, setSeen] = useState<ImportedMeasurements | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const fault = !file ? t('specs.measurements.import.fileMissing') : file.size > L.bytes ? t('specs.measurements.import.fileTooLarge', { max: formatBytes(L.bytes) }) : null

  const read = (check: boolean) =>
    send(
      async () => {
        const bytes = new Uint8Array(
          await file!.arrayBuffer().catch(() => {
            // the file went away or was changed since it was chosen
            throw new FileGone()
          }),
        )
        const answer = await client.call('specs.measurements.import', { params, query: { decimal, check: check ? 'true' : 'false' } }, { rawBody: { contentType: 'text/csv', bytes } })
        if (check) setSeen(answer)
        else onImported(answer)
      },
      (error) => {
        // what was seen is not what would be kept
        setSeen(null)
        if (!(error instanceof FileGone)) return null
        setFile(null)
        return { key: 'specs.measurements.import.fileGone' }
      },
    )
  const again = () => {
    setSeen(null)
    clear()
  }

  return (
    <SettingsDialog
      // another step is another dialog: the focus goes to its start
      key={seen ? 'look' : 'file'}
      name="measurements-import"
      title={t(seen ? 'specs.measurements.import.lookTitle' : 'specs.measurements.import.title')}
      {...(seen ? {} : { description: <p>{t('specs.measurements.import.intro')}</p> })}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (seen) return void (seen.already ? onClose() : read(false))
        setTouched(true)
        if (fault) return document.getElementById(`${id}-file`)?.focus()
        void read(true)
      }}
      actions={
        seen ? (
          <>
            <SecondaryButton onClick={again} disabled={busy} data-measured-again="">{t('specs.measurements.import.other')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-measured-import="">{t(seen.already ? 'specs.measurements.import.close' : busy ? 'specs.measurements.import.importing' : 'specs.measurements.import.confirm')}</PrimaryButton>
          </>
        ) : (
          <>
            <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-measured-look="">{t(busy ? 'specs.measurements.import.reading' : 'specs.measurements.import.look')}</PrimaryButton>
          </>
        )
      }
    >
      {seen ? (
        <FilePreview answer={seen} />
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-label-sm font-medium">{t('specs.measurements.import.file')}</p>
            <p id={`${id}-file-hint`} className="text-label-sm text-foreground/70">{t('specs.measurements.import.fileHint', { max: formatNumber(L.rows) })}</p>
            <pre className="max-w-full overflow-x-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-label-sm" tabIndex={0} role="region" aria-label={t('specs.measurements.import.example')}>{EXAMPLE}</pre>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              aria-hidden="true"
              tabIndex={-1}
              onChange={(event) => {
                const picked = event.target.files?.[0]
                // the same file can be chosen again after it was changed
                event.target.value = ''
                if (!picked) return
                setFile(picked)
                clear()
              }}
              data-measured-file=""
            />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SecondaryButton id={`${id}-file`} className="gap-2" onClick={() => input.current?.click()} disabled={busy} aria-describedby={describedBy(`${id}-file`, true, touched && fault !== null)}>
                <FileUp aria-hidden="true" className="size-4 shrink-0" />
                {t(file ? 'specs.measurements.import.chooseOther' : 'specs.measurements.import.choose')}
              </SecondaryButton>
              {file && <span className="min-w-0 text-label-sm wrap-anywhere" role="status"><bdi>{file.name}</bdi> ({formatBytes(file.size)})</span>}
            </div>
            {touched && fault && <p id={`${id}-file-fault`} className="text-label-sm text-destructive">{fault}</p>}
          </div>
          <Field id={`${id}-decimal`} label={t('specs.measurements.import.decimal')}>
            <select id={`${id}-decimal`} className={SPECS_FIELD} value={decimal} disabled={busy} onChange={(event) => setDecimal(event.target.value === 'comma' ? 'comma' : 'point')} data-measured-decimal="">
              <option value="point">{t('specs.measurements.import.point')}</option>
              <option value="comma">{t('specs.measurements.import.comma')}</option>
            </select>
          </Field>
          <SpecsProblemNotice problem={problem} />
        </>
      )}
      {seen && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}

// ---- targets ----

/** The same request keeps its key, so that one that got through although its answer was lost is not done twice; another gets a new one. */
function useKey(): (body: unknown) => string {
  const last = useRef<{ said: string; key: string } | null>(null)
  return (body) => {
    const said = JSON.stringify(body)
    if (last.current?.said !== said) last.current = { said, key: createIdempotencyKey() }
    return last.current.key
  }
}

export interface TargetRowsProps {
  measurements: readonly Measurement[]
  rows: ReadonlyMap<string, TargetRow>
  language: SpecLanguage
  called: string
  busy: boolean
  /** What is wrong with a row, once somebody pressed the button. */
  problems: ReadonlyMap<string, Words>
  /** The criteria that the chosen document has from these measurements already, by the key of the measurement. */
  there?: ReadonlyMap<string, TargetThere>
  onRow(key: string, patch: Partial<TargetRow>): void
}

export function TargetRows({ measurements, rows, language, called, busy, problems, there, onRow }: TargetRowsProps) {
  const { t } = useTranslation()
  const id = useId()
  const all = measurements.map((m) => m.series)
  const system = calledIn(called, all.flatMap((s) => (rows.get(s.key)?.isChosen ? [there?.get(s.key)] : [])))
  return (
    <ul className={SPECS_LIST} aria-label={t('specs.measurements.targets.list')}>
      {measurements.filter((m) => canHaveTarget(m.series)).map(({ series }) => {
        const row = rows.get(series.key) ?? EMPTY_ROW
        const at = `${id}-${series.key.replace(/[^\p{L}\p{N}]+/gu, '-')}`
        const unit = marginIn(series)
        const range = marginRange(series)
        const problem = problems.get(series.key)
        const before = there?.get(series.key)
        const preview = row.isChosen ? previewOf(series, row, all, { language, called: system, there: before }) : null
        return (
          <li key={series.key} className="flex min-w-0 flex-col gap-2 px-3 py-3 text-label-sm" data-target={series.name} data-target-chosen={row.isChosen ? '' : undefined}>
            <label className="flex min-w-0 items-start gap-2">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={row.isChosen} disabled={busy} onChange={(event) => onRow(series.key, { isChosen: event.target.checked })} />
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold wrap-anywhere" dir="auto">{series.name}</span>
                <span className="text-foreground/70 wrap-anywhere">
                  {t(series.worstAt.from === series.worstAt.to ? 'specs.measurements.targets.today' : 'specs.measurements.targets.todayPeriod', { average: valueWords(series.average, series), worst: valueWords(series.worst, series), day: periodWords(series.worstAt) })}
                  {!series.hasMonthEnd && ` ${t('specs.measurements.noMonthEnd')}.`}
                </span>
              </span>
            </label>
            {row.isChosen && (
              <div className="flex min-w-0 flex-col gap-3 ps-6">
                {before && <p data-target-there={before.anchor}>{t('specs.measurements.targets.there', { id: before.anchor })}</p>}
                <Field id={`${at}-margin`} label={t(unit === 'minutes' ? 'specs.measurements.targets.marginMinutes' : 'specs.measurements.targets.marginPercent')} hint={t(unit === 'minutes' ? 'specs.measurements.targets.marginMinutesHint' : 'specs.measurements.targets.marginPercentHint')} fault={problem ? t(problem.key, { ...problem.values, min: formatNumber(range.min), max: formatNumber(range.max) }) : null}>
                  <input id={`${at}-margin`} inputMode="text" autoComplete="off" maxLength={8} className={`${SPECS_FIELD} max-w-40`} value={row.margin} disabled={busy} onChange={(event) => onRow(series.key, { margin: event.target.value })} aria-invalid={problem ? true : undefined} aria-describedby={describedBy(`${at}-margin`, true, problem !== undefined)} data-target-margin="" />
                </Field>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <Field id={`${at}-what`} label={t('specs.measurements.targets.what')} hint={t('specs.measurements.targets.whatHint')}>
                    <input id={`${at}-what`} autoComplete="off" maxLength={L.whatChars} className={SPECS_FIELD} value={row.what} disabled={busy} lang={language} onChange={(event) => onRow(series.key, { what: event.target.value })} aria-describedby={`${at}-what-hint`} data-target-what="" />
                  </Field>
                  <Field id={`${at}-by`} label={t('specs.measurements.targets.measuredBy')} hint={t('specs.measurements.targets.measuredByHint')}>
                    <input id={`${at}-by`} autoComplete="off" maxLength={L.measuredByChars} className={SPECS_FIELD} value={row.measuredBy} disabled={busy} lang={language} onChange={(event) => onRow(series.key, { measuredBy: event.target.value })} aria-describedby={`${at}-by-hint`} data-target-by="" />
                  </Field>
                </div>
                {preview && (
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="text-foreground/70">{t('specs.measurements.targets.becomes')}</p>
                    <p className="rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 wrap-anywhere" lang={language} data-target-preview="">{preview.text}</p>
                    {preview.problems.length > 0 && <p className="text-destructive" data-target-preview-problem="">{t('specs.measurements.targets.problem.words', { words: preview.problems.join('; ') })}</p>}
                  </div>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

interface ReadRequirements {
  id: string
  markdown: string
  /** The one it is written in, else its project's. */
  language: SpecLanguage
}
/** The requirements the targets go into; null until they are read. */
function useRequirements(client: SpecsClient, { orgId, projectId }: MeasurementsParams, documentId: string): ReadRequirements | null {
  const [read, setRead] = useState<ReadRequirements | null>(null)
  useEffect(() => {
    if (documentId === '') return
    let live = true
    Promise.all([client.call('specs.document.get', { params: { orgId, documentId } }), loadStandard(orgId, projectId, client)]).then(
      ([{ markdown }, standard]) => live && setRead({ id: documentId, markdown, language: writingLanguageOf({ kind: 'requirements', markdown }, [], standard.language) }),
      // the platform writes the sentence in the right language and place; only the preview stays English
      () => {},
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, documentId])
  return read?.id === documentId ? read : null
}

export function TargetsDialog({ client, params, measurements, specs, specsLoading, onClose, onStale, onSuggested }: DialogProps & { measurements: readonly Measurement[]; specs: readonly Spec[]; specsLoading: boolean; onSuggested(answer: SuggestedMeasuredTargets, spec: { title: string; slug: string }): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send, clear } = useSend(onStale)
  const keyOf = useKey()
  const choices = specsWithRequirements(specs)
  const [chosen, setChosen] = useState('')
  const spec = choices.find((s) => s.id === chosen) ?? (choices.length === 1 ? choices[0]! : null)
  const [called, setCalled] = useState('')
  const [rows, setRows] = useState<ReadonlyMap<string, TargetRow>>(new Map())
  const [touched, setTouched] = useState(false)
  const [refused, setRefused] = useState<ReadonlyMap<string, Words>>(new Map())
  const requirements = useRequirements(client, params, spec?.documentId ?? '')
  const language = requirements?.language ?? 'en'
  const there = useMemo(() => targetsThere(measurements, requirements), [measurements, requirements])
  const picked = measurements.filter((m) => rows.get(m.series.key)?.isChosen)
  const faults = {
    spec: spec === null ? t('specs.measurements.targets.specMissing') : null,
    rows: picked.length === 0 ? t('specs.measurements.targets.noneChosen') : picked.length > L.targets ? t('specs.measurements.targets.tooMany', { max: formatNumber(L.targets) }) : null,
  }
  const unread = picked.filter((m) => marginOf(rows.get(m.series.key)!.margin, m.series) === null)
  const problems = new Map(refused)
  if (touched) for (const m of unread) problems.set(m.series.key, { key: 'specs.measurements.targets.problem.margin' })
  const form = useRef<HTMLDivElement>(null)

  const change = (seriesKey: string, patch: Partial<TargetRow>) => {
    setRows((now) => new Map(now).set(seriesKey, { ...(now.get(seriesKey) ?? EMPTY_ROW), ...patch }))
    setRefused((now) => new Map([...now].filter(([k]) => k !== seriesKey)))
    clear()
  }
  const suggest = () => {
    setTouched(true)
    if (spec === null) return document.getElementById(`${id}-spec`)?.focus()
    if (faults.rows) return
    if (unread.length > 0) return form.current?.querySelector<HTMLElement>(`[data-target="${CSS.escape(unread[0]!.series.name)}"] [data-target-margin]`)?.focus()
    void send(
      async () => {
        const targets = picked.map((m) => {
          const row = rows.get(m.series.key)!
          return { measurement: m.series.name, margin: marginOf(row.margin, m.series)!, ...(row.what.trim() ? { what: row.what.trim() } : {}), ...(row.measuredBy.trim() ? { measuredBy: row.measuredBy.trim() } : {}) }
        })
        const body = { documentId: spec.documentId, ...(called.trim() ? { called: called.trim() } : {}), targets }
        onSuggested(await client.call('specs.measurements.suggest', { params, body }, { idempotencyKey: keyOf(body) }), spec)
      },
      (error) => {
        const found = targetProblems(error)
        if (found.size === 0) return null
        setRefused(new Map([...found].flatMap(([index, words]) => (picked[index] ? [[picked[index].series.key, words] as const] : []))))
        return { key: 'specs.measurements.targets.refused' }
      },
    )
  }

  return (
    <SettingsDialog
      name="measurements-targets"
      title={t('specs.measurements.targets.title')}
      description={<p>{t('specs.measurements.targets.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={suggest}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-targets-suggest="">{t(busy ? 'specs.measurements.targets.suggesting' : 'specs.measurements.targets.suggest')}</PrimaryButton>
        </>
      }
    >
      <div ref={form} className="flex min-w-0 flex-col gap-4">
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field id={`${id}-spec`} label={t('specs.measurements.targets.spec')} hint={t('specs.measurements.targets.specHint')} fault={touched ? faults.spec : null}>
            <select id={`${id}-spec`} className={SPECS_FIELD} value={spec?.id ?? ''} disabled={busy} aria-busy={specsLoading} onChange={(event) => setChosen(event.target.value)} aria-invalid={touched && faults.spec ? true : undefined} aria-describedby={describedBy(`${id}-spec`, true, touched && faults.spec !== null)} data-targets-spec="">
              <option value="">{t(specsLoading ? 'specs.measurements.targets.specsLoading' : choices.length === 0 ? 'specs.measurements.targets.noSpecs' : 'specs.measurements.targets.chooseSpec')}</option>
              {choices.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </Field>
          <Field id={`${id}-called`} label={t('specs.measurements.targets.called')} hint={t('specs.measurements.targets.calledHint')}>
            <input id={`${id}-called`} autoComplete="off" maxLength={L.calledChars} className={SPECS_FIELD} value={called} disabled={busy} lang={language} onChange={(event) => setCalled(event.target.value)} aria-describedby={`${id}-called-hint`} data-targets-called="" />
          </Field>
        </div>
        <TargetRows measurements={measurements} rows={rows} language={language} called={called} busy={busy} problems={problems} there={there} onRow={change} />
        {touched && faults.rows && <p className="text-label-sm text-destructive" role="alert" data-targets-none="">{faults.rows}</p>}
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
